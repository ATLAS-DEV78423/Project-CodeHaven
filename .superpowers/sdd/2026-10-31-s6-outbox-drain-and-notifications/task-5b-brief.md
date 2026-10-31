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

