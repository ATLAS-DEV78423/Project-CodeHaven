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
  snapshotIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitSnapshotManager } from "../src/commands/snapshot.ts";
import { createGitTransportManager, GitTransportError } from "../src/commands/transport.ts";
import { createGitWorktreeManager } from "../src/commands/worktree.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const LANE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SNAPSHOT = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const AUTHOR = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const DEVICE = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const REF = `refs/cosession/${SESSION}/${LANE}/${SNAPSHOT}`;

/** A bare repository two clones can share. */
const bare = (t: TestContext): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "codehaven-remote-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(["init", "--bare", "-b", "main"], dir);
  return dir;
};

/** A clone with one commit and `origin` pointing at `remote`. */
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

/** A snapshot of one lane, committed and named by its ref. */
const snapshotOf = async (root: string, base: string) => {
  const worktree = await createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    label: "lane-one",
    baseCommit: base,
  });
  writeFileSync(path.join(worktree.path, "README.md"), "base\nlane\n");
  return createGitSnapshotManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    baseCommit: base,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey: "transport-key-1",
  });
};

const pushPayload = (commit: string, remote = "origin") => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  snapshotId: SNAPSHOT,
  commit,
  remote,
});

test("a pushed snapshot is fetched by a second clone, and the source never travels", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);

  const pushed = await createGitTransportManager({ root: first.root }).push(
    pushPayload(snapshot.metadata.commit),
  );
  assert.equal(pushed.ref, REF);
  assert.equal(pushed.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], remote).trim(), snapshot.metadata.commit);

  const fetched = await createGitTransportManager({ root: second.root }).fetch({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    remote: "origin",
  });
  assert.equal(fetched.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], second.root).trim(), snapshot.metadata.commit);
  // The second clone's working tree is untouched: a fetch moves objects and one
  // ref, never a checkout.
  assert.equal(git(["status", "--porcelain"], second.root), "");
});

test("a second push of the same snapshot is a retry, not a move", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  const transport = createGitTransportManager({ root: first.root });

  await transport.push(pushPayload(snapshot.metadata.commit));
  const again = await transport.push(pushPayload(snapshot.metadata.commit));
  assert.equal(again.commit, snapshot.metadata.commit);
  assert.equal(git(["rev-parse", REF], remote).trim(), snapshot.metadata.commit);
});

test("a remote ref that already names another commit is refused, not overwritten", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  // Someone else published this snapshot id at the base commit. The object has
  // to reach the remote before a ref there can name it: a bare repository the
  // clones have only just been pointed at holds nothing.
  git(["push", "origin", `${first.base}:${REF}`], first.root);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(pushPayload(snapshot.metadata.commit)),
    (error: unknown) => error instanceof GitTransportError && error.code === "stale_ref",
  );
  assert.equal(git(["rev-parse", REF], remote).trim(), first.base);
  assert.equal(git(["rev-parse", REF], first.root).trim(), snapshot.metadata.commit);
});

test("a fetch that would move a local ref is refused, not overwritten", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const second = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);
  await createGitTransportManager({ root: first.root }).push(pushPayload(snapshot.metadata.commit));
  // The second clone already holds a different commit under this ref.
  git(["update-ref", REF, second.base], second.root);

  await assert.rejects(
    createGitTransportManager({ root: second.root }).fetch({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      snapshotId: SNAPSHOT,
      remote: "origin",
    }),
    (error: unknown) => error instanceof GitTransportError && error.code === "stale_ref",
  );
  assert.equal(git(["rev-parse", REF], second.root).trim(), second.base);
});

test("a remote the repository does not have is not_found", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);
  const snapshot = await snapshotOf(first.root, first.base);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(
      pushPayload(snapshot.metadata.commit, "upstream"),
    ),
    (error: unknown) => error instanceof GitTransportError && error.code === "not_found",
  );
});

test("a commit the local repository does not hold is missing_object", async (t) => {
  const remote = bare(t);
  const first = clone(t, remote);

  await assert.rejects(
    createGitTransportManager({ root: first.root }).push(pushPayload("b".repeat(40))),
    (error: unknown) => error instanceof GitTransportError && error.code === "missing_object",
  );
});

test("a fetch for a snapshot the remote never received is not_found", async (t) => {
  const remote = bare(t);
  const second = clone(t, remote);

  await assert.rejects(
    createGitTransportManager({ root: second.root }).fetch({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      snapshotId: SNAPSHOT,
      remote: "origin",
    }),
    (error: unknown) => error instanceof GitTransportError && error.code === "not_found",
  );
});
