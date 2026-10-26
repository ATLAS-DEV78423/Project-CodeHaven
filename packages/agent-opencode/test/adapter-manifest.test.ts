import assert from "node:assert/strict";
import test from "node:test";
import { createOpenCodeAdapter } from "../src/adapter.ts";

const neverLaunched = () => Promise.reject(new Error("this test must not launch anything"));

test("an uninstalled provider is detected as unavailable", async () => {
  const adapter = createOpenCodeAdapter({
    launch: neverLaunched,
    detect: { platform: "linux", env: {}, exists: () => false },
  });
  assert.deepEqual(await adapter.detect(), { available: false });
});

test("the manifest declares exactly what the probe established, and nothing more", async () => {
  const adapter = createOpenCodeAdapter({
    launch: neverLaunched,
    detect: { platform: "linux", env: { OPENCODE_BIN: "/opt/oc" }, exists: () => true },
    now: () => new Date("2026-10-26T10:00:00.000Z"),
  });
  const manifest = await adapter.capabilities();

  assert.equal(manifest.providerId, "opencode");
  assert.deepEqual(
    {
      structuredEvents: manifest.capabilities.structuredEvents,
      approvals: manifest.capabilities.approvals,
      cancellation: manifest.capabilities.cancellation,
      resume: manifest.capabilities.resume,
      hooks: manifest.capabilities.hooks,
      modelSelection: manifest.capabilities.modelSelection,
      transcriptExport: manifest.capabilities.transcriptExport,
      memoryContext: manifest.capabilities.memoryContext,
      structuredMemoryProposals: manifest.capabilities.structuredMemoryProposals,
    },
    {
      structuredEvents: true,
      approvals: false,
      // Both were false when Task 5 landed and flipped in the tasks that proved
      // them: resume in Task 7, cancellation in Task 8.
      cancellation: true,
      resume: true,
      hooks: false,
      modelSelection: true,
      transcriptExport: false,
      memoryContext: false,
      structuredMemoryProposals: false,
    },
  );
  assert.equal(manifest.detectedAt, "2026-10-26T10:00:00.000Z");
  assert.equal(manifest.providerVersion, "not-detected");
});
