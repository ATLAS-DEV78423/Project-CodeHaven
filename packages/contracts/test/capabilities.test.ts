import assert from "node:assert/strict";
import test from "node:test";
import {
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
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
  assert.deepEqual(agentCapabilitiesSchema.parse(capabilities), capabilities);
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
  for (const state of ["queued", "running", "waiting-approval", "blocked", "completed", "failed"]) {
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
