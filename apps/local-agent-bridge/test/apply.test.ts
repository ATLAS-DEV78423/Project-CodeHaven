import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  deviceIdSchema,
  laneIdSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  type WorktreeCreateResult,
  workspaceIdSchema,
} from "@codehaven/contracts";
import { createGitApplyManager } from "../src/commands/apply.ts";
import { createGitSnapshotManager } from "../src/commands/snapshot.ts";
import { createGitWorktreeManager } from "../src/commands/worktree.ts";
import { GitRecoveryJournal } from "../src/git-recovery-journal.ts";

const WORKSPACE = workspaceIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SESSION = sessionIdSchema.parse("4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SOURCE = laneIdSchema.parse("5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const TARGET = laneIdSchema.parse("6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const SNAPSHOT = snapshotIdSchema.parse("7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const AUTHOR = userIdSchema.parse("8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");
const DEVICE = deviceIdSchema.parse("9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55");

const git = (args: string[], cwd: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// Git's checkout may write CRLF on a Windows machine with `autocrlf` set; the
// content is what matters here, not the line ending the checkout chose.
const text = (file: string): string => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

const repository = (t: TestContext): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-apply-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(["init", "-b", "main"], root);
  writeFileSync(path.join(root, "README.md"), "base\n");
  git(["add", "README.md"], root);
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", "base"], root);
  return { root, base: git(["rev-parse", "HEAD"], root).trim() };
};

const commit = (cwd: string, message: string): void => {
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-m", message], cwd);
};

const lane = (
  root: string,
  laneId: typeof SOURCE,
  baseCommit: string,
  label: string,
): Promise<WorktreeCreateResult> =>
  createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    label,
    baseCommit,
  });

const snapshotOf = (root: string, baseCommit: string) =>
  createGitSnapshotManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: SOURCE,
    snapshotId: SNAPSHOT,
    baseCommit,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey: "apply-key-1",
  });

const applyInput = (baseCommit: string, snapshotCommit: string) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  sourceLaneId: SOURCE,
  targetLaneId: TARGET,
  baseCommit,
  snapshotCommit,
});

test("a clean apply lands both edits and commits nothing", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  // The target lane's own committed work, which a merge must keep.
  writeFileSync(path.join(target.path, "target.txt"), "target\n");
  git(["add", "target.txt"], target.path);
  commit(target.path, "target work");
  const targetHead = git(["rev-parse", "HEAD"], target.path).trim();

  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);

  const result = await createGitApplyManager({ root }).apply(
    applyInput(base, snapshot.metadata.commit),
  );

  assert.equal(result.resultCode, "ok");
  assert.deepEqual(result.conflictedPaths, []);
  assert.equal(text(path.join(target.path, "README.md")), "base\nsource\n");
  assert.equal(text(path.join(target.path, "target.txt")), "target\n");
  // Staged, not committed: HEAD is still the target lane's own commit.
  assert.equal(git(["rev-parse", "HEAD"], target.path).trim(), targetHead);
  const status = git(["status", "--porcelain=v1"], target.path);
  assert.notEqual(status, "");
  for (const line of status.split("\n").filter((value) => value !== "")) {
    assert.notEqual(line[0], " ", `an unstaged change was left behind: ${line}`);
  }
});

test("a conflicting apply leaves both sides and returns the path", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");

  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], target.path);
  commit(target.path, "target work");

  const result = await createGitApplyManager({ root }).apply(
    applyInput(base, snapshot.metadata.commit),
  );

  assert.equal(result.resultCode, "conflicted");
  assert.deepEqual(result.conflictedPaths, ["README.md"]);
  const conflicted = text(path.join(target.path, "README.md"));
  assert.equal(conflicted.includes("<<<<<<<"), true);
  assert.equal(conflicted.includes(">>>>>>>"), true);
  assert.equal(conflicted.includes("source"), true);
  assert.equal(conflicted.includes("target"), true);
  // No `merge --abort`: the conflict sides are the deliverable, so the index
  // still says both sides modified the file.
  assert.equal(git(["status", "--porcelain=v1"], target.path).startsWith("UU"), true);
});

test("an apply whose target base moved is refused before any merge runs", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);

  // The base moved: main's base commit is rewritten to a new hash with the
  // same tree, and the target lane is created from the rewritten commit. The
  // snapshot's base is no longer an ancestor of the target head, so merging
  // would be a different three-way merge than the one a reviewer saw.
  git(
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--amend",
      "-m",
      "base rewritten",
    ],
    root,
  );
  const moved = git(["rev-parse", "HEAD"], root).trim();
  assert.notEqual(moved, base);
  const target = await lane(root, TARGET, moved, "lane-target");
  const before = text(path.join(target.path, "README.md"));

  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "stale_base" },
  );

  // Byte-identical: the refusal happened before the merge, so nothing was
  // staged, no marker was written and HEAD did not move.
  assert.equal(text(path.join(target.path, "README.md")), before);
  assert.equal(git(["status", "--porcelain=v1"], target.path), "");
  assert.equal(git(["rev-parse", "HEAD"], target.path).trim(), moved);
});

test("an apply into a dirty target is refused", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "dirty.txt"), "uncommitted\n");

  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "dirty_target" },
  );

  // The target's own work is never discarded to make room for a merge.
  assert.equal(text(path.join(target.path, "dirty.txt")), "uncommitted\n");
  assert.equal(git(["rev-parse", "HEAD"], target.path).trim(), base);
  assert.equal(git(["status", "--porcelain=v1"], target.path), "?? dirty.txt\n");
});

test("an apply records its outcome in the journal", async (t) => {
  // A clean apply writes its record before the merge and removes it once the
  // merge settles, so nothing is left for a reader to recover.
  const clean = repository(t);
  const cleanSource = await lane(clean.root, SOURCE, clean.base, "lane-source");
  await lane(clean.root, TARGET, clean.base, "lane-target");
  writeFileSync(path.join(cleanSource.path, "README.md"), "base\nsource\n");
  const cleanSnapshot = await snapshotOf(clean.root, clean.base);
  await createGitApplyManager({ root: clean.root }).apply(
    applyInput(clean.base, cleanSnapshot.metadata.commit),
  );
  const cleanJournal = new GitRecoveryJournal(
    path.join(clean.root, ".git", "codehaven", "recovery"),
  );
  assert.deepEqual(await cleanJournal.list(), []);

  // A conflict is an operation that genuinely needs recovery, so the record
  // stays. `gitResultCodeSchema` has no `conflicted`, hence `recovery_required`.
  const conflicted = repository(t);
  const conflictedSource = await lane(conflicted.root, SOURCE, conflicted.base, "lane-source");
  const conflictedTarget = await lane(conflicted.root, TARGET, conflicted.base, "lane-target");
  writeFileSync(path.join(conflictedSource.path, "README.md"), "base\nsource\n");
  const conflictedSnapshot = await snapshotOf(conflicted.root, conflicted.base);
  writeFileSync(path.join(conflictedTarget.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], conflictedTarget.path);
  commit(conflictedTarget.path, "target work");
  await createGitApplyManager({ root: conflicted.root }).apply(
    applyInput(conflicted.base, conflictedSnapshot.metadata.commit),
  );

  const journal = new GitRecoveryJournal(
    path.join(conflicted.root, ".git", "codehaven", "recovery"),
  );
  const records = await journal.list();
  assert.equal(records.length, 1);
  const record = records[0];
  assert.ok(record);
  assert.equal(record.operation, "apply");
  assert.equal(record.stage, "apply_merge");
  assert.equal(record.snapshotCommit, conflictedSnapshot.metadata.commit);
  assert.equal(record.targetLaneId, TARGET);
  assert.equal(record.resultCode, "recovery_required");
});

test("a lane left mid-merge names recovery, not ordinary dirt", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], target.path);
  commit(target.path, "target work");

  // The first apply conflicts and leaves both its record and the merge state.
  const first = await createGitApplyManager({ root }).apply(
    applyInput(base, snapshot.metadata.commit),
  );
  assert.equal(first.resultCode, "conflicted");

  // A new manager is a new journal instance over the same directory: the
  // restart a later process does. A dirty target alone cannot tell it apart
  // from someone's uncommitted work; the record can.
  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "recovery_required" },
  );
});

test("an unrelated dirty lane is still dirty_target", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "dirty.txt"), "my own work\n");

  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "dirty_target" },
  );
});

test("a process killed before it can clean up leaves a record a later process reads", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);

  // A removal that throws is what a termination between the merge and its
  // cleanup looks like from the next process's side.
  class InterruptedJournal extends GitRecoveryJournal {
    override async remove(): Promise<void> {
      throw new Error("terminated before cleanup");
    }
  }
  const manager = createGitApplyManager({
    root,
    journal: new InterruptedJournal(path.join(root, ".git", "codehaven", "recovery")),
  });
  await assert.rejects(manager.apply(applyInput(base, snapshot.metadata.commit)), {
    message: "terminated before cleanup",
  });

  // The merge is on disk and its record survives it. Delete the `record()` call
  // in apply.ts and this assertion fails: that is the point of the test.
  const journal = new GitRecoveryJournal(path.join(root, ".git", "codehaven", "recovery"));
  const record = await journal.findApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    targetLaneId: TARGET,
    snapshotCommit: snapshot.metadata.commit,
  });
  assert.equal(record?.stage, "apply_merge");
  assert.equal(record?.operation, "apply");

  // And the restarted process says so rather than "dirty_target".
  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "recovery_required" },
  );
});

test("a record left before the merge started is stale, and the clean apply clears it", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);

  // The record a process writes before `merge --no-commit` runs. If that
  // process dies here, the tree is clean and no merge exists: the record is
  // the only trace, and it must not make every later check say "recover".
  const journal = new GitRecoveryJournal(path.join(root, ".git", "codehaven", "recovery"));
  await journal.record({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: SOURCE,
    targetLaneId: TARGET,
    branch: `codehaven/${SESSION}/${TARGET}`,
    baseCommit: base,
    snapshotCommit: snapshot.metadata.commit,
    localPath: target.path,
    operation: "apply",
    stage: "apply_merge",
    resultCode: "recovery_required",
  });

  const result = await createGitApplyManager({ root }).apply(
    applyInput(base, snapshot.metadata.commit),
  );
  assert.equal(result.resultCode, "ok");
  assert.equal(
    await journal.findApply({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      targetLaneId: TARGET,
      snapshotCommit: snapshot.metadata.commit,
    }),
    undefined,
  );

  // Conclude the staged merge, then leave ordinary dirt. The record is gone,
  // so the next refusal names the dirt rather than a merge nobody can find.
  git(["merge", "--abort"], target.path);
  writeFileSync(path.join(target.path, "dirty.txt"), "uncommitted\n");
  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "dirty_target" },
  );
});

test("a record whose merge was abandoned is stale", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], target.path);
  commit(target.path, "target work");

  // The first apply conflicts, writing its record and leaving MERGE_HEAD.
  const first = await createGitApplyManager({ root }).apply(
    applyInput(base, snapshot.metadata.commit),
  );
  assert.equal(first.resultCode, "conflicted");

  // A person abandons the merge rather than resolving it, and leaves their own
  // uncommitted work. The record outlives the merge it named.
  git(["merge", "--abort"], target.path);
  writeFileSync(path.join(target.path, "dirty.txt"), "uncommitted\n");

  await assert.rejects(
    createGitApplyManager({ root }).apply(applyInput(base, snapshot.metadata.commit)),
    { code: "dirty_target" },
  );
  const journal = new GitRecoveryJournal(path.join(root, ".git", "codehaven", "recovery"));
  assert.equal(
    await journal.findApply({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      targetLaneId: TARGET,
      snapshotCommit: snapshot.metadata.commit,
    }),
    undefined,
  );
});

const stateInput = (laneId: typeof SOURCE | typeof TARGET) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId,
});

test("a clean apply is still pending until the person commits it", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);

  const manager = createGitApplyManager({ root });
  const before = git(["status", "--porcelain=v1"], target.path);
  await manager.apply(applyInput(base, snapshot.metadata.commit));
  const after = git(["status", "--porcelain=v1"], target.path);

  // `merge --no-commit` leaves MERGE_HEAD, which is exactly what the state
  // reports: the work is in the lane, the history does not have it yet.
  const pending = await manager.laneState(stateInput(TARGET));
  assert.equal(pending.mergePending, true);
  assert.deepEqual(pending.conflictedPaths, []);
  assert.equal(pending.laneId, TARGET);
  // The read changed nothing: the same porcelain, only what the merge wrote.
  assert.equal(before, "");
  assert.notEqual(after, "");

  commit(target.path, "finish the merge");
  const settled = await manager.laneState(stateInput(TARGET));
  assert.equal(settled.mergePending, false);
  assert.deepEqual(settled.conflictedPaths, []);
});

test("a conflicted lane reports MERGE_HEAD and the unmerged paths", async (t) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], target.path);
  commit(target.path, "target work");

  const manager = createGitApplyManager({ root });
  await manager.apply(applyInput(base, snapshot.metadata.commit));
  const state = await manager.laneState(stateInput(TARGET));
  assert.equal(state.mergePending, true);
  // The same set `git status` shows under "Unmerged paths", which is the list a
  // person resolving the conflict is working from.
  assert.deepEqual(state.conflictedPaths, ["README.md"]);
});

test("a lane with no merge at all says so, and the source lane is readable too", async (t) => {
  const { root, base } = repository(t);
  await lane(root, SOURCE, base, "lane-source");
  await lane(root, TARGET, base, "lane-target");

  const manager = createGitApplyManager({ root });
  const clean = await manager.laneState(stateInput(TARGET));
  assert.equal(clean.mergePending, false);
  assert.deepEqual(clean.conflictedPaths, []);

  // A lane whose worktree exists is answerable whether or not anything landed
  // in it: the read describes the worktree, not the snapshot.
  const source = await manager.laneState(stateInput(SOURCE));
  assert.equal(source.mergePending, false);
  assert.deepEqual(source.conflictedPaths, []);
});

test("a lane that does not exist is not_found, not an empty answer", async (t) => {
  const { root, base } = repository(t);
  await lane(root, TARGET, base, "lane-target");

  // An absent lane is a different fact from a clean one, and reporting it as
  // "no conflicts, no merge" would tell a person their lane is fine.
  await assert.rejects(createGitApplyManager({ root }).laneState(stateInput(SOURCE)), {
    code: "not_found",
  });
});
