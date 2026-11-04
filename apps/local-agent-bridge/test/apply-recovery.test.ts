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
import {
  createGitRunner,
  createGitWorktreeManager,
  type GitRunner,
} from "../src/commands/worktree.ts";
import { GitRecoveryJournal } from "../src/git-recovery-journal.ts";
import { assertPrivateFile, privateRoot } from "./platform-privacy.ts";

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

const journalDirectory = (root: string): string => path.join(root, ".git", "codehaven", "recovery");

const repository = (t: TestContext): { root: string; base: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-recovery-"));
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
    idempotencyKey: "apply-recovery-key-1",
  });

const applyInput = (baseCommit: string, snapshotCommit: string) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  sourceLaneId: SOURCE,
  targetLaneId: TARGET,
  baseCommit,
  snapshotCommit,
});

/** A real repository whose target lane and source snapshot both edit `README.md`. */
const conflictingRepository = async (t: TestContext) => {
  const { root, base } = repository(t);
  const source = await lane(root, SOURCE, base, "lane-source");
  const target = await lane(root, TARGET, base, "lane-target");
  writeFileSync(path.join(source.path, "README.md"), "base\nsource\n");
  const snapshot = await snapshotOf(root, base);
  writeFileSync(path.join(target.path, "README.md"), "base\ntarget\n");
  git(["add", "README.md"], target.path);
  commit(target.path, "target work");
  return { root, base, target, snapshotCommit: snapshot.metadata.commit };
};

test("an apply that dies after the merge starts leaves one record naming the snapshot and the target", async (t) => {
  const { root, base, target, snapshotCommit } = await conflictingRepository(t);
  // The merge runs for real and writes `MERGE_HEAD`; the crash lands between
  // that write and the result, which is the only window where the journal is
  // the sole evidence that this lane was mid-merge.
  const crashing: GitRunner = async (args, cwd) => {
    const result = await createGitRunner()(args, cwd);
    if (args.includes("merge")) throw new Error("simulated crash after the merge started");
    return result;
  };

  await assert.rejects(
    createGitApplyManager({ root, runner: crashing }).apply(applyInput(base, snapshotCommit)),
    { message: "simulated crash after the merge started" },
  );

  assert.equal(git(["status", "--porcelain=v1"], target.path).startsWith("UU"), true);
  const journal = new GitRecoveryJournal(journalDirectory(root));
  const records = await journal.list();
  assert.equal(records.length, 1);
  const found = await journal.findApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    targetLaneId: TARGET,
    snapshotCommit,
  });
  assert.ok(found);
  assert.equal(found.operation, "apply");
  assert.equal(found.stage, "apply_merge");
  assert.equal(found.snapshotCommit, snapshotCommit);
  assert.equal(found.targetLaneId, TARGET);
});

test("findApply returns nothing for a snapshot that was never applied here", async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-recovery-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const journal = new GitRecoveryJournal(directory);
  const applied = "a".repeat(40);
  await journal.record({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: SOURCE,
    targetLaneId: TARGET,
    branch: `codehaven/${SESSION}/${TARGET}`,
    baseCommit: "b".repeat(40),
    snapshotCommit: applied,
    localPath: path.join(directory, "worktree"),
    operation: "apply",
    stage: "apply_merge",
    resultCode: "recovery_required",
  });

  // The record is present and matches every other field, so the miss can only
  // come from the snapshot filter rather than from an empty directory.
  const neverApplied = "c".repeat(40);
  assert.equal(
    await journal.findApply({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      targetLaneId: TARGET,
      snapshotCommit: neverApplied,
    }),
    undefined,
  );
  assert.ok(
    await journal.findApply({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      targetLaneId: TARGET,
      snapshotCommit: applied,
    }),
  );
});

test("a second apply of the same snapshot into a mid-merge target is refused as recovery_required", async (t) => {
  const { root, base, target, snapshotCommit } = await conflictingRepository(t);
  const apply = () => createGitApplyManager({ root }).apply(applyInput(base, snapshotCommit));
  const first = await apply();
  assert.equal(first.resultCode, "conflicted");

  // The first record is for this snapshot and this target, so the second apply
  // reads it and says a person must finish the merge — not that the lane is
  // merely dirty, which would hide the recovery the product has to offer.
  await assert.rejects(apply(), { code: "recovery_required" });

  // The refusal came from the preflight, so the first record is still the only
  // one and the conflict sides are still on disk for a person to resolve.
  const journal = new GitRecoveryJournal(journalDirectory(root));
  assert.equal((await journal.list()).length, 1);
  const found = await journal.findApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    targetLaneId: TARGET,
    snapshotCommit,
  });
  assert.ok(found);
  assert.equal(text(path.join(target.path, "README.md")).includes("<<<<<<<"), true);
});

test("the journal file is unreadable to other users", async (t) => {
  // The record's directory is the one the journal itself creates (`mkdir` 0700, `chmod` 0700, the
  // file opened `wx` at 0600), so this asserts the privacy of what that code path wrote. The
  // assertion is the platform's own currency — the mode bits where POSIX enforces them, the
  // security descriptor where Windows does — which is why the old "POSIX file modes are not enforced
  // on Windows" skip is gone: the property is expressible here now. The fixture sits under
  // `privateRoot()` because that is the root whose descriptor the platform restricts to this user.
  const directory = mkdtempSync(path.join(privateRoot(), "codehaven-recovery-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const record = await new GitRecoveryJournal(directory).record({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: SOURCE,
    targetLaneId: TARGET,
    branch: `codehaven/${SESSION}/${TARGET}`,
    baseCommit: "b".repeat(40),
    snapshotCommit: "a".repeat(40),
    localPath: path.join(directory, "worktree"),
    operation: "apply",
    stage: "apply_merge",
    resultCode: "recovery_required",
  });

  const file = path.join(directory, `${record.journalId}.json`);
  assertPrivateFile(file);
});
