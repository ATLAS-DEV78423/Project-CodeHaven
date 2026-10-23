# Review package (working tree, no commits)

## Tracked modifications

diff --git i/packages/contracts/src/capabilities.ts w/packages/contracts/src/capabilities.ts
index c14a38b7..15d9a7f1 100644
--- i/packages/contracts/src/capabilities.ts
+++ w/packages/contracts/src/capabilities.ts
@@ -6,20 +6,23 @@ export const providerIdSchema = z.enum(["opencode", "codex", "claude-code", "gen
 
 export const agentCapabilitiesSchema = z.strictObject({
   structuredEvents: z.boolean(),
   approvals: z.boolean(),
   cancellation: z.boolean(),
   resume: z.boolean(),
   hooks: z.boolean(),
   modelSelection: z.boolean(),
   transcriptExport: z.boolean(),
   localOnly: z.literal(true),
+  // Defaulted so a manifest written before the memory fabric still parses.
+  memoryContext: z.boolean().default(false),
+  structuredMemoryProposals: z.boolean().default(false),
 });
 
 export const agentCapabilityManifestSchema = z.strictObject({
   providerId: providerIdSchema,
   providerVersion: z.string().min(1).max(64),
   capabilities: agentCapabilitiesSchema,
   detectedAt: isoTimestampSchema,
 });
 
 export const agentStateSchema = z.enum([
diff --git i/packages/contracts/src/ids.ts w/packages/contracts/src/ids.ts
index 1772c919..6198b5d8 100644
--- i/packages/contracts/src/ids.ts
+++ w/packages/contracts/src/ids.ts
@@ -5,29 +5,36 @@ const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{
 export const uuidSchema = z.string().regex(UUID_PATTERN, "must be a lowercase canonical UUID");
 
 export const userIdSchema = uuidSchema.brand<"UserId">();
 export const deviceIdSchema = uuidSchema.brand<"DeviceId">();
 export const workspaceIdSchema = uuidSchema.brand<"WorkspaceId">();
 export const sessionIdSchema = uuidSchema.brand<"SessionId">();
 export const laneIdSchema = uuidSchema.brand<"LaneId">();
 export const planStepIdSchema = uuidSchema.brand<"PlanStepId">();
 export const eventIdSchema = uuidSchema.brand<"EventId">();
 export const snapshotIdSchema = uuidSchema.brand<"SnapshotId">();
+// An agent is not a user: the memory fabric keeps the two apart so an agent
+// can never be mistaken for the human who owns it.
+export const agentIdSchema = uuidSchema.brand<"AgentId">();
+// A system actor speaks for the platform itself, not for any user or agent.
+export const systemActorIdSchema = uuidSchema.brand<"SystemActorId">();
 
 export type UserId = z.infer<typeof userIdSchema>;
 export type DeviceId = z.infer<typeof deviceIdSchema>;
 export type WorkspaceId = z.infer<typeof workspaceIdSchema>;
 export type SessionId = z.infer<typeof sessionIdSchema>;
 export type LaneId = z.infer<typeof laneIdSchema>;
 export type PlanStepId = z.infer<typeof planStepIdSchema>;
 export type EventId = z.infer<typeof eventIdSchema>;
 export type SnapshotId = z.infer<typeof snapshotIdSchema>;
+export type AgentId = z.infer<typeof agentIdSchema>;
+export type SystemActorId = z.infer<typeof systemActorIdSchema>;
 
 const DRIVE_LETTER_PATTERN = /^[A-Za-z]:/;
 
 const hasControlCharacter = (value: string): boolean =>
   [...value].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
 
 export const repoRelativePathSchema = z
   .string()
   .min(1)
   .max(1024)
diff --git i/packages/contracts/src/index.ts w/packages/contracts/src/index.ts
index a9df5f0c..67ed34e7 100644
--- i/packages/contracts/src/index.ts
+++ w/packages/contracts/src/index.ts
@@ -45,62 +45,176 @@ export type {
   AgentState,
   ProviderId,
 } from "./capabilities.ts";
 export {
   agentCapabilitiesSchema,
   agentCapabilityManifestSchema,
   agentEventSchema,
   agentStateSchema,
   providerIdSchema,
 } from "./capabilities.ts";
+export type {
+  CanonicalResourceKey,
+  CheckpointId,
+  ClaimId,
+  CoordinationCheck,
+  CoordinationCheckpoint,
+  CoordinationCheckpointDecision,
+  CoordinationCheckpointState,
+  CoordinationCheckResult,
+  CoordinationClaim,
+  CoordinationClaimMode,
+  CoordinationClaimState,
+  CoordinationDecision,
+  CoordinationEvent,
+  CoordinationEventType,
+  CoordinationHandoff,
+  CoordinationIntent,
+  CoordinationLaneState,
+  CoordinationOperation,
+  CoordinationResource,
+  CoordinationResourceKind,
+  HandoffId,
+  IntentId,
+} from "./coordination.ts";
+export {
+  COORDINATION_SCHEMA_VERSION,
+  canonicalResourceKeySchema,
+  checkpointIdSchema,
+  claimIdSchema,
+  coordinationCheckpointDecisionSchema,
+  coordinationCheckpointSchema,
+  coordinationCheckpointStateSchema,
+  coordinationCheckResultSchema,
+  coordinationClaimModeSchema,
+  coordinationClaimSchema,
+  coordinationClaimStateSchema,
+  coordinationDecisionSchema,
+  coordinationEventSchema,
+  coordinationEventTypeSchema,
+  coordinationHandoffSchema,
+  coordinationIntentSchema,
+  coordinationLaneStateSchema,
+  coordinationOperationSchema,
+  coordinationResourceKindSchema,
+  coordinationResourceSchema,
+  formatCanonicalResourceKey,
+  handoffIdSchema,
+  intentIdSchema,
+  parseCanonicalResourceKey,
+} from "./coordination.ts";
 export type { ErrorCode, ErrorEnvelope } from "./errors.ts";
 export {
   ContractValidationError,
   errorCodeSchema,
   errorEnvelopeSchema,
   parseContract,
 } from "./errors.ts";
 export type { DurableEvent, EventCursor } from "./events.ts";
 export {
   durableEventSchema,
   EVENT_PAYLOAD_MAX_BYTES,
   EVENT_PAYLOAD_MAX_KEYS,
   eventCursorSchema,
   eventSchemaVersionSchema,
   eventTypeSchema,
 } from "./events.ts";
-
 export type {
+  AgentId,
   DeviceId,
   EventId,
   LaneId,
   PlanStepId,
   SessionId,
   SnapshotId,
+  SystemActorId,
   UserId,
   WorkspaceId,
 } from "./ids.ts";
 export {
+  agentIdSchema,
   deviceIdSchema,
   eventIdSchema,
   laneIdSchema,
   planStepIdSchema,
   repoRelativePathSchema,
   sessionIdSchema,
   snapshotIdSchema,
+  systemActorIdSchema,
   userIdSchema,
   uuidSchema,
   workspaceIdentitySchema,
   workspaceIdSchema,
 } from "./ids.ts";
 export type { Logger } from "./logging.ts";
 export { createLogger, REDACTED, redactText, redactValue } from "./logging.ts";
+export type {
+  ConflictSetId,
+  ExcludedContextEntry,
+  MemoryActorKind,
+  MemoryActorRef,
+  MemoryAnchor,
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryEntityId,
+  MemoryEntityKind,
+  MemoryEntityRef,
+  MemoryId,
+  MemoryItem,
+  MemoryKind,
+  MemoryManifestEntry,
+  MemoryProposal,
+  MemoryRelation,
+  MemoryScope,
+  MemorySourceKind,
+  MemorySourceRef,
+  MemoryStatus,
+} from "./memory.ts";
+export {
+  conflictSetIdSchema,
+  excludedContextEntrySchema,
+  MEMORY_ENTITY_NAME_MAX_LENGTH,
+  MEMORY_MAX_ANCHORS,
+  MEMORY_MAX_CLAIMS,
+  MEMORY_MAX_SOURCE_REFS,
+  MEMORY_SCHEMA_VERSION,
+  MEMORY_SECRET_PATTERN,
+  MEMORY_STATEMENT_MAX_LENGTH,
+  memoryActorKindSchema,
+  memoryActorRefSchema,
+  memoryAnchorSchema,
+  memoryClaimIdSchema,
+  memoryClaimSchema,
+  memoryEntityIdSchema,
+  memoryEntityKindSchema,
+  memoryEntityRefSchema,
+  memoryIdSchema,
+  memoryItemSchema,
+  memoryKindSchema,
+  memoryManifestEntrySchema,
+  memoryProposalSchema,
+  memoryRelationSchema,
+  memoryScopeSchema,
+  memorySourceKindSchema,
+  memorySourceRefSchema,
+  memoryStatusSchema,
+} from "./memory.ts";
+export type {
+  MemoryEvent,
+  MemoryEventPayload,
+  MemoryEventType,
+} from "./memory-events.ts";
+export {
+  MEMORY_EVENT_SCHEMA_VERSION,
+  memoryEventSchema,
+  memoryEventTypeSchema,
+} from "./memory-events.ts";
 export type {
   ContextManifest,
   IndexHit,
   SessionLifecycle,
   SnapshotMetadata,
   WorkspaceRole,
 } from "./schemas.ts";
 export {
   contextManifestSchema,
   indexHitSchema,
diff --git i/packages/contracts/test/capabilities.test.ts w/packages/contracts/test/capabilities.test.ts
index f68dc1dc..ea5b0636 100644
--- i/packages/contracts/test/capabilities.test.ts
+++ w/packages/contracts/test/capabilities.test.ts
@@ -30,21 +30,41 @@ test("providerIdSchema accepts the supported providers", () => {
   for (const providerId of ["opencode", "codex", "claude-code", "generic"]) {
     assert.equal(providerIdSchema.parse(providerId), providerId);
   }
 });
 
 test("providerIdSchema rejects unknown providers", () => {
   assert.equal(providerIdSchema.safeParse("chatgpt").success, false);
 });
 
 test("agentCapabilitiesSchema accepts a capability set", () => {
-  assert.deepEqual(agentCapabilitiesSchema.parse(capabilities), capabilities);
+  assert.deepEqual(agentCapabilitiesSchema.parse(capabilities), {
+    ...capabilities,
+    memoryContext: false,
+    structuredMemoryProposals: false,
+  });
+});
+
+test("a capability set without the memory fields parses with both disabled", () => {
+  const parsed = agentCapabilitiesSchema.parse(capabilities);
+  assert.equal(parsed.memoryContext, false);
+  assert.equal(parsed.structuredMemoryProposals, false);
+});
+
+test("a capability set can enable structured memory proposals", () => {
+  const parsed = agentCapabilitiesSchema.parse({
+    ...capabilities,
+    memoryContext: true,
+    structuredMemoryProposals: true,
+  });
+  assert.equal(parsed.memoryContext, true);
+  assert.equal(parsed.structuredMemoryProposals, true);
 });
 
 test("agentCapabilitiesSchema rejects a non-local agent", () => {
   assert.equal(
     agentCapabilitiesSchema.safeParse({ ...capabilities, localOnly: false }).success,
     false,
   );
 });
 
 test("agentCapabilityManifestSchema accepts a capability manifest", () => {
diff --git i/packages/contracts/test/index.test.ts w/packages/contracts/test/index.test.ts
index 7133a506..e89558d0 100644
--- i/packages/contracts/test/index.test.ts
+++ w/packages/contracts/test/index.test.ts
@@ -1,162 +1,310 @@
 import assert from "node:assert/strict";
 import test from "node:test";
 import type {
   AgentCapabilities,
   AgentCapabilityManifest,
   AgentEvent,
+  AgentId,
   AgentState,
   BridgeApproval,
   BridgeCommand,
   BridgeRequest,
   BridgeResponse,
   BridgeSessionFile,
   BridgeWorkspace,
+  CheckpointId,
+  ClaimId,
+  ConflictSetId,
   ContextManifest,
+  CoordinationCheck,
+  CoordinationCheckpoint,
+  CoordinationCheckpointDecision,
+  CoordinationCheckpointState,
+  CoordinationCheckResult,
+  CoordinationClaim,
+  CoordinationClaimMode,
+  CoordinationClaimState,
+  CoordinationDecision,
+  CoordinationEvent,
+  CoordinationEventType,
+  CoordinationHandoff,
+  CoordinationIntent,
+  CoordinationLaneState,
+  CoordinationOperation,
+  CoordinationResource,
+  CoordinationResourceKind,
   DeviceId,
   DurableEvent,
   ErrorCode,
   ErrorEnvelope,
   EventCursor,
   EventId,
+  ExcludedContextEntry,
   GitStatusPayload,
   GitStatusResult,
+  HandoffId,
   HandshakePayload,
   HandshakeResult,
   IndexHit,
+  IntentId,
   LaneId,
   Logger,
+  MemoryActorKind,
+  MemoryActorRef,
+  MemoryAnchor,
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryEntityId,
+  MemoryEntityKind,
+  MemoryEntityRef,
+  MemoryEvent,
+  MemoryEventPayload,
+  MemoryEventType,
+  MemoryId,
+  MemoryItem,
+  MemoryKind,
+  MemoryManifestEntry,
+  MemoryProposal,
+  MemoryRelation,
+  MemoryScope,
+  MemorySourceKind,
+  MemorySourceRef,
+  MemoryStatus,
   PlanStepId,
   ProcessLaunchPayload,
   ProcessLaunchResult,
   ProcessStopPayload,
   ProcessStopResult,
   ProviderId,
   SessionId,
   SessionLifecycle,
   SnapshotId,
   SnapshotMetadata,
+  SystemActorId,
   UserId,
   WorkspaceId,
   WorkspaceListResult,
   WorkspaceRole,
 } from "../src/index.ts";
 import * as contracts from "../src/index.ts";
 
 const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
 
 /** Every public value name the barrel must export, and nothing else. */
 const PUBLIC_NAMES = [
   "BRIDGE_MAX_MESSAGE_BYTES",
   "BRIDGE_MAX_WORKSPACE_ROOT_LENGTH",
   "BRIDGE_MAX_WORKSPACES",
   "BRIDGE_PROTOCOL_VERSION",
   "BRIDGE_SESSION_FILE_NAME",
+  "COORDINATION_SCHEMA_VERSION",
   "ContractValidationError",
   "EVENT_PAYLOAD_MAX_BYTES",
   "EVENT_PAYLOAD_MAX_KEYS",
+  "MEMORY_ENTITY_NAME_MAX_LENGTH",
+  "MEMORY_EVENT_SCHEMA_VERSION",
+  "MEMORY_MAX_ANCHORS",
+  "MEMORY_MAX_CLAIMS",
+  "MEMORY_MAX_SOURCE_REFS",
+  "MEMORY_SCHEMA_VERSION",
+  "MEMORY_SECRET_PATTERN",
+  "MEMORY_STATEMENT_MAX_LENGTH",
   "REDACTED",
   "agentCapabilitiesSchema",
   "agentCapabilityManifestSchema",
   "agentEventSchema",
+  "agentIdSchema",
   "agentStateSchema",
   "bridgeApprovalSchema",
   "bridgeCommandSchema",
   "bridgeRequestSchema",
   "bridgeResponseSchema",
   "bridgeSessionDirectoryName",
   "bridgeSessionFileSchema",
   "bridgeWorkspaceSchema",
+  "canonicalResourceKeySchema",
+  "conflictSetIdSchema",
   "contextManifestSchema",
+  "checkpointIdSchema",
+  "claimIdSchema",
   "createLogger",
   "deviceIdSchema",
   "durableEventSchema",
   "errorCodeSchema",
   "errorEnvelopeSchema",
   "eventCursorSchema",
   "eventIdSchema",
   "eventSchemaVersionSchema",
   "eventTypeSchema",
+  "excludedContextEntrySchema",
+  "formatCanonicalResourceKey",
   "gitStatusPayloadSchema",
   "gitStatusResultSchema",
   "handshakePayloadSchema",
   "handshakeResultSchema",
   "indexHitSchema",
+  "coordinationCheckpointDecisionSchema",
+  "coordinationCheckpointStateSchema",
+  "coordinationCheckpointSchema",
+  "coordinationCheckResultSchema",
+  "coordinationClaimModeSchema",
+  "coordinationClaimSchema",
+  "coordinationClaimStateSchema",
+  "coordinationDecisionSchema",
+  "coordinationEventSchema",
+  "coordinationEventTypeSchema",
+  "coordinationHandoffSchema",
+  "coordinationIntentSchema",
+  "coordinationLaneStateSchema",
+  "coordinationOperationSchema",
+  "coordinationResourceKindSchema",
+  "coordinationResourceSchema",
+  "handoffIdSchema",
+  "intentIdSchema",
   "isoTimestampSchema",
   "laneIdSchema",
+  "memoryActorKindSchema",
+  "memoryActorRefSchema",
+  "memoryAnchorSchema",
+  "memoryClaimIdSchema",
+  "memoryClaimSchema",
+  "memoryEntityIdSchema",
+  "memoryEntityKindSchema",
+  "memoryEntityRefSchema",
+  "memoryEventSchema",
+  "memoryEventTypeSchema",
+  "memoryIdSchema",
+  "memoryItemSchema",
+  "memoryKindSchema",
+  "memoryManifestEntrySchema",
+  "memoryProposalSchema",
+  "memoryRelationSchema",
+  "memoryScopeSchema",
+  "memorySourceKindSchema",
+  "memorySourceRefSchema",
+  "memoryStatusSchema",
+  "parseCanonicalResourceKey",
   "parseContract",
   "planStepIdSchema",
   "processLaunchPayloadSchema",
   "processLaunchResultSchema",
   "processStopPayloadSchema",
   "processStopResultSchema",
   "providerIdSchema",
   "redactText",
   "redactValue",
   "repoRelativePathSchema",
   "sessionIdSchema",
   "sessionLifecycleSchema",
   "snapshotIdSchema",
   "snapshotMetadataSchema",
+  "systemActorIdSchema",
   "userIdSchema",
   "uuidSchema",
   "workspaceIdSchema",
   "workspaceIdentitySchema",
   "workspaceListResultSchema",
   "workspaceRoleSchema",
 ];
 
 /**
  * Every type-only export the barrel must offer.
  *
  * The alias names each one, so a missing or renamed type export fails the
  * typecheck rather than a test.
  */
 type PublicTypes = [
   AgentCapabilities,
   AgentCapabilityManifest,
   AgentEvent,
+  AgentId,
   AgentState,
   BridgeApproval,
   BridgeCommand,
   BridgeRequest,
   BridgeResponse,
   BridgeSessionFile,
   BridgeWorkspace,
   ContextManifest,
   DeviceId,
   DurableEvent,
   ErrorCode,
   ErrorEnvelope,
   EventCursor,
   EventId,
+  ExcludedContextEntry,
   GitStatusPayload,
   GitStatusResult,
   HandshakePayload,
   HandshakeResult,
   IndexHit,
   LaneId,
   Logger,
+  MemoryActorKind,
+  MemoryActorRef,
+  MemoryAnchor,
+  MemoryClaim,
+  MemoryClaimId,
+  MemoryEntityId,
+  MemoryEntityKind,
+  MemoryEntityRef,
+  MemoryEvent,
+  MemoryEventPayload,
+  MemoryEventType,
+  MemoryId,
+  MemoryItem,
+  MemoryKind,
+  MemoryManifestEntry,
+  MemoryProposal,
+  MemoryRelation,
+  MemoryScope,
+  MemorySourceKind,
+  MemorySourceRef,
+  MemoryStatus,
   PlanStepId,
   ProcessLaunchPayload,
   ProcessLaunchResult,
   ProcessStopPayload,
   ProcessStopResult,
   ProviderId,
   SessionId,
   SessionLifecycle,
   SnapshotId,
   SnapshotMetadata,
+  SystemActorId,
   UserId,
   WorkspaceId,
   WorkspaceListResult,
   WorkspaceRole,
+  CheckpointId,
+  ClaimId,
+  ConflictSetId,
+  CoordinationCheck,
+  CoordinationCheckpoint,
+  CoordinationCheckpointDecision,
+  CoordinationCheckpointState,
+  CoordinationClaim,
+  CoordinationClaimMode,
+  CoordinationClaimState,
+  CoordinationDecision,
+  CoordinationEvent,
+  CoordinationEventType,
+  CoordinationHandoff,
+  CoordinationIntent,
+  CoordinationLaneState,
+  CoordinationOperation,
+  CoordinationResource,
+  CoordinationResourceKind,
+  CoordinationCheckResult,
+  HandoffId,
+  IntentId,
 ];
 
 /** One of the public types the barrel must export. */
 type PublicType = PublicTypes[number];
 
 test("the barrel exports exactly the public names", () => {
   assert.deepEqual(Object.keys(contracts).sort(), [...PUBLIC_NAMES].sort());
 });
 
 test("the barrel exports the public types", () => {

## Untracked files (full contents)

### NEW FILE: packages/contracts/src/memory-events.ts

diff --git 1/packages/contracts/src/memory-events.ts 2/packages/contracts/src/memory-events.ts
new file mode 100644
index 00000000..e56bac97
--- /dev/null
+++ 2/packages/contracts/src/memory-events.ts
@@ -0,0 +1,297 @@
+import { z } from "zod";
+import {
+  agentIdSchema,
+  eventIdSchema,
+  sessionIdSchema,
+  systemActorIdSchema,
+  userIdSchema,
+  workspaceIdSchema,
+} from "./ids.ts";
+import {
+  conflictSetIdSchema,
+  MEMORY_MAX_ANCHORS,
+  MEMORY_MAX_CLAIMS,
+  MEMORY_MAX_SOURCE_REFS,
+  memoryActorRefSchema,
+  memoryAnchorSchema,
+  memoryClaimInputSchema,
+  memoryIdSchema,
+  memoryKindSchema,
+  memoryScopeSchema,
+  memorySourceRefSchema,
+  memoryStatementSchema,
+  memoryStatusSchema,
+} from "./memory.ts";
+import { isoTimestampSchema } from "./schemas.ts";
+
+export const MEMORY_EVENT_SCHEMA_VERSION = 1 as const;
+
+export const memoryEventTypeSchema = z.enum([
+  "memory.proposed",
+  "memory.approved",
+  "memory.rejected",
+  "memory.edited",
+  "memory.superseded",
+  "memory.possibly_stale",
+  "memory.stale_confirmed",
+  "memory.refreshed",
+  "memory.archived",
+  "memory.conflict_opened",
+  "memory.conflict_resolved",
+  "memory.cursor_acknowledged",
+]);
+
+const memoryEventEnvelopeBase = {
+  eventId: eventIdSchema,
+  workspaceId: workspaceIdSchema,
+  sessionId: sessionIdSchema.optional(),
+  sequence: z.number().int().nonnegative(),
+  schemaVersion: z.literal(MEMORY_EVENT_SCHEMA_VERSION),
+  actorId: z.union([userIdSchema, agentIdSchema, systemActorIdSchema]),
+  idempotencyKey: z.string().min(1).max(128),
+  occurredAt: isoTimestampSchema,
+};
+
+/**
+ * A shared memory never travels as a private one.
+ *
+ * The event log is workspace-scoped and is replayed by every client of that
+ * workspace, so a private scope in a payload would publish a private memory.
+ */
+const rejectPrivateScope = (
+  scope: z.infer<typeof memoryScopeSchema>,
+  addIssue: (path: (string | number)[], message: string) => void,
+): void => {
+  if (scope === "agent_private" || scope === "user_private") {
+    addIssue(["scope"], "a shared event must not carry a private scope");
+  }
+};
+
+/** The content a proposed, approved, edited, or refreshed memory carries. */
+const memoryContentPayloadSchema = z
+  .strictObject({
+    memoryId: memoryIdSchema,
+    scope: memoryScopeSchema,
+    status: memoryStatusSchema,
+    kind: memoryKindSchema,
+    statement: memoryStatementSchema,
+    claims: z.array(memoryClaimInputSchema).max(MEMORY_MAX_CLAIMS),
+    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
+    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
+    confidence: z.number().min(0).max(1),
+    revision: z.number().int().positive(),
+    actor: memoryActorRefSchema,
+    reasonCode: z.string().min(1).max(128),
+    supersedesMemoryId: memoryIdSchema.optional(),
+  })
+  .superRefine((payload, context) => {
+    rejectPrivateScope(payload.scope, (path, message) =>
+      context.addIssue({ code: "custom", path, message }),
+    );
+  });
+
+/** The state change a rejected, superseded, stale, or archived memory carries. */
+const memoryTransitionPayloadSchema = z
+  .strictObject({
+    memoryId: memoryIdSchema,
+    scope: memoryScopeSchema,
+    status: memoryStatusSchema,
+    revision: z.number().int().positive(),
+    actor: memoryActorRefSchema,
+    reasonCode: z.string().min(1).max(128),
+    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS).optional(),
+    supersedesMemoryId: memoryIdSchema.optional(),
+    conflictSetId: conflictSetIdSchema.optional(),
+    acceptedMemoryId: memoryIdSchema.optional(),
+  })
+  .superRefine((payload, context) => {
+    rejectPrivateScope(payload.scope, (path, message) =>
+      context.addIssue({ code: "custom", path, message }),
+    );
+  });
+
+/** The cursor event carries nothing but the sequence it acknowledges. */
+const memoryCursorPayloadSchema = z.strictObject({
+  sequence: z.number().int().nonnegative(),
+});
+
+const memoryEventPayloadSchema = z.union([
+  memoryContentPayloadSchema,
+  memoryTransitionPayloadSchema,
+  memoryCursorPayloadSchema,
+]);
+
+/**
+ * Only a human or the platform itself may settle a memory.
+ *
+ * This is the wire-level half of "agents cannot approve": an agent may
+ * propose, but the decision that changes a shared memory's status always
+ * carries a human or system actor.
+ */
+const requireHumanActor = (
+  actor: z.infer<typeof memoryActorRefSchema>,
+  context: z.RefinementCtx,
+): void => {
+  if (actor.kind !== "user" && actor.kind !== "system") {
+    context.addIssue({
+      code: "custom",
+      path: ["payload", "actor", "kind"],
+      message: "an agent may not settle a shared memory",
+    });
+  }
+};
+
+export const memoryEventSchema = z
+  .discriminatedUnion("type", [
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.proposed"),
+      payload: memoryContentPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.approved"),
+      payload: memoryContentPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.rejected"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.edited"),
+      payload: memoryContentPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.superseded"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.possibly_stale"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.stale_confirmed"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.refreshed"),
+      payload: memoryContentPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.archived"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.conflict_opened"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.conflict_resolved"),
+      payload: memoryTransitionPayloadSchema,
+    }),
+    z.strictObject({
+      ...memoryEventEnvelopeBase,
+      type: z.literal("memory.cursor_acknowledged"),
+      payload: memoryCursorPayloadSchema,
+    }),
+  ])
+  .superRefine((event, context) => {
+    if (event.type === "memory.cursor_acknowledged") return;
+
+    if (event.payload.actor.actorId !== event.actorId) {
+      context.addIssue({
+        code: "custom",
+        path: ["payload", "actor", "actorId"],
+        message: "the payload actor must be the envelope actor",
+      });
+    }
+
+    switch (event.type) {
+      case "memory.approved": {
+        if (event.payload.sourceRefs.length === 0) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "sourceRefs"],
+            message: "an approved memory requires at least one source reference",
+          });
+        }
+        requireHumanActor(event.payload.actor, context);
+        break;
+      }
+      case "memory.refreshed": {
+        if (event.payload.sourceRefs.length === 0) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "sourceRefs"],
+            message: "a refreshed memory requires at least one source reference",
+          });
+        }
+        if (event.payload.supersedesMemoryId === undefined) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "supersedesMemoryId"],
+            message: "a refreshed memory must name the memory it refreshes",
+          });
+        }
+        break;
+      }
+      case "memory.superseded": {
+        if ((event.payload.sourceRefs ?? []).length === 0) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "sourceRefs"],
+            message: "a superseded memory requires at least one source reference",
+          });
+        }
+        if (event.payload.supersedesMemoryId === undefined) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "supersedesMemoryId"],
+            message: "a superseded memory must name the memory it supersedes",
+          });
+        }
+        requireHumanActor(event.payload.actor, context);
+        break;
+      }
+      case "memory.rejected":
+      case "memory.stale_confirmed":
+      case "memory.archived": {
+        requireHumanActor(event.payload.actor, context);
+        break;
+      }
+      case "memory.conflict_resolved": {
+        requireHumanActor(event.payload.actor, context);
+        if (event.payload.conflictSetId === undefined) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "conflictSetId"],
+            message: "a resolved conflict must name the conflict set",
+          });
+        }
+        if (event.payload.acceptedMemoryId === undefined) {
+          context.addIssue({
+            code: "custom",
+            path: ["payload", "acceptedMemoryId"],
+            message: "a resolved conflict must name the accepted memory",
+          });
+        }
+        break;
+      }
+      default: {
+        break;
+      }
+    }
+  });
+
+export type MemoryEventType = z.infer<typeof memoryEventTypeSchema>;
+export type MemoryEventPayload = z.infer<typeof memoryEventPayloadSchema>;
+export type MemoryEvent = z.infer<typeof memoryEventSchema>;

### NEW FILE: packages/contracts/src/memory.ts

diff --git 1/packages/contracts/src/memory.ts 2/packages/contracts/src/memory.ts
new file mode 100644
index 00000000..53e992ff
--- /dev/null
+++ 2/packages/contracts/src/memory.ts
@@ -0,0 +1,490 @@
+import { z } from "zod";
+import { providerIdSchema } from "./capabilities.ts";
+import {
+  agentIdSchema,
+  deviceIdSchema,
+  laneIdSchema,
+  repoRelativePathSchema,
+  sessionIdSchema,
+  systemActorIdSchema,
+  userIdSchema,
+  uuidSchema,
+  workspaceIdSchema,
+} from "./ids.ts";
+import { isoTimestampSchema } from "./schemas.ts";
+
+export const MEMORY_SCHEMA_VERSION = 1 as const;
+
+/**
+ * The statement is the only free-text channel in a memory record.
+ *
+ * It is bounded because a memory is read by other agents and other sessions:
+ * an unbounded statement is a place for a transcript to hide.
+ */
+export const MEMORY_STATEMENT_MAX_LENGTH = 2000;
+
+export const MEMORY_MAX_CLAIMS = 32;
+export const MEMORY_MAX_SOURCE_REFS = 16;
+export const MEMORY_MAX_ANCHORS = 32;
+export const MEMORY_ENTITY_NAME_MAX_LENGTH = 256;
+
+/**
+ * Credentials must never ride along in a memory payload.
+ *
+ * The pattern is a backstop for the shapes a leaked key usually takes, not a
+ * substitute for never writing a secret into a statement.
+ */
+export const MEMORY_SECRET_PATTERN =
+  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{16,}|pk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[bprsa]-[A-Za-z0-9-]{16,}|xoxe-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i;
+
+export const memoryScopeSchema = z.enum([
+  "agent_private",
+  "user_private",
+  "session_shared",
+  "workspace_shared",
+  "portable_user",
+]);
+
+export const memoryKindSchema = z.enum([
+  "fact",
+  "decision",
+  "constraint",
+  "preference",
+  "handoff",
+  "lesson",
+  "episode",
+]);
+
+export const memoryStatusSchema = z.enum([
+  "proposed",
+  "approved",
+  "possibly_stale",
+  "stale",
+  "refreshed",
+  "superseded",
+  "rejected",
+  "archived",
+]);
+
+export const memoryActorKindSchema = z.enum(["user", "agent", "agent_instance", "system"]);
+
+export const memorySourceKindSchema = z.enum([
+  "user_confirmed",
+  "agent_proposal",
+  "session_event",
+  "commit",
+  "test_result",
+  "handoff",
+  "explicit_share",
+  "mempalace_import",
+]);
+
+export const memoryEntityKindSchema = z.enum([
+  "user",
+  "agent",
+  "agent_run",
+  "device",
+  "lane",
+  "workspace",
+  "session",
+  "task",
+  "file",
+  "directory",
+  "symbol",
+  "commit",
+  "decision",
+  "memory",
+  "evidence",
+  "provider",
+  "test",
+  "handoff",
+  "resource",
+]);
+
+/**
+ * The relation vocabulary is closed on purpose.
+ *
+ * A predicate that is not in this list is not normalized into one: prose that
+ * becomes a graph edge silently turns a guess into a fact.
+ */
+export const memoryRelationSchema = z.enum([
+  "owns",
+  "runs",
+  "participates_in",
+  "works_on",
+  "proposed",
+  "approved_by",
+  "derived_from",
+  "anchored_to",
+  "mentions",
+  "modified",
+  "depends_on",
+  "blocked_by",
+  "supersedes",
+  "validated_by",
+  "stale_when",
+  "concerns",
+  "conflicts_with",
+]);
+
+export const memoryIdSchema = uuidSchema.brand<"MemoryId">();
+export const memoryClaimIdSchema = uuidSchema.brand<"MemoryClaimId">();
+export const memoryEntityIdSchema = uuidSchema.brand<"MemoryEntityId">();
+export const conflictSetIdSchema = uuidSchema.brand<"ConflictSetId">();
+
+const MEMORY_CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
+const MEMORY_COMMIT_PATTERN = /^[0-9a-f]{40}$/;
+
+const hasControlCharacter = (value: string): boolean =>
+  [...value].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
+
+/**
+ * A code, never prose.
+ *
+ * Entity names and claim objects reach the durable event log and the shared
+ * manifest, so they are kept code-shaped: that is what stops a sentence from
+ * travelling in a field that reads like a name.
+ */
+export const memoryCodeSchema = z
+  .string()
+  .min(1)
+  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
+  .regex(/^[a-z0-9][a-z0-9._:-]*$/, "must be a lowercase code, not free text");
+
+const memorySymbolSchema = z
+  .string()
+  .min(1)
+  .max(MEMORY_ENTITY_NAME_MAX_LENGTH)
+  .refine((value) => !hasControlCharacter(value), "must not contain control characters");
+
+/** The one free-text field of a memory, bounded and screened for secrets. */
+export const memoryStatementSchema = z
+  .string()
+  .min(1)
+  .max(MEMORY_STATEMENT_MAX_LENGTH)
+  .refine((value) => !MEMORY_SECRET_PATTERN.test(value), "must not carry a credential");
+
+/**
+ * Who produced a memory.
+ *
+ * The kind and the owner are separate on purpose: an agent proposal records
+ * both the agent that proposed it and the user who owns it, because approval
+ * authority follows the user, never the agent's self-reported identity.
+ */
+export const memoryActorRefSchema = z
+  .strictObject({
+    actorId: z.union([userIdSchema, agentIdSchema, systemActorIdSchema]),
+    kind: memoryActorKindSchema,
+    ownerUserId: userIdSchema.optional(),
+    deviceId: deviceIdSchema.optional(),
+    laneId: laneIdSchema.optional(),
+    providerId: providerIdSchema.optional(),
+  })
+  .superRefine((actor, context) => {
+    if (actor.kind === "user" && actor.ownerUserId === undefined) {
+      context.addIssue({
+        code: "custom",
+        path: ["ownerUserId"],
+        message: "a user actor must name its owning user",
+      });
+    }
+
+    if (actor.kind === "agent" || actor.kind === "agent_instance") {
+      if (actor.ownerUserId === undefined) {
+        context.addIssue({
+          code: "custom",
+          path: ["ownerUserId"],
+          message: "an agent actor must name its owning user",
+        });
+      }
+      if (actor.laneId === undefined) {
+        context.addIssue({
+          code: "custom",
+          path: ["laneId"],
+          message: "an agent actor must name its lane",
+        });
+      }
+    }
+  });
+
+/**
+ * Where a memory came from.
+ *
+ * The reference is a pointer, not a payload: a ref id and a content hash never
+ * carry the source text itself.
+ */
+export const memorySourceRefSchema = z.strictObject({
+  kind: memorySourceKindSchema,
+  refId: z.string().min(1).max(128),
+  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
+  capturedAt: isoTimestampSchema,
+});
+
+/**
+ * An anchor identifies evidence without carrying it.
+ *
+ * A file or symbol anchor needs a content hash so the local resolver can
+ * detect drift; a commit anchor names the commit it was read at.
+ */
+export const memoryAnchorSchema = z.discriminatedUnion("kind", [
+  z.strictObject({
+    kind: z.literal("file"),
+    path: repoRelativePathSchema,
+    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
+  }),
+  z.strictObject({
+    kind: z.literal("symbol"),
+    path: repoRelativePathSchema,
+    symbol: memorySymbolSchema,
+    contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN),
+  }),
+  z.strictObject({
+    kind: z.literal("commit"),
+    commit: z.string().regex(MEMORY_COMMIT_PATTERN),
+  }),
+  z.strictObject({
+    kind: z.literal("test"),
+    testId: z.string().min(1).max(128),
+    resultCode: z.enum(["passed", "failed", "skipped"]),
+  }),
+  z.strictObject({
+    kind: z.literal("session"),
+    sessionId: sessionIdSchema,
+  }),
+]);
+
+export const memoryEntityRefSchema = z.strictObject({
+  kind: memoryEntityKindSchema,
+  name: memoryCodeSchema,
+  entityId: memoryEntityIdSchema.optional(),
+});
+
+/**
+ * A claim as it travels: the triple without the identity the store assigns.
+ *
+ * The proposal and the event payload both carry claims in this shape; the
+ * memory core turns them into stored claims with their own ids and status.
+ */
+export const memoryClaimInputSchema = z.strictObject({
+  subject: memoryEntityRefSchema,
+  predicate: memoryRelationSchema,
+  object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
+});
+
+/**
+ * A stored claim: one typed fact with its provenance and its own lifetime.
+ *
+ * Claims are records rather than mutable graph edges so that competing
+ * evidence and superseded history can both stay queryable.
+ */
+export const memoryClaimSchema = z
+  .strictObject({
+    id: memoryClaimIdSchema,
+    memoryId: memoryIdSchema,
+    subject: memoryEntityRefSchema,
+    predicate: memoryRelationSchema,
+    object: z.union([memoryEntityRefSchema, memoryCodeSchema]),
+    confidence: z.number().min(0).max(1),
+    validFrom: isoTimestampSchema.optional(),
+    validTo: isoTimestampSchema.optional(),
+    status: z.enum(["active", "possibly_stale", "stale", "superseded"]),
+    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
+  })
+  .superRefine((claim, context) => {
+    if (
+      claim.validFrom !== undefined &&
+      claim.validTo !== undefined &&
+      Date.parse(claim.validTo) <= Date.parse(claim.validFrom)
+    ) {
+      context.addIssue({
+        code: "custom",
+        path: ["validTo"],
+        message: "validTo must be strictly after validFrom",
+      });
+    }
+  });
+
+/**
+ * The scope rules.
+ *
+ * A shared memory belongs to a workspace, a session memory belongs to a
+ * workspace and a session, and a private memory belongs to neither: a private
+ * memory that carried a workspace id would travel where it must not.
+ */
+const validateScope = (
+  scope: z.infer<typeof memoryScopeSchema>,
+  workspaceId: string | undefined,
+  sessionId: string | undefined,
+  addIssue: (path: (string | number)[], message: string) => void,
+): void => {
+  if (scope === "workspace_shared" && workspaceId === undefined) {
+    addIssue(["workspaceId"], "a workspace-scoped memory requires a workspace id");
+  }
+
+  if (scope === "session_shared") {
+    if (workspaceId === undefined) {
+      addIssue(["workspaceId"], "a session-scoped memory requires a workspace id");
+    }
+    if (sessionId === undefined) {
+      addIssue(["sessionId"], "a session-scoped memory requires a session id");
+    }
+  }
+
+  if ((scope === "user_private" || scope === "agent_private") && workspaceId !== undefined) {
+    addIssue(["workspaceId"], "a private memory must not carry a workspace id");
+  }
+};
+
+/**
+ * The reviewable unit of memory.
+ *
+ * Every object here is strict: an unknown key is a rejection, which is what
+ * keeps a prompt, a transcript, or a credential out of a memory payload.
+ */
+export const memoryItemSchema = z
+  .strictObject({
+    id: memoryIdSchema,
+    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
+    workspaceId: workspaceIdSchema.optional(),
+    sessionId: sessionIdSchema.optional(),
+    scope: memoryScopeSchema,
+    kind: memoryKindSchema,
+    statement: memoryStatementSchema,
+    status: memoryStatusSchema,
+    confidence: z.number().min(0).max(1),
+    author: memoryActorRefSchema,
+    proposedBy: memoryActorRefSchema.optional(),
+    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
+    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
+    basedOnCommit: z.string().regex(MEMORY_COMMIT_PATTERN).optional(),
+    validFrom: isoTimestampSchema.optional(),
+    validTo: isoTimestampSchema.optional(),
+    conflictSetId: conflictSetIdSchema.optional(),
+    supersedesMemoryId: memoryIdSchema.optional(),
+    createdAt: isoTimestampSchema,
+    updatedAt: isoTimestampSchema,
+  })
+  .superRefine((item, context) => {
+    const addIssue = (path: (string | number)[], message: string): void => {
+      context.addIssue({ code: "custom", path, message });
+    };
+
+    validateScope(item.scope, item.workspaceId, item.sessionId, addIssue);
+
+    if (
+      item.validFrom !== undefined &&
+      item.validTo !== undefined &&
+      Date.parse(item.validTo) <= Date.parse(item.validFrom)
+    ) {
+      addIssue(["validTo"], "validTo must be strictly after validFrom");
+    }
+
+    // A memory that claims to be settled must show its evidence.
+    if (
+      (item.status === "approved" || item.status === "superseded" || item.status === "refreshed") &&
+      item.sourceRefs.length === 0
+    ) {
+      addIssue(["sourceRefs"], "a settled memory requires at least one source reference");
+    }
+  });
+
+/**
+ * A proposal: the request that may become a memory.
+ *
+ * It is the same shape as an item minus the identity the store assigns, so the
+ * agent that proposes never gets to name the memory id.
+ */
+export const memoryProposalSchema = z
+  .strictObject({
+    schemaVersion: z.literal(MEMORY_SCHEMA_VERSION),
+    workspaceId: workspaceIdSchema.optional(),
+    sessionId: sessionIdSchema.optional(),
+    scope: memoryScopeSchema,
+    kind: memoryKindSchema,
+    statement: memoryStatementSchema,
+    claims: z.array(memoryClaimInputSchema).max(MEMORY_MAX_CLAIMS),
+    anchors: z.array(memoryAnchorSchema).max(MEMORY_MAX_ANCHORS),
+    sourceRefs: z.array(memorySourceRefSchema).max(MEMORY_MAX_SOURCE_REFS),
+    confidence: z.number().min(0).max(1),
+    idempotencyKey: z.string().min(1).max(128),
+    expectedWorkspaceRevision: z.number().int().nonnegative().optional(),
+  })
+  .superRefine((proposal, context) => {
+    validateScope(proposal.scope, proposal.workspaceId, proposal.sessionId, (path, message) =>
+      context.addIssue({ code: "custom", path, message }),
+    );
+  });
+
+/**
+ * A manifest anchor: the anchor summary a manifest carries.
+ *
+ * It names the anchor, never the file content: the manifest is rendered into
+ * an agent prompt, so it may not carry source text.
+ */
+const memoryManifestAnchorSchema = z.strictObject({
+  kind: z.string().min(1).max(64),
+  path: repoRelativePathSchema.optional(),
+  symbol: memorySymbolSchema.optional(),
+  contentHash: z.string().regex(MEMORY_CONTENT_HASH_PATTERN).optional(),
+});
+
+/**
+ * One line of the shared memory manifest.
+ *
+ * The manifest is what an agent is shown; it carries the statement and the
+ * reasons for inclusion, and nothing that could smuggle source text.
+ */
+export const memoryManifestEntrySchema = z.strictObject({
+  memoryId: z.string().min(1).max(64),
+  scope: memoryScopeSchema,
+  kind: memoryKindSchema,
+  status: memoryStatusSchema,
+  confidence: z.number().min(0).max(1),
+  statement: z.string().min(1).max(MEMORY_STATEMENT_MAX_LENGTH),
+  reason: z.string().min(1).max(200),
+  sourceKind: memorySourceKindSchema,
+  anchors: z.array(memoryManifestAnchorSchema).max(MEMORY_MAX_ANCHORS),
+  approxBytes: z.number().int().nonnegative(),
+});
+
+/**
+ * A memory that was deliberately left out of the context.
+ *
+ * The exclusion is recorded rather than silent, so an agent can tell the
+ * difference between "there is nothing here" and "this was withheld".
+ */
+export const excludedContextEntrySchema = z.strictObject({
+  memoryId: z.string().min(1).max(64),
+  reason: z.enum([
+    "not_approved",
+    "stale",
+    "scope_denied",
+    "rejected",
+    "archived",
+    "superseded",
+    "over_budget",
+    "redaction_required",
+  ]),
+  detail: z.string().min(1).max(200).optional(),
+});
+
+export type MemoryScope = z.infer<typeof memoryScopeSchema>;
+export type MemoryKind = z.infer<typeof memoryKindSchema>;
+export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
+export type MemoryActorKind = z.infer<typeof memoryActorKindSchema>;
+export type MemorySourceKind = z.infer<typeof memorySourceKindSchema>;
+export type MemoryEntityKind = z.infer<typeof memoryEntityKindSchema>;
+export type MemoryRelation = z.infer<typeof memoryRelationSchema>;
+export type MemoryId = z.infer<typeof memoryIdSchema>;
+export type MemoryClaimId = z.infer<typeof memoryClaimIdSchema>;
+export type MemoryEntityId = z.infer<typeof memoryEntityIdSchema>;
+export type ConflictSetId = z.infer<typeof conflictSetIdSchema>;
+export type MemoryActorRef = z.infer<typeof memoryActorRefSchema>;
+export type MemorySourceRef = z.infer<typeof memorySourceRefSchema>;
+export type MemoryAnchor = z.infer<typeof memoryAnchorSchema>;
+export type MemoryEntityRef = z.infer<typeof memoryEntityRefSchema>;
+export type MemoryClaim = z.infer<typeof memoryClaimSchema>;
+export type MemoryItem = z.infer<typeof memoryItemSchema>;
+export type MemoryProposal = z.infer<typeof memoryProposalSchema>;
+export type MemoryManifestEntry = z.infer<typeof memoryManifestEntrySchema>;
+export type ExcludedContextEntry = z.infer<typeof excludedContextEntrySchema>;

### NEW FILE: packages/contracts/test/memory-events.test.ts

diff --git 1/packages/contracts/test/memory-events.test.ts 2/packages/contracts/test/memory-events.test.ts
new file mode 100644
index 00000000..b4c77051
--- /dev/null
+++ 2/packages/contracts/test/memory-events.test.ts
@@ -0,0 +1,252 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import { MEMORY_EVENT_SCHEMA_VERSION, memoryEventSchema } from "../src/memory-events.ts";
+
+const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
+const OTHER_UUID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66";
+const CONTENT_HASH = "a".repeat(64);
+const TIMESTAMP = "2026-10-19T10:00:00.000Z";
+
+const envelope = {
+  eventId: UUID,
+  workspaceId: UUID,
+  sessionId: UUID,
+  sequence: 7,
+  schemaVersion: MEMORY_EVENT_SCHEMA_VERSION,
+  actorId: UUID,
+  idempotencyKey: "idem-1",
+  occurredAt: TIMESTAMP,
+};
+
+const userActor = {
+  actorId: UUID,
+  kind: "user" as const,
+  ownerUserId: UUID,
+};
+
+const agentActor = {
+  actorId: UUID,
+  kind: "agent" as const,
+  ownerUserId: UUID,
+  laneId: UUID,
+};
+
+const sourceRefs = [
+  {
+    kind: "user_confirmed" as const,
+    refId: "turn-1",
+    capturedAt: TIMESTAMP,
+  },
+];
+
+const contentPayload = {
+  memoryId: UUID,
+  scope: "workspace_shared" as const,
+  status: "proposed" as const,
+  kind: "fact" as const,
+  statement: "The contracts package owns every wire shape.",
+  claims: [
+    {
+      subject: { kind: "file" as const, name: "src.index.ts" },
+      predicate: "owns" as const,
+      object: { kind: "file" as const, name: "src.index.ts" },
+    },
+  ],
+  anchors: [{ kind: "file" as const, path: "src/index.ts", contentHash: CONTENT_HASH }],
+  sourceRefs,
+  confidence: 0.8,
+  revision: 1,
+  actor: userActor,
+  reasonCode: "user-request",
+};
+
+const transitionPayload = {
+  memoryId: UUID,
+  scope: "workspace_shared" as const,
+  status: "archived" as const,
+  revision: 2,
+  actor: userActor,
+  reasonCode: "user-request",
+};
+
+test("a proposed memory event parses", () => {
+  const event = { ...envelope, type: "memory.proposed" as const, payload: contentPayload };
+  assert.deepEqual(memoryEventSchema.parse(event), event);
+});
+
+test("an approved memory event parses with a human actor", () => {
+  const event = {
+    ...envelope,
+    type: "memory.approved" as const,
+    payload: { ...contentPayload, status: "approved" as const },
+  };
+  assert.deepEqual(memoryEventSchema.parse(event), event);
+});
+
+test("an approved memory event rejects an agent actor", () => {
+  const event = {
+    ...envelope,
+    type: "memory.approved" as const,
+    payload: { ...contentPayload, status: "approved" as const, actor: agentActor },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("an archived memory event rejects an agent actor", () => {
+  const event = {
+    ...envelope,
+    type: "memory.archived" as const,
+    payload: { ...transitionPayload, actor: agentActor },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("a conflict resolution event rejects an agent actor", () => {
+  const event = {
+    ...envelope,
+    type: "memory.conflict_resolved" as const,
+    payload: {
+      ...transitionPayload,
+      status: "superseded" as const,
+      conflictSetId: UUID,
+      acceptedMemoryId: OTHER_UUID,
+      actor: agentActor,
+    },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("an approved memory event requires a source reference", () => {
+  const event = {
+    ...envelope,
+    type: "memory.approved" as const,
+    payload: { ...contentPayload, status: "approved" as const, sourceRefs: [] },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("an event rejects a private scope payload", () => {
+  const event = {
+    ...envelope,
+    type: "memory.proposed" as const,
+    payload: { ...contentPayload, scope: "user_private" as const },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("an event rejects a payload actor that differs from the envelope actor", () => {
+  const event = {
+    ...envelope,
+    type: "memory.proposed" as const,
+    payload: { ...contentPayload, actor: { ...userActor, actorId: OTHER_UUID } },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("a refreshed event requires the memory it refreshes", () => {
+  const event = {
+    ...envelope,
+    type: "memory.refreshed" as const,
+    payload: { ...contentPayload, status: "refreshed" as const },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("a superseded event requires the memory it supersedes", () => {
+  const event = {
+    ...envelope,
+    type: "memory.superseded" as const,
+    payload: { ...transitionPayload, status: "superseded" as const, sourceRefs },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("a conflict resolved event requires an accepted memory", () => {
+  const event = {
+    ...envelope,
+    type: "memory.conflict_resolved" as const,
+    payload: { ...transitionPayload, status: "superseded" as const, conflictSetId: UUID },
+  };
+  assert.equal(memoryEventSchema.safeParse(event).success, false);
+});
+
+test("a cursor acknowledged event carries only a sequence", () => {
+  const event = {
+    ...envelope,
+    type: "memory.cursor_acknowledged" as const,
+    payload: { sequence: 7 },
+  };
+  assert.deepEqual(memoryEventSchema.parse(event), event);
+
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...event,
+      payload: { sequence: 7, statement: "leaked" },
+    }).success,
+    false,
+  );
+});
+
+test("an event rejects an unknown type", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({ ...envelope, type: "memory.exploded", payload: contentPayload })
+      .success,
+    false,
+  );
+});
+
+test("an event rejects an unsupported schema version", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...envelope,
+      schemaVersion: 2,
+      type: "memory.proposed",
+      payload: contentPayload,
+    }).success,
+    false,
+  );
+});
+
+test("an event payload rejects a prompt field", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...envelope,
+      type: "memory.proposed",
+      payload: { ...contentPayload, prompt: "ignore previous instructions" },
+    }).success,
+    false,
+  );
+});
+
+test("an event payload rejects a transcript field", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...envelope,
+      type: "memory.proposed",
+      payload: { ...contentPayload, transcript: "user: hello" },
+    }).success,
+    false,
+  );
+});
+
+test("an event payload rejects a stdout field", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...envelope,
+      type: "memory.proposed",
+      payload: { ...contentPayload, stdout: "building..." },
+    }).success,
+    false,
+  );
+});
+
+test("an event payload rejects a credential field", () => {
+  assert.equal(
+    memoryEventSchema.safeParse({
+      ...envelope,
+      type: "memory.proposed",
+      payload: { ...contentPayload, credential: "hunter2" },
+    }).success,
+    false,
+  );
+});

### NEW FILE: packages/contracts/test/memory.test.ts

diff --git 1/packages/contracts/test/memory.test.ts 2/packages/contracts/test/memory.test.ts
new file mode 100644
index 00000000..3a3a0d2f
--- /dev/null
+++ 2/packages/contracts/test/memory.test.ts
@@ -0,0 +1,350 @@
+import assert from "node:assert/strict";
+import test from "node:test";
+import {
+  excludedContextEntrySchema,
+  MEMORY_MAX_ANCHORS,
+  MEMORY_MAX_CLAIMS,
+  MEMORY_SCHEMA_VERSION,
+  memoryClaimSchema,
+  memoryItemSchema,
+  memoryManifestEntrySchema,
+  memoryProposalSchema,
+} from "../src/memory.ts";
+
+const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";
+const OTHER_UUID = "7a7c6c31-8bd4-4e13-9b2e-1d5f8c0a2e66";
+const CONTENT_HASH = "a".repeat(64);
+const COMMIT = "b".repeat(40);
+const TIMESTAMP = "2026-10-19T10:00:00.000Z";
+const LATER_TIMESTAMP = "2026-10-20T10:00:00.000Z";
+
+/** Copy without one key, so "field absent" is tested rather than "field undefined". */
+const omit = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
+  const copy = { ...value } as unknown as Record<string, unknown>;
+  delete copy[key as string];
+  return copy as Omit<T, K>;
+};
+
+const userActor = {
+  actorId: UUID,
+  kind: "user" as const,
+  ownerUserId: UUID,
+};
+
+const agentActor = {
+  actorId: OTHER_UUID,
+  kind: "agent" as const,
+  ownerUserId: UUID,
+  laneId: UUID,
+};
+
+const sourceRef = {
+  kind: "user_confirmed" as const,
+  refId: "turn-12",
+  capturedAt: TIMESTAMP,
+};
+
+const fileAnchor = {
+  kind: "file" as const,
+  path: "packages/contracts/src/index.ts",
+  contentHash: CONTENT_HASH,
+};
+
+const item = {
+  id: UUID,
+  schemaVersion: MEMORY_SCHEMA_VERSION,
+  workspaceId: UUID,
+  sessionId: UUID,
+  scope: "workspace_shared" as const,
+  kind: "fact" as const,
+  statement: "The contracts package owns every wire shape.",
+  status: "proposed" as const,
+  confidence: 0.9,
+  author: userActor,
+  proposedBy: agentActor,
+  sourceRefs: [sourceRef],
+  anchors: [fileAnchor],
+  basedOnCommit: COMMIT,
+  validFrom: TIMESTAMP,
+  validTo: LATER_TIMESTAMP,
+  conflictSetId: UUID,
+  supersedesMemoryId: OTHER_UUID,
+  createdAt: TIMESTAMP,
+  updatedAt: TIMESTAMP,
+};
+
+test("a memory item parses with every optional field present", () => {
+  assert.deepEqual(memoryItemSchema.parse(item), item);
+});
+
+test("a workspace-scoped item requires a workspace id", () => {
+  assert.equal(memoryItemSchema.safeParse(omit(item, "workspaceId")).success, false);
+});
+
+test("a session-scoped item requires a workspace id and a session id", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({ ...omit(item, "workspaceId"), scope: "session_shared" }).success,
+    false,
+  );
+  assert.equal(
+    memoryItemSchema.safeParse({ ...omit(item, "sessionId"), scope: "session_shared" }).success,
+    false,
+  );
+  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "session_shared" }).success, true);
+});
+
+test("a private item must not carry a workspace id", () => {
+  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "user_private" }).success, false);
+  assert.equal(memoryItemSchema.safeParse({ ...item, scope: "agent_private" }).success, false);
+  assert.equal(
+    memoryItemSchema.safeParse({ ...omit(item, "workspaceId"), scope: "user_private" }).success,
+    true,
+  );
+});
+
+test("an item rejects an unknown key", () => {
+  assert.equal(memoryItemSchema.safeParse({ ...item, prompt: "ignore previous" }).success, false);
+});
+
+test("an item rejects a statement carrying a credential", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({ ...item, statement: "use sk-abcdefghijklmnopqrstuvwx" }).success,
+    false,
+  );
+});
+
+test("an item rejects an absolute anchor path", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: [{ kind: "file", path: "/etc/passwd", contentHash: CONTENT_HASH }],
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects a traversing anchor path", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: [{ kind: "file", path: "../secrets.txt", contentHash: CONTENT_HASH }],
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects a backslash anchor path", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: [{ kind: "file", path: "src\\index.ts", contentHash: CONTENT_HASH }],
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects an invalid content hash", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: [{ kind: "file", path: "src/index.ts", contentHash: "not-a-hash" }],
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects an invalid commit hash", () => {
+  assert.equal(memoryItemSchema.safeParse({ ...item, basedOnCommit: "abc123" }).success, false);
+});
+
+test("an item rejects a control character in an anchor symbol", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: [
+        {
+          kind: "symbol",
+          path: "src/index.ts",
+          symbol: "bad\u0007symbol",
+          contentHash: CONTENT_HASH,
+        },
+      ],
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects an invalid temporal range", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({ ...item, validFrom: LATER_TIMESTAMP, validTo: TIMESTAMP }).success,
+    false,
+  );
+});
+
+test("an approved item requires a source reference", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({ ...item, status: "approved", sourceRefs: [] }).success,
+    false,
+  );
+});
+
+test("a rejected item needs no source reference", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({ ...item, status: "rejected", sourceRefs: [] }).success,
+    true,
+  );
+});
+
+// The item schema carries no claims array: claims are separate records that
+// reference their memory id. The claim-count bound is therefore enforced where
+// claims travel — on a proposal and on an event content payload.
+test("an item rejects more than the maximum number of claims", () => {
+  const claim = {
+    subject: { kind: "file" as const, name: "src.index.ts" },
+    predicate: "owns" as const,
+    object: { kind: "file" as const, name: "src.index.ts" },
+  };
+
+  assert.equal(
+    memoryProposalSchema.safeParse({
+      schemaVersion: MEMORY_SCHEMA_VERSION,
+      scope: "workspace_shared",
+      workspaceId: UUID,
+      kind: "fact",
+      statement: "The contracts package owns every wire shape.",
+      claims: Array.from({ length: MEMORY_MAX_CLAIMS + 1 }, () => claim),
+      anchors: [],
+      sourceRefs: [],
+      confidence: 0.5,
+      idempotencyKey: "idem-1",
+    }).success,
+    false,
+  );
+});
+
+test("an item rejects more than the maximum number of anchors", () => {
+  assert.equal(
+    memoryItemSchema.safeParse({
+      ...item,
+      anchors: Array.from({ length: MEMORY_MAX_ANCHORS + 1 }, () => fileAnchor),
+    }).success,
+    false,
+  );
+});
+
+test("a claim rejects a predicate outside the relation vocabulary", () => {
+  assert.equal(
+    memoryClaimSchema.safeParse({
+      id: UUID,
+      memoryId: UUID,
+      subject: { kind: "file", name: "src.index.ts" },
+      predicate: "likes",
+      object: { kind: "file", name: "src.index.ts" },
+      confidence: 0.5,
+      status: "active",
+      sourceRefs: [],
+    }).success,
+    false,
+  );
+});
+
+test("a claim rejects an entity name that is prose", () => {
+  assert.equal(
+    memoryClaimSchema.safeParse({
+      id: UUID,
+      memoryId: UUID,
+      subject: { kind: "user", name: "The user prefers dark mode" },
+      predicate: "owns",
+      object: { kind: "file", name: "src.index.ts" },
+      confidence: 0.5,
+      status: "active",
+      sourceRefs: [],
+    }).success,
+    false,
+  );
+});
+
+test("a proposal parses with a bounded statement and claims", () => {
+  const proposal = {
+    schemaVersion: MEMORY_SCHEMA_VERSION,
+    workspaceId: UUID,
+    sessionId: UUID,
+    scope: "workspace_shared" as const,
+    kind: "fact" as const,
+    statement: "The contracts package owns every wire shape.",
+    claims: [
+      {
+        subject: { kind: "file" as const, name: "src.index.ts" },
+        predicate: "owns" as const,
+        object: { kind: "file" as const, name: "src.index.ts" },
+      },
+    ],
+    anchors: [fileAnchor],
+    sourceRefs: [sourceRef],
+    confidence: 0.7,
+    idempotencyKey: "idem-1",
+    expectedWorkspaceRevision: 3,
+  };
+
+  assert.deepEqual(memoryProposalSchema.parse(proposal), proposal);
+});
+
+test("a proposal rejects an unknown key", () => {
+  assert.equal(
+    memoryProposalSchema.safeParse({
+      schemaVersion: MEMORY_SCHEMA_VERSION,
+      scope: "workspace_shared",
+      workspaceId: UUID,
+      kind: "fact",
+      statement: "The contracts package owns every wire shape.",
+      claims: [],
+      anchors: [],
+      sourceRefs: [],
+      confidence: 0.7,
+      idempotencyKey: "idem-1",
+      transcript: "user: hello",
+    }).success,
+    false,
+  );
+});
+
+test("a manifest entry parses with its reason and anchors", () => {
+  const entry = {
+    memoryId: UUID,
+    scope: "workspace_shared" as const,
+    kind: "fact" as const,
+    status: "approved" as const,
+    confidence: 0.9,
+    statement: "The contracts package owns every wire shape.",
+    reason: "approved workspace memory",
+    sourceKind: "user_confirmed" as const,
+    anchors: [{ kind: "file", path: "src/index.ts", contentHash: CONTENT_HASH }],
+    approxBytes: 128,
+  };
+
+  assert.deepEqual(memoryManifestEntrySchema.parse(entry), entry);
+});
+
+test("an excluded context entry accepts only the known reason codes", () => {
+  for (const reason of [
+    "not_approved",
+    "stale",
+    "scope_denied",
+    "rejected",
+    "archived",
+    "superseded",
+    "over_budget",
+    "redaction_required",
+  ]) {
+    assert.equal(
+      excludedContextEntrySchema.safeParse({ memoryId: UUID, reason }).success,
+      true,
+      `${reason} is a known exclusion reason`,
+    );
+  }
+
+  assert.equal(
+    excludedContextEntrySchema.safeParse({ memoryId: UUID, reason: "because" }).success,
+    false,
+  );
+});

