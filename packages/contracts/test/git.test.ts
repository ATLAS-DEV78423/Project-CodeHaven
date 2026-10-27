import assert from "node:assert/strict";
import test from "node:test";
import {
  gitDiffPayloadSchema,
  gitDiffResultSchema,
  laneWorktreeMetadataSchema,
  worktreeCreatePayloadSchema,
  worktreeCreateResultSchema,
  worktreeListPayloadSchema,
  worktreeListResultSchema,
  worktreeRemovePayloadSchema,
  worktreeRemoveResultSchema,
} from "../src/git.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SESSION = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const LANE = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const COMMIT = "b".repeat(40);
const metadata = {
  label: "lane-one",
  branch: `codehaven/${SESSION}/${LANE}`,
  baseCommit: COMMIT,
  state: "ready" as const,
};

test("Git/worktree contracts accept bounded metadata-only shapes", () => {
  assert.equal(
    gitDiffPayloadSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      baseCommit: COMMIT,
    }).success,
    true,
  );
  assert.equal(
    gitDiffResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      baseCommit: COMMIT,
      changedPaths: ["src/index.ts"],
      fileCount: 1,
      insertions: 2,
      deletions: 1,
      binaryFiles: 0,
      resultCode: "ok",
    }).success,
    true,
  );
  assert.equal(laneWorktreeMetadataSchema.safeParse(metadata).success, true);
  assert.equal(
    worktreeCreatePayloadSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      label: "lane-one",
      baseCommit: COMMIT,
    }).success,
    true,
  );
  assert.equal(
    worktreeCreateResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      metadata,
      path: "/tmp/repo/.codehaven/worktrees/session/lane",
      resultCode: "ok",
    }).success,
    true,
  );
  assert.equal(worktreeListPayloadSchema.safeParse({ workspaceId: UUID }).success, true);
  assert.equal(
    worktreeListResultSchema.safeParse({
      workspaceId: UUID,
      worktrees: [
        {
          sessionId: SESSION,
          laneId: LANE,
          metadata,
          path: "/tmp/repo/.codehaven/worktrees/session/lane",
        },
      ],
    }).success,
    true,
  );
  assert.equal(
    worktreeRemovePayloadSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
    }).success,
    true,
  );
  assert.equal(
    worktreeRemoveResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      resultCode: "ok",
    }).success,
    true,
  );
});

test("Git/worktree contracts reject traversal, absolute, backslash, NUL, and malformed refs", () => {
  const valid = { workspaceId: UUID, sessionId: SESSION, laneId: LANE, baseCommit: COMMIT };
  for (const baseCommit of ["HEAD", "../HEAD", "b".repeat(39), "B".repeat(40), `${COMMIT}\0`]) {
    assert.equal(
      gitDiffPayloadSchema.safeParse({ ...valid, baseCommit }).success,
      false,
      baseCommit,
    );
  }
  for (const label of ["../lane", "/tmp/lane", "lane\\one", "lane\0one", ""]) {
    assert.equal(worktreeCreatePayloadSchema.safeParse({ ...valid, label }).success, false, label);
  }
  for (const branch of ["../main", "/main", "refs\\heads\\main", "codehaven/../main", ""]) {
    assert.equal(
      laneWorktreeMetadataSchema.safeParse({ ...metadata, branch }).success,
      false,
      branch,
    );
  }
  assert.equal(
    gitDiffResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      baseCommit: COMMIT,
      changedPaths: ["../secret"],
      fileCount: 1,
      insertions: 0,
      deletions: 0,
      binaryFiles: 0,
      resultCode: "ok",
    }).success,
    false,
  );
});

test("Git/worktree contracts reject source and provider payloads", () => {
  const source = {
    workspaceId: UUID,
    sessionId: SESSION,
    laneId: LANE,
    baseCommit: COMMIT,
    source: "repository source",
    diff: "raw patch",
    prompt: "prompt",
    transcript: "transcript",
    stderr: "stderr",
  };
  assert.equal(gitDiffPayloadSchema.safeParse(source).success, false);
  assert.equal(worktreeCreatePayloadSchema.safeParse(source).success, false);
  assert.equal(
    gitDiffResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      baseCommit: COMMIT,
      changedPaths: [],
      fileCount: 0,
      insertions: 0,
      deletions: 0,
      binaryFiles: 0,
      resultCode: "ok",
      diff: "raw patch",
    }).success,
    false,
  );
});

test("local worktree paths are accepted only in local results and are absolute", () => {
  const result = worktreeCreateResultSchema.safeParse({
    workspaceId: UUID,
    sessionId: SESSION,
    laneId: LANE,
    metadata,
    path: "../outside",
    resultCode: "ok",
  });
  assert.equal(result.success, false);
  assert.equal(
    worktreeCreateResultSchema.safeParse({
      workspaceId: UUID,
      sessionId: SESSION,
      laneId: LANE,
      metadata,
      path: "C:\\Users\\test\\repo\\.git\\codehaven\\worktrees\\session\\lane",
      resultCode: "ok",
    }).success,
    true,
  );
});
