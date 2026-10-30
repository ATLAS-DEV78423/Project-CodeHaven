/// <reference types="node" />

import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import test, { type TestContext } from "node:test";
import { type LaneEventRecord, laneEventRecordSchema } from "@codehaven/contracts";
import { createApiClient } from "../src/session/api-client.ts";
import { type LaneStreamHandle, startLaneStream } from "../src/session/lane-stream.ts";
import {
  deriveMissionControl,
  type MissionControlAgentStatus,
  type MissionControlRow,
  type MissionControlSnapshot,
} from "../src/session/mission-control.ts";
import {
  applyLaneChange,
  missionControlFromWire,
} from "../src/session/mission-control-wire.ts";

/**
 * The realtime lane stream gate: the plan's fake server, the real client.
 *
 * WHY THIS FILE EXISTS
 *
 * `docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md` Task 6 specifies a
 * `node:http` server on `127.0.0.1:0` that feeds bytes to the REAL
 * `createApiClient` — the real `mintRealtimeTicket`, the real `openEventStream`
 * and therefore the real URL and header construction. The suite in
 * `lane-stream.test.ts` drives the loop through a fake `fetch` client instead,
 * which proves the parser and the loop but never exercises the wire that puts
 * the ticket in a header and keeps it out of the URL. That gap is what this
 * file closes, and Task 6's seven cases all run here.
 *
 * WHY A COUNT OF "APPLIES" IS NOT A COUNT OF FRAMES
 *
 * `applyLaneChange` returns the same snapshot object for a duplicate sequence.
 * The counter below increments only when the snapshot changed, so the duplicate
 * case can assert "still 2" rather than "3"; a separate `seen` counter records
 * every frame the loop delivered, so an unchanged count cannot be a frame that
 * simply had not arrived yet.
 *
 * No Unix socket, no database, no fixed sleep: every assertion waits for the
 * condition it checks.
 */

type StreamClient = ReturnType<typeof createApiClient>;

type Connection = {
  readonly response: ServerResponse;
  closed: boolean;
};

type RecordedRequest = {
  readonly url: string;
  readonly authorization: string | undefined;
};

type FakeServer = {
  readonly baseUrl: string;
  readonly connections: Connection[];
  readonly gets: RecordedRequest[];
  readonly posts: RecordedRequest[];
  readonly tickets: () => number;
};

const WORKSPACE = "4f4f4f4f-4f4f-4f4f-8f4f-4f4f4f4f4f4f";
const LANE = "7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a";
const SESSION_ID = "1b1b1b1b-1b1b-4b1b-8b1b-1b1b1b1b1b1b";
const EDITOR = "3c3c3c3c-3c3c-4c3c-8c3c-3c3c3c3c3c3c";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const AT = "2026-10-30T12:00:00.000Z";

/** The one credential value the fake accepts and the test asserts on. */
const TICKET = "t";

const RECORD_1: LaneEventRecord = laneEventRecordSchema.parse({
  eventId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
  runId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
  runSequence: 1,
  laneSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: AT,
  recordedAt: "2026-10-30T12:00:01.000Z",
  detail: "started",
});

const RECORD_2: LaneEventRecord = laneEventRecordSchema.parse({
  eventId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a2",
  runId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
  runSequence: 2,
  laneSequence: 2,
  type: "approval_waiting",
  agentState: "waiting-approval",
  occurredAt: "2026-10-30T12:00:02.000Z",
  recordedAt: "2026-10-30T12:00:03.000Z",
});

const RECORD_3: LaneEventRecord = laneEventRecordSchema.parse({
  eventId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a3",
  runId: "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2",
  runSequence: 3,
  laneSequence: 3,
  type: "session_finished",
  agentState: "completed",
  occurredAt: "2026-10-30T12:00:04.000Z",
  recordedAt: "2026-10-30T12:00:05.000Z",
});

/** The frame the server writes for one lane event, exactly as Task 2 emits it. */
const laneFrame = (record: LaneEventRecord, agentStatus: MissionControlAgentStatus): string =>
  `event: lane\ndata: ${JSON.stringify({
    laneId: LANE,
    agentStatus,
    event: record,
  })}\n\n`;

/** Polls the condition the assertion checks; never a fixed sleep. */
const waitFor = async (condition: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** One turn of the event loop, so a read that will not produce a frame settles. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The fake server: a ticket route and one SSE route, on loopback port 0. */
const serve = async (
  t: TestContext,
  options: { readonly ticketStatus?: 200 | 501 } = {},
): Promise<FakeServer> => {
  const ticketStatus = options.ticketStatus ?? 200;
  const connections: Connection[] = [];
  const gets: RecordedRequest[] = [];
  const posts: RecordedRequest[] = [];
  const counters = { tickets: 0 };

  const server: Server = createServer((request, response) => {
    const url = request.url ?? "";
    const authorization =
      typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;

    if (request.method === "POST" && url === "/v1/realtime/ticket") {
      counters.tickets += 1;
      posts.push({ url, authorization });
      if (ticketStatus === 501) {
        // A deployment with no realtime signing key: a refusal, not a fault.
        response.writeHead(501, { "content-type": "application/json" });
        response.end(JSON.stringify({ code: "unsupported" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          ticket: TICKET,
          expiresAt: new Date(Date.now() + 2 * 60_000).toISOString(),
        }),
      );
      return;
    }

    if (request.method === "GET" && url === `/v1/workspaces/${WORKSPACE}/events`) {
      // The two rules this gate exists to prove, asserted where the request
      // lands: the ticket is a header, and the URL carries no credential a proxy
      // log could keep.
      assert.equal(authorization, `Bearer ${TICKET}`, "the stream request carried the ticket");
      assert.equal(url.includes("ticket="), false, "the stream URL carried a credential");
      const connection: Connection = { response, closed: false };
      response.on("close", () => {
        connection.closed = true;
      });
      gets.push({ url, authorization });
      response.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });
      response.write("retry: 20\n\n");
      response.write('event: ready\ndata: {"lanes":true}\n\n');
      connections.push(connection);
      return;
    }

    response.writeHead(404).end();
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
    baseUrl: `http://127.0.0.1:${address.port}`,
    connections,
    gets,
    posts,
    tickets: () => counters.tickets,
  };
};

const writeFrame = (connection: Connection, frame: string): void => {
  connection.response.write(frame);
};

/** What a dropped socket does at the server: the response ends. */
const endConnection = (connection: Connection): void => {
  connection.response.end();
};

/**
 * The surface a person is looking at before the first frame: one idle lane.
 *
 * Built by the real wire adapter from the same minimal bodies the mission
 * control fixture uses (`apps/desktop-extension/test/mission-control.test.ts`),
 * so the gate starts from a snapshot the product could actually have painted.
 */
const idleLaneSnapshot = (): MissionControlSnapshot => {
  const result = missionControlFromWire({
    access: "editor",
    connection: "live",
    at: AT,
    session: {
      session: {
        sessionId: SESSION_ID,
        goal: "Watch the lane",
        state: "open",
        baseCommit: BASE_COMMIT,
      },
    },
    lanes: {
      lanes: [
        {
          laneId: LANE,
          actorId: EDITOR,
          providerId: "claude-code",
          agentStatus: "idle",
          coordinationState: "active",
        },
      ],
    },
  });
  assert.equal(result.ok, true, "the idle lane snapshot was refused");
  if (!result.ok) {
    return assert.fail("the idle lane snapshot was refused");
  }
  return result.snapshot;
};

/** The one lane row a presentation paints. */
const laneRow = (snapshot: MissionControlSnapshot): MissionControlRow => {
  const row = deriveMissionControl(snapshot).sections.find((section) => section.id === "lanes")
    ?.rows[0];
  assert.ok(row, "the lanes section painted no row");
  return row;
};

type GateState = {
  snapshot: MissionControlSnapshot;
  /** Every lane frame the loop delivered, duplicate or not. */
  seen: number;
  /** Frames that actually moved the snapshot. A duplicate does not. */
  applies: number;
  readonly ready: boolean[];
  reconnects: number;
  revoked: number;
};

type Gate = {
  readonly client: StreamClient;
  readonly handle: LaneStreamHandle;
  readonly state: GateState;
  readonly row: () => MissionControlRow;
};

/** The real client and the real loop, aimed at the fake server. */
const startGate = (
  t: TestContext,
  options: { readonly baseUrl: string; readonly idleMs?: number },
): Gate => {
  const client = createApiClient({ baseUrl: options.baseUrl });
  const state: GateState = {
    snapshot: idleLaneSnapshot(),
    seen: 0,
    applies: 0,
    ready: [],
    reconnects: 0,
    revoked: 0,
  };

  const handle = startLaneStream({
    client,
    // The real mint: the device token authenticates a POST and the ticket is
    // read back by the real parser. The gate makes no fake on this path.
    mint: () => client.mintRealtimeTicket("device-token"),
    workspaceId: WORKSPACE,
    onFrame: (change) => {
      state.seen += 1;
      const next = applyLaneChange(state.snapshot, change);
      // Same object means the sequence was already applied: that is the dedupe
      // rule, and it must not count as an apply.
      if (next !== state.snapshot) {
        state.applies += 1;
      }
      state.snapshot = next;
    },
    onReady: (lanes) => {
      state.ready.push(lanes);
    },
    onReconnect: async () => {
      state.reconnects += 1;
    },
    onRevoked: () => {
      state.revoked += 1;
    },
    retryMs: 20,
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
  });
  t.after(() => handle.close());

  return { client, handle, state, row: () => laneRow(state.snapshot) };
};

test("three frames in order move one row from bytes, and no request URL carries the ticket", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl });
  await waitFor(() => server.connections.length === 1, "the first connection");
  const connection = server.connections[0];
  assert.ok(connection);

  writeFrame(connection, laneFrame(RECORD_1, "working"));
  await waitFor(() => gate.state.applies === 1, "the session_started frame to move the row");
  assert.match(gate.row().description, /Last event: #1 session_started · running/);
  assert.match(gate.row().label, /working/);

  writeFrame(connection, laneFrame(RECORD_2, "waiting"));
  await waitFor(() => gate.state.applies === 2, "the approval_waiting frame to move the row");
  assert.match(gate.row().description, /#2/);
  assert.match(gate.row().description, /Last event: #2 approval_waiting · waiting-approval/);
  assert.match(gate.row().label, /waiting/);

  writeFrame(connection, laneFrame(RECORD_3, "idle"));
  await waitFor(() => gate.state.applies === 3, "the session_finished frame to move the row");
  const row = gate.row();
  assert.equal(row.ending, "completed");
  assert.equal(deriveMissionControl(gate.state.snapshot).nextAction.id, "lane-completed");
  assert.equal(gate.state.applies, 3, "three frames applied");
  assert.equal(gate.state.seen, 3, "exactly three frames were delivered");

  // The real `openEventStream` ran: the ticket went in the Authorization header
  // and no request URL contains it. The server asserts this on arrival; these
  // assertions surface the fact in this test's own result.
  assert.ok(server.gets.length >= 1, "the stream GET was made by the real client");
  for (const request of server.gets) {
    assert.equal(request.authorization, `Bearer ${TICKET}`);
    assert.equal(request.url.includes("ticket="), false, `credential in URL: ${request.url}`);
  }
  assert.equal(server.posts.length >= 1, true, "the ticket was minted by the real client");
  for (const request of server.posts) {
    assert.equal(request.authorization, "Bearer device-token");
    assert.equal(request.url.includes("device-token"), false);
  }
  assert.deepEqual(gate.state.ready, [true], "the ready frame reported a lane log");
});

test("a duplicated frame changes neither the apply count nor the snapshot", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl });
  await waitFor(() => server.connections.length === 1, "the first connection");
  const connection = server.connections[0];
  assert.ok(connection);

  writeFrame(connection, laneFrame(RECORD_1, "working"));
  writeFrame(connection, laneFrame(RECORD_2, "waiting"));
  await waitFor(
    () => gate.state.seen === 2 && gate.state.applies === 2,
    "the first two frames to apply",
  );

  const settled = gate.state.snapshot;
  writeFrame(connection, laneFrame(RECORD_2, "waiting"));
  await waitFor(() => gate.state.seen === 3, "the duplicate to be delivered");

  assert.equal(gate.state.applies, 2, "the duplicate was counted as an apply");
  assert.equal(gate.state.snapshot, settled, "the duplicate replaced the snapshot object");
  assert.equal(gate.state.snapshot.lanes[0]?.lastEvent?.laneSequence, 2);
});

test("a partial lane frame is buffered until its bytes complete it, then applied once", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl });
  await waitFor(() => server.connections.length === 1, "the first connection");
  const connection = server.connections[0];
  assert.ok(connection);

  const frame = laneFrame(RECORD_1, "working");
  const marker = '"event":{';
  const cut = frame.indexOf(marker) + marker.length;
  assert.ok(cut > marker.length, "the frame has a lane event body to split");

  connection.response.write(frame.slice(0, cut));
  await tick();
  await tick();
  assert.equal(gate.state.seen, 0, "half a frame was delivered as a frame");
  assert.equal(gate.state.applies, 0);

  connection.response.write(frame.slice(cut));
  await waitFor(() => gate.state.applies === 1, "the completed frame to apply");
  assert.equal(gate.state.seen, 1, "the frame was applied more than once");
});

test("a dropped connection mints a fresh ticket, reconnects once, and does not re-apply", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl });
  await waitFor(() => server.connections.length === 1, "the first connection");
  const first = server.connections[0];
  assert.ok(first);

  writeFrame(first, laneFrame(RECORD_1, "working"));
  await waitFor(() => gate.state.applies === 1, "the first frame to apply");

  endConnection(first);
  await waitFor(() => server.connections.length === 2, "the second connection");
  const second = server.connections[1];
  assert.ok(second);
  await waitFor(() => gate.state.reconnects === 1, "the reconnect read");
  assert.ok(server.tickets() >= 2, "a fresh ticket was minted for the reconnect");

  // The replay overlap: the new connection re-sends what was already applied.
  writeFrame(second, laneFrame(RECORD_1, "working"));
  await waitFor(() => gate.state.seen === 2, "the replayed frame to be delivered");
  assert.equal(gate.state.applies, 1, "the replayed frame moved the row again");
});

test("a revoked frame stops the stream once, and no ticket is minted afterwards", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl });
  await waitFor(() => server.connections.length === 1, "the first connection");
  const connection = server.connections[0];
  assert.ok(connection);

  connection.response.write('event: revoked\ndata: {"reason":"membership-removed"}\n\n');
  endConnection(connection);

  assert.equal(await gate.handle.done, "revoked");
  assert.equal(gate.state.revoked, 1, "onRevoked ran more than once");
  assert.equal(server.connections.length, 1, "the refusal was retried");

  const minted = server.tickets();
  await tick();
  await tick();
  assert.equal(server.tickets(), minted, "the loop minted a ticket after it stopped");
});

test("a silent connection is aborted by the idle watchdog and reconnected", async (t) => {
  const server = await serve(t);
  const gate = startGate(t, { baseUrl: server.baseUrl, idleMs: 30 });
  await waitFor(() => server.connections.length === 1, "the first connection");

  // The server wrote its headers, `retry:` and `ready`, and then nothing: no
  // lane frame, no heartbeat, no close. Only the watchdog can end this.
  await waitFor(() => server.connections.length === 2, "the watchdog's reconnect");
  await waitFor(
    () => server.connections[0]?.closed === true,
    "the first connection to be torn down",
  );
  assert.ok(server.tickets() >= 2, "the reconnect minted a fresh ticket");
  assert.equal(gate.state.ready.length >= 1, true, "the ready frame arrived before the silence");
});

test("a 501 ticket route degrades to unsupported with no stream attempt", async (t) => {
  const server = await serve(t, { ticketStatus: 501 });
  const gate = startGate(t, { baseUrl: server.baseUrl });

  assert.equal(await gate.handle.done, "unsupported");
  assert.equal(server.connections.length, 0, "a stream connection was attempted");
  assert.deepEqual(gate.state.ready, [], "onReady was called for a deployment with no stream");
  assert.equal(server.tickets(), 1, "the ticket route was tried more than once");
  assert.equal(server.posts[0]?.authorization, "Bearer device-token");
});
