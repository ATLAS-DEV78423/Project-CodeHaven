import type { WorkspaceAction } from "@codehaven/collaboration-domain";
import { coordinationEventSchema } from "@codehaven/contracts";
import { allowedFor, type ServiceActor } from "./authorization.ts";
import type {
  ActivityPort,
  LanePort,
  MembershipPort,
  SessionPort,
  StoredActivityEvent,
} from "./ports.ts";

/**
 * The durable activity log: append, and replay from a cursor.
 *
 * APPEND IS NOT A ROUTE, ON PURPOSE
 *
 * There is no `POST /activity`. A durable log that a client can write is a log a
 * client can forge — it could claim a claim was granted, or that a checkpoint was
 * decided. Events are appended by the service that performed the mutation, and
 * the log records what the server did. The replay half is public and read-only.
 *
 * That is also why `append` re-checks authorization even though its caller has
 * already done so for the mutation it just performed: a service bug must not be
 * able to append an event under a permission the caller never held.
 *
 * TWO THINGS THE LOG OWNS AND THE PRODUCER DOES NOT
 *
 * `workspaceSequence` is assigned here (at the port) because it is the server's
 * ordering of everything in a workspace. `sessionSequence` is the producer's
 * number, validated rather than assigned: the coordination engine stamps
 * `events.length + 1` and its replay refuses anything else, so a log that
 * renumbered events could not feed the engine that produced them (ADR-0004).
 *
 * A GAP IS A CLIENT'S JUDGEMENT, AND THE RESPONSE MAKES IT POSSIBLE
 *
 * Gaplessness is a contract, not a constraint: a rolled-back transaction can
 * leave a hole. The server cannot know which holes a given client has seen, so it
 * reports `nextCursor` and `latest` and lets the client decide. `caughtUp` is the
 * one comparison worth doing server-side, because "am I done" is asked every
 * time and answered wrong every time someone subtracts two numbers by hand.
 * `createEventCursor` in the domain already models the vocabulary — `applied`,
 * `duplicate`, `gap`, `delayed` — and the durable half must not invent a fifth.
 */

export type ActivityRejection =
  | "forbidden"
  | "not_found"
  | "invalid"
  /** The producer's session sequence is not the next one in that session's log. */
  | "not_monotonic"
  /** The event id is already used by a different event. */
  | "event_id_reused";

export type ActivityOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason: ActivityRejection;
      /** For `not_monotonic`: the number the log expected. */
      readonly expected?: number;
    };

/** One page of the log, plus what a client needs to know where it stands. */
export type ActivityPage = {
  readonly events: readonly StoredActivityEvent[];
  /** The last sequence in this page, or the requested cursor when the page is empty. */
  readonly nextCursor: number;
  /** The workspace's highest sequence. */
  readonly latest: number;
  readonly caughtUp: boolean;
};

export type AppendEventInput = ServiceActor & {
  /** The event as the producer built it. Validated here, not trusted. */
  readonly event: unknown;
  /** The outbox row's id, minted by the caller so the server owns id minting. */
  readonly outboxId: string;
};

export type ReadActivityInput = ServiceActor & {
  readonly after: number;
  readonly limit: number;
};

export type CollaborationActivityService = {
  readonly append: (input: AppendEventInput) => Promise<ActivityOutcome<StoredActivityEvent>>;
  readonly read: (input: ReadActivityInput) => Promise<ActivityOutcome<ActivityPage>>;
};

export type CollaborationActivityServiceOptions = {
  readonly activity: ActivityPort;
  readonly sessions: SessionPort;
  readonly lanes: LanePort;
  readonly memberships: MembershipPort;
};

/** The page size a client gets when it does not ask. */
export const DEFAULT_ACTIVITY_LIMIT = 100;

/** The largest page the log will serve. A bigger ask is clamped, not refused. */
export const MAX_ACTIVITY_LIMIT = 500;

const ok = <T>(value: T): ActivityOutcome<T> => ({ ok: true, value });
const refuse = <T>(reason: ActivityRejection): ActivityOutcome<T> => ({ ok: false, reason });

/**
 * The action an event of this type required.
 *
 * Every coordination event is a session mutation, so `session.update` covers the
 * claim, intent, handoff and checkpoint family. The memory variants are narrower
 * on purpose: an approval event is owner-only, and letting an editor append one
 * would mint an approval the memory policy would have refused. Wave E does not
 * exist yet, which is exactly why the guard belongs here now rather than after
 * the first event of that shape is written.
 */
const actionForType = (type: string): WorkspaceAction => {
  if (type === "memory.claim.approved" || type === "memory.checkpoint.decided") {
    return "memory.approve";
  }
  if (type === "memory.intent.published" || type === "memory.claim.requested") {
    return "memory.propose";
  }
  return "session.update";
};

export const createCollaborationActivityService = (
  options: CollaborationActivityServiceOptions,
): CollaborationActivityService => {
  const { activity, sessions, lanes, memberships } = options;

  const append = async (input: AppendEventInput): Promise<ActivityOutcome<StoredActivityEvent>> => {
    // The schema is the authority on what an event is. Parsing rather than
    // trusting the declared type is not paranoia: the eventual producer is the
    // bridge over IPC, and a cast is not a validation.
    const parsed = coordinationEventSchema.safeParse(input.event);
    if (!parsed.success) {
      return refuse("invalid");
    }
    const event = parsed.data;

    // Two tenant facts, checked before any store is read. An event naming
    // another workspace is a cross-tenant write, and one naming another actor is
    // a forged attribution — a log that accepts either is not evidence.
    if (event.workspaceId !== input.workspaceId) {
      return refuse("forbidden");
    }
    if (event.actorId !== input.actorUserId) {
      return refuse("forbidden");
    }

    if (!(await allowedFor(memberships, input, actionForType(event.type), "activity"))) {
      return refuse("forbidden");
    }

    const session = await sessions.findSession(input.workspaceId, event.sessionId);
    if (session === undefined) {
      return refuse("not_found");
    }
    // A closed session still accepts events: ending is itself an event, and the
    // log records what happened rather than what is still permitted.

    const laneId = "laneId" in event.payload ? event.payload.laneId : undefined;
    if (laneId !== undefined) {
      const lane = await lanes.findLane(input.workspaceId, laneId);
      if (lane === undefined || lane.sessionId !== event.sessionId) {
        return refuse("not_found");
      }
    }

    const result = await activity.append({
      outboxId: input.outboxId,
      eventId: event.eventId,
      workspaceId: input.workspaceId,
      sessionId: event.sessionId,
      ...(laneId === undefined ? {} : { laneId }),
      actorId: event.actorId,
      type: event.type,
      schemaVersion: event.schemaVersion,
      sessionSequence: event.sequence,
      payload: event.payload,
      occurredAt: event.occurredAt,
    });

    switch (result.status) {
      case "appended":
      case "duplicate":
        // A duplicate is a success: the producer retried, and the event it
        // retried is the event that is stored.
        return ok(result.event);
      case "event-id-reused":
        return refuse("event_id_reused");
      case "session-sequence":
        return { ok: false, reason: "not_monotonic", expected: result.expected };
    }
  };

  const read = async (input: ReadActivityInput): Promise<ActivityOutcome<ActivityPage>> => {
    if (!(await allowedFor(memberships, input, "activity.read", "activity"))) {
      return refuse("forbidden");
    }
    if (!Number.isInteger(input.after) || input.after < 0) {
      return refuse("invalid");
    }
    if (!Number.isInteger(input.limit) || input.limit < 1) {
      return refuse("invalid");
    }

    const limit = Math.min(input.limit, MAX_ACTIVITY_LIMIT);
    const events = await activity.eventsAfter(input.workspaceId, input.after, limit);
    const latest = await activity.latestSequence(input.workspaceId);
    const nextCursor = events.at(-1)?.workspaceSequence ?? input.after;

    return ok({ events, nextCursor, latest, caughtUp: nextCursor >= latest });
  };

  return { append, read };
};

/** Exported for the route's cursor parsing, so the two cannot disagree. */
export const parseCursor = (raw: string | null, fallback: number): number | undefined => {
  if (raw === null || raw === "") {
    return fallback;
  }
  // `Number("")` is 0 and `Number("1e3")` is 1000; a cursor is a non-negative
  // integer written in digits, so it is checked as text before it is a number.
  if (!/^\d{1,15}$/.test(raw)) {
    return undefined;
  }
  return Number(raw);
};
