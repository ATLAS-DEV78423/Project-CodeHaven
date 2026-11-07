import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentAdapter,
  AgentProcessPort,
  AgentRun,
  AgentStartInput,
} from "@codehaven/agent-core";
import type {
  AgentCapabilities,
  AgentLaunchResult,
  AgentStopResult,
  BridgeAgentEvent,
  AgentEvent as ContractAgentEvent,
  LaneId,
  ProviderId,
  SessionId,
  WorkspaceId,
} from "@codehaven/contracts";
import {
  type AgentTransportBridge,
  createBridgeAgentProcessPort,
  createLaneAgentPort,
  declareLaunchEnv,
  launchLaneAgent,
} from "../src/session/agent-transport.ts";
import type { LaunchApprovalPresentation } from "../src/session/launch-approval.ts";
import { ApprovalDeniedError } from "../src/session/launch-gate.ts";
import type { LaneStartHandoff } from "../src/session/worktree-provisioning.ts";

/**
 * The bridge-backed agent transport.
 *
 * What this proves: an adapter's process port reaches the bridge with the
 * approved command and the declared environment, receives pushed lines in
 * order, settles its wait on the exit (including a lost connection), and the
 * launch composition starts the adapter in the handoff's worktree — never a
 * shared checkout. It does not prove a provider's semantics; that is the
 * adapter's own suite.
 */

const WORKSPACE = "55555555-5555-4555-8555-555555555555" as WorkspaceId;
// The tenant's workspace id is a different string from the bridge's: a handoff
// carries both, and a test that only ever passes one value cannot tell which
// side received it.
const API_WORKSPACE = "44444444-4444-4444-8444-444444444444";
const SESSION = "66666666-6666-4666-8666-666666666666" as SessionId;
const LANE = "88888888-8888-4888-8888-888888888888" as LaneId;
const START = "2026-01-01T00:00:00.000Z";

const HANDOFF: LaneStartHandoff = {
  apiWorkspaceId: API_WORKSPACE,
  bridgeWorkspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  metadata: {
    label: "lane-8888",
    branch: "codehaven/session/lane",
    baseCommit: "0123456789abcdef0123456789abcdef01234567",
    state: "ready",
  },
  cwd: "/home/ada/project/.codehaven/worktrees/lane-8888",
};

/** A fake bridge that records calls and lets a test push agent frames. */
const fakeBridge = () => {
  const launched: Array<{
    workspaceId: string;
    executable: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
  }> = [];
  const writes: Array<{ agentId: string; line: string }> = [];
  const endedInput: string[] = [];
  const stopped: string[] = [];
  const listeners = new Set<(event: BridgeAgentEvent) => void>();
  let nextAgent = 0;
  let stopResult: AgentStopResult = { agentId: "", exitCode: 0, signal: null };
  let endInputFailure: Error | undefined;

  const bridge: AgentTransportBridge = {
    launchAgent: async (input): Promise<AgentLaunchResult> => {
      launched.push(input);
      nextAgent += 1;
      return { agentId: `agent-${nextAgent}`, pid: 1000 + nextAgent, startedAt: START };
    },
    writeAgent: async (agentId, line) => {
      writes.push({ agentId, line });
    },
    endAgentInput: async (agentId) => {
      if (endInputFailure !== undefined) throw endInputFailure;
      endedInput.push(agentId);
    },
    stopAgent: async (agentId) => {
      stopped.push(agentId);
      const result = { ...stopResult, agentId };
      stopResult = result;
      return result;
    },
    onAgentEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  const emit = (event: BridgeAgentEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  return {
    bridge,
    launched,
    writes,
    endedInput,
    stopped,
    emit,
    listenerCount: () => listeners.size,
    setStopResult: (result: AgentStopResult) => {
      stopResult = result;
    },
    failEndInput: (error: Error) => {
      endInputFailure = error;
    },
  };
};

const LAUNCH = {
  executable: "/usr/bin/opencode",
  args: ["acp"],
  cwd: HANDOFF.cwd,
  env: { PATH: "/usr/bin" },
};

const capabilities = (): AgentCapabilities => ({
  structuredEvents: true,
  approvals: false,
  cancellation: true,
  resume: true,
  hooks: false,
  modelSelection: true,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
});

/** A minimal adapter: it records its start input and returns one event. */
const fakeAdapter = (options?: {
  readonly refuse?: boolean;
  readonly launchWith?: AgentProcessPort;
}) => {
  const starts: AgentStartInput[] = [];
  const events: ContractAgentEvent[] = [
    { type: "session_started", agentState: "running", occurredAt: START },
  ];
  const adapter: AgentAdapter = {
    providerId: "generic" as ProviderId,
    detect: async () => ({ available: true }),
    capabilities: async () => ({
      providerId: "generic" as ProviderId,
      providerVersion: "0.0.0-test",
      capabilities: capabilities(),
      detectedAt: START,
    }),
    start: async (input) => {
      starts.push(input);
      if (options?.refuse === true) {
        return { ok: false, reason: "not_available" };
      }
      if (options?.launchWith !== undefined) {
        // A real adapter launches through its port; the fake must too, or the
        // composition's environment would never be exercised.
        await options.launchWith.launch({
          executable: "/usr/bin/opencode",
          args: ["acp"],
          cwd: input.workspaceRoot,
          env: {},
        });
      }
      return { ok: true, value: { runId: "run-1" } as AgentRun };
    },
    send: async () => ({ ok: true, value: undefined }),
    stop: async () => ({
      ok: true,
      value: { runId: "run-1", state: "cancelled", graceful: true },
    }),
    events: () => ({
      [Symbol.asyncIterator]: () => {
        let index = 0;
        return {
          next: async () =>
            index < events.length
              ? { value: events[index++] as ContractAgentEvent, done: false }
              : { value: undefined as never, done: true },
        };
      },
    }),
  };
  return { adapter, starts };
};

test("the declared environment is filtered to the closed allowlist", () => {
  const declared = declareLaunchEnv({
    PATH: "/usr/bin",
    HOME: "/home/ada",
    AWS_SECRET_ACCESS_KEY: "not-for-a-child",
    NODE_OPTIONS: "--require=something",
    OPENCODE_CONFIG: "/home/ada/.config/opencode",
  });

  assert.deepEqual(Object.keys(declared).sort(), ["HOME", "OPENCODE_CONFIG", "PATH"]);
  assert.equal(declared.PATH, "/usr/bin");
});

test("the port launches the approved command with the workspace and env", async () => {
  const fake = fakeBridge();
  const port = createBridgeAgentProcessPort({ bridge: fake.bridge, workspaceId: WORKSPACE });

  const process = await port.launch(LAUNCH);

  assert.equal(fake.launched.length, 1);
  assert.deepEqual(fake.launched[0], {
    workspaceId: WORKSPACE,
    executable: LAUNCH.executable,
    args: ["acp"],
    cwd: LAUNCH.cwd,
    env: { PATH: "/usr/bin" },
  });
  // Nothing is read from the process yet, so no line and no exit are invented.
  assert.equal(fake.listenerCount(), 1);
  await process.stop();
});

test("stdout lines arrive in order and the wait settles on the exit", async () => {
  const fake = fakeBridge();
  fake.setStopResult({ agentId: "agent-1", exitCode: 0, signal: null });
  const port = createBridgeAgentProcessPort({ bridge: fake.bridge, workspaceId: WORKSPACE });
  const process = await port.launch(LAUNCH);

  fake.emit({ event: "agent.stdout", agentId: "agent-1", line: "first" });
  fake.emit({ event: "agent.stdout", agentId: "agent-1", line: "second" });
  fake.emit({ event: "agent.exit", agentId: "agent-1", exitCode: 7, signal: null });

  const lines: string[] = [];
  for await (const line of process.stdout) {
    lines.push(line);
  }
  // The port preserves the delimiter: a consumer reassembles lines from chunks.
  assert.deepEqual(lines, ["first\n", "second\n"]);
  assert.deepEqual(await process.wait(), { exitCode: 7, signal: null });
  // The subscription is released when the run ends, and the stream stays ended.
  assert.equal(fake.listenerCount(), 0);
  const after = [];
  for await (const line of process.stdout) {
    after.push(line);
  }
  assert.deepEqual(after, []);
});

test("the port forwards writes and stops through the bridge", async () => {
  const fake = fakeBridge();
  fake.setStopResult({ agentId: "agent-1", exitCode: null, signal: "SIGTERM" });
  const port = createBridgeAgentProcessPort({ bridge: fake.bridge, workspaceId: WORKSPACE });
  const process = await port.launch(LAUNCH);

  await process.writeLine('{"jsonrpc":"2.0"}');
  assert.deepEqual(fake.writes, [{ agentId: "agent-1", line: '{"jsonrpc":"2.0"}' }]);

  const stopped = await process.stop();
  assert.deepEqual(stopped, { exitCode: null, signal: "SIGTERM" });
  assert.deepEqual(fake.stopped, ["agent-1"]);
  assert.deepEqual(await process.wait(), { exitCode: null, signal: "SIGTERM" });
});

test("a lost connection settles the wait with an unknown exit, not a clean one", async () => {
  const fake = fakeBridge();
  const port = createBridgeAgentProcessPort({ bridge: fake.bridge, workspaceId: WORKSPACE });
  const process = await port.launch(LAUNCH);

  fake.emit({ event: "agent.exit", agentId: "agent-1", exitCode: null, signal: null });

  assert.deepEqual(await process.wait(), { exitCode: null, signal: null });
});

test("the port closes stdin for its own agent, and a bridge refusal rejects", async () => {
  const fake = fakeBridge();
  const port = createBridgeAgentProcessPort({ bridge: fake.bridge, workspaceId: WORKSPACE });
  const process = await port.launch(LAUNCH);

  await process.endInput();
  assert.deepEqual(fake.endedInput, ["agent-1"]);
  assert.deepEqual(fake.writes, []);

  fake.failEndInput(new Error("the agent input could not be closed"));
  await assert.rejects(process.endInput(), /the agent input could not be closed/);
});

test("the launch composition starts the adapter in the handoff's worktree", async () => {
  const fake = fakeBridge();
  const port = createLaneAgentPort({
    bridge: fake.bridge,
    bridgeWorkspaceId: WORKSPACE,
    confirm: async () => true,
    hostEnv: { PATH: "/usr/bin", HOME: "/home/ada", AWS_SECRET_ACCESS_KEY: "nope" },
  });
  const { adapter, starts } = fakeAdapter({ launchWith: port });

  const launched = await launchLaneAgent({
    adapter,
    handoff: HANDOFF,
    instructions: "memory only",
  });

  assert.equal(launched.ok, true);
  assert.equal(starts.length, 1);
  assert.equal(starts[0]?.workspaceRoot, HANDOFF.cwd);
  assert.equal(starts[0]?.laneId, LANE);
  assert.equal(starts[0]?.instructions, "memory only");
  // The composition declares the allowlisted environment, never the whole one.
  assert.deepEqual(fake.launched[0]?.env, { PATH: "/usr/bin", HOME: "/home/ada" });
  // And the bridge is addressed by its own id, never the tenant's.
  assert.equal(fake.launched[0]?.workspaceId, WORKSPACE);

  if (!launched.ok) return;
  const events: ContractAgentEvent[] = [];
  for await (const event of launched.events) {
    events.push(event);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0]?.type, "session_started");
});

test("the port the composition builds asks a person before any child can start", async () => {
  const fake = fakeBridge();
  const presented: LaunchApprovalPresentation[] = [];
  const port = createLaneAgentPort({
    bridge: fake.bridge,
    bridgeWorkspaceId: WORKSPACE,
    confirm: async (presentation) => {
      presented.push(presentation);
      return false;
    },
  });

  await assert.rejects(port.launch(LAUNCH), (error: unknown) => {
    assert.ok(error instanceof ApprovalDeniedError);
    return true;
  });

  // The refusal is the port's own, before the only call that could start a
  // child: nothing reached the bridge.
  assert.deepEqual(presented, [
    { executable: LAUNCH.executable, args: LAUNCH.args, cwd: LAUNCH.cwd },
  ]);
  assert.equal(fake.launched.length, 0);
});

test("a refused start returns the adapter's code and launches no process", async () => {
  const fake = fakeBridge();
  const { adapter } = fakeAdapter({ refuse: true });

  const launched = await launchLaneAgent({
    adapter,
    handoff: HANDOFF,
    instructions: "memory only",
  });

  assert.equal(launched.ok, false);
  assert.equal(launched.ok === false && launched.reason, "not_available");
  assert.equal(fake.launched.length, 0);
});

test("a denied approval returns approval_denied and starts no process", async () => {
  const fake = fakeBridge();
  const presented: LaunchApprovalPresentation[] = [];
  const port = createLaneAgentPort({
    bridge: fake.bridge,
    bridgeWorkspaceId: WORKSPACE,
    confirm: async (presentation) => {
      presented.push(presentation);
      return false;
    },
  });
  const { adapter } = fakeAdapter({ launchWith: port });

  const launched = await launchLaneAgent({
    adapter,
    handoff: HANDOFF,
    instructions: "remember: the retry is bounded",
  });

  assert.deepEqual(launched, { ok: false, reason: "approval_denied" });
  // Nothing reached the bridge: the refusal happened before the only call that
  // could start a child, and the adapter's own launch never returned a process.
  assert.equal(fake.launched.length, 0);
  // The person was asked about the exact command the adapter chose, and nothing
  // about the environment.
  assert.equal(presented.length, 1);
  assert.deepEqual(presented[0], {
    executable: "/usr/bin/opencode",
    args: ["acp"],
    cwd: HANDOFF.cwd,
  });
});

test("an approved launch works in the handoff cwd and is told exactly the instructions", async () => {
  const fake = fakeBridge();
  const port = createLaneAgentPort({
    bridge: fake.bridge,
    bridgeWorkspaceId: WORKSPACE,
    confirm: async () => true,
  });
  const { adapter, starts } = fakeAdapter({ launchWith: port });

  const launched = await launchLaneAgent({
    adapter,
    handoff: HANDOFF,
    instructions: "remember: the retry is bounded",
  });

  assert.equal(launched.ok, true);
  assert.equal(starts.length, 1);
  assert.equal(starts[0]?.workspaceRoot, HANDOFF.cwd);
  assert.equal(starts[0]?.instructions, "remember: the retry is bounded");
  // The approved command is the one that runs.
  assert.equal(fake.launched.length, 1);
  assert.equal(fake.launched[0]?.executable, "/usr/bin/opencode");
  assert.deepEqual(fake.launched[0]?.args, ["acp"]);
});
