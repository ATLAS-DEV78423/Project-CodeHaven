### Task 1: The read carries its evidence

The server selects `reviewed_by`, `applied_lane_id` and `applied_result` and throws them away in
`toMetadata`. Without them "applied to my lane" and "applied elsewhere" are the same row — that is
the whole reason this task exists.

**Files:**
- Modify: `packages/contracts/src/schemas.ts:72-86`
- Modify: `packages/contracts/src/git.ts:330-342`
- Modify: `apps/api/src/adapters/postgres-snapshots.ts:71-85`
- Modify: `apps/api/src/adapters/memory-snapshots.ts:52-63, 139-207`
- Modify: `apps/api/src/snapshots.ts:215-224`
- Modify: `apps/local-agent-bridge/src/commands/snapshot.ts:265-285`
- Test: `packages/contracts/test/schemas.test.ts`, `apps/api/test/adapters/postgres-snapshots-live.test.ts`, `apps/api/test/snapshots.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `SnapshotMetadata` with `reviewedBy: UserId | null`, `appliedLaneId: LaneId | null`,
  `appliedResult: "ok" | "conflicted" | null`. Every later task reads these.

- [ ] **Step 1: Write the failing test**

In `packages/contracts/test/schemas.test.ts`, beside the existing `snapshotMetadataSchema` cases:

```ts
test("a stored snapshot carries the evidence its transitions left behind", () => {
  // The three facts the read used to drop. A published snapshot has none of
  // them, and that is `null`, not absent: the server always knows the answer.
  const published = snapshotMetadataSchema.safeParse({
    ...SNAPSHOT_METADATA,
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
  });
  assert.equal(published.success, true);

  // A reviewed row names its reviewer; an applied row names the lane it landed
  // in and what the merge did. `applied_lane_id` is the only way a surface can
  // tell "applied to my lane" from "applied to someone else's".
  const applied = snapshotMetadataSchema.safeParse({
    ...SNAPSHOT_METADATA,
    state: "applied",
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok",
  });
  assert.equal(applied.success, true);

  // The evidence is required, not optional: a snapshot that omits it is a
  // snapshot whose reader cannot answer the question this field exists for.
  const { appliedResult: _dropped, ...withoutEvidence } = {
    ...SNAPSHOT_METADATA,
    state: "applied" as const,
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok" as const,
  };
  assert.equal(snapshotMetadataSchema.safeParse(withoutEvidence).success, false);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test packages/contracts/test/schemas.test.ts`
Expected: FAIL — `published.success` is `false`, because `strictObject` rejects the three unknown
keys.

- [ ] **Step 3: Add the fields**

`packages/contracts/src/schemas.ts`, inside `snapshotMetadataSchema` after `state`:

```ts
  /**
   * The evidence each transition leaves behind.
   *
   * All three are null until the transition that sets them, and they are
   * required-nullable rather than optional on purpose: the server always knows
   * the answer, so an adapter that forgets one is a compile error rather than a
   * row that silently reads as "no reviewer". `0016_snapshots.sql` is the
   * authority on which states may carry which: `published` carries none,
   * `applied`/`conflicted`/`merged` carry all of them, and `reviewed_by` can
   * still be null on a reviewed row because a deleted user sets it to null —
   * the `state` is the fact, the id is the attribution.
   */
  reviewedBy: userIdSchema.nullable(),
  appliedLaneId: laneIdSchema.nullable(),
  appliedResult: z.enum(["ok", "conflicted"]).nullable(),
```

- [ ] **Step 4: Refuse them on the publish body**

`packages/contracts/src/git.ts`:

```ts
export const snapshotPublishPayloadSchema = snapshotMetadataSchema.omit({
  workspaceId: true,
  sessionId: true,
  laneId: true,
  state: true,
  // The server sets the evidence, exactly as it sets `state`: a body that could
  // name its own reviewer is a body that could approve itself.
  reviewedBy: true,
  appliedLaneId: true,
  appliedResult: true,
});
```

Do **not** add the three to `sameSnapshotPublication`. Its rule is already "a retry is the same
publication regardless of how far it has since travelled"; the evidence moves as the row moves, and
comparing it would turn every legitimate retry after a review into `idempotency_key_reused`.

- [ ] **Step 5: Run the contracts suite**

Run: `node --test "packages/contracts/test/**/*.test.ts"`
Expected: the new test passes; the existing metadata literals in `git.test.ts` (`~217`),
`schemas.test.ts` (`~40`), `strict.test.ts` (`~85` and `~100`) and `bridge.test.ts` (`~475`) now
fail. Add `reviewedBy: null, appliedLaneId: null, appliedResult: null` to each — **and to the
`invalid` case in `strict.test.ts` too**, so that case still fails only for its extra key.

- [ ] **Step 6: Carry them out of Postgres**

`apps/api/src/adapters/postgres-snapshots.ts`, in `toMetadata` after `state`:

```ts
  // The columns were always selected; they were dropped here. `?? null` because
  // `pg` answers an absent column as `null` and a missing row as `undefined`,
  // and the wire has exactly one spelling for "no reviewer".
  reviewedBy: (row.reviewed_by as UserId | null) ?? null,
  appliedLaneId: (row.applied_lane_id as LaneId | null) ?? null,
  appliedResult: (row.applied_result as "ok" | "conflicted" | null) ?? null,
```

- [ ] **Step 7: Delete the memory adapter's two side maps**

`apps/api/src/adapters/memory-snapshots.ts` — this step removes code.

Delete the `reviewers` map, the `applications` map, and the comment above `reviewers` that explains
why they exist (the contract now has the field, so the explanation is no longer true).

In `review`:

```ts
    if (current.state === "reviewed") {
      // The same reviewer retrying is the idempotent case; anyone else meeting
      // an already-reviewed row is the conflict the contract names.
      return current.reviewedBy === input.reviewerId
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_reviewed" };
    }
    if (current.state !== "published") {
      return { status: "conflict", reason: "not_published" };
    }
    const reviewed: SnapshotMetadata = {
      ...current,
      state: "reviewed",
      reviewedBy: input.reviewerId,
    };
    rows[index] = reviewed;
    return { status: "reviewed", snapshot: reviewed };
```

In `recordApply`:

```ts
    if (current.state === "applied" || current.state === "conflicted") {
      return current.appliedLaneId === input.targetLaneId &&
        current.appliedResult === input.resultCode
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_applied" };
    }
    if (current.state !== "reviewed") {
      return { status: "conflict", reason: "not_reviewed" };
    }
    const applied: SnapshotMetadata = {
      ...current,
      state: input.resultCode === "ok" ? "applied" : "conflicted",
      appliedLaneId: input.targetLaneId,
      appliedResult: input.resultCode,
    };
    rows[index] = applied;
    return { status: "recorded", snapshot: applied };
```

- [ ] **Step 8: Stamp the evidence the payload may not carry**

`apps/api/src/snapshots.ts`, in `publish`'s `metadata` literal:

```ts
      metadata: {
        ...parsed.data,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        state: "published",
        // The payload cannot name these, so the service says what is true of a
        // snapshot that has just been published: nobody has reviewed it and it
        // has not been applied anywhere.
        reviewedBy: null,
        appliedLaneId: null,
        appliedResult: null,
      },
```

And in `apps/local-agent-bridge/src/commands/snapshot.ts`, the `metadata` literal at `~269` gains the
same three nulls — a `state: "local"` snapshot has never left the machine.

- [ ] **Step 9: Prove it against the real table**

In `apps/api/test/adapters/postgres-snapshots-live.test.ts`, add:

```ts
test("a review and an apply come back with their evidence", { skip: SKIP_REASON }, async () => {
  // The read used to answer `state` and nothing else, which made "applied to my
  // lane" and "applied elsewhere" the same row on the surface. These are the
  // three columns 0016 stores and the wire used to drop.
  const reviewed = await snapshots.review({ ...scope, snapshotId, reviewerId: reviewer });
  assert.equal(reviewed?.status, "reviewed");
  assert.equal(reviewed?.snapshot.reviewedBy, reviewer);

  const applied = await snapshots.recordApply({
    ...scope,
    snapshotId,
    targetLaneId: otherLane,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.snapshot.appliedLaneId, otherLane);
  assert.equal(applied?.snapshot.appliedResult, "ok");
});
```

Use the file's existing fixtures for `scope`, `snapshotId`, `reviewer` and `otherLane`; if it has no
`otherLane`, create one the way the file already creates its lane.

- [ ] **Step 10: Run everything this task touches**

```bash
node --test "packages/contracts/test/**/*.test.ts"
node --test "apps/api/test/**/*.test.ts"
node --test "apps/local-agent-bridge/test/**/*.test.ts"
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome format --write packages/contracts apps/api apps/local-agent-bridge
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Expected: green, except the documented Windows baseline (Unix socket / POSIX modes). `EACCES` in
`server.test.ts` or `session-file.test.ts` is that baseline, not this change.

- [ ] **Step 11: Commit**

```bash
git add -A packages/contracts apps/api apps/local-agent-bridge
git commit -m "feat(contracts): a stored snapshot carries who reviewed it and where it landed"
```

---

