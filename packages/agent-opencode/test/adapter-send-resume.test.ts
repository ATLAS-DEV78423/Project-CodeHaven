import assert from "node:assert/strict";
import test from "node:test";
import type { AgentAdapter, AgentRun } from "@codehaven/agent-core";
import type { AgentEvent, LaneId } from "@codehaven/contracts";
import { createOpenCodeAdapter } from "../src/adapter.ts";
import { startFakePeer } from "./fake-peer.ts";

const INSTALLED = {
  platform: "linux" as const,
  env: { OPENCODE_BIN: "/opt/oc" },
  exists: () => true,
};

const START = {
  laneId: "66666666-6666-4666-8666-666666666666" as LaneId,
  workspaceRoot: "/tmp/worktree",
  instructions: "memory only",
};

const drain = async (adapter: AgentAdapter, run: AgentRun): Promise<AgentEvent[]> => {
  const seen: AgentEvent[] = [];
  for await (const event of adapter.events(run)) {
    seen.push(event);
  }
  return seen;
};

const methodsOf = (peer: ReturnType<typeof startFakePeer>): unknown[] =>
  peer.frames.filter((frame) => "method" in frame).map((frame) => frame.method);

test("a text message becomes another session/prompt and its events flow", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);
  await drain(adapter, started.value);

  const sent = await adapter.send({ run: started.value, message: { kind: "text", text: "again" } });
  assert.deepEqual(sent, { ok: true, value: undefined });

  const prompts = peer.frames.filter((frame) => frame.method === "session/prompt");
  assert.equal(prompts.length, 2);
  assert.deepEqual(prompts[1]?.params, {
    sessionId: "ses_test",
    prompt: [{ type: "text", text: "again" }],
  });
});

test("an approval message is refused because the manifest denies approvals", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const sent = await adapter.send({
    run: started.value,
    message: { kind: "approval", approvalId: "a1", decision: "approve" },
  });
  assert.deepEqual(sent, { ok: false, reason: "unsupported_capability" });
});

test("a resume replays the earlier session through session/load and keeps the run id", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const first = await adapter.start(START);
  assert.ok(first.ok);
  await drain(adapter, first.value);

  const resumed = await adapter.start({ ...START, resume: { fromRunId: first.value.runId } });
  assert.ok(resumed.ok);
  assert.equal(resumed.value.runId, first.value.runId, "a resumed run is the same run");
  await drain(adapter, resumed.value);

  assert.ok(
    methodsOf(peer).includes("session/load"),
    "resume did not use the interface the probe proved",
  );
  assert.equal((await adapter.capabilities()).capabilities.resume, true);
});

test("a resume of a run the adapter never issued is refused", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const resumed = await adapter.start({ ...START, resume: { fromRunId: "never-issued" } });
  assert.deepEqual(resumed, { ok: false, reason: "unknown_run" });
  assert.equal(peer.launchInput.calls, 0);
});

test("an unknown run is a programming error and throws", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  assert.throws(() => adapter.events({ runId: "never-issued" }), /never issued/);
});
