// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the batch byte cap can use Buffer.byteLength.
/// <reference types="node" />
import { z } from "zod";
import { agentEventSchema } from "./capabilities.ts";
import { eventIdSchema } from "./ids.ts";

/**
 * What a lane reports about one agent run — ADR-0009, amended.
 *
 * One event per entry, with the event's own id so a retry after a lost answer is
 * idempotent rather than a second line: the client mints the id before it sends,
 * and the append path refuses the same id twice with different content.
 *
 * The batch is bounded twice, by count and by bytes. The count keeps one frame
 * one request; the byte budget keeps a batch of two hundred changed paths from
 * being a legal-looking request that no transport will carry.
 */

/** The most events one append may carry. */
export const LANE_AGENT_EVENTS_MAX = 20;

/** The most bytes one batch may serialize to. */
export const LANE_AGENT_EVENTS_MAX_BYTES = 32_768;

/**
 * The serialized size of a batch in bytes, or Infinity when it cannot be
 * serialized.
 *
 * A cyclic payload makes `JSON.stringify` throw; measuring through this helper
 * keeps that inside the schema, so the batch is refused with a typed error
 * instead of a raw `TypeError` escaping `safeParse`.
 */
const batchBytes = (events: unknown): number => {
  try {
    return Buffer.byteLength(JSON.stringify(events), "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};

export const laneAgentEventSchema = z.strictObject({
  eventId: eventIdSchema,
  event: agentEventSchema,
});

export const laneAgentEventsBodySchema = z
  .strictObject({
    events: z.array(laneAgentEventSchema).min(1).max(LANE_AGENT_EVENTS_MAX),
  })
  .refine((body) => batchBytes(body.events) <= LANE_AGENT_EVENTS_MAX_BYTES, "batch is too large");

export type LaneAgentEvent = z.infer<typeof laneAgentEventSchema>;
export type LaneAgentEventsBody = z.infer<typeof laneAgentEventsBodySchema>;
