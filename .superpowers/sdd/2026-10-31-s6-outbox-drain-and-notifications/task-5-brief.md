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

