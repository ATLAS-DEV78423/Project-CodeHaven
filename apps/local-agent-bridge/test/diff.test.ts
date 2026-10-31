import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createGitWorktreeManager, GitWorktreeError } from "../src/commands/worktree.ts";

/**
 * The diff a published snapshot needs.
 *
 * A snapshot outlives the worktree it was taken from, so the only way to say
 * what it changes is `baseCommit..headCommit` — no worktree, no index, no
 * working tree. The assertions here are on the shape the incoming-changes
 * surface reads: counts and repository-relative paths, and a code it can tell
 * "that commit is not on this machine" apart from "the repository would not
 * answer".
 */

const git = (root: string, args: readonly string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const commit = (root: string, file: string, body: string, message: string): string => {
  writeFileSync(path.join(root, file), body);
  git(root, ["add", file]);
  git(root, ["commit", "-m", message]);
  return git(root, ["rev-parse", "HEAD"]).trim();
};

/** A plain repository with two commits and no managed worktree at all. */
const makeRepository = (): { root: string; base: string; head: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-diff-"));
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test"]);
  const base = commit(root, "a.txt", "one\n", "base");
  const head = commit(root, "a.txt", "one\ntwo\n", "head");
  return { root, base, head };
};

test("a snapshot diffs by commit even with no worktree left to read", async () => {
  const repository = makeRepository();
  try {
    const manager = createGitWorktreeManager({ root: repository.root });
    const diff = await manager.diff({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      sessionId: "22222222-2222-4222-8222-222222222222",
      laneId: "33333333-3333-4333-8333-333333333333",
      baseCommit: repository.base,
      headCommit: repository.head,
    });
    assert.deepEqual(diff.changedPaths, ["a.txt"]);
    assert.equal(diff.fileCount, 1);
    assert.equal(diff.insertions, 1);
    assert.equal(diff.deletions, 0);
  } finally {
    rmSync(repository.root, { recursive: true, force: true });
  }
});

test("a commit this machine does not have is missing_object, not a git failure", async () => {
  const repository = makeRepository();
  try {
    const manager = createGitWorktreeManager({ root: repository.root });
    // The fact the incoming-changes surface turns into "this snapshot's commit
    // is not on this machine": a distinct code, so the row can say why apply is
    // unavailable instead of guessing.
    await assert.rejects(
      manager.diff({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        sessionId: "22222222-2222-4222-8222-222222222222",
        laneId: "33333333-3333-4333-8333-333333333333",
        baseCommit: repository.base,
        headCommit: "f".repeat(40),
      }),
      (error: unknown) => error instanceof GitWorktreeError && error.code === "missing_object",
    );
  } finally {
    rmSync(repository.root, { recursive: true, force: true });
  }
});
