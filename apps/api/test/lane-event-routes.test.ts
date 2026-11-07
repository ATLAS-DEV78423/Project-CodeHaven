import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { LaneId, SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryLaneEventsPort } from "../src/adapters/memory-lane-events.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The lane-event routes over HTTP.
 *
 * What a route test proves that the service test cannot: the status codes, the
 * wire shape, that a conflict is a `409` with a reason a client can branch on,
 * and that a server without migration 0015 answers `unsupported` rather than
 * accepting an event it cannot store.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "77777777-7777-4777-8777-777777777777" as LaneId;
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-01-01T00:00:00.000Z";

const NOT_FOUND = { code: "not_found", message: "the requested resource is not available" };
const INVALID = { code: "invalid_request", message: "the lane event request is not valid" };
const UNSUPPORTED = {
  code: "unsupported",
  message: "lane events are not available on this server",
};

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

const envelope = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  eventId: randomUUID(),
  runId: randomUUID(),
  runSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: START,
  ...overrides,
});

type Api = {
  readonly baseUrl: string;
  readonly eventsUrl: string;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withLaneEvents?: boolean; readonly closeSession?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  const clock = new Date(START);
  const laneEvents = createMemoryLaneEventsPort({ lanes, now: () => clock });

  await sessions.createSession(
    {
      sessionId: SESSION,
      workspaceId: WORKSPACE,
      goal: "run the agent",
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
  await lanes.saveLane({
    laneId: LANE,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    actorId: EDITOR,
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
  if (options?.closeSession === true) {
    await sessions.closeSession(WORKSPACE, SESSION, START);
  }

  const server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
    ...(options?.withLaneEvents === false
      ? {}
      : { laneEventPorts: { laneEvents, sessions, lanes, memberships } }),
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

  const signInAs = async (userId: UserId, role: WorkspaceRole): Promise<string> => {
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
    assert.ok(typeof token === "string");
    return token;
  };

  return {
    baseUrl,
    eventsUrl: `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/events`,
    signInAs,
  };
};

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

test("the lane actor appends an event and gets the stored row back", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  const sent = envelope();

  const appended = await post(api.eventsUrl, sent, token);
  assert.equal(appended.status, 201);
  const record = asObject(appended.body);
  assert.equal(record.eventId, sent.eventId);
  assert.equal(record.runId, sent.runId);
  assert.equal(record.runSequence, 1);
  assert.equal(record.laneSequence, 1);
  assert.equal(record.recordedAt, START);
});

test("browser activity is present on append and replay, and absent on other events", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");

  const browserEvent = envelope({ type: "browser_activity", browserActivity: "started" });
  const appendedBrowser = await post(api.eventsUrl, browserEvent, token);
  assert.equal(appendedBrowser.status, 201);
  assert.equal(asObject(appendedBrowser.body).browserActivity, "started");

  const ordinaryEvent = envelope({ type: "session_started" });
  const appendedOrdinary = await post(api.eventsUrl, ordinaryEvent, token);
  assert.equal(appendedOrdinary.status, 201);
  assert.ok(!Object.hasOwn(asObject(appendedOrdinary.body), "browserActivity"));

  const replay = await get(api.eventsUrl, token);
  assert.equal(replay.status, 200);
  const events = asObject(replay.body).events as readonly Record<string, unknown>[];
  assert.equal(events.length, 2);
  assert.equal(events[0]?.browserActivity, "started");
  assert.ok(!Object.hasOwn(events[1] ?? {}, "browserActivity"));
});

test("a retry is a success that returns the original lane sequence", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  const sent = envelope();

  const first = await post(api.eventsUrl, sent, token);
  const retried = await post(api.eventsUrl, sent, token);

  assert.equal(retried.status, 201);
  assert.equal(asObject(retried.body).laneSequence, asObject(first.body).laneSequence);
});

test("a reused event id with different content is a conflict with a reason code", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  const eventId = randomUUID();
  await post(api.eventsUrl, envelope({ eventId }), token);

  const reused = await post(api.eventsUrl, envelope({ eventId, detail: "different" }), token);
  assert.equal(reused.status, 409);
  const body = asObject(reused.body);
  assert.equal(body.code, "conflict");
  assert.deepEqual(asObject(body.details), { reason: "event_id_reused" });
});

test("a run sequence gap is refused and a fresh run starts at one", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  const runId = randomUUID();
  await post(api.eventsUrl, envelope({ runId, runSequence: 1 }), token);

  const gap = await post(api.eventsUrl, envelope({ runId, runSequence: 3 }), token);
  assert.equal(gap.status, 409);
  assert.deepEqual(asObject(asObject(gap.body).details), { reason: "run_sequence_conflict" });

  const resumed = await post(api.eventsUrl, envelope(), token);
  assert.equal(resumed.status, 201);
  assert.equal(asObject(resumed.body).laneSequence, 2);
});

test("a lane that has left refuses a new event", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  await post(api.eventsUrl, envelope(), token);

  const left = await post(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/leave`,
    {},
    token,
  );
  assert.equal(left.status, 200);

  const after = await post(api.eventsUrl, envelope(), token);
  assert.equal(after.status, 409);
  assert.deepEqual(asObject(asObject(after.body).details), { reason: "lane_left" });
});

test("an invalid envelope is a 400 and the refused value is not echoed", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");

  const absolute = await post(
    api.eventsUrl,
    envelope({ changedPaths: ["/home/someone/private.ts"] }),
    token,
  );
  assert.equal(absolute.status, 400);
  assert.deepEqual(asObject(absolute.body), INVALID);
  assert.ok(!JSON.stringify(absolute.body).includes("private.ts"));

  const unknownKey = await post(api.eventsUrl, envelope({ prompt: "do not store me" }), token);
  assert.equal(unknownKey.status, 400);
  assert.ok(!JSON.stringify(unknownKey.body).includes("store me"));
});

// ---------------------------------------------------------------------------
// Authorization
// ---------------------------------------------------------------------------

test("only the lane's actor may append, and a viewer may still read", async (t) => {
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");
  await post(api.eventsUrl, envelope(), editorToken);

  const notTheActor = await post(api.eventsUrl, envelope(), ownerToken);
  assert.equal(notTheActor.status, 403);

  const notEditor = await post(api.eventsUrl, envelope(), viewerToken);
  assert.equal(notEditor.status, 403);

  const read = await get(api.eventsUrl, viewerToken);
  assert.equal(read.status, 200, "a member who is not the lane's actor may replay it");
});

test("an absent lane is not found, and a foreign session is not distinguishable", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");

  const absent = await get(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${randomUUID()}/events`,
    token,
  );
  assert.equal(absent.status, 404);
  assert.deepEqual(asObject(absent.body), NOT_FOUND);

  const unknownSession = await get(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${randomUUID()}/lanes/${LANE}/events`,
    token,
  );
  assert.equal(unknownSession.status, 404);
  assert.deepEqual(asObject(unknownSession.body), NOT_FOUND);
});

test("a closed session still replays but refuses a new run", async (t) => {
  const api = await startApi(t, { closeSession: true });
  const token = await api.signInAs(EDITOR, "editor");

  const restarted = await post(api.eventsUrl, envelope(), token);
  assert.equal(restarted.status, 409);
  assert.deepEqual(asObject(restarted.body), {
    code: "conflict",
    message: "the session is closed",
  });

  const read = await get(api.eventsUrl, token);
  assert.equal(read.status, 200);
});

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

test("replay pages by cursor and reports the lane's latest", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  const runId = randomUUID();
  for (let sequence = 1; sequence <= 3; sequence += 1) {
    const sent = envelope({
      runId,
      runSequence: sequence,
      type: sequence === 1 ? "session_started" : "status_changed",
    });
    assert.equal((await post(api.eventsUrl, sent, token)).status, 201);
  }

  const first = await get(`${api.eventsUrl}?after=0&limit=2`, token);
  assert.equal(first.status, 200);
  const page = asObject(first.body);
  const events = page.events as readonly Record<string, unknown>[];
  assert.deepEqual(
    events.map((event) => event.laneSequence),
    [1, 2],
  );
  assert.equal(page.nextCursor, 2);
  assert.equal(page.latest, 3);
  assert.equal(page.caughtUp, false);

  const rest = await get(`${api.eventsUrl}?after=${page.nextCursor}&limit=2`, token);
  const restPage = asObject(rest.body);
  assert.equal((restPage.events as unknown[]).length, 1);
  assert.equal(restPage.nextCursor, 3);
  assert.equal(restPage.caughtUp, true);
});

test("a bad cursor is a 400 rather than an empty page", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");

  const bad = await get(`${api.eventsUrl}?after=-1`, token);
  assert.equal(bad.status, 400);
  assert.deepEqual(asObject(bad.body), INVALID);
});

test("a server without the lane-event ports answers unsupported", async (t) => {
  const api = await startApi(t, { withLaneEvents: false });
  const token = await api.signInAs(EDITOR, "editor");

  const result = await post(api.eventsUrl, envelope(), token);
  assert.equal(result.status, 501);
  assert.deepEqual(asObject(result.body), UNSUPPORTED);
});
