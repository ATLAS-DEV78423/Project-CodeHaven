# Task 2 report — Memory domain core

Status: **DONE_WITH_CONCERNS** (implementation complete and green; the concerns are brief
ambiguities that had to be resolved by interpretation, listed in full below).

## Files created

Source:

- `packages/memory-core/src/ids.ts` — `deriveDeterministicId`, `deriveEntityId`, `deriveClaimId`,
  `deriveEdgeId`.
- `packages/memory-core/src/policy.ts` — `MemoryPolicy`, `createDefaultMemoryPolicy`.
- `packages/memory-core/src/claims.ts` — `CanonicalClaimTuple`, `claimTuple`, `claimTupleKey`,
  `claimsConflict`.
- `packages/memory-core/src/conflicts.ts` — `MemoryConflictSet`, `detectConflicts`.
- `packages/memory-core/src/graph-projector.ts` — `MemoryEntity`, `MemoryGraphEdge`, `projectGraph`.
- `packages/memory-core/src/replay.ts` — `ProjectionRejectionCode`, `ProjectionResult`,
  `MemorySnapshot`, `MemoryProjection`, `createMemoryProjection`.

Tests:

- `packages/memory-core/test/policy.test.ts`
- `packages/memory-core/test/claims.test.ts`
- `packages/memory-core/test/conflicts.test.ts`
- `packages/memory-core/test/replay.test.ts`
- `packages/memory-core/test/graph-projector.test.ts`

Nothing else was created or modified. No `src/index.ts` was written, no `pnpm install`, no
`tsc --build`, no `pnpm typecheck`, no commit/stage/push.

## Test command and result

```sh
node --test packages/memory-core/test/policy.test.ts packages/memory-core/test/claims.test.ts packages/memory-core/test/conflicts.test.ts packages/memory-core/test/replay.test.ts packages/memory-core/test/graph-projector.test.ts
```

Final result: **tests 39, pass 39, fail 0, skipped 0, todo 0** (node v26.7.0, native type
stripping).

TDD order was followed: the five test files were written first and run against the empty package
(`tests 5, pass 0, fail 5` — every file failed because `../src/*.ts` did not exist), then the
modules were implemented and the suite went green.

The test names are exactly the ones listed in the brief's TDD steps, plus two extra policy tests
for behaviour the brief specifies but did not list a test for: the `ownerUserId` option restriction,
and `canPropose` for a private scope.

## Verification beyond the test command

- `pnpm exec biome check --formatter-enabled=false packages/memory-core` → `Checked 15 files, no
  fixes applied` (clean, no diagnostics).
- `pnpm exec biome format packages/memory-core` → `Checked 15 files, no fixes applied` (clean).
- Because `tsc --build` / `pnpm typecheck` were ruled out (parallel-agent build race), type
  correctness was checked with a read-only, non-emitting compiler pass over only my files:

  ```sh
  pnpm exec tsc --ignoreConfig --noEmit --strict --target ES2023 --lib ES2023 --module nodenext \
    --moduleResolution nodenext --moduleDetection force --noUncheckedIndexedAccess \
    --exactOptionalPropertyTypes --noImplicitOverride --noFallthroughCasesInSwitch \
    --verbatimModuleSyntax --erasableSyntaxOnly --allowImportingTsExtensions --isolatedModules \
    --skipLibCheck packages/memory-core/src/{ids,policy,claims,conflicts,graph-projector,replay}.ts \
    packages/memory-core/test/{policy,claims,conflicts,replay,graph-projector}.test.ts
  ```

  Result: no output (no type errors). This pass writes nothing, so it cannot race the other
  agent's build.
- Derived ids were checked against the contract's branded schemas: `deriveEntityId`,
  `deriveClaimId` and the derived conflict-set id all satisfy `uuidSchema` /
  `memoryEntityIdSchema` / `memoryClaimIdSchema` / `conflictSetIdSchema`, and are stable across
  calls.

## Interpretations of the brief

Every place the brief was silent or self-inconsistent, and what I chose:

1. **`detectConflicts` signature.** The brief declares `detectConflicts(claims)` but
   `MemoryConflictSet` requires `workspaceId` and `openedAt`, neither of which can be derived from
   claims (claims carry no workspace and no timestamp). I added an **optional** second parameter:
   `options?: WorkspaceId | { workspaceId?: WorkspaceId; openedAt?: string }`. The brief's
   one-argument call form still type-checks and works. Defaults when omitted: workspace
   `00000000-0000-0000-0000-000000000000` (null UUID) and `1970-01-01T00:00:00.000Z`. The union
   accepts a positional `WorkspaceId` as well as an options object, so a later task can call it
   either way.
2. **Conflict grouping.** The brief says "groups active claims by tuple key, finds the groups that
   hold more than one distinct object" — but a tuple key already contains the object, so grouping
   by the full tuple key can never yield two objects. I group by `subject|predicate` and keep the
   groups that hold more than one distinct object; `memoryIds` is the sorted union of that group's
   memory ids. Two contradictory claims inside **one** memory therefore also produce a conflict
   set (one memory id, two objects).
3. **Bare-code claim objects in the graph.** `MemoryGraphEdge.to` is a `MemoryEntityId`, but a
   bare-code object carries no entity kind. I treat a bare code as kind `"resource"` (the generic
   in-vocabulary kind) for both the entity it creates and the edge's `to`.
4. **Converging claims with different entity kinds.** The tuple key uses names only, so two claims
   can converge on one edge while naming different kinds. The edge's `from`/`to` use the
   lexicographically smallest kind among the backing claims, which keeps the endpoints
   deterministic. The entity list still contains every distinct `(kind, name)` pair.
5. **First event sequence.** The projection starts at `lastEventSequence = 0`, so the brief's rule
   ("sequence must be exactly `lastEventSequence + 1`") means the first applied event must carry
   sequence `1`. A stream whose first event carries sequence `0` is rejected as `out_of_order`.
6. **`memory.cursor_acknowledged`.** It changes no memory state. It advances the projection's log
   position (`lastEventSequence`, like every other applied event) and additionally records the
   cursor from its payload in an internal `acknowledgedSequence`. I read "only advances the
   acknowledged sequence" as "touches no memory state", not "is not part of the log".
7. **Author vs. proposedBy on content events.** `author` is the payload actor, so an approved item
   is authored by the human/system approver (the contract requires an approved memory's author to
   be a user or the system). `proposedBy` keeps the original proposer across approval and edit; an
   edit keeps the existing `author`.
8. **Workspace/session ids on items.** `workspaceId` comes from the event envelope and is only
   attached for `workspace_shared` and `session_shared` (the contract forbids a workspace id on a
   private scope). `sessionId` is attached when the envelope carries one.
9. **Transition events for an unknown memory id.** The event is recorded, but no `MemoryItem` is
   invented — the projection has no statement to write, and a fabricated record would not satisfy
   `memoryItemSchema`.
10. **`memory.refreshed`.** Per the brief, the successor item is created with status `"refreshed"`
    and `supersedesMemoryId` = the predecessor, and the predecessor's **claims** become `"stale"`.
    The predecessor's *item status* is left as it was, because the brief specifies a status change
    for every other event but not for this one.
11. **`memory.edited`.** "Replaces the item content (… claims …)" is taken literally: the memory's
    old claim records are dropped and rebuilt from the payload, with status `"active"`.
12. **`memory.rejected` / `memory.archived`.** The claim records keep their own status; it is the
    item status that removes their edges from the current set (the brief only specifies claim
    status changes for superseded / possibly-stale / stale-confirmed / refreshed).
13. **Conflict sets in the projection are event-driven.** `memory.conflict_opened` opens a set for
    every competing tuple that involves the event's memory. The conflict set id is the payload's
    `conflictSetId` when present, otherwise derived from `"conflict|{workspaceId}|{subject}|{predicate}"`.
    `memory.conflict_resolved` resolves by payload id, or — if the set is unknown — by the affected
    tuple, and records `acceptedMemoryId` with status `"resolved"`. Opening a conflict also sets
    the affected item's `conflictSetId`.
14. **`"duplicate_event"` is declared but never emitted.** The brief specifies that an identical
    re-delivery is ignored (`status: "ok"`, `applied: 0`) and that a different payload under the
    same event id is rejected as `"event_id_reuse"`, so no path emits `"duplicate_event"`. It stays
    in the `ProjectionRejectionCode` union because the brief lists it there.
15. **Edge validity.** `MemoryGraphEdge.validFrom` is set to the earliest backing claim's
    `validFrom`; `validTo` is never set (the brief does not define edge validity). Claims carry
    `validFrom` = the creating event's `occurredAt`.
16. **`agent_private` reads.** "Readable only by an agent actor whose `laneId` equals the item
    author's `laneId`" is implemented for both `"agent"` and `"agent_instance"` actor kinds; a user
    actor never reads agent-private memory.
17. **`canPropose` is unconditional.** True for every scope and actor kind, including
    `agent_private`/`user_private` — private memories are proposed locally and never reach the
    shared event log (the event layer rejects private scopes with `"private_scope"`).

## Concerns

1. **The `detectConflicts` signature is a deliberate deviation** (interpretation 1). If a later
   task expects exactly one parameter, it still compiles; if it expects a required workspace id,
   it will need the optional second argument. The conflict set's `workspaceId`/`openedAt` are simply
   not derivable from the brief's inputs.
2. **The bare-code object kind is invented** (`"resource"`, interpretation 3). If the controller
   expects a different kind for a code-string object, the entity id and edge `to` will differ from
   that expectation. No contract value expresses "object with unknown kind".
3. **The first event must carry sequence `1`** (interpretation 5). A real log that starts at
   sequence `0` (the contract allows `sequence >= 0`) will be rejected as `out_of_order`. If the
   durable store starts sequences at `0`, this needs a one-line change in
   `createMemoryProjection`/`applyToState`.
4. **`memory.refreshed` leaves the predecessor's item status untouched** (interpretation 10). A
   later task that expects the predecessor's item to become `"superseded"` will see `"approved"`
   instead. The brief only specifies the claim-level change.
5. **A transition for an unknown memory creates no item** (interpretation 9). If the durable log
   can legitimately contain a transition without its proposal, that memory is invisible in the
   snapshot.
6. **The brief's `"uses"` predicate does not exist in the contract.** The closed relation
   vocabulary has no `"uses"`; the tests use `"works_on"` (and `"mentions"`, `"depends_on"`) so the
   fixtures stay inside `memoryRelationSchema`. This was caught by the type-check pass, not by the
   runtime tests, because the projection does not validate relations itself.
7. **No barrel was written** (`src/index.ts` is owned by the controller), so nothing in this task
   proves that the controller's re-exports line up with these names. Every export above matches the
   brief's names and signatures except the noted `detectConflicts` extension.
8. **The parallel agent's `src/freshness.ts` / `test/freshness.test.ts` were left untouched**; they
   import only `@codehaven/contracts` and do not interact with this task's modules. Their test
   file was not run, per the instructions.
