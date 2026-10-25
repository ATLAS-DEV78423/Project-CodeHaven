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
const SESSION = "66666666-6666-4666-8666-666666666666";
const STEP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STEP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BASE_COMMIT = "a".repeat(40);
const START = "2026-01-01T00:00:00.000Z";

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = (response: Response): Promise<JsonResponse> =>
  response.json().then((body: unknown) => ({ status: response.status, body }));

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

type StepBody = {
  readonly stepId: string;
  readonly ordinal: number;
  readonly title: string;
  readonly state: string;
  readonly version: number;
};

const asStep = (body: unknown): StepBody => asObject(body) as StepBody;

type Api = {
  readonly baseUrl: string;
  readonly plan: ReturnType<typeof createMemoryPlanPort>;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  readonly openSession: (token: string) => Promise<void>;
};

const startApi = async (t: TestContext): Promise<Api> => {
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
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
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

  const openSession = async (token: string): Promise<void> => {
    const result = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions`,
      { sessionId: SESSION, goal: "ship CP3", baseCommit: BASE_COMMIT },
      token,
    );
    assert.equal(result.status, 201, "the fixture session must be created");
  };

  return { baseUrl, plan, signInAs, openSession };
};

const planUrl = (api: Api): string =>
  `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/plan`;

const stepsUrl = (api: Api): string => `${planUrl(api)}/steps`;

const updateUrl = (api: Api, stepId: string): string => `${stepsUrl(api)}/${stepId}/update`;

const addStep = (api: Api, token: string, stepId: string, title: string): Promise<JsonResponse> =>
  post(stepsUrl(api), { stepId, title }, token);

test("a plan is created, appended to and read over HTTP", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);

  const empty = await get(planUrl(api), token);
  assert.equal(empty.status, 200);
  assert.deepEqual(asObject(empty.body), { steps: [], dependencies: [] });

  const first = await addStep(api, token, STEP_A, "first");
  assert.equal(first.status, 201);
  assert.equal(asStep(first.body).ordinal, 0);
  assert.equal(asStep(first.body).version, 1);
  assert.equal(asStep(first.body).state, "pending");

  const second = await addStep(api, token, STEP_B, "second");
  assert.equal(second.status, 201);
  assert.equal(asStep(second.body).ordinal, 1);

  const read = await get(planUrl(api), token);
  assert.equal(read.status, 200);
  const body = asObject(read.body);
  const steps = body.steps;
  assert.ok(Array.isArray(steps) && steps.length === 2);
  assert.equal(asStep(steps[0]).title, "first");
});

test("a duplicate step id is a conflict with its own message", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);
  await addStep(api, token, STEP_A, "first");

  const again = await addStep(api, token, STEP_A, "first again");

  assert.equal(again.status, 409);
  assert.deepEqual(again.body, {
    code: "conflict",
    message: "the plan step or dependency already exists",
  });
});

test("a stale update answers 409 with the row that won in details", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);
  await addStep(api, token, STEP_A, "first");

  const winner = await post(
    updateUrl(api, STEP_A),
    { expectedVersion: 1, title: "first, as the owner wrote it" },
    token,
  );
  assert.equal(winner.status, 200);
  assert.equal(asStep(winner.body).version, 2);

  const loser = await post(
    updateUrl(api, STEP_A),
    { expectedVersion: 1, title: "first, as someone else wrote it" },
    token,
  );

  assert.equal(loser.status, 409);
  const body = asObject(loser.body);
  assert.equal(body.code, "conflict");
  assert.equal(body.message, "the plan step was changed by someone else");

  // The whole point: the losing client is told what is actually stored, so it can
  // merge. A bare 409 would leave it re-reading and guessing.
  const details = asObject(body.details);
  assert.equal(details.currentVersion, 2);
  assert.equal(asStep(details.step).title, "first, as the owner wrote it");
  assert.equal(asStep(details.step).version, 2);
});

test("an update that changes nothing and an unknown state are invalid requests", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);
  await addStep(api, token, STEP_A, "first");

  const empty = await post(updateUrl(api, STEP_A), { expectedVersion: 1 }, token);
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body, {
    code: "invalid_request",
    message: "the plan request is not valid",
  });

  const badState = await post(
    updateUrl(api, STEP_A),
    { expectedVersion: 1, state: "nearly-done" },
    token,
  );
  assert.equal(badState.status, 400);
});

test("a step body carrying an unknown field is rejected outright", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);

  const result = await post(
    stepsUrl(api),
    { stepId: STEP_A, title: "first", version: 99 },
    token,
  );

  // `version` is not the caller's to set on create: it starts at 1 and moves only
  // through a compare-and-set.
  assert.equal(result.status, 400);
  assert.equal(api.plan.steps.size, 0);
});

test("dependencies are added and removed over HTTP", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);
  await addStep(api, token, STEP_A, "first");
  await addStep(api, token, STEP_B, "second");

  const added = await post(
    `${planUrl(api)}/dependencies`,
    { stepId: STEP_B, dependsOnStepId: STEP_A },
    token,
  );
  assert.equal(added.status, 201);
  assert.equal(asObject(added.body).stepId, STEP_B);

  const removed = await post(
    `${planUrl(api)}/dependencies/remove`,
    { stepId: STEP_B, dependsOnStepId: STEP_A },
    token,
  );
  assert.equal(removed.status, 200);
  assert.deepEqual(asObject(removed.body).dependencies, []);
});

test("a cycle is refused with its own message", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);
  await addStep(api, token, STEP_A, "first");
  await addStep(api, token, STEP_B, "second");
  await post(`${planUrl(api)}/dependencies`, { stepId: STEP_B, dependsOnStepId: STEP_A }, token);

  const cycle = await post(
    `${planUrl(api)}/dependencies`,
    { stepId: STEP_A, dependsOnStepId: STEP_B },
    token,
  );

  assert.equal(cycle.status, 409);
  assert.deepEqual(cycle.body, {
    code: "conflict",
    message: "the dependency would create a cycle",
  });
  assert.equal(api.plan.dependencies.size, 1);
});

test("a viewer reads the plan and is refused every write", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");
  await api.openSession(ownerToken);
  await addStep(api, ownerToken, STEP_A, "first");

  assert.equal((await get(planUrl(api), viewerToken)).status, 200);

  const create = await addStep(api, viewerToken, STEP_B, "second");
  assert.equal(create.status, 403);

  const update = await post(
    updateUrl(api, STEP_A),
    { expectedVersion: 1, state: "done" },
    viewerToken,
  );
  assert.equal(update.status, 403);

  const dependency = await post(
    `${planUrl(api)}/dependencies`,
    { stepId: STEP_A, dependsOnStepId: STEP_A },
    viewerToken,
  );
  assert.equal(dependency.status, 403);
});

test("a malformed path id and an unknown session are refused", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  await api.openSession(token);

  const badPath = await post(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/plan/steps/not-a-uuid/update`,
    { expectedVersion: 1, state: "done" },
    token,
  );
  // The router only matches a uuid-shaped segment, so this falls through to
  // not_found rather than reaching the handler with an unparseable id.
  assert.equal(badPath.status, 404);

  const unknownSession = await get(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/99999999-9999-4999-8999-999999999999/plan`,
    token,
  );
  assert.equal(unknownSession.status, 404);
  assert.deepEqual(unknownSession.body, {
    code: "not_found",
    message: "the requested resource is not available",
  });
});

test("the plan routes are unsupported on a server without the session surface", async (t) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  let counter = 0;
  const server = createApiServer({
    ports: { devices, memberships },
    now: () => new Date(START),
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  memberships.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
  });
  const signedIn = await post(`${baseUrl}/v1/auth/fixture-session`, {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
  });
  const token = asObject(signedIn.body).accessToken;
  assert.ok(typeof token === "string");

  const result = await get(
    `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/plan`,
    token,
  );

  assert.equal(result.status, 501);
  assert.deepEqual(result.body, {
    code: "unsupported",
    message: "sessions are not available on this server",
  });
});
