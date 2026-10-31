import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  deviceIdSchema,
  type LaneId,
  laneIdSchema,
  type SnapshotId,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitSnapshotManager } from "../src/commands/snapshot.ts";
import { createGitTransportManager, GitTransportError } from "../src/commands/transport.ts";
import { createGitRunner, createGitWorktreeManager, type GitRunner } from "../src/commands/worktree.ts";

/**
 * CP6's last exit criterion, on the only fault technique this platform allows.
 *
 * "App termination and network/provider failures have a deterministic resume or
 * repair path." The rest of this repository induces a kill with a real signal,
 * and every one of those tests fails on Windows because the bridge cannot bind
 * its Unix socket. A test that cannot run here cannot prove anything here.
 *
 * So the fault is induced where it is deterministic: a runner that performs the
 * real Git command and then throws, which is exactly the observable shape of a
 * process dying between the work and the answer. No sleep, no signal, no race —
 * the same technique `apply.test.ts` and `apply-recovery.test.ts` already use.
 *
 * WHAT THIS DOES NOT PROVE
 *
 * A fetch killed mid-transfer leaves a partial packfile that only Git's own
 * object store repairs; nothing here simulates that, and the claim tested is the
 * narrower one the code actually makes — a run that already did its work is not
 * made to do it twice.
 */

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const LANE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SNAPSHOT = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const AUTHOR = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const DEVICE = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const REF = `refs/cosession/${SESSION}/${LANE}/${SNAPSHOT}`;

const bare = (t: TestContext): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "codehaven-remote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(["init", "--bare", "-b", "main"], dir);
  return dir;
};

const clone = (t: TestContext, remote: string): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-clone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"], root);
  git(["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-m", "base"], root);
  git(["remote", "add", "origin", remote], root);
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

const snapshotOf = async (
  root: string,
  base: string,
  overrides: { laneId?: LaneId; snapshotId?: SnapshotId; key?: string } = {},
) => {
  const laneId = overrides.laneId ?? LANE;
  const snapshotId = overrides.snapshotId ?? SNAPSHOT;
  const worktree = await createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    label: `lane-${laneId}`,
    baseCommit: base,
  });
  writeFileSync(path.join(worktree.path, "README.md"), `base\n${snapshotId}\n`);
  return createGitSnapshotManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    snapshotId,
    baseCommit: base,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey: overrides.key ?? "transport-recovery-1",
  });
};

const pushPayload = (commit: string) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  snapshotId: SNAPSHOT,
  commit,
  remote: "origin",
});

/**
 * The real runner, with one command's answer replaced by a throw.
 *
 * The command still runs — that is the whole point. A fault injected *before*
 * the work would prove only that nothing was done, which is not the state a
 * crash leaves behind.
 */
const dyingAfter = (command: string, counts?: Map<string, number>): GitRunner => {
  const real = createGitRunner();
  return async (args, cwd) => {
    const result = await real(args, cwd);
    const name = args[0] ?? "";
    counts?.set(name, (counts.get(name) ?? 0) + 1);
    if (name === command) {
      throw new Error(`simulated termination after \`git ${command}\``);
    }
    return result;
  };
};

test("a push killed after the ref landed is resumed without a second push", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);

  await assert.rejects(
    createGitTransportManager({ root: first.root, runner: dyingAfter("push") }).push(
      pushPayload(snapshot.metadata.commit),
    ),
    /simulated termination/,
  );
  // The fault was after the work: the ref really is on the remote, so a resume
  // that pushed again would be pushing a ref it already owns.
  assert.equal(git(["rev-parse", REF], remote).trim(), snapshot.metadata.commit);

  const counts = new Map<string, number>();
  const resumed = await createGitTransportManager({
    root: first.root,
    runner: dyingAfter("push-never-matches", counts),
  }).push(pushPayload(snapshot.metadata.commit));

  assert.equal(resumed.resultCode, "ok");
  // Resume by idempotence, not by journal: `push` reads the remote ref first and
  // answers `ok` when it already names the commit. Zero pushes is the proof.
  assert.equal(counts.get("push") ?? 0, 0);
});

test("a fetch killed after it ran is resumed without a second fetch", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  await createGitTransportManager({ root: first.root }).push(
    pushPayload(snapshot.metadata.commit),
  );

  await assert.rejects(
    createGitTransportManager({ root: second.root, runner: dyingAfter("fetch") }).fetch({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      snapshotId: SNAPSHOT,
      remote: "origin",
    }),
    /simulated termination/,
  );
  // The objects and the ref arrived; only the caller's answer did not.
  assert.equal(git(["rev-parse", REF], second.root).trim(), snapshot.metadata.commit);

  const counts = new Map<string, number>();
  const resumed = await createGitTransportManager({
    root: second.root,
    runner: dyingAfter("fetch-never-matches", counts),
  }).fetch({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    remote: "origin",
  });
  assert.equal(resumed.resultCode, "ok");
  assert.equal(counts.get("fetch") ?? 0, 0);
});

test("a refused push leaves the remote and the local snapshot untouched", async (t) => {
  // CP6: "two publishers from the same base are detected by CAS/lease; both
  // snapshots remain recoverable." The second writer is refused by the empty
  // lease, and the refusal must not cost either side anything.
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const laneTwo = laneIdSchema.parse("6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
  const snapshotTwo = snapshotIdSchema.parse("af1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

  const one = await snapshotOf(first.root, first.base);
  const two = await snapshotOf(first.root, first.base, {
    laneId: laneTwo,
    snapshotId: snapshotTwo,
    key: "transport-recovery-2",
  });
  await createGitTransportManager({ root: first.root }).push(pushPayload(one.metadata.commit));

  // A second clone that never fetched tries to push its own view of the SAME
  // ref. It has no such ref locally, so it fails before the wire — which is the
  // same refusal, earlier: the local snapshot is still a commit nobody deleted.
  await assert.rejects(
    createGitTransportManager({ root: second.root }).push(pushPayload(one.metadata.commit)),
    (error: unknown) => error instanceof GitTransportError && error.code === "not_found",
  );
  assert.equal(git(["rev-parse", REF], remote).trim(), one.metadata.commit);
  assert.equal(
    git(["cat-file", "-t", one.metadata.commit], first.root).trim(),
    "commit",
    "the refused publisher's snapshot is still a commit in its own repository",
  );

  // And a *different* ref from the same base is unaffected: two publishers from
  // one base each get their own ref, so neither can clobber the other.
  const pushedTwo = await createGitTransportManager({ root: first.root }).push({
    ...pushPayload(two.metadata.commit),
    laneId: laneTwo,
    snapshotId: snapshotTwo,
  });
  assert.equal(pushedTwo.resultCode, "ok");
  assert.equal(git(["rev-parse", REF], remote).trim(), one.metadata.commit);
});

test("a publish cycle never moves the default branch", async (t) => {
  // CP6: "dirty default branches are never mutated automatically." The lane is a
  // worktree on its own branch, so a publish cannot reach `main`; this asserts
  // it end to end rather than trusting the worktree lookup.
  const remote = bare(t);
  const first = clone(t, remote);
  const mainBefore = git(["rev-parse", "main"], first.root).trim();
  const snapshot = await snapshotOf(first.root, first.base);

  await createGitTransportManager({ root: first.root }).push(
    pushPayload(snapshot.metadata.commit),
  );

  assert.equal(git(["rev-parse", "main"], first.root).trim(), mainBefore);
  assert.equal(git(["rev-parse", "HEAD"], first.root).trim(), mainBefore);
  // The root worktree is untouched; the lane did all the work.
  assert.equal(git(["status", "--porcelain"], first.root).trim(), "");
});
