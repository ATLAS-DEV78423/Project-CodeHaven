import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  deviceIdSchema,
  laneIdSchema,
  sessionIdSchema,
  snapshotCreateResultSchema,
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitSnapshotManager } from "../src/commands/snapshot.ts";
import { createGitWorktreeManager } from "../src/commands/worktree.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const LANE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SNAPSHOT = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const AUTHOR = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const DEVICE = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const repository = (t: TestContext): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-snapshot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"], root);
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", "base"], root);
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

const lane = (root: string, baseCommit: string) =>
  createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    label: "lane-one",
    baseCommit,
  });

const payload = (baseCommit: string, snapshotId = SNAPSHOT) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  snapshotId,
  baseCommit,
  authorId: AUTHOR,
  deviceId: DEVICE,
  idempotencyKey: "snapshot-key-1",
});

const snapshotRef = (snapshotId = SNAPSHOT): string =>
  `refs/cosession/${SESSION}/${LANE}/${snapshotId}`;

test("a snapshot commits the lane worktree and records base, commit and tree", async (t) => {
  const { root, base } = repository(t);
  const worktree = await lane(root, base);
  writeFileSync(path.join(worktree.path, "README.md"), "base\nlane\n");

  const manager = createGitSnapshotManager({ root });
  const result = await manager.create(payload(base));

  assert.notEqual(result.metadata.commit, result.metadata.baseCommit);
  assert.equal(result.metadata.baseCommit, base);
  assert.equal(result.metadata.state, "local");
  assert.equal(git(["cat-file", "-t", result.metadata.tree], root).trim(), "tree");
  assert.equal(git(["rev-parse", snapshotRef()], root).trim(), result.metadata.commit);
  assert.equal(git(["rev-parse", "HEAD"], worktree.path).trim(), result.metadata.commit);
});

test("the snapshot ref is create-only: a second call cannot move it", async (t) => {
  const { root, base } = repository(t);
  const worktree = await lane(root, base);
  writeFileSync(path.join(worktree.path, "README.md"), "base\nfirst\n");

  const manager = createGitSnapshotManager({ root });
  const first = await manager.create(payload(base));

  writeFileSync(path.join(worktree.path, "README.md"), "base\nsecond\n");
  await assert.rejects(manager.create(payload(base)), { code: "unsafe_ref" });
  assert.equal(git(["rev-parse", snapshotRef()], root).trim(), first.metadata.commit);
});

test("a base that is not an ancestor of the lane head is refused as stale", async (t) => {
  const { root, base } = repository(t);
  const worktree = await lane(root, base);
  writeFileSync(path.join(worktree.path, "README.md"), "base\nlane\n");

  // A commit that exists in the repository but never preceded the lane: the
  // mistake `list()`'s `baseCommit: entry.head` invites, and the one that would
  // otherwise be recorded as the base the snapshot came from.
  writeFileSync(path.join(root, "elsewhere.txt"), "elsewhere\n");
  git(["add", "elsewhere.txt"], root);
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", "x"], root);
  const elsewhere = git(["rev-parse", "HEAD"], root).trim();

  const manager = createGitSnapshotManager({ root });
  await assert.rejects(manager.create(payload(elsewhere)), { code: "stale_base" });
  assert.throws(() => git(["rev-parse", "--verify", snapshotRef()], root));
});

test("an unchanged lane is refused as empty rather than minting a duplicate commit", async (t) => {
  const { root, base } = repository(t);
  const worktree = await lane(root, base);

  const manager = createGitSnapshotManager({ root });
  await assert.rejects(manager.create(payload(base)), { code: "empty_snapshot" });
  assert.equal(git(["rev-parse", "HEAD"], worktree.path).trim(), base);
  assert.throws(() => git(["rev-parse", "--verify", snapshotRef()], root));
});

test("the result parses as snapshotCreateResultSchema and carries no local path", async (t) => {
  const { root, base } = repository(t);
  const worktree = await lane(root, base);
  writeFileSync(path.join(worktree.path, "README.md"), "base\nlane\n");

  const manager = createGitSnapshotManager({ root });
  const result = await manager.create(payload(base));

  assert.equal(snapshotCreateResultSchema.safeParse(result).success, true);
  assert.equal("path" in result, false);
  assert.equal(JSON.stringify(result).includes(root), false);
  assert.equal(
    snapshotCreateResultSchema.safeParse({ ...result, path: worktree.path }).success,
    false,
  );
});
