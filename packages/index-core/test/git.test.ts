/// <reference types="node" />
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { createGitPort } from "../src/git.ts";

/**
 * The git port against a real repository.
 *
 * The rest of the suite injects a fake, which is right for testing the index's
 * logic — but a fake cannot prove that `rev-parse HEAD` returns what this code
 * expects, or that `-z` separates paths the way the split assumes. Those are
 * facts about git, so they are tested against git.
 *
 * A machine without git skips rather than fails: the index is designed to work in
 * a directory that is not a repository, and the suite should not be stricter than
 * the product.
 */

const run = promisify(execFile);

const gitAvailable = async (): Promise<boolean> => {
  try {
    await run("git", ["--version"]);
    return true;
  } catch {
    return false;
  }
};

const git = async (cwd: string, args: readonly string[]): Promise<string> => {
  const { stdout } = await run(
    "git",
    ["-c", "user.email=index@example.test", "-c", "user.name=Index Test", ...args],
    { cwd },
  );
  return stdout;
};

const withRepository = async (t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<string | undefined> => {
  if (!(await gitAvailable())) {
    t.after(async () => undefined);
    return undefined;
  }
  const root = await mkdtemp(path.join(tmpdir(), "codehaven-git-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await git(root, ["init", "--quiet"]);
  await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
  await git(root, ["add", "."]);
  await git(root, ["commit", "--quiet", "-m", "init"]);
  return root;
};

test("HEAD is a commit, and a fresh commit is a clean tree", async (t) => {
  const root = await withRepository(t);
  if (root === undefined) {
    t.skip("git is not available on this machine");
    return;
  }
  const port = createGitPort();
  const head = await port.head(root);
  assert.match(head ?? "", /^[0-9a-f]{40}$/);
  assert.equal(await port.isClean(root), true);

  await writeFile(path.join(root, "a.ts"), "export const a = 2;\n");
  assert.equal(await port.isClean(root), false);
  // The commit did not move, which is exactly why the skip needs both checks.
  assert.equal(await port.head(root), head);
});

test("a commit range names the paths that changed, and only those", async (t) => {
  const root = await withRepository(t);
  if (root === undefined) {
    t.skip("git is not available on this machine");
    return;
  }
  const port = createGitPort();
  const from = await port.head(root);
  assert.ok(from !== undefined);

  await writeFile(path.join(root, "a.ts"), "export const a = 2;\n");
  await writeFile(path.join(root, "b.ts"), "export const b = 1;\n");
  await git(root, ["add", "."]);
  await git(root, ["commit", "--quiet", "-m", "change"]);
  const to = await port.head(root);
  assert.ok(to !== undefined);

  assert.deepEqual(await port.changedBetween(root, from, to), ["a.ts", "b.ts"]);
  // A range with nothing in it is an empty list, not `undefined`: "nothing
  // changed" and "I could not ask" are different answers.
  assert.deepEqual(await port.changedBetween(root, to, to), []);
});

test("an unreadable range is undefined rather than empty", async (t) => {
  const root = await withRepository(t);
  if (root === undefined) {
    t.skip("git is not available on this machine");
    return;
  }
  const port = createGitPort();
  const head = await port.head(root);
  assert.ok(head !== undefined);
  assert.equal(await port.changedBetween(root, head, "0".repeat(40)), undefined);
});

test("a directory that is not a repository has no head and is never clean", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "codehaven-nogit-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const port = createGitPort();
  assert.equal(await port.head(root), undefined);
  // Not clean, so the index scans instead of skipping: there is no commit that
  // would let it claim the tree has not changed.
  assert.equal(await port.isClean(root), false);
});
