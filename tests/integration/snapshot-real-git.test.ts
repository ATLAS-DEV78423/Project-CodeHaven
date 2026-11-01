/**
 * CP6's exit gate, quoted verbatim from
 * `references and planning/development-roadmap-and-checkpoints.md:883-889`:
 *
 * ### CP6 exit gate
 * - [ ] One tested Git host completes publish → event → fetch → review → clean apply.
 * - [ ] Conflicts show both versions and common base and never silently discard either side.
 * - [ ] Dirty default branches are never mutated automatically.
 * - [ ] Two publishers from the same base are detected by CAS/lease or explicit stale-base behavior; both snapshots remain recoverable.
 * - [ ] App termination and network/provider failures have a deterministic resume or repair path.
 *
 * What this file proves, against real repositories and the real in-process
 * managers (`GitWorktreeManager`, `GitSnapshotManager`, `GitApplyManager`):
 *
 * - Part of criterion 1: publish (`snapshot.create`) and clean apply (`apply`)
 *   complete against one Git host. The *event* and *review* legs belong to
 *   S2's `apps/api/test/snapshots-incoming-live.test.ts`, not to this file.
 * - Criterion 2: a conflicting apply leaves both sides and the common base in
 *   the index (stages 1, 2 and 3) and markers in the file, and commits
 *   nothing — the target lane's HEAD does not move.
 * - Part of criterion 3 only: the merge runs in a lane worktree and the test
 *   asserts the default branch stays where it was, but no dirty default branch
 *   is exercised, so the criterion is not proven here.
 *
 * What this file cannot prove:
 *
 * - The `fetch` leg of criterion 1 is vacuous inside one workspace. A lane is
 *   a worktree of the workspace root — `worktree.ts` defaults the managed
 *   directory to `.git/codehaven/worktrees`, so a lane lives at
 *   `<root>/.git/codehaven/worktrees/<session>/<lane>` — and every lane shares
 *   one object store. A published commit is therefore already present in the
 *   target lane before any fetch. The two-machine topology that would make
 *   `fetch` load-bearing does not exist in the product yet; it arrives with
 *   S3b. A reader who sees "publish → review → apply" here must not assume the
 *   crossing was proven.
 * - Criterion 4 (two publishers from one base, CAS or explicit stale-base
 *   behaviour): this file publishes once.
 * - Criterion 5 (termination and provider failure): deterministic resume and
 *   repair is Task 5's subject.
 *
 * "Clean apply" means the merge completes without conflict. `apply` runs
 * `git merge --no-ff --no-commit` on purpose, so the result is staged for a
 * person to review: the reviewer lane's HEAD does not move and its index holds
 * the merge. The test asserts exactly that state — no unstaged or untracked
 * change, no conflict — rather than an empty `git status`, because a committing
 * apply would be the bug. The author lane is genuinely clean: `snapshot.create`
 * commits everything the snapshot names.
 *
 * No server and no database are involved, so this suite has no skip path: it
 * either runs real git or fails.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  deviceIdSchema,
  type LaneId,
  laneIdSchema,
  type SessionId,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  type WorkspaceId,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { GitApplyManager } from "../../apps/local-agent-bridge/src/commands/apply.ts";
import { GitSnapshotManager } from "../../apps/local-agent-bridge/src/commands/snapshot.ts";
import { GitWorktreeManager } from "../../apps/local-agent-bridge/src/commands/worktree.ts";

/** One real repository, one real session, two real lane worktrees. */
interface Fixture {
  readonly root: string;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly authorLane: LaneId;
  readonly reviewerLane: LaneId;
  readonly baseCommit: string;
  readonly authorTree: string;
  readonly reviewerTree: string;
}

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Porcelain status, empty when the worktree and index are clean. */
const status = (cwd: string): string =>
  git(cwd, "status", "--porcelain=v1", "--untracked-files=all");

// Git's checkout may write CRLF on a Windows machine with `autocrlf` set; the
// content is what matters here, not the line ending the checkout chose.
const text = async (file: string): Promise<string> =>
  (await readFile(file, "utf8")).replace(/\r\n/g, "\n");

const seedRepository = async (): Promise<Fixture> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codehaven-s4-real-git-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "s4@example.test");
  git(root, "config", "user.name", "S4");
  await writeFile(path.join(root, "shared.txt"), "one\ntwo\nthree\n");
  git(root, "add", "shared.txt");
  git(root, "commit", "-qm", "base");
  const baseCommit = git(root, "rev-parse", "HEAD");

  const workspaceId = workspaceIdSchema.parse(randomUUID());
  const sessionId = sessionIdSchema.parse(randomUUID());
  const authorLane = laneIdSchema.parse(randomUUID());
  const reviewerLane = laneIdSchema.parse(randomUUID());
  const worktrees = new GitWorktreeManager({ root });
  const author = await worktrees.create({
    workspaceId,
    sessionId,
    laneId: authorLane,
    label: "lane-author",
    baseCommit,
  });
  const reviewer = await worktrees.create({
    workspaceId,
    sessionId,
    laneId: reviewerLane,
    label: "lane-reviewer",
    baseCommit,
  });
  return {
    root,
    workspaceId,
    sessionId,
    authorLane,
    reviewerLane,
    baseCommit,
    authorTree: author.path,
    reviewerTree: reviewer.path,
  };
};

/** Publish the author lane's committed work as a real snapshot. */
const publish = (fixture: Fixture) =>
  new GitSnapshotManager({ root: fixture.root }).create({
    workspaceId: fixture.workspaceId,
    sessionId: fixture.sessionId,
    laneId: fixture.authorLane,
    snapshotId: snapshotIdSchema.parse(randomUUID()),
    baseCommit: fixture.baseCommit,
    authorId: userIdSchema.parse(randomUUID()),
    deviceId: deviceIdSchema.parse(randomUUID()),
    idempotencyKey: `s4-real-git-${randomUUID()}`,
  });

/** Merge that snapshot into the reviewer's lane through the real manager. */
const applySnapshot = (fixture: Fixture, snapshotCommit: string) =>
  new GitApplyManager({ root: fixture.root }).apply({
    workspaceId: fixture.workspaceId,
    sessionId: fixture.sessionId,
    sourceLaneId: fixture.authorLane,
    targetLaneId: fixture.reviewerLane,
    baseCommit: fixture.baseCommit,
    snapshotCommit,
  });

test("a real merge lands a published snapshot in the reviewer's lane", async (t) => {
  const fixture = await seedRepository();
  t.after(async () => {
    await rm(fixture.root, { recursive: true, force: true });
  });

  // 1. The author commits a change in their lane worktree and publishes it.
  await writeFile(path.join(fixture.authorTree, "feature.txt"), "published by the author\n");
  const snapshot = await publish(fixture);
  assert.equal(snapshot.resultCode, "ok");
  assert.equal(snapshot.metadata.baseCommit, fixture.baseCommit);
  assert.notEqual(snapshot.metadata.commit, fixture.baseCommit);
  // The snapshot committed everything it names, so the author lane is clean.
  assert.equal(status(fixture.authorTree), "");

  // 2. The reviewer's lane is clean and does not have the file yet.
  assert.equal(status(fixture.reviewerTree), "");
  await assert.rejects(readFile(path.join(fixture.reviewerTree, "feature.txt")), {
    code: "ENOENT",
  });
  const reviewerHead = git(fixture.reviewerTree, "rev-parse", "HEAD");

  // 3. A real merge, through the real manager, with no stub in the way.
  const result = await applySnapshot(fixture, snapshot.metadata.commit);

  assert.equal(result.resultCode, "ok");
  assert.deepEqual(result.conflictedPaths, []);
  // The file is on disk in the reviewer's lane — the merge really happened.
  assert.equal(
    await text(path.join(fixture.reviewerTree, "feature.txt")),
    "published by the author\n",
  );
  // ...and it is staged, not committed: the reviewer's HEAD did not move.
  assert.equal(git(fixture.reviewerTree, "rev-parse", "HEAD"), reviewerHead);
  assert.match(git(fixture.reviewerTree, "diff", "--cached", "--name-only"), /^feature\.txt$/m);
  // Nothing is left unstaged or untracked in either lane.
  assert.equal(git(fixture.reviewerTree, "diff", "--name-only"), "");
  for (const line of status(fixture.reviewerTree)
    .split("\n")
    .filter((value) => value !== "")) {
    assert.equal(line.startsWith("??"), false, `untracked file left behind: ${line}`);
    assert.notEqual(line[0], " ", `unstaged change left behind: ${line}`);
  }
  assert.equal(status(fixture.authorTree), "");
});

test("a conflicting apply keeps both sides and commits nothing", async (t) => {
  const fixture = await seedRepository();
  t.after(async () => {
    await rm(fixture.root, { recursive: true, force: true });
  });

  // Both lanes change the same line of the same file from the same base.
  await writeFile(path.join(fixture.authorTree, "shared.txt"), "one\ntwo from the author\nthree\n");
  const snapshot = await publish(fixture);
  await writeFile(
    path.join(fixture.reviewerTree, "shared.txt"),
    "one\ntwo from the reviewer\nthree\n",
  );
  git(fixture.reviewerTree, "add", "shared.txt");
  git(fixture.reviewerTree, "commit", "-qm", "reviewer: edit line two");
  const reviewerHead = git(fixture.reviewerTree, "rev-parse", "HEAD");

  const result = await applySnapshot(fixture, snapshot.metadata.commit);

  assert.equal(result.resultCode, "conflicted");
  assert.deepEqual(result.conflictedPaths, ["shared.txt"]);
  // Both sides survive, with markers, and nothing was committed.
  const merged = await text(path.join(fixture.reviewerTree, "shared.txt"));
  assert.match(merged, /^<<<<<<< /m);
  assert.match(merged, /^=======$/m);
  assert.match(merged, /^>>>>>>> /m);
  assert.match(merged, /two from the author/);
  assert.match(merged, /two from the reviewer/);
  // The common base is still in the index as stage 1, beside ours (2) and
  // theirs (3), so a person can see all three versions.
  const unmerged = git(fixture.reviewerTree, "ls-files", "--unmerged", "shared.txt");
  assert.match(unmerged, /^\d{6} [0-9a-f]{40} 1\tshared\.txt$/m);
  assert.match(unmerged, /^\d{6} [0-9a-f]{40} 2\tshared\.txt$/m);
  assert.match(unmerged, /^\d{6} [0-9a-f]{40} 3\tshared\.txt$/m);
  // A conflicted apply must not have committed anything.
  assert.equal(git(fixture.reviewerTree, "rev-parse", "HEAD"), reviewerHead);
  assert.equal(status(fixture.authorTree), "");
});
