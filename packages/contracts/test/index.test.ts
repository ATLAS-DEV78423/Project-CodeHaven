import assert from "node:assert/strict";
import test from "node:test";
import {
  ContractValidationError,
  EVENT_PAYLOAD_MAX_BYTES,
  EVENT_PAYLOAD_MAX_KEYS,
  REDACTED,
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
  agentStateSchema,
  contextManifestSchema,
  createLogger,
  deviceIdSchema,
  durableEventSchema,
  errorCodeSchema,
  errorEnvelopeSchema,
  eventCursorSchema,
  eventIdSchema,
  eventSchemaVersionSchema,
  eventTypeSchema,
  indexHitSchema,
  isoTimestampSchema,
  laneIdSchema,
  parseContract,
  planStepIdSchema,
  providerIdSchema,
  redactText,
  redactValue,
  repoRelativePathSchema,
  sessionIdSchema,
  sessionLifecycleSchema,
  snapshotIdSchema,
  snapshotMetadataSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
  workspaceIdentitySchema,
  workspaceRoleSchema,
} from "../src/index.ts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const publicSurface = {
  ContractValidationError,
  EVENT_PAYLOAD_MAX_BYTES,
  EVENT_PAYLOAD_MAX_KEYS,
  REDACTED,
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
  agentStateSchema,
  contextManifestSchema,
  createLogger,
  deviceIdSchema,
  durableEventSchema,
  errorCodeSchema,
  errorEnvelopeSchema,
  eventCursorSchema,
  eventIdSchema,
  eventSchemaVersionSchema,
  eventTypeSchema,
  indexHitSchema,
  isoTimestampSchema,
  laneIdSchema,
  parseContract,
  planStepIdSchema,
  providerIdSchema,
  redactText,
  redactValue,
  repoRelativePathSchema,
  sessionIdSchema,
  sessionLifecycleSchema,
  snapshotIdSchema,
  snapshotMetadataSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
  workspaceIdentitySchema,
  workspaceRoleSchema,
};

test("the barrel exports every public name", () => {
  for (const [name, value] of Object.entries(publicSurface)) {
    assert.notEqual(value, undefined, `${name} is not exported`);
  }
});

test("a durable event round-trips through JSON unchanged", () => {
  const event = durableEventSchema.parse({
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

  const roundTripped = durableEventSchema.parse(JSON.parse(JSON.stringify(event)));

  assert.deepEqual(roundTripped, event);
});
