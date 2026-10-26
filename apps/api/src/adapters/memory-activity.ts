import type { SessionId, WorkspaceId } from "@codehaven/contracts";
import type {
  ActivityAppendInput,
  ActivityAppendResult,
  ActivityPort,
  OutboxStatus,
  StoredActivityEvent,
  StoredOutboxEvent,
} from "../ports.ts";

/**
 * The in-memory reference implementation of `ActivityPort`.
 *
 * Same role as the other memory adapters, with one property that matters more
 * here than anywhere else: `append` performs the dedupe, the two sequence
 * decisions, the event write and the outbox write with no `await` between them.
 * That is the in-memory form of "one transaction" — a Postgres adapter must
 * achieve the same with `begin`/`commit`, and a test that passes here but fails
 * there is a missing transaction rather than a different implementation.
 *
 * The clock is injected rather than read per call, because `recordedAt` is the
 * store's stamp: a caller must not be able to backdate a row by passing a time.
 */

/** Whether two events are the same event, for the duplicate-versus-reuse split. */
const sameEvent = (existing: StoredActivityEvent, input: ActivityAppendInput): boolean =>
  existing.type === input.type &&
  existing.actorId === input.actorId &&
  existing.sessionId === input.sessionId &&
  existing.sessionSequence === input.sessionSequence &&
  existing.occurredAt === input.occurredAt &&
  JSON.stringify(existing.payload) === JSON.stringify(input.payload);

/** A `ActivityPort` backed by two maps, plus the state tests assert against. */
export type MemoryActivityPort = ActivityPort & {
  readonly events: Map<string, StoredActivityEvent>;
  readonly outbox: Map<string, StoredOutboxEvent>;
};

export const createMemoryActivityPort = (options?: {
  readonly now?: () => Date;
}): MemoryActivityPort => {
  const now = options?.now ?? ((): Date => new Date());
  const events = new Map<string, StoredActivityEvent>();
  const outbox = new Map<string, StoredOutboxEvent>();

  const inWorkspace = (workspaceId: WorkspaceId): StoredActivityEvent[] =>
    [...events.values()].filter((event) => event.workspaceId === workspaceId);

  const latestSequence = async (workspaceId: WorkspaceId): Promise<number> =>
    inWorkspace(workspaceId).reduce(
      (highest, event) => Math.max(highest, event.workspaceSequence),
      0,
    );

  return {
    events,
    outbox,

    append: async (input): Promise<ActivityAppendResult> => {
      // Every read, every decision and both writes below run with no `await`
      // between them. That is the in-memory form of a transaction: an `await`
      // here would let a second append read the same maxima and hand out the
      // same sequence, which is exactly the race the unique constraint exists to
      // catch in Postgres. Keep this function free of `await` inside the body.
      const existing = events.get(input.eventId);
      if (existing !== undefined) {
        return sameEvent(existing, input)
          ? { status: "duplicate", event: existing }
          : { status: "event-id-reused", event: existing };
      }

      const inScope = [...events.values()].filter(
        (event) => event.workspaceId === input.workspaceId,
      );

      if (input.sessionId === undefined) {
        if (input.sessionSequence !== undefined) {
          // A session-less event claiming a position in a session log it is not
          // part of. The table's paired check refuses this; so does the port.
          return { status: "session-sequence", expected: 0 };
        }
      } else if (input.sessionSequence !== undefined) {
        // Only a row that CLAIMS a position in the engine's log is checked
        // against it. A session-bound row with no number is an agent event: it
        // is reported to the session, not produced by the engine, so it takes no
        // position in the engine's sequence (ADR-0009, amended).
        const highest = inScope
          .filter((event) => event.sessionId === input.sessionId)
          .reduce((top, event) => Math.max(top, event.sessionSequence ?? 0), 0);
        if (input.sessionSequence !== highest + 1) {
          return { status: "session-sequence", expected: highest + 1 };
        }
      }

      const recordedAt = now().toISOString();
      const event: StoredActivityEvent = {
        eventId: input.eventId,
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        type: input.type,
        schemaVersion: input.schemaVersion,
        workspaceSequence:
          inScope.reduce((top, entry) => Math.max(top, entry.workspaceSequence), 0) + 1,
        payload: input.payload,
        occurredAt: input.occurredAt,
        recordedAt,
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
        ...(input.laneId === undefined ? {} : { laneId: input.laneId }),
        ...(input.sessionSequence === undefined ? {} : { sessionSequence: input.sessionSequence }),
      };
      events.set(event.eventId, event);

      // Enqueued in the same step: an event without a queue row is permanently
      // undelivered, and there is no way to append without this line.
      outbox.set(input.outboxId, {
        outboxId: input.outboxId,
        workspaceId: input.workspaceId,
        eventId: event.eventId,
        status: "pending",
        attempts: 0,
        availableAt: recordedAt,
        createdAt: recordedAt,
      });

      return { status: "appended", event };
    },

    findEvent: async (workspaceId, eventId) => {
      const event = events.get(eventId);
      return event?.workspaceId === workspaceId ? event : undefined;
    },

    eventsAfter: async (workspaceId, afterSequence, limit) =>
      inWorkspace(workspaceId)
        .filter((event) => event.workspaceSequence > afterSequence)
        .sort((left, right) => left.workspaceSequence - right.workspaceSequence)
        .slice(0, limit),

    latestSequence,

    latestSessionSequence: async (workspaceId, sessionId: SessionId) =>
      inWorkspace(workspaceId)
        .filter((event) => event.sessionId === sessionId)
        .reduce((highest, event) => Math.max(highest, event.sessionSequence ?? 0), 0),

    listOutbox: async (workspaceId, filter?: { readonly status?: OutboxStatus }) =>
      [...outbox.values()]
        .filter(
          (row) =>
            row.workspaceId === workspaceId &&
            (filter?.status === undefined || row.status === filter.status),
        )
        .sort((left, right) =>
          left.availableAt === right.availableAt
            ? left.outboxId.localeCompare(right.outboxId)
            : left.availableAt.localeCompare(right.availableAt),
        ),

    markDelivered: async (workspaceId, outboxId, at) => {
      const row = outbox.get(outboxId);
      if (row?.workspaceId !== workspaceId || row.status === "delivered") {
        return false;
      }
      outbox.set(outboxId, { ...row, status: "delivered", deliveredAt: at });
      return true;
    },

    markFailed: async (workspaceId, outboxId, errorCode, availableAt) => {
      const row = outbox.get(outboxId);
      // A delivered row is refused, matching `outbox_events`: a failed status
      // that still carries a delivery stamp is not a state the table allows.
      if (row?.workspaceId !== workspaceId || row.status === "delivered") {
        return false;
      }
      outbox.set(outboxId, {
        ...row,
        status: "failed",
        attempts: row.attempts + 1,
        lastErrorCode: errorCode,
        availableAt,
      });
      return true;
    },
  };
};
