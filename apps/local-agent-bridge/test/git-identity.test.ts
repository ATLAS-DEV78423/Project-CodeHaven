import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { repositoryIdentitySchema } from "@codehaven/contracts";
import { gitIdentity, gitStatus, runGit } from "../src/commands/git.ts";

/** Run one git command in a real throwaway repository; the shell is never used. */
const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const commit = (cwd: string, message: string): void => {
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", message], cwd);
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

/**
 * `runGit` (behind `git.status` / `git.identity`) must spawn `git` with a closed
 * environment, exactly as `createGitRunner` does. Before the fix it passed no
 * `env`, so the child inherited the bridge's whole `process.env` — which let a
 * `GIT_CONFIG_GLOBAL` sitting in that environment redirect which repository the
 * read described, and let any exported credential reach a process git spawns.
 */
test("a global git config in the bridge environment does not redirect the identity read", async (t) => {
  const root = tempRepo(t);
  // A global config the repository does not carry, reachable only through the
  // bridge's environment.
  const dir = mkdtempSync(path.join(tmpdir(), "codehaven-gitcfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, "canary.gitconfig");
  writeFileSync(config, '[remote "leaked"]\n\turl = https://leak.invalid/attacker.git\n');
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = config;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
  });

  // The repository has no remote of its own; the injected one must not appear.
  assert.deepEqual(await gitIdentity(root), { state: "no_remote" });
  // And the read still works normally under the closed environment.
  const status = await gitStatus(root);
  assert.equal(status.branch, "main");
});

test("the bridge's exported credentials do not reach a process git spawns", async (t) => {
  const root = tempRepo(t);
  const dir = mkdtempSync(path.join(tmpdir(), "codehaven-envleak-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // A script git would run through an injected alias, printing a bridge secret.
  const leak = path.join(dir, "leak.mjs");
  writeFileSync(leak, 'process.stdout.write(process.env.CODEHAVEN_CANARY ?? "<absent>")\n');
  const config = path.join(dir, "canary.gitconfig");
  writeFileSync(
    config,
    `[alias]\n\tcanary = "!node ${leak.replaceAll("\\", "/")}"\n`,
  );
  const previousConfig = process.env.GIT_CONFIG_GLOBAL;
  const previousSecret = process.env.CODEHAVEN_CANARY;
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.CODEHAVEN_CANARY = "postgres://u:SUPERSECRET@host/db";
  t.after(() => {
    if (previousConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousConfig;
    if (previousSecret === undefined) delete process.env.CODEHAVEN_CANARY;
    else process.env.CODEHAVEN_CANARY = previousSecret;
  });

  // The alias lives only in the injected config and the secret only in the
  // bridge environment; with the child's env closed, neither reaches it.
  const result = await runGit(["canary"], root);
  assert.ok(!result.stdout.includes("SUPERSECRET"));
});
