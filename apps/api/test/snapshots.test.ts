import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type {
  DeviceId,
  LaneId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { SNAPSHOT_PAGE_LIMIT } from "@codehaven/contracts";
import { createMemoryMembershipPort } from "../src/adapters/memory.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createMemorySnapshotPort } from "../src/adapters/memory-snapshots.ts";
import { createAuditRecorder } from "../src/audit.ts";
import { createSnapshotService } from "../src/snapshots.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "77777777-7777-4777-8777-777777777777" as LaneId;
const TARGET = "88888888-8888-4888-8888-888888888888" as LaneId;
const DEVICE = "99999999-9999-4999-8999-999999999999" as DeviceId;
const START = new Date("2026-10-31T00:00:00.000Z");

const publishBody = (overrides: Record<string, unknown> = {}) => ({
  snapshotId: "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55",
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  commit: "1123456789abcdef0123456789abcdef01234567",
  tree: "2123456789abcdef0123456789abcdef01234567",
  ref: "refs/cosession/session/lane/snapshot",
  authorId: EDITOR,
  deviceId: DEVICE,
  idempotencyKey: "publish-1",
  createdAt: START.toISOString(),
  ...overrides,
});

const setup = async () => {
  const memberships = createMemoryMembershipPort();
  memberships.memberships.set(
    `${EDITOR}:${WORKSPACE}` as never,
    { userId: EDITOR, workspaceId: WORKSPACE, role: "editor" } as never,
  );
  memberships.memberships.set(
    `${OWNER}:${WORKSPACE}` as never,
    { userId: OWNER, workspaceId: WORKSPACE, role: "owner" } as never,
  );
  memberships.memberships.set(
    `${VIEWER}:${WORKSPACE}` as never,
    { userId: VIEWER, workspaceId: WORKSPACE, role: "viewer" } as never,
  );
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  await sessions.createSession(
    {
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      goal: "publish a snapshot",
      baseCommit: publishBody().baseCommit,
      state: "open",
      createdBy: OWNER,
      createdAt: START.toISOString(),
    },
    {
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      userId: OWNER,
      joinedAsRole: "owner",
      joinedAt: START.toISOString(),
    },
  );
  for (const [laneId, actorId] of [
    [LANE, EDITOR],
    [TARGET, OWNER],
  ] as const) {
    await lanes.saveLane({
      laneId,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      actorId,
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
  const auditPort = createMemoryAuditPort();
  const service = createSnapshotService({
    snapshots,
    sessions,
    lanes,
    memberships,
    audit: createAuditRecorder({ port: auditPort, now: () => START }),
  });
  return { service, snapshots, auditPort };
};

const publish = (service: Awaited<ReturnType<typeof setup>>["service"], overrides = {}) =>
  service.publish({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    deviceId: DEVICE,
    sessionId: SESSION,
    laneId: LANE,
    snapshot: publishBody(overrides),
  });

test("the lane's editor publishes, and the stored state is published", async () => {
  const { service } = await setup();
  const result = await publish(service);
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.value.state : "", "published");
  assert.equal(result.ok ? result.value.authorId : "", EDITOR);
  // A body cannot name its own evidence, so the service stamps what is true of
  // a snapshot nobody has reviewed and nowhere has applied.
  assert.equal(result.ok ? result.value.reviewedBy : "", null);
  assert.equal(result.ok ? result.value.appliedLaneId : "", null);
  assert.equal(result.ok ? result.value.appliedResult : "", null);
});

test("a viewer cannot publish", async () => {
  const { service } = await setup();
  const result = await service.publish({
    actorUserId: VIEWER,
    workspaceId: WORKSPACE,
    deviceId: DEVICE,
    sessionId: SESSION,
    laneId: LANE,
    snapshot: publishBody({ authorId: VIEWER }),
  });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a snapshot attributed to someone else is refused", async () => {
  const { service } = await setup();
  const result = await publish(service, { authorId: OWNER });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a snapshot attributed to another device is refused", async () => {
  const { service } = await setup();
  const result = await publish(service, { deviceId: "12121212-1212-4212-8212-121212121212" });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a caller with no membership in the named workspace is refused", async () => {
  const { service } = await setup();
  const result = await service.publish({
    actorUserId: EDITOR,
    workspaceId: OTHER_WORKSPACE,
    deviceId: DEVICE,
    sessionId: SESSION,
    laneId: LANE,
    snapshot: publishBody(),
  });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a publish to an absent lane in the caller's workspace is not found", async () => {
  const { service } = await setup();
  const absent = await service.publish({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    deviceId: DEVICE,
    sessionId: SESSION,
    laneId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LaneId,
    snapshot: publishBody(),
  });
  assert.deepEqual(absent, { ok: false, reason: "not_found" });
});

test("an author cannot review their own snapshot", async () => {
  const { service } = await setup();
  await publish(service);
  const self = await service.review({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
  });
  assert.deepEqual(self, { ok: false, reason: "forbidden" });
});

test("an owner reviews, and the audit carries ids only", async () => {
  const { service, auditPort } = await setup();
  await publish(service);
  const reviewed = await service.review({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
  });
  assert.equal(reviewed.ok, true);
  assert.equal(reviewed.ok ? reviewed.value.state : "", "reviewed");
  const written = auditPort.events.at(-1);
  assert.equal(written?.action, "snapshot.review");
  assert.equal(written?.targetType, "snapshot");
  assert.deepEqual(written?.metadata, { state: "reviewed" });
});

test("only the target lane's actor records the apply", async () => {
  const { service, auditPort } = await setup();
  await publish(service);
  await service.review({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
  });

  const wrong = await service.recordApply({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
    body: { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] },
  });
  assert.deepEqual(wrong, { ok: false, reason: "forbidden" });

  const applied = await service.recordApply({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
    body: { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] },
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.ok ? applied.value.state : "", "applied");

  const written = auditPort.events.at(-1);
  assert.equal(written?.action, "snapshot.apply");
  assert.equal(written?.targetType, "snapshot");
  assert.deepEqual(written?.metadata, { state: "applied", targetLaneId: TARGET });
  const before = auditPort.events.length;
  const retry = await service.recordApply({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
    body: { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] },
  });
  assert.equal(retry.ok, true);
  assert.equal(auditPort.events.length, before);
});

test("a lane cannot record applying to itself", async () => {
  const { service } = await setup();
  await publish(service);
  await service.review({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
  });
  const self = await service.recordApply({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId: publishBody().snapshotId as SnapshotId,
    body: { targetLaneId: LANE, resultCode: "ok", conflictedPaths: [] },
  });
  assert.deepEqual(self, { ok: false, reason: "invalid" });
});

test("a non-member cannot list", async () => {
  const { service } = await setup();
  const result = await service.list({
    actorUserId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as UserId,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    limit: 10,
  });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
});

test("a non-positive or non-integer limit is invalid", async () => {
  const { service } = await setup();
  for (const limit of [0, -1, 1.5]) {
    const result = await service.list({
      actorUserId: OWNER,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      limit,
    });
    assert.deepEqual(result, { ok: false, reason: "invalid" });
  }
});

test("a list against an absent lane is not found", async () => {
  const { service } = await setup();
  const result = await service.list({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LaneId,
    limit: 10,
  });
  assert.deepEqual(result, { ok: false, reason: "not_found" });
});

test("list clamps to SNAPSHOT_PAGE_LIMIT", async () => {
  const { service } = await setup();
  for (let index = 0; index <= 100; index += 1) {
    await publish(service, {
      snapshotId: randomUUID(),
      idempotencyKey: `publish-${index}`,
    });
  }
  const result = await service.list({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    limit: 1000,
  });
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.value.length : 0, SNAPSHOT_PAGE_LIMIT);
});

/** Publish, review, then apply with a conflict: the only row a resolution applies to. */
const conflicted = async (service: Awaited<ReturnType<typeof setup>>["service"]) => {
  await publish(service);
  const snapshotId = publishBody().snapshotId as SnapshotId;
  await service.review({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId,
  });
  const applied = await service.recordApply({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET, resultCode: "conflicted", conflictedPaths: ["src/a.ts"] },
  });
  assert.equal(applied.ok, true);
  return snapshotId;
};

test("the target lane settles a conflict, and the audit carries ids only", async () => {
  const { service, auditPort } = await setup();
  const snapshotId = await conflicted(service);

  const resolved = await service.resolve({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET },
  });
  assert.equal(resolved.ok, true);
  // The state does not move: `conflicted` already answers "nothing left to do",
  // and the resolution is the timestamp that says the person did it.
  assert.equal(resolved.ok ? resolved.value.state : "", "conflicted");
  assert.ok(resolved.ok && resolved.value.resolvedAt !== null);

  const written = auditPort.events.at(-1);
  assert.equal(written?.action, "snapshot.resolve");
  assert.equal(written?.targetType, "snapshot");
  assert.deepEqual(written?.metadata, { state: "conflicted", targetLaneId: TARGET });
});

test("a second resolution is a duplicate and does not move the timestamp", async () => {
  const { service, auditPort } = await setup();
  const snapshotId = await conflicted(service);
  const first = await service.resolve({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET },
  });
  assert.ok(first.ok);
  const before = auditPort.events.length;

  const retry = await service.resolve({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET },
  });
  assert.equal(retry.ok, true);
  // The first person to say it is settled is the record; a retry reads it back
  // rather than restamping, and a restamp would be a second audit event.
  assert.equal(
    retry.ok ? retry.value.resolvedAt : "moved",
    first.ok ? first.value.resolvedAt : "different",
  );
  assert.equal(auditPort.events.length, before);
});

test("a snapshot that never conflicted cannot be resolved", async () => {
  const { service } = await setup();
  await publish(service);
  const snapshotId = publishBody().snapshotId as SnapshotId;
  await service.review({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: LANE,
    snapshotId,
  });
  await service.recordApply({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] },
  });

  const resolved = await service.resolve({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET },
  });
  assert.deepEqual(resolved, { ok: false, reason: "conflict", conflict: "not_conflicted" });
});

test("only the target lane's actor resolves a conflict", async () => {
  const { service } = await setup();
  const snapshotId = await conflicted(service);

  const wrong = await service.resolve({
    actorUserId: EDITOR,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: TARGET },
  });
  assert.deepEqual(wrong, { ok: false, reason: "forbidden" });
});

test("a resolution naming another lane is refused, not recorded", async () => {
  const { service } = await setup();
  const snapshotId = await conflicted(service);

  // `TARGET` is where the merge landed. A lane that never held the conflict
  // cannot settle it, and the refusal is the store's, not a service guess.
  const elsewhere = await service.resolve({
    actorUserId: OWNER,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sourceLaneId: LANE,
    snapshotId,
    body: { targetLaneId: LANE },
  });
  assert.deepEqual(elsewhere, { ok: false, reason: "invalid" });
});
