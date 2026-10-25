import { z } from "zod";
import { providerIdSchema } from "./capabilities.ts";
import {
  eventIdSchema,
  laneIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
} from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

export const COORDINATION_SCHEMA_VERSION = 1 as const;

export const coordinationCheckResultSchema = z.enum(["passed", "failed", "skipped"]);
export const intentIdSchema = uuidSchema.brand<"IntentId">();
export const claimIdSchema = uuidSchema.brand<"ClaimId">();
export const handoffIdSchema = uuidSchema.brand<"HandoffId">();
export const checkpointIdSchema = uuidSchema.brand<"CheckpointId">();

const coordinationSchemaVersionSchema = z.literal(COORDINATION_SCHEMA_VERSION);

export const coordinationResourceKindSchema = z.enum([
  "file",
  "directory",
  "symbol",
  "check",
  "process",
  "port",
  "dependency",
  "config",
  "git",
  "memory",
]);

export const coordinationOperationSchema = z.enum([
  "read",
  "write",
  "execute",
  "publish",
  "review",
]);

export const coordinationClaimModeSchema = z.enum(["shared", "exclusive", "approval"]);

export const coordinationLaneStateSchema = z.enum([
  "active",
  "waiting",
  "paused",
  "released",
  "completed",
]);

export const coordinationClaimStateSchema = z.enum([
  "requested",
  "granted",
  "waiting",
  "released",
  "paused",
  "transferred",
]);

export const coordinationCheckpointDecisionSchema = z.enum([
  "accepted",
  "rejected",
  "transferred",
  "unresolved",
]);

export const coordinationEventTypeSchema = z.enum([
  "intent.published",
  "claim.requested",
  "claim.granted",
  "claim.waiting",
  "claim.approved",
  "claim.paused",
  "claim.released",
  "claim.transferred",
  "claim.replacement-granted",
  "handoff.published",
  "lane.paused",
  "checkpoint.decided",
  // Memory coordination event types
  "memory.intent.published",
  "memory.claim.requested",
  "memory.claim.approved",
  "memory.checkpoint.decided",
]);

export const coordinationCheckpointStateSchema = z.enum([
  "incomplete",
  "accepted",
  "rejected",
  "transferred",
  "unresolved",
]);

/**
 * An opaque resource key: an identifier, never a sentence.
 *
 * The key after the kind prefix names a logical resource — a job, a port, a
 * session ref. It reaches the durable event log, so it may not carry free
 * text: a prompt or a secret would otherwise ride along in a field nobody
 * thinks of as a text channel.
 */
const coordinationOpaqueKeySchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, "must be an opaque identifier, not free text");

export type CanonicalResourceKey = string;

const canonicalResourceKeyParts = (
  value: string,
): { kind: CoordinationResourceKind; key: string } | undefined => {
  const separator = value.indexOf(":");
  if (separator <= 0 || separator === value.length - 1) return undefined;
  const kind = value.slice(0, separator);
  const key = value.slice(separator + 1);
  if (!coordinationResourceKindSchema.safeParse(kind).success) return undefined;
  const keyResult =
    kind === "file" || kind === "directory"
      ? repoRelativePathSchema.safeParse(key)
      : coordinationOpaqueKeySchema.safeParse(key);
  if (!keyResult.success) return undefined;
  return { kind: kind as CoordinationResourceKind, key };
};

export const parseCanonicalResourceKey = (
  value: string,
): { kind: CoordinationResourceKind; key: string } | undefined => {
  if (typeof value !== "string") return undefined;
  return canonicalResourceKeyParts(value);
};

export const canonicalResourceKeySchema = z
  .string()
  .min(3)
  .max(1024)
  .refine((value) => canonicalResourceKeyParts(value) !== undefined, {
    message:
      "must be a canonical kind-prefixed resource key with a repository-relative path for files/directories",
  });

export const formatCanonicalResourceKey = (resource: {
  kind: CoordinationResourceKind;
  key: string;
}): CanonicalResourceKey => `${resource.kind}:${resource.key}`;

/**
 * A machine code: a short lowercase identifier, never prose.
 *
 * Codes reach the durable event log. Keeping them code-shaped is what stops
 * a prompt, a transcript, or a secret from riding along in a field that
 * reads like a status.
 */
const coordinationCodeSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9][a-z0-9._:-]*$/, "must be a lowercase code, not free text");

const coordinationSummarySchema = z.string().min(1).max(500);
const coordinationResourceKeysSchema = z
  .array(canonicalResourceKeySchema)
  .max(200)
  .superRefine((keys, context) => {
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        message: "resource keys must be unique",
      });
    }
  });
const coordinationCheckSchema = z.strictObject({
  checkId: coordinationCodeSchema,
  result: coordinationCheckResultSchema,
});
const coordinationChecksSchema = z.array(coordinationCheckSchema).max(100);

const coordinationResourceBaseSchema = z.strictObject({
  kind: coordinationResourceKindSchema,
  key: z.string().min(1).max(1024),
  operation: coordinationOperationSchema,
  mode: coordinationClaimModeSchema,
});

export const coordinationResourceSchema = coordinationResourceBaseSchema.refine(
  (resource) =>
    resource.kind === "file" || resource.kind === "directory"
      ? repoRelativePathSchema.safeParse(resource.key).success
      : coordinationOpaqueKeySchema.safeParse(resource.key).success,
  {
    path: ["key"],
    message:
      "file and directory resources must use repository-relative paths; other resources must use an opaque identifier",
  },
);

/**
 * A published intent.
 *
 * `goal` is the one caller-attested free-text channel in the coordination
 * record: it is the bounded summary a lane deliberately shares with the
 * session. Every other text-shaped field is either a code or a canonical
 * resource key, so nothing else can carry a prompt or a secret.
 */
export const coordinationIntentSchema = z.strictObject({
  schemaVersion: coordinationSchemaVersionSchema,
  intentId: intentIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  actorId: userIdSchema,
  providerId: providerIdSchema,
  goal: coordinationSummarySchema,
  resources: z.array(coordinationResourceSchema).min(1).max(200),
  expectedChecks: z.array(coordinationCodeSchema).max(100),
  createdAt: isoTimestampSchema,
});

export const coordinationClaimSchema = z.strictObject({
  schemaVersion: coordinationSchemaVersionSchema,
  claimId: claimIdSchema,
  intentId: intentIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  actorId: userIdSchema,
  resource: coordinationResourceSchema,
  state: coordinationClaimStateSchema,
  requestedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

export const coordinationHandoffSchema = z.strictObject({
  schemaVersion: coordinationSchemaVersionSchema,
  handoffId: handoffIdSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  laneId: laneIdSchema,
  actorId: userIdSchema,
  claimIds: z.array(claimIdSchema).min(1).max(200),
  resourceKeys: coordinationResourceKeysSchema,
  decisionCodes: z.array(coordinationCodeSchema).max(100),
  checks: coordinationChecksSchema,
  unresolvedCodes: z.array(coordinationCodeSchema).max(100),
  createdAt: isoTimestampSchema,
});

const coordinationDecisionEvidenceShape = {
  decision: coordinationCheckpointDecisionSchema,
  inspectedKeys: coordinationResourceKeysSchema,
  checks: coordinationChecksSchema,
  replacementLaneId: laneIdSchema.optional(),
};

type DecisionEvidenceInput = {
  decision: z.infer<typeof coordinationCheckpointDecisionSchema>;
  inspectedKeys: z.infer<typeof coordinationResourceKeysSchema>;
  checks: z.infer<typeof coordinationChecksSchema>;
  replacementLaneId?: z.infer<typeof laneIdSchema> | undefined;
};

const validateDecisionEvidence = (
  decision: DecisionEvidenceInput,
  addIssue: (path: (string | number)[], message: string) => void,
): void => {
  if (decision.decision === "accepted") {
    if (decision.inspectedKeys.length === 0) {
      addIssue(["inspectedKeys"], "accepted decisions require inspected resources");
    }
    if (decision.checks.length === 0) {
      addIssue(["checks"], "accepted decisions require check evidence");
    }
  }
  if (decision.decision === "transferred" && decision.replacementLaneId === undefined) {
    addIssue(["replacementLaneId"], "transferred decisions require a replacement lane");
  }
  if (decision.decision !== "transferred" && decision.replacementLaneId !== undefined) {
    addIssue(["replacementLaneId"], "only transferred decisions may name a replacement lane");
  }
};

export const coordinationDecisionSchema = z
  .strictObject({
    actorId: userIdSchema,
    checkpointId: checkpointIdSchema,
    ...coordinationDecisionEvidenceShape,
    decidedAt: isoTimestampSchema,
  })
  .superRefine((decision, context) => {
    validateDecisionEvidence(decision, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );
  });

export const coordinationCheckpointSchema = z
  .strictObject({
    schemaVersion: coordinationSchemaVersionSchema,
    checkpointId: checkpointIdSchema,
    workspaceId: workspaceIdSchema,
    sessionId: sessionIdSchema,
    laneId: laneIdSchema,
    resourceKeys: coordinationResourceKeysSchema,
    state: coordinationCheckpointStateSchema,
    reasonCode: coordinationCodeSchema,
    recoveryInstruction: coordinationSummarySchema,
    anchor: z
      .strictObject({
        path: repoRelativePathSchema,
        line: z.number().int().positive(),
      })
      .optional(),
    createdAt: isoTimestampSchema,
    decision: coordinationDecisionSchema.optional(),
  })
  .superRefine((checkpoint, context) => {
    if (checkpoint.state === "incomplete") {
      if (checkpoint.decision !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["decision"],
          message: "incomplete checkpoints must not have a decision",
        });
      }
      return;
    }

    if (checkpoint.decision === undefined) {
      context.addIssue({
        code: "custom",
        path: ["decision"],
        message: "decided checkpoints require a decision",
      });
      return;
    }

    if (checkpoint.decision.checkpointId !== checkpoint.checkpointId) {
      context.addIssue({
        code: "custom",
        path: ["decision", "checkpointId"],
        message: "decision checkpointId must match the checkpoint",
      });
    }
    if (checkpoint.decision.decision !== checkpoint.state) {
      context.addIssue({
        code: "custom",
        path: ["decision", "decision"],
        message: "decision value must match the checkpoint state",
      });
    }
  });

const coordinationEventBase = {
  eventId: eventIdSchema,
  schemaVersion: coordinationSchemaVersionSchema,
  workspaceId: workspaceIdSchema,
  sessionId: sessionIdSchema,
  sequence: z.number().int().nonnegative(),
  actorId: userIdSchema,
  occurredAt: isoTimestampSchema,
};

const intentPublishedPayloadSchema = z
  .strictObject({
    intentId: intentIdSchema,
    laneId: laneIdSchema,
    resources: z.array(coordinationResourceSchema).min(1).max(200),
    resourceKeys: coordinationResourceKeysSchema,
    providerId: providerIdSchema,
    expectedChecks: z.array(coordinationCodeSchema).max(100),
    createdAt: isoTimestampSchema,
    goal: coordinationSummarySchema,
  })
  .superRefine((payload, context) => {
    const expected = payload.resources.map(formatCanonicalResourceKey).sort();
    const actual = [...payload.resourceKeys].sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      context.addIssue({
        code: "custom",
        path: ["resourceKeys"],
        message: "resourceKeys must match the canonical keys of resources",
      });
    }
  });

const claimPayloadShape = {
  claimId: claimIdSchema,
  intentId: intentIdSchema,
  laneId: laneIdSchema,
  resourceKey: canonicalResourceKeySchema,
  resource: coordinationResourceSchema,
  requestedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
};

const validateClaimResourceKey = (
  payload: {
    resourceKey: string;
    resource: z.infer<typeof coordinationResourceSchema>;
  },
  context: z.RefinementCtx,
): void => {
  if (formatCanonicalResourceKey(payload.resource) !== payload.resourceKey) {
    context.addIssue({
      code: "custom",
      path: ["resourceKey"],
      message: "resourceKey must match the canonical key of resource",
    });
  }
};

const claimRequestedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("requested"),
  })
  .superRefine(validateClaimResourceKey);
const claimGrantedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("granted"),
  })
  .superRefine(validateClaimResourceKey);
const claimWaitingPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("waiting"),
  })
  .superRefine(validateClaimResourceKey);
const claimApprovedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("approved"),
  })
  .superRefine(validateClaimResourceKey);
const claimPausedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("paused"),
    checkpointId: checkpointIdSchema,
  })
  .superRefine(validateClaimResourceKey);
const claimReleasedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("released"),
    handoffId: handoffIdSchema.optional(),
  })
  .superRefine(validateClaimResourceKey);

const claimTransferredPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("transferred"),
    checkpointId: checkpointIdSchema,
  })
  .superRefine(validateClaimResourceKey);

const claimReplacementGrantedPayloadSchema = z
  .strictObject({
    ...claimPayloadShape,
    state: z.literal("granted"),
    checkpointId: checkpointIdSchema,
    sourceClaimId: claimIdSchema,
  })
  .superRefine(validateClaimResourceKey);

const handoffPublishedPayloadSchema = z.strictObject({
  handoffId: handoffIdSchema,
  laneId: laneIdSchema,
  claimIds: z.array(claimIdSchema).min(1).max(200),
  resourceKeys: coordinationResourceKeysSchema,
  decisionCodes: z.array(coordinationCodeSchema).max(100),
  checks: coordinationChecksSchema,
  unresolvedCodes: z.array(coordinationCodeSchema).max(100),
});

// Memory coordination event schemas for Memory Fabric integration
const memoryIntentPublishedPayloadSchema = z.strictObject({
  intentId: intentIdSchema,
  laneId: laneIdSchema,
  resources: z
    .array(
      z.object({
        kind: z.literal("memory"),
        key: z.string(),
        operation: coordinationOperationSchema,
        mode: coordinationClaimModeSchema,
      }),
    )
    .min(1)
    .max(50),
  resourceKeys: coordinationResourceKeysSchema,
  providerId: providerIdSchema,
  expectedChecks: z.array(coordinationCodeSchema).max(20),
  createdAt: isoTimestampSchema,
  goal: coordinationSummarySchema,
  memoryItems: z
    .array(
      z.object({
        memoryId: uuidSchema.brand<"MemoryId">(),
        scope: z.enum([
          "agent_private",
          "user_private",
          "session_shared",
          "workspace_shared",
          "portable_user",
        ]),
        kind: z.enum([
          "fact",
          "decision",
          "constraint",
          "preference",
          "handoff",
          "lesson",
          "episode",
        ]),
        statement: z.string().max(2000),
        status: z.enum([
          "proposed",
          "approved",
          "possibly_stale",
          "stale",
          "refreshed",
          "superseded",
          "rejected",
          "archived",
        ]),
      }),
    )
    .max(20),
});

const memoryClaimRequestedPayloadSchema = z.strictObject({
  claimId: claimIdSchema,
  intentId: intentIdSchema,
  laneId: laneIdSchema,
  resourceKey: canonicalResourceKeySchema,
  resource: z.object({
    kind: z.literal("memory"),
    key: z.string(),
    operation: coordinationOperationSchema,
    mode: coordinationClaimModeSchema,
  }),
  requestedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  memoryId: uuidSchema.brand<"MemoryId">(),
  memoryKind: z.enum([
    "fact",
    "decision",
    "constraint",
    "preference",
    "handoff",
    "lesson",
    "episode",
  ]),
  memoryScope: z.enum([
    "agent_private",
    "user_private",
    "session_shared",
    "workspace_shared",
    "portable_user",
  ]),
});

const memoryClaimApprovedPayloadSchema = z.strictObject({
  claimId: claimIdSchema,
  intentId: intentIdSchema,
  laneId: laneIdSchema,
  resourceKey: canonicalResourceKeySchema,
  resource: z.object({
    kind: z.literal("memory"),
    key: z.string(),
    operation: coordinationOperationSchema,
    mode: coordinationClaimModeSchema,
  }),
  requestedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  memoryId: uuidSchema.brand<"MemoryId">(),
  memoryKind: z.enum([
    "fact",
    "decision",
    "constraint",
    "preference",
    "handoff",
    "lesson",
    "episode",
  ]),
  memoryScope: z.enum([
    "agent_private",
    "user_private",
    "session_shared",
    "workspace_shared",
    "portable_user",
  ]),
  decision: z.literal("approve"),
  decisionAt: isoTimestampSchema,
});

const memoryDecisionDecidedPayloadSchema = z.strictObject({
  checkpointId: checkpointIdSchema,
  laneId: laneIdSchema,
  resourceKeys: coordinationResourceKeysSchema,
  decision: z.literal("accepted"),
  decisionAt: isoTimestampSchema,
  memoryId: uuidSchema.brand<"MemoryId">(),
  memoryKind: z.enum([
    "fact",
    "decision",
    "constraint",
    "preference",
    "handoff",
    "lesson",
    "episode",
  ]),
  memoryScope: z.enum([
    "agent_private",
    "user_private",
    "session_shared",
    "workspace_shared",
    "portable_user",
  ]),
  decisionCode: coordinationCodeSchema,
  checks: coordinationChecksSchema,
});

const lanePausedPayloadSchema = z.strictObject({
  laneId: laneIdSchema,
  checkpointId: checkpointIdSchema,
  resourceKeys: coordinationResourceKeysSchema,
  reasonCode: coordinationCodeSchema,
  recoveryInstruction: coordinationSummarySchema,
  anchor: z
    .strictObject({
      path: repoRelativePathSchema,
      line: z.number().int().positive(),
    })
    .optional(),
});

const checkpointDecidedPayloadSchema = z
  .strictObject({
    checkpointId: checkpointIdSchema,
    laneId: laneIdSchema,
    ...coordinationDecisionEvidenceShape,
    // Optional so an older producer's payload still parses; a replay falls
    // back to the event's own `occurredAt` when it is absent.
    decidedAt: isoTimestampSchema.optional(),
  })
  .superRefine((decision, context) => {
    validateDecisionEvidence(decision, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );
  });

export const coordinationEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("intent.published"),
    payload: intentPublishedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.requested"),
    payload: claimRequestedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.granted"),
    payload: claimGrantedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.waiting"),
    payload: claimWaitingPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.approved"),
    payload: claimApprovedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.paused"),
    payload: claimPausedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.released"),
    payload: claimReleasedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.transferred"),
    payload: claimTransferredPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("claim.replacement-granted"),
    payload: claimReplacementGrantedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("handoff.published"),
    payload: handoffPublishedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("lane.paused"),
    payload: lanePausedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("checkpoint.decided"),
    payload: checkpointDecidedPayloadSchema,
  }),
  // Memory coordination event types
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("memory.intent.published"),
    payload: memoryIntentPublishedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("memory.claim.requested"),
    payload: memoryClaimRequestedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("memory.claim.approved"),
    payload: memoryClaimApprovedPayloadSchema,
  }),
  z.strictObject({
    ...coordinationEventBase,
    type: z.literal("memory.checkpoint.decided"),
    payload: memoryDecisionDecidedPayloadSchema,
  }),
]);

export type IntentId = z.infer<typeof intentIdSchema>;
export type ClaimId = z.infer<typeof claimIdSchema>;
export type HandoffId = z.infer<typeof handoffIdSchema>;
export type CheckpointId = z.infer<typeof checkpointIdSchema>;
export type CoordinationResourceKind = z.infer<typeof coordinationResourceKindSchema>;
export type CoordinationOperation = z.infer<typeof coordinationOperationSchema>;
export type CoordinationClaimMode = z.infer<typeof coordinationClaimModeSchema>;
export type CoordinationLaneState = z.infer<typeof coordinationLaneStateSchema>;
export type CoordinationClaimState = z.infer<typeof coordinationClaimStateSchema>;
export type CoordinationCheckResult = z.infer<typeof coordinationCheckResultSchema>;
export type CoordinationCheckpointDecision = z.infer<typeof coordinationCheckpointDecisionSchema>;
export type CoordinationEventType = z.infer<typeof coordinationEventTypeSchema>;
export type CoordinationCheckpointState = z.infer<typeof coordinationCheckpointStateSchema>;
export type CoordinationCheck = z.infer<typeof coordinationCheckSchema>;
export type CoordinationResource = z.infer<typeof coordinationResourceSchema>;
export type CoordinationIntent = z.infer<typeof coordinationIntentSchema>;
export type CoordinationClaim = z.infer<typeof coordinationClaimSchema>;
export type CoordinationHandoff = z.infer<typeof coordinationHandoffSchema>;
export type CoordinationCheckpoint = z.infer<typeof coordinationCheckpointSchema>;
export type CoordinationDecision = z.infer<typeof coordinationDecisionSchema>;
export type CoordinationEvent = z.infer<typeof coordinationEventSchema>;
