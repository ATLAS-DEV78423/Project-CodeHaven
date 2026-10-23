import { z } from "zod";
import { providerIdSchema } from "./capabilities.ts";
import {
  agentIdSchema,
  deviceIdSchema,
  hasControlCharacter,
  laneIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  systemActorIdSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
} from "./ids.ts";
import { isoTimestampSchema } from "./schemas.ts";

export const MEMORY_SCHEMA_VERSION = 1 as const;

/**
 * The statement is the only free-text channel in a memory record.
 *
 * It is bounded because a memory is read by other agents and other sessions:
 * an unbounded statement is a place for a transcript to hide.
 */
export const MEMORY_STATEMENT_MAX_LENGTH = 2000;

export const MEMORY_MAX_CLAIMS = 32;
export const MEMORY_MAX_SOURCE_REFS = 16;
export const MEMORY_MAX_ANCHORS = 32;
export const MEMORY_ENTITY_NAME_MAX_LENGTH = 256;

/**
 * Credentials must never ride along in a memory payload.
 *
 * The pattern is a backstop for the shapes a leaked key usually takes, not a
 * substitute for never writing a secret into a statement.
 */
export const MEMORY_SECRET_PATTERN =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{16,}|pk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[bprsa]-[A-Za-z0-9-]{16,}|xoxe-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i;

export const memoryScopeSchema = z.enum([
  "agent_private",
  "user_private",
  "session_shared",
  "workspace_shared",
  "portable_user",
]);

export const memoryKindSchema = z.enum([
  "fact",
  "decision",
  "constraint",
  "preference",
  "handoff",
  "lesson",
  "episode",
]);

export const memoryStatusSchema = z.enum([
  "proposed",
  "approved",
  "possibly_stale",
  "stale",
  "refreshed",
  "superseded",
  "rejected",
  "archived",
]);

export const memoryActorKindSchema = z.enum(["user", "agent", "agent_instance", "system"]);

export const memorySourceKindSchema = z.enum([
  "user_confirmed",
  "agent_proposal",
  "session_event",
  "commit",
  "test_result",
  "handoff",
  "explicit_share",
  "mempalace_import",
]);

export const memoryEntityKindSchema = z.enum([
  "user",
  "agent",
  "agent_run",
  "device",
  "lane",
  "workspace",
  "session",
  "task",
  "file",
  "directory",
  "symbol",
  "commit",
  "decision",
  "memory",
  "evidence",
  "provider",
  "test",
  "handoff",
  "resource",
]);

/**
 * The relation vocabulary is closed on purpose.
 *
 * A predicate that is not in this list is not normalized into one: prose that
 * becomes a graph edge silently turns a guess into a fact.
 */
export const memoryRelationSchema = z.enum([
  "owns",
  "runs",
  "participates_in",
  "works_on",
  "proposed",
  "approved_by",
  "derived_from",
  "anchored_to",
  "mentions",
  "modified",
  "depends_on",
  "blocked_by",
  "supersedes",
  "validated_by",
  "stale_when",
  "concerns",
  "conflicts_with",
]);

export const memoryIdSchema = uuidSchema.brand<"MemoryId">();
export const memoryClaimIdSchema = uuidSchema.brand<"MemoryClaimId">();
export const memoryEntityIdSchema = uuidSchema.brand<"MemoryEntityId">();
export const conflictSetIdSchema = uuidSchema.brand<"ConflictSetId">();

const MEMORY_CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const MEMORY_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

/**
 * The secret screen.
 *
 * Every free-text field that can reach a shared event payload or a manifest
 * entry passes through it: a credential-shaped value is a validation error,
 * not a warning, because the payload outlives the session that wrote it.
 */
const carriesNoSecret = (value: string): boolean => !MEMORY_SECRET_PATTERN.test(value);

/**
 * A code, never prose.
 *
 * Entity names and claim objects reach the durable event log and the shared
 * manifest, so they are kept code-shaped: that is what stops a sentence from
 * travelling in a field that reads like a name.
 */
export const memoryCodeSchema = z
  .string()
  .min(1)
  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
  .regex(/^[a-z0-9][a-z0-9._:-]*$/, "must be a lowercase code, not free text");

const memorySymbolSchema = z
  .string()
  .min(1)
  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value), "must not contain control characters")
  .refine(carriesNoSecret, "must not carry a credential");

/** The one free-text field of a memory, bounded and screened for secrets. */
export const memoryStatementSchema = z
  .string()
  .min(1)
  .max(MEMORY_STATEMENT_MAX_LENGTH)
  .refine(carriesNoSecret, "must not carry a credential");

/** A reference id: an opaque pointer into a log, never a credential. */
const memoryRefIdSchema = z
  .string()
  .min(1)
  .max(128)
  .refine(carriesNoSecret, "must not carry a credential");

/** A reason a memory was included or excluded: a code in prose form, screened. */
const memoryReasonSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(carriesNoSecret, "must not carry a credential");

/**
 * Who produced a memory.
 *
 * The kind and the owner are separate on purpose: an agent proposal records
 * both the agent that proposed it and the user who owns it, because approval
 * authority follows the user, never the agent's self-reported identity.
 */
export const memoryActorRefSchema = z
  .strictObject({
    actorId: z.union([userIdSchema, agentIdSchema, systemActorIdSchema]),
    kind: memoryActorKindSchema,
    ownerUserId: userIdSchema.optional(),
    deviceId: deviceIdSchema.optional(),
    laneId: laneIdSchema.optional(),
    providerId: providerIdSchema.optional(),
  })
  .superRefine((actor, context) => {
    if (actor.kind === "user" && actor.ownerUserId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["ownerUserId"],
        message: "a user actor must name its owning user",
      });
    }

    if (actor.kind === "agent" || actor.kind === "agent_instance") {
      if (actor.ownerUserId === undefined) {
        context.addIssue({
          code: "custom",
          path: ["ownerUserId"],
          message: "an agent actor must name its owning user",
        });
      }
      if (actor.laneId === undefined) {
        context.addIssue({
          code: "custom",
          path: ["laneId"],
          message: "an agent actor must name its lane",
        });
      }
    }
  });

/**
 * Where a memory came from.
 *
 * The reference is a pointer, not a payload: a ref id and a content hash never
 * carry the source text itself.
 */
export const memorySourceRefSchema = z.strictObject({
  kind: memorySourceKindSchema,
  refId: memoryRefIdSchema,
  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
  capturedAt: isoTimestampSchema,
});

/**
 * The kinds an anchor can have.
 *
 * The vocabulary is closed so a manifest cannot carry an anchor kind nobody
 * defined; the anchor union below uses the same five kinds.
 */
export const memoryAnchorKindSchema = z.enum(["file", "symbol", "commit", "test", "session"]);

/**
 * An anchor identifies evidence without carrying it.
 *
 * A file or symbol anchor needs a content hash so the local resolver can
 * detect drift; a commit anchor names the commit it was read at.
 */
export const memoryAnchorSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("file"),
    path: repoRelativePathSchema,
    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("symbol"),
    path: repoRelativePathSchema,
    symbol: memorySymbolSchema,
    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("commit"),
    commit: z.string().regex(MEMORY_COMMIT_PATTERN),
  }),
  z.strictObject({
    kind: z.literal("test"),
    testId: z.string().min(1).max(128),
    resultCode: z.enum(["passed", "failed", "skipped"]),
  }),
  z.strictObject({
    kind: z.literal("session"),
    sessionId: sessionIdSchema,
  }),
]);

export const memoryEntityRefSchema = z.strictObject({
  kind: memoryEntityKindSchema,
  name: memoryCodeSchema,
  entityId: memoryEntityIdSchema.optional(),
});

/**
 * A claim as it travels: the triple without the identity the store assigns.
 *
 * The proposal and the event payload both carry claims in this shape; the
 * memory core turns them into stored claims with their own ids and status.
 */
export const memoryClaimInputSchema = z.strictObject({
  subject: memoryEntityRefSchema,
  predicate: memoryRelationSchema,
  object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
});

/**
 * A stored claim: one typed fact with its provenance and its own lifetime.
 *
 * Claims are records rather than mutable graph edges so that competing
 * evidence and superseded history can both stay queryable.
 */
export const memoryClaimSchema = z
  .strictObject({
    id: memoryClaimIdSchema,
    memoryId: memoryIdSchema,
    subject: memoryEntityRefSchema,
    predicate: memoryRelationSchema,
    object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
    confidence: z.number().min(0).max(1),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    status: z.enum(["active", "possibly_stale", "stale", "superseded"]),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
  })
  .superRefine((claim, context) => {
    if (hasInvalidTemporalRange(claim)) {
      context.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be strictly after validFrom",
      });
    }
  });

/**
 * The scope rules.
 *
 * A shared memory belongs to a workspace, a session memory belongs to a
 * workspace and a session, and a private memory belongs to neither: a private
 * memory that carried a workspace id would travel where it must not.
 */
const validateScope = (
  scope: z.infer<typeof memoryScopeSchema>,
  workspaceId: string | undefined,
  sessionId: string | undefined,
  addIssue: (path: (string | number)[], message: string) => void,
): void => {
  if (scope === "workspace_shared" && workspaceId === undefined) {
    addIssue(["workspaceId"], "a workspace-scoped memory requires a workspace id");
  }

  if (scope === "session_shared") {
    if (workspaceId === undefined) {
      addIssue(["workspaceId"], "a session-scoped memory requires a workspace id");
    }
    if (sessionId === undefined) {
      addIssue(["sessionId"], "a session-scoped memory requires a session id");
    }
  }

  if ((scope === "user_private" || scope === "agent_private") && workspaceId !== undefined) {
    addIssue(["workspaceId"], "a private memory must not carry a workspace id");
  }
};

/** A window that ends before it starts is not a range: it is two contradictory facts. */
const hasInvalidTemporalRange = (value: {
  validFrom?: string | undefined;
  validTo?: string | undefined;
}): boolean =>
  value.validFrom !== undefined &&
  value.validTo !== undefined &&
  Date.parse(value.validTo) <= Date.parse(value.validFrom);

/**
 * A temporal range that failed refinement, normalized for consumers who only
 * need the error message and not the refinement context.
 */
export const invalidTemporalRangeMessage = (
  validFrom: string,
  validTo: string,
): string =>
  `validTo ${validTo} must be strictly after validFrom ${validFrom}`;

/**
 * The reviewable unit of memory.
 *
 * Every object here is strict: an unknown key is a rejection, which is what
 * keeps a prompt, a transcript, or a credential out of a memory payload.
 */
export const memoryItemSchema = z
  .strictObject({
    id: memoryIdSchema,
    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: sessionIdSchema.optional(),
    scope: memoryScopeSchema,
    kind: memoryKindSchema,
    statement: memoryStatementSchema,
    status: memoryStatusSchema,
    confidence: z.number().min(0).max(1),
    author: memoryActorRefSchema,
    proposedBy: memoryActorRefSchema.optional(),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
    basedOnCommit: z.string().regex(MEMORY_COMMIT_PATTERN).optional(),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    conflictSetId: conflictSetIdSchema.optional(),
    supersedesMemoryId: memoryIdSchema.optional(),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema,
  })
  .superRefine((item, context) => {
    const addIssue = (path: (string | number)[], message: string): void => {
      context.addIssue({ code: "custom", path, message });
    };

    validateScope(item.scope, item.workspaceId, item.sessionId, addIssue);

    if (hasInvalidTemporalRange(item)) {
      addIssue(["validTo"], "validTo must be strictly after validFrom");
    }

    // A memory that claims to be settled must show its evidence.
    if (
      (item.status === "approved" || item.status === "superseded" || item.status === "refreshed") &&
      item.sourceRefs.length === 0
    ) {
      addIssue(["sourceRefs"], "a settled memory requires at least one source reference");
    }

    // An agent may propose, but it may not approve: the approval of a shared
    // memory always belongs to a human or to the platform.
    if (
      item.status === "approved" &&
      item.author.kind !== "user" &&
      item.author.kind !== "system"
    ) {
      addIssue(["author", "kind"], "an approved memory must be authored by a user or the system");
    }
  });

/**
 * A proposal: the request that may become a memory.
 *
 * It is the same shape as an item minus the identity the store assigns, so the
 * agent that proposes never gets to name the memory id.
 */
export const memoryProposalSchema = z
  .strictObject({
    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
    workspaceId: workspaceIdSchema.optional(),
    sessionId: sessionIdSchema.optional(),
    scope: memoryScopeSchema,
    kind: memoryKindSchema,
    statement: memoryStatementSchema,
    claims: z.array(memoryClaimInputSchema).max(MEMORY_MAX_CLAIMS),
    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
    validFrom: isoTimestampSchema.optional(),
    validTo: isoTimestampSchema.optional(),
    confidence: z.number().min(0).max(1),
    idempotencyKey: z.string().min(1).max(128),
    expectedWorkspaceRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((proposal, context) => {
    validateScope(proposal.scope, proposal.workspaceId, proposal.sessionId, (path, message) =>
      context.addIssue({ code: "custom", path, message }),
    );

    if (hasInvalidTemporalRange(proposal)) {
      context.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "validTo must be strictly after validFrom",
      });
    }
  });

/**
 * A manifest anchor: the anchor summary a manifest carries.
 *
 * It names the anchor, never the file content: the manifest is rendered into
 * an agent prompt, so it may not carry source text.
 */
const memoryManifestAnchorSchema = z.strictObject({
  kind: memoryAnchorKindSchema,
  path: repoRelativePathSchema.optional(),
  symbol: memorySymbolSchema.optional(),
  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
});

/**
 * One line of the shared memory manifest.
 *
 * The manifest is what an agent is shown; it carries the statement and the
 * reasons for inclusion, and nothing that could smuggle source text. Both
 * free-text fields are secret-screened because the manifest is rendered into
 * a prompt.
 */
export const memoryManifestEntrySchema = z.strictObject({
  memoryId: z.string().min(1).max(64),
  scope: memoryScopeSchema,
  kind: memoryKindSchema,
  status: memoryStatusSchema,
  confidence: z.number().min(0).max(1),
  statement: memoryStatementSchema,
  reason: memoryReasonSchema,
  sourceKind: memorySourceKindSchema,
  anchors: z.array(memoryManifestAnchorSchema).max(MEMORY_MAX_ANCHORS),
  approxBytes: z.number().int().nonnegative(),
});

/**
 * A memory that was deliberately left out of the context.
 *
 * The exclusion is recorded rather than silent, so an agent can tell the
 * difference between "there is nothing here" and "this was withheld".
 */
export const excludedContextEntrySchema = z.strictObject({
  memoryId: z.string().min(1).max(64),
  reason: z.enum([
    "not_approved",
    "stale",
    "scope_denied",
    "rejected",
    "archived",
    "superseded",
    "over_budget",
    "redaction_required",
  ]),
  detail: z.string().min(1).max(200).optional(),
});

export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export type MemoryKind = z.infer<typeof memoryKindSchema>;
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
export type MemoryActorKind = z.infer<typeof memoryActorKindSchema>;
export type MemorySourceKind = z.infer<typeof memorySourceKindSchema>;
export type MemoryEntityKind = z.infer<typeof memoryEntityKindSchema>;
export type MemoryRelation = z.infer<typeof memoryRelationSchema>;
export type MemoryAnchorKind = z.infer<typeof memoryAnchorKindSchema>;
export type MemoryCode = z.infer<typeof memoryCodeSchema>;
export type MemoryStatement = z.infer<typeof memoryStatementSchema>;
export type MemoryClaimInput = z.infer<typeof memoryClaimInputSchema>;
export type MemoryId = z.infer<typeof memoryIdSchema>;
export type MemoryClaimId = z.infer<typeof memoryClaimIdSchema>;
export type MemoryEntityId = z.infer<typeof memoryEntityIdSchema>;
export type ConflictSetId = z.infer<typeof conflictSetIdSchema>;
export type MemoryActorRef = z.infer<typeof memoryActorRefSchema>;
export type MemorySourceRef = z.infer<typeof memorySourceRefSchema>;
export type MemoryAnchor = z.infer<typeof memoryAnchorSchema>;
export type MemoryEntityRef = z.infer<typeof memoryEntityRefSchema>;
export type MemoryClaim = z.infer<typeof memoryClaimSchema>;
export type MemoryItem = z.infer<typeof memoryItemSchema>;
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;
export type MemoryManifestEntry = z.infer<typeof memoryManifestEntrySchema>;
export type ExcludedContextEntry = z.infer<typeof excludedContextEntrySchema>;
