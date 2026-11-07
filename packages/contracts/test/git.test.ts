import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPayloadSchema,
  applyResultSchema,
  gitDiffPayloadSchema,
  gitDiffResultSchema,
  gitMergePreviewPayloadSchema,
  gitMergePreviewResultSchema,
  gitRemoteNameSchema,
  laneWorktreeMetadataSchema,
  recoveryJournalRecordSchema,
  snapshotCreatePayloadSchema,
  snapshotCreateResultSchema,
  snapshotFetchPayloadSchema,
  snapshotPushPayloadSchema,
  snapshotRefFor,
  worktreeCreatePayloadSchema,
  worktreeCreateResultSchema,
  worktreeListPayloadSchema,
  worktreeListResultSchema,
  worktreeRemovePayloadSchema,
  worktreeRemoveResultSchema,
} from "../src/git.ts";
import {
  applyOutcomeAgrees,
  snapshotApplyRecordPayloadSchema,
  snapshotListResultSchema,
  snapshotPublishPayloadSchema,
  snapshotResultSchema,
} from "../src/index.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SESSION = "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const LANE = "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const TARGET_LANE = "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const SNAPSHOT = "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const COMMIT = "b".repeat(40);
const SNAPSHOT_COMMIT = "c".repeat(40);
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
  // The label is not caller data at all, so a create payload that carries one is
  // refused however it is spelled — including the well-formed managed label the
  // bridge itself answers with. `lane-one` is in this list on purpose: it passes
  // `worktreeLabelSchema` and still has no place on the input.
  for (const label of ["../lane", "/tmp/lane", "lane\\one", "lane\0one", "", "lane-one"]) {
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

const snapshotMetadata = {
  snapshotId: SNAPSHOT,
  workspaceId: UUID,
  sessionId: SESSION,
  laneId: LANE,
  baseCommit: COMMIT,
  commit: SNAPSHOT_COMMIT,
  tree: COMMIT,
  ref: `refs/cosession/${SESSION}/${LANE}`,
  authorId: UUID,
  deviceId: UUID,
  idempotencyKey: "snapshot-1",
  createdAt: "2026-10-30T10:00:00.000Z",
  state: "local" as const,
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  resolvedAt: null,
};

const snapshotPayload = {
  workspaceId: UUID,
  sessionId: SESSION,
  laneId: LANE,
  snapshotId: SNAPSHOT,
  baseCommit: COMMIT,
  authorId: UUID,
  deviceId: UUID,
  idempotencyKey: "snapshot-1",
};

test("a snapshot payload carries the identity the metadata requires", () => {
  assert.equal(
    snapshotCreatePayloadSchema.safeParse({ ...snapshotPayload, authorId: undefined }).success,
    false,
  );
  assert.equal(snapshotCreatePayloadSchema.safeParse(snapshotPayload).success, true);
});

test("a snapshot result refuses an absolute path or a diff", () => {
  const result = {
    workspaceId: UUID,
    sessionId: SESSION,
    laneId: LANE,
    metadata: snapshotMetadata,
    resultCode: "ok",
  };
  assert.equal(snapshotCreateResultSchema.safeParse(result).success, true);
  for (const extra of [{ path: "/home/x/w" }, { diff: "--- a" }, { stderr: "x" }]) {
    assert.equal(snapshotCreateResultSchema.safeParse({ ...result, ...extra }).success, false);
  }
});

const applyPayload = {
  workspaceId: UUID,
  sessionId: SESSION,
  sourceLaneId: LANE,
  targetLaneId: TARGET_LANE,
  baseCommit: COMMIT,
  snapshotCommit: SNAPSHOT_COMMIT,
};

const applyResult = {
  ...applyPayload,
  conflictedPaths: [] as string[],
  resultCode: "ok" as const,
};

test("an apply payload names both commits and refuses a fourth field", () => {
  assert.equal(applyPayloadSchema.safeParse(applyPayload).success, true);
  assert.equal(
    applyPayloadSchema.safeParse({ ...applyPayload, headCommit: COMMIT }).success,
    false,
  );
  assert.equal(
    applyPayloadSchema.safeParse({ ...applyPayload, snapshotCommit: "HEAD" }).success,
    false,
  );
  assert.equal(
    applyPayloadSchema.safeParse({ ...applyPayload, sourceLaneId: "../lane" }).success,
    false,
  );
});

test("an apply result is ok with no paths and conflicted with paths", () => {
  assert.equal(applyResultSchema.safeParse(applyResult).success, true);
  assert.equal(
    applyResultSchema.safeParse({
      ...applyResult,
      conflictedPaths: ["src/index.ts"],
      resultCode: "conflicted",
    }).success,
    true,
  );
});

test("an apply result cannot report a conflict without a path", () => {
  // A surface that says "conflicted" and names nothing cannot tell a person
  // where to look, so the two are tied together by a refine.
  assert.equal(
    applyResultSchema.safeParse({ ...applyResult, resultCode: "conflicted" }).success,
    false,
  );
  assert.equal(
    applyResultSchema.safeParse({ ...applyResult, conflictedPaths: ["src/index.ts"] }).success,
    false,
  );
});

test("an apply result keeps its conflicted paths repository-relative", () => {
  for (const path of ["../secret", "/abs/path", "C:/repo/file.ts", "src\\index.ts"]) {
    assert.equal(
      applyResultSchema.safeParse({
        ...applyResult,
        conflictedPaths: [path],
        resultCode: "conflicted",
      }).success,
      false,
      path,
    );
  }
});

const journalRecord = {
  journalId: "1f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  workspaceId: UUID,
  sessionId: SESSION,
  laneId: LANE,
  operation: "create" as const,
  stage: "worktree_add" as const,
  branch: `codehaven/${SESSION}/${LANE}`,
  baseCommit: COMMIT,
  localPath: "/tmp/repo/.codehaven/worktrees/session/lane",
  resultCode: "ok" as const,
  recordedAt: "2026-10-30T10:00:00.000Z",
};

test("a journal record CP6.1 wrote still parses without the apply fields", () => {
  assert.equal(recoveryJournalRecordSchema.safeParse(journalRecord).success, true);
  assert.equal(
    recoveryJournalRecordSchema.safeParse({ ...journalRecord, stage: "worktree_remove" }).success,
    true,
  );
});

test("a journal record learns one operation and one stage", () => {
  assert.equal(
    recoveryJournalRecordSchema.safeParse({
      ...journalRecord,
      operation: "apply",
      stage: "apply_merge",
      snapshotCommit: SNAPSHOT_COMMIT,
      targetLaneId: TARGET_LANE,
    }).success,
    true,
  );
});

test("an apply_merge record without a snapshot commit is refused", () => {
  assert.equal(
    recoveryJournalRecordSchema.safeParse({
      ...journalRecord,
      operation: "apply",
      stage: "apply_merge",
      targetLaneId: TARGET_LANE,
    }).success,
    false,
  );
  assert.equal(
    recoveryJournalRecordSchema.safeParse({
      ...journalRecord,
      operation: "apply",
      stage: "apply_merge",
      snapshotCommit: SNAPSHOT_COMMIT,
    }).success,
    false,
  );
});

test("a worktree record cannot name an apply target", () => {
  assert.equal(
    recoveryJournalRecordSchema.safeParse({
      ...journalRecord,
      snapshotCommit: SNAPSHOT_COMMIT,
      targetLaneId: TARGET_LANE,
    }).success,
    false,
  );
});

const PUBLISHED = {
  snapshotId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  commit: "1123456789abcdef0123456789abcdef01234567",
  tree: "2123456789abcdef0123456789abcdef01234567",
  ref: "refs/cosession/4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55/5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55/7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  authorId: "8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  deviceId: "9f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  idempotencyKey: "publish-1",
  createdAt: "2026-10-31T00:00:00.000Z",
};

test("a publish payload refuses a state, a scope and a path", () => {
  assert.equal(snapshotPublishPayloadSchema.safeParse(PUBLISHED).success, true);
  assert.equal(
    snapshotPublishPayloadSchema.safeParse({ ...PUBLISHED, state: "published" }).success,
    false,
  );
  assert.equal(
    snapshotPublishPayloadSchema.safeParse({
      ...PUBLISHED,
      workspaceId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    }).success,
    false,
  );
  assert.equal(
    snapshotPublishPayloadSchema.safeParse({ ...PUBLISHED, path: "src/index.ts" }).success,
    false,
  );
  // The evidence is the server's to stamp: a body that could name its own
  // reviewer is a body that could approve itself.
  for (const evidence of [
    { reviewedBy: "8f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55" },
    { appliedLaneId: "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55" },
    { appliedResult: "ok" },
  ]) {
    assert.equal(
      snapshotPublishPayloadSchema.safeParse({ ...PUBLISHED, ...evidence }).success,
      false,
    );
  }
});

test("an apply record names its paths exactly when it is conflicted", () => {
  assert.equal(
    snapshotApplyRecordPayloadSchema.safeParse({
      targetLaneId: "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      resultCode: "ok",
      conflictedPaths: [],
    }).success,
    true,
  );
  assert.equal(
    snapshotApplyRecordPayloadSchema.safeParse({
      targetLaneId: "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      resultCode: "conflicted",
      conflictedPaths: [],
    }).success,
    false,
  );
  assert.equal(
    snapshotApplyRecordPayloadSchema.safeParse({
      targetLaneId: "6f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
      resultCode: "ok",
      conflictedPaths: ["docs/gate.txt"],
    }).success,
    false,
  );
});

test("a snapshot result and a snapshot list carry metadata only", () => {
  const snapshot = {
    ...PUBLISHED,
    workspaceId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    sessionId: "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    laneId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
    resolvedAt: null,
  };
  assert.equal(snapshotResultSchema.safeParse({ snapshot }).success, true);
  assert.equal(snapshotListResultSchema.safeParse({ snapshots: [snapshot] }).success, true);
  assert.equal(
    snapshotResultSchema.safeParse({ snapshot: { ...snapshot, path: "src/index.ts" } }).success,
    false,
  );
});

test("the one outcome predicate agrees with itself", () => {
  assert.equal(applyOutcomeAgrees({ resultCode: "ok", conflictedPaths: [] }), true);
  assert.equal(applyOutcomeAgrees({ resultCode: "ok", conflictedPaths: ["a"] }), false);
  assert.equal(applyOutcomeAgrees({ resultCode: "conflicted", conflictedPaths: ["a"] }), true);
  assert.equal(applyOutcomeAgrees({ resultCode: "conflicted", conflictedPaths: [] }), false);
});

const IDS = {
  workspaceId: "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  sessionId: "4f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  laneId: "5f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  snapshotId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  commit: "a".repeat(40),
};

test("a snapshot ref is derived from its ids and nothing else", () => {
  assert.equal(
    snapshotRefFor(IDS.sessionId, IDS.laneId, IDS.snapshotId),
    `refs/cosession/${IDS.sessionId}/${IDS.laneId}/${IDS.snapshotId}`,
  );
});

test("a remote is a configured name, not a URL", () => {
  assert.equal(gitRemoteNameSchema.safeParse("origin").success, true);
  assert.equal(gitRemoteNameSchema.safeParse("upstream-2").success, true);
  // A URL, an absolute path, an option and an empty name are all refused.
  assert.equal(gitRemoteNameSchema.safeParse("https://example.com/r.git").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("C:/repos/r.git").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("--upload-pack=evil").success, false);
  assert.equal(gitRemoteNameSchema.safeParse("").success, false);
});

test("neither a push nor a fetch payload can carry a path, a url, a ref or source", () => {
  const payload = {
    workspaceId: IDS.workspaceId,
    sessionId: IDS.sessionId,
    laneId: IDS.laneId,
    snapshotId: IDS.snapshotId,
    commit: IDS.commit,
    remote: "origin",
  };
  assert.equal(snapshotPushPayloadSchema.safeParse(payload).success, true);
  for (const extra of ["path", "url", "ref", "source"]) {
    assert.equal(
      snapshotPushPayloadSchema.safeParse({ ...payload, [extra]: "x" }).success,
      false,
      `${extra} must be refused`,
    );
  }
  // The fetch payload names what to fetch, never the commit it expects back:
  // the commit is the result, and the bridge parses ids at the frame boundary.
  const { commit: _commit, ...fetchPayload } = payload;
  assert.equal(snapshotFetchPayloadSchema.safeParse(fetchPayload).success, true);
  for (const extra of ["path", "url", "ref", "source", "commit"]) {
    assert.equal(
      snapshotFetchPayloadSchema.safeParse({ ...fetchPayload, [extra]: "x" }).success,
      false,
      `fetch must refuse ${extra}`,
    );
  }
});

test("a clean preview names no paths and a conflicted one names at least one", () => {
  const base = {
    workspaceId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    sourceLaneId: "33333333-3333-4333-8333-333333333333",
    targetLaneId: "44444444-4444-4444-8444-444444444444",
    baseCommit: "0123456789abcdef0123456789abcdef01234567",
    snapshotCommit: "1123456789abcdef0123456789abcdef01234567",
    treeOid: "2123456789abcdef0123456789abcdef01234567",
    targetDirty: false,
  };
  assert.equal(
    gitMergePreviewResultSchema.safeParse({ ...base, conflictedPaths: [], resultCode: "clean" })
      .success,
    true,
  );
  assert.equal(
    gitMergePreviewResultSchema.safeParse({
      ...base,
      conflictedPaths: [],
      resultCode: "conflicted",
    }).success,
    false,
  );
  assert.equal(
    gitMergePreviewResultSchema.safeParse({
      ...base,
      conflictedPaths: ["a.txt"],
      resultCode: "clean",
    }).success,
    false,
  );
  // The payload names what to merge and nothing about the result: a caller
  // that could supply `treeOid` or `resultCode` could invent a preview.
  assert.equal(
    gitMergePreviewPayloadSchema.safeParse({
      workspaceId: base.workspaceId,
      sessionId: base.sessionId,
      sourceLaneId: base.sourceLaneId,
      targetLaneId: base.targetLaneId,
      baseCommit: base.baseCommit,
      snapshotCommit: base.snapshotCommit,
    }).success,
    true,
  );
});

test("a stale-base preview names no paths and is not a clean one", () => {
  const base = {
    workspaceId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    sourceLaneId: "33333333-3333-4333-8333-333333333333",
    targetLaneId: "44444444-4444-4444-8444-444444444444",
    baseCommit: "0123456789abcdef0123456789abcdef01234567",
    snapshotCommit: "1123456789abcdef0123456789abcdef01234567",
    treeOid: "2123456789abcdef0123456789abcdef01234567",
    targetDirty: false,
  };
  // The third outcome exists because apply refuses a moved base: a preview
  // that called this clean would promise a merge that apply would not perform.
  assert.equal(
    gitMergePreviewResultSchema.safeParse({
      ...base,
      conflictedPaths: [],
      resultCode: "stale_base",
    }).success,
    true,
  );
  assert.equal(
    gitMergePreviewResultSchema.safeParse({
      ...base,
      conflictedPaths: ["a.txt"],
      resultCode: "stale_base",
    }).success,
    false,
  );
  // The conflicted case still names at least one path, in this same refine.
  assert.equal(
    gitMergePreviewResultSchema.safeParse({
      ...base,
      conflictedPaths: ["a.txt"],
      resultCode: "conflicted",
    }).success,
    true,
  );
});
