# S6 — the outbox drains, and a proposal reaches the person who must approve it

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `outbox_events` actually drain, with a claim protocol that survives two concurrent drains, and make its first sink a deduplicated notification so that a `workspace_shared` memory proposal reaches the owner who must approve it.

**Architecture:** A lease on the queue row (`claimed_until`) taken with `select … for update skip locked`, so two drains take disjoint batches without blocking. A **pure** projection turns one durable event into zero or more recipients — total over the event vocabulary, because an unknown type must not become a poison row. The consumer writes notification rows under a unique `(recipient_id, event_id)`, which is what makes a retry after a crash between the write and the mark safe. The trigger is the workspace's own notification read, because row-level security forbids a cross-tenant loop and there is no privileged path to enumerate tenants.

**Tech Stack:** TypeScript (ESM, `.ts` extensions in imports), zod contracts, `pg` with transaction-local `set_config`, `node --test`, embedded Postgres 16 on `127.0.0.1:55432`.

**Spec:** This plan implements the roadmap's S6 clause (`docs/superpowers/plans/2026-10-25-forward-roadmap.md` §S6) and closes CP7.5 plus the data half of CP7's notifications (`nextsteps.md:318-322`). It supersedes the deferral recorded in ADR-0005 §(e) — "install `for update skip locked` claiming now, for a consumer that does not exist" — because the consumer now exists.

## Global Constraints

- Contracts use `z.strictObject` only, never `z.object`. Branded ids come from `packages/contracts/src/ids.ts` as `uuidSchema.brand<"X">()`.
- Evidence fields are **required-nullable**, not optional: `readAt: isoTimestampSchema.nullable()`. `.optional()` is only for a field that is genuinely absent, and then it is paired with a `.refine`.
- Migration is `0018_…sql`, ends with `;`, begins `-- schema-version: 18`, and carries a `--` rationale block **before** any statement explaining why, not what.
- One policy per command, never `for all`. Policy names start with the table name. Every policy body names `current_setting('codehaven.workspace_id', true)` **unless** it is registered in `BOOTSTRAP_POLICIES` in `packages/db/test/policies.test.ts`.
- Every new table is either in `TABLES_WITH_POLICIES` or `TABLES_WITHOUT_POLICIES`; the test fails otherwise.
- **No new privilege.** No `security definer`, no `BYPASSRLS`, no superuser role, no new GUC that a request could set. ADR-0002 rejected all four; a claim protocol must not reintroduce one.
- Audit entries carry ids, roles, counts and codes — never content, tokens, hashes or URLs.
- The projection is **total**: an event type it does not recognise yields zero recipients and the row is still marked delivered. A throw would retry forever.
- On Windows invoke `node` directly (`node node_modules/typescript/bin/tsc`); `pnpm run` re-verifies `node_modules` and prunes hand-made junctions.
- `dist/` is gitignored *and* tracked. Stage files by explicit path.

---

### Task 1: The notification contract

**Files:**
- Create: `packages/contracts/src/notifications.ts`
- Modify: `packages/contracts/src/ids.ts` (add the branded id)
- Modify: `packages/contracts/src/index.ts` (barrel)
- Test: `packages/contracts/test/notifications.test.ts` (create), `packages/contracts/test/index.test.ts` (pinned lists)

**Interfaces:**
- Consumes: nothing.
- Produces: `notificationIdSchema`, `notificationKindSchema`, `notificationSchema`, `notificationListResultSchema`, `notificationReadResultSchema`; types `NotificationId`, `NotificationKind`, `Notification`, `NotificationListResult`. Task 2's migration column names must match these field names exactly; Tasks 6 and 7 construct these objects.

- [ ] **Step 1: Write the failing test**

Create `packages/contracts/test/notifications.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  notificationListResultSchema,
  notificationReadResultSchema,
  notificationSchema,
} from "../src/notifications.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const NOTIFICATION = {
  notificationId: UUID,
  workspaceId: UUID,
  recipientId: UUID,
  kind: "memory.review",
  eventId: UUID,
  subjectId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  createdAt: "2026-10-31T10:00:00.000Z",
  readAt: null,
};

test("a notification carries who, about what, and whether it was read", () => {
  assert.equal(notificationSchema.safeParse(NOTIFICATION).success, true);
  // Unread is `null`, not absent: the server always knows the answer, and a
  // client that had to treat absent and null alike would paint two states.
  assert.equal(notificationSchema.safeParse({ ...NOTIFICATION, readAt: undefined }).success, false);
  assert.equal(
    notificationSchema.safeParse({ ...NOTIFICATION, readAt: "2026-10-31T11:00:00.000Z" }).success,
    true,
  );
});

test("a notification refuses a kind it does not define and a field it does not name", () => {
  assert.equal(notificationSchema.safeParse({ ...NOTIFICATION, kind: "memory.digest" }).success, false);
  // A title or a body would be content on the wire. The row names a subject and
  // lets the reader fetch it under its own authorization.
  assert.equal(
    notificationSchema.safeParse({ ...NOTIFICATION, statement: "a secret" }).success,
    false,
  );
});

test("a list is bounded and a read answer is one row", () => {
  assert.equal(
    notificationListResultSchema.safeParse({ notifications: [NOTIFICATION] }).success,
    true,
  );
  assert.equal(notificationListResultSchema.safeParse({ notifications: [] }).success, true);
  assert.equal(notificationReadResultSchema.safeParse({ notification: NOTIFICATION }).success, true);
  assert.equal(
    notificationReadResultSchema.safeParse({ notification: { ...NOTIFICATION, readAt: null } })
      .success,
    true,
  );
});
```

- [ ] **Step 2: Run it to watch it fail**

```bash
node --test packages/contracts/test/notifications.test.ts
```

Expected: FAIL — `Cannot find module '../src/notifications.ts'`.

- [ ] **Step 3: Add the branded id**

In `packages/contracts/src/ids.ts`, after `snapshotIdSchema`:

```ts
export const notificationIdSchema = uuidSchema.brand<"NotificationId">();
```

and in the type block below:

```ts
export type NotificationId = z.infer<typeof notificationIdSchema>;
```

- [ ] **Step 4: Write the contract module**

Create `packages/contracts/src/notifications.ts`:

```ts
import { z } from "zod";
import { eventIdSchema, notificationIdSchema, userIdSchema, workspaceIdSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/** The page a notification list answers at most. A larger `limit` is clamped. */
export const NOTIFICATION_PAGE_LIMIT = 50;

/**
 * What a notification is asking for.
 *
 * One member today, and a closed enum rather than a free string: a client
 * branches on this to decide the sentence it paints, so an unknown kind must be
 * a contract error rather than a row that renders as nothing.
 */
export const notificationKindSchema = z.enum(["memory.review"]);

/**
 * One thing a person has to act on, addressed to them alone.
 *
 * `subjectId` names the thing to look at and carries no content: the memory's
 * statement, its claims and its anchors stay behind the route that authorizes a
 * read of them. A notification that carried the text would leak a workspace
 * record to a notification list that only checks the recipient.
 *
 * `eventId` is the dedupe key's other half. The table's unique
 * `(recipient_id, event_id)` is what makes a consumer's retry safe: the same
 * event delivered twice writes one row, so a crash between the write and the
 * queue's `delivered` mark cannot double a notification.
 */
export const notificationSchema = z.strictObject({
  notificationId: notificationIdSchema,
  workspaceId: workspaceIdSchema,
  recipientId: userIdSchema,
  kind: notificationKindSchema,
  eventId: eventIdSchema,
  subjectId: z.string().min(1).max(64),
  createdAt: isoTimestampSchema,
  /** `null` while unread. Required-nullable, because "unread" is a known state. */
  readAt: isoTimestampSchema.nullable(),
});

export const notificationListResultSchema = z.strictObject({
  notifications: z.array(notificationSchema).max(NOTIFICATION_PAGE_LIMIT),
});

export const notificationReadResultSchema = z.strictObject({
  notification: notificationSchema,
});

export type NotificationKind = z.infer<typeof notificationKindSchema>;
export type Notification = z.infer<typeof notificationSchema>;
export type NotificationListResult = z.infer<typeof notificationListResultSchema>;
export type NotificationReadResult = z.infer<typeof notificationReadResultSchema>;
```

- [ ] **Step 5: Export it from the barrel and pin it**

In `packages/contracts/src/index.ts` add, in alphabetical position among the per-module blocks:

```ts
export type {
  Notification,
  NotificationKind,
  NotificationListResult,
  NotificationReadResult,
} from "./notifications.ts";
export {
  NOTIFICATION_PAGE_LIMIT,
  notificationIdSchema,
  notificationKindSchema,
  notificationListResultSchema,
  notificationReadResultSchema,
  notificationSchema,
} from "./notifications.ts";
```

`notificationIdSchema` is re-exported from `ids.ts`'s block, not this one — put it in the `ids.ts` export list instead, beside `laneIdSchema`.

In `packages/contracts/test/index.test.ts`:
- add `"NOTIFICATION_PAGE_LIMIT"`, `"notificationIdSchema"`, `"notificationKindSchema"`, `"notificationListResultSchema"`, `"notificationReadResultSchema"`, `"notificationSchema"` to `PUBLIC_NAMES` in sorted position;
- add `Notification`, `NotificationId`, `NotificationKind`, `NotificationListResult`, `NotificationReadResult` to the `PublicTypes` tuple and to the `import type` block at the top.

- [ ] **Step 6: Run the tests**

```bash
node --test packages/contracts/test/notifications.test.ts packages/contracts/test/index.test.ts
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

Expected: all pass; `tsc` exit 0.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/notifications.ts packages/contracts/src/ids.ts packages/contracts/src/index.ts packages/contracts/test/notifications.test.ts packages/contracts/test/index.test.ts
git commit -m "feat(contracts): a notification names a subject, never its content"
```

---

### Task 2: Migration 0018 — the table, its policies, and the queue's lease

**Files:**
- Create: `packages/db/migrations/0018_notifications.sql`
- Modify: `packages/db/test/policies.test.ts` (`TABLES_WITH_POLICIES`, `BOOTSTRAP_POLICIES`)
- Modify: `packages/db/test/migrations.test.ts` (the table-name list)
- Modify: `apps/api/test/migrate.test.ts` (version 17 → 18)

**Interfaces:**
- Consumes: Task 1's field names (`recipient_id`, `event_id`, `subject_id`, `kind`, `read_at`).
- Produces: the `notifications` table; `outbox_events.claimed_until`. Task 3's adapters select these columns; Task 4's claim sets `claimed_until`.

- [ ] **Step 1: Write the failing test**

In `apps/api/test/migrate.test.ts`, change the three version pins:

```ts
assert.equal(outcome.applied.length, 18);
assert.equal(outcome.version, 18);
```

and the "database ahead of this build" fake from `('0017','0018')` to `('0018','0019')`.

In `packages/db/test/policies.test.ts`, add to `TABLES_WITH_POLICIES`:

```ts
"notifications",
```

and to `BOOTSTRAP_POLICIES`:

```ts
  notifications_recipient_read: {
    table: "notifications",
    command: "select",
    // A notification belongs to one person, not to the workspace that caused
    // it: the tenant predicate alone would let any member of a workspace read
    // every other member's list. `nullif(..., '')` for the reason 0008 records.
    predicate: "recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid",
  },
  notifications_recipient_acknowledge: {
    table: "notifications",
    command: "update",
    predicate: "recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid",
  },
```

In `packages/db/test/migrations.test.ts`, add `"notifications"` to the expected table list in alphabetical position.

- [ ] **Step 2: Run it to watch it fail**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/migrate.test.ts
node --test packages/db/test/policies.test.ts
```

Expected: FAIL — `18 !== 17`, and `notifications must be classified as policed or deliberately unpoliced`.

- [ ] **Step 3: Write the migration**

Create `packages/db/migrations/0018_notifications.sql`:

```sql
-- CodeHaven — notifications, and the outbox's claim lease (CP7.5).
-- schema-version: 18

-- WHY THIS TABLE EXISTS AT ALL
--
-- `activity_events` is already a durable, ordered, per-workspace log, and a
-- review queue can be derived from it by reading. So why store notifications?
--
-- Because delivery and derivation are different problems. A derived queue is
-- whatever the log says *now*; a notification is a fact that a particular person
-- was told something, which must survive the memory being archived and must not
-- be repeated when a consumer retries. Those are properties of a row, not of a
-- query. The unique `(recipient_id, event_id)` below is the whole reason: it is
-- what makes a second delivery of one event a no-op instead of a duplicate.
--
-- WHY `claimed_until` ON THE QUEUE
--
-- `outbox_events` has had no claim protocol since 0010, deliberately: with one
-- drain, a claim and a plain read are indistinguishable. There are now two
-- possible drains (two API processes over one database), and a plain
-- `where status = 'pending'` would hand the same row to both.
--
-- The lease is a column rather than a `'claimed'` status because a status needs
-- a reaper to un-stick it, and a crashed consumer would hold the row forever. A
-- lease expires on its own, which is the recovery path: the row becomes
-- claimable again when its time passes, with no process having to notice.

create table notifications (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  recipient_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('memory.review')),
  event_id uuid not null references activity_events(id) on delete cascade,
  subject_id text not null check (char_length(subject_id) between 1 and 64),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, event_id)
);

-- One person's list, newest first. The unique constraint above indexes
-- `recipient_id` as its leading column but in `event_id` order, which is not the
-- order this list is read in.
create index notifications_recipient_created_idx
  on notifications (recipient_id, created_at desc, id desc);

-- A read marks one row, and only an unread one: `(read_at is null)` keeps the
-- first acknowledgement and makes a second click a no-op rather than a
-- timestamp that moves every time someone refreshes.
create index notifications_unread_idx
  on notifications (recipient_id) where read_at is null;

alter table notifications enable row level security;
alter table notifications force row level security;

-- A person reads their own. Deliberately NOT the tenant predicate: the tenant
-- predicate would let every member of a workspace read every other member's
-- list, and a notification is addressed to one person.
create policy notifications_recipient_read on notifications
  for select
  using (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid);

-- The consumer writes rows for other people, so the insert policy is the
-- tenant's: a drain runs inside the workspace whose queue it is draining, and
-- it may not write into another tenant's list.
create policy notifications_workspace_append on notifications
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- Only the recipient acknowledges, and only their own.
create policy notifications_recipient_acknowledge on notifications
  for update
  using (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid)
  with check (recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid);

-- The lease. Nullable because a row that has never been claimed has no lease,
-- and cleared by `markDelivered`/`markFailed` so a finished row is never held.
alter table outbox_events add column claimed_until timestamptz;

-- The claim's own predicate. Partial, because a delivered row is never claimed
-- again and the index should not grow with the delivered history.
create index outbox_events_claimable_idx
  on outbox_events (workspace_id, available_at, id)
  where status in ('pending', 'failed');
```

- [ ] **Step 4: Run the tests**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/migrate.test.ts
node --test packages/db/test/policies.test.ts packages/db/test/migrations.test.ts
```

Expected: all pass. If `policies.test.ts` complains that a policy body lacks the workspace GUC, the policy is not in `BOOTSTRAP_POLICIES` — re-read Step 1.

- [ ] **Step 5: Commit**

```bash
git add packages/db/migrations/0018_notifications.sql packages/db/test/policies.test.ts packages/db/test/migrations.test.ts apps/api/test/migrate.test.ts
git commit -m "feat(db): notifications belong to a person, and the queue takes a lease"
```

---

### Task 3: Who must approve — a membership read that does not exist yet

**Files:**
- Modify: `apps/api/src/ports.ts` (`MembershipPort`)
- Modify: `apps/api/src/adapters/postgres.ts` (`createPostgresMembershipPort`)
- Modify: `apps/api/src/adapters/memory.ts` (the memory membership port)
- Test: `apps/api/test/adapters/postgres-ports-live.test.ts`

**Interfaces:**
- Consumes: `inWorkspace` from `postgres-context.ts`; the `memberships` table.
- Produces: `MembershipPort.listOwners(workspaceId): Promise<readonly UserId[]>` — live owners only, `removed_at is null`, ordered by `user_id` so two calls agree. Task 6 calls it.

- [ ] **Step 1: Write the failing test**

In `apps/api/test/adapters/postgres-ports-live.test.ts`, following the file's existing `skip: SKIP_REASON` guard:

```ts
test("listOwners returns the live owners and nobody else", async () => {
  const workspaceId = await seedWorkspace();
  const owner = await seedMember(workspaceId, "owner");
  const editor = await seedMember(workspaceId, "editor");
  const removed = await seedMember(workspaceId, "owner");
  await removeMember(workspaceId, removed);

  const owners = await ports.memberships.listOwners(workspaceId);

  assert.deepEqual(owners, [owner]);
  // The editor is not an approver: `memory.approve` is owner-only.
  assert.equal(owners.includes(editor), false);
  // A removed owner is not an owner. `removed_at` is the only signal that a
  // membership ended, and reading it as "still a member" is the defect ADR-0002
  // records from the device read.
  assert.equal(owners.includes(removed), false);
});
```

Use the file's own seeding helpers; if it has none for members, write them inline with `pool.query` against `memberships` inside `inWorkspace`.

- [ ] **Step 2: Run it to watch it fail**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/adapters/postgres-ports-live.test.ts
```

Expected: FAIL — `ports.memberships.listOwners is not a function`.

- [ ] **Step 3: Add the port method**

In `apps/api/src/ports.ts`, inside `MembershipPort`:

```ts
  /**
   * The live owners of one workspace.
   *
   * Owners, not members: `memory.approve` is owner-only (`actions.ts`), so an
   * owner is the only person a proposal can be addressed to. Asking for "all
   * members" would return people who cannot act, and a notification nobody can
   * act on is noise that teaches a person to ignore the list.
   *
   * `removed_at is null` is the whole point of a separate read. A removed
   * member's row stays for audit, and a drain that counted it would notify
   * someone who has no access to the memory it names.
   */
  readonly listOwners: (workspaceId: WorkspaceId) => Promise<readonly UserId[]>;
```

- [ ] **Step 4: Implement it in both adapters**

`apps/api/src/adapters/postgres.ts`, beside `findMembership`:

```ts
    listOwners: async (workspaceId) => {
      // Inside the workspace context: `memberships` is under `force row level
      // security`, so a read outside it returns nothing — silently, which would
      // read as "no owners" and notify nobody.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ user_id: string }>(
          `select user_id
             from memberships
            where workspace_id = $1
              and role = 'owner'
              and removed_at is null
            order by user_id`,
          [workspaceId],
        ),
      );
      return result.rows.map((row) => row.user_id as UserId);
    },
```

`apps/api/src/adapters/memory.ts`, in the membership port:

```ts
    listOwners: async (workspaceId) =>
      memberships
        .filter(
          (entry) =>
            entry.workspaceId === workspaceId &&
            entry.role === "owner" &&
            entry.removedAt === undefined,
        )
        .map((entry) => entry.userId)
        .sort(),
```

Match the memory adapter's real field names — read the file; do not copy these blindly.

- [ ] **Step 5: Run the tests and the typecheck**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/adapters/postgres-ports-live.test.ts
node --test apps/api/test/composition.test.ts
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

Expected: pass; `tsc` exit 0. `composition.test.ts` proves the wiring still type-checks; if it asserts an exhaustive port shape, add `listOwners` there.

- [ ] **Step 6: Commit**

```bash
git add apps/api/src/ports.ts apps/api/src/adapters/postgres.ts apps/api/src/adapters/memory.ts apps/api/test/adapters/postgres-ports-live.test.ts
git commit -m "feat(api): a workspace can name its live owners, which no read could do"
```

---

### Task 4: The claim protocol, and the backoff that was dead

**Files:**
- Modify: `apps/api/src/ports.ts` (`ActivityPort`)
- Modify: `apps/api/src/adapters/postgres-activity.ts`
- Modify: `apps/api/src/adapters/memory-activity.ts`
- Test: `apps/api/test/adapters/postgres-outbox-live.test.ts` (create), `apps/api/test/collaboration-activity.test.ts`

**Interfaces:**
- Consumes: Task 2's `claimed_until`.
- Produces: `ActivityPort.claimPending(workspaceId, limit, leaseUntil): Promise<readonly StoredOutboxEvent[]>`, `ActivityPort.markAbandoned(workspaceId, outboxId, errorCode): Promise<boolean>`. `markDelivered` and `markFailed` now also clear `claimed_until`. Task 6 calls all three.

**The defect this task fixes.** `markFailed` sets `status = 'failed'`; `listOutbox` filters on status only, with no `available_at <= now()`. So a drain that lists `pending` never sees a failed row again, and `available_at` — written by every failure — is never read as a predicate. The backoff exists and does nothing. `claimPending` must therefore select `status in ('pending', 'failed')` **and** `available_at <= now()`.

- [ ] **Step 1: Write the failing tests**

Create `apps/api/test/adapters/postgres-outbox-live.test.ts`, with the same `DATABASE_URL` guard the other live suites use:

```ts
test("two drains take disjoint batches and neither blocks", async () => {
  const workspaceId = await seedWorkspace();
  await seedEvents(workspaceId, 6);

  const [first, second] = await Promise.all([
    ports.activity.claimPending(workspaceId, 3, inAMinute()),
    ports.activity.claimPending(workspaceId, 3, inAMinute()),
  ]);

  const claimed = [...first, ...second].map((row) => row.outboxId);
  // Six rows, two claims of three, and no row in both. A plain read would have
  // handed all six to both.
  assert.equal(claimed.length, 6);
  assert.equal(new Set(claimed).size, 6);
});

test("a claimed row is invisible until its lease expires", async () => {
  const workspaceId = await seedWorkspace();
  await seedEvents(workspaceId, 1);

  const first = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(first.length, 1);
  // Still leased: a second drain must not take it, or the event is delivered
  // twice while the first consumer is still working.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);

  // Expire the lease the way a crashed consumer's does: by time passing, with
  // no process having to notice it died.
  await pool.query("update outbox_events set claimed_until = now() - interval '1 second'");
  const again = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(again.length, 1);
  assert.equal(again[0]?.outboxId, first[0]?.outboxId);
});

test("a failed row is claimable again once its backoff has passed", async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  const claimed = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(claimed.length, 1);
  await ports.activity.markFailed(workspaceId, row, "consumer_threw", inAMinute());

  // Not yet: the backoff has not passed.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);

  // This is the assertion the old code could not pass. `markFailed` writes
  // status 'failed', so a drain that listed 'pending' would never see this row
  // again and the retry schedule would be decoration.
  await pool.query("update outbox_events set available_at = now() - interval '1 second'");
  const retried = await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(retried.length, 1);
});

test("a delivered row is never claimed, and a claimed one is released on delivery", async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  await ports.activity.claimPending(workspaceId, 1, inAMinute());
  assert.equal(await ports.activity.markDelivered(workspaceId, row, now()), true);
  // The lease is cleared, not left behind: a delivered row that still carried a
  // lease would look claimable to any query that forgot to check the status.
  const stored = await ports.activity.listOutbox(workspaceId, { status: "delivered" });
  assert.equal(stored[0]?.claimedUntil, undefined);
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);
});

test("an abandoned row is terminal and carries its last code", async () => {
  const workspaceId = await seedWorkspace();
  const [row] = await seedEvents(workspaceId, 1);
  assert.ok(row);

  assert.equal(await ports.activity.markAbandoned(workspaceId, row, "consumer_threw"), true);
  const stored = await ports.activity.listOutbox(workspaceId, { status: "abandoned" });
  assert.equal(stored[0]?.lastErrorCode, "consumer_threw");
  // Nothing claims it: a poison event must stop costing a delivery every retry.
  assert.deepEqual(await ports.activity.claimPending(workspaceId, 1, inAMinute()), []);
});
```

- [ ] **Step 2: Run them to watch them fail**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/adapters/postgres-outbox-live.test.ts
```

Expected: FAIL — `claimPending is not a function`.

- [ ] **Step 3: Add the port methods**

In `apps/api/src/ports.ts`, in `ActivityPort`:

```ts
  /**
   * Take a lease on up to `limit` rows that are due.
   *
   * `select … for update skip locked` is what lets two drains take disjoint
   * batches: each row is locked as it is chosen, and a row another transaction
   * holds is skipped rather than waited for. The lease then covers the window
   * after this statement commits and before the row is marked — the window in
   * which the row is owned by a process that might die.
   *
   * `status in ('pending', 'failed')` and `available_at <= now()` together are
   * the retry: `markFailed` writes `'failed'`, so a drain that asked for
   * `'pending'` alone would never see a failed row again and `available_at`
   * would be a column nothing reads.
   */
  readonly claimPending: (
    workspaceId: WorkspaceId,
    limit: number,
    leaseUntil: string,
  ) => Promise<readonly StoredOutboxEvent[]>;
  /**
   * Give up on a row permanently.
   *
   * `attempts` has no ceiling in the table, and a consumer that keeps failing on
   * one event would otherwise retry it every five seconds for the life of the
   * process. `abandoned` is the state that ends that, and it exists in the CHECK
   * since 0010 with no writer until now.
   */
  readonly markAbandoned: (
    workspaceId: WorkspaceId,
    outboxId: string,
    errorCode: string,
  ) => Promise<boolean>;
```

- [ ] **Step 4: Implement the claim in Postgres**

In `apps/api/src/adapters/postgres-activity.ts`, add `claimed_until` to `OUTBOX_COLUMNS` and to `OutboxRow`/`toStoredOutboxEvent` (as `claimedUntil?: string`), then:

```ts
    claimPending: async (workspaceId, limit, leaseUntil) => {
      // One statement, so the choice and the lease are atomic: a select followed
      // by an update would let a second drain take the same rows in between.
      // `for update skip locked` is inside the subquery because that is where
      // the rows are chosen; the outer update then cannot re-choose them.
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<OutboxRow>(
          `update outbox_events
              set claimed_until = $3
            where id in (
              select id
                from outbox_events
               where workspace_id = $1
                 and status in ('pending', 'failed')
                 and available_at <= now()
                 and (claimed_until is null or claimed_until <= now())
               order by available_at, id
               limit $2
                 for update skip locked
            )
          returning ${OUTBOX_COLUMNS}`,
          [workspaceId, limit, leaseUntil],
        ),
      );
      return result.rows.map(toStoredOutboxEvent);
    },

    markAbandoned: async (workspaceId, outboxId, errorCode) => {
      const result = await inWorkspace(pool, workspaceId, (client) =>
        client.query<{ id: string }>(
          `update outbox_events
              set status = 'abandoned',
                  attempts = attempts + 1,
                  last_error_code = $3,
                  claimed_until = null
            where workspace_id = $1 and id = $2 and status <> 'delivered'
          returning id`,
          [workspaceId, outboxId, errorCode],
        ),
      );
      return result.rowCount === 1;
    },
```

and add `claimed_until = null` to the `set` lists of `markDelivered` and `markFailed`.

- [ ] **Step 5: Implement the same in the memory adapter**

In `apps/api/src/adapters/memory-activity.ts`, add to each stored row a `claimedUntil?: string` and implement `claimPending` as a filter over due, unclaimed rows in `available_at, id` order, sliced to `limit`, stamping `claimedUntil`. There is no lock to take — the adapter is single-process by construction, and the header should say so in one sentence rather than pretending to skip a lock that cannot exist.

- [ ] **Step 6: Run the tests**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/adapters/postgres-outbox-live.test.ts
node --test apps/api/test/collaboration-activity.test.ts
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

Expected: pass. Any fake `ActivityPort` in a test file now needs the two new methods — `tsc` will name each one.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/ports.ts apps/api/src/adapters/postgres-activity.ts apps/api/src/adapters/memory-activity.ts apps/api/test/adapters/postgres-outbox-live.test.ts apps/api/test/collaboration-activity.test.ts
git commit -m "feat(api): the queue takes a lease, and a failed row is claimable again"
```

---

### Task 5: The projection — one event, zero or more recipients

**Files:**
- Create: `packages/collaboration-domain/src/notifications.ts`
- Modify: `packages/contracts/src/memory-events.ts` (export the payload schema)
- Modify: `packages/collaboration-domain/src/index.ts`
- Test: `packages/collaboration-domain/test/notifications.test.ts` (create)

**Interfaces:**
- Consumes: `memoryContentPayloadSchema` from contracts (exported in Step 3); `MemoryScope` from contracts.
- Produces: `projectEvent(input: { type: string; payload: unknown; actorId: UserId; owners: readonly UserId[] }): readonly NotificationRecipient[]` where `NotificationRecipient = { recipientId: UserId; kind: "memory.review"; subjectId: string }`. Task 6 calls it.

**No private-scope rule belongs here.** `memoryContentPayloadSchema` already carries a `superRefine` that rejects a private scope — its message is "a shared event must not carry a private scope". So a `memory.proposed` payload that parses is *always* shared, and a second copy of "which scopes are private" in this module would be the drift ADR-0005 §(d) rejects. The projection relies on the contract instead, and a test pins that reliance.

- [ ] **Step 1: Write the failing test**

Create `packages/collaboration-domain/test/notifications.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { UserId } from "@codehaven/contracts";
import { projectEvent } from "../src/notifications.ts";

const PROPOSER = "11111111-1111-4111-8111-111111111111" as UserId;
const OWNER = "22222222-2222-4222-8222-222222222222" as UserId;
const OTHER_OWNER = "33333333-3333-4333-8333-333333333333" as UserId;

const proposal = (scope: string) => ({
  memoryId: "44444444-4444-4444-8444-444444444444",
  scope,
  status: "proposed",
  kind: "fact",
  statement: "the deploy step needs a clean tree",
  claims: [],
  anchors: [],
  sourceRefs: [],
  // A NUMBER in 0..1, not a word. `confidence: "high"` — what this plan first
  // said — makes the payload fail to parse, and because the projection answers
  // "nobody" for a payload that does not parse, every case here would have
  // returned `[]` and passed for the wrong reason.
  confidence: 0.9,
  revision: 1,
  actor: { actorId: PROPOSER, kind: "user", ownerUserId: PROPOSER },
  reasonCode: "observed",
});

test("a shared proposal reaches the owners who must approve it", () => {
  const recipients = projectEvent({
    type: "memory.proposed",
    payload: proposal("workspace_shared"),
    actorId: PROPOSER,
    owners: [PROPOSER, OWNER, OTHER_OWNER],
  });
  // The proposer is an owner here, and is not notified about their own
  // proposal: a notification that says "you did this" is noise.
  assert.deepEqual(
    recipients.map((entry) => entry.recipientId),
    [OWNER, OTHER_OWNER],
  );
  assert.equal(recipients[0]?.kind, "memory.review");
  assert.equal(recipients[0]?.subjectId, "44444444-4444-4444-8444-444444444444");
});

test("a private-scope payload is refused by the contract, so it notifies nobody", () => {
  // Not a rule this module implements: `memoryContentPayloadSchema` refuses a
  // private scope outright, so a `memory.proposed` payload that parses is always
  // shared. This pins the reliance — if that refine is ever relaxed, this test
  // fails and the projection has to learn the rule rather than silently start
  // notifying people about somebody's private note.
  for (const scope of ["agent_private", "user_private", "portable_user"]) {
    assert.deepEqual(
      projectEvent({
        type: "memory.proposed",
        payload: proposal(scope),
        actorId: PROPOSER,
        owners: [OWNER],
      }),
      [],
    );
  }
});

test("an event type the projection does not know is zero recipients, never a throw", () => {
  // Totality is load-bearing. A throw here becomes a failed delivery, and a
  // failed delivery is retried: one unrecognised event type would occupy the
  // drain forever, and every event behind it would wait.
  assert.deepEqual(
    projectEvent({ type: "memory.refreshed", payload: proposal("workspace_shared"), actorId: PROPOSER, owners: [OWNER] }),
    [],
  );
  assert.deepEqual(
    projectEvent({ type: "claim.requested", payload: { claimId: "x" }, actorId: PROPOSER, owners: [OWNER] }),
    [],
  );
  assert.deepEqual(
    projectEvent({ type: "invented.by_a_future_writer", payload: {}, actorId: PROPOSER, owners: [OWNER] }),
    [],
  );
});

test("a payload that does not parse is zero recipients, not a crash", () => {
  // A malformed payload is a fact about one event, not a reason to stop
  // draining. The row is still delivered; only the notification is missing.
  assert.deepEqual(
    projectEvent({
      type: "memory.proposed",
      payload: { memoryId: "not-a-uuid" },
      actorId: PROPOSER,
      owners: [OWNER],
    }),
    [],
  );
  assert.deepEqual(
    projectEvent({ type: "memory.proposed", payload: null, actorId: PROPOSER, owners: [OWNER] }),
    [],
  );
});

test("a workspace with no owners notifies nobody, and does not invent one", () => {
  assert.deepEqual(
    projectEvent({
      type: "memory.proposed",
      payload: proposal("workspace_shared"),
      actorId: PROPOSER,
      owners: [],
    }),
    [],
  );
});
```

- [ ] **Step 2: Run it to watch it fail**

```bash
node --test packages/collaboration-domain/test/notifications.test.ts
```

Expected: FAIL — `Cannot find module '../src/notifications.ts'`.

- [ ] **Step 3: Export the payload schema**

In `packages/contracts/src/memory-events.ts`, change the declaration at line 92 from `const memoryContentPayloadSchema` to `export const memoryContentPayloadSchema`, and add it to the barrel in `packages/contracts/src/index.ts` (`memory-events.ts` block) plus to `PUBLIC_NAMES` in `packages/contracts/test/index.test.ts`.

It is already written and already enforces the shared-scope rule; the only thing missing is that nothing outside the module can reach it.

- [ ] **Step 4: Write the projection**

Create `packages/collaboration-domain/src/notifications.ts`:

```ts
import { type UserId, memoryContentPayloadSchema } from "@codehaven/contracts";

/** The one kind this projection produces. The contract's enum is the authority. */
export type NotificationKind = "memory.review";

export type NotificationRecipient = {
  readonly recipientId: UserId;
  readonly kind: NotificationKind;
  readonly subjectId: string;
};

/**
 * Who must be told about one durable event.
 *
 * PURE, AND TOTAL OVER THE EVENT VOCABULARY
 *
 * The durable log's `eventTypeSchema` is an open dotted string, so this function
 * will be handed types it has never heard of. It must answer "nobody" for all of
 * them rather than throwing: a throw becomes a failed delivery, a failed
 * delivery is retried, and one unrecognised event type would then occupy the
 * drain forever while every event behind it waited. Totality is not defensive
 * style here, it is the difference between an unknown event costing nothing and
 * costing the queue.
 *
 * WHY THE OWNERS ARE AN ARGUMENT
 *
 * The payload names the proposer and the scope, never the recipients: who may
 * approve a shared memory is a property of the workspace's memberships, not of
 * the event. Passing them in keeps this function pure and keeps the query in the
 * consumer, where the tenant context lives.
 *
 * WHY NO PRIVATE-SCOPE BRANCH
 *
 * `memoryContentPayloadSchema` refuses a private scope, so a payload that parses
 * here is always shared. A second copy of the rule would drift from that one.
 *
 * WHY `memory.approved` NOTIFIES NOBODY YET
 *
 * The approved payload carries the approver as `actor`, not the proposer, so
 * telling the proposer their memory landed needs the proposal's author — a
 * lookup this slice does not do. Recorded as a gap rather than guessed at: an
 * approval notification sent to the wrong person is worse than none.
 */
export const projectEvent = (input: {
  readonly type: string;
  readonly payload: unknown;
  readonly actorId: UserId;
  readonly owners: readonly UserId[];
}): readonly NotificationRecipient[] => {
  if (input.type !== "memory.proposed") {
    return [];
  }
  const parsed = memoryContentPayloadSchema.safeParse(input.payload);
  if (!parsed.success) {
    return [];
  }
  const memory = parsed.data;
  return input.owners
    .filter((ownerId) => ownerId !== input.actorId)
    .map((recipientId) => ({
      recipientId,
      kind: "memory.review" as const,
      subjectId: memory.memoryId,
    }));
};
```

- [ ] **Step 5: Export it and run the tests**

Add to `packages/collaboration-domain/src/index.ts`, beside the memory-policy exports:

```ts
export { type NotificationKind, type NotificationRecipient, projectEvent } from "./notifications.ts";
```

```bash
node --test packages/collaboration-domain/test/notifications.test.ts
node --test "packages/collaboration-domain/test/**/*.test.ts"
node --test packages/contracts/test/index.test.ts
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

Expected: pass. The contracts barrel test fails until `memoryContentPayloadSchema` is in `PUBLIC_NAMES` — that is Step 3's second half, not a surprise.

- [ ] **Step 6: Commit**

```bash
git add packages/collaboration-domain/src/notifications.ts packages/collaboration-domain/src/index.ts packages/contracts/src/memory-events.ts packages/contracts/src/index.ts packages/contracts/test/index.test.ts packages/collaboration-domain/test/notifications.test.ts
git commit -m "feat(domain): one event becomes recipients, and an unknown type becomes none"
```

---

### Task 5b: The producer — a proposal has to reach the queue

**Why this task exists at all.** Nothing writes `outbox_events` today. The only writer is `ActivityPort.append`, whose only caller is `CollaborationActivityService.append`, and no route calls it — `activity_events` has a `GET` route and no `POST`. On top of that, `memory.proposed` is a *memory-fabric* event: `postgres-memory-fabric.ts` writes it to `memory_events` and never touches the activity log, and `CollaborationMemoryServiceOptions` has no activity port to enqueue with. So without this task, Tasks 6 and 7 would build a consumer and two routes over a queue nothing fills, and their tests would seed the queue by hand — green tests over a feature that does nothing.

**Files:**
- Modify: `apps/api/src/ports.ts` (`MemoryPorts` gains `activity`)
- Modify: `apps/api/src/collaboration-memory.ts` (options, and the enqueue inside `propose`)
- Modify: `apps/api/src/main.ts` (pass `ports.activity`)
- Test: `apps/api/test/memory-routes.test.ts`, `apps/api/test/memory-agent-start-live.test.ts`

**Interfaces:**
- Consumes: `ActivityPort.append` (Task 4's `claimedUntil` is irrelevant here; the append itself is unchanged since 0010).
- Produces: every accepted `memory.proposed` memory event is accompanied by one `activity_events` row of type `memory.proposed` and one `outbox_events` row, so Task 6 has something to claim.

- [ ] **Step 1: Write the failing test**

In `apps/api/test/memory-routes.test.ts`, after the existing propose test. Its `startApi` already builds an `activity` port and passes `memoryPorts`; add `activity` to that object in Step 4.

```ts
test("a proposal reaches the queue, so a drain has something to claim", async (t) => {
  const { baseUrl, signInAs, activity } = await startApi(t);
  const token = await signInAs(EDITOR, "editor");

  const response = await post(proposeUrl(baseUrl), proposalBody(), token);
  assert.equal(response.status, 201);

  const queued = await activity.listOutbox(WORKSPACE, { status: "pending" });
  assert.equal(queued.length, 1);
  const [row] = queued;
  assert.ok(row);

  const event = await activity.findEvent(WORKSPACE, row.eventId);
  assert.ok(event, "the outbox row must name a real activity event");
  // The type the projection branches on, and the payload it parses. If either
  // drifts, `projectEvent` answers "nobody" and no notification is written —
  // silently, because totality is the projection's job.
  assert.equal(event.type, "memory.proposed");
  assert.equal(
    memoryContentPayloadSchema.safeParse(event.payload).success,
    true,
    "the queued payload must be the one memoryContentPayloadSchema accepts",
  );
  // Session-less on purpose: `activity_events` carries
  // `check ((session_id is null) = (session_sequence is null))`, and the
  // per-session cursor belongs to the agent engine. A proposal is a
  // workspace-level fact.
  assert.equal(event.sessionId, undefined);
});
```

Return `activity` from `startApi`'s `Api` type so the test can read the queue.

- [ ] **Step 2: Run it to watch it fail**

```bash
node --test apps/api/test/memory-routes.test.ts
```

Expected: FAIL — `queued.length` is 0, because nothing enqueues.

- [ ] **Step 3: Give the service an activity port**

In `apps/api/src/ports.ts`:

```ts
export type MemoryPorts = {
  readonly memory: MemoryPort;
  readonly memberships: MembershipPort;
  /**
   * The durable log a proposal is published to, and therefore the queue the
   * notification drain reads.
   *
   * Required, not optional: a memory store with no log would accept proposals
   * nobody is ever told about, and "the notification silently does not happen"
   * is the failure this field exists to make unrepresentable.
   */
  readonly activity: ActivityPort;
};
```

In `apps/api/src/collaboration-memory.ts`, add `readonly activity: ActivityPort;` to `CollaborationMemoryServiceOptions` and destructure it.

- [ ] **Step 4: Enqueue in `propose`**

After `const result = await memory.append(draft);` and **before** `afterAppend`, add a function and call it. The order is load-bearing — see Step 5.

```ts
/**
 * Publish the proposal to the durable log, which is what enqueues it.
 *
 * WHY SESSION-LESS
 *
 * `activity_events` carries `check ((session_id is null) = (session_sequence is
 * null))`, and a session-bound event must carry the engine's next number for
 * that session. Reading that number here and writing it back is a race the port
 * would have to resolve, and the cursor belongs to the engine that owns the
 * session — not to the memory route. A proposal is a workspace-level fact, so
 * it travels without a session and takes only a `workspace_sequence`.
 *
 * WHY THE MEMORY EVENT'S ID
 *
 * The two rows describe one event, and the same id makes the linkage obvious
 * rather than a join. `activity_events.id` is its own primary key in its own
 * table, so nothing collides, and a repeated append of the same id is the
 * port's `duplicate` — which is exactly the answer a retry wants.
 */
const enqueue = async (
  activity: ActivityPort,
  workspaceId: WorkspaceId,
  actorId: UserId,
  draft: MemoryEventDraft,
): Promise<void> => {
  const queued = await activity.append({
    outboxId: randomUUID(),
    eventId: draft.eventId,
    workspaceId,
    actorId,
    type: "memory.proposed",
    schemaVersion: 1,
    payload: draft.payload,
    occurredAt: draft.occurredAt,
  });
  // `appended` and `duplicate` are both success: a duplicate means the row is
  // already there and the queue already has its work.
  if (queued.status === "event-id-reused" || queued.status === "session-sequence") {
    // Neither is reachable from a freshly minted id with no session, so one of
    // them means this code is wrong. Throwing is better than a proposal that
    // reports success and notifies nobody.
    throw new Error(`memory.proposed could not be queued: ${queued.status}`);
  }
};
```

Call it in `propose`, after the rejection check:

```ts
    const result = await memory.append(draft);
    if (result.status !== "rejected") {
      await enqueue(activity, input.workspaceId, input.actorUserId, draft);
    }
    return afterAppend(memory, input.workspaceId, input.memoryId, result);
```

- [ ] **Step 5: Reason about the ordering, and write the reasoning down**

The two writes cannot share a transaction: `MemoryPort.append` and `ActivityPort.append` each own theirs. So one of them can succeed alone, and the order decides which failure is possible:

- **Memory first (chosen).** If the enqueue fails, the proposal is stored and nobody is told. The request throws, so the caller sees a failure rather than a false success.
- **Enqueue first.** If the memory write then fails, the queue holds an event whose proposal was rejected, and the drain notifies the owners about a memory that does not exist. A notification for nothing is worse than a missing notification, because the owner will act on it.

The residual gap, stated rather than papered over: a failed enqueue is **not** repaired by retrying the request, because `propose` mints a fresh `eventId` per call — so a retry is a second proposal rather than a replay of the first. Closing that means deriving `eventId` from the `idempotencyKey` (`propose:${memoryId}:1`), which the log does not dedupe on today. Recorded here as the follow-up; do not do it in this slice.

Put that reasoning in a comment above the call, in the code, where the next person will read it.

- [ ] **Step 6: Compose it**

`apps/api/src/main.ts` builds `memoryPorts` from `ports`; add `activity: ports.activity`. The two test call sites (`memory-routes.test.ts`, `memory-agent-start-live.test.ts`) pass it too — the latter already has `ports.activity` in scope from `createPostgresPorts`.

- [ ] **Step 7: Run the tests**

```bash
node --test apps/api/test/memory-routes.test.ts
node --test apps/api/test/memory-agent-start-live.test.ts
node --test "packages/memory-core/test/**/*.test.ts"
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

Expected: pass, `tsc` 0. Any other `MemoryPorts` construction fails to typecheck and names itself.

- [ ] **Step 8: Commit**

```bash
git add apps/api/src/ports.ts apps/api/src/collaboration-memory.ts apps/api/src/main.ts apps/api/test/memory-routes.test.ts apps/api/test/memory-agent-start-live.test.ts
git commit -m "feat(api): a proposal reaches the queue, which nothing was filling"
```

---

### Task 6: The consumer

**Files:**
- Modify: `apps/api/src/ports.ts` (`NotificationPort`, and the `listOutbox` doc)
- Create: `apps/api/src/adapters/postgres-notifications.ts`
- Create: `apps/api/src/adapters/memory-notifications.ts`
- Create: `apps/api/src/notifications.ts` (the service)
- Test: `apps/api/test/notifications.test.ts` (create), `apps/api/test/adapters/postgres-notifications-live.test.ts` (create)

**Interfaces:**
- Consumes: Task 3's `listOwners`, Task 4's `claimPending`/`markDelivered`/`markFailed`/`markAbandoned`, Task 5's `projectEvent`, `findEvent`, `retryDelayMs` from `@codehaven/collaboration-domain`.
- Produces: `createNotificationService({ notifications, activity, memberships, now? })` with `drain({ workspaceId, limit })` and `list({ recipientId, workspaceId, limit })` and `markRead({ recipientId, notificationId })`. Task 7 wires the routes to these.

- [ ] **Step 1: Write the failing tests**

Create `apps/api/test/notifications.test.ts` with fakes for the three ports:

```ts
test("a shared proposal notifies the owners and the row is delivered once", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  const first = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(first.delivered, 1);
  assert.equal(first.notified, 1);
  assert.deepEqual(activity.delivered, [EVENT_ID]);

  // Draining again finds nothing: the row is delivered, so it is not claimed.
  const second = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(second.claimed, 0);
});

test("the same event twice writes one notification", async () => {
  // The consumer crashed after writing and before marking, so the row comes
  // back. The unique (recipient_id, event_id) is what makes the retry a no-op
  // instead of a second notification for the same proposal.
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  activity.requeue(EVENT_ID);
  const again = await service.drain({ workspaceId: WORKSPACE, limit: 10 });

  assert.equal(again.delivered, 1);
  assert.equal(activity.stored.length, 1);
});

test("a projection that throws is a failed delivery with a backoff, not a crash", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  const activityPorts = {
    ...activity.ports,
    activity: { ...activity.ports.activity, findEvent: async () => { throw new Error("store is down"); } },
  };
  const service = createNotificationService({ ...activityPorts, now: fixedClock });

  const result = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(result.failed, 1);
  // `consumer_threw` is a code, not a message: the log rule applies to the queue.
  assert.deepEqual(activity.failed, [{ outboxId: OUTBOX_ID, code: "consumer_threw" }]);
});

test("an event that keeps failing is abandoned rather than retried forever", async () => {
  const activity = fakeActivity({ events: [proposalEvent("workspace_shared")], owners: [OWNER] });
  activity.setAttempts(OUTBOX_ID, MAX_ATTEMPTS - 1);
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.deepEqual(activity.abandoned, [{ outboxId: OUTBOX_ID, code: "consumer_threw" }]);
});

test("an unknown event type is delivered with no notification", async () => {
  const activity = fakeActivity({ events: [unknownEvent()], owners: [OWNER] });
  const service = createNotificationService({ ...activity.ports, now: fixedClock });

  const result = await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  assert.equal(result.delivered, 1);
  assert.equal(result.notified, 0);
});

test("a list returns only the caller's notifications, newest first", async () => {
  // Two recipients, two rows. The query filters on recipient; the test is what
  // makes that filter a guarantee rather than a convention, because the table's
  // policies isolate tenants and not people.
  const service = createNotificationService({ ...memoryPorts(), now: fixedClock });
  await service.drain({ workspaceId: WORKSPACE, limit: 10 });

  const mine = await service.list({ recipientId: OWNER, workspaceId: WORKSPACE, limit: 10 });
  assert.equal(mine.length, 1);
  const theirs = await service.list({ recipientId: OTHER_OWNER, workspaceId: WORKSPACE, limit: 10 });
  assert.equal(theirs.length, 1);
  assert.notEqual(mine[0]?.notificationId, theirs[0]?.notificationId);
});

test("marking read is idempotent and refuses another person's row", async () => {
  const service = createNotificationService({ ...memoryPorts(), now: fixedClock });
  await service.drain({ workspaceId: WORKSPACE, limit: 10 });
  const [row] = await service.list({ recipientId: OWNER, workspaceId: WORKSPACE, limit: 10 });
  assert.ok(row);

  const first = await service.markRead({ recipientId: OWNER, notificationId: row.notificationId });
  assert.equal(first.ok, true);
  const again = await service.markRead({ recipientId: OWNER, notificationId: row.notificationId });
  assert.equal(again.ok, true);
  // A second acknowledgement does not move the timestamp: the first read is the
  // fact, and a timestamp that moves on every refresh is not a fact.
  assert.equal(again.ok && again.value.readAt, first.ok && first.value.readAt);

  const stolen = await service.markRead({
    recipientId: OTHER_OWNER,
    notificationId: row.notificationId,
  });
  assert.equal(stolen.ok, false);
});
```

Write the `fakeActivity`, `memoryPorts`, `proposalEvent`, `unknownEvent` helpers in the same file. `memoryPorts()` builds the real memory adapters so the dedup and read paths run against real code.

- [ ] **Step 2: Run them to watch them fail**

```bash
node --test apps/api/test/notifications.test.ts
```

Expected: FAIL — `Cannot find module '../src/notifications.ts'`.

- [ ] **Step 3: Add the notification port**

In `apps/api/src/ports.ts`:

```ts
export type StoredNotification = {
  readonly notificationId: NotificationId;
  readonly workspaceId: WorkspaceId;
  readonly recipientId: UserId;
  readonly kind: NotificationKind;
  readonly eventId: EventId;
  readonly subjectId: string;
  readonly createdAt: string;
  readonly readAt?: string;
};

/**
 * The notification store.
 *
 * `append` is deduped by `(recipient_id, event_id)` and reports whether it
 * wrote: a consumer that retries after a crash between the write and the queue
 * mark must be able to run the same append again and have it be a no-op. That
 * is why it returns `"written" | "duplicate"` rather than `void` — a caller that
 * cannot tell the two apart cannot count what it delivered.
 */
export type NotificationPort = {
  readonly append: (
    input: {
      readonly notificationId: NotificationId;
      readonly workspaceId: WorkspaceId;
      readonly recipientId: UserId;
      readonly kind: NotificationKind;
      readonly eventId: EventId;
      readonly subjectId: string;
      readonly createdAt: string;
    },
  ) => Promise<"written" | "duplicate">;
  readonly listForRecipient: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    limit: number,
  ) => Promise<readonly StoredNotification[]>;
  readonly findForRecipient: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    notificationId: NotificationId,
  ) => Promise<StoredNotification | undefined>;
  /** `false` when the row is absent, in another workspace, or not this recipient's. */
  readonly markRead: (
    workspaceId: WorkspaceId,
    recipientId: UserId,
    notificationId: NotificationId,
    at: string,
  ) => Promise<boolean>;
};
```

- [ ] **Step 4: Write the two adapters**

`apps/api/src/adapters/postgres-notifications.ts` — follow `postgres-snapshots.ts`: a `NotificationRow` type, a `COLUMNS` constant, a `toStored` mapper, and a context helper for each statement.

**Which context helper, and why it is not the same one everywhere.** `withSetting` in `postgres-context.ts` applies exactly one setting per transaction, and there is no helper that applies two. That is not a limitation to work around — it matches the policies. 0018's insert policy reads `codehaven.workspace_id` and its select and update policies read `codehaven.user_id`, so:

- `append` goes through `inWorkspace(pool, workspaceId, …)` — the tenant predicate is what refuses a write into another workspace's list.
- `listForRecipient`, `findForRecipient` and `markRead` go through `asUser(pool, recipientId, …)` — the recipient predicate is the whole policy.

Using `inWorkspace` for the reads would leave `codehaven.user_id` unset, so `recipient_id = nullif(current_setting('codehaven.user_id', true), '')::uuid` matches nothing and the list comes back empty **silently**. That failure mode is worth naming because the negative tests would still pass: "an editor sees nothing" is satisfied by a query that sees nothing for anybody, and only the positive case — the owner seeing their own row — would go red.

`append` is:

```ts
  const appended = await client.query<{ id: string }>(
    `insert into notifications
       (id, workspace_id, recipient_id, kind, event_id, subject_id, created_at)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (recipient_id, event_id) do nothing
     returning id`,
    [...],
  );
  return appended.rowCount === 1 ? "written" : "duplicate";
```

`markRead` is a conditional update that keeps the first timestamp:

```sql
update notifications
   set read_at = coalesce(read_at, $4)
 where workspace_id = $1 and recipient_id = $2 and id = $3
returning ...
```

`apps/api/src/adapters/memory-notifications.ts` — an array plus the injected `now`, deduping on `(recipientId, eventId)`.

- [ ] **Step 5: Write the service**

Create `apps/api/src/notifications.ts`. The drain is the heart:

```ts
/** How many rows one drain takes. Small on purpose: a read triggers it. */
export const DRAIN_LIMIT = 20;

/** After this many failed attempts a row is abandoned rather than retried. */
export const MAX_ATTEMPTS = 5;

/**
 * The outbox's first consumer.
 *
 * WHY A READ TRIGGERS IT
 *
 * `outbox_events` is under `force row level security` and every read needs a
 * workspace id up front. There is no `BYPASSRLS`, no `security definer`, and no
 * way to enumerate tenants — ADR-0002 rejected all three — so a background loop
 * cannot ask "which workspaces have pending rows". The honest trigger is
 * therefore someone in the workspace asking for their notifications, which is
 * also the only moment a notification is worth delivering.
 *
 * The consequence is stated rather than hidden: a workspace nobody touches
 * accumulates pending rows, and they are delivered the next time anyone in it
 * reads. That is a delivery latency, not a loss.
 *
 * WHY A FAILED DRAIN DOES NOT FAIL THE READ
 *
 * The person asked for their list, not for a delivery. A drain that threw would
 * cost them the list, and the failure is already recorded on the row as
 * `last_error_code` — which is more durable than a 500.
 */
```

and the per-row body:

```ts
  // Once per drain, not once per row. The owners of a workspace do not change
  // inside one batch, and this read is a query inside a transaction — doing it
  // per row would make a 20-row drain issue 20 identical queries every time
  // somebody opens their notification list.
  const owners = await memberships.listOwners(workspaceId);

  for (const row of claimed) {
    const event = await activity.findEvent(workspaceId, row.eventId);
    if (event === undefined) {
      // The outbox row references an event that is gone. It cannot be delivered
      // and cannot be retried into existence, so it is abandoned rather than
      // looping.
      await activity.markAbandoned(workspaceId, row.outboxId, "event_missing");
      abandoned += 1;
      continue;
    }
    const recipients = projectEvent({
      type: event.type,
      payload: event.payload,
      actorId: event.actorId,
      owners,
    });
    for (const recipient of recipients) {
      await notifications.append({
        notificationId: randomUUID() as NotificationId,
        workspaceId,
        recipientId: recipient.recipientId,
        kind: recipient.kind,
        eventId: event.eventId,
        subjectId: recipient.subjectId,
        createdAt: now().toISOString(),
      });
    }
    await activity.markDelivered(workspaceId, row.outboxId, now().toISOString());
    delivered += 1;
    notified += recipients.length;
  }
```

Each row is wrapped so a throw becomes `markFailed` with `retryDelayMs(row.attempts)` and, at `MAX_ATTEMPTS`, `markAbandoned`.

- [ ] **Step 6: Run the tests, then the live one**

```bash
node --test apps/api/test/notifications.test.ts
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test apps/api/test/adapters/postgres-notifications-live.test.ts
node node_modules/typescript/bin/tsc -p tsconfig.test.json
```

The live test must prove the unique constraint, not the service: insert the same `(recipient_id, event_id)` twice through the adapter and assert `"written"` then `"duplicate"`, and that the table holds one row.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/ports.ts apps/api/src/notifications.ts apps/api/src/adapters/postgres-notifications.ts apps/api/src/adapters/memory-notifications.ts apps/api/test/notifications.test.ts apps/api/test/adapters/postgres-notifications-live.test.ts
git commit -m "feat(api): the outbox drains, and a proposal reaches the owner who must approve it"
```

---

### Task 7: The routes, and the isolation that only a query can give

**Files:**
- Modify: `apps/api/src/server.ts` (route tails, dispatch, two cases)
- Modify: `apps/api/src/audit.ts` (`AuditAction`)
- Modify: `apps/api/src/main.ts` (compose the notification ports)
- Modify: `apps/api/src/adapters/postgres.ts` (return the new port in `PostgresPorts`)
- Test: `apps/api/test/notification-routes.test.ts` (create), `apps/api/test/composition.test.ts`

**Interfaces:**
- Consumes: Task 6's `createNotificationService`.
- Produces: `GET /v1/workspaces/:id/notifications`, `POST /v1/workspaces/:id/notifications/:notificationId/read`.

- [ ] **Step 1: Write the failing test**

Create `apps/api/test/notification-routes.test.ts` by copying `snapshot-routes.test.ts`'s harness — that file is the shape, and it has no `startTestApi`: it builds `createApiServer` over memory ports, calls `server.listen(0)`, and signs in through the identity-header seam to get a token per person. There is no `as(user).get(...)` helper anywhere in this repo; write the same `get`/`post` helpers that file has, taking a token.

```ts
// Seeded through the real producer, not by writing the queue by hand. Task 5b
// made `POST …/memories` enqueue a `memory.proposed` activity event, so posting
// a proposal is what puts work on the queue — and this test then proves the
// whole chain: proposal → queue → drain → notification → list. Hand-seeding the
// outbox would have skipped the two links that were missing until 5b.
//
// The body is the memory route's, which is NOT the event payload: the server
// derives `status`, `revision` and `actor` itself, and the request carries only
// the content. `memory-routes.test.ts`'s `content()` helper is the reference.
const propose = async (baseUrl: string, token: string, proposer: UserId) =>
  post(
    `${baseUrl}/v1/workspaces/${WORKSPACE}/memories`,
    {
      memoryId: MEMORY,
      scope: "workspace_shared",
      kind: "decision",
      statement: "the deploy runs from main",
      claims: [],
      anchors: [{ kind: "file", path: "apps/api/src/server.ts", contentHash: HASH }],
      sourceRefs: [{ kind: "user_confirmed", refId: "ref-1", capturedAt: START }],
      confidence: 0.6,
      reasonCode: "user_confirmed",
    },
    token,
  );

test("the list drains the workspace and returns only the caller's rows", async (t) => {
  const { baseUrl, notificationsUrl, get, signInAs } = await startApi(t);
  const proposer = await signInAs(PROPOSER, "owner");
  assert.equal((await propose(baseUrl, proposer.token, PROPOSER)).status, 201);
  const owner = await signInAs(OWNER, "owner");

  const response = await get(notificationsUrl, owner.token);
  assert.equal(response.status, 200);
  const body = notificationListResultSchema.parse(response.body);
  assert.equal(body.notifications.length, 1);
  assert.equal(body.notifications[0]?.kind, "memory.review");

  // The proposer is an owner too, and is not notified about their own proposal.
  const theirs = await get(notificationsUrl, proposer.token);
  assert.deepEqual(notificationListResultSchema.parse(theirs.body).notifications, []);
});
```

`startApi` therefore needs more than the notification ports: `memoryPorts: { memory, memberships, activity }` (Task 5b made `activity` a member), the notification service, and the same `activity` instance shared between them — one instance, or the proposal lands in a queue the drain does not read. The proposer must be `editor` or above and the memory `workspace_shared`, or the propose route refuses and the test fails at the `201`.

The other three tests follow the same shape: a same-tenant editor sees an empty list (the policies isolate tenants, not people — this is the query's guarantee and the test is what makes it one); the recipient's own `POST …/read` answers 200 with a non-null `readAt` while an editor's answers 404, because a row they cannot see is indistinguishable from one that does not exist; and a caller with no membership is refused 403.

- [ ] **Step 2: Run it to watch it fail**

```bash
node --test apps/api/test/notification-routes.test.ts
```

Expected: FAIL — 404, because no case matches the route.

- [ ] **Step 3: Add the route tails and cases**

In `apps/api/src/server.ts`, beside the other tails:

```ts
const WORKSPACE_NOTIFICATION_TAIL = new RegExp(
  `^(${UUID_SEGMENT})/notifications(?:/(${UUID_SEGMENT})/read)?$`,
);
```

Add the two cases. The list drains first and ignores a drain failure:

```ts
        case "GET /v1/workspaces/:id/notifications": {
          const caller = await notificationCaller(request, matched);
          if (!caller.ok) {
            sendError(response, caller.response);
            return;
          }
          // The drain is the delivery, and it is best-effort by design: the
          // person asked for their list, and a failed delivery is already
          // recorded on the queue row. A throw here would cost them the list.
          await caller.service.drain({ workspaceId: caller.workspaceId, limit: DRAIN_LIMIT });
          const result = await caller.service.list({
            recipientId: caller.actorUserId,
            workspaceId: caller.workspaceId,
            limit: NOTIFICATION_PAGE_LIMIT,
          });
          sendJson(response, 200, notificationListResultSchema.parse({ notifications: result }));
          return;
        }
```

`notificationCaller` authenticates, resolves the workspace id from `matched`, and calls `authorize` with **`"activity.read"`** and `kind: "activity"`.

Do not invent a `"notification.read"` action or a `"notification"` resource kind. `authorize` validates the kind against `AUTHORIZABLE_RESOURCE_KINDS`, and the contracts derive `resourceKinds` from the schema options rather than from a hand-written list — so a new kind is a contracts change with a wider blast radius than this route needs. `activity.read` is `ALL_ROLES` and says the true thing: a notification is delivered from this workspace's activity log, and the question the route asks is "may this person read this workspace's activity", which is membership. The per-person narrowing is not the matrix's job and must not be pushed into it: it is the recipient predicate in the query and in the table's policies, and the second route test is what holds it.

- [ ] **Step 4: Add the audit action**

In `apps/api/src/audit.ts`, extend the union with `"notification.read"`, and record `{ kind }` only — never the subject's content.

- [ ] **Step 5: Compose it**

In `apps/api/src/adapters/postgres.ts`, construct `createPostgresNotificationPort(pool)` once and return it as `notifications` on `PostgresPorts`; in `apps/api/src/main.ts`, build the service with `{ notifications, activity, memberships }` and pass it to `createApiServer`.

- [ ] **Step 6: Run the tests**

```bash
node --test apps/api/test/notification-routes.test.ts apps/api/test/composition.test.ts
node --test "apps/api/test/**/*.test.ts"
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Expected: pass, both typechecks 0, biome 0. `composition.test.ts` asserts the port wiring; add the new port to its assertions.

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/server.ts apps/api/src/audit.ts apps/api/src/main.ts apps/api/src/adapters/postgres.ts apps/api/test/notification-routes.test.ts apps/api/test/composition.test.ts
git commit -m "feat(api): a person can read their notifications, and only their own"
```

---

### Task 8: The evidence bundle

**Files:**
- Create: `docs/evidence/2026-10-31-s6-outbox-drain.md`
- Modify: `docs/superpowers/plans/2026-10-25-forward-roadmap.md` (the S6 paragraph)
- Modify: `nextsteps.md` (CP7 rows)

- [ ] **Step 1: Run every gate and record the numbers**

```bash
node node_modules/typescript/bin/tsc --build; echo "build=$?"
node node_modules/typescript/bin/tsc -p tsconfig.test.json; echo "test-tsc=$?"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .; echo "biome=$?"
node --test "packages/contracts/test/**/*.test.ts" 2>&1 | grep -E "^# (tests|pass|fail)"
node --test "packages/collaboration-domain/test/**/*.test.ts" 2>&1 | grep -E "^# (tests|pass|fail)"
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test node --test "apps/api/test/adapters/*.test.ts" 2>&1 | grep -E "^# (tests|pass|fail|skipped)"
node --test "apps/api/test/**/*.test.ts" 2>&1 | grep -E "^# (tests|pass|fail|skipped)"
```

- [ ] **Step 2: Write the bundle**

It must contain, at minimum: a table mapping each of this slice's claims to a test name; the commands with exit codes read **without a pipe**; the Windows baseline by test name; and a "what this does not prove" section stating all of:

- **`memory.approved` notifies nobody.** The approved payload names the approver, not the proposer, so the proposer cannot be addressed without a lookup this slice does not do.
- **Delivery is triggered by a read.** A workspace nobody touches delivers nothing until someone does. There is no background loop, because RLS gives no way to enumerate tenants and ADR-0002 forbids the three ways out.
- **Per-person isolation is the query's, not the table's.** The `select` policy is on `recipient_id` via `codehaven.user_id`; the insert policy is the tenant's, because the consumer writes for other people. A drain therefore runs in a workspace context and a read in a user context — two transactions on one GET.
- **No second process was actually run.** The claim protocol is proven by two concurrent `claimPending` calls over one pool, which is the same contention a second process produces, but it is not two API processes.
- **`retryDelayMs` is a 5 s ceiling.** A poison event costs one failed delivery every 5 s until `MAX_ATTEMPTS` abandons it; the abandonment is tested, the timing is not.
- **Nothing paints a notification.** This is the data half of CP7's notifications; the surface is a display task and belongs to the UI lane.

- [ ] **Step 3: Update the two planning documents**

In the roadmap's §S6, replace "**Gate.** …" with a "Landed" paragraph naming what closed and what did not. In `nextsteps.md`, change the CP7 rows: `- [ ] CP7.5 the outbox consumer` becomes `- [P]`, and `- [ ] notifications` becomes `- [P] the data half; nothing paints one`.

- [ ] **Step 4: Commit**

```bash
git add docs/evidence/2026-10-31-s6-outbox-drain.md docs/superpowers/plans/2026-10-25-forward-roadmap.md nextsteps.md
git commit -m "docs(evidence): what the drain proves, and the four things it does not"
```

---

## Self-review

**1. Spec coverage.** The roadmap's S6 names: the review queue and deduplicated notifications derived from durable events (Tasks 5-7), the outbox's first consumer closing ADR-0005's debt (Tasks 2, 4, 6), edit and archive verbs (not here — they are CP7 items with their own slices), anchor re-resolution (not here), overlap warnings and advisory leases (not here), the accessibility pass (a display task). `nextsteps.md`'s three CP7 rows: the outbox consumer (Tasks 2, 4, 6), notifications (Tasks 1-7), the review-queue **UI** (not here — display). So this plan closes two of the three rows' data halves and says so.

**2. Placeholder scan.** Every code step carries real code except three places that say "follow the file's existing pattern" — the memory membership port, the two adapters' row mappers, and the route's caller helper — because those files are large and the neighbouring code is the specification. Each names the file to read. No step says "handle errors appropriately"; each failure path names its code (`consumer_threw`, `event_missing`) and its classification.

**3. Type consistency.** `claimPending(workspaceId, limit, leaseUntil)` (Task 4) is what Task 6 calls. `projectEvent` returns `NotificationRecipient[]` with `{ recipientId, kind, subjectId }` (Task 5) and Task 6 reads exactly those three. `NotificationPort.append` returns `"written" | "duplicate"` (Task 6) and the live test asserts both. `StoredNotification.readAt` is `string | undefined` at the port and `null` on the wire (Task 1) — the adapters do the conversion, and the route parses through `notificationSchema`, so an `undefined` reaching the wire fails loudly rather than shipping an absent field.

**4. One thing this plan deliberately does not do.** It does not start a background loop. Under this RLS model there is no way to enumerate tenants, and adding one would need the `BYPASSRLS` or `security definer` escape that ADR-0002 rejected. If a future slice needs push delivery, the honest first step is a decision about that, not a loop written around it.
