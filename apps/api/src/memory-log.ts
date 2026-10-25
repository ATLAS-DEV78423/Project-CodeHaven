import type { MemoryEvent, MemoryItem } from "@codehaven/contracts";
import { memoryEventSchema } from "@codehaven/contracts";
import { canonicalEventJson, createMemoryProjection } from "@codehaven/memory-core";
import type { MemoryEventDraft, MemoryStoreRejection } from "./ports.ts";

/**
 * The one implementation of "what happens when an event is appended".
 *
 * Both stores — Postgres and the in-memory double the route tests use — call
 * this, so the rules about sequences, duplicates and refusals exist once. A
 * second copy of them is how a test double starts agreeing with itself instead
 * of with production: the same mistake written twice passes twice.
 *
 * The order is the design:
 *
 * 1. **Duplicate before sequence.** An event id the log already holds is either
 *    the same event (a retry, and a success) or a different event wearing a used
 *    id (a refusal). Neither case needs a new sequence, and computing one first
 *    would move the log's head for an event that is not going in.
 * 2. **The sequence is the workspace's**, assigned here, so the number the
 *    projection validates is the number the log will hold.
 * 3. **Validated before written.** The contract's schema runs on the event with
 *    its real sequence, so a refusal is a refusal rather than a row somebody
 *    discovers on the next read.
 * 4. **Replayed before written.** The projection decides the domain rules — a
 *    gap, a private scope — and produces the items the caller will persist.
 */

/** An event's identity for duplicate detection: everything except its place in the log. */
const identityOf = (event: {
  readonly eventId: string;
  readonly sessionId?: string | undefined;
  readonly type: string;
  readonly schemaVersion: number;
  readonly actorId: string;
  readonly idempotencyKey: string;
  readonly occurredAt: string;
  readonly payload: unknown;
}): string =>
  canonicalEventJson({
    eventId: event.eventId,
    sessionId: event.sessionId ?? null,
    type: event.type,
    schemaVersion: event.schemaVersion,
    actorId: event.actorId,
    idempotencyKey: event.idempotencyKey,
    // As an instant, not as a string: a producer that wrote `…00Z` and a row
    // that round-tripped as `…00.000Z` are the same moment, and a retry must not
    // be refused over a spelling.
    occurredAt: new Date(event.occurredAt).toISOString(),
    payload: event.payload,
  });

/** What an append did. */
export type MemoryLogOutcome =
  | {
      readonly status: "appended" | "duplicate";
      readonly sequence: number;
      /** The log including the event, when one was appended. */
      readonly events: readonly MemoryEvent[];
      /** The projection's items, when one was appended. */
      readonly items: readonly MemoryItem[];
    }
  | {
      readonly status: "rejected";
      readonly code: MemoryStoreRejection;
      readonly message: string;
    };

/**
 * Append one draft to a log, or refuse it.
 *
 * `events` is the workspace's log in sequence order. The caller persists what
 * comes back; this function performs no I/O and holds no state.
 */
export const appendToLog = (
  events: readonly MemoryEvent[],
  draft: MemoryEventDraft,
): MemoryLogOutcome => {
  const existing = events.find((event) => event.eventId === draft.eventId);
  if (existing !== undefined) {
    if (identityOf(existing) === identityOf(draft)) {
      return {
        status: "duplicate",
        sequence: existing.sequence,
        events,
        items: [],
      };
    }
    return {
      status: "rejected",
      code: "event_id_reuse",
      message: `event ${draft.eventId} was already recorded with different content`,
    };
  }

  const sequence = (events.at(-1)?.sequence ?? 0) + 1;
  const parsed = memoryEventSchema.safeParse({ ...draft, sequence });
  if (!parsed.success) {
    return {
      status: "rejected",
      code: "invalid_event",
      message: parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; "),
    };
  }

  const projection = createMemoryProjection({ workspaceId: draft.workspaceId });
  const applied = projection.applyBatch([...events, parsed.data]);
  if (applied.status === "rejected") {
    return { status: "rejected", code: applied.code, message: applied.message };
  }

  return {
    status: "appended",
    sequence,
    events: [...events, parsed.data],
    items: applied.value.items,
  };
};
