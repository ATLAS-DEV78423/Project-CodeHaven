import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  type GitMergePreviewPayload,
  laneIdSchema,
  sessionIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitApplyManager } from "../src/commands/apply.ts";
import {
  createGitRunner,
  createGitWorktreeManager,
  type GitRunner,
} from "../src/commands/worktree.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SOURCE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const TARGET = laneIdSchema.parse("6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: readonly string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const commit = (cwd: string, message: string): void => {
  git(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qam", message],
    cwd,
  );
};

const repository = (t: TestContext): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-preview-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-q", "-b", "main"], root);
  writeFileSync(path.join(root, "f.txt"), "a\nb\nc\n");
  git(["add", "f.txt"], root);
  commit(root, "base");
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

const lane = (
  root: string,
  laneId: typeof SOURCE | typeof TARGET,
  baseCommit: string,
  label: string,
): Promise<{ path: string }> =>
  createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    label,
    baseCommit,
  });

const previewInput = (baseCommit: string, snapshotCommit: string): GitMergePreviewPayload => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  sourceLaneId: SOURCE,
  targetLaneId: TARGET,
  baseCommit,
  snapshotCommit,
});

/**
 * The proof a preview is safe: the lane is exactly where it was.
 *
 * HEAD is compared against the caller's own reading, and `MERGE_HEAD` is
 * checked for absence rather than merely "not a commit": a preview that left a
 * merge in progress would leave the lane in a state only a person could finish.
 */
const assertLaneUntouched = (worktree: string, head: string, status: string): void => {
  assert.equal(git(["rev-parse", "HEAD"], worktree).trim(), head);
  assert.equal(git(["status", "--porcelain=v1"], worktree), status);
  assert.throws(() => git(["rev-parse", "-q", "--verify", "MERGE_HEAD"], worktree));
};

test("a preview reports the conflict without touching the worktree", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  writeFileSync(path.join(source.path, "f.txt"), "a\nAUTHOR\nc\n");
  commit(source.path, "author");
  writeFileSync(path.join(target.path, "f.txt"), "a\nREVIEWER\nc\n");
  commit(target.path, "reviewer");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  const preview = await createGitApplyManager({ root }).preview(
    previewInput(base, git(["rev-parse", "HEAD"], source.path).trim()),
  );

  assert.equal(preview.resultCode, "conflicted");
  assert.deepEqual(preview.conflictedPaths, ["f.txt"]);
  assert.equal(preview.targetDirty, false);
  // A real tree was computed in the object store: the preview names an object
  // this repository can read, not a value the bridge made up.
  assert.match(preview.treeOid, /^[0-9a-f]{40}$/);
  assert.equal(git(["cat-file", "-t", preview.treeOid], root).trim(), "tree");
  assertLaneUntouched(target.path, targetHead, "");
});

test("a clean preview names no paths and leaves the lane where it was", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  // A new file on one side only: the merge has nothing to reconcile.
  writeFileSync(path.join(source.path, "added.txt"), "added\n");
  git(["add", "added.txt"], source.path);
  commit(source.path, "author");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  const preview = await createGitApplyManager({ root }).preview(
    previewInput(base, git(["rev-parse", "HEAD"], source.path).trim()),
  );

  assert.equal(preview.resultCode, "clean");
  assert.deepEqual(preview.conflictedPaths, []);
  assert.equal(preview.targetDirty, false);
  assertLaneUntouched(target.path, targetHead, "");
  // Nothing was applied: the file the snapshot adds is not in the target.
  assert.throws(() => git(["cat-file", "-e", "HEAD:added.txt"], target.path));
});

test("a dirty lane is previewed, not refused, and its work is left alone", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  writeFileSync(path.join(source.path, "f.txt"), "a\nAUTHOR\nc\n");
  commit(source.path, "author");
  writeFileSync(path.join(target.path, "f.txt"), "a\nREVIEWER\nc\n");
  commit(target.path, "reviewer");
  // Uncommitted work in the target. A preview reads committed HEAD, so it is
  // reported rather than refused — refusing would hide the conflict.
  writeFileSync(path.join(target.path, "uncommitted.txt"), "mine\n");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  const preview = await createGitApplyManager({ root }).preview(
    previewInput(base, git(["rev-parse", "HEAD"], source.path).trim()),
  );

  assert.equal(preview.resultCode, "conflicted");
  assert.deepEqual(preview.conflictedPaths, ["f.txt"]);
  assert.equal(preview.targetDirty, true);
  assertLaneUntouched(target.path, targetHead, "?? uncommitted.txt\n");
});

test("a preview says the base is stale instead of promising a clean merge", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  writeFileSync(path.join(source.path, "f.txt"), "a\nAUTHOR\nc\n");
  commit(source.path, "author");
  const snapshotCommit = git(["rev-parse", "HEAD"], source.path).trim();

  // The base moved: main's base commit is rewritten to a new hash with the same
  // tree, and the target lane is created from the rewritten commit. The
  // snapshot's recorded base is no longer in the target's history, so the
  // preview must say so rather than computing a merge apply would refuse.
  git(
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--amend",
      "-m",
      "base rewritten",
    ],
    root,
  );
  const moved = git(["rev-parse", "HEAD"], root).trim();
  assert.notEqual(moved, base);
  const target = await lane(root, TARGET, moved, "lane-target");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  const manager = createGitApplyManager({ root });
  const preview = await manager.preview(previewInput(base, snapshotCommit));

  assert.equal(preview.resultCode, "stale_base");
  assert.deepEqual(preview.conflictedPaths, []);
  assert.equal(preview.targetDirty, false);
  // The tree is the target's own head tree: real, readable, and not a merge.
  assert.equal(preview.treeOid, git(["rev-parse", "HEAD^{tree}"], target.path).trim());
  assertLaneUntouched(target.path, targetHead, "");

  // The point of the test: the same payload really is refused by apply, so a
  // preview and an apply agree about what would happen.
  await assert.rejects(manager.apply(previewInput(base, snapshotCommit)), {
    code: "stale_base",
  });
});

test("a preview killed after merge-tree leaves no merge in progress", async (t) => {
  // The claim is "a preview writes nothing", and a comment is not a proof. The
  // fault is induced where it is deterministic on this platform: a runner that
  // performs the real `merge-tree` and then throws, which is the observable
  // shape of the process dying between the work and the answer.
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  writeFileSync(path.join(source.path, "f.txt"), "a\nAUTHOR\nc\n");
  commit(source.path, "author");
  writeFileSync(path.join(target.path, "f.txt"), "a\nREVIEWER\nc\n");
  commit(target.path, "reviewer");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  const real = createGitRunner();
  const dying: GitRunner = async (args, cwd) => {
    const result = await real(args, cwd);
    if (args[0] === "merge-tree") throw new Error("simulated termination after merge-tree");
    return result;
  };

  await assert.rejects(
    createGitApplyManager({ root, runner: dying }).preview(
      previewInput(base, git(["rev-parse", "HEAD"], source.path).trim()),
    ),
    /simulated termination/,
  );
  assertLaneUntouched(target.path, targetHead, "");
});
