import assert from "node:assert/strict";

process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createApiServer } from "../src/server.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const VIEWER = "22222222-2222-4222-8222-222222222222" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777";
const START = "2026-01-01T00:00:00.000Z";

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = (response: Response): Promise<JsonResponse> =>
  response.json().then((body: unknown) => ({ status: response.status, body }));

const get = (url: string, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { headers }).then(readJson);
};

const post = (url: string, body: unknown): Promise<JsonResponse> =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(readJson);

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

type Api = {
  readonly baseUrl: string;
  readonly activity: ReturnType<typeof createMemoryActivityPort>;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  /** Append straight to the log: there is no append route, on purpose. */
  readonly seedEvent: (sequence: number, sessionId?: string) => Promise<void>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withSessions?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    ...(options?.withSessions === false
      ? {}
      : { sessionPorts: { sessions, lanes, plan, activity, memberships, audit } }),
    now: () => new Date(START),
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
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
    assert.equal(result.status, 200);
    const body = asObject(result.body);
    assert.ok(typeof body.accessToken === "string");
    return body.accessToken;
  };

  const seedEvent = async (sequence: number, sessionId?: string): Promise<void> => {
    const eventId = `eeeeeeee-eeee-4eee-8eee-${String(sequence).padStart(12, "0")}`;
    const result = await activity.append({
      outboxId: `00000000-0000-4000-9000-${String(sequence).padStart(12, "0")}`,
      eventId,
      workspaceId: WORKSPACE,
      ...(sessionId === undefined ? {} : { sessionId: sessionId as never }),
      actorId: OWNER,
      type: "intent.published",
      schemaVersion: 1,
      ...(sessionId === undefined ? {} : { sessionSequence: sequence }),
      payload: { goal: `step ${sequence}` },
      occurredAt: START,
    });
    assert.equal(result.status, "appended");
  };

  return { baseUrl, activity, signInAs, seedEvent };
};

const activityUrl = (api: Api, workspaceId: WorkspaceId = WORKSPACE): string =>
  `${api.baseUrl}/v1/workspaces/${workspaceId}/activity`;

test("an empty log is a valid page that says the client is caught up", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");

  const result = await get(activityUrl(api), token);

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { events: [], nextCursor: 0, latest: 0, caughtUp: true });
});

test("a page is served from a cursor, in order, with the sequences intact", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);
  await api.seedEvent(2, SESSION);
  await api.seedEvent(3);

  const result = await get(activityUrl(api), token);
  assert.equal(result.status, 200);
  const body = asObject(result.body);
  const events = body.events;
  assert.ok(Array.isArray(events));
  assert.equal(events.length, 3);
  assert.equal(body.nextCursor, 3);
  assert.equal(body.latest, 3);
  assert.equal(body.caughtUp, true);

  const first = asObject(events[0]);
  assert.equal(first.workspaceSequence, 1);
  assert.equal(first.sessionSequence, 1);
  assert.equal(first.sessionId, SESSION);
  // A session-less event carries no session sequence, and the DTO must not
  // invent one.
  const third = asObject(events[2]);
  assert.equal(third.sessionSequence, undefined);
  assert.equal(third.sessionId, undefined);
});

test("a cursor resumes after the last event the client saw", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);
  await api.seedEvent(2, SESSION);

  const resumed = await get(`${activityUrl(api)}?after=1`, token);

  assert.equal(resumed.status, 200);
  const body = asObject(resumed.body);
  const events = body.events;
  assert.ok(Array.isArray(events) && events.length === 1);
  assert.equal(asObject(events[0]).workspaceSequence, 2);
  assert.equal(body.nextCursor, 2);
});

test("a short page reports that the client is not caught up", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);
  await api.seedEvent(2, SESSION);

  const page = await get(`${activityUrl(api)}?limit=1`, token);

  assert.equal(page.status, 200);
  const body = asObject(page.body);
  const events = body.events;
  assert.ok(Array.isArray(events) && events.length === 1);
  assert.equal(body.nextCursor, 1);
  assert.equal(body.latest, 2);
  // The client does not have to subtract anything to know it should ask again.
  assert.equal(body.caughtUp, false);
});

test("a cursor past the end is an empty page, not an error", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);

  const result = await get(`${activityUrl(api)}?after=99`, token);

  assert.equal(result.status, 200);
  const body = asObject(result.body);
  assert.deepEqual(body.events, []);
  assert.equal(body.nextCursor, 99);
  assert.equal(body.caughtUp, true);
});

test("a malformed cursor or limit is an invalid request", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");

  for (const query of ["?after=abc", "?after=-1", "?after=1.5", "?limit=0", "?limit=abc"]) {
    const result = await get(`${activityUrl(api)}${query}`, token);
    assert.equal(result.status, 400, `${query} must be refused`);
    assert.deepEqual(result.body, {
      code: "invalid_request",
      message: "the activity request is not valid",
    });
  }
});

test("the log is readable by every role and never writable over HTTP", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);

  assert.equal((await get(activityUrl(api), viewerToken)).status, 200);
  assert.equal((await get(activityUrl(api), ownerToken)).status, 200);

  // There is no append route: a client that could write the log could forge what
  // a peer is told happened.
  const append = await fetch(`${activityUrl(api)}/events`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ownerToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(append.status, 404);
});

test("a non-member cannot read the log, and a foreign workspace is not distinguishable", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  await api.seedEvent(1, SESSION);

  const foreign = await get(activityUrl(api, OTHER_WORKSPACE), token);

  assert.equal(foreign.status, 403);
  assert.deepEqual(foreign.body, {
    code: "forbidden",
    message: "the actor is not allowed to perform this action",
  });

  const anonymous = await get(activityUrl(api));
  assert.equal(anonymous.status, 401);
});

test("the activity route is unsupported without the session surface", async (t) => {
  const api = await startApi(t, { withSessions: false });
  const token = await api.signInAs(VIEWER, "viewer");

  const result = await get(activityUrl(api), token);

  assert.equal(result.status, 501);
  assert.deepEqual(result.body, {
    code: "unsupported",
    message: "sessions are not available on this server",
  });
});
