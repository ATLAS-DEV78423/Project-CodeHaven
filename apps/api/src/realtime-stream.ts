// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so node:http and setInterval resolve.
/// <reference types="node" />
import type { IncomingMessage, ServerResponse } from "node:http";
import type { UserId, WorkspaceId } from "@codehaven/contracts";
import type { ActivityPort, LaneEventPort, MembershipPort, StoredActivityEvent } from "./ports.ts";

/**
 * The server-sent-events transport: one workspace-scoped stream per connection.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT
 *
 * It is notification delivery. `activity_events` is the durable truth, and a
 * subscriber's position in it is a `workspace_sequence` — so a dropped
 * connection resumes from the cursor it had, not from wherever the socket
 * reconnects. That is why the stream reads the log directly instead of draining
 * `outbox_events`: an outbox row is unique per event, so "delivered" cannot mean
 * "delivered to each of N subscribers", and a stream that marked it would be
 * claiming a fan-out it did not perform. The outbox's consumer is a separate
 * delivery channel (a push worker), and it is not this one.
 *
 * WHY THE SOCKET CLOSES ITSELF
 *
 * ADR-0003 split CP2's realtime revocation criterion and moved the half CP2 could
 * not prove here, with the condition that shipping any transport makes it
 * binding immediately. It ships here. So the gate is not "a removed member's
 * token eventually expires" — it is that a member removed WHILE CONNECTED stops
 * receiving authorized data within the configured recheck interval, because the
 * socket is closed. `recheckMs` is that boundary.
 *
 * The recheck reads the membership row, not the ticket. A ticket is a bearer
 * credential for a topic and carries no role (see `realtime.ts`); the authority
 * to receive anything is the live membership, and it is asked again on a timer
 * for exactly the reason a request-scoped check is not enough: this connection
 * outlives every request that opened it.
 *
 * Only removal closes the stream. A demotion does not: a viewer may read the
 * activity log, so a demoted member is still entitled to what the stream sends.
 * The demotion takes effect on the next write, which goes through the services.
 *
 * WHY THERE IS A SECOND EVENT NAME
 *
 * A lane append writes `lane_events` and the `lanes` projection, never
 * `activity_events` (ADR-0009 §1), so a subscriber to the activity log alone can
 * never learn that a lane row moved. `event: lane` is the notification ADR-0009
 * §5 permits: it carries the stored record and the projected `agentStatus`, and
 * it deliberately has NO `id:`. `Last-Event-ID` is the activity cursor, and a
 * lane sequence there would make a reconnect skip activity events. The lane's
 * durable cursor travels inside the payload, and durable catch-up stays
 * `replay` — this frame is a hint, not a cursor authority.
 */

/** How often the stream asks the log for new events. */
const DEFAULT_POLL_MS = 1000;

/**
 * How often the live membership is re-read. This is the "configured short
 * refresh boundary" the CP3 gate names.
 */
const DEFAULT_RECHECK_MS = 5000;

/**
 * How often a comment frame is written. Proxies close an idle connection, and an
 * SSE comment is the cheapest thing that is not an event.
 */
const DEFAULT_HEARTBEAT_MS = 15000;

/** Events per poll. A backlog is drained across polls rather than in one frame burst. */
const BATCH = 100;

/**
 * How far the lane watermark starts behind the clock.
 *
 * A row can be committed between the read and the watermark advance, and the
 * lane read is by `recorded_at`, which the server does not control. Starting
 * behind the attach time covers the open→connect race; the overlap costs a
 * duplicate frame, which the client drops by `laneSequence`, and a missed frame
 * would be a row that never moves.
 */
const LANE_OVERLAP_MS = 5000;

export type RealtimeStreamConfig = {
  readonly pollMs: number;
  readonly recheckMs: number;
  readonly heartbeatMs: number;
};

export const DEFAULT_REALTIME_STREAM: RealtimeStreamConfig = {
  pollMs: DEFAULT_POLL_MS,
  recheckMs: DEFAULT_RECHECK_MS,
  heartbeatMs: DEFAULT_HEARTBEAT_MS,
};

export type RealtimeStreamOptions = {
  readonly activity: ActivityPort;
  readonly memberships: MembershipPort;
  /**
   * The event serializer.
   *
   * Injected rather than reimplemented: the stream and the replay route must send
   * the same event shape, or a client has two decoders for one record.
   */
  readonly serialize: (event: StoredActivityEvent) => unknown;
  /**
   * The lane-event notification read, when the deployment has one.
   *
   * Absent is a supported state, not a fault: a server without migration 0015
   * has no lane events to announce, so the stream says `lanes: false` and the
   * client keeps its own reads. It is `Pick<…, "changedAfter">` rather than the
   * whole port because announcing a change must not be able to append one.
   */
  readonly laneTail?: Pick<LaneEventPort, "changedAfter">;
  readonly config?: Partial<RealtimeStreamConfig>;
};

export type RealtimeStreamInput = {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly workspaceId: WorkspaceId;
  /** The user the ticket named. Their membership is re-read on a timer. */
  readonly userId: UserId;
  /** Where to resume. `Last-Event-ID` when the client reconnected, else its cursor. */
  readonly after: number;
};

export type RealtimeStream = {
  /**
   * Takes ownership of `response` and does not return it.
   *
   * Callers must not write to the response afterwards: the stream owns it until
   * it closes itself.
   */
  readonly attach: (input: RealtimeStreamInput) => void;
};

export const createRealtimeStream = (options: RealtimeStreamOptions): RealtimeStream => {
  const { activity, memberships, serialize, laneTail } = options;
  const config: RealtimeStreamConfig = { ...DEFAULT_REALTIME_STREAM, ...options.config };

  const attach = (input: RealtimeStreamInput): void => {
    const { request, response, workspaceId, userId } = input;
    let cursor = input.after;
    // The lane watermark is the stream's own, never sent: it is `recorded_at`,
    // not the lane cursor the client persists.
    let laneWatermark = new Date(Date.now() - LANE_OVERLAP_MS).toISOString();
    let closed = false;
    let polling = false;
    let lanePolling = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let recheckTimer: ReturnType<typeof setInterval> | undefined;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      // `no-transform` as well as `no-cache`: a proxy that compresses the stream
      // buffers it, and a buffered event stream is an event stream that arrives
      // late in a batch nobody asked for.
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // nginx honours this; it is inert elsewhere and cheap.
      "x-accel-buffering": "no",
    });

    /** Every write goes through here, so a dead socket cannot throw into a timer. */
    const write = (chunk: string): void => {
      if (closed || response.writableEnded || response.destroyed) {
        return;
      }
      response.write(chunk);
    };

    const stop = (): void => {
      closed = true;
      if (pollTimer !== undefined) clearInterval(pollTimer);
      if (recheckTimer !== undefined) clearInterval(recheckTimer);
      if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
    };

    const close = (finalFrame?: string): void => {
      if (closed) {
        return;
      }
      if (finalFrame !== undefined) {
        write(finalFrame);
      }
      stop();
      if (!response.writableEnded) {
        response.end();
      }
    };

    const poll = async (): Promise<void> => {
      // A slow port must not stack polls on top of each other: two in flight
      // could both read the same cursor and send the same event twice.
      if (closed || polling) {
        return;
      }
      polling = true;
      try {
        const events = await activity.eventsAfter(workspaceId, cursor, BATCH);
        for (const event of events) {
          if (closed) {
            return;
          }
          // `id:` is what makes a reconnect resume rather than repeat: the
          // browser sends it back as `Last-Event-ID`.
          write(
            `id: ${event.workspaceSequence}\nevent: activity\ndata: ${JSON.stringify(
              serialize(event),
            )}\n\n`,
          );
          cursor = event.workspaceSequence;
        }
      } finally {
        polling = false;
      }
    };

    /**
     * The lane notification poll: what moved since the last watermark.
     *
     * `after` is exclusive, so advancing it to the last row's `recorded_at` is
     * what makes this a tail rather than a replay. A full batch may have ended
     * inside a tie on `recorded_at`, so the watermark steps back a millisecond
     * and the next poll re-reads the tie; the client drops the duplicate by
     * `laneSequence`, and re-reading is the only alternative to dropping rows
     * the limit cut in half.
     */
    const pollLanes = async (): Promise<void> => {
      if (closed || lanePolling || laneTail === undefined) {
        return;
      }
      lanePolling = true;
      try {
        const changes = await laneTail.changedAfter({
          workspaceId,
          after: laneWatermark,
          limit: BATCH,
        });
        for (const change of changes) {
          if (closed) {
            return;
          }
          // No `id:`: the lane cursor is `event.laneSequence`, inside the
          // payload. An `id:` here would be replayed as the activity cursor on
          // reconnect and skip activity events.
          write(`event: lane\ndata: ${JSON.stringify(change)}\n\n`);
          laneWatermark = change.event.recordedAt;
        }
        if (changes.length === BATCH) {
          laneWatermark = new Date(Date.parse(laneWatermark) - 1).toISOString();
        }
      } finally {
        lanePolling = false;
      }
    };

    const recheck = async (): Promise<void> => {
      if (closed) {
        return;
      }
      const membership = await memberships.findMembership(userId, workspaceId);
      if (membership === undefined || membership.removedAt !== undefined) {
        // ADR-0003, satisfied rather than deferred: the socket is closed. The
        // frame before it exists so a connected client can tell a revocation
        // from a network drop — one should not be retried, the other should.
        close(`event: revoked\ndata: ${JSON.stringify({ reason: "membership-removed" })}\n\n`);
      }
    };

    // The reconnect hint, before anything else. A client that never receives an
    // event still learns how long to wait if the connection drops.
    write(`retry: ${config.pollMs}\n\n`);

    // The capability frame, before any event: a client must be able to tell "no
    // lane frames because nothing moved" from "no lane frames because this
    // deployment has no lane log", which is the difference between waiting and
    // keeping its own reads.
    write(`event: ready\ndata: ${JSON.stringify({ lanes: laneTail !== undefined })}\n\n`);

    pollTimer = setInterval(() => {
      void poll();
      void pollLanes();
    }, config.pollMs);
    recheckTimer = setInterval(() => void recheck(), config.recheckMs);
    heartbeatTimer = setInterval(() => write(": keep-alive\n\n"), config.heartbeatMs);

    // The client hung up. Timers outlive a socket unless they are cleared, and a
    // leaked poll per disconnect is a slow leak in a process that never restarts.
    request.on("close", () => stop());
    request.on("error", () => stop());
    // `close` on the request does not always fire on every platform. The
    // response closing is the same hang-up from the other side.
    response.on("close", () => stop());

    // The backlog goes out immediately rather than after one poll interval: a
    // client that reconnects with a cursor should not wait to be caught up.
    void poll();
    void pollLanes();
  };

  return { attach };
};
