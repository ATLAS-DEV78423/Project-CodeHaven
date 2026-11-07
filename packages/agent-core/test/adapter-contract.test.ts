import assert from "node:assert/strict";
import test from "node:test";
import type { LaneId } from "@codehaven/contracts";
import {
  type AgentStartInput,
  MCP_SERVER_NAME_PATTERN,
  mcpServerNamesAreValid,
  REQUIRED_CAPABILITY,
} from "../src/adapter.ts";
import { createFakeAdapter, type FakeScript, fakeScripts } from "../src/fake-provider.ts";

/**
 * The contract's honesty rules — CP5.1/CP5.2.
 *
 * The roadmap's stop condition is "approval/resume is simulated". These tests
 * are the proof that it is not: every input a manifest can gate is refused with
 * `unsupported_capability` when the manifest denies it, and a fixture that asks
 * for what its own manifest denies refuses to start rather than dropping the
 * part it cannot do.
 */

const LANE_ID = "66666666-6666-4666-8666-666666666666" as LaneId;

const START: AgentStartInput = {
  laneId: LANE_ID,
  workspaceRoot: "/tmp/worktree",
  instructions: "memory only",
};

const providerFor = (script: FakeScript) => createFakeAdapter({ script });

const started = async (script: FakeScript, input: Partial<AgentStartInput> = {}) => {
  const provider = providerFor(script);
  const result = await provider.adapter.start({ ...START, ...input });
  assert.equal(result.ok, true, "the run must start");
  if (!result.ok) {
    throw new Error("unreachable");
  }
  return { provider, run: result.value };
};

test("a model is refused when the provider does not declare model selection", async () => {
  const provider = providerFor({
    steps: [],
    capabilities: { modelSelection: false },
  });

  const result = await provider.adapter.start({ ...START, model: "some-model" });

  assert.deepEqual(result, { ok: false, reason: "unsupported_capability" });
});

test("a resume is refused when the provider does not declare resume", async () => {
  const provider = providerFor({
    steps: [],
    capabilities: { resume: false },
  });

  const result = await provider.adapter.start({ ...START, resume: { fromRunId: "earlier" } });

  assert.deepEqual(result, { ok: false, reason: "unsupported_capability" });
});

test("an approval decision is refused when the provider does not declare approvals", async () => {
  // A running provider, so the refusal is about the capability and not about
  // the run being over.
  const { provider, run } = await started({
    ...fakeScripts.hang(),
    capabilities: { approvals: false },
  });

  const result = await provider.adapter.send({
    run,
    message: { kind: "approval", approvalId: "approval-1", decision: "approve" },
  });

  assert.deepEqual(result, { ok: false, reason: "unsupported_capability" });
});

test("a script that parks on an approval refuses to start without the capability", async () => {
  // The fixture asks for what its manifest denies — the run never starts,
  // rather than parking on a decision the provider cannot receive.
  const provider = providerFor({
    ...fakeScripts.approval(),
    capabilities: { approvals: false },
  });

  assert.deepEqual(await provider.adapter.start(START), {
    ok: false,
    reason: "invalid_input",
  });
});

test("a script that needs structured events refuses to start without them", async () => {
  // `progress_summary` is a structured event. A provider that declares it has
  // none would be inventing the fact, so the run never starts.
  const provider = providerFor({
    ...fakeScripts.progress(),
    capabilities: { structuredEvents: false },
  });

  const result = await provider.adapter.start(START);

  assert.deepEqual(result, { ok: false, reason: "invalid_input" });
});

test("a coarse script runs without structured events", async () => {
  const { provider, run } = await started({
    ...fakeScripts.completion(),
    capabilities: { structuredEvents: false },
  });

  const types: string[] = [];
  for await (const event of provider.adapter.events(run)) {
    types.push(event.type);
  }

  assert.deepEqual(types, ["session_started", "session_finished"]);
});

test("an unavailable provider is detected as unavailable and refuses to start", async () => {
  const provider = providerFor({ steps: [], available: false });

  assert.deepEqual(await provider.adapter.detect(), { available: false });
  assert.deepEqual(await provider.adapter.start(START), { ok: false, reason: "not_available" });
});

test("the manifest carries the script's narrowing and the rest of the defaults", async () => {
  const provider = providerFor({
    steps: [],
    capabilities: { approvals: false },
    version: "fake/2.0.0",
  });

  const manifest = await provider.adapter.capabilities();

  assert.equal(manifest.providerId, "generic");
  assert.equal(manifest.providerVersion, "fake/2.0.0");
  assert.equal(manifest.capabilities.approvals, false);
  // The rest is not narrowed by one flag.
  assert.equal(manifest.capabilities.cancellation, true);
  assert.equal(manifest.capabilities.localOnly, true);
  assert.match(manifest.detectedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test("a provider without cancellation is still stopped, and says it was not graceful", async () => {
  const { provider, run } = await started({
    ...fakeScripts.cancel(),
    capabilities: { cancellation: false },
  });

  const stopped = await provider.adapter.stop({ run });

  assert.equal(stopped.ok, true);
  if (!stopped.ok) {
    return;
  }
  // Cancelled either way — the flag is how the surface tells "it agreed" from
  // "it was killed".
  assert.equal(stopped.value.state, "cancelled");
  assert.equal(stopped.value.graceful, false);
});

test("the capability each optional input needs is a table, not a convention", () => {
  assert.deepEqual(REQUIRED_CAPABILITY, {
    model: "modelSelection",
    resume: "resume",
    approval: "approvals",
  });
});

test("MCP_SERVER_NAME_PATTERN accepts letters, digits, underscore and hyphen within 64 chars", () => {
  for (const name of ["a", "A", "0", "codehaven", "my_server-1", "_-9Az", "a".repeat(64)]) {
    assert.equal(MCP_SERVER_NAME_PATTERN.test(name), true, `accept ${name}`);
  }
});

test("MCP_SERVER_NAME_PATTERN refuses a dot, quote, space, empty string and >64 chars", () => {
  for (const name of ["a.b", 'a"b', "a b", "", "a".repeat(65), "a/b", "a=b", "a:b"]) {
    assert.equal(MCP_SERVER_NAME_PATTERN.test(name), false, `refuse ${JSON.stringify(name)}`);
  }
});

test("mcpServerNamesAreValid accepts undefined, empty and valid names and refuses one bad name", () => {
  assert.equal(mcpServerNamesAreValid(undefined), true);
  assert.equal(mcpServerNamesAreValid([]), true);
  assert.equal(mcpServerNamesAreValid([{ name: "codehaven", command: "node", args: [] }]), true);
  assert.equal(
    mcpServerNamesAreValid([
      { name: "ok", command: "node", args: [] },
      { name: "bad.name", command: "node", args: [] },
    ]),
    false,
  );
});
