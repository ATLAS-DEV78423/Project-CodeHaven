# Task 2 brief

Extracted from `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`. Read that file's **Global Constraints** and **File structure** sections first; they are binding and not repeated here.

### Task 2: A merge preview that writes nothing

**Files:**
- Modify: `packages/contracts/src/git.ts` (add two schemas after `applyResultSchema`, around line 305)
- Modify: `packages/contracts/src/bridge.ts` (command enum around line 32-58; request union around line 400)
- Modify: `apps/local-agent-bridge/src/commands/apply.ts` (add `preview` to `GitApplyManager`)
- Modify: `apps/local-agent-bridge/src/server.ts` (a `case "git.merge.preview"` after `git.apply`, around line 773)
- Modify: `apps/desktop-extension/src/bridge-client/client.ts` (a `gitMergePreview` method beside `applySnapshot`, around line 465)
- Test: `apps/local-agent-bridge/test/preview.test.ts` (new), `packages/contracts/test/git.test.ts`

**Interfaces:**
- Consumes: `resolveLaneWorktree(runner, root, sessionId, laneId)` from `commands/worktree.ts:138`, `GitRunner`.
- Produces:
  - `gitMergePreviewPayloadSchema` — `{ workspaceId, sessionId, sourceLaneId, targetLaneId, baseCommit, snapshotCommit }`
  - `gitMergePreviewResultSchema` — `{ workspaceId, sessionId, sourceLaneId, targetLaneId, baseCommit, snapshotCommit, treeOid, conflictedPaths, targetDirty, resultCode: "clean" | "conflicted" }`
  - `GitApplyManager.preview(payload): Promise<GitMergePreviewResult>`
  - `BridgeClient.gitMergePreview(payload): Promise<GitMergePreviewResult>`

**Measured facts about the git plumbing (verified on this machine, git 2.55.0.windows.3).** Do not re-derive these; do verify them if a test disagrees.

| Invocation | Exit | stdout |
|---|---|---|
| `git merge-tree --write-tree --name-only --no-messages --merge-base=<base> <ours> <theirs>` — clean | 0 | the tree OID, one line |
| same — conflicting | 1 | tree OID on line 1, then one conflicted path per line |
| same — unreadable object | 128 | empty; stderr `fatal: unable to read tree <oid>` |

The worktree is untouched in all three cases. That is the whole point of using plumbing rather than `git merge --no-commit`: a preview must not be able to leave a lane mid-merge.

- [ ] **Step 1: Write the failing contract test**

```ts
// packages/contracts/test/git.test.ts — append
test("a clean preview names no paths and a conflicted one names at least one", () => {
  const base = {
    workspaceId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    sourceLaneId: "33333333-3333-4333-8333-333333333333",
    targetLaneId: "44444444-4444-4444-8444-444444444444",
    baseCommit: "0123456789abcdef0123456789abcdef01234567",
    snapshotCommit: "1123456789abcdef0123456789abcdef01234567",
    treeOid: "2123456789abcdef0123456789abcdef01234567",
    targetDirty: false,
  };
  assert.equal(
    gitMergePreviewResultSchema.safeParse({ ...base, conflictedPaths: [], resultCode: "clean" }).success,
    true,
  );
  assert.equal(
    gitMergePreviewResultSchema.safeParse({ ...base, conflictedPaths: [], resultCode: "conflicted" }).success,
    false,
  );
  assert.equal(
    gitMergePreviewResultSchema.safeParse({ ...base, conflictedPaths: ["a.txt"], resultCode: "clean" }).success,
    false,
  );
});
```

- [ ] **Step 2: Run it and watch it fail on the missing export**

```bash
node --test packages/contracts/test/git.test.ts > /tmp/s4t2a.out 2>&1; echo "exit=$?"; head -20 /tmp/s4t2a.out
```

Expected: FAIL, `gitMergePreviewResultSchema is not defined`.

- [ ] **Step 3: Add the two schemas**

```ts
// packages/contracts/src/git.ts — after applyResultSchema
/**
 * A merge computed in the object store, for a person to look at before applying.
 *
 * `targetDirty` is part of the result rather than a refusal: a preview is a read,
 * and refusing to read because the lane has uncommitted work would hide the very
 * conflict the person is trying to see. It is reported so the surface can say the
 * preview describes committed HEAD only.
 *
 * `resultCode` is `"clean" | "conflicted"` and never `"ok"`, deliberately: nothing
 * was applied, so a word that reads like success would be a lie.
 */
export const gitMergePreviewResultSchema = z
  .strictObject({
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema,
    sourceLaneId: laneIdSchema,
    targetLaneId: laneIdSchema,
    baseCommit: gitCommitSchema,
    snapshotCommit: gitCommitSchema,
    treeOid: gitCommitSchema,
    conflictedPaths: z.array(repoRelativePathSchema).max(4096),
    targetDirty: z.boolean(),
    resultCode: z.enum(["clean", "conflicted"]),
  })
  .refine(
    (preview) => (preview.resultCode === "conflicted") === preview.conflictedPaths.length > 0,
    "a conflicted preview names the paths, a clean one names none",
  );

export const gitMergePreviewPayloadSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  sourceLaneId: laneIdSchema,
  targetLaneId: laneIdSchema,
  baseCommit: gitCommitSchema,
  snapshotCommit: gitCommitSchema,
});
```

`treeOid` reuses `gitCommitSchema` because both are a 40-hex object id and a second regex for the same shape is a second thing to get wrong.

- [ ] **Step 4: Run the contract test until it passes**

```bash
node --test packages/contracts/test/git.test.ts > /tmp/s4t2b.out 2>&1; echo "exit=$?"; grep -E "^# (tests|pass|fail)" /tmp/s4t2b.out
```

Expected: all pass.

- [ ] **Step 5: Register the command**

In `packages/contracts/src/bridge.ts`, add `"git.merge.preview"` to `bridgeCommandSchema` after `"git.apply"`, import the payload schema, and add the request variant:

```ts
  z.strictObject({
    id: requestIdSchema,
    command: z.literal("git.merge.preview"),
    payload: gitMergePreviewPayloadSchema,
  }),
```

`packages/contracts/test/index.test.ts` pins the export list. Add `gitMergePreviewPayloadSchema` and `gitMergePreviewResultSchema` to the arrays it checks, or that test will fail — and it is right to fail, because a contract that is not exported is not a contract.

- [ ] **Step 6: Write the failing bridge test**

```ts
// apps/local-agent-bridge/test/preview.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GitApplyManager } from "../src/commands/apply.ts";
import { GitWorktreeManager } from "../src/commands/worktree.ts";

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

test("a preview reports the conflict without touching the worktree", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codehaven-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main", ".");
  git(root, "config", "user.email", "p@example.test");
  git(root, "config", "user.name", "P");
  await writeFile(path.join(root, "f.txt"), "a\nb\nc\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  const baseCommit = git(root, "rev-parse", "HEAD");

  const sessionId = "s-preview";
  const authorLane = "l-author";
  const reviewerLane = "l-reviewer";
  const worktrees = new GitWorktreeManager(root);
  // (use the manager's real create signature as read in Task 1)
  await worktrees.create({ sessionId, laneId: authorLane, baseCommit } as never);
  await worktrees.create({ sessionId, laneId: reviewerLane, baseCommit } as never);

  const authorTree = path.join(root, ".codehaven", "worktrees", sessionId, authorLane);
  const reviewerTree = path.join(root, ".codehaven", "worktrees", sessionId, reviewerLane);
  await writeFile(path.join(authorTree, "f.txt"), "a\nAUTHOR\nc\n");
  git(authorTree, "commit", "-qam", "author");
  await writeFile(path.join(reviewerTree, "f.txt"), "a\nREVIEWER\nc\n");
  git(reviewerTree, "commit", "-qam", "reviewer");
  const reviewerHead = git(reviewerTree, "rev-parse", "HEAD");

  const preview = await new GitApplyManager(root).preview({
    sessionId,
    sourceLaneId: authorLane,
    targetLaneId: reviewerLane,
    baseCommit,
    snapshotCommit: git(authorTree, "rev-parse", "HEAD"),
  } as never);

  assert.equal(preview.resultCode, "conflicted");
  assert.deepEqual(preview.conflictedPaths, ["f.txt"]);
  assert.equal(preview.targetDirty, false);
  // The proof that a preview is safe: the lane is exactly where it was.
  assert.equal(git(reviewerTree, "rev-parse", "HEAD"), reviewerHead);
  assert.equal(git(reviewerTree, "status", "--porcelain"), "");
  assert.equal(git(reviewerTree, "rev-parse", "-q", "--verify", "MERGE_HEAD").length > 0, false);
});
```

- [ ] **Step 7: Run it and watch it fail**

```bash
node --test apps/local-agent-bridge/test/preview.test.ts > /tmp/s4t2c.out 2>&1; echo "exit=$?"; grep -E "Error|not a function|# fail" /tmp/s4t2c.out | head -10
```

Expected: FAIL, `preview is not a function`.

- [ ] **Step 8: Implement `preview`**

```ts
// apps/local-agent-bridge/src/commands/apply.ts — inside GitApplyManager
/**
 * Computes the merge without performing it.
 *
 * `merge-tree --write-tree` merges in the object store and writes a tree object,
 * touching neither the index nor the working tree, so a preview cannot leave a
 * lane mid-merge. That property is the reason this uses plumbing instead of
 * `git merge --no-commit`: a preview that can corrupt the thing it previews is
 * worse than no preview.
 *
 * `--merge-base` is given explicitly rather than letting git compute it, because
 * the snapshot records the base it was taken from and a preview that merged
 * against a different base would disagree with the apply it is previewing.
 */
async preview(payload: GitMergePreviewPayload): Promise<GitMergePreviewResult> {
  const target = await resolveLaneWorktree(
    this.#runner,
    this.#root,
    payload.sessionId,
    payload.targetLaneId,
  );
  const head = await this.#runner(["rev-parse", "HEAD"], target);
  if (head.code !== 0) throw new GitApplyError("git_failed");
  const localHead = head.stdout.trim();

  const merged = await this.#runner(
    [
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      `--merge-base=${payload.baseCommit}`,
      localHead,
      payload.snapshotCommit,
    ],
    target,
  );
  // 0 = clean, 1 = conflicts; anything else is not a merge result at all.
  if (merged.code !== 0 && merged.code !== 1) throw new GitApplyError("git_failed");

  const [treeOid, ...paths] = merged.stdout.split("\n").filter((line) => line !== "");
  if (treeOid === undefined) throw new GitApplyError("git_failed");
  const conflictedPaths = paths.map((line) => line.trim()).filter((line) => line !== "");

  const status = await this.#runner(["status", "--porcelain=v1", "--untracked-files=all"], target);
  if (status.code !== 0) throw new GitApplyError("git_failed");

  return {
    workspaceId: payload.workspaceId,
    sessionId: payload.sessionId,
    sourceLaneId: payload.sourceLaneId,
    targetLaneId: payload.targetLaneId,
    baseCommit: payload.baseCommit,
    snapshotCommit: payload.snapshotCommit,
    treeOid,
    conflictedPaths,
    targetDirty: status.stdout !== "",
    resultCode: conflictedPaths.length === 0 ? "clean" : "conflicted",
  };
}
```

Note the last line derives `resultCode` from the paths rather than from the exit code. The schema's refine requires the two to agree, and deriving from the one the person sees means they cannot disagree — a `--name-only` that printed nothing for a conflicted merge would be a git behaviour change, and this would then report `clean` instead of throwing on a lie.

- [ ] **Step 9: Wire the handler and the client method**

```ts
// apps/local-agent-bridge/src/server.ts — after the git.apply case
case "git.merge.preview": {
  const manager = applyManagerFor(payload.workspaceId);
  if (manager === undefined) {
    refuse(socket, requestId, "invalid_request", "the workspace is not approved", false);
    return;
  }
  // A preview is a read. It never returns an error envelope for a conflict,
  // because a conflict is the answer the caller asked for.
  const result = parseContract(gitMergePreviewResultSchema, await manager.preview(payload));
  send(socket, { id: requestId, status: "ok", payload: result });
  return;
}
```

```ts
// apps/desktop-extension/src/bridge-client/client.ts — beside applySnapshot
readonly gitMergePreview: (
  payload: GitMergePreviewPayload,
) => Promise<GitMergePreviewResult>;
```

Follow the file's existing method-implementation pattern exactly (it parses its result with `parseContract`); do not introduce a second style.

- [ ] **Step 10: Run the suites**

```bash
node --test apps/local-agent-bridge/test/preview.test.ts apps/local-agent-bridge/test/apply.test.ts \
  apps/local-agent-bridge/test/apply-recovery.test.ts packages/contracts/test/git.test.ts \
  packages/contracts/test/index.test.ts > /tmp/s4t2d.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail|skipped)" /tmp/s4t2d.out
node node_modules/typescript/bin/tsc --build --force > /tmp/tsc3.out 2>&1; echo "build exit=$?"; cat /tmp/tsc3.out
node node_modules/typescript/bin/tsc -p tsconfig.test.json > /tmp/tsc4.out 2>&1; echo "test exit=$?"; cat /tmp/tsc4.out
```

Expected: all pass; both typechecks exit 0.

- [ ] **Step 11: Commit**

```bash
git add packages/contracts/src/git.ts packages/contracts/src/bridge.ts packages/contracts/test/git.test.ts \
  packages/contracts/test/index.test.ts apps/local-agent-bridge/src/commands/apply.ts \
  apps/local-agent-bridge/src/server.ts apps/local-agent-bridge/test/preview.test.ts \
  apps/desktop-extension/src/bridge-client/client.ts
git commit -m "feat(bridge): a merge preview that writes nothing, because it uses plumbing"
```

---

