// CP6 gate — one reviewer-runnable script that proves the snapshot / apply /
// conflict / recovery scenario against real Git in throwaway repositories.
//
// Run from the repository root: `node scripts/cp6-gate.mjs`. Every assertion is
// independent: a failure prints and the run continues, and the exit code is 1
// if anything failed. Temporary repositories are removed on the way out.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createGitApplyManager,
  GitApplyError,
} from "../apps/local-agent-bridge/src/commands/apply.ts";
import { createGitSnapshotManager } from "../apps/local-agent-bridge/src/commands/snapshot.ts";
import { createGitWorktreeManager } from "../apps/local-agent-bridge/src/commands/worktree.ts";
import { GitRecoveryJournal } from "../apps/local-agent-bridge/src/git-recovery-journal.ts";

// Fixed lowercase UUIDs: the contract brands every id, and a fixed set keeps the
// ref and worktree paths readable in a failure message.
const WORKSPACE = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SESSION = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const LANE_A = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const LANE_B = "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SNAPSHOT_CLEAN = "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SNAPSHOT_CONFLICT = "af1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const AUTHOR = "8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const DEVICE = "9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const GATE_FILE = "alpha\nbeta\ngamma\n";
const GATE_IDENTITY = ["-c", "user.name=Gate", "-c", "user.email=gate@example.com"];

const temporaryDirectories = [];
const failures = [];
let passed = 0;
let total = 0;

const messageOf = (error) =>
  error instanceof Error ? error.message.replace(/\s+/g, " ").trim() : String(error);

async function check(name, assertion) {
  total += 1;
  try {
    await assertion();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}: ${messageOf(error)}`);
  }
}

const run = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const gitText = (args, cwd) =>
  run(args, cwd)
    .replace(/\r\n/g, "\n")
    .replace(/\n+$/, "");

const text = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

const gateFile = (worktree) => text(path.join(worktree, "docs", "gate.txt"));

const laneIds = (laneId) => ({ workspaceId: WORKSPACE, sessionId: SESSION, laneId });

function fixture(label) {
  const root = mkdtempSync(path.join(tmpdir(), `codehaven-cp6-${label}-`));
  temporaryDirectories.push(root);
  gitText(["init", "-b", "main"], root);
  // The assertions compare file contents, so the checkout must not rewrite line
  // endings behind them.
  gitText(["config", "core.autocrlf", "false"], root);
  mkdirSync(path.join(root, "docs"), { recursive: true });
  writeFileSync(path.join(root, "docs", "gate.txt"), GATE_FILE);
  gitText(["add", "docs/gate.txt"], root);
  gitText([...GATE_IDENTITY, "commit", "-m", "base"], root);
  return { root, base: gitText(["rev-parse", "HEAD"], root) };
}

const createLane = (root, laneId, label, baseCommit) =>
  createGitWorktreeManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    label,
    baseCommit,
  });

const snapshotLane = (root, laneId, snapshotId, baseCommit, idempotencyKey) =>
  createGitSnapshotManager({ root }).create({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    snapshotId,
    baseCommit,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey,
  });

const applyPayload = (baseCommit, snapshotCommit) => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  sourceLaneId: LANE_A,
  targetLaneId: LANE_B,
  baseCommit,
  snapshotCommit,
});

const journalDirectory = (root) => path.join(root, ".git", "codehaven", "recovery");

async function cleanApplyScenario() {
  const { root, base } = fixture("clean");
  const worktrees = createGitWorktreeManager({ root });
  const laneA = await createLane(root, LANE_A, "lane-a", base);
  const laneB = await createLane(root, LANE_B, "lane-b", base);

  writeFileSync(path.join(laneA.path, "docs", "gate.txt"), "alpha (A)\nbeta\ngamma\n");
  const snapshot = await snapshotLane(root, LANE_A, SNAPSHOT_CLEAN, base, "gate-clean-1");
  const snapshotCommit = snapshot.metadata.commit;

  // Lane B's edit is committed, not left in the working tree: apply refuses a
  // dirty target rather than discarding uncommitted work, so a clean HEAD is
  // the only state in which the scenario can reach "ok".
  writeFileSync(path.join(laneB.path, "docs", "gate.txt"), "alpha\nbeta\ngamma (B)\n");
  gitText(["add", "docs/gate.txt"], laneB.path);
  gitText([...GATE_IDENTITY, "commit", "-m", "lane B work"], laneB.path);
  const headBefore = gitText(["rev-parse", "HEAD"], laneB.path);
  const countBefore = gitText(["rev-list", "--count", "HEAD"], laneB.path);

  await check("clean apply: the merge reports ok with conflictedPaths []", async () => {
    const result = await createGitApplyManager({ root }).apply(
      applyPayload(base, snapshotCommit),
    );
    assert.equal(result.resultCode, "ok");
    assert.deepEqual(result.conflictedPaths, []);
  });

  await check("clean apply: lane B's docs/gate.txt holds alpha (A), beta, gamma (B)", () => {
    const content = gateFile(laneB.path);
    assert.deepEqual(content.trimEnd().split("\n"), ["alpha (A)", "beta", "gamma (B)"]);
    assert.equal(content.includes("<<<<<<<"), false, "a clean apply left a conflict marker");
  });

  await check("clean apply: lane B's status is a staged modification", () => {
    const status = gitText(["status", "--porcelain"], laneB.path);
    assert.ok(
      status.startsWith("M "),
      `expected a staged modification, got ${JSON.stringify(status)}`,
    );
    assert.ok(status.includes("docs/gate.txt"), `status did not name docs/gate.txt: ${status}`);
    assert.equal(status.includes("UU"), false, `status carried a conflict: ${status}`);
  });

  await check("clean apply: no commit was created in lane B", () => {
    assert.equal(
      gitText(["rev-parse", "HEAD"], laneB.path),
      headBefore,
      "HEAD moved, so the apply committed",
    );
    assert.equal(
      gitText(["rev-list", "--count", "HEAD"], laneB.path),
      countBefore,
      "the commit count grew",
    );
  });

  await check("clean apply: git diff --cached names exactly one file", () => {
    const names = gitText(["diff", "--cached", "--name-only"], laneB.path)
      .split("\n")
      .filter(Boolean);
    assert.deepEqual(names, ["docs/gate.txt"]);
    const stat = gitText(["diff", "--cached", "--stat"], laneB.path);
    assert.ok(stat.includes("docs/gate.txt"), `the stat did not name the file: ${stat}`);
  });

  await check("clean apply: the snapshot ref survives lane A's worktree removal", async () => {
    const ref = `refs/cosession/${SESSION}/${LANE_A}/${SNAPSHOT_CLEAN}`;
    assert.equal(snapshot.metadata.ref, ref);
    await worktrees.remove(laneIds(LANE_A));
    assert.equal(existsSync(laneA.path), false, "lane A's worktree directory still exists");
    assert.equal(gitText(["rev-parse", "--verify", "--quiet", ref], root), snapshotCommit);
  });
}

async function conflictScenario() {
  const { root, base } = fixture("conflict");
  const laneA = await createLane(root, LANE_A, "lane-a", base);
  const laneB = await createLane(root, LANE_B, "lane-b", base);

  writeFileSync(path.join(laneA.path, "docs", "gate.txt"), "alpha\nbeta (A)\ngamma\n");
  const snapshot = await snapshotLane(root, LANE_A, SNAPSHOT_CONFLICT, base, "gate-conflict-1");
  const snapshotCommit = snapshot.metadata.commit;

  writeFileSync(path.join(laneB.path, "docs", "gate.txt"), "alpha\nbeta (B)\ngamma\n");
  gitText(["add", "docs/gate.txt"], laneB.path);
  gitText([...GATE_IDENTITY, "commit", "-m", "lane B edit"], laneB.path);

  const payload = applyPayload(base, snapshotCommit);

  await check("conflict: the merge reports conflicted with docs/gate.txt", async () => {
    const result = await createGitApplyManager({ root }).apply(payload);
    assert.equal(result.resultCode, "conflicted");
    assert.deepEqual(result.conflictedPaths, ["docs/gate.txt"]);
  });

  await check("conflict: both sides are preserved between markers", () => {
    const content = gateFile(laneB.path);
    for (const marker of ["<<<<<<<", "=======", ">>>>>>>"]) {
      assert.ok(content.includes(marker), `missing marker ${marker}: ${JSON.stringify(content)}`);
    }
    assert.ok(content.includes("beta (A)"), "the snapshot side was lost");
    assert.ok(content.includes("beta (B)"), "the target side was lost");
  });

  await check("conflict: lane B's status starts with UU", () => {
    const status = gitText(["status", "--porcelain"], laneB.path);
    assert.ok(status.startsWith("UU"), `expected UU, got ${JSON.stringify(status)}`);
  });

  let records;
  await check("conflict: the journal holds exactly one record, and it is the apply", async () => {
    records = await new GitRecoveryJournal(journalDirectory(root)).list();
    assert.equal(records.length, 1, `expected one record, found ${records.length}`);
    assert.equal(records[0]?.operation, "apply");
    assert.equal(records[0]?.stage, "apply_merge");
  });

  await check("conflict: the record names S2, lane B, and recovery_required", () => {
    assert.ok(records?.[0], "the journal read failed, so there is no record to inspect");
    const record = records[0];
    assert.equal(record.snapshotCommit, snapshotCommit);
    assert.equal(record.targetLaneId, LANE_B);
    assert.equal(record.baseCommit, base);
    // The result-code enum has no "conflicted", so a conflicted apply is
    // journalled as recovery_required: to a journal reader both mean a merge is
    // on disk that only a person can finish.
    assert.equal(record.resultCode, "recovery_required");
  });

  await check("recovery: a fresh journal's findApply returns that record", async () => {
    const found = await new GitRecoveryJournal(journalDirectory(root)).findApply({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      targetLaneId: LANE_B,
      snapshotCommit,
    });
    assert.ok(found, "findApply returned nothing for the conflicted apply");
    assert.equal(found.operation, "apply");
    assert.equal(found.stage, "apply_merge");
    assert.equal(found.snapshotCommit, snapshotCommit);
    assert.equal(found.targetLaneId, LANE_B);
  });

  await check("recovery: a second apply is refused as recovery_required", async () => {
    let refusal;
    try {
      await createGitApplyManager({ root }).apply(payload);
    } catch (error) {
      refusal = error;
    }
    assert.ok(
      refusal instanceof GitApplyError,
      `expected a GitApplyError, got ${refusal === undefined ? "a successful result" : refusal.name}`,
    );
    // The target is dirty because the first apply left a merge on disk, and the
    // journal names this snapshot: "recovery" is the actionable state, while
    // `dirty_target` would tell a caller to clean a worktree that is mid-merge.
    assert.equal(refusal.code, "recovery_required");
  });

  await check("recovery: the conflict markers are still on disk", () => {
    const content = gateFile(laneB.path);
    assert.ok(content.includes("<<<<<<<"), "the refusal discarded the conflict");
    assert.ok(content.includes("beta (A)"));
    assert.ok(content.includes("beta (B)"));
  });
}

async function runScenario(label, scenario) {
  console.log(`\n== ${label} ==`);
  try {
    await scenario();
  } catch (error) {
    total += 1;
    const name = `${label}: scenario setup`;
    failures.push(name);
    console.log(`FAIL ${name}: ${messageOf(error)}`);
  }
}

function cleanup() {
  for (const directory of temporaryDirectories) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Best effort: a leftover temp directory is not a gate failure.
    }
  }
}

async function main() {
  console.log("CP6 gate — snapshot, apply, conflict, recovery");
  console.log(
    `platform ${process.platform} · node ${process.version} · ${gitText(["--version"], process.cwd())}`,
  );
  try {
    await runScenario("clean apply", cleanApplyScenario);
    await runScenario("conflict and recovery", conflictScenario);
  } finally {
    cleanup();
  }

  console.log("");
  if (failures.length === 0) {
    console.log(`SUMMARY PASS ${passed}/${total} checks`);
  } else {
    console.log(`SUMMARY FAIL ${passed}/${total} checks passed, ${failures.length} failed`);
    for (const name of failures) console.log(`  failed: ${name}`);
  }
  process.exitCode = failures.length === 0 ? 0 : 1;
}

await main();
