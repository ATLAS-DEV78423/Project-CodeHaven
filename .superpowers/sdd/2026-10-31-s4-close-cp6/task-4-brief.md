# Task 4 brief

Extracted from `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`. Read that file's **Global Constraints** and **File structure** sections first; they are binding and not repeated here.

### Task 4: A conflicted snapshot stops being terminal

**Why.** `recordApply` matches `state = 'reviewed'`, so once a snapshot reaches `conflicted` nothing can move it — the person resolves the files in their lane and the row still says "conflicted" forever. Migration `0016_snapshots.sql:64` already allows `merged` in the CHECK, and no code writes it. This task writes it.

**Files:**
- Create: `packages/db/migrations/0017_snapshot_merged.sql`
- Modify: `packages/contracts/src/schemas.ts` (`snapshotMetadataSchema` gains `mergedAt`)
- Modify: `apps/api/src/snapshots.ts` (`recordMerge`)
- Modify: `apps/api/src/ports.ts` (the port method)
- Modify: `apps/api/src/adapters/postgres-snapshots.ts`, `apps/api/src/adapters/memory-snapshots.ts`
- Modify: `apps/api/src/server.ts` (the `…/merge` case, after the apply case at line 3935)
- Test: `apps/api/test/snapshots.test.ts`, `apps/api/test/adapters/postgres-snapshots-live.test.ts`

**Interfaces:**
- Produces: `recordMerge(input: { workspaceId, sessionId, laneId, snapshotId, actorId }): Promise<SnapshotMetadata>`, refusing with the existing `snapshotConflictSchema` reasons; `SnapshotMetadata.mergedAt: string | null`.

- [ ] **Step 1: Write the failing migration test**

The project's rule is that every migration is policy-bearing or explicitly exempt, and `policies.test.ts` replays them. Write the transition test first:

```ts
test("a conflicted snapshot is merged, and a reviewed one is not", async () => {
  // …fixture: a snapshot driven to conflicted through recordApply…
  const merged = await service.recordMerge({ workspaceId, sessionId, laneId: targetLane, snapshotId, actorId });
  assert.equal(merged.state, "merged");
  assert.ok(merged.mergedAt !== null);
  // A row that never conflicted cannot be merged: the transition is one-way.
  await assert.rejects(
    service.recordMerge({ workspaceId, sessionId, laneId: otherLane, snapshotId: publishedSnapshotId, actorId }),
    (error: unknown) => error instanceof SnapshotStateError && error.reason === "not_conflicted",
  );
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test apps/api/test/snapshots.test.ts > /tmp/s4t4a.out 2>&1
echo "exit=$?"; grep -E "recordMerge|# fail" /tmp/s4t4a.out | head -5
```

Expected: FAIL — `service.recordMerge is not a function`.

- [ ] **Step 3: Add the migration**

```sql
-- packages/db/migrations/0017_snapshot_merged.sql
-- A conflicted snapshot used to be terminal: `recordApply` matches
-- `state = 'reviewed'`, so a row that reached `conflicted` could never move, and
-- resolving the files in the lane left the row claiming a conflict forever.
--
-- `merged` is already legal in 0016's CHECK and no code writes it. This adds the
-- one fact a `merged` row needs and cannot derive: when the person said so.
--
-- The CHECK mirrors 0016's per-state invariants: a merged row was conflicted
-- first, so it must carry the apply evidence that a conflicted row carries, plus
-- a timestamp. Without it, `merged` would be the one state with no invariants —
-- reachable by a bug rather than by the transition that is supposed to set it.

alter table snapshots add column merged_at timestamptz;

alter table snapshots
  add constraint snapshots_merged_has_evidence check (
    state <> 'merged'
    or (
      merged_at is not null
      and reviewed_at is not null
      and applied_at is not null
      and applied_lane_id is not null
      and applied_result = 'conflicted'
    )
  );
```

- [ ] **Step 4: Apply the migration and confirm the CHECK bites**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test packages/db/test/migrations.test.ts > /tmp/s4t4b.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail|skipped)|not ok" /tmp/s4t4b.out
```

The three `psql`-spawning tests in this file fail on this machine with `spawn psql ENOENT` — that is the documented baseline, not a result. Confirm the migration applied by the api suites in Step 6 instead.

- [ ] **Step 5: Implement the transition in both adapters**

```ts
// postgres-snapshots.ts — the conditional update, mirroring recordApply
const result = await client.query(
  `update snapshots set state = 'merged', merged_at = now()
     where workspace_id = $1 and id = $2 and state = 'conflicted'
   returning ${SNAPSHOT_COLUMNS}`,
  [workspaceId, snapshotId],
);
```

The `where state = 'conflicted'` is the whole concurrency story, exactly as `recordApply`'s `where state = 'reviewed'` is: two callers racing produce one update and one refusal, not two merged rows.

- [ ] **Step 6: Wire the route, then run the api suites**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test apps/api/test/snapshots.test.ts apps/api/test/snapshot-routes.test.ts \
  apps/api/test/adapters/postgres-snapshots-live.test.ts \
  apps/api/test/adapters/memory-snapshots.test.ts > /tmp/s4t4c.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail|skipped)|^not ok" /tmp/s4t4c.out
```

Expected: all pass. `postgres-snapshots-live.test.ts` is the one that proves the CHECK against a real database — do not skip it.

- [ ] **Step 7: Commit**

```bash
git add packages/db/migrations/0017_snapshot_merged.sql packages/contracts/src/schemas.ts \
  apps/api/src/snapshots.ts apps/api/src/ports.ts apps/api/src/adapters/postgres-snapshots.ts \
  apps/api/src/adapters/memory-snapshots.ts apps/api/src/server.ts \
  apps/api/test/snapshots.test.ts apps/api/test/adapters/postgres-snapshots-live.test.ts
git commit -m "feat(api): a resolved conflict is recorded as merged, not left saying conflicted"
```

---

