import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// The identity-header sign-in seam is a fixture path, gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS. These suites use it to mint a session
// without a credential round-trip, so they opt in explicitly — which is also
// what proves the gate exists: nothing else in the repo sets it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import {
  createMemoryAuditPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryWorkspacePort } from "../src/adapters/memory-workspaces.ts";
import { UNAUTHORIZED_MESSAGE } from "../src/errors.ts";
import { createApiServer } from "../src/server.ts";

const USER_A = "11111111-1111-4111-8111-111111111111" as UserId;
const USER_B = "99999999-9999-4999-8999-999999999999" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const UNKNOWN_WORKSPACE = "77777777-7777-4777-8777-777777777777" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";

const EXPECTED = { code: "unauthorized", message: UNAUTHORIZED_MESSAGE };
const NOT_FOUND = { code: "not_found", message: "the workspace is not available" };

type SessionBody = {
  readonly deviceId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
};

type JsonResponse = { readonly status: number; readonly body: unknown };

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

/** One map-backed store standing in for both persistence ports. */
const createStore = () => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  // The workspace list `GET /v1/me` reports is the membership join, so the
  // workspace port reads the same membership map the token port refuses on.
  const workspaces = createMemoryWorkspacePort({ memberships: memberships.memberships });
  return {
    devices: devices.devices,
    memberships: memberships.memberships,
    workspaces: workspaces.workspaces,
    ports: { devices, memberships },
    workspacePorts: {
      workspaces,
      membershipWrites: createMemoryMembershipWritePort(memberships.memberships),
      audit: createMemoryAuditPort(),
      repositoryLinks: createMemoryRepositoryLinkPort(),
    },
  };
};

type Store = ReturnType<typeof createStore>;

const addMembership = (
  store: Store,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): void => {
  store.memberships.set(membershipKey(userId, workspaceId), { userId, workspaceId, role });
};

/** The workspace row the list join needs: a membership alone lists nothing. */
const addWorkspace = (store: Store, workspaceId: WorkspaceId, name: string): void => {
  store.workspaces.set(workspaceId, { workspaceId, name, ownerUserId: USER_A });
};

const startApi = async (t: TestContext) => {
  const store = createStore();
  let clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: store.ports,
    workspacePorts: store.workspacePorts,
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

  return {
    store,
    baseUrl: `http://127.0.0.1:${address.port}`,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const post = (url: string, body: unknown, token?: string): Promise<Response> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
};

const signIn = (api: Api, body: unknown): Promise<JsonResponse> =>
  post(`${api.baseUrl}/v1/auth/fixture-session`, body).then(readJson);

const refresh = (api: Api, refreshToken: string): Promise<JsonResponse> =>
  post(`${api.baseUrl}/v1/auth/refresh`, { refreshToken }).then(readJson);

const me = (api: Api, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(`${api.baseUrl}/v1/me`, { headers }).then(readJson);
};

const asSession = (body: unknown): SessionBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as SessionBody;
};

const signInAs = async (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): Promise<SessionBody> => {
  const result = await signIn(api, { userId, workspaceId, role });
  assert.equal(result.status, 200);
  return asSession(result.body);
};

test("sign-in returns a token pair and stores only hashes", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");

  const result = await signIn(api, { userId: USER_A, workspaceId: WORKSPACE, role: "editor" });

  assert.equal(result.status, 200);
  const session = asSession(result.body);
  assert.match(session.accessToken, /^[A-Za-z0-9_-]{43}$/);
  assert.match(session.refreshToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(session.userId, USER_A);
  assert.equal(session.workspaceId, WORKSPACE);
  assert.equal(session.role, "editor");

  const stored = api.store.devices.get(session.deviceId);
  assert.ok(stored);
  assert.equal(stored.tokenHash, sha256(session.accessToken));
  assert.equal(stored.refreshHash, sha256(session.refreshToken));
  assert.equal(JSON.stringify(stored).includes(session.accessToken), false);
  assert.equal(JSON.stringify(stored).includes(session.refreshToken), false);
});

test("GET /v1/me returns the actor behind a valid access token", async (t) => {
  const api = await startApi(t);
  addWorkspace(api.store, WORKSPACE, "The workspace");
  addMembership(api.store, USER_A, WORKSPACE, "viewer");
  const session = await signInAs(api, USER_A, WORKSPACE, "viewer");

  const result = await me(api, session.accessToken);

  assert.equal(result.status, 200);
  // The workspace list is discovery data: it names the workspaces the caller
  // holds a live membership in, with the stored role, and it is not itself
  // proof of anything — the role is read from storage on every action.
  assert.deepEqual(result.body, {
    userId: USER_A,
    workspaceId: WORKSPACE,
    workspaces: [{ workspaceId: WORKSPACE, name: "The workspace", role: "viewer" }],
  });
});

test("missing, malformed, unknown, revoked and expired tokens share one envelope", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");

  const assertUnauthorized = (result: JsonResponse): void => {
    assert.equal(result.status, 401);
    assert.deepEqual(result.body, EXPECTED);
  };

  // Missing.
  assertUnauthorized(await me(api));

  // Malformed: no scheme, empty credential, wrong scheme, trailing junk.
  for (const authorization of ["Bearer", "Bearer ", "Token abc", "Bearer one two"]) {
    const response = await fetch(`${api.baseUrl}/v1/me`, { headers: { authorization } });
    assertUnauthorized(await readJson(response));
  }

  // Unknown.
  assertUnauthorized(await me(api, "not-a-real-token"));

  // Revoked: sign out, then present the access token that device had.
  const revoked = await signInAs(api, USER_A, WORKSPACE, "editor");
  const signedOut = await post(`${api.baseUrl}/v1/auth/sign-out`, {}, revoked.accessToken);
  assert.equal(signedOut.status, 200);
  assertUnauthorized(await me(api, revoked.accessToken));

  // Expired: the access lifetime elapses with no other change.
  const expired = await signInAs(api, USER_A, WORKSPACE, "editor");
  api.advance(15 * 60 * 1000);
  assertUnauthorized(await me(api, expired.accessToken));
});

test("refresh rotates the pair and the old refresh token stops working", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");
  const first = await signInAs(api, USER_A, WORKSPACE, "editor");

  const rotated = await refresh(api, first.refreshToken);

  assert.equal(rotated.status, 200);
  const second = asSession(rotated.body);
  assert.notEqual(second.accessToken, first.accessToken);
  assert.notEqual(second.refreshToken, first.refreshToken);
  assert.equal(second.deviceId, first.deviceId);

  const replay = await refresh(api, first.refreshToken);
  assert.equal(replay.status, 401);
  assert.deepEqual(replay.body, EXPECTED);

  assert.equal((await me(api, first.accessToken)).status, 401);
  assert.equal((await me(api, second.accessToken)).status, 200);
});

test("sign-out from one device leaves another device of the same user working", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");
  const first = await signInAs(api, USER_A, WORKSPACE, "editor");
  const second = await signInAs(api, USER_A, WORKSPACE, "editor");
  assert.notEqual(first.deviceId, second.deviceId);

  const response = await post(`${api.baseUrl}/v1/auth/sign-out`, {}, first.accessToken);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { signedOut: true });

  assert.equal((await me(api, first.accessToken)).status, 401);
  assert.equal((await me(api, second.accessToken)).status, 200);
});

test("a removed membership is rejected on the next request", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");
  const session = await signInAs(api, USER_A, WORKSPACE, "editor");
  assert.equal((await me(api, session.accessToken)).status, 200);

  api.store.memberships.set(membershipKey(USER_A, WORKSPACE), {
    userId: USER_A,
    workspaceId: WORKSPACE,
    role: "editor",
    removedAt: "2026-01-01T00:10:00.000Z",
  });

  const result = await me(api, session.accessToken);
  assert.equal(result.status, 401);
  assert.deepEqual(result.body, EXPECTED);
});

test("an unknown workspace and a non-member workspace are indistinguishable", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");

  const unknown = await signIn(api, {
    userId: USER_A,
    workspaceId: UNKNOWN_WORKSPACE,
    role: "editor",
  });
  const nonMember = await signIn(api, { userId: USER_B, workspaceId: WORKSPACE, role: "editor" });

  assert.equal(unknown.status, 404);
  assert.equal(nonMember.status, 404);
  assert.deepEqual(unknown.body, NOT_FOUND);
  assert.deepEqual(nonMember.body, NOT_FOUND);
  assert.deepEqual(unknown.body, nonMember.body);
});

test("a malformed body returns invalid_request", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");

  const brokenJson = await fetch(`${api.baseUrl}/v1/auth/fixture-session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(brokenJson.status, 400);
  assert.deepEqual(await brokenJson.json(), {
    code: "invalid_request",
    message: "the body is not valid JSON",
  });

  const wrongShape = await signIn(api, { userId: USER_A, workspaceId: WORKSPACE });
  assert.equal(wrongShape.status, 400);
  assert.deepEqual(wrongShape.body, {
    code: "invalid_request",
    message: "the sign-in body is not valid",
  });

  const badId = await signIn(api, {
    userId: "not-a-uuid",
    workspaceId: WORKSPACE,
    role: "editor",
  });
  assert.equal(badId.status, 400);
  assert.equal((badId.body as { code: string }).code, "invalid_request");
});

test("sign-in refuses a role the membership does not hold", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "viewer");

  const result = await signIn(api, { userId: USER_A, workspaceId: WORKSPACE, role: "owner" });

  assert.equal(result.status, 403);
  assert.deepEqual(result.body, {
    code: "forbidden",
    message: "the claimed role does not match the membership",
  });
});

test("the API issues device ids from the injected factory", async (t) => {
  const api = await startApi(t);
  addMembership(api.store, USER_A, WORKSPACE, "editor");

  const session = await signInAs(api, USER_A, WORKSPACE, "editor");

  assert.equal(session.deviceId, "00000000-0000-4000-8000-000000000001");
});
