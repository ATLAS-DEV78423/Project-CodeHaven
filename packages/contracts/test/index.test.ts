import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
  AgentState,
  ContextManifest,
  DeviceId,
  DurableEvent,
  ErrorCode,
  ErrorEnvelope,
  EventCursor,
  EventId,
  IndexHit,
  LaneId,
  Logger,
  PlanStepId,
  ProviderId,
  SessionId,
  SessionLifecycle,
  SnapshotId,
  SnapshotMetadata,
  UserId,
  WorkspaceId,
  WorkspaceRole,
} from "../src/index.ts";
import * as contracts from "../src/index.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

/** Every public value name the barrel must export, and nothing else. */
const PUBLIC_NAMES = [
  "ContractValidationError",
  "EVENT_PAYLOAD_MAX_BYTES",
  "EVENT_PAYLOAD_MAX_KEYS",
  "REDACTED",
  "agentCapabilitiesSchema",
  "agentCapabilityManifestSchema",
  "agentEventSchema",
  "agentStateSchema",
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
  "indexHitSchema",
  "isoTimestampSchema",
  "laneIdSchema",
  "parseContract",
  "planStepIdSchema",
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
  ContextManifest,
  DeviceId,
  DurableEvent,
  ErrorCode,
  ErrorEnvelope,
  EventCursor,
  EventId,
  IndexHit,
  LaneId,
  Logger,
  PlanStepId,
  ProviderId,
  SessionId,
  SessionLifecycle,
  SnapshotId,
  SnapshotMetadata,
  UserId,
  WorkspaceId,
  WorkspaceRole,
];

test("the barrel exports exactly the public names", () => {
  assert.deepEqual(Object.keys(contracts).sort(), [...PUBLIC_NAMES].sort());
});

test("the barrel exports the public types", () => {
  // The check is the compile-time alias above; this keeps it referenced.
  const witness: PublicTypes | undefined = undefined;
  assert.equal(witness, undefined);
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
