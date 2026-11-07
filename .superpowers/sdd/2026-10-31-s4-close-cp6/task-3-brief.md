# Task 3 brief

Extracted from `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`. Read that file's **Global Constraints** and **File structure** sections first.

### Task 3: The preview reaches the person as a sentence

**Files:**
- Modify: `apps/desktop-extension/src/session/incoming-changes.ts`
- Modify: `apps/desktop-extension/src/session/incoming-changes-read.ts`
- Test: `apps/desktop-extension/test/incoming-changes.test.ts`, `apps/desktop-extension/test/incoming-changes-read.test.ts`

**Interfaces:**
- Consumes: `GitMergePreviewResult` from Task 2; `BridgeClient.gitMergePreview`.
- Produces: `IncomingChangeDiff` gains a third kind, `{ kind: "preview"; conflictedPaths: readonly string[]; targetDirty: boolean }`, and `IncomingChangeRow` gains `preview?: string` — one sentence, already bounded by `listed()`.

- [ ] **Step 1: Write the failing model test**

```ts
test("a reviewed snapshot with conflicts says how many before anyone applies", () => {
  const presentation = deriveIncomingChanges({
    // …the file's existing fixture helpers…
    snapshots: [{ ...snapshotFixture, state: "reviewed", reviewedBy: viewer }],
    diffs: new Map([[snapshotId, { kind: "preview", conflictedPaths: ["a.ts", "b.ts"], targetDirty: false }]]),
  });
  assert.equal(presentation.rows[0]?.preview, "2 files would conflict: a.ts, b.ts");
});

test("a preview on a dirty lane says what it ignores", () => {
  const presentation = deriveIncomingChanges({
    snapshots: [{ ...snapshotFixture, state: "reviewed", reviewedBy: viewer }],
    diffs: new Map([[snapshotId, { kind: "preview", conflictedPaths: [], targetDirty: true }]]),
  });
  assert.equal(
    presentation.rows[0]?.preview,
    "No conflicts with your committed work; your uncommitted changes are not included",
  );
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
node --test apps/desktop-extension/test/incoming-changes.test.ts > /tmp/s4t3a.out 2>&1; echo "exit=$?"; grep -E "AssertionError|expected|# fail" /tmp/s4t3a.out | head -8
```

Expected: FAIL — `preview` is `undefined`.

- [ ] **Step 3: Implement the sentence**

```ts
// apps/desktop-extension/src/session/incoming-changes.ts
/** The preview sentence, bounded the same way a tooltip is: five paths and a count. */
const previewSentence = (preview: {
  readonly conflictedPaths: readonly string[];
  readonly targetDirty: boolean;
}): string => {
  const conflict =
    preview.conflictedPaths.length === 0
      ? "No conflicts"
      : `${preview.conflictedPaths.length} ${preview.conflictedPaths.length === 1 ? "file" : "files"} would conflict: ${listed(preview.conflictedPaths)}`;
  return preview.targetDirty
    ? `${conflict}; your uncommitted changes are not included`
    : conflict;
};
```

`listed()` already exists in this file (it names five paths and counts the rest) — reuse it rather than writing a second bounding rule. The dirty clause is not decoration: a preview computed against HEAD while the lane holds uncommitted work describes a merge that will not happen, and saying so is the difference between a preview and a guess.

- [ ] **Step 4: Ask for the preview in the read**

In `incoming-changes-read.ts`, for a row in state `reviewed` whose diff was computed, also call `bridge.gitMergePreview(...)` and attach it. Keep the rule that already governs this file: **the first failure ends the read**, and a preview failure degrades the row to no `preview` sentence rather than failing the whole read — a missing preview must not cost the person the list.

```ts
const preview = await bridge.gitMergePreview({
  workspaceId, sessionId,
  sourceLaneId: lane.laneId,
  targetLaneId: input.laneId,
  baseCommit: snapshot.baseCommit,
  snapshotCommit: snapshot.commit,
});
const previewOf = preview.ok ? { kind: "preview" as const, ...preview.value } : undefined;
```

- [ ] **Step 5: Run both model suites**

```bash
node --test apps/desktop-extension/test/incoming-changes.test.ts \
  apps/desktop-extension/test/incoming-changes-read.test.ts > /tmp/s4t3b.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail)" /tmp/s4t3b.out
```

Expected: all pass, including the existing 22 tests — a new optional field must not change a row that has no preview.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop-extension/src/session/incoming-changes.ts \
  apps/desktop-extension/src/session/incoming-changes-read.ts \
  apps/desktop-extension/test/incoming-changes.test.ts \
  apps/desktop-extension/test/incoming-changes-read.test.ts
git commit -m "feat(extension): a reviewed snapshot says what would conflict, before anyone applies"
```

---


---

## Amendment added by the lead after Task 2 landed

Task 2's implementer reported: **`preview` does not run the stale-base ancestry check that `apply` runs** (`apply.ts:180-184`, `merge-base --is-ancestor`). So a preview can report `clean` for a merge that `apply` would then refuse with `stale_base`. A preview that promises something apply refuses is worse than no preview, so close it here, before the sentence.

- [ ] **Step 0a: Widen the preview result with the third outcome**

In `packages/contracts/src/git.ts`, change `resultCode` in `gitMergePreviewResultSchema` to `z.enum(["clean", "conflicted", "stale_base"])`, and widen the refine so all three cases are coherent:

```ts
.refine(
  (preview) =>
    (preview.resultCode === "conflicted") === preview.conflictedPaths.length > 0 &&
    (preview.resultCode === "stale_base") === (preview.conflictedPaths.length === 0 && preview.resultCode !== "clean"),
  "a conflicted preview names the paths; a clean or stale-base preview names none",
);
```

Add a contract test for each of the three, and one that a `stale_base` preview naming a path is refused.

- [ ] **Step 0b: Run the check in `preview`**

In `apps/local-agent-bridge/src/commands/apply.ts`, before computing the merge, run the same ancestry test `apply` runs. When it fails, return a result with `resultCode: "stale_base"`, `conflictedPaths: []`, and a `treeOid` of the local head's tree (read it with `rev-parse HEAD^{tree}`) — the schema requires the field, and inventing a sentinel would be a value a caller could mistake for a real merge.

Extract the ancestry check into one private method used by both `apply` and `preview`; a second copy of it is the copy that drifts. `apply`'s behaviour must not change — its existing tests are the proof.

- [ ] **Step 0c: Test it**

```ts
test("a preview says the base is stale instead of promising a clean merge", async (t) => {
  // …fixture: a snapshot commit whose recorded base is NOT an ancestor…
  const preview = await new GitApplyManager(root).preview(payload);
  assert.equal(preview.resultCode, "stale_base");
  assert.deepEqual(preview.conflictedPaths, []);
  // And the same payload really is refused by apply, so the two agree.
  await assert.rejects(new GitApplyManager(root).apply(payload));
});
```

The last two lines are the point: the test asserts the *agreement* between preview and apply, not just the preview's own opinion.

- [ ] **Step 0d: The sentence**

In `incoming-changes.ts`, a `stale_base` preview paints: `"This snapshot's base is not in your lane; applying it would be refused"` — and offers no apply verb for that row. Test it, including that the apply verb is absent rather than present-and-disabled.
