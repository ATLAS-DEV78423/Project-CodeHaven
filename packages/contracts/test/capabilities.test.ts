import assert from "node:assert/strict";
import test from "node:test";
import {
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentDetectionSchema,
  agentEventSchema,
  agentMessageSchema,
  agentStateSchema,
  providerIdSchema,
} from "../src/capabilities.ts";

const capabilities = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: false,
  hooks: false,
  modelSelection: false,
  transcriptExport: false,
  localOnly: true as const,
};

const manifest = {
  providerId: "opencode" as const,
  providerVersion: "1.2.3",
  capabilities,
  detectedAt: "2026-10-19T10:00:00.000Z",
};

test("providerIdSchema accepts the supported providers", () => {
  for (const providerId of ["opencode", "codex", "claude-code", "generic"]) {
    assert.equal(providerIdSchema.parse(providerId), providerId);
  }
});

test("providerIdSchema rejects unknown providers", () => {
  assert.equal(providerIdSchema.safeParse("chatgpt").success, false);
});

test("agentCapabilitiesSchema accepts a capability set", () => {
  assert.deepEqual(agentCapabilitiesSchema.parse(capabilities), {
    ...capabilities,
    memoryContext: false,
    structuredMemoryProposals: false,
  });
});

test("a capability set without the memory fields parses with both disabled", () => {
  const parsed = agentCapabilitiesSchema.parse(capabilities);
  assert.equal(parsed.memoryContext, false);
  assert.equal(parsed.structuredMemoryProposals, false);
});

test("a capability set can enable structured memory proposals", () => {
  const parsed = agentCapabilitiesSchema.parse({
    ...capabilities,
    memoryContext: true,
    structuredMemoryProposals: true,
  });
  assert.equal(parsed.memoryContext, true);
  assert.equal(parsed.structuredMemoryProposals, true);
});

test("agentCapabilitiesSchema rejects a non-local agent", () => {
  assert.equal(
    agentCapabilitiesSchema.safeParse({ ...capabilities, localOnly: false }).success,
    false,
  );
});

test("agentCapabilityManifestSchema accepts a capability manifest", () => {
  assert.equal(agentCapabilityManifestSchema.parse(manifest).providerVersion, "1.2.3");
});

test("agentCapabilityManifestSchema rejects an empty provider version", () => {
  assert.equal(
    agentCapabilityManifestSchema.safeParse({ ...manifest, providerVersion: "" }).success,
    false,
  );
});

test("agentStateSchema accepts the normalized agent states", () => {
  for (const state of [
    "queued",
    "running",
    "waiting-approval",
    "blocked",
    "completed",
    "failed",
    // A cancelled run is its own terminal state, not a failed one (CP5.1).
    "cancelled",
  ]) {
    assert.equal(agentStateSchema.parse(state), state);
  }
});

test("agentStateSchema rejects non-hyphenated spellings", () => {
  assert.equal(agentStateSchema.safeParse("waiting_approval").success, false);
  assert.equal(agentStateSchema.safeParse("waiting approval").success, false);
});

test("agentEventSchema accepts an approval event", () => {
  assert.equal(
    agentEventSchema.parse({
      type: "approval_waiting",
      agentState: "waiting-approval",
      occurredAt: "2026-10-19T10:00:00.000Z",
      detail: "tool approval requested",
    }).detail,
    "tool approval requested",
  );
});

test("agentEventSchema accepts a files-changed event with repository-relative paths", () => {
  assert.deepEqual(
    agentEventSchema.parse({
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-19T10:00:00.000Z",
      changedPaths: ["src/index.ts"],
    }).changedPaths,
    ["src/index.ts"],
  );
});

test("agentEventSchema rejects escaping changed paths", () => {
  assert.equal(
    agentEventSchema.safeParse({
      type: "files_changed",
      agentState: "running",
      occurredAt: "2026-10-19T10:00:00.000Z",
      changedPaths: ["../escape.ts"],
    }).success,
    false,
  );
});

test("agentEventSchema rejects unknown event types", () => {
  assert.equal(
    agentEventSchema.safeParse({
      type: "totally_made_up",
      agentState: "running",
      occurredAt: "2026-10-19T10:00:00.000Z",
    }).success,
    false,
  );
});

test("a detection without a version is valid", () => {
  assert.deepEqual(agentDetectionSchema.parse({ available: false }), { available: false });
});

test("a detection carries no path, and a path is refused rather than carried", () => {
  assert.equal(
    agentDetectionSchema.safeParse({ available: true, executable: "/usr/bin/opencode" }).success,
    false,
  );
});

test("an approval message without an approval id is refused", () => {
  assert.equal(agentMessageSchema.safeParse({ kind: "approval", decision: "approve" }).success, false);
});

test("a text message carries text and nothing else", () => {
  assert.equal(agentMessageSchema.safeParse({ kind: "text", text: "hi" }).success, true);
  assert.equal(agentMessageSchema.safeParse({ kind: "text", text: "hi", runId: "x" }).success, false);
});

test("a text message longer than one bridge frame is refused", () => {
  assert.equal(
    agentMessageSchema.safeParse({ kind: "text", text: "x".repeat(65_537) }).success,
    false,
  );
});

test("an approval decision is approve or deny, never a sentence", () => {
  assert.equal(
    agentMessageSchema.safeParse({ kind: "approval", approvalId: "a1", decision: "approve" }).success,
    true,
  );
  assert.equal(
    agentMessageSchema.safeParse({ kind: "approval", approvalId: "a1", decision: "yes please" })
      .success,
    false,
  );
});
