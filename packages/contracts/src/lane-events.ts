import { z } from "zod";
import { agentEventSchema } from "./capabilities.ts";
import { eventIdSchema, uuidSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/**
 * The durable lane-event wire contract (ADR-0009).
 *
 * WHY THIS IS A SEPARATE FILE FROM `capabilities.ts`
 *
 * `agentEventSchema` is the adapter's normalized event: what a provider's run
 * produced, before anything is durable. This file adds only the transport
 * envelope a producer needs to make delivery retryable — an idempotency key, an
 * opaque run identity and the producer's run sequence — and the row the server
 * stamps in return. The event's own fields are not redefined here: they are
 * taken from `agentEventSchema` by spread, so a field added to the adapter
 * contract arrives here without a second declaration to keep in step.
 *
 * AN ABSOLUTE PATH, A PROMPT AND A TRANSCRIPT HAVE NO WAY IN
 *
 * The envelope is a strict object with eight keys and no free-form field beyond
 * the event's own 500-character status line. `changedPaths` is the existing
 * repository-relative path contract, which refuses an absolute path, a drive
 * letter and an escaping segment. There is no `payload`, no `metadata` and no
 * `text` field, so a provider's native frame, rendered instruction, tool output
 * or stderr cannot be carried even by a caller that tries. Rejected values are
 * never echoed: the route answers with a code, and the log carries counts.
 */

/**
 * The opaque CodeHaven run id.
 *
 * NOT a provider session id, and branded apart from the contract's other ids so
 * the two cannot be passed for each other. A provider's native session id is
 * free-form text that identifies a process the server cannot verify; this is a
 * uuid the PRODUCER mints, fresh for each execution and sent with every envelope
 * (ADR-0009 §3), so a resumed run starts a new one (ADR-0009 §4). The server
 * stores it and never invents one: the run it names began somewhere the server
 * cannot see.
 */
export const runIdSchema = uuidSchema.brand<"RunId">();

export type RunId = z.infer<typeof runIdSchema>;

/** The largest page a lane replay serves; the service clamps to it rather than refusing. */
export const LANE_EVENT_PAGE_LIMIT = 500;

/**
 * The transport envelope: one normalized event, addressed to one lane.
 *
 * `eventId` is the immutable idempotency key — a retry carries the same one and
 * the original row is returned — and `runSequence` is the producer's own number,
 * starting at 1 for each run. Neither is a lane cursor: `laneSequence` is the
 * server's, and it does not exist until the row is stored.
 */
export const laneEventEnvelopeSchema = z.strictObject({
  eventId: eventIdSchema,
  runId: runIdSchema,
  runSequence: z.number().int().min(1),
  ...agentEventSchema.shape,
});

export type LaneEventEnvelope = z.infer<typeof laneEventEnvelopeSchema>;

/**
 * A stored lane event: the envelope plus the two facts only the server knows.
 *
 * `laneSequence` is that lane's durable cursor and is never renumbered;
 * `recordedAt` is the server's clock at the insert, which is what tells a
 * delayed delivery from a slow producer alongside the provider's `occurredAt`.
 */
export const laneEventRecordSchema = z.strictObject({
  ...laneEventEnvelopeSchema.shape,
  laneSequence: z.number().int().min(1),
  recordedAt: isoTimestampSchema,
});

export type LaneEventRecord = z.infer<typeof laneEventRecordSchema>;

/**
 * One replay page, in the same vocabulary as the durable activity replay.
 *
 * `nextCursor` is the last `laneSequence` in this page (or the requested cursor
 * when the page is empty), `latest` is the lane's highest, and `caughtUp` is the
 * server's answer to "am I done" — the one comparison worth doing here because
 * every client gets it wrong eventually.
 */
export const laneEventReplaySchema = z.strictObject({
  events: z.array(laneEventRecordSchema).max(LANE_EVENT_PAGE_LIMIT),
  nextCursor: z.number().int().min(0),
  latest: z.number().int().min(0),
  caughtUp: z.boolean(),
});

export type LaneEventReplay = z.infer<typeof laneEventReplaySchema>;

/**
 * The three conflicts an append can report, and no others.
 *
 * `event_id_reused` is an id already stored with DIFFERENT content — a collision
 * or an attempt to overwrite, not a retry. `run_sequence_conflict` is a run
 * number that is not the next one for that run: a gap, a duplicate, or an event
 * for a run that was already interrupted. `lane_left` is a new event for a lane
 * that has left — a terminal event may still finish an in-flight run, but the
 * lane accepts nothing new (ADR-0009 §2). All three are machine-readable so a
 * client can decide deliberately instead of re-sending in a loop.
 */
export const laneEventConflictSchema = z.enum([
  "event_id_reused",
  "run_sequence_conflict",
  "lane_left",
]);

export type LaneEventConflict = z.infer<typeof laneEventConflictSchema>;
