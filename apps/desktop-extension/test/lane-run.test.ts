import assert from "node:assert/strict";
import test from "node:test";
import type { AgentAdapter, AgentProcessPort, AgentRun, AgentStartInput } from "@codehaven/agent-core";
import { type AgentStartMemoryPackage, MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import type {
  AgentCapabilities,
  AgentEvent,
  AgentLaunchResult,
  AgentStopResult,
  BridgeAgentEvent,
  LaneId,
  ProviderId,
  SessionId,
  WorkspaceId,
  WorktreeCreatePayload,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import type {
  ApiLane,
  ApiLaneWorktree,
  ApiResult,
  JoinLaneRequest,
} from "../src/session/api-client.ts";
import { runLane } from "../src/session/lane-run.ts";

/**
 * The lane run: provision, then launch, from the package the preview produced.
 *
 * What this proves: the prompt the adapter is told is the package's rendered
 * instructions and nothing else (ADR-0006), a person's refusal starts nothing,
 * and a failure is reported in the phase that actually failed. The launch
 * itself is `agent-transport.test.ts`; the provisioning is `lane-start.test.ts`.
 */

const WORKSPACE = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const SESSION = "22222222-2222-4222-8222-222222222222" as SessionId;
const LANE = "33333333-3333-4333-8333-333333333333" as LaneId;
const BASE = "0123456789abcdef0123456789abcdef01234567";
const CWD = "/home/ada/.codehaven/worktrees/lane";
const AGENT_STARTED = "2026-01-01T00:00:00.000Z";
const ACCESS_TOKEN = "access-token-value";

const CAPABILITIES: AgentCapabilities = {
  structuredEvents: false,
  approvals: false,
  cancellation: false,
  resume: false,
  hooks: false,
  modelSelection: false,
  transcriptExport: false,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

const WORKTREE_METADATA = {
  label: "lane-one",
  branch: "codehaven/session/lane",
  baseCommit: BASE,
  state: "ready",
} as const;

/**
 * The package a person reviewed.
 *
 * It deliberately carries a path, a line range and a content hash: those are
 * what the manifest is for, and none of them may reach the agent.
 */
const PACKAGE: AgentStartMemoryPackage = {
  promptVersion: MEMORY_PROMPT_VERSION,
  renderedInstructions: "memory only: the retry is bounded",
  approvedMemory: [],
  contextManifest: {
    entries: [
      {
        path: "src/retry.ts",
        startLine: 1,
        endLine: 20,
        contentHash: "c".repeat(64),
        category: "memory",
        reason: "an approved memory anchors here",
        memoryIds: [],
      },
    ],
    approxBytes: 120,
  },
  promptHash: "d".repeat(64),
  excluded: [],
};

const created = (): WorktreeCreateResult => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  metadata: WORKTREE_METADATA,
  path: CWD,
  resultCode: "ok",
});

const listed = (): WorktreeListResult => ({
  workspaceId: WORKSPACE,
  worktrees: [{ sessionId: SESSION, laneId: LANE, metadata: WORKTREE_METADATA, path: CWD }],
});

const joined = (): ApiLane => ({
  laneId: LANE,
  sessionId: SESSION,
  providerId: "generic",
  agentStatus: "idle",
  coordinationState: "active",
});

/** A minimal adapter: it launches through its port, as a real one does. */
const fakeAdapter = (options: { readonly launchWith?: AgentProcessPort } = {}) => {
  const starts: AgentStartInput[] = [];
  const events: readonly AgentEvent[] = [
    { type: "session_started", agentState: "running", occurredAt: AGENT_STARTED },
  ];
  const adapter: AgentAdapter = {
    providerId: "generic" as ProviderId,
    detect: async () => ({ available: true }),
    capabilities: async () => ({
      providerId: "generic" as ProviderId,
      providerVersion: "0.0.0-test",
      capabilities: CAPABILITIES,
      detectedAt: AGENT_STARTED,
    }),
    start: async (input) => {
      starts.push(input);
      if (options.launchWith !== undefined) {
        // The gate guards the port, so an approved command is the only one that
        // reaches the bridge.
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
              ? { value: events[index++] as AgentEvent, done: false }
              : { value: undefined as never, done: true },
        };
      },
    }),
  };
  return { adapter, starts };
};

/** A fake for every seam one run crosses, recording what reached the bridge. */
const setup = (
  script: {
    readonly join?: ApiResult<ApiLane>;
    readonly list?: WorktreeListResult;
  } = {},
) => {
  const order: string[] = [];
  const frames: Array<{ executable: string; args: string[]; cwd: string }> = [];
  const joinBodies: JoinLaneRequest[] = [];

  const worktree = {
    createWorktree: async (payload: WorktreeCreatePayload): Promise<WorktreeCreateResult> => {
      order.push("create");
      return { ...created(), metadata: { ...WORKTREE_METADATA, label: payload.label } };
    },
    listWorktrees: async (): Promise<WorktreeListResult> => {
      order.push("verify");
      return script.list ?? listed();
    },
  };

  const api = {
    joinLane: async (
      _accessToken: string,
      _workspaceId: string,
      _sessionId: string,
      body: JoinLaneRequest,
    ): Promise<ApiResult<ApiLane>> => {
      order.push("join");
      joinBodies.push(body);
      return script.join ?? { ok: true, value: joined() };
    },
    attachLaneWorktree: async (): Promise<ApiResult<ApiLaneWorktree>> => {
      order.push("attach");
      return {
        ok: true,
        value: { laneId: LANE, sessionId: SESSION, worktree: WORKTREE_METADATA },
      };
    },
  };

  const transport = {
    launchAgent: async (input: {
      workspaceId: string;
      executable: string;
      args: string[];
      cwd: string;
      env: Record<string, string>;
    }): Promise<AgentLaunchResult> => {
      order.push("launch");
      frames.push({ executable: input.executable, args: input.args, cwd: input.cwd });
      return { agentId: "agent-1", pid: 1001, startedAt: AGENT_STARTED };
    },
    writeAgent: async (): Promise<void> => undefined,
    stopAgent: async (agentId: string): Promise<AgentStopResult> => ({
      agentId,
      exitCode: 0,
      signal: null,
    }),
    onAgentEvent: (_listener: (event: BridgeAgentEvent) => void): (() => void) => () => undefined,
  };

  const bridge = { ...worktree, ...transport };

  return {
    order,
    frames,
    joinBodies,
    bridge,
    input: {
      lane: {
        bridge,
        client: api,
        accessToken: ACCESS_TOKEN,
        workspaceId: WORKSPACE,
        sessionId: SESSION,
        laneId: LANE,
        label: WORKTREE_METADATA.label,
        baseCommit: BASE,
        providerId: "generic" as ProviderId,
        capabilities: CAPABILITIES,
      },
      accessToken: ACCESS_TOKEN,
      package: PACKAGE,
    },
  };
};

test("the agent is told the previewed instructions, never the package", async () => {
  const fake = setup();
  const told: string[] = [];

  const result = await runLane({
    ...fake.input,
    adapterFactory: (port) => {
      const built = fakeAdapter({ launchWith: port });
      const adapter: AgentAdapter = {
        ...built.adapter,
        start: async (input) => {
          told.push(input.instructions);
          return built.adapter.start(input);
        },
      };
      return adapter;
    },
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(told, [PACKAGE.renderedInstructions]);
  // ADR-0006: the manifest carries paths, ranges and hashes, and never travels.
  assert.equal(JSON.stringify(told).includes("sha256"), false);
  assert.equal(JSON.stringify(told).includes("src/retry.ts"), false);
  assert.equal(JSON.stringify(told).includes(PACKAGE.promptHash), false);

  if (!result.ok) return;
  assert.equal(result.handoff.cwd, CWD);
  assert.deepEqual(fake.order, ["join", "create", "verify", "attach", "launch"]);
  assert.deepEqual(fake.frames, [{ executable: "/usr/bin/opencode", args: ["acp"], cwd: CWD }]);

  // The stream the run produced is handed to the caller, undrained.
  const seen: AgentEvent[] = [];
  for await (const event of result.events) {
    seen.push(event);
  }
  assert.deepEqual(
    seen.map((event) => event.type),
    ["session_started"],
  );
});

test("a denied approval refuses in the launch phase and starts no process", async () => {
  const fake = setup();
  const presented: Array<{ executable: string; args: readonly string[]; cwd: string }> = [];

  const result = await runLane({
    ...fake.input,
    adapterFactory: (port) => fakeAdapter({ launchWith: port }).adapter,
    confirm: async (presentation) => {
      presented.push(presentation);
      return false;
    },
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.phase, "launch");
  assert.match(result.message, /not approved/i);
  assert.equal("events" in result, false);
  // Nothing reached the bridge, and the person was asked about the exact command.
  assert.equal(fake.frames.length, 0);
  assert.deepEqual(presented, [{ executable: "/usr/bin/opencode", args: ["acp"], cwd: CWD }]);
});

test("a refused join reports the join phase and builds no adapter", async () => {
  const fake = setup({
    join: {
      ok: false,
      failure: { kind: "forbidden", message: "this account does not have access to that" },
    },
  });
  let factories = 0;

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => {
      factories += 1;
      return fakeAdapter().adapter;
    },
    confirm: async () => true,
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.phase, "join");
  assert.equal("handoff" in result, false);
  // Nothing local happened, and no adapter was built for a lane that was not joined.
  assert.deepEqual(fake.order, ["join"]);
  assert.equal(factories, 0);
});

test("a worktree that cannot be verified reports the verification phase, not the launch", async () => {
  const fake = setup({
    list: {
      workspaceId: WORKSPACE,
      worktrees: [
        { sessionId: SESSION, laneId: LANE, metadata: WORKTREE_METADATA, path: "/other/lane" },
      ],
    },
  });

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter().adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.phase, "verification");
  assert.match(result.message, /could not be verified/);
  assert.deepEqual(fake.order, ["join", "create", "verify"]);
});
