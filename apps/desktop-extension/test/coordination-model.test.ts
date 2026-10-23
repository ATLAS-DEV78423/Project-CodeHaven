import assert from "node:assert/strict";
import test from "node:test";
import type {
  CheckpointRecord,
  ClaimRecord,
  CoordinationSnapshot,
  HandoffRecord,
  LaneSnapshot,
} from "@codehaven/collaboration-domain";
import type {
  CheckpointId,
  ClaimId,
  CoordinationCheckpoint,
  CoordinationCheckpointState,
  CoordinationDecision,
  HandoffId,
  IntentId,
  LaneId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import {
  buildRecoveryInstruction,
  type CheckpointOverlay,
  type CoordinationItem,
  deriveCoordinationPresentation,
} from "../src/coordination/model.ts";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111" as WorkspaceId;
const SESSION_ID = "22222222-2222-4222-8222-222222222222" as SessionId;
const LANE_A = "33333333-3333-4333-8333-333333333333" as LaneId;
const LANE_B = "44444444-4444-4444-8444-444444444444" as LaneId;
const ACTOR_A = "55555555-5555-4555-8555-555555555555" as UserId;
const ACTOR_B = "66666666-6666-4666-8666-666666666666" as UserId;
const INTENT_A = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" as IntentId;
const GRANTED_CLAIM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as ClaimId;
const WAITING_CLAIM = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as ClaimId;
const HANDOFF_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as HandoffId;
const CHECKPOINT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as CheckpointId;

const SHARED_KEY = "file:packages/contracts/src/coordination.ts";
const CONTRACT_FILE = {
  kind: "file",
  key: "packages/contracts/src/coordination.ts",
  operation: "write",
  mode: "exclusive",
} as const;

/**
 * Words that must never reach the editor from a coordination record.
 *
 * The check is word-bounded, because "resource" contains the letters of
 * "source" and a canonical resource key is required output.
 */
const PRIVATE_WORDS = [
  "prompt",
  "transcript",
  "stdout",
  "credential",
  "secret",
  "token",
  "source",
] as const;

const assertNoPrivateWords = (text: string, what: string): void => {
  for (const word of PRIVATE_WORDS) {
    assert.ok(
      !new RegExp(`\\b${word}\\b`, "i").test(text),
      `${what} must not contain the word "${word}": ${text}`,
    );
  }
};

const lane = (laneId: LaneId, state: LaneSnapshot["state"]): LaneSnapshot => ({
  laneId,
  state,
});

const claim = (
  claimId: ClaimId,
  laneId: LaneId,
  actorId: UserId,
  state: ClaimRecord["state"],
  resource: ClaimRecord["resource"] = CONTRACT_FILE,
): ClaimRecord => ({
  schemaVersion: 1,
  claimId,
  intentId: INTENT_A,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId,
  actorId,
  resource,
  state,
  requestedAt: "2026-10-20T10:00:00.000Z",
  updatedAt: "2026-10-20T10:00:00.000Z",
});

const handoff = (): HandoffRecord => ({
  schemaVersion: 1,
  handoffId: HANDOFF_ID,
  workspaceId: WORKSPACE_ID,
  sessionId: SESSION_ID,
  laneId: LANE_A,
  actorId: ACTOR_A,
  claimIds: [GRANTED_CLAIM],
  resourceKeys: [SHARED_KEY],
  decisionCodes: ["contract-updated"],
  checks: [{ checkId: "contract-tests", result: "passed" }],
  unresolvedCodes: [],
  createdAt: "2026-10-20T10:05:00.000Z",
});

const decision = (
  checkpointId: CheckpointId,
  state: CoordinationDecision["decision"],
  actorId: UserId = ACTOR_B,
): CoordinationDecision => ({
  actorId,
  checkpointId,
  decision: state,
  inspectedKeys: [SHARED_KEY],
  checks: [{ checkId: "contract-tests", result: "passed" }],
  decidedAt: "2026-10-20T10:10:00.000Z",
});

const checkpoint = (
  state: CoordinationCheckpointState = "incomplete",
  overrides: Partial<CoordinationCheckpoint> = {},
): CheckpointRecord => {
  const base: CheckpointRecord = {
    schemaVersion: 1,
    checkpointId: CHECKPOINT_ID,
    workspaceId: WORKSPACE_ID,
    sessionId: SESSION_ID,
    laneId: LANE_A,
    resourceKeys: [SHARED_KEY],
    state,
    reasonCode: "connection-lost",
    recoveryInstruction: `Inspect checkpoint ${CHECKPOINT_ID} for lane ${LANE_A}; review the current diff and checks before continuing.`,
    createdAt: "2026-10-20T10:07:00.000Z",
    ...(state === "incomplete" ? {} : { decision: decision(CHECKPOINT_ID, state) }),
    ...overrides,
  };
  return base;
};

const snapshot = (overrides: Partial<CoordinationSnapshot> = {}): CoordinationSnapshot => ({
  lanes: [lane(LANE_A, "active")],
  claims: [
    claim(GRANTED_CLAIM, LANE_A, ACTOR_A, "granted"),
    claim(WAITING_CLAIM, LANE_B, ACTOR_B, "waiting"),
  ],
  handoffs: [handoff()],
  checkpoints: [checkpoint("incomplete")],
  approvals: [],
  lastEventSequence: 12,
  ...overrides,
});

const item = (items: readonly CoordinationItem[], id: string): CoordinationItem => {
  const found = items.find((entry) => entry.id === id);
  assert.ok(found !== undefined, `no item with the id "${id}"`);
  return found;
};

const overlay = (
  overlays: readonly CheckpointOverlay[],
  checkpointId: CheckpointId,
): CheckpointOverlay => {
  const found = overlays.find((entry) => entry.checkpointId === checkpointId);
  assert.ok(found !== undefined, `no overlay for the checkpoint "${checkpointId}"`);
  return found;
};

test("orders the rows as lanes, claims, handoffs, and checkpoints", () => {
  const { items } = deriveCoordinationPresentation(snapshot());
  assert.deepEqual(
    items.map((entry) => entry.id),
    [
      `lane:${LANE_A}`,
      `claim:${GRANTED_CLAIM}`,
      `claim:${WAITING_CLAIM}`,
      `handoff:${HANDOFF_ID}`,
      `checkpoint:${CHECKPOINT_ID}`,
    ],
  );
});

test("derives the same row ids from the same snapshot", () => {
  const first = deriveCoordinationPresentation(snapshot());
  const second = deriveCoordinationPresentation(snapshot());
  assert.deepEqual(
    first.items.map((entry) => entry.id),
    second.items.map((entry) => entry.id),
  );
  assert.deepEqual(
    first.overlays.map((entry) => entry.id),
    second.overlays.map((entry) => entry.id),
  );
});

test("warns on the rows a user has to act on", () => {
  const waiting = deriveCoordinationPresentation(snapshot());
  assert.equal(item(waiting.items, `claim:${WAITING_CLAIM}`).warning, true);
  assert.equal(item(waiting.items, `claim:${GRANTED_CLAIM}`).warning, false);
  assert.equal(item(waiting.items, `checkpoint:${CHECKPOINT_ID}`).warning, true);

  const paused = deriveCoordinationPresentation(
    snapshot({ lanes: [lane(LANE_A, "paused")], checkpoints: [] }),
  );
  assert.equal(item(paused.items, `lane:${LANE_A}`).warning, true);

  const unresolved = deriveCoordinationPresentation(
    snapshot({ checkpoints: [checkpoint("unresolved")] }),
  );
  assert.equal(item(unresolved.items, `checkpoint:${CHECKPOINT_ID}`).warning, true);

  const accepted = deriveCoordinationPresentation(
    snapshot({ checkpoints: [checkpoint("accepted")] }),
  );
  assert.equal(item(accepted.items, `checkpoint:${CHECKPOINT_ID}`).warning, false);
});

test("names the owning lane and the canonical key on a waiting row", () => {
  const { items } = deriveCoordinationPresentation(snapshot());
  const row = item(items, `claim:${WAITING_CLAIM}`);
  assert.ok(row.description.includes(LANE_B), row.description);
  assert.ok(row.description.includes(SHARED_KEY), row.description);
});

test("offers the accept action on an incomplete checkpoint and none on a decided one", () => {
  const incomplete = deriveCoordinationPresentation(snapshot());
  const action = item(incomplete.items, `checkpoint:${CHECKPOINT_ID}`).action;
  assert.deepEqual(action, {
    kind: "accept",
    checkpointId: CHECKPOINT_ID,
    laneId: LANE_A,
  });

  const accepted = deriveCoordinationPresentation(
    snapshot({ checkpoints: [checkpoint("accepted")] }),
  );
  assert.equal(item(accepted.items, `checkpoint:${CHECKPOINT_ID}`).action, undefined);
});

test("builds a recovery instruction from the checkpoint's typed metadata", () => {
  const instruction = buildRecoveryInstruction(checkpoint("incomplete"));
  assert.ok(instruction.includes(LANE_A), instruction);
  assert.ok(instruction.includes(SESSION_ID), instruction);
  assert.ok(instruction.includes(SHARED_KEY), instruction);
  assert.ok(instruction.includes("incomplete"), instruction);
  assert.ok(instruction.includes("connection-lost"), instruction);
  assert.ok(instruction.includes("checkpoint"), instruction);
  assert.ok(instruction.includes("diff"), instruction);
  assert.ok(instruction.includes("resource claims"), instruction);
  assert.ok(instruction.includes("checks"), instruction);
  assert.ok(instruction.includes("Do not assume the previous intent was completed."), instruction);
});

test("composes the recovery instruction instead of echoing the stored summary", () => {
  const stored = checkpoint("incomplete");
  const instruction = buildRecoveryInstruction(stored);
  assert.notEqual(instruction, stored.recoveryInstruction);
  assert.ok(instruction.length > stored.recoveryInstruction.length);
});

test("keeps private context out of the instruction and every row", () => {
  const { items } = deriveCoordinationPresentation(snapshot());
  assertNoPrivateWords(buildRecoveryInstruction(checkpoint("incomplete")), "the instruction");
  for (const row of items) {
    assertNoPrivateWords(row.label, `the label of ${row.id}`);
    assertNoPrivateWords(row.description, `the description of ${row.id}`);
    assertNoPrivateWords(row.tooltip, `the tooltip of ${row.id}`);
  }
});

test("anchors the overlay to the checkpoint's anchor when it has one", () => {
  const anchored = deriveCoordinationPresentation(
    snapshot({
      checkpoints: [
        checkpoint("incomplete", {
          anchor: { path: "packages/contracts/src/coordination.ts", line: 42 },
        }),
      ],
    }),
  );
  const withAnchor = overlay(anchored.overlays, CHECKPOINT_ID);
  assert.equal(withAnchor.path, "packages/contracts/src/coordination.ts");
  assert.equal(withAnchor.line, 42);
  assert.equal(withAnchor.state, "incomplete");
  assert.deepEqual(withAnchor.resourceKeys, [SHARED_KEY]);
  assert.ok(withAnchor.recoveryInstruction.length > 0);
});

test("leaves the overlay without a path when the checkpoint has no anchor", () => {
  const { overlays } = deriveCoordinationPresentation(snapshot());
  const withoutAnchor = overlay(overlays, CHECKPOINT_ID);
  assert.equal(withoutAnchor.path, undefined);
  assert.equal(withoutAnchor.line, undefined);
});

test("does not mutate the snapshot it derives from", () => {
  const input = snapshot();
  const before = JSON.stringify(input);
  deriveCoordinationPresentation(input);
  assert.equal(JSON.stringify(input), before);
});

test("an unresolved checkpoint stays visible but leaves no interruption overlay", () => {
  const unresolved = deriveCoordinationPresentation(
    snapshot({ checkpoints: [checkpoint("unresolved")] }),
  );
  const row = item(unresolved.items, `checkpoint:${CHECKPOINT_ID}`);
  assert.equal(row.warning, true, "an unresolved checkpoint must stay visible");
  assert.equal(row.action, undefined, "a decided checkpoint offers no action");
  assert.equal(
    unresolved.overlays.length,
    0,
    "a decided checkpoint must not leave an interruption overlay",
  );
});

test("a waiting row names a paused owner as the holder", () => {
  const pausedOwner = deriveCoordinationPresentation(
    snapshot({
      claims: [
        claim(GRANTED_CLAIM, LANE_A, ACTOR_A, "paused"),
        claim(WAITING_CLAIM, LANE_B, ACTOR_B, "waiting"),
      ],
    }),
  );
  const row = item(pausedOwner.items, `claim:${WAITING_CLAIM}`);
  assert.ok(row.description.includes(LANE_A), row.description);
  assert.ok(row.description.includes(SHARED_KEY), row.description);
});
