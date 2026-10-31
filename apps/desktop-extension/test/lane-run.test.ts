import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentAdapter,
  AgentDetection,
  AgentProcessPort,
  AgentRun,
  AgentStartInput,
} from "@codehaven/agent-core";
import { type AgentStartMemoryPackage, MEMORY_PROMPT_VERSION } from "@codehaven/context-core";
import type {
  AgentCapabilities,
  AgentEvent,
  AgentLaunchResult,
  AgentStopResult,
  BridgeAgentEvent,
  LaneEventEnvelope,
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
  ApiLaneEventAck,
  ApiLaneWorktree,
  ApiResult,
  JoinLaneRequest,
} from "../src/session/api-client.ts";
import { LaneEventsUnreported, runLane } from "../src/session/lane-run.ts";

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

/** Three events of one run, so the loop has a first, a middle and a last. */
const STARTED: AgentEvent = {
  type: "session_started",
  agentState: "running",
  occurredAt: AGENT_STARTED,
};

const PROGRESS: AgentEvent = {
  type: "progress_summary",
  agentState: "running",
  occurredAt: AGENT_STARTED,
  detail: "reading the plan",
};

const FINISHED_OK: AgentEvent = {
  type: "session_finished",
  agentState: "completed",
  occurredAt: AGENT_STARTED,
  detail: "completed",
};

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

/**
 * A minimal adapter: it launches through its port, as a real one does.
 *
 * `providerId` and `manifest` are settable so a test can prove the lane's
 * declaration is the adapter's rather than a constant this file also knows.
 * `detect` is settable for the same reason: whether this machine has the
 * provider is the adapter's answer, and the run has no other source for it.
 */
const fakeAdapter = (
  options: {
    readonly launchWith?: AgentProcessPort;
    readonly events?: readonly AgentEvent[];
    readonly providerId?: ProviderId;
    readonly manifest?: AgentCapabilities;
    readonly detect?: () => Promise<AgentDetection>;
  } = {},
) => {
  const starts: AgentStartInput[] = [];
  const events: readonly AgentEvent[] = options.events ?? [STARTED];
  const providerId = options.providerId ?? ("generic" as ProviderId);
  const adapter: AgentAdapter = {
    providerId,
    detect: options.detect ?? (async () => ({ available: true })),
    capabilities: async () => ({
      providerId,
      providerVersion: "0.0.0-test",
      capabilities: options.manifest ?? CAPABILITIES,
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
    /** The post that fails, counting from zero. Every other post is accepted. */
    readonly failAt?: number;
  } = {},
) => {
  const order: string[] = [];
  const frames: Array<{ executable: string; args: string[]; cwd: string }> = [];
  const joinBodies: JoinLaneRequest[] = [];
  /** Every envelope the run offered to the durable route, in the order offered. */
  const posts: LaneEventEnvelope[] = [];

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
    appendLaneEvent: async (
      _accessToken: string,
      _workspaceId: string,
      _sessionId: string,
      _laneId: string,
      envelope: LaneEventEnvelope,
    ): Promise<ApiResult<ApiLaneEventAck>> => {
      const attempt = posts.length;
      posts.push(envelope);
      if (script.failAt === attempt) {
        return {
          ok: false,
          failure: { kind: "unavailable", message: "the server could not be reached" },
        };
      }
      return { ok: true, value: { laneSequence: attempt + 1, recordedAt: envelope.occurredAt } };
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
    endAgentInput: async (): Promise<void> => undefined,
    stopAgent: async (agentId: string): Promise<AgentStopResult> => ({
      agentId,
      exitCode: 0,
      signal: null,
    }),
    onAgentEvent:
      (_listener: (event: BridgeAgentEvent) => void): (() => void) =>
      () =>
        undefined,
  };

  const bridge = { ...worktree, ...transport };

  return {
    order,
    frames,
    joinBodies,
    posts,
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

  // The run owns its stream: the caller reads the count it delivered, and there
  // is no second reader to hand the stream to.
  assert.equal(await result.posted, 1);
  assert.deepEqual(
    fake.posts.map((event) => event.type),
    ["session_started"],
  );
  assert.equal("events" in result, false);
});

test("the lane declares what the adapter running it can do, not a constant", async () => {
  const fake = setup();
  // The provider the lane is joined under, and the flags the surface offers,
  // are the adapter's own: this is the defect the split exists to fix, so the
  // fixture's id and manifest are deliberately not the defaults.
  const manifest: AgentCapabilities = {
    ...CAPABILITIES,
    structuredEvents: true,
    cancellation: true,
  };
  let askedBeforeJoin: boolean | undefined;

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => {
      const built = fakeAdapter({ providerId: "codex" as ProviderId, manifest });
      return {
        ...built.adapter,
        capabilities: async () => {
          // Asked before the join: the declaration is sent with it, so an
          // adapter asked afterwards could only disagree with the lane.
          askedBeforeJoin = fake.order.length === 0;
          return built.adapter.capabilities();
        },
      };
    },
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  assert.equal(askedBeforeJoin, true);
  assert.equal(fake.joinBodies.length, 1);
  assert.deepEqual(fake.joinBodies[0], {
    laneId: LANE,
    providerId: "codex",
    capabilities: manifest,
  });
});

test("a provider this machine does not have is refused before the lane is joined", async () => {
  const fake = setup();

  const result = await runLane({
    ...fake.input,
    adapterFactory: () =>
      fakeAdapter({
        providerId: "codex" as ProviderId,
        detect: async () => ({ available: false }),
      }).adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.phase, "detection");
  // The whole point of the phase: an equal-shaped refusal that still joined
  // would leave a lane row and a worktree behind for a process that cannot
  // start. Nothing reached the bridge and nothing reached the server.
  assert.deepEqual(fake.order, []);
  assert.equal(fake.joinBodies.length, 0);
  assert.equal(fake.frames.length, 0);
  assert.equal(fake.posts.length, 0);
  assert.equal("handoff" in result, false);
  // The sentence names the provider, because the choice is what the person
  // changes; it carries no path, no environment value and no provider error.
  assert.match(result.message, /codex/);
});

test("the provider is detected before its capabilities are asked for", async () => {
  const fake = setup();
  // Both answers come from the same adapter, so the order they are asked in is
  // recorded here rather than inferred from the join body.
  const asked: string[] = [];

  const result = await runLane({
    ...fake.input,
    adapterFactory: (port) => {
      const built = fakeAdapter({
        launchWith: port,
        detect: async () => {
          asked.push("detect");
          return { available: true };
        },
      });
      return {
        ...built.adapter,
        capabilities: async () => {
          asked.push("capabilities");
          return built.adapter.capabilities();
        },
      };
    },
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  // Detection first, and both before the join: a lane is joined under a
  // provider this machine has, and the declaration is sent with that join.
  assert.deepEqual(asked, ["detect", "capabilities"]);
  assert.deepEqual(fake.order, ["join", "create", "verify", "attach", "launch"]);
});

test("a detection that throws is refused in the detection phase, not thrown at the caller", async () => {
  const fake = setup();

  const result = await runLane({
    ...fake.input,
    adapterFactory: () =>
      fakeAdapter({
        providerId: "codex" as ProviderId,
        // What a spawn that never reached a decision looks like: the adapter
        // could not say whether the provider is here.
        detect: async () => {
          throw new Error("spawn codex ENOENT");
        },
      }).adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.phase, "detection");
  assert.deepEqual(fake.order, []);
  assert.equal(fake.joinBodies.length, 0);
  assert.match(result.message, /codex/);
  // The provider's own error text is not the person's answer, and not a path.
  assert.equal(result.message.includes("ENOENT"), false);
});

test("the first event to land is announced once, so a watching surface can read it", async () => {
  const fake = setup();
  const announced: number[] = [];

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter({ events: [STARTED, PROGRESS, FINISHED_OK] }).adapter,
    confirm: async () => true,
    // How many events the route had accepted when the announcement arrived.
    onFirstPost: () => announced.push(fake.posts.length),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(await result.posted, 3);
  // Once, and after the server accepted it: a read per envelope would be a poll
  // with extra steps, and an announced event that was refused is nothing to read.
  assert.deepEqual(announced, [1]);
});

test("an event the server refused announces nothing", async () => {
  const fake = setup({ failAt: 0 });
  const announced: number[] = [];

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter({ events: [STARTED, PROGRESS] }).adapter,
    confirm: async () => true,
    onFirstPost: () => announced.push(fake.posts.length),
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  await assert.rejects(() => result.posted);
  assert.deepEqual(announced, []);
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
  // A lane no agent started has no events, so nothing was offered to the route.
  assert.equal(fake.posts.length, 0);
  // Nothing reached the bridge, and the person was asked about the exact command.
  assert.equal(fake.frames.length, 0);
  assert.deepEqual(presented, [{ executable: "/usr/bin/opencode", args: ["acp"], cwd: CWD }]);
});

test("a run posts one envelope per event, in stream order and once each", async () => {
  const fake = setup();

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter({ events: [STARTED, PROGRESS, FINISHED_OK] }).adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // Every event was delivered, and the tail says how many.
  assert.equal(await result.posted, 3);
  assert.deepEqual(
    fake.posts.map((event) => event.runSequence),
    [1, 2, 3],
  );
  assert.deepEqual(
    fake.posts.map((event) => event.type),
    ["session_started", "progress_summary", "session_finished"],
  );
  // One idempotency key per event: a retry inside this process reuses it, and a
  // second event with the same key would be stored as the first one.
  assert.equal(new Set(fake.posts.map((event) => event.eventId)).size, 3);

  // There is no status call: the service projects the lane's status from these
  // states — running is "working", completed is "idle" (ADR-0009 §4).
  assert.deepEqual(
    fake.posts.map((event) => event.agentState),
    ["running", "running", "completed"],
  );

  // The run id is ours, minted here: the adapter's own process handle is a
  // plain string for a provider run and must not be mistaken for this identity.
  assert.equal(
    fake.posts.every((event) => event.runId === result.runId),
    true,
  );
  assert.match(result.runId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(result.runId, "run-1");

  // A second execution is a different run, even against the same lane.
  const other = setup();
  const second = await runLane({
    ...other.input,
    adapterFactory: () => fakeAdapter().adapter,
    confirm: async () => true,
  });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.notEqual(second.runId, result.runId);
});

test("a post that fails stops the loop, and the run's tail rejects with one fixed sentence", async () => {
  // The second event is the one the route refuses.
  const fake = setup({ failAt: 1 });

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter({ events: [STARTED, PROGRESS, FINISHED_OK] }).adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  await assert.rejects(result.posted, (error: unknown) => {
    assert.ok(error instanceof LaneEventsUnreported);
    // The failure is one fixed sentence: not the client's kind sentence, not a
    // server body, and nothing the provider said.
    assert.match(error.message, /could not be recorded/i);
    assert.equal(error.message.includes("could not be reached"), false);
    return true;
  });

  // The third event was never offered: continuing would post a sequence with a
  // hole in it, which is a lane the surface reports as running forever.
  assert.deepEqual(
    fake.posts.map((event) => event.runSequence),
    [1, 2],
  );
});

test("a refused join reports the join phase and launches nothing", async () => {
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
  // Nothing local happened. The adapter is built before the join — the lane is
  // told what it can do *in* the join body — but it never started: no process
  // reached the bridge and no event was offered to the route.
  assert.deepEqual(fake.order, ["join"]);
  assert.equal(factories, 1);
  assert.equal(fake.frames.length, 0);
  assert.equal(fake.posts.length, 0);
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
