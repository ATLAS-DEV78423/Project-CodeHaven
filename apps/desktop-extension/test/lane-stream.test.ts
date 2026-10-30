/// <reference types="node" />

import assert from "node:assert/strict";
import test from "node:test";
import type { LaneEventRecord } from "@codehaven/contracts";
import type { ApiClient, ApiRealtimeTicket, ApiResult } from "../src/session/api-client.ts";
import {
  parseFrame,
  parseFrames,
  startLaneStream,
} from "../src/session/lane-stream.ts";
import type { MissionControlLaneChange } from "../src/session/mission-control-wire.ts";

/**
 * The lane stream, driven by bytes and no socket.
 *
 * The loop is exercised through a fake `fetch` client whose response body is a
 * `ReadableStream` this file writes into, so every case — a split frame, two
 * frames in one read, a silent connection — is the exact byte sequence the
 * server would send. No server, no port, no sleep: every assertion waits for
 * the condition it checks.
 */

type StreamClient = Pick<ApiClient, "mintRealtimeTicket" | "openEventStream">;

type OpenRecord = {
  readonly ticket: string;
  readonly lastEventId?: string;
};

const WORKSPACE = "44444444-4444-4444-8444-444444444444";
const LANE = "77777777-7777-4777-8777-777777777777";

const TICKET: ApiRealtimeTicket = {
  ticket: "ticket",
  expiresAt: "2026-01-01T00:02:00.000Z",
};

const RECORD_1: LaneEventRecord = {
  eventId: "88888888-8888-4888-8888-888888888888" as LaneEventRecord["eventId"],
  runId: "99999999-9999-4999-8999-999999999999" as LaneEventRecord["runId"],
  runSequence: 1,
  type: "session_started",
  agentState: "running",
  occurredAt: "2026-10-30T12:00:00.000Z",
  detail: "started",
  changedPaths: ["apps/api/src/server.ts"],
  laneSequence: 1,
  recordedAt: "2026-10-30T12:00:01.000Z",
};

const RECORD_2: LaneEventRecord = {
  ...RECORD_1,
  eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LaneEventRecord["eventId"],
  runSequence: 2,
  type: "session_finished",
  agentState: "completed",
  laneSequence: 2,
  recordedAt: "2026-10-30T12:00:02.000Z",
};

const laneFrame = (record: LaneEventRecord): string =>
  `event: lane\ndata: ${JSON.stringify({
    laneId: LANE,
    agentStatus: "working",
    event: record,
  })}\n\n`;

type FakeStream = {
  readonly response: Response;
  readonly write: (text: string) => void;
  readonly end: () => void;
  /** What a real `fetch` does when its signal aborts: the body errors. */
  readonly abort: () => void;
};

/** A response body this test writes into, one chunk at a time. */
const openFakeStream = (): FakeStream => {
  const holder: { controller?: ReadableStreamDefaultController<Uint8Array>; settled: boolean } = {
    settled: false,
  };
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      holder.controller = controller;
    },
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(body, { status: 200 }),
    write: (text) => holder.controller?.enqueue(encoder.encode(text)),
    end: () => {
      if (!holder.settled) {
        holder.settled = true;
        holder.controller?.close();
      }
    },
    abort: () => {
      if (!holder.settled) {
        holder.settled = true;
        holder.controller?.error(new Error("aborted"));
      }
    },
  };
};

/** A client that answers the ticket and hands out a stream per connection. */
const clientOf = (opens: OpenRecord[], streams: FakeStream[]): StreamClient => ({
  mintRealtimeTicket: async () => ({ ok: true, value: TICKET }),
  openEventStream: async (input) => {
    opens.push({
      ticket: input.ticket,
      ...(input.lastEventId === undefined ? {} : { lastEventId: input.lastEventId }),
    });
    const stream = openFakeStream();
    // A real `fetch` aborts the body when its signal does; without this the
    // fake's read would hang and `close()` would never end the loop.
    input.signal.addEventListener("abort", stream.abort, { once: true });
    streams.push(stream);
    return { ok: true, value: stream.response };
  },
});

const start = (options: {
  readonly client: StreamClient;
  readonly mint?: () => Promise<ApiResult<ApiRealtimeTicket>>;
  readonly onFrame?: (change: MissionControlLaneChange) => void;
  readonly onReady?: (lanes: boolean) => void;
  readonly onReconnect?: () => Promise<void>;
  readonly onRevoked?: () => void;
  readonly retryMs?: number;
  readonly idleMs?: number;
}) =>
  startLaneStream({
    client: options.client,
    mint: options.mint ?? (async () => ({ ok: true, value: TICKET })),
    workspaceId: WORKSPACE,
    onFrame: options.onFrame ?? (() => undefined),
    onReady: options.onReady ?? (() => undefined),
    onReconnect: options.onReconnect ?? (async () => undefined),
    onRevoked: options.onRevoked ?? (() => undefined),
    ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
  });

/** Polls the condition the assertion checks; never a fixed sleep. */
const waitFor = async (condition: () => boolean, what: string): Promise<void> => {
  const deadline = Date.now() + 3_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/** One turn of the event loop, so a read that will not produce a frame settles. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("a frame split across two reads stays buffered until the second completes it", () => {
  const first = parseFrames('event: lane\ndata: {"laneId":');
  assert.equal(first.frames.length, 0);
  assert.equal(first.rest, 'event: lane\ndata: {"laneId":');

  const second = parseFrames(`${first.rest}"x"}\n\n`);
  assert.equal(second.frames.length, 1);
  assert.equal(second.rest, "");
  assert.equal(second.frames[0]?.event, "lane");
  assert.equal(second.frames[0]?.data, '{"laneId":"x"}');
});

test("two frames in one buffer are both parsed, and a trailing partial stays out", () => {
  const parsed = parseFrames(
    "event: ready\ndata: {}\n\nevent: activity\nid: 42\ndata: {}\n\nevent: lane\ndata: {",
  );
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.frames[0]?.event, "ready");
  assert.equal(parsed.frames[1]?.id, "42");
  assert.equal(parsed.rest, "event: lane\ndata: {");
});

test("a comment-only frame is not an event, and a retry line is", () => {
  assert.equal(parseFrame(": keep-alive"), undefined);
  assert.deepEqual(parseFrame("retry: 15"), { retry: 15 });
});

test("several data lines join with a newline and the leading space is framing", () => {
  assert.deepEqual(parseFrame("event: lane\ndata: a\ndata: b"), {
    event: "lane",
    data: "a\nb",
  });
});

test("a lane frame split across two reads is applied once", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const changes: MissionControlLaneChange[] = [];
  const started = start({
    client: clientOf(opens, streams),
    onFrame: (change) => changes.push(change),
    retryMs: 20,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  const raw = laneFrame(RECORD_1);
  const half = Math.floor(raw.length / 2);
  streams[0]?.write(raw.slice(0, half));
  await tick();
  await tick();
  assert.equal(changes.length, 0, "a half frame is not an event");

  streams[0]?.write(raw.slice(half));
  await waitFor(() => changes.length > 0, "the completed frame");

  started.close();
  assert.equal(await started.done, "stopped");
  assert.equal(changes.length, 1);
  assert.equal(changes[0]?.event.laneSequence, 1);
  assert.equal(changes[0]?.laneId, LANE);
  assert.equal(changes[0]?.agentStatus, "working");
});

test("two lane frames in one read are both applied, in order", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const changes: MissionControlLaneChange[] = [];
  const started = start({
    client: clientOf(opens, streams),
    onFrame: (change) => changes.push(change),
    retryMs: 20,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  streams[0]?.write(laneFrame(RECORD_1) + laneFrame(RECORD_2));
  await waitFor(() => changes.length === 2, "both frames");

  started.close();
  assert.equal(await started.done, "stopped");
  assert.deepEqual(
    changes.map((change) => change.event.laneSequence),
    [1, 2],
  );
});

test("an activity frame is remembered as the cursor and never painted", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const changes: MissionControlLaneChange[] = [];
  const started = start({
    client: clientOf(opens, streams),
    onFrame: (change) => changes.push(change),
    retryMs: 20,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  streams[0]?.write('id: 42\nevent: activity\ndata: {"workspaceSequence":42}\n\n');
  await tick();
  await tick();
  assert.equal(changes.length, 0, "an activity frame is not a lane frame");

  // The cursor only shows on the next connection, which is where it matters.
  streams[0]?.end();
  await waitFor(() => opens.length === 2, "the reconnect");
  assert.equal(opens[1]?.lastEventId, "42");

  started.close();
  assert.equal(await started.done, "stopped");
});

test("a ready frame reports that this deployment has no lane log", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const ready: boolean[] = [];
  const started = start({
    client: clientOf(opens, streams),
    onReady: (lanes) => ready.push(lanes),
    retryMs: 20,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  streams[0]?.write('event: ready\ndata: {"lanes":false}\n\n');
  await waitFor(() => ready.length === 1, "the ready frame");
  assert.equal(ready[0], false);

  started.close();
  assert.equal(await started.done, "stopped");
});

test("a revoked frame stops the stream and does not reconnect", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  let revoked = 0;
  const started = start({
    client: clientOf(opens, streams),
    onRevoked: () => {
      revoked += 1;
    },
    retryMs: 20,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  streams[0]?.write('event: revoked\ndata: {"reason":"membership-removed"}\n\n');
  streams[0]?.end();

  assert.equal(await started.done, "revoked");
  assert.equal(revoked, 1);
  assert.equal(opens.length, 1, "a refusal is not retried");
});

test("a 501 ticket route is unsupported, and no connection is attempted", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const ready: boolean[] = [];
  const started = start({
    client: clientOf(opens, streams),
    mint: async () => ({
      ok: false,
      failure: { kind: "unsupported", message: "this server does not support that feature" },
    }),
    onReady: (lanes) => ready.push(lanes),
    retryMs: 20,
  });

  assert.equal(await started.done, "unsupported");
  assert.equal(opens.length, 0);
  assert.equal(ready.length, 0);
});

test("a silent connection is aborted by the watchdog and reconnected", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const started = start({
    client: clientOf(opens, streams),
    retryMs: 20,
    idleMs: 30,
  });
  await waitFor(() => streams.length === 1, "the first connection");

  // Ready arrives and then nothing: no lane frame, no heartbeat, no close.
  streams[0]?.write('event: ready\ndata: {"lanes":true}\n\n');
  await waitFor(() => streams.length === 2, "the watchdog's reconnect");

  started.close();
  assert.equal(await started.done, "stopped");
  assert.equal(opens.length, 2);
});

test("a retry hint below the floor is clamped, so a server cannot make the client busy-loop", async () => {
  const opens: OpenRecord[] = [];
  const streams: FakeStream[] = [];
  const started = start({
    client: clientOf(opens, streams),
  });
  await waitFor(() => streams.length === 1, "the first connection");

  streams[0]?.write('retry: 0\n\nevent: ready\ndata: {"lanes":true}\n\n');
  const ended = Date.now();
  streams[0]?.end();

  await waitFor(() => opens.length === 2, "the reconnect");
  assert.ok(Date.now() - ended >= 90, "the retry delay was not clamped to the 100 ms floor");

  started.close();
  assert.equal(await started.done, "stopped");
});
