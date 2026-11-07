import assert from "node:assert/strict";

// The fixture-session seam is gated out of production by this variable. These
// suites use it to mint a session without a credential round trip.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import {
  createMemoryAccountPort,
  createMemoryChallengePort,
  createMemoryCredentialPort,
} from "../src/adapters/memory-credentials.ts";
import {
  createMemoryAuditPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryWorkspacePort } from "../src/adapters/memory-workspaces.ts";
import { createRecordingEmailPort } from "../src/credentials/email.ts";
import { createApiServer } from "../src/server.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "99999999-9999-4999-8999-999999999999" as UserId;
const VIEWER = "88888888-8888-4888-8888-888888888888" as UserId;
const STRANGER = "77777777-7777-4778-8777-777777777777" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";
const HMAC_KEY = "test-hmac-key-0123456789abcdefghij";

type JsonResponse = { readonly status: number; readonly body: unknown };

type SessionBody = { readonly accessToken: string };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const getJson = (url: string, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  return fetch(url, { headers }).then(readJson);
};

const sendJson = (
  url: string,
  method: "PATCH" | "POST",
  body: unknown,
  token?: string,
): Promise<JsonResponse> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  return fetch(url, { method, headers, body: JSON.stringify(body) }).then(readJson);
};

const startApi = async (t: TestContext) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const audit = createMemoryAuditPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  const workspaces = createMemoryWorkspacePort({ memberships: memberships.memberships });
  const accounts = createMemoryAccountPort();
  const credentials = createMemoryCredentialPort();
  const challenges = createMemoryChallengePort();
  const email = createRecordingEmailPort();
  const clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    workspacePorts: { workspaces, membershipWrites, audit, repositoryLinks },
    accountPorts: { accounts, credentials, challenges, email, hmacKey: HMAC_KEY },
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

  // The seed: one workspace, three members, and an account behind each id so the
  // roster can name them.
  workspaces.workspaces.set(WORKSPACE, {
    workspaceId: WORKSPACE,
    name: "Acme API",
    ownerUserId: OWNER,
  });
  memberships.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
  });
  memberships.memberships.set(membershipKey(EDITOR, WORKSPACE), {
    userId: EDITOR,
    workspaceId: WORKSPACE,
    role: "editor",
  });
  memberships.memberships.set(membershipKey(VIEWER, WORKSPACE), {
    userId: VIEWER,
    workspaceId: WORKSPACE,
    role: "viewer",
  });
  await accounts.createAccount({
    userId: OWNER,
    normalizedEmail: "owner@acme.dev",
    displayName: "John Doe",
    at: START,
  });
  await accounts.createAccount({
    userId: EDITOR,
    normalizedEmail: "ada@acme.dev",
    displayName: "Ada Lovelace",
    at: START,
  });
  await accounts.createAccount({
    userId: VIEWER,
    normalizedEmail: "grace@acme.dev",
    displayName: "Grace Hopper",
    at: START,
  });

  return {
    store: {
      memberships: memberships.memberships,
      devices: devices.devices,
      audit: audit.events,
      accounts: accounts.accounts,
    },
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

const signIn = async (api: Api, userId: UserId, role: WorkspaceRole): Promise<SessionBody> => {
  const result = await sendJson(`${api.baseUrl}/v1/auth/fixture-session`, "POST", {
    userId,
    workspaceId: WORKSPACE,
    role,
  });
  assert.equal(result.status, 200);
  return result.body as SessionBody;
};

const patchAccount = (api: Api, token: string, body: unknown): Promise<JsonResponse> =>
  sendJson(`${api.baseUrl}/v1/account`, "PATCH", body, token);

const changeRole = (
  api: Api,
  token: string,
  userId: string,
  body: unknown,
): Promise<JsonResponse> =>
  sendJson(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/members/${userId}/role`, "POST", body, token);

const listMembers = (api: Api, token: string): Promise<JsonResponse> =>
  getJson(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/members`, token);

test("PATCH /v1/account trims and stores the one editable field", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");

  const patched = await patchAccount(api, owner.accessToken, { displayName: "  John Q. Doe  " });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.body, { userId: OWNER, displayName: "John Q. Doe" });

  const read = await getJson(`${api.baseUrl}/v1/account`, owner.accessToken);
  assert.equal(read.status, 200);
  const body = read.body as { displayName: string; email: string; emailVerified: boolean };
  assert.equal(body.displayName, "John Q. Doe");
  assert.equal(body.email, "owner@acme.dev");
  // Seeded without a verification timestamp, and the body says so rather than
  // inventing one.
  assert.equal(body.emailVerified, false);
});

test("PATCH /v1/account refuses an empty, oversized or unknown field", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");

  for (const body of [
    { displayName: "   " },
    { displayName: "x".repeat(81) },
    { displayName: "A", avatarUrl: "https://example.test/a.png" },
    { displayName: 7 },
  ]) {
    const result = await patchAccount(api, owner.accessToken, body);
    assert.equal(result.status, 400, JSON.stringify(body));
  }
});

test("the account routes answer 401 without a session", async (t) => {
  const api = await startApi(t);

  assert.equal((await getJson(`${api.baseUrl}/v1/account`)).status, 401);
  assert.equal((await patchAccount(api, "", { displayName: "A" })).status, 401);
});

test("the roster lists live members with the name behind each id", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");

  const result = await listMembers(api, owner.accessToken);
  assert.equal(result.status, 200);
  const body = result.body as {
    workspaceId: string;
    members: ReadonlyArray<{
      userId: string;
      role: string;
      displayName: string | null;
      email: string | null;
    }>;
  };
  assert.equal(body.workspaceId, WORKSPACE);
  assert.equal(body.members.length, 3);
  const byId = new Map(body.members.map((member) => [member.userId, member]));
  assert.equal(byId.get(OWNER)?.displayName, "John Doe");
  assert.equal(byId.get(EDITOR)?.email, "ada@acme.dev");
  assert.equal(byId.get(VIEWER)?.role, "viewer");
});

test("a viewer reading the roster sees ids and names but not member emails", async (t) => {
  // Reading the roster is `workspace.read`, which every role carries — so a
  // `viewer` could otherwise harvest every other member's address. The address is
  // disclosed only to the role that administers the roster (`owner`); the id,
  // role and display name stay visible to all. The owner's read above proves the
  // disclosure still happens for an owner; this proves it does not for a viewer.
  const api = await startApi(t);
  const viewer = await signIn(api, VIEWER, "viewer");

  const result = await listMembers(api, viewer.accessToken);
  assert.equal(result.status, 200);
  const body = result.body as {
    members: ReadonlyArray<{
      userId: string;
      role: string;
      displayName: string | null;
      email: string | null;
    }>;
  };
  assert.equal(body.members.length, 3);
  // The roster itself is still readable by a viewer.
  const ownerEntry = body.members.find((member) => member.userId === OWNER);
  assert.equal(ownerEntry?.role, "owner");
  assert.equal(ownerEntry?.displayName, "John Doe");
  // But no member's address reaches them.
  assert.deepEqual(body.members.map((member) => member.email), [null, null, null]);
});

test("an owner changes a role, and the member's device snapshot moves with it", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");
  // The editor holds a session BEFORE the demotion. That device row is what
  // `authenticate` reads, so it is the row that has to change.
  await signIn(api, EDITOR, "editor");

  const changed = await changeRole(api, owner.accessToken, EDITOR, { role: "viewer" });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body, { workspaceId: WORKSPACE, userId: EDITOR, role: "viewer" });

  assert.equal(api.store.memberships.get(membershipKey(EDITOR, WORKSPACE))?.role, "viewer");
  const editorDevice = [...api.store.devices.values()].find((device) => device.userId === EDITOR);
  assert.equal(editorDevice?.role, "viewer");

  // And the audit trail records both sides of the change.
  const event = api.store.audit.find((entry) => entry.action === "member.role.update");
  assert.ok(event !== undefined);
  assert.deepEqual(event.metadata, { from: "editor", to: "viewer" });

  // The roster reflects it on the next read.
  const roster = (await listMembers(api, owner.accessToken)).body as {
    members: ReadonlyArray<{ userId: string; role: string }>;
  };
  assert.equal(roster.members.find((member) => member.userId === EDITOR)?.role, "viewer");
});

test("a non-owner may read the roster but not change it", async (t) => {
  const api = await startApi(t);
  const editor = await signIn(api, EDITOR, "editor");

  assert.equal((await listMembers(api, editor.accessToken)).status, 200);

  const refused = await changeRole(api, editor.accessToken, VIEWER, { role: "commenter" });
  assert.equal(refused.status, 403);
  assert.equal(api.store.memberships.get(membershipKey(VIEWER, WORKSPACE))?.role, "viewer");
});

test("the owner's own role cannot be changed, and an unknown member is not found", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");

  const ownerChange = await changeRole(api, owner.accessToken, OWNER, { role: "editor" });
  assert.equal(ownerChange.status, 409);
  assert.equal(api.store.memberships.get(membershipKey(OWNER, WORKSPACE))?.role, "owner");

  const unknown = await changeRole(api, owner.accessToken, STRANGER, { role: "viewer" });
  assert.equal(unknown.status, 404);
});

test("a role-change body may not name the owner role", async (t) => {
  const api = await startApi(t);
  const owner = await signIn(api, OWNER, "owner");

  const result = await changeRole(api, owner.accessToken, EDITOR, { role: "owner" });
  assert.equal(result.status, 400);
  assert.equal(api.store.memberships.get(membershipKey(EDITOR, WORKSPACE))?.role, "editor");
});
