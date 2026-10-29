import type { AgentEvent, EventId, LaneEventEnvelope, RunId } from "@codehaven/contracts";

/**
 * Map a run's normalized events onto the durable lane-event envelopes (ADR-0009).
 *
 * PURE BY CONSTRUCTION: the two facts this cannot derive arrive as parameters. A
 * clock read would make the envelope carry the producer's time rather than the
 * provider's, and `occurredAt` is deliberately the provider's so a delayed
 * delivery stays distinguishable from a slow producer. `eventId` is injected for
 * the same reason — it is the idempotency key, so it must be stable across a
 * retry, and a generated id inside a map would make every retry a new row.
 *
 * `runSequence` starts at 1 for each run and is the producer's own number, not a
 * lane cursor: the lane cursor is the server's and does not exist until the row
 * is stored. The event's fields are spread rather than restated, so the envelope
 * gains a field only when `agentEventSchema` does.
 */
export const toLaneEventEnvelopes = (input: {
  readonly runId: RunId;
  readonly events: readonly AgentEvent[];
  readonly eventId: () => EventId;
  /**
   * The number the first event in this batch carries, minus one.
   *
   * A stream is posted one event at a time, so the producer cannot map the whole
   * run in one call; the offset lets it map a single event without re-deriving
   * the sequence of every event before it. Absent means a batch that starts the
   * run.
   */
  readonly startSequence?: number;
}): readonly LaneEventEnvelope[] =>
  input.events.map((event, index) => ({
    eventId: input.eventId(),
    runId: input.runId,
    runSequence: (input.startSequence ?? 0) + index + 1,
    ...event,
  }));
