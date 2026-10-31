import assert from "node:assert/strict";
import test from "node:test";
import type {
  DeviceId,
  LaneId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createMemoryLanePort } from "../../src/adapters/memory-sessions.ts";
import { createMemorySnapshotPort } from "../../src/adapters/memory-snapshots.ts";

const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "77777777-7777-4777-8777-777777777777" as LaneId;
const TARGET = "88888888-8888-4888-8888-888888888888" as LaneId;
const THIRD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LaneId;
const SNAPSHOT = "99999999-9999-4999-8999-999999999999" as SnapshotId;
const AUTHOR = "11111111-1111-4111-8111-111111111111" as UserId;
const REVIEWER = "22222222-2222-4222-8222-222222222222" as UserId;
const DEVICE = "33333333-3333-4333-8333-333333333333" as DeviceId;
const START = new Date("2026-10-31T00:00:00.000Z");

const metadata = (overrides: Record<string, unknown> = {}) => ({
  snapshotId: SNAPSHOT,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  commit: "1123456789abcdef0123456789abcdef01234567",
  tree: "2123456789abcdef0123456789abcdef01234567",
  ref: "refs/cosession/session/lane/snapshot",
  authorId: AUTHOR,
  deviceId: DEVICE,
  idempotencyKey: "publish-1",
  createdAt: START.toISOString(),
  state: "published",
  reviewedBy: null,
  appliedLaneId: null,
  appliedResult: null,
  ...overrides,
});

const setup = async () => {
  const lanes = createMemoryLanePort();
  for (const laneId of [LANE, TARGET, THIRD]) {
    await lanes.saveLane({
      laneId,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      actorId: AUTHOR,
      providerId: "opencode",
      capabilities: {
        structuredEvents: true,
        approvals: true,
        cancellation: true,
        resume: false,
        hooks: false,
        modelSelection: true,
        transcriptExport: true,
        localOnly: true,
        memoryContext: true,
        structuredMemoryProposals: false,
      },
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: START.toISOString(),
    });
  }
  const snapshots = createMemorySnapshotPort({ lanes, now: () => START });
  return { lanes, snapshots };
};

test("a publish stores once and a retry returns the same row", async () => {
  const { snapshots } = await setup();
  const first = await snapshots.publish({ metadata: metadata() as never });
  const second = await snapshots.publish({ metadata: metadata() as never });

  assert.deepEqual(first, { status: "stored", snapshot: metadata() });
  assert.deepEqual(second, { status: "duplicate", snapshot: metadata() });
  assert.equal(
    (await snapshots.list({ workspaceId: WORKSPACE, laneId: LANE, limit: 10 })).length,
    1,
  );
});

test("a reused idempotency key with different content is a conflict", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });

  const reused = await snapshots.publish({
    metadata: metadata({ commit: "3123456789abcdef0123456789abcdef01234567" }) as never,
  });
  assert.deepEqual(reused, { status: "conflict", reason: "idempotency_key_reused" });
});

test("a publish to an absent lane is undefined", async () => {
  const { snapshots } = await setup();
  const absent = await snapshots.publish({
    metadata: metadata({ laneId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) as never,
  });
  assert.equal(absent, undefined);
});

test("a snapshot id is the table's primary key, not a per-lane name", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });
  const reusedId = await snapshots.publish({
    metadata: metadata({
      laneId: TARGET,
      idempotencyKey: "publish-2",
    }) as never,
  });
  assert.deepEqual(reusedId, { status: "conflict", reason: "snapshot_id_reused" });
});

test("list orders by instant, not by the text of the timestamp", async () => {
  const { snapshots } = await setup();
  const earlier = "2026-10-31T00:00:00Z";
  const later = "2026-10-31T00:00:00.5Z";
  await snapshots.publish({
    metadata: metadata({ snapshotId: SNAPSHOT, idempotencyKey: "a", createdAt: later }) as never,
  });
  const second = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab" as SnapshotId;
  await snapshots.publish({
    metadata: metadata({ snapshotId: second, idempotencyKey: "b", createdAt: earlier }) as never,
  });
  const rows = await snapshots.list({ workspaceId: WORKSPACE, laneId: LANE, limit: 10 });
  assert.deepEqual(
    rows.map((row) => row.snapshotId),
    [SNAPSHOT, second],
  );
});

test("review moves published to reviewed exactly once", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });

  const reviewed = await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  assert.equal(reviewed?.status, "reviewed");
  assert.equal(reviewed?.status === "reviewed" ? reviewed.snapshot.state : "", "reviewed");

  const again = await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  assert.equal(again?.status, "duplicate");

  const other = await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: AUTHOR,
  });
  assert.deepEqual(other, { status: "conflict", reason: "already_reviewed" });
});

test("a publish retry after the row was reviewed is still the same publication", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });
  await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  const retry = await snapshots.publish({ metadata: metadata() as never });
  assert.equal(retry?.status, "duplicate");
  assert.equal(retry?.status === "duplicate" ? retry.snapshot.state : "", "reviewed");
});

test("an unreviewed snapshot cannot be recorded as applied", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });

  const early = await snapshots.recordApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: SNAPSHOT,
    targetLaneId: TARGET,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.deepEqual(early, { status: "conflict", reason: "not_reviewed" });
});

test("an apply records its target and its conflict, and a retry is a duplicate", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });
  await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });

  const applied = await snapshots.recordApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: SNAPSHOT,
    targetLaneId: TARGET,
    resultCode: "conflicted",
    conflictedPaths: ["docs/gate.txt"],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.status === "recorded" ? applied.snapshot.state : "", "conflicted");

  const again = await snapshots.recordApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: SNAPSHOT,
    targetLaneId: TARGET,
    resultCode: "conflicted",
    conflictedPaths: ["docs/gate.txt"],
  });
  assert.equal(again?.status, "duplicate");
});

test("a second apply into a different lane is already_applied, not a retry", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });
  await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  const first = await snapshots.recordApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: SNAPSHOT,
    targetLaneId: TARGET,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(first?.status, "recorded");
  const other = await snapshots.recordApply({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: SNAPSHOT,
    targetLaneId: THIRD,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.deepEqual(other, { status: "conflict", reason: "already_applied" });
});

test("a snapshot of another lane is not found", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });

  const other = await snapshots.find({
    workspaceId: WORKSPACE,
    laneId: TARGET,
    snapshotId: SNAPSHOT,
  });
  assert.equal(other, undefined);
});

test("a review naming another session is not found", async () => {
  const { snapshots } = await setup();
  await snapshots.publish({ metadata: metadata() as never });

  // The row is in SESSION; a review that names another session is out of
  // scope, and the answer is the same one an absent row gets.
  const wrongSession = await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as SessionId,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  assert.equal(wrongSession, undefined);

  // The mismatched review changed nothing: the row is still published, so the
  // correct review is the one that moves it.
  const reviewed = await snapshots.review({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: SNAPSHOT,
    reviewerId: REVIEWER,
  });
  assert.equal(reviewed?.status, "reviewed");
});
