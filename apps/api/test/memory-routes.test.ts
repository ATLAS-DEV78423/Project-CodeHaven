import assert from "node:assert/strict";

// The identity-header sign-in seam is gated out of production by
// CODEHAVEN_ALLOW_IDENTITY_HEADERS; this suite opts in explicitly, like every
// other route suite, so the gate is proven to exist by nothing else setting it.
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type {
  LaneId,
  MemoryId,
  SessionId,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "@codehaven/contracts";
import { memoryContentPayloadSchema } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryFabricPort } from "../src/adapters/memory-fabric.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import { createApiServer } from "../src/server.ts";

/**
 * The memory routes over HTTP.
 *
 * What a route test proves that a service test cannot: the status codes, and that
 * the refusal comes from the caller's live role rather than from anything the
 * token carried. The interesting assertions here are all refusals — a viewer may
 * read a memory and may not propose one, an editor may propose and may not
 * approve, and a private scope never reaches the store at all.
 */

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const EDITOR = "22222222-2222-4222-8222-222222222222" as UserId;
const VIEWER = "33333333-3333-4333-8333-333333333333" as UserId;
const WORKSPACE = "44444444-4444-4444-8444-444444444444" as WorkspaceId;
const SESSION = "55555555-5555-4555-8555-555555555555" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;
const MEMORY_A = "66666666-6666-4666-8666-666666666666" as MemoryId;
const MEMORY_B = "77777777-7777-4777-8777-777777777777" as MemoryId;
const HASH = "a".repeat(64);
const START = "2026-01-01T00:00:00.000Z";

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const INVALID = { code: "invalid_request", message: "the memory request is not valid" };
const UNSUPPORTED = { code: "unsupported", message: "memory is not available on this server" };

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

/** The content a propose body carries. */
const content = (memoryId: MemoryId, overrides: Record<string, unknown> = {}) => ({
  memoryId,
  scope: "workspace_shared",
  kind: "fact",
  statement: "Every route validates its body with the contract's schema",
  claims: [],
  anchors: [{ kind: "file", path: "apps/api/src/server.ts", contentHash: HASH }],
  sourceRefs: [{ kind: "user_confirmed", refId: "ref-1", capturedAt: START }],
  confidence: 0.8,
  reasonCode: "user_confirmed",
  ...overrides,
});

type Api = {
  readonly baseUrl: string;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  /** The log a proposal is published to, so a test can read the queue it fills. */
  readonly activity: ReturnType<typeof createMemoryActivityPort>;
};

const startApi = async (
  t: TestContext,
  options?: { readonly withMemory?: boolean },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  const memory = createMemoryFabricPort();
  const clock = new Date(START);

  const server = createApiServer({
    ports: { devices, memberships },
    sessionPorts: { sessions, lanes, plan, activity, memberships, audit },
    ...(options?.withMemory === false ? {} : { memoryPorts: { memory, memberships, activity } }),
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

  return { baseUrl, signInAs, activity };
};

const memoryUrl = (api: Api, suffix = ""): string =>
  `${api.baseUrl}/v1/workspaces/${WORKSPACE}/memory${suffix}`;

test("an editor proposes, and a viewer reads it but may not propose", async (t) => {
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  const proposed = await post(memoryUrl(api), content(MEMORY_A), editorToken);
  assert.equal(proposed.status, 201);
  assert.equal(asObject(proposed.body).memoryId, MEMORY_A);
  assert.equal(asObject(proposed.body).status, "proposed");

  const listed = await get(memoryUrl(api), viewerToken);
  assert.equal(listed.status, 200);
  const memories = asObject(listed.body).memories as { memoryId: string; status: string }[];
  assert.equal(memories.length, 1);
  assert.equal(memories[0]?.memoryId, MEMORY_A);

  // A viewer reads and does not write: the scope rule is editor for workspace
  // memory, and it is stricter than the matrix's "not a viewer".
  const refused = await post(memoryUrl(api), content(MEMORY_B), viewerToken);
  assert.equal(refused.status, 403);
  assert.deepEqual(asObject(refused.body), FORBIDDEN);
});

test("re-proposing an existing memory id is a conflict, and the original stands", async (t) => {
  // The `memoryId` rides in the request body, so a caller can aim a new proposal
  // at a memory that already exists — which the projection used to answer by
  // quietly replacing it (and resetting an approved memory to `proposed`). The
  // store now refuses the reuse, and the first proposal is untouched.
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), token)).status, 201);

  const reused = await post(memoryUrl(api), content(MEMORY_A), token);
  assert.equal(reused.status, 409);
  assert.equal(asObject(reused.body).code, "conflict");

  const listed = await get(memoryUrl(api), token);
  const memories = asObject(listed.body).memories as { memoryId: string }[];
  assert.equal(memories.length, 1);
  assert.equal(memories[0]?.memoryId, MEMORY_A);
});

test("a proposal reaches the queue, so a drain has something to claim", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(EDITOR, "editor");

  const response = await post(memoryUrl(api), content(MEMORY_A), token);
  assert.equal(response.status, 201);

  const queued = await api.activity.listOutbox(WORKSPACE, { status: "pending" });
  assert.equal(queued.length, 1);
  const [row] = queued;
  assert.ok(row);

  const event = await api.activity.findEvent(WORKSPACE, row.eventId);
  assert.ok(event, "the outbox row must name a real activity event");
  // The type the projection branches on, and the payload it parses. If either
  // drifts, `projectEvent` answers "nobody" and no notification is written —
  // silently, because totality is the projection's job.
  assert.equal(event.type, "memory.proposed");
  assert.equal(
    memoryContentPayloadSchema.safeParse(event.payload).success,
    true,
    "the queued payload must be the one memoryContentPayloadSchema accepts",
  );
  // Session-less on purpose: `activity_events` carries
  // `check ((session_id is null) = (session_sequence is null))`, and the
  // per-session cursor belongs to the agent engine. A proposal is a
  // workspace-level fact.
  assert.equal(event.sessionId, undefined);
});

test("a decision reaches the queue, so the drain has it too", async (t) => {
  // The symmetry defect: `propose` enqueues and `settle` did not, so the
  // decision that closes a proposal left no activity row and no queue row —
  // nothing downstream could see it. Same harness as the proposal test above.
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");
  const ownerToken = await api.signInAs(OWNER, "owner");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), editorToken)).status, 201);

  const approved = await post(
    memoryUrl(api, `/${MEMORY_A}/decision`),
    { decision: "approve", reasonCode: "user_confirmed" },
    ownerToken,
  );
  assert.equal(approved.status, 200);

  const queued = await api.activity.listOutbox(WORKSPACE, { status: "pending" });
  assert.equal(queued.length, 2, "the proposal and the decision each own one queue row");

  const decisionEvents = [];
  for (const row of queued) {
    const event = await api.activity.findEvent(WORKSPACE, row.eventId);
    assert.ok(event, "every outbox row must name a real activity event");
    if (event.type === "memory.approved") {
      decisionEvents.push(event);
    }
  }
  const [decision] = decisionEvents;
  assert.ok(decision, "exactly one queue row must name the memory.approved event");
  assert.equal(decisionEvents.length, 1);

  // The type and payload the rest of the pipeline reads. `projectEvent`
  // answers "nobody" for `memory.approved` today, and the queue row must
  // still describe the real event — the drain delivers the row, the
  // recipient rule is a separate decision (see AGENTS.md §9).
  assert.equal(decision.type, "memory.approved");
  assert.equal(
    memoryContentPayloadSchema.safeParse(decision.payload).success,
    true,
    "the queued payload must be the one memoryContentPayloadSchema accepts",
  );
  // Session-less on purpose, exactly as the proposal is: `enqueue` carries no
  // session binding even for a session-scoped memory, because the per-session
  // cursor belongs to the engine. A decision on a workspace_shared memory is
  // a workspace-level fact either way.
  assert.equal(decision.sessionId, undefined);
});

test("only an owner may approve, and the approval is what the workspace reads", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const editorToken = await api.signInAs(EDITOR, "editor");
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), editorToken)).status, 201);

  const editorApproves = await post(
    memoryUrl(api, `/${MEMORY_A}/decision`),
    { decision: "approve", reasonCode: "editor_tried" },
    editorToken,
  );
  assert.equal(editorApproves.status, 403, "settling a shared memory is an approval");

  // The gate's own sentence is "a viewer cannot approve", so the weakest role is
  // asserted too — not only the editor, whose refusal is the stricter claim.
  const viewerApproves = await post(
    memoryUrl(api, `/${MEMORY_A}/decision`),
    { decision: "approve", reasonCode: "viewer_tried" },
    viewerToken,
  );
  assert.equal(viewerApproves.status, 403);

  const approved = await post(
    memoryUrl(api, `/${MEMORY_A}/decision`),
    { decision: "approve", reasonCode: "user_confirmed" },
    ownerToken,
  );
  assert.equal(approved.status, 200);
  assert.equal(asObject(approved.body).status, "approved");

  const listed = await get(memoryUrl(api), editorToken);
  const memories = asObject(listed.body).memories as { status: string }[];
  assert.equal(memories[0]?.status, "approved");
});

test("a private scope is refused with a bad request, not stored", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");

  // The store is workspace-scoped and replayed by every member; a private memory
  // accepted here would be a publication, not a storage.
  const refused = await post(
    memoryUrl(api),
    content(MEMORY_A, { scope: "user_private" }),
    ownerToken,
  );
  assert.equal(refused.status, 400);
  assert.deepEqual(asObject(refused.body), INVALID);

  const listed = await get(memoryUrl(api), ownerToken);
  assert.deepEqual(asObject(listed.body).memories, []);
});

test("a refresh supersedes the old memory and keeps the old one readable", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), ownerToken)).status, 201);
  assert.equal(
    (
      await post(
        memoryUrl(api, `/${MEMORY_A}/decision`),
        { decision: "approve", reasonCode: "user_confirmed" },
        ownerToken,
      )
    ).status,
    200,
  );

  const refreshed = await post(
    memoryUrl(api, `/${MEMORY_B}/refresh`),
    content(MEMORY_B, {
      supersedesMemoryId: MEMORY_A,
      statement:
        "Every route validates its body with the contract's schema, and the store validates the event",
    }),
    ownerToken,
  );
  assert.equal(refreshed.status, 201);
  assert.equal(asObject(refreshed.body).status, "refreshed");

  const listed = await get(memoryUrl(api), ownerToken);
  const byId = new Map(
    (asObject(listed.body).memories as { memoryId: string; status: string }[]).map((memory) => [
      memory.memoryId,
      memory.status,
    ]),
  );
  assert.equal(byId.get(MEMORY_B), "refreshed");
  // The predecessor is not deleted: it is stale, and the history of what the
  // workspace used to believe stays readable.
  assert.equal(byId.get(MEMORY_A), "stale");
});

test("a refresh whose path and body disagree is refused", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  assert.equal((await post(memoryUrl(api), content(MEMORY_A), ownerToken)).status, 201);

  // The path names the new memory; the body names the old one. A body that names
  // a different new memory would refresh something the path does not describe.
  const refused = await post(
    memoryUrl(api, `/${MEMORY_B}/refresh`),
    content(MEMORY_A, { supersedesMemoryId: MEMORY_A }),
    ownerToken,
  );
  assert.equal(refused.status, 400);
  assert.deepEqual(asObject(refused.body), INVALID);
});

test("an unknown memory is not found", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");

  const refused = await post(
    memoryUrl(api, `/${MEMORY_B}/decision`),
    { decision: "approve", reasonCode: "user_confirmed" },
    ownerToken,
  );
  assert.equal(refused.status, 404);
  assert.equal(asObject(refused.body).code, "not_found");
});

test("a settlement the contract refuses keeps the contract's words", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");

  // A proposal may carry no evidence; an approval may not — "a settled memory
  // requires at least one source reference". The service cannot know that in
  // advance, so it re-sends the proposal's content and the store refuses it.
  // The route answers `400` with the store's message rather than paraphrasing:
  // the message names the field, and "the request was not valid" does not.
  assert.equal(
    (await post(memoryUrl(api), content(MEMORY_A, { sourceRefs: [] }), ownerToken)).status,
    201,
  );
  const refused = await post(
    memoryUrl(api, `/${MEMORY_A}/decision`),
    { decision: "approve", reasonCode: "user_confirmed" },
    ownerToken,
  );
  assert.equal(refused.status, 400);
  assert.match(String(asObject(refused.body).message), /source reference/);
});

/** The agent-start body, with the freshness the caller computed locally. */
const agentStartBody = (freshness: readonly { memoryId: string }[]) => ({
  sessionId: SESSION,
  laneId: LANE,
  userPrompt: "how do I add a route",
  freshness: freshness.map((entry) => ({
    memoryId: entry.memoryId,
    state: "fresh",
    reasons: [],
    checkedAt: START,
  })),
});

test("an approved memory reaches the agent-start package", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), ownerToken)).status, 201);
  assert.equal(
    (
      await post(
        memoryUrl(api, `/${MEMORY_A}/decision`),
        { decision: "approve", reasonCode: "user_confirmed" },
        ownerToken,
      )
    ).status,
    200,
  );

  const pkg = await post(
    memoryUrl(api, "/agent-start"),
    agentStartBody([{ memoryId: MEMORY_A }]),
    viewerToken,
  );
  assert.equal(pkg.status, 200);
  const body = asObject(pkg.body);
  const approved = body.approvedMemory as { memoryId: string }[];
  assert.deepEqual(
    approved.map((entry) => entry.memoryId),
    [MEMORY_A],
  );
  assert.match(String(body.renderedInstructions), /Every route validates its body/);
  assert.match(String(body.promptHash), /^[0-9a-f]{64}$/);
});

/** The statement `content()` proposes, so a prompt can be checked for it. */
const STATEMENT = "Every route validates its body with the contract's schema";

test("a memory the person removed leaves the prompt, and the hash changes with it", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const viewerToken = await api.signInAs(VIEWER, "viewer");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), ownerToken)).status, 201);
  assert.equal(
    (
      await post(
        memoryUrl(api, `/${MEMORY_A}/decision`),
        { decision: "approve", reasonCode: "user_confirmed" },
        ownerToken,
      )
    ).status,
    200,
  );

  const body = agentStartBody([{ memoryId: MEMORY_A }]);
  const withoutRemoval = await post(memoryUrl(api, "/agent-start"), body, viewerToken);
  const withRemoval = await post(
    memoryUrl(api, "/agent-start"),
    { ...body, removedMemoryIds: [MEMORY_A] },
    viewerToken,
  );

  assert.equal(withoutRemoval.status, 200);
  assert.equal(withRemoval.status, 200);
  const kept = asObject(withoutRemoval.body);
  const removed = asObject(withRemoval.body);
  assert.equal(String(kept.renderedInstructions).includes(STATEMENT), true);
  // The exclusion changes the prompt the agent is given, not only the preview.
  assert.equal(String(removed.renderedInstructions).includes(STATEMENT), false);
  assert.equal(
    (removed.approvedMemory as { memoryId: string }[]).some((entry) => entry.memoryId === MEMORY_A),
    false,
  );
  assert.notEqual(removed.promptHash, kept.promptHash);
});

test("a malformed or oversized removal list is refused, and the id is not echoed", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");
  const body = agentStartBody([]);

  const malformed = await post(
    memoryUrl(api, "/agent-start"),
    { ...body, removedMemoryIds: ["not-a-memory-id"] },
    ownerToken,
  );
  assert.equal(malformed.status, 400);
  assert.deepEqual(asObject(malformed.body), INVALID);
  // A refused id is a secret like any other: the answer must not repeat it.
  assert.equal(JSON.stringify(malformed.body).includes("not-a-memory-id"), false);

  const atCap = await post(
    memoryUrl(api, "/agent-start"),
    {
      ...body,
      // The cap boundary: 200 ids are well-formed, so this must be accepted —
      // otherwise the refusal below would prove nothing about the cap.
      removedMemoryIds: Array.from(
        { length: 200 },
        (_, index) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
      ),
    },
    ownerToken,
  );
  assert.equal(atCap.status, 200);

  const oversized = await post(
    memoryUrl(api, "/agent-start"),
    {
      ...body,
      removedMemoryIds: Array.from(
        { length: 201 },
        (_, index) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
      ),
    },
    ownerToken,
  );
  assert.equal(oversized.status, 400);
  assert.deepEqual(asObject(oversized.body), INVALID);
});

test("an approved memory with anchors and no freshness result is excluded as stale", async (t) => {
  const api = await startApi(t);
  const ownerToken = await api.signInAs(OWNER, "owner");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), ownerToken)).status, 201);
  assert.equal(
    (
      await post(
        memoryUrl(api, `/${MEMORY_A}/decision`),
        { decision: "approve", reasonCode: "user_confirmed" },
        ownerToken,
      )
    ).status,
    200,
  );

  // The memory is anchored to a path with a content hash, and the caller
  // supplied no freshness check — so nobody has proven the file still matches.
  // "Unproven" is excluded, not assumed fresh.
  const pkg = await post(memoryUrl(api, "/agent-start"), agentStartBody([]), ownerToken);
  assert.equal(pkg.status, 200);
  const body = asObject(pkg.body);
  assert.deepEqual(body.approvedMemory, []);
  assert.deepEqual(body.excluded, [{ memoryId: MEMORY_A, reason: "stale" }]);
});

test("a proposal is not in the package: only a settlement is", async (t) => {
  const api = await startApi(t);
  const editorToken = await api.signInAs(EDITOR, "editor");

  assert.equal((await post(memoryUrl(api), content(MEMORY_A), editorToken)).status, 201);

  const pkg = await post(memoryUrl(api, "/agent-start"), agentStartBody([]), editorToken);
  assert.equal(pkg.status, 200);
  const body = asObject(pkg.body);
  assert.deepEqual(body.approvedMemory, []);
  assert.deepEqual(body.excluded, [{ memoryId: MEMORY_A, reason: "not_approved" }]);
});

test("a server without the memory ports says so rather than half-serving", async (t) => {
  const api = await startApi(t, { withMemory: false });
  const ownerToken = await api.signInAs(OWNER, "owner");

  const refused = await post(memoryUrl(api), content(MEMORY_A), ownerToken);
  assert.equal(refused.status, 501);
  assert.deepEqual(asObject(refused.body), UNSUPPORTED);
});
