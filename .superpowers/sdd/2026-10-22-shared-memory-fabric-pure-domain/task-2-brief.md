### Task 2: Memory domain core — deterministic IDs, policy, claims, conflicts, replay, projection

**Files:**
- Create: `packages/memory-core/src/ids.ts`
- Create: `packages/memory-core/src/policy.ts`
- Create: `packages/memory-core/src/claims.ts`
- Create: `packages/memory-core/src/conflicts.ts`
- Create: `packages/memory-core/src/replay.ts`
- Create: `packages/memory-core/src/graph-projector.ts`
- Create: `packages/memory-core/test/policy.test.ts`
- Create: `packages/memory-core/test/claims.test.ts`
- Create: `packages/memory-core/test/conflicts.test.ts`
- Create: `packages/memory-core/test/replay.test.ts`
- Create: `packages/memory-core/test/graph-projector.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryId`, `MemoryClaimId`, `MemoryEntityId`,
  `ConflictSetId`, `MemoryScope`, `MemoryKind`, `MemoryStatus`, `MemoryActorRef`, `MemoryClaim`,
  `MemoryItem`, `MemoryEvent`, `MemoryEntityKind`, `MemoryRelation`, `UserId`, `LaneId`,
  `WorkspaceId`.
- Produces (from `@codehaven/memory-core`):

```ts
// src/ids.ts
export const deriveDeterministicId = (canonical: string): string;   // 32 hex → dashed uuid
export const deriveEntityId = (entity: { kind: MemoryEntityKind; name: string }): MemoryEntityId;
export const deriveClaimId = (memoryId: MemoryId, tupleKey: string): MemoryClaimId;
export const deriveEdgeId = (tupleKey: string): string;

// src/claims.ts
export type CanonicalClaimTuple = { subject: string; predicate: string; object: string };
export const claimTuple = (claim: MemoryClaim): CanonicalClaimTuple;
export const claimTupleKey = (tuple: CanonicalClaimTuple): string;   // "subject|predicate|object"
export const claimsConflict = (left: MemoryClaim, right: MemoryClaim): boolean;

// src/conflicts.ts
export interface MemoryConflictSet {
  conflictSetId: ConflictSetId;
  workspaceId: WorkspaceId;
  subject: string;
  predicate: string;
  memoryIds: readonly MemoryId[];
  status: "open" | "resolved";
  openedAt: string;
  acceptedMemoryId?: MemoryId;
}
export const detectConflicts = (
  claims: readonly MemoryClaim[],
  context: { workspaceId: WorkspaceId; openedAt: string },
): readonly MemoryConflictSet[];

// src/policy.ts
export interface MemoryPolicy {
  canRead(actor: MemoryActorRef, item: MemoryItem): boolean;
  canPropose(actor: MemoryActorRef, scope: MemoryScope): boolean;
  canApprove(actor: MemoryActorRef, item: MemoryItem): boolean;
  canArchive(actor: MemoryActorRef, item: MemoryItem): boolean;
}
export const createDefaultMemoryPolicy = (options?: { ownerUserId?: UserId }): MemoryPolicy;

// src/graph-projector.ts
export interface MemoryEntity {
  id: MemoryEntityId;
  kind: MemoryEntityKind;
  name: string;
  label?: string;
}
export interface MemoryGraphEdge {
  id: string;
  from: MemoryEntityId;
  relation: MemoryRelation;
  to: MemoryEntityId;
  claimIds: readonly MemoryClaimId[];
  memoryIds: readonly MemoryId[];
  confidence: number;
  provenance: "confirmed" | "inferred";
  current: boolean;
  validFrom?: string;
  validTo?: string;
}
export const projectGraph = (
  claims: readonly MemoryClaim[],
  items: readonly MemoryItem[],
): { entities: readonly MemoryEntity[]; edges: readonly MemoryGraphEdge[] };

// src/replay.ts
export type ProjectionRejectionCode =
  | "event_id_reuse" | "sequence_gap" | "out_of_order" | "private_scope";
export type ProjectionResult =
  | { status: "ok"; value: MemorySnapshot; applied: number }
  | { status: "rejected"; code: ProjectionRejectionCode; message: string };
export interface MemorySnapshot {
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  edges: readonly MemoryGraphEdge[];
  conflicts: readonly MemoryConflictSet[];
  lastEventSequence: number;
}
export interface MemoryProjection {
  apply(event: MemoryEvent): ProjectionResult;
  applyBatch(events: readonly MemoryEvent[]): ProjectionResult;
  snapshot(): MemorySnapshot;
  eventsAfter(sequence: number): readonly MemoryEvent[];
  rebuild(events: readonly MemoryEvent[]): MemorySnapshot;
}
export const createMemoryProjection = (options?: { workspaceId?: WorkspaceId }): MemoryProjection;
```

**Required behavior:**

- `deriveDeterministicId` hashes its input with SHA-256 (`node:crypto`) and formats the first 32
  hex characters as a dashed lowercase UUID. It is a pure function: the same canonical string
  always yields the same id, on every machine and in every rebuild.
- `deriveEntityId` hashes `"entity|{kind}|{name}"`; `deriveClaimId` hashes
  `"claim|{memoryId}|{tupleKey}"`; `deriveEdgeId` hashes `"edge|{tupleKey}"`. The edge id therefore
  converges two memories that assert the same tuple onto one edge, while the claim id stays
  memory-scoped.
- `claimTuple` normalizes a claim into `{ subject, predicate, object }` where subject and object
  are the entity names and the object may be a bare code string. `claimTupleKey` joins them with
  `|`. Names are codes, so the key never contains a delimiter ambiguity.
- `claimsConflict` is true when two claims share subject and predicate, hold different objects, and
  both have status `"active"`.
- `detectConflicts` groups active claims by subject and predicate, finds the groups that hold more
  than one distinct object, and returns one `MemoryConflictSet` per group. The conflict set id is
  derived from `"conflict|{workspaceId}|{subject}|{predicate}"`, so opening a second conflicting
  memory does not change the id. `memoryIds` are sorted. The workspace id and the open time are
  required inputs — a conflict set never carries a placeholder workspace or a sentinel timestamp.
  An empty input returns an empty array.
- `createDefaultMemoryPolicy` implements the fabric §1.2 matrix:
  - `canRead`: `workspace_shared` and `session_shared` are readable by any actor in the workspace
    (workspace membership is CP2's authorization concern, not this package's); `user_private` and
    `portable_user` are readable only by an actor whose `ownerUserId` equals the item author's
    `ownerUserId`; `agent_private` is readable only by an agent actor whose `laneId` equals the
    item author's `laneId`.
  - `canPropose`: true for every scope and every actor kind — an agent may propose.
  - `canApprove`: false for `"agent"` and `"agent_instance"`; true for `"user"` and `"system"`.
  - `canArchive`: false for `"agent"` and `"agent_instance"`; true for `"user"` and `"system"`.
  - `options.ownerUserId`, when given, restricts `user_private` and `portable_user` reads to that
    owner.
- The projection keeps `items`, `claims`, `conflicts`, and the applied event log in memory.
  `apply` handles one event:
  - An event whose `eventId` was already applied is compared by canonical JSON: identical payload
    and envelope → ignored, result `status: "ok"` with `applied: 0`; different content → result
    `status: "rejected"` with code `"event_id_reuse"`.
  - An event whose `sequence` is not exactly `lastEventSequence + 1` is rejected with
    `"sequence_gap"` when it is ahead and `"out_of_order"` when it is at or below the last applied
    sequence. The first applied event of a stream may carry sequence 0 or 1; from the second event
    on, the sequence must be exactly one greater than the last applied one. A rejected event never
    mutates the projection.
  - An event whose payload scope is `agent_private` or `user_private` is rejected with
    `"private_scope"`.
  - `memory.proposed` creates a `MemoryItem` with status `"proposed"` and stores its claims with
    status `"active"` but excludes them from the current edge set.
  - `memory.approved` sets the item status to `"approved"` and makes its claims current.
  - `memory.rejected` sets the item status to `"rejected"`.
  - `memory.edited` replaces the item content (statement, claims, anchors, source refs, confidence)
    and keeps the current status.
  - `memory.superseded` sets the item status to `"superseded"` and marks its claims
    `"superseded"`; the historical claims stay queryable and their edges stay in the snapshot with
    `current: false`.
  - `memory.possibly_stale` sets the item status to `"possibly_stale"` and its claims to
    `"possibly_stale"`.
  - `memory.stale_confirmed` sets the item status to `"stale"` and its claims to `"stale"`.
  - `memory.refreshed` creates a new item with status `"refreshed"` whose `supersedesMemoryId` is
    the refreshed memory; the refreshed predecessor's item status becomes `"stale"` and its claims
    become `"stale"`, so the predecessor leaves the default agent context.
  - `memory.archived` sets the item status to `"archived"`; its edges leave the current set but
    stay in the snapshot.
  - `memory.conflict_opened` and `memory.conflict_resolved` update the conflict set for the
    affected tuple; a resolved set records `acceptedMemoryId` and status `"resolved"`.
  - `memory.cursor_acknowledged` only advances the acknowledged sequence.
  - A proposal for a memory that already exists updates it instead of duplicating it.
- `applyBatch` is atomic: it applies the events to a copy and commits only when every event
  succeeds. A failure returns `status: "rejected"` and leaves the projection exactly as it was.
- `rebuild(events)` replays a whole event stream into a fresh projection and returns its snapshot.
  The same stream always yields the same snapshot, byte for byte after JSON serialization.
- `eventsAfter(sequence)` returns the applied events whose sequence is strictly greater.
- `projectGraph` derives entities and edges from the claims and their items:
  - An entity is created for every subject and object of every claim. Its id comes from
    `deriveEntityId`, its name is the entity name, and its kind is the entity kind. Entities are
    sorted by `(kind, name, id)`.
  - Claims with the same tuple converge on one edge whose `claimIds` and `memoryIds` list every
    backing claim and memory, sorted. `confidence` is the maximum backing confidence.
    `provenance` is `"confirmed"` when every backing claim comes from an approved or refreshed
    memory and `"inferred"` otherwise.
  - An edge is `current: true` when at least one backing claim has status `"active"` and its memory
    is approved or refreshed. Edges are sorted by `(relation, from, to, id)`.
  - A proposed, rejected, archived, superseded, or stale memory never contributes a current edge.

**TDD steps:**

- [ ] **Step 1: Write the failing policy tests in `packages/memory-core/test/policy.test.ts`**

```ts
test("an agent may propose workspace memory");
test("an agent may not approve shared memory");
test("an agent may not archive shared memory");
test("a user may approve shared memory");
test("a system actor may approve shared memory");
test("a user reads their own private memory");
test("a user does not read another user's private memory");
test("an agent reads only the private memory of its own lane");
test("a workspace member reads shared memory");
```

- [ ] **Step 2: Write the failing claims and conflicts tests**

`packages/memory-core/test/claims.test.ts`:

```ts
test("a claim tuple normalizes subject, predicate, and object");
test("two claims with different objects conflict");
test("two claims with the same object do not conflict");
test("a stale claim does not conflict");
```

`packages/memory-core/test/conflicts.test.ts`:

```ts
test("competing active claims produce one conflict set");
test("a conflict set id is stable when a second claim joins");
test("a conflict set lists the competing memory ids sorted");
test("claims with distinct predicates do not conflict");
```

- [ ] **Step 3: Write the failing replay tests in `packages/memory-core/test/replay.test.ts`**

```ts
test("a proposed event creates a proposed item");
test("an approved event makes its claims current");
test("a duplicate event with an identical payload is ignored");
test("an event id reused with a different payload is rejected");
test("a sequence gap is rejected without mutating the projection");
test("an out-of-order event is rejected without mutating the projection");
test("a batch that fails applies nothing");
test("a replayed stream rebuilds an identical snapshot");
test("a superseded claim stays queryable as history");
test("an archived memory leaves the current edge set but stays in the snapshot");
test("a private scope event is rejected");
test("events after a sequence returns the later events only");
test("a refreshed event creates a successor item and stales its predecessor");
test("a conflict resolution records the accepted memory");
```

- [ ] **Step 4: Write the failing projector tests in `packages/memory-core/test/graph-projector.test.ts`**

```ts
test("two memories asserting the same tuple converge on one edge");
test("a proposed claim produces no current edge");
test("a stale claim produces no current edge");
test("entities are sorted by kind, name, and id");
test("edges are sorted by relation, from, to, and id");
test("a user-confirmed edge outranks an inferred edge in provenance");
```

- [ ] **Step 5: Run the package tests and verify they fail**

Run: `node --test packages/memory-core/test/*.test.ts`
Expected: FAIL — `../src/policy.ts` and the other modules do not exist.

- [ ] **Step 6: Implement `packages/memory-core/src/ids.ts`**

Use `createHash` from `node:crypto`. `deriveDeterministicId` returns
`[0-8]`, `[9-13]`, `[14-18]`, `[19-23]`, `[24-32]` slices of the 32 hex characters joined by `-`.

- [ ] **Step 7: Implement `packages/memory-core/src/policy.ts`**

Implement the four predicates against the fabric §1.2 matrix.

- [ ] **Step 8: Implement `packages/memory-core/src/claims.ts` and `src/conflicts.ts`**

`claimTuple` reads `claim.subject.name`, `claim.predicate`, and `claim.object` — the object's name
when it is an entity reference, otherwise the raw code string. `detectConflicts` groups by tuple
key, keeps the groups with more than one distinct object, and derives each conflict set id from
`"conflict|{workspaceId}|{subject}|{predicate}"`.

- [ ] **Step 9: Implement `packages/memory-core/src/graph-projector.ts`**

Build the entity map and the edge map from the claims, resolve each claim's backing item by
`memoryId`, and compute `current` from the claim status and the item status.

- [ ] **Step 10: Implement `packages/memory-core/src/replay.ts`**

Keep the applied events in an array for `eventsAfter`. Compare a re-delivered event with the stored
one by canonical JSON (`JSON.stringify` of a stable key order). Implement `applyBatch` by cloning
the mutable state, applying to the clone, and swapping it in on success.

- [ ] **Step 11: Run the package tests**

Run: `node --test packages/memory-core/test/*.test.ts`
Expected: PASS.

- [ ] **Step 12: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

