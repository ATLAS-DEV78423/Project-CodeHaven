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

test("a child that exits mid-run ends the stream with an error and no finish", async () => {
  const peer = startFakePeer({ updates: [], crashAfterUpdates: 1, exitCode: 1 });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const seen = await drain(adapter, started.value);

  assert.equal(seen.at(-1)?.type, "session_error");
  assert.equal(seen.at(-1)?.agentState, "failed");
  assert.equal(
    seen.filter((event) => event.type === "session_finished").length,
    0,
    "a crash was reported as a finish",
  );
});

test("an error detail is a fixed sentence, never provider output", async () => {
  const peer = startFakePeer({ updates: [], crashAfterUpdates: 0, exitCode: 1 });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const seen = await drain(adapter, started.value);
  const error = seen.find((event) => event.type === "session_error");
  // The provider's stderr is discarded by the bridge and never forwarded, so the
  // detail can only be the adapter's own sentence.
  assert.equal(error?.detail, "the provider connection ended without finishing");
});

test("a transport that closes without a stop reason is a crash, not a finish", async () => {
  const peer = startFakePeer({ updates: [], closeWithoutStop: true });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const seen = await drain(adapter, started.value);
  assert.equal(seen.at(-1)?.type, "session_error");
  assert.equal(seen.filter((event) => event.type === "session_finished").length, 0);
});

test("a stop reason still ends with a finish, so the two facts stay distinct", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);

  const seen = await drain(adapter, started.value);
  assert.equal(seen.at(-1)?.type, "session_finished");
  assert.equal(seen.filter((event) => event.type === "session_error").length, 0);
});
