import assert from "node:assert/strict";

// The identity-header sign-in seam is a fixture path, gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS. This suite uses it to mint a session without
// a credential round-trip, exactly as the other route suites do.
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
const EDITOR = "99999999-9999-4999-8999-999999999999" as UserId;
const STRANGER = "88888888-8888-4888-8888-888888888888" as UserId;
const WORKSPACE = "22222222-2222-4222-8222-222222222222" as WorkspaceId;
const OTHER_WORKSPACE = "33333333-3333-4333-8333-333333333333" as WorkspaceId;
const START = "2026-01-01T00:00:00.000Z";

const HAVEN = "github.com/codehaven/haven";
const OTHER_REPO = "github.com/codehaven/other";
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const NEXT_HEAD = "89abcdef0123456789abcdef0123456789abcdef";

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = async (response: Response): Promise<JsonResponse> => ({
  status: response.status,
  body: await response.json(),
});

const request = (
  method: "GET" | "POST",
  url: string,
  token: string | undefined,
  body?: unknown,
): Promise<Response> => {
  const headers: Record<string, string> = {};
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return fetch(url, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};

const startApi = async (t: TestContext) => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const invitations = createMemoryInvitationPort();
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
    store: { audit: audit.events, repositoryLinks: repositoryLinks.links },
    baseUrl: `http://127.0.0.1:${address.port}`,
    memberships,
  };
};

type Api = Awaited<ReturnType<typeof startApi>>;

const addMembership = (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): void => {
  api.memberships.memberships.set(membershipKey(userId, workspaceId), {
    userId,
    workspaceId,
    role,
  });
};

const signInAs = async (
  api: Api,
  userId: UserId,
  workspaceId: WorkspaceId,
  role: WorkspaceRole,
): Promise<string> => {
  const response = await request("POST", `${api.baseUrl}/v1/auth/fixture-session`, undefined, {
    userId,
    workspaceId,
    role,
  });
  const result = await readJson(response);
  assert.equal(result.status, 200);
  const body = result.body as { accessToken: string };
  return body.accessToken;
};

/** An owner and an editor, both members of one workspace. */
const twoMemberWorkspace = async (t: TestContext) => {
  const api = await startApi(t);
  addMembership(api, OWNER, WORKSPACE, "owner");
  addMembership(api, EDITOR, WORKSPACE, "editor");
  const ownerToken = await signInAs(api, OWNER, WORKSPACE, "owner");
  const editorToken = await signInAs(api, EDITOR, WORKSPACE, "editor");
  return { api, ownerToken, editorToken };
};

const confirm = (api: Api, token: string, body: unknown): Promise<JsonResponse> =>
  request("POST", `${api.baseUrl}/v1/workspaces/${WORKSPACE}/repository`, token, body).then(
    readJson,
  );

const read = (
  api: Api,
  token: string,
  workspaceId: WorkspaceId = WORKSPACE,
): Promise<JsonResponse> =>
  request("GET", `${api.baseUrl}/v1/workspaces/${workspaceId}/repository`, token).then(readJson);

const confirmation = (overrides: Record<string, unknown> = {}) => ({
  remoteUrl: HAVEN,
  defaultBranch: "main",
  headCommit: HEAD,
  ...overrides,
});

test("a workspace with no repository reports none rather than failing", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);
  const result = await read(api, ownerToken);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { repository: null });
});

test("an owner confirms an identity and reads it back with its provenance", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);

  const confirmed = await confirm(api, ownerToken, confirmation());
  assert.equal(confirmed.status, 200);
  assert.deepEqual(confirmed.body, {
    repository: {
      remoteUrl: HAVEN,
      defaultBranch: "main",
      confirmedAt: START,
      confirmedBy: OWNER,
      confirmedHead: HEAD,
    },
  });

  assert.deepEqual((await read(api, ownerToken)).body, confirmed.body);
});

test("the confirmation is audited with the identity, the branch and whether it replaced one", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);
  await confirm(api, ownerToken, confirmation());

  assert.equal(api.store.audit.length, 1);
  const [event] = api.store.audit;
  assert.ok(event);
  assert.equal(event.action, "repository.link");
  assert.equal(event.actorUserId, OWNER);
  assert.equal(event.targetType, "repository");
  assert.deepEqual(event.metadata, {
    remoteUrl: HAVEN,
    defaultBranch: "main",
    replaced: false,
  });
});

test("an editor may read the identity but may not confirm one", async (t) => {
  // Linking a repository changes the workspace record, so it is the
  // workspace-update action and therefore owner-only. Reading it is a plain
  // workspace read: the people whose checkouts must match need to see it.
  const { api, ownerToken, editorToken } = await twoMemberWorkspace(t);
  await confirm(api, ownerToken, confirmation());

  const readResult = await read(api, editorToken);
  assert.equal(readResult.status, 200);

  const denied = await confirm(api, editorToken, confirmation({ remoteUrl: OTHER_REPO }));
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.body, FORBIDDEN);
});

test("a non-member is refused without learning whether the workspace exists", async (t) => {
  const { api } = await twoMemberWorkspace(t);
  // A real session in a DIFFERENT workspace: the caller is authenticated, and
  // still has no business reading this workspace's repository.
  addMembership(api, STRANGER, OTHER_WORKSPACE, "owner");
  const strangerToken = await signInAs(api, STRANGER, OTHER_WORKSPACE, "owner");

  const readResult = await read(api, strangerToken);
  assert.equal(readResult.status, 403);
  assert.deepEqual(readResult.body, FORBIDDEN);

  const denied = await confirm(api, strangerToken, confirmation());
  assert.equal(denied.status, 403);
  assert.deepEqual(denied.body, FORBIDDEN);
});

test("re-confirming the same identity is idempotent and replaces nothing", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);
  await confirm(api, ownerToken, confirmation());

  const again = await confirm(api, ownerToken, confirmation({ headCommit: NEXT_HEAD }));
  assert.equal(again.status, 200);
  // The identity is unchanged; only the evidence of what the person saw moves.
  const body = again.body as { repository: { confirmedHead: string } };
  assert.equal(body.repository.confirmedHead, NEXT_HEAD);
  assert.equal(api.store.audit.length, 2);
  assert.equal(api.store.repositoryLinks.size, 1);
});

test("a different repository is refused until the caller says replace", async (t) => {
  // The "changed remote" state, from the API's side. A person who confirmed one
  // repository and now submits another has to say so — never silently
  // overwritten, and the refusal leaves the stored identity untouched.
  const { api, ownerToken } = await twoMemberWorkspace(t);
  await confirm(api, ownerToken, confirmation());

  const refused = await confirm(api, ownerToken, confirmation({ remoteUrl: OTHER_REPO }));
  assert.equal(refused.status, 409);
  assert.equal((refused.body as { code: string }).code, "conflict");
  assert.equal((await read(api, ownerToken)).body !== null, true);
  assert.equal(
    (await read(api, ownerToken)).body &&
      ((await read(api, ownerToken)).body as { repository: { remoteUrl: string } }).repository
        .remoteUrl,
    HAVEN,
  );

  const replaced = await confirm(
    api,
    ownerToken,
    confirmation({ remoteUrl: OTHER_REPO, replace: true }),
  );
  assert.equal(replaced.status, 200);
  assert.equal(
    ((await read(api, ownerToken)).body as { repository: { remoteUrl: string } }).repository
      .remoteUrl,
    OTHER_REPO,
  );
  const last = api.store.audit.at(-1);
  assert.equal(last?.metadata?.replaced, true);
});

test("a different branch is a different identity too", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);
  await confirm(api, ownerToken, confirmation());

  const refused = await confirm(api, ownerToken, confirmation({ defaultBranch: "trunk" }));
  assert.equal(refused.status, 409);
});

test("a raw or credential-bearing remote is refused, not stored", async (t) => {
  // The bridge canonicalizes before the value leaves the machine, so a raw URL
  // reaching the API means a caller skipped that step — and that URL may carry
  // a personal access token. It is refused at the schema, and nothing is
  // written.
  const { api, ownerToken } = await twoMemberWorkspace(t);

  for (const remoteUrl of [
    "https://alex:ghp_secretvalue@github.com/codehaven/haven.git",
    "git@github.com:codehaven/haven.git",
    "not a url",
  ]) {
    const refused = await confirm(api, ownerToken, confirmation({ remoteUrl }));
    assert.equal(refused.status, 400, remoteUrl);
    assert.equal((refused.body as { code: string }).code, "invalid_request");
  }

  assert.equal(api.store.repositoryLinks.size, 0);
  assert.equal(api.store.audit.length, 0);
});

test("a malformed body is refused rather than defaulted", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);

  for (const body of [
    {},
    { remoteUrl: HAVEN, defaultBranch: "main" },
    confirmation({ headCommit: "not-a-sha" }),
    confirmation({ extra: true }),
    confirmation({ replace: "yes" }),
    confirmation({ defaultBranch: "-bad-branch" }),
  ]) {
    const refused = await confirm(api, ownerToken, body);
    assert.equal(refused.status, 400, JSON.stringify(body));
  }
});

test("a null head is accepted: a branch can exist before its first commit", async (t) => {
  const { api, ownerToken } = await twoMemberWorkspace(t);
  const confirmed = await confirm(api, ownerToken, confirmation({ headCommit: null }));
  assert.equal(confirmed.status, 200);
  assert.equal(
    (confirmed.body as { repository: { confirmedHead?: string } }).repository.confirmedHead ?? null,
    null,
  );
});

test("an unauthenticated call is refused before anything else", async (t) => {
  const { api } = await twoMemberWorkspace(t);
  const result = await request(
    "GET",
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/repository`,
    undefined,
  ).then(readJson);
  assert.equal(result.status, 401);
});
