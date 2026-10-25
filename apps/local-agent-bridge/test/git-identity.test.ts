import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { repositoryIdentitySchema } from "@codehaven/contracts";
import { gitIdentity } from "../src/commands/git.ts";

/** Run one git command in a real throwaway repository; the shell is never used. */
const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const commit = (cwd: string, message: string): void => {
  git(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", message],
    cwd,
  );
};

/** A repository with one commit on `main`. */
const tempRepo = (t: TestContext): string => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-identity-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "a.txt"), "alpha");
  git(["add", "-A"], root);
  commit(root, "first");
  return root;
};

const tempDirectory = (t: TestContext): string => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-plain-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

test("a repository with one remote proposes that remote and the checked-out branch", async (t) => {
  const root = tempRepo(t);
  git(["remote", "add", "origin", "git@github.com:codehaven/haven.git"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.remoteUrl, "github.com/codehaven/haven");
  assert.equal(identity.defaultBranch, "main");
  assert.equal(identity.headCommit, git(["rev-parse", "HEAD"], root).trim());
  // The whole result is a legal wire shape, which is what the bridge sends.
  assert.equal(repositoryIdentitySchema.safeParse(identity).success, true);
});

test("a credential in the remote never reaches the proposal", async (t) => {
  // The single most important assertion in this file: a personal access token
  // in an HTTPS remote is a provider credential, and the bridge is the last
  // place it exists. Everything downstream — the API, the audit row, a log —
  // must never be able to see it.
  const root = tempRepo(t);
  git(["remote", "add", "origin", "https://alex:ghp_secretvalue@github.com/org/repo.git"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.remoteUrl, "github.com/org/repo");
  assert.ok(!JSON.stringify(identity).includes("ghp_"));
  assert.ok(!JSON.stringify(identity).includes("alex"));
});

test("a directory that is not a repository says so", async (t) => {
  const root = tempDirectory(t);
  assert.deepEqual(await gitIdentity(root), { state: "no_repository" });
});

test("a repository with no remote says so, and is not an error", async (t) => {
  const root = tempRepo(t);
  assert.deepEqual(await gitIdentity(root), { state: "no_remote" });
});

test("origin wins over another remote, and both are offered", async (t) => {
  const root = tempRepo(t);
  git(["remote", "add", "upstream", "git@github.com:upstream/haven.git"], root);
  git(["remote", "add", "origin", "git@github.com:codehaven/haven.git"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.remoteUrl, "github.com/codehaven/haven");
  assert.deepEqual(
    identity.remotes.map((remote) => remote.name),
    ["origin", "upstream"],
  );
});

test("two remotes with no origin ask the person instead of guessing", async (t) => {
  const root = tempRepo(t);
  git(["remote", "add", "alpha", "git@github.com:alpha/haven.git"], root);
  git(["remote", "add", "beta", "git@github.com:beta/haven.git"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "multiple_remotes");
  assert.ok(identity.state === "multiple_remotes");
  assert.equal(identity.remotes.length, 2);
});

test("a detached HEAD is reported as detached, not as a branch called HEAD", async (t) => {
  const root = tempRepo(t);
  git(["remote", "add", "origin", "git@github.com:codehaven/haven.git"], root);
  git(["checkout", "--detach", "HEAD"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "detached_head");
  assert.ok(identity.state === "detached_head");
  assert.equal(identity.headCommit, git(["rev-parse", "HEAD"], root).trim());
});

test("a branch with no commits is still a branch", async (t) => {
  // `rev-parse --abbrev-ref HEAD` answers `HEAD` here too, so the symbolic ref
  // is what tells an unborn branch apart from a detached one.
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-unborn-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  git(["remote", "add", "origin", "git@github.com:codehaven/haven.git"], root);

  const identity = await gitIdentity(root);

  assert.equal(identity.state, "ready");
  assert.ok(identity.state === "ready");
  assert.equal(identity.defaultBranch, "main");
  assert.equal(identity.headCommit, null);
});

test("a remote that cannot be read is named rather than forwarded", async (t) => {
  const root = tempRepo(t);
  git(["remote", "add", "origin", "git@github.com:codehaven/haven.git"], root);
  git(["remote", "add", "weird", "ftp://example.test/haven.git"], root);

  const identity = await gitIdentity(root);

  assert.deepEqual(identity, { state: "unsupported_remote", remoteNames: ["weird"] });
});
