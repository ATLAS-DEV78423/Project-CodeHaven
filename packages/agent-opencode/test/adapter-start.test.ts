import assert from "node:assert/strict";
import test from "node:test";
import type { AgentAdapter, AgentRun } from "@codehaven/agent-core";
import type { AgentEvent, LaneId } from "@codehaven/contracts";
import { createOpenCodeAdapter } from "../src/adapter.ts";
import { startFakePeer } from "./fake-peer.ts";

/**
 * A machine where the provider is installed.
 *
 * The plan's steps let these tests fall back to real detection, which makes them
 * depend on whether OpenCode happens to be installed where they run. Naming the
 * install keeps the test about the adapter.
 */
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

test("a start produces a session_started event and the mapped stream, in order", async () => {
  const peer = startFakePeer({
    updates: [
      { sessionUpdate: "tool_call", title: "Read file" },
      { sessionUpdate: "tool_call_update", locations: [{ path: "src/a.ts" }] },
      { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "secret reasoning" } },
    ],
    stopReason: "end_turn",
  });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });

  const started = await adapter.start(START);
  assert.ok(started.ok);
  const seen = await drain(adapter, started.value);

  assert.deepEqual(
    seen.map((event) => event.type),
    ["session_started", "progress_summary", "files_changed", "session_finished"],
  );
  assert.equal(seen.at(-1)?.agentState, "completed");
  assert.doesNotMatch(JSON.stringify(seen), /secret reasoning/);
});

test("the handshake declares client capabilities and opens the session at the workspace root", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);
  await drain(adapter, started.value);

  const methods = peer.frames.filter((frame) => "method" in frame).map((frame) => frame.method);
  assert.deepEqual(methods.slice(0, 3), ["initialize", "session/new", "session/prompt"]);
  const newSession = peer.frames.find((frame) => frame.method === "session/new");
  assert.deepEqual(newSession?.params, { cwd: "/tmp/worktree", mcpServers: [] });
  assert.deepEqual(peer.launchInput.args, ["acp"]);
  // The launcher supplies the allowlist; the adapter declares nothing.
  assert.deepEqual(peer.launchInput.env, {});
  assert.equal(peer.launchInput.cwd, "/tmp/worktree");
});

test("an uninstalled provider refuses to start", async () => {
  const adapter = createOpenCodeAdapter({
    launch: () => Promise.reject(new Error("must not launch")),
    detect: { platform: "linux", env: {}, exists: () => false },
  });
  const started = await adapter.start(START);
  assert.deepEqual(started, { ok: false, reason: "not_available" });
});

test("instructions larger than one bridge frame are refused, not truncated", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start({ ...START, instructions: "x".repeat(65_537) });
  assert.deepEqual(started, { ok: false, reason: "invalid_input" });
  assert.equal(peer.launchInput.calls, 0, "nothing was launched");
});

test("an unexpected permission request is answered, never left to hang", async () => {
  const peer = startFakePeer({
    updates: [{ sessionUpdate: "tool_call", title: "Run tests" }],
    requestPermission: true,
    stopReason: "end_turn",
  });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  const started = await adapter.start(START);
  assert.ok(started.ok);
  const seen = await drain(adapter, started.value);

  assert.equal(peer.permissionAnswered, true, "the run would have hung");
  assert.ok(
    seen.some((event) => event.type === "session_error"),
    "a request the manifest denies is an error the surface can show",
  );
});

test("the manifest reports the version the handshake declared", async () => {
  const peer = startFakePeer({ updates: [], stopReason: "end_turn" });
  const adapter = createOpenCodeAdapter({ launch: peer.launch, detect: INSTALLED });
  assert.equal((await adapter.capabilities()).providerVersion, "not-detected");

  const started = await adapter.start(START);
  assert.ok(started.ok);
  await drain(adapter, started.value);

  // A path is never a version: only the handshake can say what is running.
  assert.equal((await adapter.capabilities()).providerVersion, "2.0.32");
});
