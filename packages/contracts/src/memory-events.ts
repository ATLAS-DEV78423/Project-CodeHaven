import { z } from "zod";
import {
  agentIdSchema,
  eventIdSchema,
  sessionIdSchema,
  systemActorIdSchema,
  userIdSchema,
  workspaceIdSchema,
} from "./ids.ts";
import {
  conflictSetIdSchema,
  MEMORY_MAX_ANCHORS,
  MEMORY_MAX_CLAIMS,
  MEMORY_MAX_SOURCE_REFS,
  MEMORY_SECRET_PATTERN,
  memoryActorRefSchema,
  memoryAnchorSchema,
  memoryClaimInputSchema,
  memoryIdSchema,
  memoryKindSchema,
  memoryScopeSchema,
  memorySourceRefSchema,
  memoryStatementSchema,
  memoryStatusSchema,
} from "./memory.ts";
import { isoTimestampSchema } from "./schemas.ts";

export const MEMORY_EVENT_SCHEMA_VERSION = 1 as const;

export const memoryEventTypeSchema = z.enum([
  "memory.proposed",
  "memory.approved",
  "memory.rejected",
  "memory.edited",
  "memory.superseded",
  "memory.possibly_stale",
  "memory.stale_confirmed",
  "memory.refreshed",
  "memory.archived",
  "memory.conflict_opened",
  "memory.conflict_resolved",
  "memory.cursor_acknowledged",
]);

const memoryEventEnvelopeBase = {
  eventId: eventIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema.optional(),
  sequence: z.number().int().nonnegative(),
  schemaVersion: z.literal(MEMORY_EVENT_SCHEMA_VERSION),
  actorId: z.union([userIdSchema, agentIdSchema, systemActorIdSchema]),
  idempotencyKey: z.string().min(1).max(128),
  occurredAt: isoTimestampSchema,
};

/**
 * A reason code: bounded, and screened for credentials.
 *
 * The reason code travels in the durable event log, so it may not become a
 * smuggling channel for a key that happened to be pasted next to it.
 */
const memoryReasonCodeSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => !MEMORY_SECRET_PATTERN.test(value), "must not carry a credential");

/**
 * A shared memory never travels as a private one.
 *
 * The event log is workspace-scoped and is replayed by every client of that
 * workspace, so a private scope in a payload would publish a private memory.
 *
 * `portable_user` is private here, and that is not a judgement call: the
 * authorization layer already treats it as owned (`ownerOf` and `isPrivate` in
 * `collaboration-domain`'s memory policy both list it beside `user_private`),
 * and its name describes where the copy travels — with the user, between
 * workspaces — not who may read it. Leaving it out of this predicate would have
 * made the one scope designed to follow a person the one scope that leaks to a
 * workspace.
 */
const rejectPrivateScope = (
  scope: z.infer<typeof memoryScopeSchema>,
  addIssue: (path: (string | number)[], message: string) => void,
): void => {
  if (scope === "agent_private" || scope === "user_private" || scope === "portable_user") {
    addIssue(["scope"], "a shared event must not carry a private scope");
  }
};

/** The content a proposed, approved, edited, or refreshed memory carries. */
export const memoryContentPayloadSchema = z
  .strictObject({
    memoryId: memoryIdSchema,
    scope: memoryScopeSchema,
    status: memoryStatusSchema,
    kind: memoryKindSchema,
    statement: memoryStatementSchema,
    claims: z.array(memoryClaimInputSchema).max(MEMORY_MAX_CLAIMS),
    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
    confidence: z.number().min(0).max(1),
    revision: z.number().int().positive(),
    actor: memoryActorRefSchema,
    reasonCode: memoryReasonCodeSchema,
    supersedesMemoryId: memoryIdSchema.optional(),
  })
  .superRefine((payload, context) => {
    rejectPrivateScope(payload.scope, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );
  });

/** The state change a rejected, superseded, stale, or archived memory carries. */
const memoryTransitionPayloadSchema = z
  .strictObject({
    memoryId: memoryIdSchema,
    scope: memoryScopeSchema,
    status: memoryStatusSchema,
    revision: z.number().int().positive(),
    actor: memoryActorRefSchema,
    reasonCode: memoryReasonCodeSchema,
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS).optional(),
    supersedesMemoryId: memoryIdSchema.optional(),
    conflictSetId: conflictSetIdSchema.optional(),
    acceptedMemoryId: memoryIdSchema.optional(),
  })
  .superRefine((payload, context) => {
    rejectPrivateScope(payload.scope, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );
  });

/** The cursor event carries nothing but the sequence it acknowledges. */
const memoryCursorPayloadSchema = z.strictObject({
  sequence: z.number().int().nonnegative(),
});

const memoryEventPayloadSchema = z.union([
  memoryContentPayloadSchema,
  memoryTransitionPayloadSchema,
  memoryCursorPayloadSchema,
]);

/**
 * Only a human or the platform itself may settle a memory.
 *
 * This is the wire-level half of "agents cannot approve": an agent may
 * propose, but the decision that changes a shared memory's status always
 * carries a human or system actor.
 */
const requireHumanActor = (
  actor: z.infer<typeof memoryActorRefSchema>,
  context: z.RefinementCtx,
): void => {
  if (actor.kind !== "user" && actor.kind !== "system") {
    context.addIssue({
      code: "custom",
      path: ["payload", "actor", "kind"],
      message: "an agent may not settle a shared memory",
    });
  }
};

export const memoryEventSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.proposed"),
      payload: memoryContentPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.approved"),
      payload: memoryContentPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.rejected"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.edited"),
      payload: memoryContentPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.superseded"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.possibly_stale"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.stale_confirmed"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.refreshed"),
      payload: memoryContentPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.archived"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.conflict_opened"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.conflict_resolved"),
      payload: memoryTransitionPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.cursor_acknowledged"),
      payload: memoryCursorPayloadSchema,
    }),
    z.strictObject({
      ...memoryEventEnvelopeBase,
      type: z.literal("memory.exploded"),
      payload: z.never(),
    }),
  ])
  .superRefine((event, context) => {
    if (event.type === "memory.cursor_acknowledged" || event.type === "memory.exploded") return;

    if (event.payload.actor.actorId !== event.actorId) {
      context.addIssue({
        code: "custom",
        path: ["payload", "actor", "actorId"],
        message: "the payload actor must be the envelope actor",
      });
    }

    switch (event.type) {
      case "memory.approved": {
        if (event.payload.sourceRefs.length === 0) {
          context.addIssue({
            code: "custom",
            path: ["payload", "sourceRefs"],
            message: "an approved memory requires at least one source reference",
          });
        }
        requireHumanActor(event.payload.actor, context);
        break;
      }
      case "memory.refreshed": {
        if (event.payload.sourceRefs.length === 0) {
          context.addIssue({
            code: "custom",
            path: ["payload", "sourceRefs"],
            message: "a refreshed memory requires at least one source reference",
          });
        }
        if (event.payload.supersedesMemoryId === undefined) {
          context.addIssue({
            code: "custom",
            path: ["payload", "supersedesMemoryId"],
            message: "a refreshed memory must name the memory it refreshes",
          });
        }
        break;
      }
      case "memory.superseded": {
        if ((event.payload.sourceRefs ?? []).length === 0) {
          context.addIssue({
            code: "custom",
            path: ["payload", "sourceRefs"],
            message: "a superseded memory requires at least one source reference",
          });
        }
        if (event.payload.supersedesMemoryId === undefined) {
          context.addIssue({
            code: "custom",
            path: ["payload", "supersedesMemoryId"],
            message: "a superseded memory must name the memory it supersedes",
          });
        }
        requireHumanActor(event.payload.actor, context);
        break;
      }
      case "memory.rejected":
      case "memory.stale_confirmed":
      case "memory.archived": {
        requireHumanActor(event.payload.actor, context);
        break;
      }
      case "memory.conflict_resolved": {
        requireHumanActor(event.payload.actor, context);
        if (event.payload.conflictSetId === undefined) {
          context.addIssue({
            code: "custom",
            path: ["payload", "conflictSetId"],
            message: "a resolved conflict must name the conflict set",
          });
        }
        if (event.payload.acceptedMemoryId === undefined) {
          context.addIssue({
            code: "custom",
            path: ["payload", "acceptedMemoryId"],
            message: "a resolved conflict must name the accepted memory",
          });
        }
        break;
      }
      default: {
        break;
      }
    }
  });

export type MemoryEventType = z.infer<typeof memoryEventTypeSchema>;
export type MemoryEventPayload = z.infer<typeof memoryEventPayloadSchema>;
export type MemoryEvent = z.infer<typeof memoryEventSchema>;
