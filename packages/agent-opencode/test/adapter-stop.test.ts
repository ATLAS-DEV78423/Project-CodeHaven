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

test("a stop asks the provider to cancel and reports a graceful ending", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "cancelled", waitForCancel: true });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const stopped = await adapter.stop({ run: started.value });
  assert.deepEqual(stopped, {
    ok: true,
    value: { runId: started.value.runId, state: "cancelled", graceful: true },
  });
  assert.ok(
    methodsOf(peer).includes("session/cancel"),
    "the provider was never asked to cancel",
  );
  assert.equal(peer.killed, false, "a provider that agrees is not killed");
});

test("a provider that ignores the cancel is killed, and the ending says so", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn", ignoreCancel: true });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const stopped = await adapter.stop({ run: started.value });
  assert.ok(stopped.ok);
  assert.equal(stopped.value.state, "cancelled");
  assert.equal(stopped.value.graceful, false);
  assert.equal(peer.killed, true);

  // The stream ends on the kill, with the cancellation and nothing invented after it.
  const seen = await drain(adapter, started.value);
  assert.equal(seen.at(-1)?.agentState, "cancelled");
  assert.equal(seen.filter((event) => event.type === "session_finished").length, 1);
});

test("stopping an unknown run is refused, not thrown", async () => {
  const adapter = createOpenCodeAdapter({ launch: () => Promise.reject(new Error("no")) });
  assert.deepEqual(await adapter.stop({ run: { runId: "never-issued" } }), {
    ok: false,
    reason: "unknown_run",
  });
});

test("a second stop on a finished run is refused", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);
  await drain(adapter, started.value);
  assert.deepEqual(await adapter.stop({ run: started.value }), {
    ok: false,
    reason: "already_finished",
  });
});
