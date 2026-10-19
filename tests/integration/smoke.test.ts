import assert from "node:assert/strict";
import test from "node:test";
import {
  agentCapabilityManifestSchema,
  durableEventSchema,
  parseContract,
} from "@codehaven/contracts";

const UUID = "3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55";

const event = {
  eventId: UUID,
  workspaceId: UUID,
  sessionId: UUID,
  sequence: 7,
  type: "snapshot.published",
  schemaVersion: 1,
  actorId: UUID,
  occurredAt: "2026-10-19T10:00:00.000Z",
  payload: { ref: "refs/cosession/x" },
};

const manifest = {
  providerId: "opencode",
  providerVersion: "1.2.3",
  capabilities: {
    structuredEvents: true,
    approvals: true,
    cancellation: true,
    resume: false,
    hooks: false,
    modelSelection: true,
    transcriptExport: false,
    localOnly: true,
  },
  detectedAt: "2026-10-19T10:00:00.000Z",
};

test("a durable event parses through the package's public entry point", () => {
  const parsed = parseContract(durableEventSchema, event);
  assert.equal(parsed.sequence, 7);
  assert.equal(parsed.type, "snapshot.published");
  assert.equal(parsed.payload.ref, "refs/cosession/x");
});

test("a capability manifest parses through the package's public entry point", () => {
  const parsed = parseContract(agentCapabilityManifestSchema, manifest);
  assert.equal(parsed.providerId, "opencode");
  assert.equal(parsed.capabilities.localOnly, true);
});

test("an invalid event throws a ContractValidationError through the public entry point", () => {
  assert.throws(
    () => parseContract(durableEventSchema, { ...event, schemaVersion: 2 }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "ContractValidationError");
      return true;
    },
  );
});

test("the package exposes durableEventSchema as a zod schema", () => {
  assert.equal(typeof durableEventSchema, "object");
  assert.equal(typeof durableEventSchema.parse, "function");
  assert.equal(typeof durableEventSchema.safeParse, "function");
});
