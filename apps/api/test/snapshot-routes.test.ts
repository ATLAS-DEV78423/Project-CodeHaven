import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type {
  DeviceId,
  LaneId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createMemorySnapshotPort } from "../src/adapters/memory-snapshots.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The snapshot routes over HTTP.
 *
 * What a route test proves that the service test cannot: the status codes, the
 * wire shape the contracts schemas produce, that a conflict is a `409` with a
 * reason a client can branch on, and that a server without migration 0016
 * answers `unsupported` rather than accepting a snapshot it cannot store.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "77777777-7777-4777-8777-777777777777" as LaneId;
const TARGET = "88888888-8888-4888-8888-888888888888" as LaneId;
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const SNAPSHOT_ID = "7f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
const START = "2026-01-01T00:00:00.000Z";

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const headersFor = (token?: string): Record<string, string> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
};

const post = (url: string, body: unknown, token?: string): Promise<JsonResponse> =>
  fetch(url, { method: "POST", headers: headersFor(token), body: JSON.stringify(body) }).then(
    readJson,
  );

const get = (url: string, token?: string): Promise<JsonResponse> =>
  fetch(url, { headers: headersFor(token) }).then(readJson);

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

/**
 * The publish body.
 *
 * Literal `snapshotId` and `idempotencyKey`, as in the service's `publishBody`:
 * a helper that generated fresh ids per call would make the retry case below
 * publish a second row and prove nothing about idempotency.
 */
const body = (deviceId: DeviceId, author: UserId = EDITOR): Record<string, unknown> => ({
  snapshotId: SNAPSHOT_ID,
  baseCommit: BASE_COMMIT,
  commit: "1123456789abcdef0123456789abcdef01234567",
  tree: "2123456789abcdef0123456789abcdef01234567",
  ref: "refs/cosession/session/lane/snapshot",
  authorId: author,
  deviceId,
  idempotencyKey: "publish-1",
  createdAt: START,
});

type Api = {
  readonly baseUrl: string;
  readonly snapshotsUrl: string;
  readonly reviewUrl: (snapshotId: string) => string;
  readonly applyUrl: (snapshotId: string) => string;
  readonly resolveUrl: (snapshotId: string) => string;
  readonly signInAs: (
    userId: UserId,
    role: WorkspaceRole,
  ) => Promise<{ readonly token: string; readonly deviceId: DeviceId }>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withSnapshots?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  const clock = new Date(START);
  const snapshots = createMemorySnapshotPort({ lanes, now: () => clock });

  await sessions.createSession(
    {
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      goal: "publish a snapshot",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: OWNER,
      createdAt: START,
    },
    {
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      userId: OWNER,
      joinedAsRole: "owner",
      joinedAt: START,
    },
  );
  for (const [userId, role] of [
    [EDITOR, "editor"],
    [VIEWER, "viewer"],
  ] as const) {
    await sessions.addParticipant({
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      userId,
      joinedAsRole: role,
      joinedAt: START,
    });
  }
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
      joinedAt: START,
    });
  }

  const server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
    ...(options?.withSnapshots === false
      ? {}
      : { snapshotPorts: { snapshots, sessions, lanes, memberships, audit } }),
    now: () => clock,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");

  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  const baseUrl = `http://127.0.0.1:${address.port}`;

  const signInAs = async (
    userId: UserId,
    role: WorkspaceRole,
  ): Promise<{ readonly token: string; readonly deviceId: DeviceId }> => {
    memberships.memberships.set(membershipKey(userId, WORKSPACE), {
      userId,
      workspaceId: WORKSPACE,
      role,
    });
    const result = await post(`${baseUrl}/v1/auth/fixture-session`, {
      userId,
      workspaceId: WORKSPACE,
      role,
    });
    assert.equal(result.status, 200, "the fixture sign-in must succeed");
    const token = asObject(result.body).accessToken;
    const deviceId = asObject(result.body).deviceId;
    assert.ok(typeof token === "string");
    assert.ok(typeof deviceId === "string");
    return { token, deviceId: deviceId as DeviceId };
  };

  const laneBase = `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots`;
  return {
    baseUrl,
    snapshotsUrl: laneBase,
    reviewUrl: (snapshotId) => `${laneBase}/${snapshotId}/review`,
    applyUrl: (snapshotId) => `${laneBase}/${snapshotId}/apply`,
    resolveUrl: (snapshotId) => `${laneBase}/${snapshotId}/resolve`,
    signInAs,
  };
};

// ---------------------------------------------------------------------------
// Publish and read
// ---------------------------------------------------------------------------

test("the lane's editor publishes a snapshot and a second client reads it", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const reader = await api.signInAs(VIEWER, "viewer");

  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  assert.equal(published.status, 201);
  const snapshot = asObject(published.body).snapshot;
  assert.equal(asObject(snapshot).state, "published");
  assert.equal(asObject(snapshot).authorId, EDITOR);

  const listed = await get(api.snapshotsUrl, reader.token);
  assert.equal(listed.status, 200);
  const rows = asObject(listed.body).snapshots;
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 1);
  assert.equal((rows[0] as Record<string, unknown>).snapshotId, asObject(snapshot).snapshotId);
});

test("the same idempotency key twice is one row", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");

  // The SAME body both times: the snapshot id and the idempotency key are what
  // make the second delivery a retry, so a fresh `body(...)` would publish a
  // second row and prove nothing.
  const sent = body(author.deviceId);
  await post(api.snapshotsUrl, sent, author.token);
  const retried = await post(api.snapshotsUrl, sent, author.token);
  assert.equal(retried.status, 201);
  assert.equal(asObject(asObject(retried.body).snapshot).snapshotId, sent.snapshotId);

  const listed = await get(api.snapshotsUrl, author.token);
  assert.equal(listed.status, 200);
  const rows = asObject(listed.body).snapshots;
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 1, "a retry must not store a second row");
});

test("reusing an idempotency key for a different publication is a conflict", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");

  const sent = body(author.deviceId);
  const published = await post(api.snapshotsUrl, sent, author.token);
  assert.equal(published.status, 201);

  // The same key and snapshot id, but a different commit: not a retry, so the
  // store refuses to overwrite the row the key already names.
  const changed = await post(
    api.snapshotsUrl,
    { ...sent, commit: "3123456789abcdef0123456789abcdef01234567" },
    author.token,
  );
  assert.equal(changed.status, 409);
  const envelope = asObject(changed.body);
  assert.equal(envelope.code, "conflict");
  assert.equal(asObject(envelope.details).reason, "idempotency_key_reused");
});

test("a body that names another author is forbidden", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const refused = await post(api.snapshotsUrl, body(author.deviceId, OWNER), author.token);
  assert.equal(refused.status, 403);
  assert.equal(asObject(refused.body).code, "forbidden");
});

// ---------------------------------------------------------------------------
// The two transitions
// ---------------------------------------------------------------------------

test("an author cannot review their own snapshot and an owner can", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;

  const self = await post(api.reviewUrl(snapshotId), {}, author.token);
  assert.equal(self.status, 403);

  const reviewed = await post(api.reviewUrl(snapshotId), {}, owner.token);
  assert.equal(reviewed.status, 200);
  assert.equal(asObject(asObject(reviewed.body).snapshot).state, "reviewed");

  const again = await post(api.reviewUrl(snapshotId), {}, owner.token);
  assert.equal(again.status, 200);
  assert.equal(asObject(asObject(again.body).snapshot).state, "reviewed");
});

test("an apply is recorded by the target lane's actor, and its conflict is a state", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;
  await post(api.reviewUrl(snapshotId), {}, owner.token);

  const refused = await post(
    api.applyUrl(snapshotId),
    { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] },
    author.token,
  );
  assert.equal(refused.status, 403);

  const applied = await post(
    api.applyUrl(snapshotId),
    { targetLaneId: TARGET, resultCode: "conflicted", conflictedPaths: ["docs/gate.txt"] },
    owner.token,
  );
  assert.equal(applied.status, 200);
  assert.equal(asObject(asObject(applied.body).snapshot).state, "conflicted");
});

test("an incoherent apply outcome is refused before the store", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;
  await post(api.reviewUrl(snapshotId), {}, owner.token);

  const bad = await post(
    api.applyUrl(snapshotId),
    { targetLaneId: TARGET, resultCode: "conflicted", conflictedPaths: [] },
    owner.token,
  );
  assert.equal(bad.status, 400);
  assert.equal(asObject(bad.body).code, "invalid_request");
});

test("a conflict is settled over the wire, and settling it twice is not a second event", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;
  await post(api.reviewUrl(snapshotId), {}, owner.token);
  await post(
    api.applyUrl(snapshotId),
    { targetLaneId: TARGET, resultCode: "conflicted", conflictedPaths: ["docs/gate.txt"] },
    owner.token,
  );

  // Only the lane the merge landed in may say it is settled.
  const refused = await post(api.resolveUrl(snapshotId), { targetLaneId: TARGET }, author.token);
  assert.equal(refused.status, 403);

  const resolved = await post(api.resolveUrl(snapshotId), { targetLaneId: TARGET }, owner.token);
  assert.equal(resolved.status, 200);
  const row = asObject(asObject(resolved.body).snapshot);
  // The state stays `conflicted`; the resolution is the timestamp beside it.
  assert.equal(row.state, "conflicted");
  assert.equal(typeof row.resolvedAt, "string");

  const retry = await post(api.resolveUrl(snapshotId), { targetLaneId: TARGET }, owner.token);
  assert.equal(retry.status, 200);
  assert.equal(asObject(asObject(retry.body).snapshot).resolvedAt, row.resolvedAt);
});

test("a resolution of a snapshot that never conflicted is a conflict, not a 500", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;
  await post(api.reviewUrl(snapshotId), {}, owner.token);

  const wrong = await post(api.resolveUrl(snapshotId), { targetLaneId: TARGET }, owner.token);
  assert.equal(wrong.status, 409);
  assert.deepEqual(asObject(asObject(wrong.body).details), { reason: "not_conflicted" });
});

// ---------------------------------------------------------------------------
// The degrade and the scope
// ---------------------------------------------------------------------------

test("a server without the snapshot surface answers unsupported", async (t) => {
  const api = await startApi(t, { withSnapshots: false });
  const author = await api.signInAs(EDITOR, "editor");
  const publishBody = body(author.deviceId);
  const applyBody = { targetLaneId: TARGET, resultCode: "ok", conflictedPaths: [] };
  const requests: readonly (readonly [string, () => Promise<JsonResponse>])[] = [
    ["publish", () => post(api.snapshotsUrl, publishBody, author.token)],
    ["list", () => get(api.snapshotsUrl, author.token)],
    ["review", () => post(api.reviewUrl(SNAPSHOT_ID), {}, author.token)],
    ["apply", () => post(api.applyUrl(SNAPSHOT_ID), applyBody, author.token)],
  ];
  for (const [name, send] of requests) {
    const refused = await send();
    assert.equal(refused.status, 501, `${name} must answer 501`);
    assert.equal(asObject(refused.body).code, "unsupported", `${name} must answer unsupported`);
  }
});

test("a snapshot from another lane is not found on review", async (t) => {
  const api = await startApi(t);
  const author = await api.signInAs(EDITOR, "editor");
  const owner = await api.signInAs(OWNER, "owner");
  const published = await post(api.snapshotsUrl, body(author.deviceId), author.token);
  const snapshotId = asObject(asObject(published.body).snapshot).snapshotId as string;

  const wrongLane = await post(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${TARGET}/snapshots/${snapshotId}/review`,
    {},
    owner.token,
  );
  assert.equal(wrongLane.status, 404);
  assert.equal(asObject(wrongLane.body).code, "not_found");
});
