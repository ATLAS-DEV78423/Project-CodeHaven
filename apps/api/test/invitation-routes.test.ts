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
import { createApiServer } from "../src/server.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const USER_B = "99999999-9999-4999-8999-999999999999" as UserId;
const USER_C = "88888888-8888-4888-8888-888888888888" as UserId;
const USER_D = "77777777-7777-4778-8777-777777777777" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const OTHER_WORKSPACE = "33333333-3333-4333-8333-333333333333" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";
const HOUR = 60 * 60 * 1000;

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const INVITATION_UNUSABLE = { code: "forbidden", message: "the invitation is not usable" };
const NOT_AVAILABLE = { code: "not_found", message: "the requested resource is not available" };
const UNAUTHORIZED = { code: "unauthorized", message: "authentication is required" };
const UNSUPPORTED = {
  code: "unsupported",
  message: "invitations are not available on this server",
};
const CREATE_RATE_LIMITED = {
  code: "rate_limited",
  message: "too many invitations; try again later",
};
const ACCEPT_RATE_LIMITED = { code: "rate_limited", message: "too many attempts; try again later" };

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

const createInvite = (api: Api, token: string, body: unknown): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/invitations`, body, token);

const acceptInvite = (api: Api, token: string, inviteToken: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/invitations/accept`, { token: inviteToken }, token);

const previewInvite = (api: Api, token: string, inviteToken: string): Promise<JsonResponse> =>
  postJson(`${api.baseUrl}/v1/invitations/preview`, { token: inviteToken }, token);

/** Runs `work` with every console method captured, so a leak cannot hide. */
const captureConsole = async <T>(
  work: () => Promise<T>,
): Promise<{ readonly result: T; readonly lines: readonly string[] }> => {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(args.map((arg) => String(arg)).join(" "));
  };
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
    debug: console.debug,
  };
  console.log = sink;
  console.info = sink;
  console.warn = sink;
  console.error = sink;
  console.debug = sink;
  try {
    const result = await work();
    return { result, lines };
  } finally {
    Object.assign(console, original);
  }
};

type RateLimits = {
  readonly create?: { readonly windowMs: number; readonly limit: number };
  readonly accept?: { readonly windowMs: number; readonly limit: number };
};

const startApi = async (t: TestContext, rateLimits?: RateLimits) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const invitations = createMemoryInvitationPort();
  const membershipWrites = createMemoryMembershipWritePort(memberships.memberships);
  const audit = createMemoryAuditPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  let clock = new Date(START);
  let counter = 0;

  const server = createApiServer({
    ports: { devices, memberships },
    invitationPorts: { invitations, membershipWrites, audit, repositoryLinks },
    now: () => clock,
    nextId: () => {
      counter += 1;
      return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, "0")}`;
    },
    ...(rateLimits === undefined ? {} : { rateLimits }),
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
      links: repositoryLinks.links,
    },
    baseUrl: `http://127.0.0.1:${address.port}`,
    advance: (ms: number): void => {
      clock = new Date(clock.getTime() + ms);
    },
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

/** The inviter: an owner of the workspace the invite belongs to. */
const ownerSession = async (api: Api): Promise<SessionBody> => {
  addMembership(api, OWNER, WORKSPACE, "owner");
  return signInAs(api, OWNER, WORKSPACE, "owner");
};

/**
 * The acceptor: an authenticated user who is NOT a member of the invited
 * workspace (they belong to another one), which is exactly the case the
 * accept and preview routes exist for.
 */
const outsiderSession = async (api: Api, userId: UserId): Promise<SessionBody> => {
  addMembership(api, userId, OTHER_WORKSPACE, "viewer");
  return signInAs(api, userId, OTHER_WORKSPACE, "viewer");
};

test("creating an invite returns the raw token once and stores only its hash", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  const { result, lines } = await captureConsole(() =>
    createInvite(api, owner.accessToken, { role: "editor", expiresAt: iso(HOUR), maxUses: 1 }),
  );

  assert.equal(result.status, 201);
  const created = asCreated(result.body);
  assert.match(created.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(created.role, "editor");
  assert.equal(created.expiresAt, iso(HOUR));
  assert.equal(created.maxUses, 1);

  const stored = api.store.invitations.get(created.invitationId);
  assert.ok(stored);
  assert.equal(stored.tokenHash, sha256(created.token));
  assert.equal(JSON.stringify(stored).includes(created.token), false);

  // The raw token reaches neither an audit event nor a log line, and neither
  // does the hash — a hash replays the invite just as well as the token.
  const auditText = JSON.stringify(api.store.audit);
  assert.equal(auditText.includes(created.token), false);
  assert.equal(auditText.includes(stored.tokenHash), false);
  for (const line of lines) {
    assert.equal(line.includes(created.token), false);
    assert.equal(line.includes(stored.tokenHash), false);
  }
});

test("a non-owner cannot create or revoke an invite, but any member can list", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const editor = await (async () => {
    addMembership(api, USER_B, WORKSPACE, "editor");
    return signInAs(api, USER_B, WORKSPACE, "editor");
  })();

  const created = await createInvite(api, owner.accessToken, {
    role: "viewer",
    expiresAt: iso(HOUR),
  });
  assert.equal(created.status, 201);
  const invitationId = asCreated(created.body).invitationId;

  const refusedCreate = await createInvite(api, editor.accessToken, {
    role: "viewer",
    expiresAt: iso(HOUR),
  });
  assert.equal(refusedCreate.status, 403);
  assert.deepEqual(refusedCreate.body, FORBIDDEN);

  const refusedRevoke = await postJson(
    `${api.baseUrl}/v1/invitations/${invitationId}/revoke`,
    {},
    editor.accessToken,
  );
  assert.equal(refusedRevoke.status, 403);
  assert.deepEqual(refusedRevoke.body, FORBIDDEN);

  // `member.read` is every role's, so the editor may still look.
  const listed = await getJson(`${api.baseUrl}/v1/invitations`, editor.accessToken);
  assert.equal(listed.status, 200);
  assert.equal((listed.body as { invitations: unknown[] }).invitations.length, 1);
});

test("a removed member is refused on the invite routes", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  api.store.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
    removedAt: "2026-01-01T00:10:00.000Z",
  });

  // The device session dies with the membership, so authentication refuses
  // first; `authorize` would deny with `removed` regardless (see the domain
  // test that calls it directly).
  const result = await createInvite(api, owner.accessToken, {
    role: "viewer",
    expiresAt: iso(HOUR),
  });
  assert.equal(result.status, 401);
  assert.deepEqual(result.body, UNAUTHORIZED);
});

test("accepting an invite grants the invited role and consumes one use", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);

  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "editor", expiresAt: iso(HOUR) })).body,
  );

  const { result, lines } = await captureConsole(() =>
    acceptInvite(api, outsider.accessToken, created.token),
  );

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { workspaceId: WORKSPACE, role: "editor" });

  const stored = api.store.invitations.get(created.invitationId);
  assert.ok(stored);
  assert.equal(stored.useCount, 1);
  assert.equal(stored.acceptedAt, START);

  // The invited role, not the outsider's old one, is what they now hold. The
  // membership is the authority, so it is what is asserted: `/v1/me` reports a
  // workspace list as discovery data and reads the role from storage anyway.
  const joined = await signInAs(api, USER_B, WORKSPACE, "editor");
  const me = await getJson(`${api.baseUrl}/v1/me`, joined.accessToken);
  assert.equal(me.status, 200);
  const reported = me.body as { userId: string; workspaceId: string };
  assert.equal(reported.userId, USER_B);
  assert.equal(reported.workspaceId, WORKSPACE);
  const held = api.store.memberships.get(membershipKey(USER_B, WORKSPACE));
  assert.equal(held?.role, "editor");

  // And the new member holds only the permitted actions: an editor may not
  // mint invites.
  const refused = await createInvite(api, joined.accessToken, {
    role: "viewer",
    expiresAt: iso(HOUR),
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, FORBIDDEN);

  for (const line of lines) {
    assert.equal(line.includes(created.token), false);
    assert.equal(line.includes(stored.tokenHash), false);
  }
});

test("a second accept of a single-use token fails and use_count stays at 1", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );

  assert.equal((await acceptInvite(api, outsider.accessToken, created.token)).status, 200);

  const reuse = await acceptInvite(api, outsider.accessToken, created.token);
  assert.equal(reuse.status, 403);
  assert.deepEqual(reuse.body, INVITATION_UNUSABLE);

  const stored = api.store.invitations.get(created.invitationId);
  assert.ok(stored);
  assert.equal(stored.useCount, 1);
});

test("maxUses 3 allows three accepts and refuses the fourth", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const created = asCreated(
    (
      await createInvite(api, owner.accessToken, {
        role: "commenter",
        expiresAt: iso(HOUR),
        maxUses: 3,
      })
    ).body,
  );

  for (const user of [USER_B, USER_C, USER_D]) {
    const outsider = await outsiderSession(api, user);
    const accepted = await acceptInvite(api, outsider.accessToken, created.token);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.body, { workspaceId: WORKSPACE, role: "commenter" });
  }

  const fourth = await outsiderSession(api, USER_B);
  const exhausted = await acceptInvite(api, fourth.accessToken, created.token);
  assert.equal(exhausted.status, 403);
  assert.deepEqual(exhausted.body, INVITATION_UNUSABLE);

  const stored = api.store.invitations.get(created.invitationId);
  assert.ok(stored);
  assert.equal(stored.useCount, 3);
});

test("an expired invite is refused, and an expired and an exhausted invite are indistinguishable", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);

  const spent = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  assert.equal((await acceptInvite(api, outsider.accessToken, spent.token)).status, 200);
  const exhausted = await acceptInvite(api, outsider.accessToken, spent.token);

  const expiring = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  api.advance(2 * HOUR);
  // The outsider's own session aged out with the clock; a fresh sign-in is
  // what a real acceptor would do.
  const refreshed = await signInAs(api, USER_B, OTHER_WORKSPACE, "viewer");
  const expired = await acceptInvite(api, refreshed.accessToken, expiring.token);

  assert.equal(expired.status, 403);
  assert.deepEqual(expired.body, INVITATION_UNUSABLE);
  assert.deepEqual(expired.body, exhausted.body);
});

test("a revoked invite is refused", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );

  const revoked = await postJson(
    `${api.baseUrl}/v1/invitations/${created.invitationId}/revoke`,
    {},
    owner.accessToken,
  );
  assert.equal(revoked.status, 200);
  assert.deepEqual(revoked.body, { revoked: true });

  const accepted = await acceptInvite(api, outsider.accessToken, created.token);
  assert.equal(accepted.status, 403);
  assert.deepEqual(accepted.body, INVITATION_UNUSABLE);
});

test("unknown, expired, revoked and exhausted accepts return the identical response body", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);

  const unknown = await acceptInvite(api, outsider.accessToken, "not-a-real-token");

  const spent = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  assert.equal((await acceptInvite(api, outsider.accessToken, spent.token)).status, 200);
  const exhausted = await acceptInvite(api, outsider.accessToken, spent.token);

  const revokedInvite = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  await postJson(
    `${api.baseUrl}/v1/invitations/${revokedInvite.invitationId}/revoke`,
    {},
    owner.accessToken,
  );
  const revoked = await acceptInvite(api, outsider.accessToken, revokedInvite.token);

  const expiring = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  api.advance(2 * HOUR);
  // The outsider's own session aged out with the clock; a fresh sign-in is
  // what a real acceptor would do.
  const refreshed = await signInAs(api, USER_B, OTHER_WORKSPACE, "viewer");
  const expired = await acceptInvite(api, refreshed.accessToken, expiring.token);

  for (const result of [unknown, exhausted, revoked, expired]) {
    assert.equal(result.status, 403);
  }
  assert.deepEqual(unknown.body, exhausted.body);
  assert.deepEqual(unknown.body, revoked.body);
  assert.deepEqual(unknown.body, expired.body);
  assert.deepEqual(unknown.body, INVITATION_UNUSABLE);
});

test("preview shows workspace, inviter, role, expiry and repository identity", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  api.store.links.set(WORKSPACE, {
    workspaceId: WORKSPACE,
    remoteUrl: "https://example.invalid/team/repo.git",
    defaultBranch: "main",
  });
  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "commenter", expiresAt: iso(HOUR) })).body,
  );

  const preview = await previewInvite(api, outsider.accessToken, created.token);

  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body, {
    workspaceId: WORKSPACE,
    createdBy: OWNER,
    role: "commenter",
    expiresAt: iso(HOUR),
    repository: { remoteUrl: "https://example.invalid/team/repo.git", defaultBranch: "main" },
  });
});

test("an invalid token previews exactly like a revoked one", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "viewer", expiresAt: iso(HOUR) })).body,
  );
  await postJson(
    `${api.baseUrl}/v1/invitations/${created.invitationId}/revoke`,
    {},
    owner.accessToken,
  );

  const revoked = await previewInvite(api, outsider.accessToken, created.token);
  const unknown = await previewInvite(api, outsider.accessToken, "not-a-real-token");

  assert.equal(revoked.status, 404);
  assert.deepEqual(revoked.body, NOT_AVAILABLE);
  assert.deepEqual(revoked.body, unknown.body);
});

test("creation is rate limited, and the window resets when the clock advances", async (t) => {
  const api = await startApi(t, { create: { windowMs: 60_000, limit: 2 } });
  const owner = await ownerSession(api);

  const body = { role: "viewer", expiresAt: iso(HOUR) };
  assert.equal((await createInvite(api, owner.accessToken, body)).status, 201);
  assert.equal((await createInvite(api, owner.accessToken, body)).status, 201);

  const limited = await createInvite(api, owner.accessToken, body);
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.body, CREATE_RATE_LIMITED);

  api.advance(60_000);
  assert.equal((await createInvite(api, owner.accessToken, body)).status, 201);
});

test("acceptance is rate limited per actor", async (t) => {
  const api = await startApi(t, { accept: { windowMs: 60_000, limit: 2 } });
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  const created = asCreated(
    (
      await createInvite(api, owner.accessToken, {
        role: "viewer",
        expiresAt: iso(HOUR),
        maxUses: 5,
      })
    ).body,
  );

  // The budget is per actor: the same actor's third attempt in the window is
  // refused even though the invite still has uses left.
  assert.equal((await acceptInvite(api, outsider.accessToken, created.token)).status, 200);
  assert.equal((await acceptInvite(api, outsider.accessToken, created.token)).status, 200);

  const limited = await acceptInvite(api, outsider.accessToken, created.token);
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.body, ACCEPT_RATE_LIMITED);

  // Another actor's budget is untouched.
  const other = await outsiderSession(api, USER_C);
  assert.equal((await acceptInvite(api, other.accessToken, created.token)).status, 200);
});

test("member removal revokes the user's devices in that workspace immediately", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  addMembership(api, USER_B, WORKSPACE, "editor");
  const editor = await signInAs(api, USER_B, WORKSPACE, "editor");
  assert.equal((await getJson(`${api.baseUrl}/v1/me`, editor.accessToken)).status, 200);

  const removed = await postJson(
    `${api.baseUrl}/v1/members/${USER_B}/remove`,
    {},
    owner.accessToken,
  );
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body, { removed: true });

  // Immediate: the device dies now, not at the next token refresh.
  const afterRemoval = await getJson(`${api.baseUrl}/v1/me`, editor.accessToken);
  assert.equal(afterRemoval.status, 401);
  assert.deepEqual(afterRemoval.body, UNAUTHORIZED);
  assert.equal(api.store.devices.get(editor.deviceId)?.revokedAt, START);

  const membership = api.store.memberships.get(membershipKey(USER_B, WORKSPACE));
  assert.equal(membership?.removedAt, START);

  const removeEvents = api.store.audit.filter((event) => event.action === "member.remove");
  assert.equal(removeEvents.length, 1);
  assert.equal(removeEvents[0]?.targetId, USER_B);
  assert.equal(removeEvents[0]?.actorUserId, OWNER);

  // A stranger and an already-removed member leave through one door.
  const stranger = await postJson(
    `${api.baseUrl}/v1/members/${USER_C}/remove`,
    {},
    owner.accessToken,
  );
  assert.equal(stranger.status, 404);
  assert.deepEqual(stranger.body, NOT_AVAILABLE);
  const again = await postJson(`${api.baseUrl}/v1/members/${USER_B}/remove`, {}, owner.accessToken);
  assert.equal(again.status, 404);
  assert.deepEqual(again.body, NOT_AVAILABLE);
});

test("only an owner removes a member, and a removed member cannot remove anyone", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  addMembership(api, USER_B, WORKSPACE, "editor");
  addMembership(api, USER_C, WORKSPACE, "viewer");
  const editor = await signInAs(api, USER_B, WORKSPACE, "editor");

  const refused = await postJson(
    `${api.baseUrl}/v1/members/${USER_C}/remove`,
    {},
    editor.accessToken,
  );
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.body, FORBIDDEN);

  api.store.memberships.set(membershipKey(OWNER, WORKSPACE), {
    userId: OWNER,
    workspaceId: WORKSPACE,
    role: "owner",
    removedAt: START,
  });
  const removedOwner = await postJson(
    `${api.baseUrl}/v1/members/${USER_C}/remove`,
    {},
    owner.accessToken,
  );
  assert.equal(removedOwner.status, 401);
  assert.deepEqual(removedOwner.body, UNAUTHORIZED);
});

test("audit events cover create, accept, revoke and remove, and none carries invite material", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  addMembership(api, USER_C, WORKSPACE, "viewer");

  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "editor", expiresAt: iso(HOUR) })).body,
  );
  const previewed = await previewInvite(api, outsider.accessToken, created.token);
  assert.equal(previewed.status, 200);
  assert.equal((await acceptInvite(api, outsider.accessToken, created.token)).status, 200);
  await postJson(
    `${api.baseUrl}/v1/invitations/${created.invitationId}/revoke`,
    {},
    owner.accessToken,
  );
  await postJson(`${api.baseUrl}/v1/members/${USER_C}/remove`, {}, owner.accessToken);

  const actions = api.store.audit.map((event) => event.action);
  assert.deepEqual(actions, ["invite.create", "invite.accept", "invite.revoke", "member.remove"]);

  const serialized = JSON.stringify(api.store.audit);
  assert.equal(serialized.includes(created.token), false);
  assert.equal(serialized.includes(sha256(created.token)), false);

  const acceptEvent = api.store.audit.find((event) => event.action === "invite.accept");
  assert.equal(acceptEvent?.actorUserId, USER_B);
  assert.equal(acceptEvent?.targetId, created.invitationId);
  assert.deepEqual(acceptEvent?.metadata, { role: "editor" });
  for (const event of api.store.audit) {
    assert.equal(event.workspaceId, WORKSPACE);
    assert.equal(typeof event.createdAt, "string");
    assert.equal("updatedAt" in event, false);
  }
});

test("the list projection never carries the token hash", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const created = asCreated(
    (
      await createInvite(api, owner.accessToken, {
        role: "editor",
        expiresAt: iso(HOUR),
        maxUses: 2,
      })
    ).body,
  );

  const listed = await getJson(`${api.baseUrl}/v1/invitations`, owner.accessToken);

  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body, {
    invitations: [
      {
        invitationId: created.invitationId,
        createdBy: OWNER,
        role: "editor",
        expiresAt: iso(HOUR),
        maxUses: 2,
        useCount: 0,
      },
    ],
  });
  assert.equal(JSON.stringify(listed.body).includes("tokenHash"), false);
});

test("regenerate issues a new token and the old one stops working", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);
  const outsider = await outsiderSession(api, USER_B);
  const created = asCreated(
    (await createInvite(api, owner.accessToken, { role: "editor", expiresAt: iso(HOUR) })).body,
  );

  const regenerated = await postJson(
    `${api.baseUrl}/v1/invitations/${created.invitationId}/regenerate`,
    {},
    owner.accessToken,
  );

  assert.equal(regenerated.status, 201);
  const replacement = asCreated(regenerated.body);
  assert.notEqual(replacement.token, created.token);
  assert.equal(replacement.role, "editor");

  const stale = await acceptInvite(api, outsider.accessToken, created.token);
  assert.equal(stale.status, 403);
  assert.deepEqual(stale.body, INVITATION_UNUSABLE);
  assert.equal((await acceptInvite(api, outsider.accessToken, replacement.token)).status, 200);

  const unknown = await postJson(
    `${api.baseUrl}/v1/invitations/00000000-0000-4000-8000-0000000000ff/regenerate`,
    {},
    owner.accessToken,
  );
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, NOT_AVAILABLE);
});

test("a malformed JSON body returns invalid_request", async (t) => {
  const api = await startApi(t);
  const owner = await ownerSession(api);

  const brokenJson = await fetch(`${api.baseUrl}/v1/invitations`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${owner.accessToken}` },
    body: "{",
  });
  assert.equal(brokenJson.status, 400);
  assert.deepEqual(await brokenJson.json(), {
    code: "invalid_request",
    message: "the body is not valid JSON",
  });

  const wrongShape = await createInvite(api, owner.accessToken, { role: "viewer" });
  assert.equal(wrongShape.status, 400);
  assert.deepEqual(wrongShape.body, {
    code: "invalid_request",
    message: "the invitation request is not valid",
  });

  const badRole = await createInvite(api, owner.accessToken, {
    role: "emperor",
    expiresAt: iso(HOUR),
  });
  assert.equal(badRole.status, 400);
  assert.equal((badRole.body as { code: string }).code, "invalid_request");

  const pastExpiry = await createInvite(api, owner.accessToken, {
    role: "viewer",
    expiresAt: iso(-HOUR),
  });
  assert.equal(pastExpiry.status, 400);
  assert.equal((pastExpiry.body as { code: string }).code, "invalid_request");

  const badAccept = await acceptInvite(api, owner.accessToken, "");
  assert.equal(badAccept.status, 400);
  assert.deepEqual(badAccept.body, {
    code: "invalid_request",
    message: "the accept body is not valid",
  });
});

test("a server without the invitation ports answers unsupported, not a half-working route", async (t) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const server = createApiServer({ ports: { devices, memberships } });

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

  const response = await fetch(`http://127.0.0.1:${address.port}/v1/invitations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: "viewer", expiresAt: iso(HOUR) }),
  });
  assert.equal(response.status, 501);
  assert.deepEqual(await response.json(), UNSUPPORTED);
});
