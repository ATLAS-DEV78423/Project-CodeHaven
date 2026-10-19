// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the payload byte cap can use Buffer.byteLength.
/// <reference types="node" />
import { z } from "zod";
import { eventIdSchema, sessionIdSchema, userIdSchema, workspaceIdSchema } from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

/** Maximum serialized size of an event payload, in bytes (64 KiB). */
export const EVENT_PAYLOAD_MAX_BYTES = 65_536;

/** Maximum number of keys an event payload may carry. */
export const EVENT_PAYLOAD_MAX_KEYS = 64;

/**
 * The serialized size of a payload in bytes, or Infinity when it cannot be
 * serialized.
 *
 * A cyclic or BigInt payload makes `JSON.stringify` throw. Measuring through
 * this helper keeps that failure inside the schema, so the payload is rejected
 * with a typed error instead of a raw `TypeError` escaping `safeParse`.
 */
const payloadBytes = (payload: unknown): number => {
  try {
    return Buffer.byteLength(JSON.stringify(payload), "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
};

/** The only supported event schema version. A future version bumps this literal explicitly. */
export const eventSchemaVersionSchema = z.literal(1);

export const eventTypeSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z]+(?:\.[a-z_]+)+$/, "must be a lowercase dotted event type");

export const durableEventSchema = z
  .strictObject({
    eventId: eventIdSchema,
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema.optional(),
    sequence: z.number().int().nonnegative(),
    type: eventTypeSchema,
    schemaVersion: eventSchemaVersionSchema,
    actorId: userIdSchema,
    occurredAt: isoTimestampSchema,
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .refine(
    (event) => Object.keys(event.payload).length <= EVENT_PAYLOAD_MAX_KEYS,
    "payload has too many keys",
  )
  .refine(
    (event) => payloadBytes(event.payload) <= EVENT_PAYLOAD_MAX_BYTES,
    "payload is too large",
  );

export const eventCursorSchema = z.strictObject({
  workspaceId: workspaceIdSchema,
  lastSequence: z.number().int().nonnegative(),
});

export type DurableEvent = z.infer<typeof durableEventSchema>;
export type EventCursor = z.infer<typeof eventCursorSchema>;
