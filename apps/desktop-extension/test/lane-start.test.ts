import assert from "node:assert/strict";
import test from "node:test";
import type {
  AgentCapabilities,
  LaneId,
  LaneWorktreeMetadata,
  ProviderId,
  SessionId,
  WorkspaceId,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import type {
  ApiLane,
  ApiLaneWorktree,
  ApiResult,
  JoinLaneRequest,
} from "../src/session/api-client.ts";
import { startLane } from "../src/session/lane-start.ts";
import type { WorktreeProvisionBridge } from "../src/session/worktree-provisioning.ts";

const WORKSPACE = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const SESSION = "22222222-2222-4222-8222-222222222222" as SessionId;
const LANE = "33333333-3333-4333-8333-333333333333" as LaneId;
const PROVIDER: ProviderId = "generic";
const BASE = "0123456789abcdef0123456789abcdef01234567";
const BRANCH = "codehaven/session/lane";
const LABEL = "lane-one";
const PATH = "/home/user/.codehaven/worktrees/lane";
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

const metadata = (overrides: Partial<LaneWorktreeMetadata> = {}): LaneWorktreeMetadata => ({
  label: LABEL,
  branch: BRANCH,
  baseCommit: BASE,
  state: "ready",
  ...overrides,
});

const created = (): WorktreeCreateResult => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  metadata: metadata(),
  path: PATH,
  resultCode: "ok",
});

const listed = (): WorktreeListResult => ({
  workspaceId: WORKSPACE,
  worktrees: [{ sessionId: SESSION, laneId: LANE, metadata: metadata(), path: PATH }],
});

const joined = (): ApiLane => ({
  laneId: LANE,
  sessionId: SESSION,
  providerId: PROVIDER,
  agentStatus: "idle",
  coordinationState: "active",
});

const refuse = (): ApiResult<never> => ({
  ok: false,
  failure: { kind: "forbidden", message: "this account does not have access to that" },
});

/** A fake that records what crossed each boundary, and in which order. */
const setup = (
  script: {
    readonly join?: ApiResult<ApiLane>;
    readonly attach?: ApiResult<ApiLaneWorktree>;
    readonly create?: WorktreeCreateResult;
    readonly createFailure?: boolean;
    readonly list?: WorktreeListResult;
  } = {},
) => {
  const order: string[] = [];
  let joinCount = 0;
  let removed = false;
  const joinBodies: JoinLaneRequest[] = [];
  const attachMetadata: LaneWorktreeMetadata[] = [];

  const bridge = {
    createWorktree: async (): Promise<WorktreeCreateResult> => {
      order.push("create");
      if (script.createFailure === true) {
        throw new Error("the bridge refused");
      }
      return script.create ?? created();
    },
    listWorktrees: async () => {
      order.push("verify");
      return script.list ?? listed();
    },
    removeWorktree: async () => {
      removed = true;
    },
  } as WorktreeProvisionBridge & { removeWorktree: () => Promise<void> };

  const client = {
    joinLane: async (
      _accessToken: string,
      _workspaceId: string,
      _sessionId: string,
      body: JoinLaneRequest,
    ): Promise<ApiResult<ApiLane>> => {
      order.push("join");
      joinCount += 1;
      joinBodies.push(body);
      return script.join ?? { ok: true, value: joined() };
    },
    attachLaneWorktree: async (
      _accessToken: string,
      _workspaceId: string,
      _sessionId: string,
      _laneId: string,
      value: LaneWorktreeMetadata,
    ): Promise<ApiResult<ApiLaneWorktree>> => {
      order.push("attach");
      attachMetadata.push(value);
      return (
        script.attach ?? {
          ok: true,
          value: { laneId: LANE, sessionId: SESSION, worktree: metadata() },
        }
      );
    },
  };

  return {
    order,
    joinBodies,
    attachMetadata,
    bridge,
    client,
    joinCount: () => joinCount,
    removed: () => removed,
    input: {
      bridge,
      client,
      accessToken: ACCESS_TOKEN,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: LANE,
      label: LABEL,
      baseCommit: BASE,
      providerId: PROVIDER,
      capabilities: CAPABILITIES,
    },
  };
};

test("starts a lane by joining, creating, verifying, then attaching metadata", async () => {
  const fake = setup();

  const result = await startLane(fake.input);

  assert.deepEqual(fake.order, ["join", "create", "verify", "attach"]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.readiness, "ready");
    assert.equal(result.handoff.cwd, PATH);
    assert.equal(result.handoff.laneId, LANE);
    assert.deepEqual(result.handoff.metadata, metadata());
  }
});

test("a refused join performs no bridge work and returns no handoff", async () => {
  const fake = setup({ join: refuse() });

  const result = await startLane(fake.input);

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "join");
    assert.equal(result.message, "this account does not have access to that");
    assert.equal("handoff" in result, false);
    assert.equal("retainedWorktree" in result, false);
  }
  // Nothing local happened: no worktree was created, listed, removed or attached.
  assert.deepEqual(fake.order, ["join"]);
  assert.equal(fake.attachMetadata.length, 0);
  assert.equal(fake.removed(), false);
});

test("a refused verification attaches nothing and returns no handoff", async () => {
  const existing = listed().worktrees[0];
  assert.ok(existing);
  const fake = setup({
    list: {
      workspaceId: WORKSPACE,
      worktrees: [{ ...existing, metadata: metadata({ branch: "codehaven/session/other" }) }],
    },
  });

  const result = await startLane(fake.input);

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "verification");
    assert.equal("handoff" in result, false);
  }
  assert.deepEqual(fake.order, ["join", "create", "verify"]);
  assert.equal(fake.attachMetadata.length, 0);
});

test("a refused attachment returns no handoff, keeps the worktree, and joins once", async () => {
  const fake = setup({ attach: refuse() });

  const result = await startLane(fake.input);

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "attachment");
    assert.equal("handoff" in result, false);
  }
  // The created worktree is retained for an explicit recovery action, and a
  // failed provisioning never joins a second lane.
  assert.equal(fake.removed(), false);
  assert.equal(fake.joinCount(), 1);
});

test("a failed creation joins once and attaches nothing", async () => {
  const fake = setup({ createFailure: true });

  const result = await startLane(fake.input);

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "create");
  }
  assert.deepEqual(fake.order, ["join", "create"]);
  assert.equal(fake.joinCount(), 1);
  assert.equal(fake.attachMetadata.length, 0);
});

test("the API-bound bodies carry safe identifiers and metadata only", async () => {
  const fake = setup();

  await startLane(fake.input);

  // The join body is exactly the three fields the route accepts: no path, and
  // no other bridge fact.
  assert.equal(fake.joinBodies.length, 1);
  const joinBody = fake.joinBodies[0];
  assert.ok(joinBody !== undefined);
  assert.deepEqual(Object.keys(joinBody).sort(), ["capabilities", "laneId", "providerId"]);
  assert.equal(JSON.stringify(joinBody).includes(PATH), false);
  assert.equal(JSON.stringify(joinBody).includes(ACCESS_TOKEN), false);

  // The worktree metadata is exactly the four safe fields: no path, session id
  // or lane id ever crosses to the API.
  assert.equal(fake.attachMetadata.length, 1);
  const attached = fake.attachMetadata[0];
  assert.ok(attached !== undefined);
  assert.deepEqual(Object.keys(attached).sort(), ["baseCommit", "branch", "label", "state"]);
  const serialized = JSON.stringify(attached);
  assert.equal(serialized.includes(PATH), false);
  assert.equal(serialized.includes(SESSION), false);
  assert.equal(serialized.includes(LANE), false);
});
