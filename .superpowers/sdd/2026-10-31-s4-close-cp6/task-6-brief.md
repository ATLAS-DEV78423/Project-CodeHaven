### Task 6: The conflict list, derived where it lives

**Files:**
- Modify: `apps/local-agent-bridge/src/commands/apply.ts` (a `conflictedPaths()` read, beside `preview`)
- Modify: `apps/desktop-extension/src/session/incoming-changes-read.ts`
- Test: `apps/local-agent-bridge/test/preview.test.ts`, `apps/desktop-extension/test/incoming-changes-read.test.ts`

**Interfaces:**
- Produces: `GitApplyManager.conflictedPaths(payload): Promise<{ paths: readonly string[] }>`, reading `git diff --name-only --diff-filter=U -z` in the target lane; the `conflicted` row's `tooltip` names them.

**Why derived and not stored.** The server accepts `conflictedPaths` on apply and discards them (no column in `0016`, and the Postgres adapter's update never reads the field). The tempting fix is migration 0017b adding a jsonb column. It is the wrong fix: a conflicted path is a fact about a **local worktree on one machine**, and after a restart the worktree is still there. Storing the list server-side would be a cache of local state, shipped over the network, that goes stale the moment the person resolves a file. This project already made this call once — a comment's anchor is a record, state derived on read (`0011`). Derive it.

- [ ] **Step 1: Write the failing test**

```ts
test("a conflicted lane reports the files that are still unresolved", async (t) => {
  // …conflicting fixture, apply to produce the conflict…
  const { paths } = await applier.conflictedPaths({ sessionId, targetLaneId: reviewerLane } as never);
  assert.deepEqual(paths, ["f.txt"]);
  // Resolving the file empties the list without touching any database.
  await writeFile(path.join(reviewerTree, "f.txt"), "resolved\n");
  git(reviewerTree, "add", "f.txt");
  const after = await applier.conflictedPaths({ sessionId, targetLaneId: reviewerLane } as never);
  assert.deepEqual(after.paths, []);
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
node --test apps/local-agent-bridge/test/preview.test.ts > /tmp/s4t6a.out 2>&1; echo "exit=$?"; grep -E "conflictedPaths is not|# fail" /tmp/s4t6a.out | head -5
```

Expected: FAIL.

- [ ] **Step 3: Implement the read**

```ts
/**
 * The paths still unresolved in a lane, read from the worktree itself.
 *
 * `--diff-filter=U` is the unmerged set: exactly what `git status` shows under
 * "Unmerged paths", which is what a person resolving the conflict will see.
 * `-z` because a path may contain a newline and a line-split would invent a file.
 */
async conflictedPaths(payload: { sessionId: string; targetLaneId: string }): Promise<{ paths: readonly string[] }> {
  const target = await resolveLaneWorktree(this.#runner, this.#root, payload.sessionId, payload.targetLaneId);
  const diff = await this.#runner(["diff", "--name-only", "--diff-filter=U", "-z"], target);
  if (diff.code !== 0) throw new GitApplyError("git_failed");
  return { paths: diff.stdout.split("\0").filter((entry) => entry !== "") };
}
```

- [ ] **Step 4: Put the list in the row's tooltip**

In `incoming-changes-read.ts`, for a row in state `conflicted` in the viewer's own lane, call the new read and append the bounded list to the tooltip with the existing `listed()` helper. A failure degrades to the current sentence, never fails the read.

- [ ] **Step 5: Run the suites and both typechecks**

```bash
node --test apps/local-agent-bridge/test/preview.test.ts \
  apps/desktop-extension/test/incoming-changes-read.test.ts \
  apps/desktop-extension/test/incoming-changes.test.ts > /tmp/s4t6b.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail)" /tmp/s4t6b.out
node node_modules/typescript/bin/tsc --build --force > /tmp/tsc5.out 2>&1; echo "build exit=$?"; cat /tmp/tsc5.out
node node_modules/typescript/bin/tsc -p tsconfig.test.json > /tmp/tsc6.out 2>&1; echo "test exit=$?"; cat /tmp/tsc6.out
```

- [ ] **Step 6: Say that an applied snapshot is still uncommitted, because it is**

`apply.ts:51-57` states the contract: *"Nothing is committed: `merge --no-commit` leaves the result staged for a [person] … committed would move a branch on the strength of a merge nobody reviewed."* So a snapshot in state `applied` with `appliedResult: "ok"` means **merged into the lane's index**, not "in the lane's history", and the lane is left with `MERGE_HEAD` set. S2's model paints "Applied to your lane" from `appliedLaneId === laneId` alone, which reads as finished. It is not: `#requireClean` refuses a second apply with `recovery_required` while `MERGE_HEAD` exists (`apply.ts:193-198`), so the row is describing a lane that is mid-merge.

This is precisely the condition the roadmap asked S2 to surface — "a restart left a target mid-merge" — and it is missed because the model has no local fact to branch on. Add one, derived the same way as Step 3:

```ts
// apps/local-agent-bridge/src/commands/apply.ts — beside conflictedPaths
/**
 * Whether the lane is mid-merge, i.e. an apply left a merge for a person to
 * commit. `MERGE_HEAD` is the only reliable signal: it is written by
 * `merge --no-commit` and removed by `merge --abort` or a commit, so it is the
 * state itself rather than a record of one.
 */
async mergePending(payload: { sessionId: string; targetLaneId: string }): Promise<{ pending: boolean }> {
  const target = await resolveLaneWorktree(this.#runner, this.#root, payload.sessionId, payload.targetLaneId);
  const head = await this.#runner(["rev-parse", "-q", "--verify", "MERGE_HEAD"], target);
  return { pending: head.code === 0 };
}
```

```ts
// incoming-changes.ts — in decide()'s applied branch
const applied = snapshot.appliedLaneId === laneId;
return {
  description: applied
    ? input.mergePending === true
      ? "Merged into your lane; commit to finish"
      : "Applied to your lane"
    : "Applied to another lane",
  // …
};
```

Test it both ways — the sentence is the only thing standing between a person and believing a merge is done when it is staged:

```ts
test("an applied snapshot in this lane says the merge still needs a commit", () => {
  const row = deriveIncomingChanges({ /* …state: "applied", appliedLaneId: viewer's lane… */, mergePending: true }).rows[0];
  assert.equal(row?.description, "Merged into your lane; commit to finish");
});
test("the same snapshot, once committed, stops asking", () => {
  const row = deriveIncomingChanges({ /* …identical, but… */, mergePending: false }).rows[0];
  assert.equal(row?.description, "Applied to your lane");
});
```

`mergePending` is optional on the model input and defaults to absent: when no bridge is running the read cannot know, and a sentence that guesses is worse than the old one. Absent must therefore paint the old wording, and a test must pin that too.

- [ ] **Step 7: Write the evidence bundle**

Create `docs/evidence/2026-10-31-s4-close-cp6.md` in the style of `docs/evidence/2026-10-31-s2-incoming-changes.md`. It must contain: a gate table mapping each of CP6's five criteria to a test name; the commands run with their exit codes read **without a pipe**; the Windows baseline **by test name**; and a "what this does not prove" section that states at minimum — the `fetch` leg is vacuous inside one workspace because lanes share an object store; no host adapter exists, so no criterion naming a real host is met; nothing was demonstrated to a person; and the preview's `targetDirty` clause means a preview describes committed HEAD only.

- [ ] **Step 8: Commit**

```bash
git add apps/local-agent-bridge/src/commands/apply.ts apps/desktop-extension/src/session/incoming-changes-read.ts \
  apps/desktop-extension/src/session/incoming-changes.ts \
  apps/local-agent-bridge/test/preview.test.ts apps/desktop-extension/test/incoming-changes-read.test.ts \
  apps/desktop-extension/test/incoming-changes.test.ts \
  docs/evidence/2026-10-31-s4-close-cp6.md
git commit -m "feat: the conflict list and the mid-merge state are read from the worktree that owns them"
```

---

## Self-review

**1. Spec coverage.** CP6's five criteria, against tasks:

| Criterion | Task | Honest status after this plan |
|---|---|---|
| One tested Git host completes publish → event → fetch → review → clean apply | 1, 5 | **Partly.** publish → review → apply runs on real git (Task 1); push/fetch are proven separately; the *conjunction* is impossible while lanes share an object store, and the host itself is S3b |
| Conflicts show both versions and common base, never discarding either side | 1, 2, 6 | **Met for both sides and the base commit**; the base *content* is not rendered — the preview names paths, not hunks, and patch text is explicitly a later slice per the roadmap |
| Dirty default branches are never mutated automatically | 5 | **Met**, and asserted end-to-end for the first time |
| Two publishers from one base are detected; both snapshots remain recoverable | 5 | **Met** by the existing `--force-with-lease=<ref>:` CAS; Task 5 asserts it for two publishers rather than one |
| Termination and provider failures have a deterministic resume or repair path | 5 | **Met for apply, merge and preview**; **met by idempotence for push/fetch** if Step 2 passes, and only partly if a kill leaves a partial packfile that a retry cannot repair — the bundle must say which |

S4's four clauses: preview → Task 2 + 3; fault injection → Task 5; repair states in the surface → Task 6 (the model; the paint is the UI lane's); merge record after resolution → Task 4.

**A defect this plan found while being written, and did not leave for later.** Task 1's implementer discovered that a clean apply leaves the merge **staged and uncommitted** (`apply.ts:51-57`, by design), which means a snapshot in state `applied` sits in a lane that is mid-merge with `MERGE_HEAD` set — and S2's row said "Applied to your lane" as though the work were done. That is the roadmap's own "a restart left a target mid-merge" condition, missed by the model because it had no local fact to branch on. Task 6 now derives that fact and changes the sentence. Had the plan been written from the roadmap's prose instead of the code, this would have shipped as a row that lies to a person about whether their lane contains a peer's work.

**2. Placeholder scan.** Every code step carries real code. Three places say "follow the file's existing pattern" rather than repeating it — the bridge client method, the route case, and the adapter's `SNAPSHOT_COLUMNS` reuse — because those files are large and the surrounding code is the specification. Nothing says "handle errors appropriately": each failure path names its error class and its classification.

**3. Type consistency.** `gitMergePreviewPayloadSchema` / `gitMergePreviewResultSchema` (Task 2) are the names used in Tasks 2 and 3. `GitApplyManager.preview` returns `GitMergePreviewResult`, consumed by `incoming-changes-read.ts` as `{ kind: "preview", conflictedPaths, targetDirty }` (Task 3) — the field names match the schema. `recordMerge` (Task 4) produces `state: "merged"` and `mergedAt`, matching the migration's column and the metadata field. `conflictedPaths()` (Task 6) returns `{ paths }`, distinct from the preview result's `conflictedPaths` array — deliberate, because one is a live worktree read and the other is a computed merge; the different name is what stops them being confused.

**4. One thing this plan deliberately does not do.** It does not wire `codehaven.applySnapshot` into `package.json` or `activate.ts`. That is the UI lane's, per `docs/handoffs/2026-10-31-ui-lane.md` §1 and §3, and a second writer to `package.json` is how a branch stops compiling.
