import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryPresencePort } from "../src/adapters/memory-presence.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The presence routes over HTTP.
 *
 * Two things a route test can prove that the service test cannot: the status
 * codes, and that a server without migration 0012 says `unsupported` rather than
 * accepting a heartbeat it cannot store. The heartbeat is `200` and not `201`
 * deliberately — it is an upsert of one row, not a creation — and this file
 * asserts that because a client retrying a beat should not see a different
 * status for the same outcome.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const WORKSPACE = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION = "55555555-5555-4555-8555-555555555555" as SessionId;
const MISSING = "66666666-6666-4666-8666-666666666666";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-01-01T00:00:00.000Z";

const NOT_A_PARTICIPANT = {
  code: "forbidden",
  message: "the actor is not a participant of this session",
};
const NOT_FOUND = { code: "not_found", message: "the requested resource is not available" };
const INVALID = { code: "invalid_request", message: "the presence request is not valid" };
const UNSUPPORTED = { code: "unsupported", message: "presence is not available on this server" };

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

type LeaseBody = {
  readonly userId: string;
  readonly sessionId?: string;
  readonly path?: string;
  readonly seenAt: string;
  readonly expiresAt: string;
};

type Api = {
  readonly baseUrl: string;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  readonly seedSession: (token: string) => Promise<void>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withPresence?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  const presence = createMemoryPresencePort();
  const clock = new Date(START);

  const server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
    ...(options?.withPresence === false
      ? {}
      : { presencePorts: { presence, sessions, memberships } }),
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

  const seedSession = async (token: string): Promise<void> => {
    const session = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions`,
      { sessionId: SESSION, goal: "coordinate the change", baseCommit: BASE_COMMIT },
      token,
    );
    assert.equal(session.status, 201);
  };

  return { baseUrl, signInAs, seedSession };
};

const presenceUrl = (api: Api, query = ""): string =>
  `${api.baseUrl}/v1/workspaces/${WORKSPACE}/presence${query}`;

test("a heartbeat is accepted and shows up in the presence list", async (t) => {
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  const beat = await post(presenceUrl(api), { path: "src/index.ts" }, editorToken);
  // `200`, not `201`: the same row is updated on every beat.
  assert.equal(beat.status, 200);
  const lease = asObject(beat.body) as LeaseBody;
  assert.equal(lease.userId, EDITOR);
  assert.equal(lease.path, "src/index.ts");
  assert.equal(lease.seenAt, START);
  assert.ok(Date.parse(lease.expiresAt) > Date.parse(lease.seenAt));

  const listed = await get(presenceUrl(api), viewerToken);
  assert.equal(listed.status, 200);
  const presence = asObject(listed.body).presence as LeaseBody[];
  assert.equal(presence.length, 1);
  assert.equal(presence[0]?.userId, EDITOR);

  // A second beat is still one person.
  await post(presenceUrl(api), { path: "src/other.ts" }, editorToken);
  const again = await get(presenceUrl(api), viewerToken);
  assert.equal((asObject(again.body).presence as LeaseBody[]).length, 1);
});

test("a session channel is filtered, and requires being in the session", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");
  await api.seedSession(ownerToken);

  const inSession = await post(presenceUrl(api), { sessionId: SESSION }, ownerToken);
  assert.equal(inSession.status, 200);
  assert.equal((asObject(inSession.body) as LeaseBody).sessionId, SESSION);

  // The viewer is a member and may read the workspace list...
  const workspaceWide = await get(presenceUrl(api), viewerToken);
  assert.equal(workspaceWide.status, 200);
  assert.equal((asObject(workspaceWide.body).presence as LeaseBody[]).length, 1);

  // ...but announcing themselves INSIDE the session is refused, because they are
  // not a participant of it. That is what makes the session channel private.
  const refused = await post(presenceUrl(api), { sessionId: SESSION }, viewerToken);
  assert.equal(refused.status, 403);
  assert.deepEqual(asObject(refused.body), NOT_A_PARTICIPANT);

  // And the filtered read is answered for a session that exists.
  const filtered = await get(presenceUrl(api, `?sessionId=${SESSION}`), viewerToken);
  assert.equal(filtered.status, 200);
  assert.equal((asObject(filtered.body).presence as LeaseBody[]).length, 1);
});

test("an unknown session is not found, and a bad path is invalid", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await api.seedSession(ownerToken);

  const unknown = await post(presenceUrl(api), { sessionId: MISSING }, ownerToken);
  assert.equal(unknown.status, 404);
  assert.deepEqual(asObject(unknown.body), NOT_FOUND);

  const badPath = await post(presenceUrl(api), { path: "/etc/passwd" }, ownerToken);
  assert.equal(badPath.status, 400);
  assert.deepEqual(asObject(badPath.body), INVALID);
});

test("a server without the presence ports says so rather than half-serving", async (t) => {
  const api = await startApi(t, { withPresence: false });
  const token = await api.signInAs(EDITOR, "editor");

  const refused = await post(presenceUrl(api), {}, token);

  assert.equal(refused.status, 501);
  assert.deepEqual(asObject(refused.body), UNSUPPORTED);
});
