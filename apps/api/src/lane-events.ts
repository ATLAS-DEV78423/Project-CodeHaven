import {
  type AgentEvent,
  LANE_EVENT_PAGE_LIMIT,
  type LaneEventConflict,
  type LaneEventEnvelope,
  type LaneEventRecord,
  type LaneEventReplay,
  type LaneId,
  laneEventEnvelopeSchema,
  laneIdSchema,
  type SessionId,
  sessionIdSchema,
  type WorkspaceId,
} from "@codehaven/contracts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  LaneAgentStatus,
  LaneEventPort,
  LanePort,
  MembershipPort,
  SessionPort,
} from "./ports.ts";

/**
 * The lane-event service: the ingestion and replay boundary for agent events
 * (ADR-0009).
 *
 * WHY THIS IS NOT THE ACTIVITY LOG
 *
 * `activity_events` is the coordination log. It carries the engine's per-session
 * sequence and its events are coordination facts; a client cannot append to it.
 * A normalized provider event is a different producer with a different ordering
 * (one lane cursor, one run sequence) and a different authorization rule (the
 * lane's own actor). Folding it in would either misuse the engine's sequence or
 * let a provider status read as a coordination decision — so the log stays
 * single-purpose and this surface has its own store.
 *
 * WHAT AUTHORIZES WHAT
 *
 * Both methods authorize against the caller's LIVE membership, never the role
 * cached on the device. Per ADR-0009 §2:
 *
 * - POST is `session.update` AND the caller must be the lane's `actorId` AND a
 *   live participant of the session. Being an editor is not enough: a lane runs
 *   an agent, and only the person who started that agent may feed it.
 * - GET is `session.read` and names one lane in one session. A member may read
 *   the lane; they do not have to be its actor.
 *
 * An absent session or lane and a lane from another session or workspace are all
 * `not_found`, with no distinction in the response. A lane that exists here but
 * belongs to someone else is `forbidden` — the caller can see it, they just
 * cannot write it — which is not a fact about another tenant.
 *
 * WHAT MAY TRAVEL
 *
 * `laneEventEnvelopeSchema` is strict and closed. It carries the event type, the
 * agent state, a provider timestamp, an optional 500-character status line and
 * an optional bounded list of repository-relative paths. There is no field for a
 * prompt, a transcript, a tool result, a native frame or a credential, so a
 * caller cannot send one and this service could not store it. A refused value is
 * never echoed: the outcome carries a reason code, and the route sends a fixed
 * message.
 */

export type LaneEventRejection = "forbidden" | "not_found" | "invalid" | "session_closed";

/**
 * A refusal, or a conflict that names its machine-readable reason.
 *
 * Conflict is a separate variant rather than a member of the rejection union
 * because the caller acts on it differently: a retry will not help, and the code
 * says what to do (new event id, correct run sequence, or the lane has left).
 */
export type LaneEventOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: LaneEventRejection }
  | { readonly ok: false; readonly reason: "conflict"; readonly conflict: LaneEventConflict };

export type AppendLaneEventInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  /** The envelope as it arrived. Validated here, so the route holds no rule. */
  readonly event: unknown;
};

export type ReadLaneEventsInput = ServiceActor & {
  readonly sessionId: SessionId;
  readonly laneId: LaneId;
  /** Exclusive: only rows with a greater `laneSequence` are returned. */
  readonly after: number;
  /** Clamped to `LANE_EVENT_PAGE_LIMIT`; a larger page is not an error. */
  readonly limit: number;
};

export type LaneEventService = {
  readonly append: (input: AppendLaneEventInput) => Promise<LaneEventOutcome<LaneEventRecord>>;
  readonly read: (input: ReadLaneEventsInput) => Promise<LaneEventOutcome<LaneEventReplay>>;
};

export type LaneEventServiceOptions = {
  readonly laneEvents: LaneEventPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
};

const ok = <T>(value: T): LaneEventOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: LaneEventRejection): LaneEventOutcome<T> => ({ ok: false, reason });
const conflict = <T>(reason: LaneEventConflict): LaneEventOutcome<T> => ({
  ok: false,
  reason: "conflict",
  conflict: reason,
});

/**
 * The lane projection an event implies, or `undefined` when it implies none.
 *
 * ADR-0009 §4: running is `working`; waiting-approval and blocked are `waiting`;
 * terminal outcomes are `idle`. Two overrides matter:
 *
 * - `session_started` is always `working`, because the run it creates is
 *   `running` regardless of the state the adapter stamped on the frame.
 * - `session_error` changes NOTHING. It is durable diagnostic evidence, and a
 *   lane that reported `idle` on it would look like a clean finish — which is
 *   the distinction between a failure and an interruption that the durable
 *   history exists to keep.
 */
const projectionFor = (event: AgentEvent): LaneAgentStatus | undefined => {
  switch (event.type) {
    case "session_error":
      return undefined;
    case "session_finished":
      return "idle";
    case "session_started":
      return "working";
    case "browser_activity":
      break;
    case "approval_waiting":
      return "waiting";
    case "status_changed":
    case "progress_summary":
    case "files_changed":
      break;
  }
  switch (event.agentState) {
    case "queued":
    case "running":
      return "working";
    case "waiting-approval":
    case "blocked":
      return "waiting";
    case "completed":
    case "failed":
    case "cancelled":
      return "idle";
  }
};

/**
 * Whether two envelopes are the SAME stored event.
 *
 * The idempotency rule is "same `eventId` and identical immutable envelope", so
 * this is the definition of identical — one function, used by every adapter, so
 * the memory and Postgres stores cannot disagree about what a retry is. The
 * provider timestamp is compared as an instant rather than as text: a
 * `timestamptz` column stores microseconds, and a caller that sent a longer
 * fractional second must not read back as "different content".
 */
export const sameLaneEventEnvelope = (left: LaneEventEnvelope, right: LaneEventEnvelope): boolean =>
  left.eventId === right.eventId &&
  left.runId === right.runId &&
  left.runSequence === right.runSequence &&
  left.type === right.type &&
  left.browserActivity === right.browserActivity &&
  left.agentState === right.agentState &&
  Date.parse(left.occurredAt) === Date.parse(right.occurredAt) &&
  (left.detail ?? null) === (right.detail ?? null) &&
  JSON.stringify(left.changedPaths ?? []) === JSON.stringify(right.changedPaths ?? []);

export const createLaneEventService = (options: LaneEventServiceOptions): LaneEventService => {
  const { laneEvents, sessions, lanes, memberships } = options;

  const allowed = (input: ServiceActor, action: "session.read" | "session.update") =>
    allowedFor(memberships, input, action, "session");

  /**
   * The session and lane named by the path, or `not_found`.
   *
   * The lane is looked up by workspace and then compared with the path session,
   * so a lane id from another session in the SAME workspace is answered exactly
   * like an id that does not exist. That comparison is the whole of "a member may
   * read only the named lane in the named session".
   */
  const openScope = async (input: {
    readonly workspaceId: WorkspaceId;
    readonly sessionId: SessionId;
    readonly laneId: LaneId;
  }) => {
    const session = await sessions.findSession(input.workspaceId, input.sessionId);
    if (session === undefined) {
      return undefined;
    }
    const lane = await lanes.findLane(input.workspaceId, input.laneId);
    if (lane === undefined || lane.sessionId !== input.sessionId) {
      return undefined;
    }
    return { session, lane };
  };

  const append = async (
    input: AppendLaneEventInput,
  ): Promise<LaneEventOutcome<LaneEventRecord>> => {
    if (!(await allowed(input, "session.update"))) {
      return refuse("forbidden");
    }
    if (!sessionIdSchema.safeParse(input.sessionId).success) {
      return refuse("invalid");
    }
    if (!laneIdSchema.safeParse(input.laneId).success) {
      return refuse("invalid");
    }
    const parsed = laneEventEnvelopeSchema.safeParse(input.event);
    if (!parsed.success) {
      return refuse("invalid");
    }

    const scope = await openScope(input);
    if (scope === undefined) {
      return refuse("not_found");
    }
    // Only the lane's own actor feeds it. An owner may stop someone else's agent
    // through the coordination surface; that is a different operation with a
    // checkpoint, and this route must not become a way around it.
    if (scope.lane.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }
    const participant = await sessions.findParticipant(
      input.workspaceId,
      input.sessionId,
      input.actorUserId,
    );
    if (participant === undefined || participant.removedAt !== undefined) {
      return refuse("forbidden");
    }

    // A closed session is history. A terminal event for an in-flight run still
    // lands (the adapter's run-sequence check keeps it honest), but a new run
    // does not start after closure.
    if (scope.session.state === "closed" && parsed.data.type === "session_started") {
      return refuse("session_closed");
    }

    const agentStatus = projectionFor(parsed.data);
    const result = await laneEvents.append({
      workspaceId: input.workspaceId,
      sessionId: input.sessionId,
      laneId: input.laneId,
      envelope: parsed.data,
      ...(agentStatus === undefined ? {} : { agentStatus }),
    });
    if (result === undefined) {
      return refuse("not_found");
    }
    if (result.status === "conflict") {
      return conflict(result.reason);
    }
    return ok({
      ...parsed.data,
      laneSequence: result.laneSequence,
      recordedAt: result.recordedAt,
    });
  };

  const read = async (input: ReadLaneEventsInput): Promise<LaneEventOutcome<LaneEventReplay>> => {
    if (!(await allowed(input, "session.read"))) {
      return refuse("forbidden");
    }
    if (!sessionIdSchema.safeParse(input.sessionId).success) {
      return refuse("invalid");
    }
    if (!laneIdSchema.safeParse(input.laneId).success) {
      return refuse("invalid");
    }
    if (!Number.isInteger(input.after) || input.after < 0) {
      return refuse("invalid");
    }
    if (!Number.isInteger(input.limit) || input.limit < 1) {
      return refuse("invalid");
    }

    const scope = await openScope(input);
    if (scope === undefined) {
      return refuse("not_found");
    }

    const page = await laneEvents.replay({
      workspaceId: input.workspaceId,
      laneId: input.laneId,
      after: input.after,
      limit: Math.min(input.limit, LANE_EVENT_PAGE_LIMIT),
    });
    const nextCursor = page.events.at(-1)?.laneSequence ?? input.after;
    return ok({
      events: [...page.events],
      nextCursor,
      latest: page.latest,
      caughtUp: nextCursor >= page.latest,
    });
  };

  return { append, read };
};
