/// <reference types="node" />

import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import test, { type TestContext } from "node:test";
import { MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import {
  deviceIdSchema,
  type LaneEventEnvelope,
  snapshotIdSchema,
  userIdSchema,
} from "@codehaven/contracts";
import {
  type ApiSession,
  createApiClient,
  type JoinLaneRequest,
} from "../src/session/api-client.ts";

/**
 * The API client, against a real HTTP server.
 *
 * A stubbed `fetch` would prove that the client calls `fetch`; a real server proves
 * what it puts on the wire — the method, the path, the headers and the body. The
 * assertions that matter here are about the token: where it is, and where it is not.
 */

type Recorded = {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
};

type Reply = { readonly status: number; readonly body: unknown };

const SESSION = {
  deviceId: "11111111-1111-4111-8111-111111111111",
  userId: "22222222-2222-4222-8222-222222222222",
  workspaceId: null,
  role: null,
  accessToken: "access-token-value",
  refreshToken: "refresh-token-value",
  accessExpiresAt: "2026-10-24T16:00:00.000Z",
  refreshExpiresAt: "2026-11-23T15:00:00.000Z",
};

const WORKSPACE = "44444444-4444-4444-8444-444444444444";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";
const LANE_ID = "77777777-7777-4777-8777-777777777777";
const EVENT_ID = "88888888-8888-4888-8888-888888888888";
const RUN_ID = "99999999-9999-4999-8999-999999999999";

const SNAPSHOT_ID = snapshotIdSchema.parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
const OTHER_LANE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REVIEWER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AUTHOR = userIdSchema.parse("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
const DEVICE = deviceIdSchema.parse("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");

const MEMORY_ID = "55555555-5555-4555-8555-555555555555";

const WITHHELD_ID = "66666666-6666-4666-8666-666666666666";

const HASH = "a".repeat(64);

const LANE_WORKTREE = {
  label: "lane-one",
  branch: "codehaven/session/lane",
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  state: "ready",
} as const;

/** What this build declares for a lane it joins: nothing, until an adapter exists. */
const LANE_CAPABILITIES = {
  structuredEvents: false,
  approvals: false,
  cancellation: false,
  resume: false,
  hooks: false,
  modelSelection: false,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
} as const;

/** The body the client posts to join a lane: identity and a capability set, no prompt. */
const JOIN_LANE_REQUEST: JoinLaneRequest = {
  laneId: LANE_ID as JoinLaneRequest["laneId"],
  providerId: "generic",
  capabilities: LANE_CAPABILITIES,
};

/** The lane DTO the join route answers with, including fields the client drops. */
const JOINED_LANE = {
  laneId: LANE_ID,
  sessionId: SESSION_ID,
  actorId: SESSION.userId,
  providerId: "generic",
  capabilities: LANE_CAPABILITIES,
  agentStatus: "idle",
  coordinationState: "active",
  joinedAt: "2026-10-27T12:00:00.000Z",
  path: "/private/path",
};

/** The body the client posts: the lane, the prompt, and the freshness it computed. */
const AGENT_START_REQUEST = {
  sessionId: "33333333-3333-4333-8333-333333333333",
  laneId: "77777777-7777-4777-8777-777777777777",
  userPrompt: "how do I add a route",
  sessionGoal: "add the agent-start route",
  freshness: [
    { memoryId: MEMORY_ID, state: "fresh", reasons: [], checkedAt: SESSION.accessExpiresAt },
  ],
};

/** A package as the server builds it: one approved memory, one hit, one withheld item. */
const AGENT_START_PACKAGE = {
  promptVersion: MEMORY_PROMPT_VERSION,
  renderedInstructions: "CODEHAVEN MEMORY OPERATING INSTRUCTIONS",
  approvedMemory: [
    {
      memoryId: MEMORY_ID,
      scope: "workspace_shared",
      kind: "decision",
      status: "approved",
      confidence: 0.9,
      statement: "the token travels in the Authorization header",
      reason: "approved_shared_memory",
      sourceKind: "user_confirmed",
      anchors: [
        {
          kind: "file",
          path: "apps/desktop-extension/src/session/api-client.ts",
          contentHash: HASH,
        },
      ],
      approxBytes: 96,
    },
  ],
  contextManifest: {
    entries: [
      {
        path: "apps/desktop-extension/src/session/api-client.ts",
        startLine: 1,
        endLine: 40,
        contentHash: HASH,
        category: "memory",
        reason: "an approved memory is anchored here",
        memoryIds: [MEMORY_ID],
      },
    ],
    approxBytes: 128,
  },
  promptHash: HASH,
  excluded: [{ memoryId: WITHHELD_ID, reason: "stale" }],
};

/**
 * The envelope the producer hands the client: one normalized event, one run.
 *
 * `eventId` is the idempotency key and `runSequence` the producer's own number;
 * neither is a lane cursor, so both travel in the body.
 */
const LANE_EVENT: LaneEventEnvelope = {
  eventId: EVENT_ID as LaneEventEnvelope["eventId"],
  runId: RUN_ID as LaneEventEnvelope["runId"],
  runSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: "2026-10-27T12:00:00.000Z",
  detail: "started",
  changedPaths: ["apps/api/src/server.ts"],
};

/** What the route answers with after storing it: the envelope plus the server's two facts. */
const STORED_LANE_EVENT = {
  ...LANE_EVENT,
  laneSequence: 4,
  recordedAt: "2026-10-27T12:00:01.000Z",
};

/** One replay page as the events route serves it: two stored records and the page facts. */
const LANE_EVENT_PAGE = {
  events: [
    {
      ...STORED_LANE_EVENT,
      eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      runSequence: 1,
      laneSequence: 1,
      type: "session_started",
      agentState: "running",
      occurredAt: "2026-10-27T12:00:00.000Z",
    },
    {
      ...STORED_LANE_EVENT,
      eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      runSequence: 2,
      laneSequence: 2,
      type: "session_finished",
      agentState: "completed",
      occurredAt: "2026-10-27T12:00:02.000Z",
    },
  ],
  nextCursor: 2,
  latest: 2,
  caughtUp: true,
};

/**
 * One stored snapshot as the list and the two verbs answer it.
 *
 * `reviewedBy`, `appliedLaneId` and `appliedResult` are required-nullable on the
 * contract, so this fixture carries them even though it is the applied shape:
 * a body that omitted them is a body this build could not tell "applied to my
 * lane" from "applied elsewhere" about.
 */
const SNAPSHOT = {
  snapshotId: SNAPSHOT_ID,
  workspaceId: WORKSPACE,
  sessionId: SESSION_ID,
  laneId: LANE_ID,
  baseCommit: LANE_WORKTREE.baseCommit,
  commit: "89abcdef0123456789abcdef0123456789abcdef",
  tree: LANE_WORKTREE.baseCommit,
  ref: `refs/cosession/${SESSION_ID}/${LANE_ID}/${SNAPSHOT_ID}`,
  authorId: AUTHOR,
  deviceId: DEVICE,
  idempotencyKey: "idem-1",
  createdAt: "2026-10-31T10:00:00.000Z",
  state: "applied",
  reviewedBy: REVIEWER,
  appliedLaneId: OTHER_LANE,
  appliedResult: "ok",
  // A clean apply, so nothing was resolved: `null`, not absent, because the
  // server always knows the answer.
  resolvedAt: null,
} as const;

const serve = async (
  t: TestContext,
  handler: (request: Recorded) => Reply | Promise<Reply>,
): Promise<{ baseUrl: string; requests: Recorded[] }> => {
  const requests: Recorded[] = [];
  const server: Server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const recorded: Recorded = {
        method: request.method ?? "GET",
        url: request.url ?? "",
        headers: request.headers,
        body,
      };
      requests.push(recorded);
      void Promise.resolve(handler(recorded)).then((reply) => {
        response.writeHead(reply.status, { "content-type": "application/json" });
        response.end(JSON.stringify(reply.body));
      });
    });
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

  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
};

test("sign-in posts the credentials and parses the session", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 200, body: SESSION }));
  const client = createApiClient({ baseUrl });

  const result = await client.signIn({ email: "ada@example.com", password: "correct horse" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.value : undefined, SESSION);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url, "/v1/auth/sign-in");
  assert.deepEqual(JSON.parse(requests[0]?.body ?? "{}"), {
    email: "ada@example.com",
    password: "correct horse",
  });
});

test("the token travels in the Authorization header and nowhere else", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { userId: SESSION.userId, workspaceId: null, workspaces: [] },
  }));
  const client = createApiClient({ baseUrl });

  await client.me(SESSION.accessToken);

  const request = requests[0];
  assert.equal(request?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  // A token in a URL lands in a proxy log, a browser history and a Referer header.
  assert.equal(request?.url.includes(SESSION.accessToken), false);
  assert.equal(request?.body.includes(SESSION.accessToken), false);
});

test("a refused credential is unauthorized, and the failure carries no token", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 401,
    // A server that echoes the request must not be able to put it in a failure.
    body: { code: "unauthorized", message: `bad token ${SESSION.accessToken}` },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.me(SESSION.accessToken);

  assert.equal(result.ok, false);
  const failure = result.ok ? undefined : result.failure;
  assert.equal(failure?.kind, "unauthorized");
  assert.equal(JSON.stringify(failure).includes(SESSION.accessToken), false);
});

test("a path that would leave the origin is refused before a request is made", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 200, body: {} }));
  const client = createApiClient({ baseUrl });

  for (const path of ["//evil.example/v1/me", "https://evil.example/v1/me", "\\\\evil\\v1"]) {
    const result = await client.get(SESSION.accessToken, path);
    assert.equal(result.ok, false, `path should be refused: ${path}`);
    assert.equal(result.ok ? undefined : result.failure.kind, "invalid");
  }

  // The refusal happens before the header exists, so nothing was sent anywhere.
  assert.deepEqual(requests, []);
});

test("a server error is unavailable, not a silent empty answer", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 503, body: { code: "unavailable" } }));
  const client = createApiClient({ baseUrl });

  const result = await client.me(SESSION.accessToken);
  assert.equal(result.ok ? undefined : result.failure.kind, "unavailable");
});

test("a body this build cannot read is malformed, not a half-filled session", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 200,
    body: { ...SESSION, accessToken: undefined },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.signIn({ email: "ada@example.com", password: "x" });
  assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
});

test("an unreachable server is unavailable", async () => {
  // Bind a port and close it: the URL is real, and nothing is listening on it.
  const server = createServer(() => {});
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const port = address.port;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });

  const client = createApiClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 2_000 });
  const result = await client.me(SESSION.accessToken);
  assert.equal(result.ok ? undefined : result.failure.kind, "unavailable");
});

test("a hung request becomes unavailable rather than blocking a command", async (t) => {
  const server: Server = createServer(() => {
    // Never answers.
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

  const client = createApiClient({
    baseUrl: `http://127.0.0.1:${address.port}`,
    timeoutMs: 50,
  });
  const result = await client.me(SESSION.accessToken);
  assert.equal(result.ok ? undefined : result.failure.kind, "unavailable");
});

test("selecting a workspace binds the device and reports the role", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { workspaceId: "44444444-4444-4444-8444-444444444444", role: "editor" },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.selectWorkspace(
    SESSION.accessToken,
    "44444444-4444-4444-8444-444444444444",
  );

  assert.deepEqual(result.ok ? result.value : undefined, {
    workspaceId: "44444444-4444-4444-8444-444444444444",
    role: "editor",
  });
  assert.equal(requests[0]?.url, "/v1/workspaces/44444444-4444-4444-8444-444444444444/select");
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
});

test("refresh sends the refresh token in the body, never in the URL", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 200, body: SESSION }));
  const client = createApiClient({ baseUrl });

  await client.refresh(SESSION.refreshToken);

  assert.equal(requests[0]?.url, "/v1/auth/refresh");
  assert.deepEqual(JSON.parse(requests[0]?.body ?? "{}"), { refreshToken: SESSION.refreshToken });
  assert.equal(requests[0]?.headers.authorization, undefined);
});

test("sign-out requires the server to say so", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 200, body: { signedOut: "yes" } }));
  const client = createApiClient({ baseUrl });

  const result = await client.signOut(SESSION.accessToken);
  assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
});

test("a base URL that is not http or https is refused at construction", () => {
  assert.throws(() => createApiClient({ baseUrl: "file:///etc/passwd" }));
  assert.throws(() => createApiClient({ baseUrl: "not a url" }));
});

test("a session with an unselected workspace parses as null, not as missing", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 200,
    body: { ...SESSION, workspaceId: null, role: null },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.signIn({ email: "ada@example.com", password: "x" });
  const session: ApiSession | undefined = result.ok ? result.value : undefined;
  assert.equal(session?.workspaceId, null);
  assert.equal(session?.role, null);
});

test("agent-start posts the lane's body and parses the package", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 200, body: AGENT_START_PACKAGE }));
  const client = createApiClient({ baseUrl });

  const result = await client.agentStart(SESSION.accessToken, WORKSPACE, AGENT_START_REQUEST);

  const request = requests[0];
  assert.equal(request?.method, "POST");
  assert.equal(request?.url, `/v1/workspaces/${WORKSPACE}/memory/agent-start`);
  assert.equal(request?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  // The workspace is in the path; the token is not, for the same reason it never
  // is: a URL is what a proxy log and a history record keep.
  assert.equal(request?.url.includes(SESSION.accessToken), false);
  assert.deepEqual(JSON.parse(request?.body ?? "{}"), AGENT_START_REQUEST);

  assert.equal(result.ok, true);
  const value = result.ok ? result.value : undefined;
  assert.deepEqual(value, AGENT_START_PACKAGE);
  assert.equal(value?.promptVersion, MEMORY_PROMPT_VERSION);
  assert.equal(value?.promptHash, HASH);
  assert.deepEqual(
    value?.excluded.map((entry) => entry.memoryId),
    [WITHHELD_ID],
  );
});

test("lane worktree attachment sends only safe metadata and parses the safe lane response", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: {
      laneId: LANE_ID,
      sessionId: SESSION_ID,
      worktree: LANE_WORKTREE,
      path: "/private/path",
    },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.attachLaneWorktree(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    LANE_WORKTREE,
  );

  const request = requests[0];
  assert.equal(request?.method, "POST");
  assert.equal(
    request?.url,
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/worktree`,
  );
  assert.equal(request?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.deepEqual(JSON.parse(request?.body ?? "{}"), LANE_WORKTREE);
  assert.equal(request?.body.includes("/private/path"), false);
  assert.deepEqual(result, {
    ok: true,
    value: { laneId: LANE_ID, sessionId: SESSION_ID, worktree: LANE_WORKTREE },
  });
});

test("lane worktree attachment refuses an unsafe response as malformed", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 200,
    body: {
      laneId: LANE_ID,
      sessionId: SESSION_ID,
      worktree: { ...LANE_WORKTREE, path: "/private/path" },
    },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.attachLaneWorktree(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    LANE_WORKTREE,
  );

  assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
});

test("joining a lane posts only the route's fields and parses the safe identifiers", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 201, body: JOINED_LANE }));
  const client = createApiClient({ baseUrl });

  const result = await client.joinLane(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    JOIN_LANE_REQUEST,
  );

  const request = requests[0];
  assert.equal(request?.method, "POST");
  assert.equal(request?.url, `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes`);
  assert.equal(request?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(request?.url.includes(SESSION.accessToken), false);
  // The body is exactly the three fields the route accepts; the response's
  // extra DTO fields are dropped rather than spread.
  assert.deepEqual(JSON.parse(request?.body ?? "{}"), JOIN_LANE_REQUEST);
  assert.equal(request?.body.includes("/private/path"), false);

  assert.deepEqual(result, {
    ok: true,
    value: {
      laneId: LANE_ID,
      sessionId: SESSION_ID,
      providerId: "generic",
      agentStatus: "idle",
      coordinationState: "active",
    },
  });
});

test("a lane response that is not the lane this build asked for is malformed", async (t) => {
  const unreadable = [
    // A lane for another session.
    { ...JOINED_LANE, sessionId: "99999999-9999-4999-8999-999999999999" },
    // An echo of a different lane id.
    { ...JOINED_LANE, laneId: "99999999-9999-4999-8999-999999999999" },
    // A provider this build does not know.
    { ...JOINED_LANE, providerId: "not-a-provider" },
    // A body with no status at all.
    { ...JOINED_LANE, agentStatus: undefined },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 201, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.joinLane(
      SESSION.accessToken,
      WORKSPACE,
      SESSION_ID,
      JOIN_LANE_REQUEST,
    );
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});

test("a refused join never reads the server's error body", async (t) => {
  const { baseUrl } = await serve(t, () => ({
    status: 403,
    body: { code: "forbidden", message: `submitted ${JOIN_LANE_REQUEST.laneId}` },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.joinLane(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    JOIN_LANE_REQUEST,
  );

  assert.equal(result.ok, false);
  const failure = result.ok ? undefined : result.failure;
  assert.equal(failure?.kind, "forbidden");
  assert.equal(JSON.stringify(failure).includes(JOIN_LANE_REQUEST.laneId), false);
});

test("an unreadable agent-start package is malformed, never half a package", async (t) => {
  const unreadable = [
    // An approved memory whose id is not an id.
    { ...AGENT_START_PACKAGE, approvedMemory: [{ memoryId: 1 }] },
    // A manifest with no entries list: the prompt is readable, the manifest is not.
    { ...AGENT_START_PACKAGE, contextManifest: { approxBytes: 0 } },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 200, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.agentStart(SESSION.accessToken, WORKSPACE, AGENT_START_REQUEST);
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});

test("a retried lane event is accepted twice and stored once", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 201, body: STORED_LANE_EVENT }));
  const client = createApiClient({ baseUrl });

  const first = await client.appendLaneEvent(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    LANE_EVENT,
  );
  const retry = await client.appendLaneEvent(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    LANE_EVENT,
  );

  // A duplicate is not an error: the route answers `201` with the row it already
  // had, so the retry reports the same cursor as the first delivery.
  const value = { laneSequence: 4, recordedAt: "2026-10-27T12:00:01.000Z" };
  assert.deepEqual(first, { ok: true, value });
  assert.deepEqual(retry, first);

  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0]?.body, requests[1]?.body);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(
    requests[0]?.url,
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/events`,
  );
  // The idempotency key is in the body; the token is in the header and nowhere else.
  assert.equal(JSON.parse(requests[0]?.body ?? "{}").eventId, EVENT_ID);
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[0]?.url.includes(SESSION.accessToken), false);
  assert.equal(requests[0]?.body.includes(SESSION.accessToken), false);
});

test("a lane event refusal is typed by status and never echoes the body", async (t) => {
  for (const { status, kind } of [
    { status: 401, kind: "unauthorized" },
    { status: 403, kind: "forbidden" },
  ]) {
    const { baseUrl } = await serve(t, () => ({
      status,
      body: { code: "refused", message: `submitted ${EVENT_ID}` },
    }));
    const client = createApiClient({ baseUrl });

    const result = await client.appendLaneEvent(
      SESSION.accessToken,
      WORKSPACE,
      SESSION_ID,
      LANE_ID,
      LANE_EVENT,
    );

    assert.equal(result.ok, false);
    const failure = result.ok ? undefined : result.failure;
    assert.equal(failure?.kind, kind);
    assert.equal(JSON.stringify(failure).includes(EVENT_ID), false);
    assert.equal(JSON.stringify(failure).includes(SESSION.accessToken), false);
  }
});

test("a lane event answer this build cannot read is malformed, not cast", async (t) => {
  const unreadable = [
    // No cursor: the row was not stored, whatever the status said.
    { ...STORED_LANE_EVENT, laneSequence: undefined },
    // A cursor is a positive integer.
    { ...STORED_LANE_EVENT, laneSequence: 0 },
    // A recorded time that is not an instant.
    { ...STORED_LANE_EVENT, recordedAt: "yesterday" },
    // A row for a different event than the one this delivery sent.
    { ...STORED_LANE_EVENT, eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 201, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.appendLaneEvent(
      SESSION.accessToken,
      WORKSPACE,
      SESSION_ID,
      LANE_ID,
      LANE_EVENT,
    );
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});

test("a lane replay is read from the events route with only the cursor in the query", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({ status: 200, body: LANE_EVENT_PAGE }));
  const client = createApiClient({ baseUrl });

  const result = await client.readLaneEvents(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    1,
  );

  assert.deepEqual(result, { ok: true, value: LANE_EVENT_PAGE });
  assert.equal(requests[0]?.method, "GET");
  assert.equal(
    requests[0]?.url,
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/events?after=1`,
  );
  // The token travels in the header and nowhere else.
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[0]?.url.includes(SESSION.accessToken), false);
  assert.equal(requests[0]?.body, "");
});

test("a replay after a reconnect returns the same last event", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 200, body: LANE_EVENT_PAGE }));
  const client = createApiClient({ baseUrl });

  const first = await client.readLaneEvents(SESSION.accessToken, WORKSPACE, SESSION_ID, LANE_ID, 0);
  const replay = await client.readLaneEvents(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    0,
  );

  assert.deepEqual(replay, first);
  if (!first.ok || !replay.ok) {
    return;
  }
  assert.deepEqual(replay.value.events.at(-1), first.value.events.at(-1));
  assert.equal(replay.value.latest, 2);
  assert.equal(replay.value.caughtUp, true);
});

test("a replay page this build cannot read is malformed, never half a page", async (t) => {
  const unreadable: readonly unknown[] = [
    // No `caughtUp`: the route always answers it.
    { ...LANE_EVENT_PAGE, caughtUp: undefined },
    // `events` is a list.
    { ...LANE_EVENT_PAGE, events: "none" },
    // A cursor is a positive integer.
    { ...LANE_EVENT_PAGE, events: [{ ...LANE_EVENT_PAGE.events[0], laneSequence: 0 }] },
    // A raw provider frame has no field in the record, so it is refused.
    { ...LANE_EVENT_PAGE, events: [{ ...LANE_EVENT_PAGE.events[0], payload: { frame: "raw" } }] },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 200, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.readLaneEvents(
      SESSION.accessToken,
      WORKSPACE,
      SESSION_ID,
      LANE_ID,
      0,
    );
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});

test("the ticket route is called with the token in the header and nothing in the URL", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { ticket: "t", expiresAt: "2026-01-01T00:02:00.000Z" },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.mintRealtimeTicket("access");

  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.value : undefined, {
    ticket: "t",
    expiresAt: "2026-01-01T00:02:00.000Z",
  });
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url, "/v1/realtime/ticket");
  assert.equal(requests[0]?.headers.authorization, "Bearer access");
  // A bearer token in a URL lands in a proxy log, a history record and a Referer.
  assert.equal(requests[0]?.url.includes("access"), false);
  // No body: everything the ticket asserts comes from the authenticated device.
  assert.equal(requests[0]?.body, "");
});

test("a 501 ticket route is unsupported, not malformed", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 501, body: { code: "unsupported" } }));
  const result = await createApiClient({ baseUrl }).mintRealtimeTicket("access");
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.failure.kind, "unsupported");
});

test("a snapshot list is parsed, and its evidence survives the wire", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { snapshots: [SNAPSHOT] },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.readSnapshots(SESSION.accessToken, WORKSPACE, SESSION_ID, LANE_ID);

  assert.equal(result.ok, true);
  const row = result.ok ? result.value[0] : undefined;
  // The three fields the surface needs to tell "applied to my lane" from
  // "applied elsewhere". A client that dropped them would compile and lie.
  assert.equal(row?.appliedLaneId, OTHER_LANE);
  assert.equal(row?.reviewedBy, REVIEWER);
  assert.equal(row?.appliedResult, "ok");

  // The route's own default page size: asking for a number here would be a
  // second clamp that can drift from the server's.
  assert.equal(
    requests[0]?.url,
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/snapshots`,
  );
  assert.equal(requests[0]?.method, "GET");
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[0]?.body, "");
});

test("review and apply are POSTs whose body is the apply record, not a claim", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    body: { snapshot: SNAPSHOT },
  }));
  const client = createApiClient({ baseUrl });

  const reviewed = await client.reviewSnapshot(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    SNAPSHOT_ID,
  );
  const applied = await client.recordSnapshotApply(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    SNAPSHOT_ID,
    { targetLaneId: OTHER_LANE, resultCode: "ok", conflictedPaths: [] },
  );

  assert.equal(reviewed.ok, true);
  assert.equal(applied.ok, true);
  assert.equal(reviewed.ok ? reviewed.value.reviewedBy : undefined, REVIEWER);

  const prefix = `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/snapshots/${SNAPSHOT_ID}`;
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url, `${prefix}/review`);
  // A review names nothing: the reviewer is the authenticated device, and a body
  // that could name one is a body that could approve a snapshot for someone else.
  assert.equal(requests[0]?.body, "");
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);

  assert.equal(requests[1]?.method, "POST");
  assert.equal(requests[1]?.url, `${prefix}/apply`);
  // The body is the record the target lane made, not a claim about the snapshot:
  // the commits and the base are already stored on the row.
  assert.deepEqual(JSON.parse(requests[1]?.body ?? "{}"), {
    targetLaneId: OTHER_LANE,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(requests[1]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[1]?.url.includes(SESSION.accessToken), false);
});

test("publishing a snapshot posts its metadata and parses the stored row", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 201,
    body: { snapshot: SNAPSHOT },
  }));
  const client = createApiClient({ baseUrl });
  const body = {
    snapshotId: SNAPSHOT_ID,
    baseCommit: SNAPSHOT.baseCommit,
    commit: SNAPSHOT.commit,
    tree: SNAPSHOT.tree,
    ref: SNAPSHOT.ref,
    authorId: AUTHOR,
    deviceId: DEVICE,
    idempotencyKey: "idem-1",
    createdAt: SNAPSHOT.createdAt,
  };
  const result = await client.publishSnapshot(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    body,
  );
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.value.snapshotId : undefined, SNAPSHOT_ID);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(
    requests[0]?.url,
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_ID}/lanes/${LANE_ID}/snapshots`,
  );
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.deepEqual(JSON.parse(requests[0]?.body ?? "{}"), body);

  const malformed = await serve(t, () => ({
    status: 200,
    body: { snapshot: { ...SNAPSHOT, state: "unknown" } },
  }));
  const refused = await createApiClient({ baseUrl: malformed.baseUrl }).publishSnapshot(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    body,
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.ok ? undefined : refused.failure.kind, "malformed");
});

test("a snapshot body this build cannot read is malformed, never a row without its evidence", async (t) => {
  const unreadable: readonly unknown[] = [
    // The evidence is required, not optional: an omitted field is a row whose
    // reader cannot answer the question the field exists for.
    { snapshots: [{ ...SNAPSHOT, appliedResult: undefined }] },
    // A state this build does not know.
    { snapshots: [{ ...SNAPSHOT, state: "published-ish" }] },
    // `snapshots` is a list.
    { snapshots: "none" },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 200, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.readSnapshots(SESSION.accessToken, WORKSPACE, SESSION_ID, LANE_ID);
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});

test("a refused snapshot verb is typed by status and echoes nothing", async (t) => {
  // Reviewing one's own snapshot: the server's answer is `forbidden`, and the
  // client must not read the body that says so.
  const { baseUrl } = await serve(t, () => ({
    status: 403,
    body: { code: "forbidden", message: `snapshot ${SNAPSHOT_ID}` },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.reviewSnapshot(
    SESSION.accessToken,
    WORKSPACE,
    SESSION_ID,
    LANE_ID,
    SNAPSHOT_ID,
  );

  assert.equal(result.ok, false);
  const failure = result.ok ? undefined : result.failure;
  assert.equal(failure?.kind, "forbidden");
  assert.equal(JSON.stringify(failure).includes(SNAPSHOT_ID), false);
  assert.equal(JSON.stringify(failure).includes(SESSION.accessToken), false);
});

test("the repository read addresses the route by the tenant id and keeps the identity fields", async (t) => {
  const { baseUrl, requests } = await serve(t, () => ({
    status: 200,
    // The route's DTO: the identity plus the provenance the confirmation route
    // recorded. The lane-start check reads the identity; the provenance is the
    // server's clock and a user id, and this client draws neither.
    body: {
      repository: {
        remoteUrl: "github.com/acme/api",
        defaultBranch: "main",
        confirmedAt: "2026-11-01T10:00:00.000Z",
        confirmedBy: REVIEWER,
        confirmedHead: LANE_WORKTREE.baseCommit,
      },
    },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.readWorkspaceRepository(SESSION.accessToken, WORKSPACE);

  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.value : undefined, {
    repository: { remoteUrl: "github.com/acme/api", defaultBranch: "main" },
  });
  assert.equal(requests[0]?.method, "GET");
  assert.equal(requests[0]?.url, `/v1/workspaces/${WORKSPACE}/repository`);
  assert.equal(requests[0]?.headers.authorization, `Bearer ${SESSION.accessToken}`);
  assert.equal(requests[0]?.body, "");
  assert.equal(requests[0]?.url.includes(SESSION.accessToken), false);
});

test("a workspace with no linked repository answers null, and null is not a failure", async (t) => {
  const { baseUrl } = await serve(t, () => ({ status: 200, body: { repository: null } }));
  const client = createApiClient({ baseUrl });

  const result = await client.readWorkspaceRepository(SESSION.accessToken, WORKSPACE);

  // `null` is the route's honest "nothing is linked" — the lane-start check
  // refuses on it, and a client that turned it into a failure would say
  // "could not read" where the truth is "there is nothing to read".
  assert.deepEqual(result, { ok: true, value: { repository: null } });
});

test("a raw remote url on the wire is malformed, never a value to compare", async (t) => {
  // The schema's rule, kept at the client edge too: only the canonical form
  // exists in this system, and a server echoing a raw — possibly
  // credential-bearing — remote must not reach a comparison that would treat
  // it as an identity.
  const { baseUrl } = await serve(t, () => ({
    status: 200,
    body: {
      repository: { remoteUrl: "https://acme:***@github.com/acme/api.git", defaultBranch: "main" },
    },
  }));
  const client = createApiClient({ baseUrl });

  const result = await client.readWorkspaceRepository(SESSION.accessToken, WORKSPACE);

  assert.equal(result.ok, false);
  const failure = result.ok ? undefined : result.failure;
  assert.equal(failure?.kind, "malformed");
  // The refused value does not travel: no credential, no raw remote.
  assert.equal(JSON.stringify(failure).includes("github.com"), false);
});

test("a repository body this build cannot read is malformed", async (t) => {
  const unreadable: readonly unknown[] = [
    // The wrapper is the answer: a body with no `repository` key says nothing
    // about this workspace's link.
    {},
    // A link missing its branch is a link this check cannot describe.
    { repository: { remoteUrl: "github.com/acme/api" } },
    // A non-canonical remote, schema-refused wherever it appears.
    { repository: { remoteUrl: "https://github.com/acme/api", defaultBranch: "main" } },
    // `repository` is null or a link, not a list of candidates.
    { repository: [{ remoteUrl: "github.com/acme/api", defaultBranch: "main" }] },
  ];

  for (const body of unreadable) {
    const { baseUrl } = await serve(t, () => ({ status: 200, body }));
    const client = createApiClient({ baseUrl });

    const result = await client.readWorkspaceRepository(SESSION.accessToken, WORKSPACE);
    assert.equal(result.ok ? undefined : result.failure.kind, "malformed");
  }
});
