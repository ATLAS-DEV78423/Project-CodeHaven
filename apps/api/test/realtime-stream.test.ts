import assert from "node:assert/strict";

process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import test, { type TestContext } from "node:test";
import type { LaneId, SessionId, UserId, WorkspaceId, WorkspaceRole } from "@codehaven/contracts";
import {
  createMemoryMembershipPort,
  createMemoryTokenPort,
  membershipKey,
} from "../src/adapters/memory.ts";
import { createMemoryActivityPort } from "../src/adapters/memory-activity.ts";
import { createMemoryAuditPort } from "../src/adapters/memory-invitations.ts";
import { createMemoryLaneEventsPort } from "../src/adapters/memory-lane-events.ts";
import { createMemoryPlanPort } from "../src/adapters/memory-plan.ts";
import { createMemoryLanePort, createMemorySessionPort } from "../src/adapters/memory-sessions.ts";
import type { LaneAgentStatus } from "../src/ports.ts";
import { createApiServer } from "../src/server.ts";

const OWNER = "11111111-1111-4111-8111-111111111111" as UserId;
const VIEWER = "22222222-2222-4222-8222-222222222222" as UserId;
const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
const OTHER_WORKSPACE = "66666666-6666-4666-8666-666666666666" as WorkspaceId;
const SESSION = "77777777-7777-4777-8777-777777777777" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;
const START = "2026-01-01T00:00:00.000Z";
const SECRET = "a-test-secret-that-is-long-enough-to-sign-with";

/**
 * The recheck interval IS the guarantee: ADR-0003's deferred clause says a
 * removed member stops receiving "within the configured short refresh boundary".
 * The test sets the boundary to 30 ms so it can assert the close rather than wait
 * for it.
 */
const CONFIG = { pollMs: 15, recheckMs: 30, heartbeatMs: 10_000 };

const FORBIDDEN = { code: "forbidden", message: "the actor is not allowed to perform this action" };
const UNAUTHORIZED = { code: "unauthorized", message: "authentication is required" };

type JsonResponse = { readonly status: number; readonly body: unknown };

const readJson = (response: Response): Promise<JsonResponse> =>
  response.json().then((body: unknown) => ({ status: response.status, body }));

const post = (url: string, body: unknown, token?: string): Promise<JsonResponse> => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  return fetch(url, { method: "POST", headers, body: JSON.stringify(body) }).then(readJson);
};

const asObject = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === "object" && value !== null);
  return value as Record<string, unknown>;
};

type MemoryLanes = ReturnType<typeof createMemoryLanePort>;

/** One idle lane in WORKSPACE, which the lane-event port requires to exist. */
const saveLane = (lanes: MemoryLanes): Promise<boolean> =>
  lanes.saveLane({
    laneId: LANE,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    actorId: OWNER,
    providerId: "opencode",
    capabilities: {
      structuredEvents: true,
      approvals: true,
      cancellation: true,
      resume: false,
      hooks: false,
      modelSelection: true,
      transcriptExport: true,
      localOnly: true,
      memoryContext: true,
      structuredMemoryProposals: false,
    },
    agentStatus: "idle",
    coordinationState: "active",
    joinedAt: START,
  });

type Api = {
  readonly baseUrl: string;
  readonly activity: ReturnType<typeof createMemoryActivityPort>;
  readonly memberships: ReturnType<typeof createMemoryMembershipPort>;
  readonly signInAs: (userId: UserId, role: WorkspaceRole) => Promise<string>;
  readonly ticketFor: (token: string) => Promise<string>;
  readonly seedEvent: (sequence: number) => Promise<void>;
  /** Append one valid envelope through the lane port, as a producer would. */
  readonly seedLaneEvent: (sequence: number, agentStatus: LaneAgentStatus) => Promise<void>;
};

const startApi = async (
  t: TestContext,
  options?: {
    readonly withSecret?: boolean;
    readonly withSessions?: boolean;
    readonly withLaneEvents?: boolean;
  },
): Promise<Api> => {
  const memberships = createMemoryMembershipPort();
  const devices = createMemoryTokenPort({ memberships: memberships.memberships });
  const sessions = createMemorySessionPort();
  const lanes = createMemoryLanePort();
  const plan = createMemoryPlanPort();
  const activity = createMemoryActivityPort();
  const audit = createMemoryAuditPort();
  // The lane port stamps `recordedAt` from its own clock, and the stream's
  // watermark is wall-clock time, so this one must be real rather than the
  // fixed `now` the ticket route uses.
  const laneEvents = createMemoryLaneEventsPort({ lanes, now: () => new Date() });
  let counter = 0;

  if (options?.withLaneEvents === true) {
    await saveLane(lanes);
  }

  const server = createApiServer({
    ports: { devices, memberships },
    ...(options?.withSessions === false
      ? {}
      : { sessionPorts: { sessions, lanes, plan, activity, memberships, audit } }),
    ...(options?.withLaneEvents === true
      ? { laneEventPorts: { laneEvents, sessions, lanes, memberships } }
      : {}),
    ...(options?.withSecret === false ? {} : { realtimeSecret: SECRET }),
    realtimeStreamConfig: CONFIG,
    now: () => new Date(START),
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

  const ticketFor = async (token: string): Promise<string> => {
    const result = await post(`${baseUrl}/v1/realtime/ticket`, {}, token);
    assert.equal(result.status, 200, "the ticket route must mint");
    const body = asObject(result.body);
    assert.ok(typeof body.ticket === "string");
    return body.ticket;
  };

  const seedEvent = async (sequence: number): Promise<void> => {
    const result = await activity.append({
      outboxId: `00000000-0000-4000-9000-${String(sequence).padStart(12, "0")}`,
      eventId: `eeeeeeee-eeee-4eee-8eee-${String(sequence).padStart(12, "0")}`,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      actorId: OWNER,
      type: "intent.published",
      schemaVersion: 1,
      sessionSequence: sequence,
      payload: { goal: `step ${sequence}` },
      occurredAt: START,
    });
    assert.equal(result.status, "appended");
  };

  const seedLaneEvent = async (sequence: number, agentStatus: LaneAgentStatus): Promise<void> => {
    const result = await laneEvents.append({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      envelope: {
        eventId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(sequence).padStart(12, "0")}` as never,
        runId: `bbbbbbbb-bbbb-4bbb-8bbb-bbbb${String(sequence).padStart(12, "0")}` as never,
        runSequence: sequence,
        type: "session_started",
        agentState: "running",
        occurredAt: START,
      },
      agentStatus,
    });
    assert.equal(result?.status, "appended");
  };

  return { baseUrl, activity, memberships, signInAs, ticketFor, seedEvent, seedLaneEvent };
};

type Stream = {
  readonly frames: string[];
  readonly status: number;
  /** Resolves when the server ends the stream. */
  readonly ended: Promise<void>;
  readonly close: () => void;
};

/**
 * Open an SSE stream and collect frames as they arrive.
 *
 * A frame is everything between two blank lines, so `data:` and `id:` lines stay
 * together — which is what makes the assertions readable.
 */
const openStream = async (url: string, headers: Record<string, string> = {}): Promise<Stream> => {
  const controller = new AbortController();
  const response = await fetch(url, { headers, signal: controller.signal });
  const status = response.status;
  const frames: string[] = [];
  const body = response.body;
  assert.ok(body, "an SSE response must have a body");

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const ended = (async (): Promise<void> => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          frames.push(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // Aborted by the test, which is a normal end.
    }
  })();

  return { frames, status, ended, close: () => controller.abort() };
};

/** Poll until `predicate` holds, or fail with what was actually received. */
const waitFor = async (
  stream: Stream,
  predicate: (frames: readonly string[]) => boolean,
  label: string,
  timeoutMs = 2000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate(stream.frames)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`${label}: saw ${JSON.stringify(stream.frames)}`);
};

/** Fail rather than hang: a stream that never ends is a bug, not a slow test. */
const withTimeout = async (work: Promise<void>, ms: number, label: string): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not happen within ${ms}ms`)), ms);
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

const eventFrames = (frames: readonly string[]): string[] =>
  frames.filter((frame) => frame.includes("event: activity"));

test("a subscribed client receives the events it asked for", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);
  await api.seedEvent(1);

  const stream = await openStream(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`,
  );
  t.after(() => stream.close());

  assert.equal(stream.status, 200);
  await waitFor(stream, (frames) => eventFrames(frames).length === 1, "one activity event");

  const frame = eventFrames(stream.frames)[0];
  assert.ok(frame);
  // `id:` is what lets a reconnect resume instead of repeat.
  assert.match(frame, /id: 1/);
  const data = frame.split("data: ")[1];
  assert.ok(data);
  const event = asObject(JSON.parse(data));
  assert.equal(event.workspaceSequence, 1);
  assert.equal(event.type, "intent.published");
  assert.equal(event.sessionSequence, 1);
});

test("the backlog is delivered immediately, not on the first tick", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);
  await api.seedEvent(1);
  await api.seedEvent(2);

  const stream = await openStream(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}&after=1`,
  );
  t.after(() => stream.close());

  // `after=1` means the client already has event 1; only event 2 is new.
  await waitFor(stream, (frames) => eventFrames(frames).length === 1, "the resumed event");
  const frame = eventFrames(stream.frames)[0];
  assert.ok(frame);
  assert.match(frame, /id: 2/);
});

test("Last-Event-ID outranks the cursor in the query string", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);
  await api.seedEvent(1);
  await api.seedEvent(2);

  // An EventSource reconnect sends the header and no query cursor. Trusting a
  // stale `after` here would replay events the client already applied.
  const stream = await openStream(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}&after=0`,
    { "last-event-id": "2" },
  );
  t.after(() => stream.close());

  await waitFor(stream, (frames) => frames.includes("retry: 15"), "the retry hint");
  // Nothing is new past cursor 2, so no activity frame arrives; the stream is
  // open and idle, which is the correct outcome.
  assert.deepEqual(eventFrames(stream.frames), []);
});

test("the lane tail is a notification read: exclusive, oldest first, bounded", async () => {
  const lanes = createMemoryLanePort();
  await saveLane(lanes);
  // A stepping clock, so `recorded_at` is distinct and the order assertion is
  // about the read rather than about two appends sharing a millisecond.
  let clock = Date.parse(START);
  const port = createMemoryLaneEventsPort({
    lanes,
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
  });
  for (const sequence of [1, 2, 3]) {
    const result = await port.append({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      envelope: {
        eventId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(sequence).padStart(12, "0")}` as never,
        runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
        runSequence: sequence,
        type: "session_started",
        agentState: "running",
        occurredAt: START,
      },
      agentStatus: sequence === 3 ? "waiting" : "working",
    });
    assert.equal(result?.status, "appended");
  }

  const all = await port.changedAfter({
    workspaceId: WORKSPACE,
    after: new Date(Date.parse(START) - 1).toISOString(),
    limit: 10,
  });
  assert.deepEqual(
    all.map((change) => change.event.laneSequence),
    [1, 2, 3],
  );
  // `agentStatus` is the lane's CURRENT projection, as the Postgres join reads
  // `lanes.agent_status`: the third append moved it, so every change reports it.
  assert.deepEqual(
    all.map((change) => change.agentStatus),
    ["waiting", "waiting", "waiting"],
  );

  // Exclusive: the watermark is the last row already delivered.
  const afterFirst = await port.changedAfter({
    workspaceId: WORKSPACE,
    after: all[0]?.event.recordedAt ?? START,
    limit: 10,
  });
  assert.deepEqual(
    afterFirst.map((change) => change.event.laneSequence),
    [2, 3],
  );

  const bounded = await port.changedAfter({
    workspaceId: WORKSPACE,
    after: new Date(Date.parse(START) - 1).toISOString(),
    limit: 2,
  });
  assert.deepEqual(
    bounded.map((change) => change.event.laneSequence),
    [1, 2],
  );
});

test("a lane event appended while connected becomes a lane frame", async (t) => {
  const api = await startApi(t, { withLaneEvents: true });
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);

  // The header is the credential, so the URL carries none.
  const stream = await openStream(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/events`, {
    authorization: `Bearer ${ticket}`,
  });
  t.after(() => stream.close());
  await waitFor(
    stream,
    (frames) => frames.some((frame) => frame.includes("event: ready")),
    "the ready frame",
  );

  await api.seedLaneEvent(1, "working");
  await waitFor(
    stream,
    (frames) => frames.some((frame) => frame.includes("event: lane")),
    "the lane frame",
  );

  const frame = stream.frames.find((candidate) => candidate.includes("event: lane"));
  assert.ok(frame);
  // No `id:`: `Last-Event-ID` is the activity cursor, and a lane sequence there
  // would make a reconnect skip activity events.
  assert.equal(frame.includes("id:"), false);

  const data = frame.split("data: ")[1];
  assert.ok(data);
  const change = asObject(JSON.parse(data));
  assert.equal(change.laneId, LANE);
  assert.equal(change.agentStatus, "working");
  const event = asObject(change.event);
  assert.equal(event.laneSequence, 1);
  assert.equal(event.type, "session_started");
});

test("the header ticket opens the stream, and a bad header does not fall back", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);
  const url = `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events`;

  const viaHeader = await openStream(url, { authorization: `Bearer ${ticket}` });
  t.after(() => viaHeader.close());
  assert.equal(viaHeader.status, 200);
  await waitFor(viaHeader, (frames) => frames.includes("retry: 15"), "the header-opened stream");

  // The query path stays for `EventSource`, which cannot set a header.
  const viaQuery = await openStream(`${url}?ticket=${ticket}`);
  t.after(() => viaQuery.close());
  assert.equal(viaQuery.status, 200);

  // The header wins: a bad one is refused rather than rescued by a valid ticket
  // left in the URL, which would serve one credential under another.
  const refused = await fetch(`${url}?ticket=${ticket}`, {
    headers: { authorization: "Bearer not-a-ticket" },
  });
  assert.equal(refused.status, 401);
  await refused.body?.cancel();
});

test("ready reports whether this deployment has a lane log", async (t) => {
  const withLanes = await startApi(t, { withLaneEvents: true });
  const token = await withLanes.signInAs(VIEWER, "viewer");
  const ticket = await withLanes.ticketFor(token);
  const supported = await openStream(
    `${withLanes.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`,
  );
  t.after(() => supported.close());
  await waitFor(
    supported,
    (frames) => frames.some((frame) => frame.includes("event: ready")),
    "the capability frame",
  );
  assert.match(
    supported.frames.find((frame) => frame.includes("event: ready")) ?? "",
    /"lanes":true/,
  );

  // No `laneEventPorts` is a deployment without migration 0015: the stream still
  // opens, and says so, so the client keeps its own reads instead of waiting.
  const withoutLanes = await startApi(t);
  const otherToken = await withoutLanes.signInAs(VIEWER, "viewer");
  const otherTicket = await withoutLanes.ticketFor(otherToken);
  const absent = await openStream(
    `${withoutLanes.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${otherTicket}`,
  );
  t.after(() => absent.close());
  await waitFor(
    absent,
    (frames) => frames.some((frame) => frame.includes("event: ready")),
    "the capability frame",
  );
  assert.match(
    absent.frames.find((frame) => frame.includes("event: ready")) ?? "",
    /"lanes":false/,
  );
});

test("a member removed while connected is CLOSED, not left to expire", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  const ticket = await api.ticketFor(token);

  const stream = await openStream(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`,
  );
  t.after(() => stream.close());

  await waitFor(stream, (frames) => frames.includes("retry: 15"), "the stream is open");

  // The membership dies while the socket is open. This is ADR-0003's clause: the
  // connection must be reauthorized or closed within the recheck boundary, not
  // merely left until the ticket or the access token expires.
  const key = membershipKey(OWNER, WORKSPACE);
  const live = api.memberships.memberships.get(key);
  assert.ok(live);
  api.memberships.memberships.set(key, {
    ...live,
    removedAt: "2026-01-01T00:00:01.000Z",
  });

  // The boundary is the point. `recheckMs` is 30 ms, so 500 ms is an order of
  // magnitude of slack and still nowhere near the two-minute ticket lifetime or
  // the access-token lifetime — which is what distinguishes "closed on
  // revocation" from "left to expire".
  await waitFor(
    stream,
    (frames) => frames.some((frame) => frame.includes("event: revoked")),
    "the revoked frame",
    500,
  );
  // And the socket is actually closed: the server ended the response, so the
  // reader completes. A frame without a close would leave the client receiving
  // whatever the next poll found.
  await withTimeout(stream.ended, 500, "the server closing the stream");
});

test("a removed member is refused at subscribe, before any frame", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  const ticket = await api.ticketFor(token);

  const key = membershipKey(OWNER, WORKSPACE);
  const live = api.memberships.memberships.get(key);
  assert.ok(live);
  api.memberships.memberships.set(key, { ...live, removedAt: START });

  const response = await fetch(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), FORBIDDEN);
});

test("a removed member — a non-member by the time they ask — is never issued a ticket", async (t) => {
  // The claim this closes: the ticket route must not mint for someone who is no
  // longer a member. Membership is re-read on the way in (the token port joins
  // the live `removedAt`) and again at the mint, so a removal before the request
  // means no ticket is ever signed. Which layer refuses is not the contract;
  // minting nothing is — so the assertion is "no 200 and no ticket", not one
  // code, and it holds whichever of the two gates the request reaches.
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");

  const key = membershipKey(OWNER, WORKSPACE);
  const live = api.memberships.memberships.get(key);
  assert.ok(live);
  api.memberships.memberships.set(key, { ...live, removedAt: START });

  const result = await post(`${api.baseUrl}/v1/realtime/ticket`, {}, token);
  assert.notEqual(result.status, 200, "a non-member must not receive a ticket");
  assert.ok(result.status === 401 || result.status === 403, "the mint must refuse");
  const body = asObject(result.body);
  assert.ok(!("ticket" in body), "the refusal carries no ticket");
});

test("the stream accepts only a valid ticket for its own workspace", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  const ticket = await api.ticketFor(token);

  const missing = await fetch(`${api.baseUrl}/v1/workspaces/${WORKSPACE}/events`);
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), UNAUTHORIZED);

  const tampered = await fetch(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}x`,
  );
  assert.equal(tampered.status, 401);

  // The ticket is for WORKSPACE; the path names another one.
  const crossed = await fetch(
    `${api.baseUrl}/v1/workspaces/${OTHER_WORKSPACE}/events?ticket=${ticket}`,
  );
  assert.equal(crossed.status, 403);
  assert.deepEqual(await crossed.json(), FORBIDDEN);
});

test("a malformed cursor is an invalid request", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(OWNER, "owner");
  const ticket = await api.ticketFor(token);

  const response = await fetch(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}&after=abc`,
  );

  assert.equal(response.status, 400);
});

test("the stream is unsupported without a signing key or the session surface", async (t) => {
  const noSecret = await startApi(t, { withSecret: false });
  const token = await noSecret.signInAs(OWNER, "owner");
  // Without a secret the ticket route refuses too, so the stream is unreachable
  // by construction rather than merely unguarded.
  const minted = await post(`${noSecret.baseUrl}/v1/realtime/ticket`, {}, token);
  assert.equal(minted.status, 501);

  const noSessions = await startApi(t, { withSessions: false });
  const otherToken = await noSessions.signInAs(OWNER, "owner");
  const ticket = await noSessions.ticketFor(otherToken);
  const response = await fetch(
    `${noSessions.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`,
  );
  assert.equal(response.status, 501);
});

test("closing the client does not leave a poll running", async (t) => {
  const api = await startApi(t);
  const token = await api.signInAs(VIEWER, "viewer");
  const ticket = await api.ticketFor(token);

  const stream = await openStream(
    `${api.baseUrl}/v1/workspaces/${WORKSPACE}/events?ticket=${ticket}`,
  );
  await waitFor(stream, (frames) => frames.includes("retry: 15"), "the stream is open");
  stream.close();
  await withTimeout(stream.ended, 500, "the client-side close");

  // The connection is gone. If the timer had leaked, this event would be written
  // to a dead socket — which throws asynchronously and fails the run rather than
  // the assertion. Seeding one and letting a few polls pass is the check.
  await api.seedEvent(1);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(eventFrames(stream.frames), []);
});
