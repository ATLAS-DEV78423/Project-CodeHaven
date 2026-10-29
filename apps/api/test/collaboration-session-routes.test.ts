import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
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
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const STRANGER = "44444444-4444-4444-8444-444444444444" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777";
const LANE = "88888888-8888-4888-8888-888888888888";
const BASE_COMMIT = "a".repeat(40);
const WORKTREE = {
  label: "lane-one",
  branch: "codehaven/session/lane-one",
  baseCommit: BASE_COMMIT,
  state: "ready",
};
const START = "2026-01-01T00:00:00.000Z";

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const NOT_FOUND = { code: "not_found", message: "the requested resource is not available" };
const UNAUTHORIZED = { code: "unauthorized", message: "authentication is required" };
const CONFLICT = { code: "conflict", message: "the session state does not allow this change" };
const ALREADY_EXISTS = { code: "conflict", message: "the id is already in use" };
const CLOSED = { code: "conflict", message: "the session is closed" };
const INVALID = { code: "invalid_request", message: "the session request is not valid" };

const CAPABILITIES = {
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

type SessionViewBody = {
  readonly session: {
    readonly sessionId: string;
    readonly workspaceId: string;
    readonly goal: string;
    readonly baseCommit: string;
    readonly state: string;
    readonly createdBy: string;
    readonly createdAt: string;
    readonly closedAt?: string;
  };
  readonly participants: readonly {
    readonly userId: string;
    readonly role: string;
    readonly joinedAt: string;
    readonly removedAt?: string;
  }[];
};

type LaneBody = {
  readonly laneId: string;
  readonly sessionId: string;
  readonly actorId: string;
  readonly providerId: string;
  readonly agentStatus: string;
  readonly coordinationState: string;
  readonly joinedAt: string;
  readonly leftAt?: string;
};

const asSessionView = (body: unknown): SessionViewBody => asObject(body) as SessionViewBody;
const asLane = (body: unknown): LaneBody => asObject(body) as LaneBody;

type Api = {
  readonly baseUrl: string;
  readonly memberships: ReturnType<typeof createMemoryMembershipPort>;
  readonly sessions: ReturnType<typeof createMemorySessionPort>;
  readonly lanes: ReturnType<typeof createMemoryLanePort>;
  readonly audit: ReturnType<typeof createMemoryAuditPort>;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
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
  const clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    ...(options?.withSessions === false
      ? {}
      : { sessionPorts: { sessions, lanes, plan, activity, memberships, audit } }),
    now: () => clock,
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

  /**
   * Seed a live membership and mint a device for it.
   *
   * Both are needed and they are different facts: the membership is what the
   * service authorizes against, the device is what authenticates the request.
   * The fixture route refuses a claimed role that disagrees with the membership,
   * so seeding first is also what keeps the fixture honest.
   */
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
    const body = asObject(result.body);
    assert.ok(typeof body.accessToken === "string");
    return body.accessToken;
  };

  return { baseUrl, memberships, sessions, lanes, audit, signInAs };
};

const sessionsUrl = (api: Api, workspaceId: WorkspaceId = WORKSPACE): string =>
  `${api.baseUrl}/v1/workspaces/${workspaceId}/sessions`;

const sessionUrl = (api: Api, sessionId: string = SESSION): string =>
  `${sessionsUrl(api)}/${sessionId}`;

const createBody = (overrides?: Record<string, unknown>): Record<string, unknown> => ({
  sessionId: SESSION,
  goal: "ship CP3",
  baseCommit: BASE_COMMIT,
  ...overrides,
});

test("a session is created, listed and read over HTTP", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");

  const created = await post(sessionsUrl(api), createBody(), token);
  assert.equal(created.status, 201);
  const view = asSessionView(created.body);
  assert.equal(view.session.sessionId, SESSION);
  assert.equal(view.session.workspaceId, WORKSPACE);
  assert.equal(view.session.state, "open");
  assert.equal(view.session.createdBy, OWNER);
  assert.equal(view.participants.length, 1);
  assert.equal(view.participants[0]?.role, "owner");

  const listed = await get(sessionsUrl(api), token);
  assert.equal(listed.status, 200);
  const sessions = asObject(listed.body).sessions;
  assert.ok(Array.isArray(sessions));
  assert.equal(sessions.length, 1);

  const read = await get(sessionUrl(api), token);
  assert.equal(read.status, 200);
  assert.equal(asSessionView(read.body).session.goal, "ship CP3");
});

test("a repeated create with the same id is a conflict, not a second session", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");

  assert.equal((await post(sessionsUrl(api), createBody(), token)).status, 201);
  const again = await post(sessionsUrl(api), createBody(), token);

  assert.equal(again.status, 409);
  assert.deepEqual(again.body, ALREADY_EXISTS);
  assert.equal(api.sessions.sessions.size, 1);
});

test("the session routes need authentication and a wired surface", async (t) => {
  const api = await startApi(t);

  const anonymous = await post(sessionsUrl(api), createBody());
  assert.equal(anonymous.status, 401);
  assert.deepEqual(anonymous.body, UNAUTHORIZED);

  const unwired = await startApi(t, { withSessions: false });
  const token = await unwired.signInAs(OWNER, "owner");
  const result = await get(sessionsUrl(unwired), token);
  assert.equal(result.status, 501);
  assert.deepEqual(result.body, {
    code: "unsupported",
    message: "sessions are not available on this server",
  });
});

test("a viewer is refused with the one forbidden envelope", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");

  const created = await post(sessionsUrl(api), createBody(), token);
  assert.equal(created.status, 403);
  assert.deepEqual(created.body, FORBIDDEN);
  assert.equal(api.sessions.sessions.size, 0);
});

test("a malformed body and an invalid goal are both invalid_request", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");

  const unknownKey = await post(sessionsUrl(api), { ...createBody(), extra: true }, token);
  assert.equal(unknownKey.status, 400);

  const longGoal = await post(sessionsUrl(api), createBody({ goal: "g".repeat(501) }), token);
  assert.equal(longGoal.status, 400);
  assert.deepEqual(longGoal.body, INVALID);

  const badId = await post(sessionsUrl(api), createBody({ sessionId: "not-a-uuid" }), token);
  assert.equal(badId.status, 400);
  assert.equal(api.sessions.sessions.size, 0);
});

test("a member of another workspace cannot reach a session by its id", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  assert.equal((await post(sessionsUrl(api), createBody(), ownerToken)).status, 201);

  // The path names OTHER_WORKSPACE, where this caller holds no membership.
  const foreign = await get(
    sessionUrl(api, SESSION).replace(WORKSPACE, OTHER_WORKSPACE),
    ownerToken,
  );

  assert.equal(foreign.status, 403);
  assert.deepEqual(foreign.body, FORBIDDEN);
});

test("an unknown session in a workspace the caller belongs to is not_found", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");

  const missing = await get(sessionUrl(api, "99999999-9999-4999-8999-999999999999"), token);

  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, NOT_FOUND);
});

test("participants are added, refused and removed over HTTP", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await api.signInAs(EDITOR, "editor");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const added = await post(`${sessionUrl(api)}/participants`, { userId: EDITOR }, ownerToken);
  assert.equal(added.status, 201);
  const view = asSessionView(added.body);
  assert.equal(view.participants.length, 2);
  assert.equal(view.participants[1]?.role, "editor");

  const duplicate = await post(`${sessionUrl(api)}/participants`, { userId: EDITOR }, ownerToken);
  assert.equal(duplicate.status, 409);
  assert.deepEqual(duplicate.body, ALREADY_EXISTS);

  const stranger = await post(`${sessionUrl(api)}/participants`, { userId: STRANGER }, ownerToken);
  assert.equal(stranger.status, 404);
  assert.deepEqual(stranger.body, NOT_FOUND);

  const removed = await post(`${sessionUrl(api)}/participants/${EDITOR}/remove`, {}, ownerToken);
  assert.equal(removed.status, 200);
  const after = asSessionView(removed.body);
  assert.ok(after.participants.find((entry) => entry.userId === EDITOR)?.removedAt);
});

test("a participant body carrying a role is rejected outright", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await api.signInAs(VIEWER, "viewer");
  await post(sessionsUrl(api), createBody(), ownerToken);

  // The body schema is exact, so a `role` key is a malformed request rather
  // than a silently ignored field. That is the wire half of "a session role
  // cannot exceed the workspace role": there is no channel to send one.
  const result = await post(
    `${sessionUrl(api)}/participants`,
    { userId: VIEWER, role: "owner" },
    ownerToken,
  );

  assert.equal(result.status, 400);
  assert.equal(api.sessions.participants.size, 1, "only the creator is a participant");
});

test("a lane joins, reports status and leaves", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const joined = await post(
    `${sessionUrl(api)}/lanes`,
    { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
    ownerToken,
  );
  assert.equal(joined.status, 201);
  const lane = asLane(joined.body);
  assert.equal(lane.laneId, LANE);
  assert.equal(lane.agentStatus, "idle");
  assert.equal(lane.coordinationState, "active");

  const working = await post(
    `${sessionUrl(api)}/lanes/${LANE}/status`,
    { status: "working" },
    ownerToken,
  );
  assert.equal(working.status, 200);
  assert.equal(asLane(working.body).agentStatus, "working");
  assert.equal(asLane(working.body).coordinationState, "active");

  const listed = await get(`${sessionUrl(api)}/lanes`, ownerToken);
  assert.equal(listed.status, 200);
  const lanes = asObject(listed.body).lanes;
  assert.ok(Array.isArray(lanes) && lanes.length === 1);

  const left = await post(`${sessionUrl(api)}/lanes/${LANE}/leave`, {}, ownerToken);
  assert.equal(left.status, 200);
  assert.ok(asLane(left.body).leftAt);

  // A heartbeat that arrives after the leave is a conflict, not a resurrection.
  const stale = await post(
    `${sessionUrl(api)}/lanes/${LANE}/status`,
    { status: "idle" },
    ownerToken,
  );
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body, CONFLICT);
});

test("a lane worktree route persists metadata, is idempotent, and refuses paths", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), ownerToken);
  assert.equal(
    (
      await post(
        `${sessionUrl(api)}/lanes`,
        { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
        ownerToken,
      )
    ).status,
    201,
  );

  const attached = await post(`${sessionUrl(api)}/lanes/${LANE}/worktree`, WORKTREE, ownerToken);
  assert.equal(attached.status, 200);
  const attachedLane = asLane(attached.body);
  assert.deepEqual((attachedLane as LaneBody & { worktree?: unknown }).worktree, WORKTREE);
  assert.equal("worktreePath" in (attachedLane as Record<string, unknown>), false);

  const retry = await post(`${sessionUrl(api)}/lanes/${LANE}/worktree`, WORKTREE, ownerToken);
  assert.equal(retry.status, 200);

  const conflict = await post(
    `${sessionUrl(api)}/lanes/${LANE}/worktree`,
    { ...WORKTREE, state: "missing" },
    ownerToken,
  );
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body, CONFLICT);

  const path = await post(
    `${sessionUrl(api)}/lanes/${LANE}/worktree`,
    { ...WORKTREE, path: "/home/user/.git/codehaven/worktrees/session/lane" },
    ownerToken,
  );
  assert.equal(path.status, 400);
  assert.equal(api.lanes.lanes.get(LANE)?.worktree?.state, "ready");
});

test("a duplicate lane and an unknown provider are refused", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const body = { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES };
  assert.equal((await post(`${sessionUrl(api)}/lanes`, body, ownerToken)).status, 201);
  // The same person re-joining is the same claim, not a second one: a start names
  // the lane the session list showed it, and that lane exists by definition.
  assert.equal((await post(`${sessionUrl(api)}/lanes`, body, ownerToken)).status, 201);

  // A second person naming that id is the conflict the route reports.
  const editorToken = await api.signInAs(EDITOR, "editor");
  await post(`${sessionUrl(api)}/participants`, { userId: EDITOR }, ownerToken);
  const duplicate = await post(`${sessionUrl(api)}/lanes`, body, editorToken);
  assert.equal(duplicate.status, 409);
  assert.deepEqual(duplicate.body, ALREADY_EXISTS);

  const unknown = await post(
    `${sessionUrl(api)}/lanes`,
    { ...body, laneId: "99999999-9999-4999-8999-999999999999", providerId: "some-other-agent" },
    ownerToken,
  );
  assert.equal(unknown.status, 400);
  assert.deepEqual(unknown.body, INVALID);
});

test("a lane join carrying a prompt is refused as a private payload", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const result = await post(
    `${sessionUrl(api)}/lanes`,
    {
      laneId: LANE,
      providerId: "opencode",
      capabilities: { ...CAPABILITIES, transcript: "the user's private notes" },
    },
    ownerToken,
  );

  assert.equal(result.status, 400);
  assert.equal(api.lanes.lanes.size, 0);
});

test("an editor in the workspace who is not in the session cannot join a lane", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const editorToken = await api.signInAs(EDITOR, "editor");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const result = await post(
    `${sessionUrl(api)}/lanes`,
    { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
    editorToken,
  );

  // Workspace permission is not session membership. The envelope is `forbidden`
  // with the shared message, so the caller cannot tell which of the two refused.
  assert.equal(result.status, 403);
  assert.deepEqual(result.body, FORBIDDEN);
});

test("an owner cannot leave a lane that belongs to someone else", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const editorToken = await api.signInAs(EDITOR, "editor");
  await post(sessionsUrl(api), createBody(), ownerToken);
  await post(`${sessionUrl(api)}/participants`, { userId: EDITOR }, ownerToken);
  assert.equal(
    (
      await post(
        `${sessionUrl(api)}/lanes`,
        { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
        editorToken,
      )
    ).status,
    201,
  );

  const byOwner = await post(`${sessionUrl(api)}/lanes/${LANE}/leave`, {}, ownerToken);
  assert.equal(byOwner.status, 403);

  const byEditor = await post(`${sessionUrl(api)}/lanes/${LANE}/leave`, {}, editorToken);
  assert.equal(byEditor.status, 200);
});

test("ending a session is idempotent and closes it to new work", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await api.signInAs(VIEWER, "viewer");
  await post(sessionsUrl(api), createBody(), ownerToken);

  const first = await post(`${sessionUrl(api)}/end`, {}, ownerToken);
  assert.equal(first.status, 200);
  const closedAt = asSessionView(first.body).session.closedAt;
  assert.ok(closedAt);
  assert.equal(asSessionView(first.body).session.state, "closed");

  const second = await post(`${sessionUrl(api)}/end`, {}, ownerToken);
  assert.equal(second.status, 200, "a retried end must read as success");
  assert.equal(asSessionView(second.body).session.closedAt, closedAt);

  const participant = await post(`${sessionUrl(api)}/participants`, { userId: VIEWER }, ownerToken);
  assert.equal(participant.status, 409);
  assert.deepEqual(participant.body, CLOSED);

  // Reading still works: ending is not deleting.
  const read = await get(sessionUrl(api), ownerToken);
  assert.equal(read.status, 200);
});

test("a viewer reads a session and its lanes but changes nothing", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");
  await post(sessionsUrl(api), createBody(), ownerToken);
  await post(
    `${sessionUrl(api)}/lanes`,
    { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
    ownerToken,
  );

  assert.equal((await get(sessionUrl(api), viewerToken)).status, 200);
  assert.equal((await get(`${sessionUrl(api)}/lanes`, viewerToken)).status, 200);

  const join = await post(
    `${sessionUrl(api)}/lanes`,
    {
      laneId: "99999999-9999-4999-8999-999999999999",
      providerId: "opencode",
      capabilities: CAPABILITIES,
    },
    viewerToken,
  );
  assert.equal(join.status, 403);

  assert.equal((await post(`${sessionUrl(api)}/end`, {}, viewerToken)).status, 403);
});

test("an unrecognised tail under the sessions prefix is not_found", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), token);

  const unknown = await get(`${sessionUrl(api)}/archive`, token);

  assert.equal(unknown.status, 404);
});

test("the audit trail is written through the route, and carries no goal text", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await post(sessionsUrl(api), createBody(), token);
  await post(`${sessionUrl(api)}/end`, {}, token);

  assert.deepEqual(
    api.audit.events.map((event) => event.action),
    ["session.create", "session.end"],
  );
  for (const event of api.audit.events) {
    assert.equal(
      Object.values(event.metadata).includes("ship CP3"),
      false,
      "the session goal must not reach the audit trail",
    );
    assert.equal(event.workspaceId, WORKSPACE);
  }
});
