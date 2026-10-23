import { z } from "zod";
/** Maximum serialized size of an event payload, in bytes (64 KiB). */
export declare const EVENT_PAYLOAD_MAX_BYTES = 65536;
/** Maximum number of keys an event payload may carry. */
export declare const EVENT_PAYLOAD_MAX_KEYS = 64;
/** The only supported event schema version. A future version bumps this literal explicitly. */
export declare const eventSchemaVersionSchema: z.ZodLiteral<1>;
export declare const eventTypeSchema: z.ZodString;
export declare const durableEventSchema: z.ZodObject<{
    eventId: z.core.$ZodBranded<z.ZodString, "EventId", "out">;
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    sessionId: z.ZodOptional<z.core.$ZodBranded<z.ZodString, "SessionId", "out">>;
    sequence: z.ZodNumber;
    type: z.ZodString;
    schemaVersion: z.ZodLiteral<1>;
    actorId: z.core.$ZodBranded<z.ZodString, "UserId", "out">;
    occurredAt: z.ZodString;
    payload: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
}, z.core.$strict>;
export declare const eventCursorSchema: z.ZodObject<{
    workspaceId: z.core.$ZodBranded<z.ZodString, "WorkspaceId", "out">;
    lastSequence: z.ZodNumber;
}, z.core.$strict>;
export type DurableEvent = z.infer<typeof durableEventSchema>;
export type EventCursor = z.infer<typeof eventCursorSchema>;
//# sourceMappingURL=events.d.ts.map