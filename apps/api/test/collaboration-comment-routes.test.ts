import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type {
  PlanStepId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryCommentPort } from "../src/adapters/memory-comments.ts";
import {
  createMemoryAuditPort,
  createMemoryRepositoryLinkPort,
} from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The comment routes over HTTP.
 *
 * What a route test can prove that a service test cannot: the status codes, the
 * error envelope, and that `commentPorts` being absent answers `unsupported`
 * rather than half-serving a feature the deployment cannot store.
 *
 * The fixture creates its session and its plan step THROUGH the API, so the
 * comment tests are exercising a session that was really created rather than one
 * written into a map.
 */

const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const WORKSPACE = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION = "55555555-5555-4555-8555-555555555555" as SessionId;
const STEP = "66666666-6666-4666-8666-666666666666" as PlanStepId;
const COMMENT = "77777777-7777-4777-8777-777777777777";
const COMMENT_TWO = "88888888-8888-4888-8888-888888888888";
const MISSING = "99999999-9999-4999-8999-999999999999";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const START = "2026-01-01T00:00:00.000Z";

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const NOT_FOUND = { code: "not_found", message: "the requested resource is not available" };
const INVALID = { code: "invalid_request", message: "the comment request is not valid" };
const UNSUPPORTED = { code: "unsupported", message: "comments are not available on this server" };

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

type CommentBody = {
  readonly commentId: string;
  readonly sessionId: string;
  readonly anchor: Record<string, unknown>;
  readonly anchorState: string;
  readonly body: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly resolvedAt?: string;
  readonly resolvedBy?: string;
};

type Api = {
  readonly baseUrl: string;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  readonly seedSession: (token: string) => Promise<void>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withComments?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  const comments = createMemoryCommentPort();
  const repositoryLinks = createMemoryRepositoryLinkPort();
  const clock = new Date(START);

  const server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
    ...(options?.withComments === false
      ? {}
      : {
          commentPorts: {
            comments,
            sessions,
            memberships,
            plan,
            activity,
            repositoryLinks,
          },
        }),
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

  /** One session with one plan step, created through the API. */
  const seedSession = async (token: string): Promise<void> => {
    const session = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions`,
      { sessionId: SESSION, goal: "review the change", baseCommit: BASE_COMMIT },
      token,
    );
    assert.equal(session.status, 201);
    const step = await post(
      `${baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/plan/steps`,
      { stepId: STEP, title: "write the adapter" },
      token,
    );
    assert.equal(step.status, 201);
  };

  return { baseUrl, signInAs, seedSession };
};

const commentsUrl = (api: Api, sessionId: string = SESSION): string =>
  `${api.baseUrl}/v1/workspaces/${WORKSPACE}/sessions/${sessionId}/comments`;

const asComment = (body: unknown): CommentBody => asObject(body) as CommentBody;

test("a comment is created, listed and resolved over HTTP", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  await api.seedSession(token);

  const created = await post(
    commentsUrl(api),
    {
      commentId: COMMENT,
      body: "this step is wrong",
      anchor: { kind: "plan_step", stepId: STEP, stepVersion: 1 },
    },
    token,
  );
  assert.equal(created.status, 201);
  const comment = asComment(created.body);
  assert.equal(comment.commentId, COMMENT);
  assert.equal(comment.sessionId, SESSION);
  assert.equal(comment.anchorState, "anchored");
  assert.equal(comment.body, "this step is wrong");
  assert.equal(comment.createdBy, EDITOR);
  // The anchor is echoed with the version it was written against, so a client can
  // say "about version 1" rather than "about this step".
  assert.deepEqual(comment.anchor, { kind: "plan_step", stepId: STEP, stepVersion: 1 });

  const listed = await get(commentsUrl(api), token);
  assert.equal(listed.status, 200);
  assert.deepEqual(
    (asObject(listed.body).comments as CommentBody[]).map((entry) => entry.commentId),
    [COMMENT],
  );

  const resolved = await post(`${commentsUrl(api)}/${COMMENT}/resolve`, {}, token);
  assert.equal(resolved.status, 200);
  assert.equal(asComment(resolved.body).resolvedBy, EDITOR);

  // Hidden by default once resolved, visible when asked for.
  const afterResolve = await get(commentsUrl(api), token);
  assert.deepEqual(asObject(afterResolve.body).comments, []);
  const includingResolved = await get(`${commentsUrl(api)}?includeResolved=true`, token);
  assert.equal((asObject(includingResolved.body).comments as CommentBody[]).length, 1);
});

test("a viewer may read the comments and not write one", async (t) => {
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");
  await api.seedSession(editorToken);
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  assert.equal((await get(commentsUrl(api), viewerToken)).status, 200);

  const refused = await post(
    commentsUrl(api),
    {
      commentId: COMMENT,
      body: "I would like to say something",
      anchor: { kind: "plan_step", stepId: STEP, stepVersion: 1 },
    },
    viewerToken,
  );
  assert.equal(refused.status, 403);
  assert.deepEqual(asObject(refused.body), FORBIDDEN);
});

test("a body that says nothing is invalid, and an unknown session is not found", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  await api.seedSession(token);

  const empty = await post(
    commentsUrl(api),
    {
      commentId: COMMENT,
      body: "   ",
      anchor: { kind: "plan_step", stepId: STEP, stepVersion: 1 },
    },
    token,
  );
  assert.equal(empty.status, 400);
  assert.deepEqual(asObject(empty.body), INVALID);

  const badAnchor = await post(
    commentsUrl(api),
    { commentId: COMMENT_TWO, body: "hello", anchor: { kind: "diff", patch: "@@" } },
    token,
  );
  assert.equal(badAnchor.status, 400);

  const unknownSession = await post(
    commentsUrl(api, MISSING),
    {
      commentId: COMMENT,
      body: "hello",
      anchor: { kind: "plan_step", stepId: STEP, stepVersion: 1 },
    },
    token,
  );
  assert.equal(unknownSession.status, 404);
  assert.deepEqual(asObject(unknownSession.body), NOT_FOUND);
});

test("a comment on a plan step that does not exist is not found", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");
  await api.seedSession(token);

  const refused = await post(
    commentsUrl(api),
    {
      commentId: COMMENT,
      body: "about a step nobody created",
      anchor: { kind: "plan_step", stepId: MISSING, stepVersion: 1 },
    },
    token,
  );

  assert.equal(refused.status, 404);
});

test("a server without the comment ports says so rather than half-serving", async (t) => {
  const api = await startApi(t, { withComments: false });
  const token = await api.signInAs(EDITOR, "editor");
  await api.seedSession(token);

  const refused = await post(
    commentsUrl(api),
    {
      commentId: COMMENT,
      body: "hello",
      anchor: { kind: "plan_step", stepId: STEP, stepVersion: 1 },
    },
    token,
  );

  // A deployment that has not applied migration 0011 must not accept a comment
  // it cannot store — the same rule the invitation and session groups follow.
  assert.equal(refused.status, 501);
  assert.deepEqual(asObject(refused.body), UNSUPPORTED);
});
