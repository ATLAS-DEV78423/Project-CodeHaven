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

