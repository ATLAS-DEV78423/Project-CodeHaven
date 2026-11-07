import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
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
  GitIdentityResult,
  LaneEventEnvelope,
  LaneId,
  ProviderId,
  SessionId,
  WorkspaceId,
  WorktreeCreatePayload,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import { laneCapabilitySchema } from "@codehaven/contracts";
import type {
  ApiLane,
  ApiLaneEventAck,
  ApiLaneWorktree,
  ApiResult,
  ApiWorkspaceRepository,
  JoinLaneRequest,
  LaneCapability,
} from "../src/session/api-client.ts";
import { LaneEventsUnreported, runLane } from "../src/session/lane-run.ts";

/**
 * The lane run: provision, then launch, from the package the preview produced.
 *
 * What this proves: the prompt the adapter is told is the package's rendered
 * instructions and nothing else (ADR-0006), a person's refusal starts nothing,
 * and a failure is reported in the phase that actually failed. The launch
 * itself is `agent-transport.test.ts`; the provisioning is `lane-start.test.ts`.
 *
 * It also proves the repository check: the checkout the lane would start in is
 * compared, before anything is created, to the repository the workspace is
 * linked to — the link read under the tenant's id, the identity read under the
 * bridge's — and every state that cannot answer "same repository" refuses in
 * the `repository` phase.
 */

/**
 * The two workspace id spaces, deliberately different values: the tenant id
 * the control plane routes under, and the id the bridge minted for its own
 * approved root. The run crosses both seams, so one fixture with one id
 * could never show a swap.
 */
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const BRIDGE_WORKSPACE = "99999999-9999-4999-8999-999999999999" as WorkspaceId;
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

/**
 * The worktree metadata a bridge answers with.
 *
 * The `label` is the form the bridge *derives* — `lane-` plus the lane id's
 * first twelve characters, `apps/local-agent-bridge/src/commands/worktree.ts`'s
 * `managedLabel` — spelled out here as a fixture value, not recomputed.
 */
const WORKTREE_METADATA = {
  label: "lane-33333333-333",
  branch: "codehaven/session/lane",
  baseCommit: BASE,
  state: "ready",
} as const;

/**
 * The two halves of the repository check, as fixtures.
 *
 * `github.com/acme/api` is the canonical form the contract's schema accepts —
 * host/path, no scheme, no `.git` — and both the stored link and a `ready`
 * identity carry it by schema, so the check under test is plain equality and
 * this file writes no third normalizer (AGENTS.md §5.1).
 */
const LINKED: ApiWorkspaceRepository = { remoteUrl: "github.com/acme/api", defaultBranch: "main" };
const OTHER = "github.com/acme/other";

const readyIdentity = (remoteUrl: string): GitIdentityResult => ({
  workspaceId: BRIDGE_WORKSPACE,
  identity: {
    state: "ready",
    remoteUrl,
    defaultBranch: "main",
    headCommit: BASE,
    remotes: [{ name: "origin", url: remoteUrl }],
  },
});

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
  workspaceId: BRIDGE_WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  metadata: WORKTREE_METADATA,
  path: CWD,
  resultCode: "ok",
});

const listed = (): WorktreeListResult => ({
  workspaceId: BRIDGE_WORKSPACE,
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
    /** What the linked-repository read answers. Default: the link that matches. */
    readonly repository?: ApiResult<{ readonly repository: ApiWorkspaceRepository | null }>;
    /** What `git.identity` answers. Default: a `ready` checkout of the linked remote. */
    readonly identity?: GitIdentityResult;
    /** Whether the identity read throws, as a bridge that cannot answer does. */
    readonly identityFailure?: boolean;
    /**
     * The label the create answer carries, when a test wants it to differ from
     * the one the listing derives.
     */
    readonly createLabel?: string;
    /**
     * What the lane-capability mint answers. Default: a refusal, so every
     * existing test keeps its current behaviour — no messaging files are
     * written and no process is asked to start an MCP server. New messaging
     * tests opt into a successful mint here.
     */
    readonly capability?: ApiResult<{ readonly capability: LaneCapability }>;
  } = {},
) => {
  const order: string[] = [];
  const frames: Array<{ executable: string; args: string[]; cwd: string }> = [];
  const joinBodies: JoinLaneRequest[] = [];
  /** Every call the run made to the lane-capability mint, in order. */
  const mintCalls: Array<{
    readonly accessToken: string;
    readonly apiWorkspaceId: string;
    readonly laneId: string;
  }> = [];
  /** Every envelope the run offered to the durable route, in the order offered. */
  const posts: LaneEventEnvelope[] = [];
  /** The workspace id of every call that crossed to the bridge seam. */
  const bridgeIds: string[] = [];
  /** The workspace id of every call that crossed to the API seam. */
  const apiIds: string[] = [];

  const worktree = {
    // The identity read the repository check asks of the bridge, under the
    // bridge's own id — the same answer that lands there is what the workspace
    // link is compared to, and a throw is refused, not guessed past.
    gitIdentity: async (workspaceId: WorkspaceId): Promise<GitIdentityResult> => {
      order.push("identity");
      bridgeIds.push(workspaceId);
      if (script.identityFailure === true) {
        throw new Error("the bridge refused git.identity");
      }
      return script.identity ?? readyIdentity(LINKED.remoteUrl);
    },
    createWorktree: async (payload: WorktreeCreatePayload): Promise<WorktreeCreateResult> => {
      order.push("create");
      bridgeIds.push(payload.workspaceId);
      // The real bridge answers under the id it was called with; echoing it
      // keeps verification honest without excusing a call to the wrong space.
      //
      // The label is not echoed, because there is nothing to echo: the bridge
      // derives it. `script.createLabel` is how the one test below hands back a
      // label the listing disagrees with.
      return {
        ...created(),
        workspaceId: payload.workspaceId,
        ...(script.createLabel === undefined
          ? {}
          : { metadata: { ...WORKTREE_METADATA, label: script.createLabel } }),
      };
    },
    listWorktrees: async (workspaceId: WorkspaceId): Promise<WorktreeListResult> => {
      order.push("verify");
      bridgeIds.push(workspaceId);
      return script.list ?? { ...listed(), workspaceId };
    },
  };

  const api = {
    baseUrl: "https://api.codehaven.test",
    // The linked-repository read the repository check makes, under the
    // tenant's id — the other half of the comparison.
    readWorkspaceRepository: async (
      _accessToken: string,
      workspaceId: string,
    ): Promise<ApiResult<{ readonly repository: ApiWorkspaceRepository | null }>> => {
      order.push("repository");
      apiIds.push(workspaceId);
      return script.repository ?? { ok: true, value: { repository: LINKED } };
    },
    joinLane: async (
      _accessToken: string,
      workspaceId: string,
      _sessionId: string,
      body: JoinLaneRequest,
    ): Promise<ApiResult<ApiLane>> => {
      order.push("join");
      apiIds.push(workspaceId);
      joinBodies.push(body);
      return script.join ?? { ok: true, value: joined() };
    },
    attachLaneWorktree: async (
      _token: string,
      workspaceId: string,
    ): Promise<ApiResult<ApiLaneWorktree>> => {
      order.push("attach");
      apiIds.push(workspaceId);
      return {
        ok: true,
        value: { laneId: LANE, sessionId: SESSION, worktree: WORKTREE_METADATA },
      };
    },
    appendLaneEvent: async (
      _accessToken: string,
      workspaceId: string,
      _sessionId: string,
      _laneId: string,
      envelope: LaneEventEnvelope,
    ): Promise<ApiResult<ApiLaneEventAck>> => {
      apiIds.push(workspaceId);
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
    // The mint is recorded in its own array, never in `order` or `apiIds`, so
    // the exact arrays every existing test asserts stay exactly as they are.
    mintLaneCapability: async (
      accessToken: string,
      apiWorkspaceId: string,
      laneId: string,
    ): Promise<ApiResult<{ readonly capability: LaneCapability }>> => {
      mintCalls.push({ accessToken, apiWorkspaceId, laneId });
      return (
        script.capability ?? {
          ok: false,
          failure: { kind: "unavailable", message: "the server could not be reached" },
        }
      );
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
      bridgeIds.push(input.workspaceId);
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
    bridgeIds,
    apiIds,
    mintCalls,
    bridge,
    input: {
      lane: {
        bridge,
        client: api,
        accessToken: ACCESS_TOKEN,
        apiWorkspaceId: WORKSPACE,
        bridgeWorkspaceId: BRIDGE_WORKSPACE,
        sessionId: SESSION,
        laneId: LANE,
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
  // The two repository reads come before the join: a refusal there must cost
  // nothing, and the happy path shows the check ran and let the run through.
  assert.deepEqual(fake.order, [
    "repository",
    "identity",
    "join",
    "create",
    "verify",
    "attach",
    "launch",
  ]);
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
  assert.deepEqual(fake.order, [
    "repository",
    "identity",
    "join",
    "create",
    "verify",
    "attach",
    "launch",
  ]);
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

  // The refused post, like every call this run makes to the control plane, was
  // addressed by the tenant's id: repository read + join + attach + the
  // accepted post + the refused one, five API calls, none of them under the
  // bridge's id. Routing is a property of the run, not of the path that
  // succeeds.
  assert.deepEqual(fake.apiIds, [WORKSPACE, WORKSPACE, WORKSPACE, WORKSPACE, WORKSPACE]);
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
  // reached the bridge and no event was offered to the route. The repository
  // check ran first and passed: the join is where this run stopped.
  assert.deepEqual(fake.order, ["repository", "identity", "join"]);
  assert.equal(factories, 1);
  assert.equal(fake.frames.length, 0);
  assert.equal(fake.posts.length, 0);
});

/**
 * The label is not a verification input, so a run does not stop on it.
 *
 * This is the eight-vs-twelve defect that made a person's "start lane" join the
 * lane, create the worktree, fail verification and leave the worktree behind:
 * `createWorktree` echoed the caller's label while `listWorktrees` derived it
 * from the lane id, and the seam required the two answers to agree. Here the
 * create fake answers with the caller's old eight-character spelling and the
 * listing with the derived twelve — and the run goes on, because what is checked
 * is the part of a worktree that is not a name: path, branch, base commit,
 * state. The real bridge now derives both ends and never disagrees; this fake
 * disagrees on purpose, so the coupling cannot come back unnoticed.
 */
test("a create label the listing disagrees with does not fail the run", async () => {
  const fake = setup({ createLabel: "lane-33333333-3" });

  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter().adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(fake.order, ["repository", "identity", "join", "create", "verify", "attach"]);
  // The label the lane is recorded under is the bridge's create answer.
  assert.equal(result.handoff.metadata.label, "lane-33333333-3");
});

test("a worktree that cannot be verified reports the verification phase, not the launch", async () => {
  const fake = setup({
    list: {
      workspaceId: BRIDGE_WORKSPACE,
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
  assert.deepEqual(fake.order, ["repository", "identity", "join", "create", "verify"]);
});

/**
 * The run crosses the two seams itself: it builds the agent port from the
 * lane's bridge id and posts lane events under the handoff's api id. Both are
 * chosen here rather than in `startLane`, so the routing is asserted at this
 * level too — swapping the two input fields turns both arrays red, and the
 * ids are two different fixture values, so a fixture collapse cannot hide it.
 */
test("the run calls the bridge with the bridge id and the API with the tenant id", async () => {
  const fake = setup();

  const result = await runLane({
    ...fake.input,
    adapterFactory: (port) => fakeAdapter({ launchWith: port }).adapter,
    confirm: async () => true,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  await result.posted;
  // identity + create + verify + the launch of the agent process: four bridge
  // calls, every one under the bridge's own id.
  assert.deepEqual(fake.bridgeIds, [
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
    BRIDGE_WORKSPACE,
  ]);
  // repository read + join + attach + the posted event: four API calls, every
  // one under the tenant id the session named.
  assert.deepEqual(fake.apiIds, [WORKSPACE, WORKSPACE, WORKSPACE, WORKSPACE]);
  assert.equal(result.handoff.apiWorkspaceId, WORKSPACE);
  assert.equal(result.handoff.bridgeWorkspaceId, BRIDGE_WORKSPACE);
});

/**
 * The repository refusals, one case per state.
 *
 * Each asserts its own sentence — the person's next action differs per state,
 * so a shared sentence would be the wrong instruction dressed as a refusal —
 * and each asserts that nothing was created: no join, no worktree, no process,
 * no post. A refusal that still joined would be the exact defect the check is
 * for: a lane row that says something went wrong, and a worktree nobody asked
 * to clean up.
 */
const refusedRun = async (script: Parameters<typeof setup>[0]) => {
  const fake = setup(script);
  const result = await runLane({
    ...fake.input,
    adapterFactory: () => fakeAdapter().adapter,
    confirm: async () => true,
  });
  return { fake, result };
};

/** The shared shape: a refusal, in the repository phase, that created nothing. */
const assertRefused = (
  fake: ReturnType<typeof setup>,
  result: Awaited<ReturnType<typeof refusedRun>>["result"],
) => {
  assert.equal(result.ok, false);
  if (result.ok) return false;
  assert.equal(result.phase, "repository");
  assert.equal(fake.joinBodies.length, 0);
  assert.equal(fake.frames.length, 0);
  assert.equal(fake.posts.length, 0);
  return true;
};

test("a workspace with no linked repository refuses before the join", async () => {
  const { fake, result } = await refusedRun({
    repository: { ok: true, value: { repository: null } },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /not linked to a repository/i);
  // The link read answers the refusal on its own: the bridge is not asked for
  // an identity there is nothing to compare it to.
  assert.deepEqual(fake.order, ["repository"]);
});

test("a checkout of a different repository refuses, and neither remote travels", async () => {
  const { fake, result } = await refusedRun({ identity: readyIdentity(OTHER) });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /different repository/i);
  // §5.3: a refused value must not be echoed. The sentence says the category,
  // and neither the linked remote nor the checkout's own appears in it.
  assert.equal(result.message.includes(LINKED.remoteUrl), false);
  assert.equal(result.message.includes(OTHER), false);
  assert.deepEqual(fake.order, ["repository", "identity"]);
});

test("a bridge that cannot answer the identity is not a permission to guess", async () => {
  const { fake, result } = await refusedRun({ identityFailure: true });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /could not answer/i);
  // The bridge's own error text is not the person's answer.
  assert.equal(result.message.includes("git.identity"), false);
  assert.deepEqual(fake.order, ["repository", "identity"]);
});

test("a refused link read passes the client's fixed sentence, and joins nothing", async () => {
  const { fake, result } = await refusedRun({
    repository: {
      ok: false,
      failure: { kind: "forbidden", message: "this account does not have access to that" },
    },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  // The same pass-through the join phase uses: the client's sentence is already
  // fixed per kind, and the person's action — a different account, a different
  // workspace — is in it.
  assert.equal(result.message, "this account does not have access to that");
  assert.deepEqual(fake.order, ["repository"]);
});

test("a folder that is not a repository refuses with the sentence that names opening one", async () => {
  const { fake, result } = await refusedRun({
    identity: { workspaceId: BRIDGE_WORKSPACE, identity: { state: "no_repository" } },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /not a Git repository/i);
});

test("a checkout with no remote refuses, because there is nothing to compare", async () => {
  const { fake, result } = await refusedRun({
    identity: { workspaceId: BRIDGE_WORKSPACE, identity: { state: "no_remote" } },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /no remote/i);
});

test("a checkout with two remotes refuses, because neither is known to be the link", async () => {
  const { fake, result } = await refusedRun({
    identity: {
      workspaceId: BRIDGE_WORKSPACE,
      identity: {
        state: "multiple_remotes",
        remotes: [
          { name: "origin", url: LINKED.remoteUrl },
          { name: "upstream", url: OTHER },
        ],
      },
    },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /more than one remote/i);
  // Even a remote that *equals* the link is not a pick the machine gets to
  // make silently: the sentence must not name either.
  assert.equal(
    ["origin", "upstream"].some((name) => result.ok || result.message.includes(name)),
    false,
  );
});

test("a detached head refuses, because the link's branch cannot be confirmed", async () => {
  const { fake, result } = await refusedRun({
    identity: {
      workspaceId: BRIDGE_WORKSPACE,
      identity: {
        state: "detached_head",
        headCommit: BASE,
        remotes: [{ name: "origin", url: LINKED.remoteUrl }],
      },
    },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /detached/i);
});

test("an unsupported remote refuses with its names withheld", async () => {
  const { fake, result } = await refusedRun({
    identity: {
      workspaceId: BRIDGE_WORKSPACE,
      identity: { state: "unsupported_remote", remoteNames: ["origin", "internal-mirror"] },
    },
  });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.match(result.message, /cannot read/i);
  // The state names only — deliberately — and the names stay here: they do not
  // travel into the sentence a log or a surface would show.
  assert.equal(result.message.includes("internal-mirror"), false);
  assert.equal(result.message.includes("origin"), false);
});

/**
 * The two reads the check makes are in two id namespaces, and this is the case
 * that pins which is which: the link is read under the tenant's id, the
 * identity under the bridge's. The fixtures are two different UUIDs precisely
 * so a swap cannot pass — and the refusal shape (a mismatch) is used so the
 * arrays hold exactly the two check calls and nothing after them.
 */
test("the repository check reads the link under the tenant id and the identity under the bridge id", async () => {
  const { fake, result } = await refusedRun({ identity: readyIdentity(OTHER) });
  if (!assertRefused(fake, result) || result.ok) return;
  assert.notEqual(WORKSPACE, BRIDGE_WORKSPACE);
  assert.deepEqual(fake.apiIds, [WORKSPACE]);
  assert.deepEqual(fake.bridgeIds, [BRIDGE_WORKSPACE]);
});

/**
 * The messaging tests below are the ones the new ApiClient shape made possible.
 *
 * They opt into a successful capability mint (the default above refuses, so
 * every earlier test keeps its exact `order` and `apiIds` arrays), and inject a
 * fake messaging program path so they never depend on the built program being
 * installed. The real file-writing module is exercised for the paths it writes;
 * these tests prove the run wires it up, and that the credential stays out of
 * every command, string and error.
 */
const MESSAGING_TOKEN = "lane-cap-secret-DO-NOT-LEAK-9f3a2b";

const successfulCapability = (): ApiResult<{ readonly capability: LaneCapability }> => ({
  ok: true,
  value: {
    capability: laneCapabilitySchema.parse({
      token: MESSAGING_TOKEN,
      laneId: LANE,
      workspaceId: WORKSPACE,
      expiresAt: "2026-01-01T00:00:00.000Z",
    }),
  },
});

/** A temp file standing in for the built messaging program (never executed). */
const tempServer = async (t: TestContext): Promise<string> => {
  const dir = await mkdtemp(path.join(tmpdir(), "codehaven-fake-mcp-"));
  const serverPath = path.join(dir, "server.js");
  await writeFile(serverPath, "// not executed\n", "utf8");
  t.after(() => rm(dir, { recursive: true, force: true }));
  return serverPath;
};

/** Run one lane with messaging enabled, capturing what reached adapter.start. */
const messagingRun = async (fake: ReturnType<typeof setup>, serverPath: string) => {
  const starts: AgentStartInput[] = [];
  const result = await runLane({
    ...fake.input,
    messaging: { serverPath },
    adapterFactory: (port) => {
      const built = fakeAdapter({ launchWith: port });
      const adapter: AgentAdapter = {
        ...built.adapter,
        start: async (input) => {
          starts.push(input);
          return built.adapter.start(input);
        },
      };
      return adapter;
    },
    confirm: async () => true,
  });
  return { result, starts };
};

test("a minted capability reaches exactly one codehaven MCP server in the start", async (t) => {
  const serverPath = await tempServer(t);
  const fake = setup({ capability: successfulCapability() });
  const { result, starts } = await messagingRun(fake, serverPath);

  assert.equal(result.ok, true);
  // Scoped to the lane that was just joined, under the API's tenant id — not
  // the bridge's, and with the device token that authenticates the mint.
  assert.deepEqual(fake.mintCalls, [
    { accessToken: ACCESS_TOKEN, apiWorkspaceId: WORKSPACE, laneId: LANE },
  ]);

  const start = starts[0];
  assert.ok(start !== undefined);
  const servers = start.mcpServers;
  assert.ok(servers !== undefined);
  assert.equal(servers.length, 1);
  const server = servers[0];
  assert.ok(server !== undefined);
  assert.equal(server.name, "codehaven");
  // The arguments name the configuration file; the credential travels by path.
  assert.equal(server.args.some((arg) => arg.endsWith("config.json")), true);

  if (!result.ok) return;
  await result.posted;
});

test("a refused capability mint leaves the launch without MCP servers and a bounded reason", async (t) => {
  const serverPath = await tempServer(t);
  // No capability scripted: the default mint refuses. The injected program path
  // means the mint is attempted rather than skipped for a missing program.
  const fake = setup();
  const { result, starts } = await messagingRun(fake, serverPath);

  assert.equal(result.ok, true);
  const start = starts[0];
  assert.ok(start !== undefined);
  assert.equal(start.mcpServers, undefined);
  assert.deepEqual(result.messaging, { ok: false, reason: "capability_unavailable" });
  // The refusal still came from a mint scoped to this lane, not a silent skip.
  assert.deepEqual(fake.mintCalls, [
    { accessToken: ACCESS_TOKEN, apiWorkspaceId: WORKSPACE, laneId: LANE },
  ]);

  if (!result.ok) return;
  await result.posted;
});

test("the capability token reaches no launch frame, returned string, or error message", async (t) => {
  const serverPath = await tempServer(t);
  // A refused post makes the tail reject with its fixed sentence: an error
  // message is then in hand, and the token must not be in it either.
  const fake = setup({ capability: successfulCapability(), failAt: 0 });
  const { result, starts } = await messagingRun(fake, serverPath);

  assert.equal(result.ok, true);
  if (!result.ok) return;

  let tailMessage = "";
  await assert.rejects(result.posted, (error: unknown) => {
    if (!(error instanceof LaneEventsUnreported)) return false;
    tailMessage = error.message;
    return true;
  });

  const everything = [
    ...fake.frames.flatMap((frame) => [frame.executable, ...frame.args, frame.cwd]),
    ...starts.flatMap((s) => [s.instructions, JSON.stringify(s.mcpServers ?? [])]),
    ...fake.mintCalls.flatMap((c) => [c.accessToken, c.apiWorkspaceId, c.laneId]),
    JSON.stringify(result.messaging),
    JSON.stringify({ handoff: result.handoff, runId: result.runId }),
    tailMessage,
  ].join("\n");
  assert.equal(everything.includes(MESSAGING_TOKEN), false);
});

test("the run's messaging temp directory is gone once posted settles", async (t) => {
  const serverPath = await tempServer(t);
  const fake = setup({ capability: successfulCapability() });
  const { result, starts } = await messagingRun(fake, serverPath);

  assert.equal(result.ok, true);
  const start = starts[0];
  assert.ok(start !== undefined);
  const servers = start.mcpServers;
  assert.ok(servers !== undefined);
  const configPath = servers[0]?.args.find((arg) => arg.endsWith("config.json"));
  assert.ok(configPath !== undefined);
  const directory = path.dirname(configPath);
  assert.equal(path.isAbsolute(directory), true);

  if (!result.ok) return;
  // The cleanup is in the posting loop's finally, so it is complete by the time
  // the tail settles — on the happy path and on a refused post alike.
  await result.posted;
  await assert.rejects(() => stat(directory));
});
