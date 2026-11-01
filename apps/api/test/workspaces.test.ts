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
  createMemoryInvitationPort,
  createMemoryMembershipWritePort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryWorkspacePort } from "../src/adapters/memory-workspaces.ts";
import { createApiServer } from "../src/server.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const USER_B = "99999999-9999-4999-8999-999999999999" as UserId;
const USER_C = "88888888-8888-4888-8888-888888888888" as UserId;
const USER_D = "77777777-7777-4778-8777-777777777777" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const OTHER_WORKSPACE = "33333333-3333-4333-8333-333333333333" as WorkspaceId;
const BOOTSTRAP_A = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const BOOTSTRAP_B = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";
const HOUR = 60 * 60 * 1000;

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const NOT_AVAILABLE = { code: "not_found", message: "the requested resource is not available" };
const UNAUTHORIZED = { code: "unauthorized", message: "authentication is required" };

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const iso = (offsetMs: number): string => new Date(Date.parse(START) + offsetMs).toISOString();

type JsonResponse = { readonly status: number; readonly body: unknown };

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

type WorkspaceBody = {
  readonly workspaceId: string;
  readonly name: string;
  readonly role: string;
};

type CreatedBody = {
  readonly invitationId: string;
  readonly token: string;
  readonly role: string;
  readonly expiresAt: string;
  readonly maxUses: number;
};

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

const postJson = (url: string, body: unknown, token?: string): Promise<JsonResponse> =>
  post(url, body, token).then(readJson);

const getJson = (url: string, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { headers }).then(readJson);
};

const asSession = (body: unknown): SessionBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as SessionBody;
};

const asWorkspace = (body: unknown): WorkspaceBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as WorkspaceBody;
};

const asCreated = (body: unknown): CreatedBody => {
  assert.ok(typeof body === "object" && body !== null);
  return body as CreatedBody;
};

const signInAs = async (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): Promise<SessionBody> => {
  const result = await postJson(`${api.baseUrl}/v1/auth/fixture-session`, {
    userId,
    workspaceId,
    role,
  });
  assert.equal(result.status, 200);
  return asSession(result.body);
};

const createWorkspace = (api: Api, token: string, name: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/workspaces`, { name }, token);

const addMember = (
  api: Api,
  token: string,
  workspaceId: string,
  body: unknown,
): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/workspaces/${workspaceId}/members`, body, token);

const createInvite = (api: Api, token: string, body: unknown): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/invitations`, body, token);

const acceptInvite = (api: Api, token: string, inviteToken: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/invitations/accept`, { token: inviteToken }, token);

const startApi = async (t: TestContext) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const invitations = createMemoryInvitationPort();
  // One membership store and one audit trail, shared by the invitation and
  // workspace surfaces exactly as production wiring would share them.
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const audit = createMemoryAuditPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  const workspaces = createMemoryWorkspacePort({ memberships: memberships.memberships });
  const clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    invitationPorts: { invitations, membershipWrites, audit, repositoryLinks },
    workspacePorts: { workspaces, membershipWrites, audit, repositoryLinks },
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
    store: {
      devices: devices.devices,
      memberships: memberships.memberships,
      invitations: invitations.invitations,
      audit: audit.events,
      workspaces: workspaces.workspaces,
    },
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

const addMembership = (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): void => {
  api.store.memberships.set(membershipKey(userId, workspaceId), { userId, workspaceId, role });
};

const seedWorkspace = (api: Api, workspaceId: WorkspaceId, ownerUserId: UserId): void => {
  api.store.workspaces.set(workspaceId, { workspaceId, name: "Seeded workspace", ownerUserId });
};

/** An owner of `WORKSPACE`, whose stored row exists so `findWorkspace` hits. */
const ownerSession = async (api: Api): Promise<SessionBody> => {
  seedWorkspace(api, WORKSPACE, OWNER);
  addMembership(api, OWNER, WORKSPACE, "owner");
  return signInAs(api, OWNER, WORKSPACE, "owner");
};

/**
 * A session for a user who is not yet a member of the workspace they are about
 * to act on. Sign-in requires a live membership, so the caller authenticates
 * through a session in a workspace they already belong to — the only shape an
 * "authenticated but not a member of the target" actor can have, which is why
 * the create route must not consult the action matrix.
 */
const bootstrapSession = async (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
): Promise<SessionBody> => {
  addMembership(api, userId, workspaceId, "owner");
  return signInAs(api, userId, workspaceId, "owner");
};

test("creating a workspace returns 201 with the caller as owner, visible to the read port", async (t) => {
  const api = await startApi(t);
  const user = await bootstrapSession(api, OWNER, BOOTSTRAP_A);

  const created = await createWorkspace(api, user.accessToken, "Harbor");
  assert.equal(created.status, 201);
  const workspace = asWorkspace(created.body);
  assert.equal(workspace.name, "Harbor");
  assert.equal(workspace.role, "owner");
  assert.match(
    workspace.workspaceId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );

  // The owner membership is visible to the read port in the same step.
  const membership = api.store.memberships.get(membershipKey(OWNER, workspace.workspaceId));
  assert.equal(membership?.role, "owner");
  assert.equal(membership?.removedAt, undefined);

  // And the workspace row is stored with the caller as its single owner.
  const stored = api.store.workspaces.get(workspace.workspaceId);
  assert.equal(stored?.name, "Harbor");
  assert.equal(stored?.ownerUserId, OWNER);
});

test("a non-owner cannot add a member, and a removed member is refused", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  addMembership(api, USER_B, WORKSPACE, "editor");
  const editor = await signInAs(api, USER_B, WORKSPACE, "editor");

  const refused = await addMember(api, editor.accessToken, WORKSPACE, {
    userId: USER_C,
    role: "viewer",
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, FORBIDDEN);

  // A removed member: the device session dies with the membership, so
  // authentication refuses first (401); authorize would deny `removed`
  // regardless, exactly as on the invite routes.
  api.store.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
    removedAt: "2026-01-01T00:10:00.000Z",
  });
  const removedOwner = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_C,
    role: "viewer",
  });
  assert.equal(removedOwner.status, 401);
  assert.deepEqual(removedOwner.body, UNAUTHORIZED);
});

test("a demoted owner loses the owner-only route on the next request, not the next sign-in", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  // The owner is demoted while their session is live: the device row still
  // says `owner`, the membership now says `editor`.
  addMembership(api, OWNER, WORKSPACE, "editor");

  const refused = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_C,
    role: "viewer",
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, FORBIDDEN);

  // The demotion, not a removal, is what refused it: the membership is live.
  const membership = api.store.memberships.get(membershipKey(OWNER, WORKSPACE));
  assert.equal(membership?.role, "editor");
  assert.equal(membership?.removedAt, undefined);
});

test("an owner adds an editor, a commenter and a viewer; each appears exactly once", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  const additions: readonly { readonly userId: UserId; readonly role: WorkspaceRole }[] = [
    { userId: USER_B, role: "editor" },
    { userId: USER_C, role: "commenter" },
    { userId: USER_D, role: "viewer" },
  ];

  for (const { userId, role } of additions) {
    const added = await addMember(api, owner.accessToken, WORKSPACE, { userId, role });
    assert.equal(added.status, 201);
    assert.deepEqual(added.body, { workspaceId: WORKSPACE, userId, role });

    const membership = api.store.memberships.get(membershipKey(userId, WORKSPACE));
    assert.equal(membership?.role, role);
    assert.equal(membership?.removedAt, undefined);

    const rows = [...api.store.memberships.values()].filter(
      (m) => m.userId === userId && m.workspaceId === WORKSPACE,
    );
    assert.equal(rows.length, 1);
  }
});

test("re-adding a live member is a conflict; re-adding a removed member reactivates in place", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  // Add, then re-add the same live member: unique (workspace_id, user_id).
  const first = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_B,
    role: "editor",
  });
  assert.equal(first.status, 201);
  const conflict = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_B,
    role: "viewer",
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body, {
    code: "conflict",
    message: "the user is already a member of this workspace",
  });

  // Remove the member, then re-add: a reactivation, not a second row.
  const removed = await postJson(
    `${api.baseUrl}/v1/members/${USER_B}/remove`,
    {},
    owner.accessToken,
  );
  assert.equal(removed.status, 200);
  assert.equal(api.store.memberships.get(membershipKey(USER_B, WORKSPACE))?.removedAt, START);

  const reactivated = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_B,
    role: "commenter",
  });
  assert.equal(reactivated.status, 201);
  assert.deepEqual(reactivated.body, { workspaceId: WORKSPACE, userId: USER_B, role: "commenter" });

  // One row, removed_at cleared, and the requested role applied.
  const rows = [...api.store.memberships.values()].filter(
    (m) => m.userId === USER_B && m.workspaceId === WORKSPACE,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.removedAt, undefined);
  assert.equal(rows[0]?.role, "commenter");
});

test("role owner is refused as invalid_request on schema grounds", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  const refused = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_B,
    role: "owner",
  });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.body, {
    code: "invalid_request",
    message: "the member request is not valid",
  });

  // No membership was written for the refused owner role.
  assert.equal(api.store.memberships.has(membershipKey(USER_B, WORKSPACE)), false);
});

test("an unknown workspace and one the caller does not belong to are indistinguishable", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  // A workspace that exists, owned by someone else.
  seedWorkspace(api, OTHER_WORKSPACE, USER_C);
  const unknown = "66666666-6666-4666-8666-666666666666" as WorkspaceId;

  const notMember = await addMember(api, owner.accessToken, OTHER_WORKSPACE, {
    userId: USER_B,
    role: "viewer",
  });
  const notExist = await addMember(api, owner.accessToken, unknown, {
    userId: USER_B,
    role: "viewer",
  });

  // authorize denies a non-member before existence is consulted, so a
  // workspace the caller is not in and one that does not exist at all leave
  // through the identical forbidden door and neither reveals existence.
  assert.equal(notMember.status, 403);
  assert.deepEqual(notMember.body, FORBIDDEN);
  assert.equal(notExist.status, 403);
  assert.deepEqual(notExist.body, notMember.body);
});

test("an owner targeting a workspace with no stored row gets not_found", async (t) => {
  const api = await startApi(t);
  // A membership with no workspace row: the only state in which authorize
  // passes yet findWorkspace misses. (Sign-in reads the membership, not the
  // workspace, so the owner still authenticates.)
  addMembership(api, OWNER, WORKSPACE, "owner");
  const owner = await signInAs(api, OWNER, WORKSPACE, "owner");

  const missing = await addMember(api, owner.accessToken, WORKSPACE, {
    userId: USER_B,
    role: "viewer",
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, NOT_AVAILABLE);
});

test("a malformed JSON body returns invalid_request on both routes", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  const brokenCreate = await fetch(`${api.baseUrl}/v1/workspaces`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${owner.accessToken}` },
    body: "{",
  });
  assert.equal(brokenCreate.status, 400);
  assert.deepEqual(await brokenCreate.json(), {
    code: "invalid_request",
    message: "the body is not valid JSON",
  });

  const emptyName = await createWorkspace(api, owner.accessToken, "");
  assert.equal(emptyName.status, 400);
  assert.deepEqual(emptyName.body, {
    code: "invalid_request",
    message: "the workspace name is not valid",
  });

  const longName = await createWorkspace(api, owner.accessToken, "x".repeat(121));
  assert.equal(longName.status, 400);
  assert.deepEqual(longName.body, {
    code: "invalid_request",
    message: "the workspace name is not valid",
  });

  const wrongShape = await addMember(api, owner.accessToken, WORKSPACE, { userId: USER_B });
  assert.equal(wrongShape.status, 400);
  assert.deepEqual(wrongShape.body, {
    code: "invalid_request",
    message: "the member request is not valid",
  });

  const brokenMembers = await fetch(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/members`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${owner.accessToken}` },
    body: "{",
  });
  assert.equal(brokenMembers.status, 400);
  assert.deepEqual(await brokenMembers.json(), {
    code: "invalid_request",
    message: "the body is not valid JSON",
  });
});

test("audit events cover workspace.create and member.add, and carry no token material", async (t) => {
  const api = await startApi(t);
  const user = await bootstrapSession(api, OWNER, BOOTSTRAP_A);
  const created = asWorkspace((await createWorkspace(api, user.accessToken, "Harbor")).body);
  const workspaceId = created.workspaceId as WorkspaceId;
  const owner = await signInAs(api, OWNER, workspaceId, "owner");
  await addMember(api, owner.accessToken, workspaceId, { userId: USER_B, role: "editor" });

  const createEvent = api.store.audit.find((event) => event.action === "workspace.create");
  assert.ok(createEvent);
  assert.equal(createEvent.workspaceId, workspaceId);
  assert.equal(createEvent.actorUserId, OWNER);
  assert.equal(createEvent.targetType, "workspace");
  assert.equal(createEvent.targetId, workspaceId);
  assert.deepEqual(createEvent.metadata, { name: "Harbor" });

  const addEvent = api.store.audit.find((event) => event.action === "member.add");
  assert.ok(addEvent);
  assert.equal(addEvent.targetType, "member");
  assert.equal(addEvent.targetId, USER_B);
  assert.equal(addEvent.actorUserId, OWNER);
  assert.deepEqual(addEvent.metadata, { role: "editor" });

  // No session token, and no token hash, reaches the audit trail.
  const serialized = JSON.stringify(api.store.audit);
  for (const token of [
    user.accessToken,
    user.refreshToken,
    owner.accessToken,
    owner.refreshToken,
  ]) {
    assert.equal(serialized.includes(token), false);
    assert.equal(serialized.includes(sha256(token)), false);
  }
});

test("the bootstrap loop end to end: session to a workspace, an invite, and a second member", async (t) => {
  const api = await startApi(t);

  // A user with a session but no workspace of their own creates one. The
  // create route establishes the owner membership in the same step.
  const user = await bootstrapSession(api, OWNER, BOOTSTRAP_A);
  const created = asWorkspace((await createWorkspace(api, user.accessToken, "Harbor")).body);
  const workspaceId = created.workspaceId as WorkspaceId;
  assert.equal(created.role, "owner");

  // The device is still scoped to the bootstrap workspace, so the owner signs
  // in to the new one to act as its owner — create re-issues no token.
  const owner = await signInAs(api, OWNER, workspaceId, "owner");
  const me = await getJson(`${api.baseUrl}/v1/me`, owner.accessToken);
  assert.equal(me.status, 200);
  // The list is the caller's live memberships with their stored roles; it is
  // discovery data, and the role it shows is read from storage, not claimed.
  assert.deepEqual(me.body, {
    userId: OWNER,
    workspaceId,
    workspaces: [{ workspaceId, name: "Harbor", role: "owner" }],
  });

  // A constrained, expiring, single-use invite.
  const invite = asCreated(
    (
      await createInvite(api, owner.accessToken, {
        role: "editor",
        expiresAt: iso(HOUR),
        maxUses: 1,
      })
    ).body,
  );

  // A second user, authenticated in their own workspace, accepts it.
  const second = await bootstrapSession(api, USER_B, BOOTSTRAP_B);
  const accepted = await acceptInvite(api, second.accessToken, invite.token);
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body, { workspaceId, role: "editor" });

  // The second user is now a member with the invited role.
  const membership = api.store.memberships.get(membershipKey(USER_B, workspaceId));
  assert.equal(membership?.role, "editor");
  assert.equal(membership?.removedAt, undefined);

  // And the single-use invite cannot be spent again.
  const reuse = await acceptInvite(api, second.accessToken, invite.token);
  assert.equal(reuse.status, 403);
});
