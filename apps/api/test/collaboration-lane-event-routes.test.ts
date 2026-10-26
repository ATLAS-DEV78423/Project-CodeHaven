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
const OTHER_SESSION = "88888888-8888-4888-8888-888888888888";
const LANE = "99999999-9999-4999-8999-999999999999";
const BASE_COMMIT = "a".repeat(40);
const START = "2026-01-01T00:00:00.000Z";

const AGENT_EVENT = {
  type: "progress_summary",
  agentState: "running",
  occurredAt: "2026-10-26T10:00:00.000Z",
  detail: "read a file",
};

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

const readJson = (response: Response): Promise<JsonResponse> =>
  response.json().then((body: unknown) => ({ status: response.status, body }));

const get = (url: string, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { headers }).then(readJson);
};

const post = (url: string, body: unknown, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { method: "POST", headers, body: JSON.stringify(body) }).then(readJson);
};

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null, "the body must be an object");
  return value as Record<string, unknown>;
};

type Api = {
  readonly baseUrl: string;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  readonly createSessionAndLane: (token: string) => Promise<void>;
};

const startApi = async (t: TestContext): Promise<Api> => {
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
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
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

  const createSessionAndLane = async (token: string): Promise<void> => {
    const created = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions`,
      { sessionId: SESSION, goal: "ship CP3", baseCommit: BASE_COMMIT },
      token,
    );
    assert.equal(created.status, 201, "the fixture session must be created");
    const lane = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes`,
      { laneId: LANE, providerId: "opencode", capabilities: CAPABILITIES },
      token,
    );
    assert.equal(lane.status, 201, "the fixture lane must join");
  };

  return { baseUrl, signInAs, createSessionAndLane };
};

const eventsUrl = (
  api: Api,
  sessionId: string = SESSION,
  laneId: string = LANE,
  workspaceId: WorkspaceId = WORKSPACE,
): string =>
  `${api.baseUrl}/v1/workspaces/${workspaceId}/sessions/${sessionId}/lanes/${laneId}/events`;

const activityUrl = (api: Api): string => `${api.baseUrl}/v1/workspaces/${WORKSPACE}/activity`;

const batch = (count = 1) => ({
  events: Array.from({ length: count }, (_, index) => ({
    eventId: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    event: AGENT_EVENT,
  })),
});

const replay = async (api: Api, token: string): Promise<Record<string, unknown>[]> => {
  const response = await get(activityUrl(api), token);
  assert.equal(response.status, 200);
  const events = asObject(response.body).events;
  assert.ok(Array.isArray(events));
  return events as Record<string, unknown>[];
};

test("a batch is accepted, durable, and replayed through the activity route", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  const posted = await post(eventsUrl(api), batch(), token);
  assert.equal(posted.status, 200);
  assert.deepEqual(posted.body, { appended: 1, duplicates: 0, lastSequence: 1 });

  const events = await replay(api, token);
  assert.equal(events[0]?.type, "agent.progress_summary");
  assert.equal(events[0]?.laneId, LANE);
});

test("the same batch twice is accepted twice, and the log holds one line", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  await post(eventsUrl(api), batch(), token);
  const again = await post(eventsUrl(api), batch(), token);

  assert.equal(again.status, 200);
  assert.deepEqual(again.body, { appended: 0, duplicates: 1 });
  assert.equal((await replay(api, token)).length, 1);
});

test("a viewer cannot report events for a lane they do not own", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(ownerToken);
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  const refused = await post(eventsUrl(api), batch(), viewerToken);

  assert.equal(refused.status, 403);
  assert.equal((await replay(api, ownerToken)).length, 0);
});

test("a lane id from another session is 404, and nothing is echoed", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  const refused = await post(eventsUrl(api, OTHER_SESSION), batch(), token);

  assert.equal(refused.status, 404);
  assert.doesNotMatch(JSON.stringify(refused.body), new RegExp(OTHER_SESSION));
});

test("a free-form event is 400, and the log is unchanged", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  const refused = await post(
    eventsUrl(api),
    {
      events: [
        {
          eventId: "00000000-0000-4000-8000-000000000001",
          event: { type: "agent.transcript", text: "reasoning", agentState: "running" },
        },
      ],
    },
    token,
  );

  assert.equal(refused.status, 400);
  assert.equal((await replay(api, token)).length, 0);
});

test("a body without events is 400", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  assert.equal((await post(eventsUrl(api), { events: [] }, token)).status, 400);
  assert.equal((await post(eventsUrl(api), {}, token)).status, 400);
});

test("a workspace the caller is not a member of is 403, not a hint", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.createSessionAndLane(token);

  const refused = await post(eventsUrl(api, SESSION, LANE, OTHER_WORKSPACE), batch(), token);

  assert.equal(refused.status, 403);
});
