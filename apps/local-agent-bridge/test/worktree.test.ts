import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { laneIdSchema, sessionIdSchema, workspaceIdSchema } from "@codehaven/contracts";
import { createGitRunner, createGitWorktreeManager } from "../src/commands/worktree.ts";
import { GitRecoveryJournal } from "../src/git-recovery-journal.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const LANE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const repository = (t: TestContext): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-worktree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"], root);
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", "base"], root);
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

const input = (baseCommit: string) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  label: "lane-one",
  baseCommit,
});

test("create/list/remove uses deterministic managed names and argument arrays", async (t) => {
  const { root, base } = repository(t);
  const calls: string[][] = [];
  const runner = createGitRunner({
    onArguments: (args) => calls.push([...args]),
  });
  const manager = createGitWorktreeManager({ root, runner });

  const created = await manager.create(input(base));
  assert.equal(created.metadata.branch, `codehaven/${SESSION}/${LANE}`);
  assert.equal(created.metadata.baseCommit, base);
  assert.equal(created.metadata.state, "ready");
  assert.equal(created.path, path.join(root, ".git", "codehaven", "worktrees", SESSION, LANE));
  assert.equal(existsSync(created.path), true);
  assert.equal(
    git(["rev-parse", "--abbrev-ref", "HEAD"], created.path).trim(),
    created.metadata.branch,
  );
  assert.equal(git(["rev-parse", "HEAD"], created.path).trim(), base);
  assert.ok(calls.some((args) => args.includes("worktree") && !args.includes("--force")));
  assert.equal(
    calls.some((args) => args.includes("--force")),
    false,
  );

  const listed = await manager.list({ workspaceId: WORKSPACE });
  assert.equal(listed.worktrees.length, 1);
  assert.equal(listed.worktrees[0]?.metadata.branch, created.metadata.branch);
  assert.equal(listed.worktrees[0]?.path, created.path);

  const removed = await manager.remove({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
  });
  assert.equal(removed.resultCode, "ok");
  assert.equal(existsSync(created.path), false);
});

test("a worktree created with an absolute path is found by that same path", async (t) => {
  const { root, base } = repository(t);
  const worktrees = createGitWorktreeManager({ root });
  const created = await worktrees.create(input(base));
  const listed = await worktrees.list({ workspaceId: WORKSPACE });
  const found = listed.worktrees.find((entry) => entry.path === created.path);
  assert.equal(found?.path, created.path);
  // `list` normalised the path itself; the lookup behind `diff` and `remove` did
  // not, so the same worktree was invisible to it. Pin the lookup, not the
  // separator: any spelling git hands back must resolve to the path we created.
  const diff = await worktrees.diff({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    baseCommit: base,
  });
  assert.equal(diff.resultCode, "ok");
});

test("creation refuses dirty default, detached or stale repositories", async (t) => {
  const dirty = repository(t);
  writeFileSync(path.join(dirty.root, "dirty.txt"), "uncommitted\n");
  const dirtyManager = createGitWorktreeManager({ root: dirty.root });
  await assert.rejects(dirtyManager.create(input(dirty.base)), { code: "dirty" });

  const detached = repository(t);
  git(["checkout", "--detach", "HEAD"], detached.root);
  const detachedManager = createGitWorktreeManager({ root: detached.root });
  await assert.rejects(detachedManager.create(input(detached.base)), { code: "detached" });

  const stale = repository(t);
  const other = "a".repeat(40);
  const staleManager = createGitWorktreeManager({ root: stale.root });
  await assert.rejects(staleManager.create(input(other)), { code: "missing_object" });
});

test("creation refuses a pre-existing managed branch instead of reusing it", async (t) => {
  const { root, base } = repository(t);
  const branch = `codehaven/${SESSION}/${LANE}`;
  git(["branch", branch, base], root);
  const manager = createGitWorktreeManager({ root });

  await assert.rejects(manager.create(input(base)), { code: "unsafe_branch" });
  assert.equal(
    git(["show-ref", "--verify", `refs/heads/${branch}`], root)
      .trim()
      .endsWith(branch),
    true,
  );
});

test("creation refuses symlink escape and removal refuses dirty worktrees", async (t) => {
  const { root, base } = repository(t);
  const outside = mkdtempSync(path.join(tmpdir(), "codehaven-outside-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirLink(root);
  const manager = createGitWorktreeManager({ root, managedDirectoryName: "link/worktrees" });
  await assert.rejects(manager.create(input(base)), { code: "unsafe_path" });
  rmSync(path.join(root, "link"));

  const normal = createGitWorktreeManager({ root });
  const created = await normal.create(input(base));
  writeFileSync(path.join(created.path, "dirty.txt"), "dirty\n");
  await assert.rejects(
    normal.remove({ workspaceId: WORKSPACE, sessionId: SESSION, laneId: LANE }),
    {
      code: "dirty",
    },
  );
  assert.equal(existsSync(created.path), true);

  function mkdirLink(repositoryRoot: string): void {
    symlinkSync(outside, path.join(repositoryRoot, "link"), "dir");
  }
});

test("diff returns counts and paths, never patch text or stderr", async (t) => {
  const { root, base } = repository(t);
  const manager = createGitWorktreeManager({ root });
  const created = await manager.create(input(base));
  writeFileSync(path.join(created.path, "README.md"), "base\nchanged\n");
  const result = await manager.diff({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    baseCommit: base,
  });
  assert.deepEqual(result.changedPaths, ["README.md"]);
  assert.equal(result.fileCount, 1);
  assert.equal(result.insertions, 1);
  assert.equal(result.deletions, 0);
  assert.equal("diff" in result, false);
  assert.equal("stderr" in result, false);
});

test("recovery journal writes atomic restrictive metadata-only records", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-journal-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const journal = new GitRecoveryJournal(directory);
  await journal.record({
    journalId: "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    operation: "create",
    stage: "worktree_add",
    branch: `codehaven/${SESSION}/${LANE}`,
    baseCommit: "b".repeat(40),
    localPath: path.join(directory, "worktree"),
    resultCode: "recovery_required",
  });
  const entries = await journal.list();
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.ok(entry);
  assert.equal("localPath" in entry, true);
  assert.equal("stderr" in entry, false);
  assert.equal(JSON.stringify(entries).includes("repository source"), false);
  assert.equal((lstatSync(directory).mode & 0o777).toString(8), "700");
  const journalPath = path.join(directory, `${entry.journalId}.json`);
  assert.equal((lstatSync(journalPath).mode & 0o777).toString(8), "600");
  assert.equal(readFileSync(journalPath, "utf8").includes("repository source"), false);
});
