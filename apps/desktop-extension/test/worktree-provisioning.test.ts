import assert from "node:assert/strict";
import test from "node:test";
import type {
  LaneId,
  LaneWorktreeMetadata,
  SessionId,
  WorkspaceId,
  WorktreeCreateResult,
  WorktreeListResult,
} from "@codehaven/contracts";
import {
  prepareLaneStart,
  provisionLaneWorktree,
  type WorktreeProvisionBridge,
} from "../src/session/worktree-provisioning.ts";

const WORKSPACE = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const SESSION = "22222222-2222-4222-8222-222222222222" as SessionId;
const LANE = "33333333-3333-4333-8333-333333333333" as LaneId;
const BASE = "0123456789abcdef0123456789abcdef01234567";
const BRANCH = "codehaven/session/lane";
const PATH = "/home/user/.codehaven/worktrees/lane";

const metadata = (overrides: Partial<LaneWorktreeMetadata> = {}): LaneWorktreeMetadata => ({
  label: "lane-one",
  branch: BRANCH,
  baseCommit: BASE,
  state: "ready",
  ...overrides,
});

const created = (overrides: Partial<WorktreeCreateResult> = {}): WorktreeCreateResult => ({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  metadata: metadata(),
  path: PATH,
  resultCode: "ok",
  ...overrides,
});

const listed = (overrides: Partial<WorktreeListResult> = {}): WorktreeListResult => ({
  workspaceId: WORKSPACE,
  worktrees: [
    {
      sessionId: SESSION,
      laneId: LANE,
      metadata: metadata(),
      path: PATH,
    },
  ],
  ...overrides,
});

const input = {
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  baseCommit: BASE as WorktreeCreateResult["metadata"]["baseCommit"],
};

/**
 * The tenant id the attachment routes under. Deliberately not `WORKSPACE`:
 * the preparation hands the same lane to two id spaces, and a fixture that
 * used one value for both could never show a swap.
 */
const API_WORKSPACE = "87777777-7777-4777-8777-777777777777";

const laneStart = {
  apiWorkspaceId: API_WORKSPACE,
  bridgeWorkspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: LANE,
  baseCommit: input.baseCommit,
};

type BridgeSpy = WorktreeProvisionBridge & {
  readonly fallbackToSharedCheckout?: () => void;
  readonly removeWorktree?: () => Promise<void>;
};

test("provisions in bridge-create, bridge-verify, metadata-attach order", async () => {
  const order: string[] = [];
  let attached: LaneWorktreeMetadata | undefined;

  const result = await provisionLaneWorktree({
    ...input,
    bridge: {
      createWorktree: async (request) => {
        order.push(`create:${request.baseCommit}`);
        return created();
      },
      listWorktrees: async (workspaceId) => {
        order.push(`verify:${workspaceId}`);
        return listed();
      },
    },
    attachMetadata: async (value) => {
      order.push("attach");
      attached = value;
    },
  });

  assert.deepEqual(order, [`create:${BASE}`, `verify:${WORKSPACE}`, "attach"]);
  assert.deepEqual(attached, metadata());
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.readiness, "ready");
    assert.equal(result.path, PATH);
  }
});

test("the label the bridge derives is what reaches the API, and a create/list label mismatch is not a failure", async () => {
  // The opposite of the old coupling, and the thing that lets a person's "start
  // lane" survive a bridge that derives. The create fake answers with one label
  // and the list fake with another — which is exactly what a bridge that echoes
  // a caller's label and then reconstructs it from the path would look like, and
  // which used to fail verification and orphan the worktree it had just created.
  // The worktree is still the worktree: same path, branch, base and state.
  let attached: LaneWorktreeMetadata | undefined;

  const result = await provisionLaneWorktree({
    ...input,
    bridge: {
      createWorktree: async () => created({ metadata: metadata({ label: "lane-from-create" }) }),
      listWorktrees: async () =>
        listed({
          worktrees: [
            {
              sessionId: SESSION,
              laneId: LANE,
              metadata: metadata({ label: "lane-from-list" }),
              path: PATH,
            },
          ],
        }),
    },
    attachMetadata: async (value) => {
      attached = value;
    },
  });

  assert.equal(result.ok, true, "a label the two bridge answers disagree on failed verification");
  // The metadata the API persists is the bridge's create answer — the label is
  // the bridge's fact, never the caller's.
  if (!result.ok) return;
  assert.equal(result.metadata.label, "lane-from-create");
  assert.equal(attached?.label, "lane-from-create");
});

test("failed bridge-local verification retains the created worktree and does not attach", async () => {
  let attached = false;
  let removed = false;
  const existing = listed().worktrees[0];
  assert.ok(existing);

  const result = await provisionLaneWorktree({
    ...input,
    bridge: {
      createWorktree: async () => created(),
      listWorktrees: async () =>
        listed({
          worktrees: [{ ...existing, metadata: metadata({ branch: "codehaven/session/other" }) }],
        }),
      removeWorktree: async () => {
        removed = true;
      },
    } as BridgeSpy,
    attachMetadata: async () => {
      attached = true;
    },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "verification");
    assert.ok(result.retainedWorktree);
    assert.equal(result.retainedWorktree.path, PATH);
    assert.equal(result.retainedWorktree.metadata.branch, BRANCH);
    assert.equal("readiness" in result, false);
  }
  assert.equal(attached, false);
  assert.equal(removed, false);
});

test("attaches metadata only, never the bridge-local absolute path", async () => {
  let attached: unknown;

  const result = await provisionLaneWorktree({
    ...input,
    bridge: {
      createWorktree: async () => created(),
      listWorktrees: async () => listed(),
    },
    attachMetadata: async (value) => {
      attached = value;
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(attached as object).sort(), [
    "baseCommit",
    "branch",
    "label",
    "state",
  ]);
  assert.equal(JSON.stringify(attached).includes(PATH), false);
});

test("retains a verified local worktree when metadata attachment fails", async () => {
  let removed = false;
  const bridge: BridgeSpy = {
    createWorktree: async () => created(),
    listWorktrees: async () => listed(),
    removeWorktree: async () => {
      removed = true;
    },
  };

  const result = await provisionLaneWorktree({
    ...input,
    bridge,
    attachMetadata: async () => {
      throw new Error("API unavailable");
    },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "attachment");
    assert.ok(result.retainedWorktree);
    assert.equal(result.retainedWorktree.path, PATH);
    assert.equal(result.retainedWorktree.metadata.state, "ready");
  }
  assert.equal(removed, false);
});

test("does not fall back to the shared checkout when creation fails", async () => {
  let verified = false;
  let attached = false;
  let fallbackUsed = false;

  const result = await provisionLaneWorktree({
    ...input,
    bridge: {
      createWorktree: async () => {
        throw new Error("creation failed");
      },
      listWorktrees: async () => {
        verified = true;
        return listed();
      },
      fallbackToSharedCheckout: () => {
        fallbackUsed = true;
      },
    } as BridgeSpy,
    attachMetadata: async () => {
      attached = true;
    },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.phase, "create");
    assert.equal("retainedWorktree" in result, false);
  }
  assert.equal(verified, false);
  assert.equal(attached, false);
  assert.equal(fallbackUsed, false);
});

test("lane-start preparation hands off a ready bridge-local cwd only after API attachment", async () => {
  const calls: unknown[] = [];
  const bridgeWorkspaceIds: string[] = [];
  const result = await prepareLaneStart({
    ...laneStart,
    accessToken: "access-token-value",
    bridge: {
      // The bridge answers under the id it was called with: recording and
      // echoing it proves the preparation used the bridge id, not the tenant's.
      createWorktree: async (request) => {
        bridgeWorkspaceIds.push(request.workspaceId);
        return created({ workspaceId: request.workspaceId });
      },
      listWorktrees: async (workspaceId) => {
        bridgeWorkspaceIds.push(workspaceId);
        return listed({ workspaceId });
      },
    },
    client: {
      attachLaneWorktree: async (...args) => {
        calls.push(args);
        return { ok: true, value: { laneId: LANE, sessionId: SESSION, worktree: metadata() } };
      },
    },
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.readiness, "ready");
    assert.equal(result.handoff.cwd, PATH);
    assert.deepEqual(result.handoff.metadata, metadata());
    // The handoff names which id is which: the run posts with one and
    // launches under the other.
    assert.equal(result.handoff.apiWorkspaceId, API_WORKSPACE);
    assert.equal(result.handoff.bridgeWorkspaceId, WORKSPACE);
  }
  assert.deepEqual(bridgeWorkspaceIds, [WORKSPACE, WORKSPACE]);
  // The attachment is an API route: it carries the tenant id, never the
  // bridge's.
  assert.deepEqual(calls, [["access-token-value", API_WORKSPACE, SESSION, LANE, metadata()]]);
});

test("lane-start preparation has no launch handoff when metadata attachment is refused", async () => {
  const result = await prepareLaneStart({
    ...laneStart,
    accessToken: "access-token-value",
    bridge: {
      createWorktree: async () => created(),
      listWorktrees: async () => listed(),
    },
    client: {
      attachLaneWorktree: async () => ({
        ok: false,
        failure: { kind: "forbidden", message: "this account does not have access to that" },
      }),
    },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.provision.ok, false);
    if (!result.provision.ok) {
      assert.equal(result.provision.phase, "attachment");
      assert.equal("handoff" in result, false);
    }
  }
});
