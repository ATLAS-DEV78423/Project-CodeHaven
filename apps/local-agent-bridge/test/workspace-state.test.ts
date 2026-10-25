import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { LocalWorkspaceState } from "@codehaven/memory-core";
import {
  collectLocalWorkspaceState,
  type WorkspaceStateOutcome,
} from "../src/workspace-state.ts";

/** Run one git command in a real throwaway repository; the shell is never used. */
const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Commit with an explicit identity: CI and this machine have no global one. */
const commit = (cwd: string, message: string): void => {
  git(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", message],
    cwd,
  );
};

const tempRepo = (t: TestContext): string => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-wsstate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init"], root);
  return root;
};

const write = (root: string, relative: string, content: string): void => {
  const absolute = path.join(root, ...relative.split("/"));
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
};

const sha256 = (content: string): string => createHash("sha256").update(content).digest("hex");

/** The state of a successful outcome, or a failed assertion. */
const expectState = (outcome: WorkspaceStateOutcome): LocalWorkspaceState => {
  if (!outcome.ok) {
    assert.fail(`expected an observable workspace state, got: ${outcome.reason}`);
  }
  return outcome.state;
};

test("a clean repository reports the real head, no changes, and one hash per tracked file", async (t) => {
  const root = tempRepo(t);
  write(root, "a.txt", "alpha");
  write(root, "nested/deep/b.txt", "beta");
  git(["add", "-A"], root);
  commit(root, "first");

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.equal(state.headCommit, git(["rev-parse", "HEAD"], root).trim());
  assert.deepEqual(state.changedPaths, []);
  assert.deepEqual([...state.fileHashes.keys()].sort(), ["a.txt", "nested/deep/b.txt"]);
  assert.equal(state.fileHashes.get("a.txt"), sha256("alpha"));
  // Symbol extraction is a later slice: absent, never an empty map.
  assert.equal(state.symbolHashes, undefined);
  // No upstream is configured, so no merge-base is invented.
  assert.equal(state.baseCommit, undefined);
});

test("a modified tracked file appears in changedPaths and its hash changes", async (t) => {
  const root = tempRepo(t);
  write(root, "a.txt", "alpha");
  git(["add", "-A"], root);
  commit(root, "first");
  write(root, "a.txt", "alpha changed");

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.deepEqual(state.changedPaths, ["a.txt"]);
  assert.equal(state.fileHashes.get("a.txt"), sha256("alpha changed"));
  assert.notEqual(state.fileHashes.get("a.txt"), sha256("alpha"));
});

test("a new untracked file appears in changedPaths but is never hashed", async (t) => {
  const root = tempRepo(t);
  write(root, "a.txt", "alpha");
  git(["add", "-A"], root);
  commit(root, "first");
  write(root, "new.txt", "untracked");

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.deepEqual(state.changedPaths, ["new.txt"]);
  assert.equal(state.fileHashes.has("new.txt"), false);
});

test("a deleted tracked file appears in changedPaths and is skipped, not fatal", async (t) => {
  const root = tempRepo(t);
  write(root, "a.txt", "alpha");
  write(root, "keep.txt", "keep");
  git(["add", "-A"], root);
  commit(root, "first");
  unlinkSync(path.join(root, "a.txt"));

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.deepEqual(state.changedPaths, ["a.txt"]);
  assert.equal(state.fileHashes.has("a.txt"), false);
  assert.equal(state.fileHashes.get("keep.txt"), sha256("keep"));
});

test("a gitignored file appears neither in changedPaths nor in fileHashes", async (t) => {
  const root = tempRepo(t);
  write(root, ".gitignore", "ignored.txt\n");
  write(root, "tracked.txt", "tracked");
  git(["add", "-A"], root);
  commit(root, "first");
  write(root, "ignored.txt", "secret");

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.deepEqual(state.changedPaths, []);
  assert.equal(state.fileHashes.has("ignored.txt"), false);
  assert.deepEqual([...state.fileHashes.keys()].sort(), [".gitignore", "tracked.txt"]);
});

test("fileHashes keys are repo-relative forward-slash paths and content-addressed across repositories", async (t) => {
  const first = tempRepo(t);
  const second = tempRepo(t);
  for (const root of [first, second]) {
    write(root, "nested/deep/file.txt", "same bytes");
    git(["add", "-A"], root);
    commit(root, "first");
  }

  const firstState = expectState(await collectLocalWorkspaceState(first));
  const secondState = expectState(await collectLocalWorkspaceState(second));

  assert.deepEqual([...firstState.fileHashes.keys()], ["nested/deep/file.txt"]);
  for (const key of firstState.fileHashes.keys()) {
    assert.equal(key.includes("\\"), false);
    assert.equal(path.isAbsolute(key), false);
  }
  assert.equal(
    firstState.fileHashes.get("nested/deep/file.txt"),
    secondState.fileHashes.get("nested/deep/file.txt"),
  );
});

test("a directory that is not a repository is a reportable failure, not a throw", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-wsstate-plain-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.deepEqual(await collectLocalWorkspaceState(root), {
    ok: false,
    reason: "not_a_repository",
  });
});

test("a freshly initialized repository with no commits reports no_commits, not a throw", async (t) => {
  const root = tempRepo(t);
  write(root, "a.txt", "alpha");

  assert.deepEqual(await collectLocalWorkspaceState(root), { ok: false, reason: "no_commits" });
});

test("nested directories are handled and nothing inside .git is ever hashed", async (t) => {
  const root = tempRepo(t);
  write(root, "deep/deeper/deepest/x.txt", "x");
  git(["add", "-A"], root);
  commit(root, "first");
  write(root, ".git/not-a-git-file", "noise");

  const state = expectState(await collectLocalWorkspaceState(root));

  assert.deepEqual([...state.fileHashes.keys()], ["deep/deeper/deepest/x.txt"]);
  assert.equal(state.changedPaths.includes(".git/not-a-git-file"), false);
});

test("baseCommit is the merge-base with the upstream when the branch tracks one", async (t) => {
  const remoteBase = mkdtempSync(path.join(tmpdir(), "codehaven-wsstate-remote-"));
  t.after(() => rmSync(remoteBase, { recursive: true, force: true }));
  git(["init", "--bare", "repo.git"], remoteBase);
  const remote = path.join(remoteBase, "repo.git");

  const root = mkdtempSync(path.join(tmpdir(), "codehaven-wsstate-clone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["clone", remote, root], root);
  write(root, "a.txt", "alpha");
  git(["add", "-A"], root);
  commit(root, "first");
  git(["push", "-u", "origin", "HEAD"], root);

  const state = expectState(await collectLocalWorkspaceState(root));

  const upstream = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], root);
  const mergeBase = git(["merge-base", "HEAD", upstream.trim()], root).trim();
  assert.equal(state.baseCommit, mergeBase);
  // The branch was just pushed, so the merge-base is the head itself.
  assert.equal(state.baseCommit, state.headCommit);
});
