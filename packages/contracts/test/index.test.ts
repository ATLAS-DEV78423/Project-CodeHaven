import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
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
  GitStatusPayload,
  GitStatusResult,
  HandshakePayload,
  HandshakeResult,
  IndexHit,
  LaneId,
  Logger,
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
  "ContractValidationError",
  "EVENT_PAYLOAD_MAX_BYTES",
  "EVENT_PAYLOAD_MAX_KEYS",
  "REDACTED",
  "agentCapabilitiesSchema",
  "agentCapabilityManifestSchema",
  "agentEventSchema",
  "agentStateSchema",
  "bridgeApprovalSchema",
  "bridgeCommandSchema",
  "bridgeRequestSchema",
  "bridgeResponseSchema",
  "bridgeSessionDirectoryName",
  "bridgeSessionFileSchema",
  "bridgeWorkspaceSchema",
  "contextManifestSchema",
  "createLogger",
  "deviceIdSchema",
  "durableEventSchema",
  "errorCodeSchema",
  "errorEnvelopeSchema",
  "eventCursorSchema",
  "eventIdSchema",
  "eventSchemaVersionSchema",
  "eventTypeSchema",
  "gitStatusPayloadSchema",
  "gitStatusResultSchema",
  "handshakePayloadSchema",
  "handshakeResultSchema",
  "indexHitSchema",
  "isoTimestampSchema",
  "laneIdSchema",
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
  GitStatusPayload,
  GitStatusResult,
  HandshakePayload,
  HandshakeResult,
  IndexHit,
  LaneId,
  Logger,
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
  UserId,
  WorkspaceId,
  WorkspaceListResult,
  WorkspaceRole,
];

/** One of the public types the barrel must export. */
type PublicType = PublicTypes[number];

test("the barrel exports exactly the public names", () => {
  assert.deepEqual(Object.keys(contracts).sort(), [...PUBLIC_NAMES].sort());
});

test("the barrel exports the public types", () => {
  // The compile-time half of this check is the PublicTypes alias: it names
  // every type-only export, so a missing or renamed export fails the
  // typecheck. The runtime half asserts that the barrel still hands back a
  // usable value of one of those types.
  const lines: string[] = [];
  const logger: PublicType = contracts.createLogger((line) => lines.push(line));
  assert.ok("info" in logger);
  logger.info("index.test", { count: 1 });

  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line !== undefined);
  const parsed = JSON.parse(line) as Record<string, unknown>;
  assert.equal(parsed.event, "index.test");
  assert.equal(parsed.count, 1);
});

test("a durable event round-trips through JSON unchanged", () => {
  const event = contracts.durableEventSchema.parse({
    eventId: UUID,
    workspaceId: UUID,
    sessionId: UUID,
    sequence: 42,
    type: "snapshot.published",
    schemaVersion: 1,
    actorId: UUID,
    occurredAt: "2026-10-19T10:00:00.000Z",
    payload: { ref: "refs/cosession/x" },
  });

  const roundTripped = contracts.durableEventSchema.parse(JSON.parse(JSON.stringify(event)));

  assert.deepEqual(roundTripped, event);
});
