/// <reference types="node" />
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import test, { type TestContext } from "node:test";
import { type ApiResult, createApiClient } from "../src/session/api-client.ts";
import { createControlPlaneReader } from "../src/session/control-plane.ts";
import {
  deriveMissionControl,
  type MissionControlSnapshot,
} from "../src/session/mission-control.ts";

/**
 * The control-plane reader, against a real HTTP server.
 *
 * A stubbed client would prove that the reader calls the client; a real server
 * proves what it asks for and what it does with the answer — which paths, in
 * which order, and which bodies become the surface. The shapes below are the
 * ones the routes actually serve (the DTO builders in `apps/api/src/server.ts`),
 * because a fixture typed by the same hand that wrote the reader would agree
 * with it whatever the server does.
 */

type Recorded = {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
};

const WORKSPACE = "44444444-4444-4444-8444-444444444444";
const USER = "22222222-2222-4222-8222-222222222222";
const OTHER_USER = "33333333-3333-4333-8333-333333333333";
const OWNER = "11111111-1111-4111-8111-111111111111";
const SESSION_OLD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const SESSION_NEW = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const SESSION_CLOSED = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const LANE_A = "dddddddd-dddd-4ddd-8ddd-ddddddddddd4";
const LANE_B = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = "access-token-value";

/** The reader's clock, frozen so the surface is reproducible. */
const AT = "2026-10-24T15:00:00.000Z";

/** A private payload planted in the activity log. It must never be painted. */
const PAYLOAD_SENTINEL = "PRIVATE_TRANSCRIPT_SENTINEL";

/** One workspace's sessions: two open, one closed and newest of all. */
const sessionsBody = (): unknown => ({
  sessions: [
    {
      sessionId: SESSION_CLOSED,
      workspaceId: WORKSPACE,
      goal: "Closed session",
      baseCommit: BASE_COMMIT,
      state: "closed",
      createdBy: OWNER,
      createdAt: "2026-10-24T13:00:00.000Z",
      closedAt: "2026-10-24T14:00:00.000Z",
    },
    {
      sessionId: SESSION_OLD,
      workspaceId: WORKSPACE,
      goal: "Older open session",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: OWNER,
      createdAt: "2026-10-24T10:00:00.000Z",
    },
    {
      sessionId: SESSION_NEW,
      workspaceId: WORKSPACE,
      goal: "Newest open session",
      baseCommit: BASE_COMMIT,
      state: "open",
      createdBy: OWNER,
      createdAt: "2026-10-24T12:00:00.000Z",
    },
  ],
});

/** The session view: the session and its participants, removed ones included. */
const sessionViewBody = (removedUser?: string): unknown => ({
  session: {
    sessionId: SESSION_NEW,
    workspaceId: WORKSPACE,
    goal: "Newest open session",
    baseCommit: BASE_COMMIT,
    state: "open",
    createdBy: OWNER,
    createdAt: "2026-10-24T12:00:00.000Z",
  },
  participants: [
    { userId: OWNER, role: "owner", joinedAt: "2026-10-24T12:00:01.000Z" },
    {
      userId: USER,
      role: "editor",
      joinedAt: "2026-10-24T12:00:02.000Z",
      ...(removedUser === USER ? { removedAt: "2026-10-24T13:00:00.000Z" } : {}),
    },
    ...(removedUser === OTHER_USER
      ? [
          {
            userId: OTHER_USER,
            role: "viewer",
            joinedAt: "2026-10-24T12:00:03.000Z",
            removedAt: "2026-10-24T13:00:00.000Z",
          },
        ]
      : []),
  ],
});

const lanesBody = (): unknown => ({
  lanes: [
    {
      laneId: LANE_A,
      sessionId: SESSION_NEW,
      actorId: USER,
      providerId: "claude-code",
      capabilities: ["read", "write"],
      agentStatus: "working",
      coordinationState: "active",
      joinedAt: "2026-10-24T12:30:00.000Z",
    },
  ],
});

/** Two lanes in the one session, so a test can count one replay read each. */
const twoLanesBody = (): unknown => ({
  lanes: [
    {
      laneId: LANE_A,
      sessionId: SESSION_NEW,
      actorId: USER,
      providerId: "claude-code",
      capabilities: ["read", "write"],
      agentStatus: "working",
      coordinationState: "active",
      joinedAt: "2026-10-24T12:30:00.000Z",
    },
    {
      laneId: LANE_B,
      sessionId: SESSION_NEW,
      actorId: OTHER_USER,
      providerId: "opencode",
      agentStatus: "idle",
      coordinationState: "active",
      joinedAt: "2026-10-24T12:31:00.000Z",
    },
  ],
});

const planBody = (): unknown => ({
  steps: [
    {
      stepId: "55555555-5555-4555-8555-555555555555",
      sessionId: SESSION_NEW,
      ordinal: 1,
      title: "Write the surface",
      state: "pending",
      version: 1,
    },
    {
      stepId: "66666666-6666-4666-8666-666666666666",
      sessionId: SESSION_NEW,
      ordinal: 2,
      title: "Prove it",
      state: "pending",
      version: 1,
      laneId: LANE_A,
    },
  ],
  dependencies: [
    {
      stepId: "66666666-6666-4666-8666-666666666666",
      dependsOnStepId: "55555555-5555-4555-8555-555555555555",
    },
  ],
});

const activityBody = (): unknown => ({
  events: [
    {
      eventId: "77777777-7777-4777-8777-777777777777",
      actorId: OWNER,
      type: "session.create",
      schemaVersion: 1,
      workspaceSequence: 1,
      // The worst case: a producer that recorded an agent transcript.
      payload: { transcript: PAYLOAD_SENTINEL, source: PAYLOAD_SENTINEL, prompt: PAYLOAD_SENTINEL },
      occurredAt: "2026-10-24T12:00:00.000Z",
      recordedAt: "2026-10-24T12:00:00.000Z",
      sessionId: SESSION_NEW,
      sessionSequence: 1,
    },
  ],
  nextCursor: 1,
  latest: 1,
  caughtUp: true,
});

const commentsBody = (): unknown => ({
  comments: [
    {
      commentId: "88888888-8888-4888-8888-888888888888",
      sessionId: SESSION_NEW,
      anchor: { kind: "path", path: "src/session/mission-control.ts", commit: BASE_COMMIT },
      anchorState: "anchored",
      body: "this reads well",
      createdBy: OTHER_USER,
      createdAt: "2026-10-24T12:45:00.000Z",
    },
  ],
});

const presenceBody = (): unknown => ({
  presence: [
    {
      userId: OTHER_USER,
      seenAt: "2026-10-24T14:59:00.000Z",
      expiresAt: "2026-10-24T15:00:30.000Z",
      sessionId: SESSION_NEW,
      path: "src/session/mission-control.ts",
    },
  ],
});

/** The lane replay route, as the reader asks for it: from the start, no cursor. */
const laneEventPath = (laneId: string): string =>
  `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes/${laneId}/events`;

const REPLAY_AT = "2026-10-24T14:58:00.000Z";

/** One stored lane event, as the replay route serves it: the envelope plus the server's two facts. */
const storedEvent = (
  laneSequence: number,
  type: "session_started" | "session_finished",
  agentState: "running" | "completed",
) => ({
  eventId: `99999999-9999-4999-8999-${String(laneSequence).padStart(12, "0")}`,
  runId: "abababab-abab-4bab-8bab-abababababab",
  runSequence: laneSequence,
  laneSequence,
  type,
  agentState,
  occurredAt: REPLAY_AT,
  recordedAt: REPLAY_AT,
});

/** One lane's replay page, caught up, in ascending cursor order. */
const replayBody = (events: readonly ReturnType<typeof storedEvent>[]): unknown => {
  const cursor = events.at(-1)?.laneSequence ?? 0;
  return { events, nextCursor: cursor, latest: cursor, caughtUp: true };
};

/** The body every route serves when the test has not said otherwise. */
const defaultRoutes = (removedUser?: string): Record<string, unknown> => ({
  [`/v1/workspaces/${WORKSPACE}/sessions`]: sessionsBody(),
  [`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}`]: sessionViewBody(removedUser),
  [`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`]: lanesBody(),
  [`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/plan`]: planBody(),
  [`/v1/workspaces/${WORKSPACE}/activity`]: activityBody(),
  [`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/comments`]: commentsBody(),
  [`/v1/workspaces/${WORKSPACE}/presence`]: presenceBody(),
  [laneEventPath(LANE_A)]: replayBody([storedEvent(1, "session_started", "running")]),
});

/**
 * A server that answers from a route table.
 *
 * A route is keyed by pathname; the query string is part of the recorded URL
 * but not of the lookup, because two of the six reads carry one. A route
 * mapped to a number answers with that status and an empty body — the statuses
 * the reader acts on are 404 (absent), 401 and 403 (dead credential). The
 * requests are recorded so a test can assert on the paths and on where the
 * token is and is not.
 */
const serve = async (
  t: TestContext,
  routes: Record<string, unknown>,
): Promise<{ baseUrl: string; requests: Recorded[] }> => {
  const requests: Recorded[] = [];
  const server: Server = createServer((request, response) => {
    const recorded: Recorded = {
      method: request.method ?? "GET",
      url: request.url ?? "",
      headers: request.headers,
    };
    requests.push(recorded);
    const pathname = recorded.url.split("?")[0] ?? "";
    const route = routes[pathname];
    // A route may be a function of the request's URL, for an answer that depends
    // on the cursor it was asked with.
    const answered =
      typeof route === "function" ? (route as (url: string) => unknown)(recorded.url) : route;
    if (answered === undefined) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ code: "not_found" }));
      return;
    }
    if (typeof answered === "number") {
      response.writeHead(answered, { "content-type": "application/json" });
      response.end(JSON.stringify({ code: "refused" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(answered));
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

/**
 * A reader pointed at a served workspace, with the request the shell makes.
 *
 * The real client is used, not a stub: the point is what goes on the wire and
 * what the reader does with the answer.
 */
const read = async (
  t: TestContext,
  routes: Record<string, unknown>,
): Promise<{ snapshot: ApiResult<MissionControlSnapshot>; requests: Recorded[] }> => {
  const { baseUrl, requests } = await serve(t, routes);
  const reader = createControlPlaneReader(createApiClient({ baseUrl }));
  const result = await reader.read({
    accessToken: TOKEN,
    workspaceId: WORKSPACE,
    userId: USER,
    access: "editor",
    at: AT,
  });
  return { snapshot: result, requests };
};

/** The presented row for one lane, so a test can assert on what the surface shows. */
const laneRow = (snapshot: MissionControlSnapshot, laneId: string) =>
  deriveMissionControl(snapshot)
    .sections.find((section) => section.id === "lanes")
    ?.rows.find((row) => row.id === `lane:${laneId}`);

test("the reader asks for the list first, then the six bodies of the chosen session", async (t) => {
  const { snapshot, requests } = await read(t, defaultRoutes());

  assert.equal(snapshot.ok, true);
  assert.deepEqual(
    requests.map((request) => request.url),
    [
      `/v1/workspaces/${WORKSPACE}/sessions`,
      `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}`,
      `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`,
      `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/plan`,
      `/v1/workspaces/${WORKSPACE}/activity?after=0`,
      `/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/comments?includeResolved=true`,
      `/v1/workspaces/${WORKSPACE}/presence?sessionId=${SESSION_NEW}`,
      // The lane ids are only known after the lanes read, so the replay is one
      // more round trip, after the five.
      `${laneEventPath(LANE_A)}?after=0`,
    ],
  );
});

test("the chosen session is the newest open one, and the surface names it", async (t) => {
  const { snapshot } = await read(t, defaultRoutes());

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  // The closed session is newest of all and is not chosen; the older open one
  // is not either.
  assert.equal(snapshot.value.session?.goal, "Newest open session");
  assert.equal(snapshot.value.session?.state, "open");
  const presentation = deriveMissionControl(snapshot.value);
  assert.match(presentation.subtitle, new RegExp(SESSION_NEW.slice(0, 8)));
  // Two participants, one of them live, and the plan read in ordinal order.
  assert.equal(
    presentation.sections.find((section) => section.id === "people")?.title,
    "People (2, 1 here now)",
  );
  assert.equal(
    presentation.sections.find((section) => section.id === "plan")?.rows[0]?.label,
    "1. Write the surface — pending",
  );
  // The dependency edge is folded onto the step it belongs to.
  const second = presentation.sections.find((section) => section.id === "plan")?.rows[1];
  assert.match(second?.description ?? "", /1 dependency/);
  assert.equal(presentation.nextAction.id, "start-next-step");
});

test("a private activity payload never reaches the snapshot, let alone the surface", async (t) => {
  const { snapshot } = await read(t, defaultRoutes());

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  const event = snapshot.value.activity[0];
  assert.equal(event?.type, "session.create");
  assert.deepEqual(Object.keys(event ?? {}).sort(), ["actorId", "at", "sequence", "type"]);
  const texts = [
    snapshot.value.session?.goal ?? "",
    ...snapshot.value.comments.map((comment) => comment.body),
  ].join("\n");
  const painted = deriveMissionControl(snapshot.value);
  const rendered = [painted.title, painted.subtitle, painted.nextAction.text]
    .concat(
      painted.sections.flatMap((section) => [
        section.title,
        ...section.rows.flatMap((row) => [row.label, row.description, row.tooltip]),
      ]),
    )
    .join("\n");
  assert.equal(texts.includes(PAYLOAD_SENTINEL), false);
  assert.equal(rendered.includes(PAYLOAD_SENTINEL), false);
});

test("a workspace with no open session reads nothing else and says so", async (t) => {
  const routes: Record<string, unknown> = {
    [`/v1/workspaces/${WORKSPACE}/sessions`]: {
      sessions: [
        {
          sessionId: SESSION_CLOSED,
          workspaceId: WORKSPACE,
          goal: "Closed session",
          baseCommit: BASE_COMMIT,
          state: "closed",
          createdBy: OWNER,
          createdAt: "2026-10-24T13:00:00.000Z",
          closedAt: "2026-10-24T14:00:00.000Z",
        },
      ],
    },
  };
  const { snapshot, requests } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  assert.equal(snapshot.value.session, undefined);
  assert.equal(snapshot.value.connection, "live");
  assert.equal(deriveMissionControl(snapshot.value).nextAction.id, "no-session");
  // The list was the only request: there is no session for the other six to
  // be about.
  assert.equal(requests.length, 1);
});

test("a session that vanishes between the list and the read is no session", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}`] = 404;
  const { snapshot, requests } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  assert.equal(snapshot.value.session, undefined);
  assert.equal(deriveMissionControl(snapshot.value).nextAction.id, "no-session");
  // The five section reads were never fired.
  assert.equal(requests.length, 2);
});

test("a section the server does not have is an empty section, not a failure", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`] = 404;
  const { snapshot } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  assert.equal(snapshot.value.session?.goal, "Newest open session");
  assert.deepEqual(snapshot.value.lanes, []);
  // The rest of the surface is intact.
  assert.equal(snapshot.value.plan.length, 2);
});

test("a refused credential is a failure the caller signs out on, and it carries no token", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions`] = 401;
  const { snapshot } = await read(t, routes);

  assert.equal(snapshot.ok, false);
  if (snapshot.ok) {
    return;
  }
  assert.equal(snapshot.failure.kind, "unauthorized");
  assert.equal(JSON.stringify(snapshot.failure).includes(TOKEN), false);
});

test("a membership the server no longer honours is a failure, not a surface", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`] = 403;
  const { snapshot } = await read(t, routes);

  assert.equal(snapshot.ok, false);
  if (snapshot.ok) {
    return;
  }
  assert.equal(snapshot.failure.kind, "forbidden");
});

test("a body this build cannot read is malformed, not a half-filled surface", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`] = {
    lanes: [
      {
        laneId: LANE_A,
        actorId: USER,
        providerId: "x",
        agentStatus: "daydreaming",
        coordinationState: "active",
      },
    ],
  };
  const { snapshot } = await read(t, routes);

  assert.equal(snapshot.ok, false);
  if (snapshot.ok) {
    return;
  }
  assert.equal(snapshot.failure.kind, "malformed");
});

test("this editor's own removed participant row is revoked access", async (t) => {
  const { snapshot } = await read(t, defaultRoutes(USER));

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  assert.equal(snapshot.value.access, "revoked");
  assert.equal(deriveMissionControl(snapshot.value).nextAction.id, "access-revoked");
  // The removed participant is not counted among the people — one participant
  // remains, and the live lease in the room belongs to somebody else.
  assert.equal(
    deriveMissionControl(snapshot.value).sections.find((section) => section.id === "people")?.title,
    "People (1, 1 here now)",
  );
});

test("a removed somebody else leaves this editor's access alone", async (t) => {
  const { snapshot } = await read(t, defaultRoutes(OTHER_USER));

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  assert.equal(snapshot.value.access, "editor");
});

test("the token travels in the header and nowhere else, on every read", async (t) => {
  const { requests } = await read(t, defaultRoutes());

  assert.ok(requests.length > 0, "no requests were recorded");
  for (const request of requests) {
    assert.equal(request.headers.authorization, `Bearer ${TOKEN}`, `no header on ${request.url}`);
    assert.equal(request.url.includes(TOKEN), false, `token in the path of ${request.url}`);
  }
});

test("an unreachable server is a failure, not an empty surface", async () => {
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

  const reader = createControlPlaneReader(
    createApiClient({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 2_000 }),
  );
  const result = await reader.read({
    accessToken: TOKEN,
    workspaceId: WORKSPACE,
    userId: USER,
    access: "editor",
    at: AT,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.failure.kind, "unavailable");
  }
});

test("a session list this build cannot order is malformed, not a guess", async (t) => {
  const { snapshot } = await read(t, {
    [`/v1/workspaces/${WORKSPACE}/sessions`]: {
      sessions: [{ sessionId: SESSION_NEW, state: "open" }],
    },
  });

  assert.equal(snapshot.ok, false);
  if (!snapshot.ok) {
    assert.equal(snapshot.failure.kind, "malformed");
  }
});

test("a lane's row carries the four facts of its last durable event", async (t) => {
  const { snapshot } = await read(t, defaultRoutes());

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  const row = laneRow(snapshot.value, LANE_A);
  assert.deepEqual(row?.lastEvent, {
    type: "session_started",
    agentState: "running",
    occurredAt: REPLAY_AT,
    laneSequence: 1,
  });
  // Four facts and no more: the page's detail and changed paths do not ride along.
  assert.deepEqual(Object.keys(row?.lastEvent ?? {}).sort(), [
    "agentState",
    "laneSequence",
    "occurredAt",
    "type",
  ]);
});

test("a replay after reconnect reproduces the same lane row", async (t) => {
  // Two reads, two servers, the same served page: the row is a function of the
  // page, not of anything the first read remembered.
  const first = await read(t, defaultRoutes());
  const second = await read(t, defaultRoutes());

  assert.equal(first.snapshot.ok, true);
  assert.equal(second.snapshot.ok, true);
  if (!first.snapshot.ok || !second.snapshot.ok) {
    return;
  }
  // Spelled out rather than implied: the row has an event at all.
  assert.equal(laneRow(first.snapshot.value, LANE_A)?.lastEvent?.laneSequence, 1);
  assert.deepEqual(laneRow(second.snapshot.value, LANE_A), laneRow(first.snapshot.value, LANE_A));
});

test("a lane whose replay is gone still shows, with no event and no failure", async (t) => {
  const routes = defaultRoutes();
  routes[laneEventPath(LANE_A)] = 404;
  const { snapshot } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  const row = laneRow(snapshot.value, LANE_A);
  assert.ok(row, "the lane row vanished with its replay");
  assert.equal(row.lastEvent, undefined);
  // Everything the lanes read said is still on the row: only the event is absent.
  assert.equal(snapshot.value.lanes[0]?.providerId, "claude-code");
  assert.equal(snapshot.value.lanes[0]?.agentStatus, "working");
});

test("a lane whose replay cannot be read fails the read, like its sibling sections", async (t) => {
  const routes = defaultRoutes();
  routes[laneEventPath(LANE_A)] = 500;
  const { snapshot } = await read(t, routes);

  // The same rule the five section reads follow (a 404 is absent, anything else
  // is a failure): a broken replay is not silently dropped to "no event", which
  // would paint an unknown last event as a lane that has never reported one.
  assert.equal(snapshot.ok, false);
  if (snapshot.ok) {
    return;
  }
  assert.equal(snapshot.failure.kind, "unavailable");

  // A `forbidden` replay is the same answer for the same reason: the credential
  // may read the session but not this lane, and that is not an absent lane.
  const refused = await read(t, { ...defaultRoutes(), [laneEventPath(LANE_A)]: 403 });
  assert.equal(refused.snapshot.ok, false);
  if (!refused.snapshot.ok) {
    assert.equal(refused.snapshot.failure.kind, "forbidden");
  }
});

test("two lanes ask for exactly two replays, from the start of each lane", async (t) => {
  const routes = defaultRoutes();
  routes[`/v1/workspaces/${WORKSPACE}/sessions/${SESSION_NEW}/lanes`] = twoLanesBody();
  // Two lanes, two different pages: A has finished its run, B has just started.
  routes[laneEventPath(LANE_A)] = replayBody([
    storedEvent(1, "session_started", "running"),
    storedEvent(2, "session_finished", "completed"),
  ]);
  routes[laneEventPath(LANE_B)] = replayBody([storedEvent(1, "session_started", "running")]);
  const { snapshot, requests } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  const replays = requests.filter((request) => request.url.includes("/events"));
  assert.equal(replays.length, 2);
  assert.deepEqual(
    replays.map((request) => request.url).sort(),
    [`${laneEventPath(LANE_A)}?after=0`, `${laneEventPath(LANE_B)}?after=0`].sort(),
  );
  for (const request of replays) {
    const query = new URL(request.url, "http://127.0.0.1").searchParams;
    assert.equal(query.get("after"), "0");
    // No page size is chosen here: the route's own default is the server's
    // clamp (`LANE_EVENT_PAGE_LIMIT`), so this build never types a number that
    // could drift from the one the server enforces.
    assert.equal(query.get("limit"), null);
  }
  // Each lane reads its own page, not the other lane's.
  assert.equal(laneRow(snapshot.value, LANE_A)?.lastEvent?.laneSequence, 2);
  assert.equal(laneRow(snapshot.value, LANE_B)?.lastEvent?.laneSequence, 1);
});

test("a lane longer than one page reads its tail, so a long run still shows its ending", async (t) => {
  // The wire paints nothing for a page that is not caught up, so a run with more
  // events than one page would show NO event at exactly the moment a person is
  // watching for the ending. One bounded re-read at the lane's own cursor fixes
  // that; it is not a loop, and the cursor is the server's, not a clamp of ours.
  const routes = defaultRoutes();
  routes[laneEventPath(LANE_A)] = (url: string) => {
    const after = Number(new URL(url, "http://127.0.0.1").searchParams.get("after") ?? "0");
    if (after === 0) {
      // The first page of a long lane: two events, and 898 more behind them.
      return {
        events: [
          storedEvent(1, "session_started", "running"),
          storedEvent(2, "session_started", "running"),
        ],
        nextCursor: 2,
        latest: 900,
        caughtUp: false,
      };
    }
    // The tail: the last event alone, which is caught up by construction.
    return {
      events: [storedEvent(900, "session_finished", "completed")],
      nextCursor: 900,
      latest: 900,
      caughtUp: true,
    };
  };
  const { snapshot, requests } = await read(t, routes);

  assert.equal(snapshot.ok, true);
  if (!snapshot.ok) {
    return;
  }
  const replays = requests.filter((request) => request.url.includes("/events"));
  assert.deepEqual(
    replays.map((request) => request.url),
    [`${laneEventPath(LANE_A)}?after=0`, `${laneEventPath(LANE_A)}?after=899`],
  );
  const row = laneRow(snapshot.value, LANE_A);
  assert.equal(row?.lastEvent?.laneSequence, 900);
  assert.equal(row?.lastEvent?.type, "session_finished");
  assert.equal(row?.ending, "completed");
});
