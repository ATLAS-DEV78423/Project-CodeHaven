import assert from "node:assert/strict";
import test from "node:test";
import {
  type CheckpointRecord,
  type ClaimDecision,
  type CoordinationEngine,
  type CoordinationResult,
  canonicalResourceKey,
  createCoordinationEngine,
  type HandoffRecord,
  type IntentRecord,
} from "@codehaven/collaboration-domain";
import type {
  CheckpointId,
  ClaimId,
  CoordinationCheck,
  CoordinationClaimState,
  CoordinationEvent,
  CoordinationResource,
  HandoffId,
  IntentId,
  LaneId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { deriveCoordinationPresentation } from "@codehaven/desktop-extension/coordination";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "40000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "40000000-0000-4000-8000-000000000004" as UserId;
const REPLACEMENT = "40000000-0000-4000-8000-000000000005" as UserId;
const REVIEWER = "40000000-0000-4000-8000-000000000006" as UserId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000007" as LaneId;
const PRIYA_LANE = "40000000-0000-4000-8000-000000000008" as LaneId;
const REPLACEMENT_LANE = "40000000-0000-4000-8000-000000000009" as LaneId;

const CONTRACT = {
  kind: "file",
  key: "packages/contracts/src/coordination.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const MODEL = {
  kind: "file",
  key: "apps/desktop-extension/src/coordination/model.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const FIXTURES = {
  kind: "file",
  key: "tests/integration/coordination/two-lane.test.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const CHECK = {
  kind: "check",
  key: "test:integration",
  operation: "execute",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const DEPENDENCY = {
  kind: "dependency",
  key: "pnpm-lock.yaml",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const GIT = {
  kind: "git",
  key: "session-ref",
  operation: "publish",
  mode: "exclusive",
} as const satisfies CoordinationResource;

const CONTRACT_KEY = canonicalResourceKey(CONTRACT);
const MODEL_KEY = canonicalResourceKey(MODEL);
const FIXTURES_KEY = canonicalResourceKey(FIXTURES);
const CHECK_KEY = canonicalResourceKey(CHECK);
const DEPENDENCY_KEY = canonicalResourceKey(DEPENDENCY);
const GIT_KEY = canonicalResourceKey(GIT);

/** The claim states that still hold a resource. */
const CURRENT_CLAIM_STATES: readonly CoordinationClaimState[] = ["granted", "waiting", "paused"];

/** Words that must never reach a coordination record from a lane. */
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

/** A deterministic engine: fixed clock, fixed identifier sequence. */
const makeEngine = (): CoordinationEngine => {
  let tick = 0;
  let id = 0;
  const base = Date.parse("2026-10-20T10:00:00.000Z");
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => new Date(base + tick++ * 1000).toISOString(),
    nextId: () => `50000000-0000-4000-8000-${String(id++ + 1).padStart(12, "0")}`,
  });
};

/** What a lane reviewed and accepted, read from the handoff it received. */
interface ReviewRecord {
  handoffId: HandoffId;
  resourceKey: string;
  claimId: ClaimId;
  decisionCodes: readonly string[];
  checkIds: readonly string[];
}

/**
 * An OpenCode-shaped lane.
 *
 * The lane only ever performs an action the engine authorized: every engine
 * call that is not `ok` throws instead of being recorded, so the lane cannot
 * act on work the coordinator refused.
 */
class FakeLane {
  readonly name: string;
  readonly laneId: LaneId;
  readonly actorId: UserId;
  received: readonly CoordinationEvent[] = [];
  readonly reviews: ReviewRecord[] = [];
  private readonly engine: CoordinationEngine;
  private intentId: IntentId | undefined;
  private lastSequence = 0;

  constructor(engine: CoordinationEngine, name: string, laneId: LaneId, actorId: UserId) {
    this.engine = engine;
    this.name = name;
    this.laneId = laneId;
    this.actorId = actorId;
  }

  /** The intent this lane published last. */
  get currentIntentId(): IntentId {
    assert.ok(this.intentId !== undefined, `${this.name} published no intent`);
    return this.intentId;
  }

  /** The claims this lane currently holds. */
  get heldClaims() {
    return this.engine
      .snapshot()
      .claims.filter(
        (claim) => claim.laneId === this.laneId && CURRENT_CLAIM_STATES.includes(claim.state),
      );
  }

  publishIntent(resources: readonly CoordinationResource[], goal: string): IntentRecord {
    const result = this.engine.publishIntent({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: this.laneId,
      actorId: this.actorId,
      providerId: "opencode",
      goal,
      resources: [...resources],
      expectedChecks: ["typecheck"],
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not publish its intent: ${result.code}`);
    }
    this.intentId = result.value.intentId;
    this.drain();
    return result.value;
  }

  /**
   * Requests resources.
   *
   * A waiting outcome is a legitimate answer — the lane waits — so it is
   * returned. A refusal or a conflict throws: the lane must not act on work
   * the coordinator refused.
   */
  request(resources: readonly CoordinationResource[]): CoordinationResult<ClaimDecision> {
    const result = this.engine.requestResources({
      intentId: this.currentIntentId,
      laneId: this.laneId,
      actorId: this.actorId,
      resources: [...resources],
    });
    if (result.status === "rejected" || result.status === "conflict") {
      throw new Error(`${this.name} could not request its resources: ${result.code}`);
    }
    this.drain();
    return result;
  }

  /** Publishes the handoff that covers the release, then releases the claim. */
  release(
    claimId: ClaimId,
    resourceKeys: readonly string[],
    decisionCodes: readonly string[],
    checks: readonly CoordinationCheck[],
  ): HandoffRecord {
    const handoff = this.engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: this.laneId,
      actorId: this.actorId,
      claimIds: [claimId],
      resourceKeys: [...resourceKeys],
      decisionCodes: [...decisionCodes],
      checks: checks.map((check) => ({ ...check })),
      unresolvedCodes: [],
    });
    if (handoff.status !== "ok") {
      throw new Error(`${this.name} could not publish its handoff: ${handoff.code}`);
    }
    const released = this.engine.releaseClaim(claimId, this.laneId);
    if (released.status !== "ok") {
      throw new Error(`${this.name} could not release its claim: ${released.code}`);
    }
    this.drain();
    return handoff.value;
  }

  /**
   * Records that this lane reviewed a handoff and accepted the work behind it.
   *
   * The lane may only accept work the coordinator actually handed over: the
   * handoff event has to name the resource, and the lane has to hold it. The
   * evidence is read out of the received handoff, not from a value the
   * caller supplies: a lane that is handed its own answer proves nothing.
   */
  reviewHandoff(handoffId: HandoffId, resourceKey: string): void {
    this.drain();
    const event = this.received.find(
      (entry) => entry.type === "handoff.published" && entry.payload.handoffId === handoffId,
    );
    assert.ok(event !== undefined, `${this.name} received no handoff ${handoffId}`);
    if (event?.type !== "handoff.published") throw new Error("handoff event fixture is missing");
    assert.ok(
      event.payload.resourceKeys.includes(resourceKey),
      `the handoff does not cover ${resourceKey}`,
    );
    const claim = this.heldClaims.find(
      (entry) => canonicalResourceKey(entry.resource) === resourceKey,
    );
    assert.ok(claim !== undefined, `${this.name} holds no claim on ${resourceKey}`);
    assert.equal(claim.state, "granted", `${this.name} does not hold ${resourceKey}`);
    this.reviews.push({
      handoffId,
      resourceKey,
      claimId: claim.claimId,
      decisionCodes: [...event.payload.decisionCodes],
      checkIds: event.payload.checks.map((check) => check.checkId),
    });
  }

  /** The simulated connection loss. */
  interrupt(reasonCode: string, anchor?: { path: string; line: number }): CheckpointRecord {
    const result = this.engine.pauseLane({
      actorId: this.actorId,
      laneId: this.laneId,
      reasonCode,
      resourceKeys: this.heldClaims.map((claim) => canonicalResourceKey(claim.resource)).sort(),
      ...(anchor === undefined ? {} : { anchor }),
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not be interrupted: ${result.code}`);
    }
    this.drain();
    return result.value;
  }

  accept(
    checkpointId: CheckpointId,
    inspectedKeys: readonly string[],
    checks: readonly CoordinationCheck[],
  ): CheckpointRecord {
    const result = this.engine.decideCheckpoint({
      actorId: this.actorId,
      checkpointId,
      decision: "accepted",
      inspectedKeys: [...inspectedKeys],
      checks: checks.map((check) => ({ ...check })),
      decidedAt: "2026-10-20T11:00:00.000Z",
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not accept the checkpoint: ${result.code}`);
    }
    this.drain();
    return result.value;
  }

  transfer(
    checkpointId: CheckpointId,
    inspectedKeys: readonly string[],
    checks: readonly CoordinationCheck[],
    replacementLaneId: LaneId,
  ): CheckpointRecord {
    const result = this.engine.decideCheckpoint({
      actorId: this.actorId,
      checkpointId,
      decision: "transferred",
      inspectedKeys: [...inspectedKeys],
      checks: checks.map((check) => ({ ...check })),
      replacementLaneId,
      decidedAt: "2026-10-20T11:00:00.000Z",
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not transfer the checkpoint: ${result.code}`);
    }
    this.drain();
    return result.value;
  }

  /** The events this lane has received since the last drain. */
  drain(): readonly CoordinationEvent[] {
    const events = this.engine.eventsAfter(this.lastSequence);
    this.lastSequence = this.engine.snapshot().lastEventSequence;
    this.received = [...this.received, ...events];
    return events;
  }
}

/** The human reviewer is not a lane: it only decides checkpoints. */
const acceptAsReviewer = (
  engine: CoordinationEngine,
  checkpointId: CheckpointId,
  inspectedKeys: readonly string[],
  checks: readonly CoordinationCheck[],
): CheckpointRecord => {
  const result = engine.decideCheckpoint({
    actorId: REVIEWER,
    checkpointId,
    decision: "accepted",
    inspectedKeys: [...inspectedKeys],
    checks: checks.map((check) => ({ ...check })),
    decidedAt: "2026-10-20T11:30:00.000Z",
  });
  if (result.status !== "ok") {
    throw new Error(`the reviewer could not accept the checkpoint: ${result.code}`);
  }
  return result.value;
};

/** The scenario, run once and asserted on by the tests below. */
const runScenario = () => {
  const engine = makeEngine();
  const alex = new FakeLane(engine, "Alex", ALEX_LANE, ALEX);
  const priya = new FakeLane(engine, "Priya", PRIYA_LANE, PRIYA);
  const replacement = new FakeLane(engine, "Replacement", REPLACEMENT_LANE, REPLACEMENT);

  // 1. Both lanes publish their proposals before any lease is granted.
  alex.publishIntent(
    [CONTRACT, DEPENDENCY, GIT],
    "own the shared coordination contract and the dependency seam",
  );
  priya.publishIntent(
    [MODEL, FIXTURES, CHECK, CONTRACT],
    "own the editor coordination model, its fixtures, and the integration check",
  );

  // 2. Independent resources are worked on in parallel.
  const alexContract = alex.request([CONTRACT]);
  assert.equal(alexContract.status, "ok");
  if (alexContract.status !== "ok") throw new Error("Alex's contract request was refused");
  assert.equal(alexContract.value.status, "granted");
  const priyaIndependent = priya.request([MODEL, FIXTURES, CHECK]);
  assert.equal(priyaIndependent.status, "ok");
  if (priyaIndependent.status !== "ok") throw new Error("Priya's independent request was refused");
  assert.equal(priyaIndependent.value.status, "granted");

  // 3. The overlapping request waits without blocking the independent work.
  const priyaContract = priya.request([CONTRACT]);
  assert.equal(priyaContract.status, "waiting");
  assert.equal(
    priya.heldClaims.filter((claim) => canonicalResourceKey(claim.resource) !== CONTRACT_KEY)
      .length,
    3,
  );
  const afterOverlap = engine.snapshot();

  // 4. The owner hands the work over and releases; the waiter wakes up.
  const alexClaimId = alexContract.value.claims[0]?.claimId;
  assert.ok(alexClaimId !== undefined, "Alex holds no contract claim");
  const handoff = alex.release(
    alexClaimId,
    [CONTRACT_KEY],
    ["contract-published"],
    [{ checkId: "contract-tests", result: "passed" }],
  );
  const wokeUp = priya
    .drain()
    .filter((event) => event.type === "claim.granted" && event.payload.laneId === PRIYA_LANE);
  assert.equal(wokeUp.length, 1, "Priya did not receive the wakeup");
  priya.reviewHandoff(handoff.handoffId, CONTRACT_KEY);

  // 5. The owning lane claims more, and the connection is lost.
  const alexDependency = alex.request([DEPENDENCY, GIT]);
  assert.equal(alexDependency.status, "ok");
  if (alexDependency.status !== "ok") throw new Error("Alex's dependency request was refused");
  assert.equal(alexDependency.value.status, "granted");
  const alexCheckpoint = alex.interrupt("connection-interrupted", {
    path: CONTRACT.key,
    line: 42,
  });
  assert.equal(alexCheckpoint.state, "incomplete");

  const interrupted = deriveCoordinationPresentation(engine.snapshot());
  const afterInterruption = engine.snapshot();
  const alexOverlay = interrupted.overlays.find(
    (overlay) => overlay.checkpointId === alexCheckpoint.checkpointId,
  );
  assert.ok(alexOverlay !== undefined, "the interruption produced no overlay");
  assert.equal(alexOverlay.path, CONTRACT.key);
  assert.equal(alexOverlay.line, 42);
  assert.ok(alexOverlay.recoveryInstruction.includes(SESSION));
  assert.ok(alexOverlay.recoveryInstruction.includes(ALEX_LANE));
  assert.ok(alexOverlay.recoveryInstruction.includes(DEPENDENCY_KEY));
  assert.ok(alexOverlay.recoveryInstruction.includes(GIT_KEY));
  assert.ok(alexOverlay.recoveryInstruction.includes("connection-interrupted"));

  // 6. The original agent resumes and accepts its own checkpoint.
  const originalAcceptance = alex.accept(
    alexCheckpoint.checkpointId,
    [DEPENDENCY_KEY, GIT_KEY],
    [{ checkId: "dependency-check", result: "passed" }],
  );
  assert.equal(originalAcceptance.state, "accepted");

  // 7. The other lane is interrupted, and a replacement agent takes the work over.
  const priyaCheckpoint = priya.interrupt("connection-interrupted");
  assert.equal(priyaCheckpoint.state, "incomplete");
  replacement.publishIntent(
    [MODEL, FIXTURES, CHECK, CONTRACT],
    "finish the editor coordination model the interrupted lane left behind",
  );
  const transfer = replacement.transfer(
    priyaCheckpoint.checkpointId,
    [MODEL_KEY, FIXTURES_KEY, CHECK_KEY, CONTRACT_KEY],
    [{ checkId: "model-tests", result: "passed" }],
    REPLACEMENT_LANE,
  );
  assert.equal(transfer.state, "transferred");

  // 8. The replacement lane is interrupted, and the human accepts its checkpoint.
  const replacementCheckpoint = replacement.interrupt("connection-interrupted");
  assert.equal(replacementCheckpoint.state, "incomplete");
  const humanAcceptance = acceptAsReviewer(
    engine,
    replacementCheckpoint.checkpointId,
    [MODEL_KEY, FIXTURES_KEY, CHECK_KEY, CONTRACT_KEY],
    [{ checkId: "model-tests", result: "passed" }],
  );
  assert.equal(humanAcceptance.state, "accepted");

  return {
    engine,
    alex,
    priya,
    replacement,
    handoff,
    afterOverlap,
    afterInterruption,
    alexCheckpoint,
    priyaCheckpoint,
    replacementCheckpoint,
  };
};

const scenario = runScenario();

test("two lanes work in parallel and the overlapping request waits", () => {
  const { afterOverlap } = scenario;
  const granted = afterOverlap.claims.filter((claim) => claim.state === "granted");
  const waiting = afterOverlap.claims.filter((claim) => claim.state === "waiting");
  assert.equal(granted.length, 4, "the independent work did not proceed in parallel");
  assert.equal(waiting.length, 1, "the overlapping request did not wait");
  assert.equal(waiting[0]?.laneId, PRIYA_LANE);
  assert.equal(
    afterOverlap.claims.filter(
      (claim) =>
        claim.laneId === PRIYA_LANE &&
        claim.state !== "waiting" &&
        canonicalResourceKey(claim.resource) !== CONTRACT_KEY,
    ).length,
    3,
    "the waiting request blocked the independent work",
  );

  const byResource = new Map<string, Set<LaneId>>();
  for (const claim of granted) {
    const key = canonicalResourceKey(claim.resource);
    const lanes = byResource.get(key) ?? new Set<LaneId>();
    lanes.add(claim.laneId);
    byResource.set(key, lanes);
  }
  for (const [key, lanes] of byResource) {
    assert.equal(lanes.size, 1, `${key} has ${lanes.size} active owners`);
  }
});

test("the waiting lane receives the release, the wakeup, and the handoff evidence", () => {
  const { priya, handoff } = scenario;
  assert.equal(priya.reviews.length, 1);
  const review = priya.reviews[0];
  assert.equal(review?.handoffId, handoff.handoffId);
  assert.equal(review?.resourceKey, CONTRACT_KEY);
  assert.deepEqual(review?.decisionCodes, ["contract-published"]);
  assert.deepEqual(review?.checkIds, ["contract-tests"]);
  assert.ok(
    priya.received.some((event) => event.type === "handoff.published"),
    "the handoff event never reached the waiting lane",
  );
  assert.ok(
    priya.received.some(
      (event) => event.type === "claim.granted" && event.payload.laneId === PRIYA_LANE,
    ),
    "the wakeup never reached the waiting lane",
  );
});

test("the interrupted lane is paused and incomplete, not completed or released", () => {
  const { engine, alexCheckpoint } = scenario;
  const checkpoint = engine
    .snapshot()
    .checkpoints.find((entry) => entry.checkpointId === alexCheckpoint.checkpointId);
  assert.equal(checkpoint?.state, "accepted");
  assert.equal(checkpoint?.decision?.actorId, ALEX);
  const events = engine.eventsAfter(0);
  assert.ok(events.some((event) => event.type === "lane.paused"));
  assert.ok(events.some((event) => event.type === "claim.paused"));
});

test("the audit record shows the original agent, the replacement agent, and the human", () => {
  const { engine } = scenario;
  const decided = engine
    .snapshot()
    .checkpoints.map((checkpoint) => checkpoint.decision?.actorId)
    .filter((actorId): actorId is UserId => actorId !== undefined);
  assert.ok(decided.includes(ALEX), "the original agent did not decide a checkpoint");
  assert.ok(decided.includes(REPLACEMENT), "the replacement agent did not decide a checkpoint");
  assert.ok(decided.includes(REVIEWER), "the human did not decide a checkpoint");
  const decisions = engine
    .snapshot()
    .checkpoints.map((checkpoint) => checkpoint.state)
    .sort();
  assert.deepEqual(decisions, ["accepted", "accepted", "transferred"]);
});

test("the interrupted session shows a non-committing overlay with a recovery prompt", () => {
  const { afterInterruption, engine } = scenario;
  const presentation = deriveCoordinationPresentation(afterInterruption);
  assert.equal(presentation.overlays.length, 1);
  const overlay = presentation.overlays[0];
  assert.ok(overlay !== undefined);
  assert.equal(overlay.sessionId, SESSION);
  assert.ok(overlay.recoveryInstruction.includes("checkpoint"));
  assert.ok(overlay.recoveryInstruction.includes("diff"));
  assert.ok(overlay.recoveryInstruction.includes("resource claims"));
  assert.ok(overlay.recoveryInstruction.includes("checks"));
  assert.ok(
    overlay.recoveryInstruction.includes("Do not assume the previous intent was completed."),
  );
  assert.equal(
    deriveCoordinationPresentation(engine.snapshot()).overlays.length,
    0,
    "a decided checkpoint left an overlay behind",
  );
});

test("no coordination event carries private context", () => {
  const { engine } = scenario;
  const serialized = JSON.stringify(engine.eventsAfter(0));
  assertNoPrivateWords(serialized, "the event log");
  for (const event of engine.eventsAfter(0)) {
    assertNoPrivateWords(JSON.stringify(event.payload), `the ${event.type} payload`);
  }
});

test("replay from an earlier sequence reproduces the same final state", () => {
  const { engine } = scenario;
  const events = engine.eventsAfter(0);
  assert.ok(events.length > 0);

  const split = Math.floor(events.length / 2);
  const replay = makeEngine();
  assert.equal(replay.applyEvents(events.slice(0, split)).status, "ok");
  assert.equal(replay.applyEvents(events.slice(split)).status, "ok");
  assert.deepEqual(replay.snapshot(), engine.snapshot());
});

test("duplicate delivery is idempotent and creates no second owner", () => {
  const { engine } = scenario;
  const events = engine.eventsAfter(0);
  const replay = makeEngine();
  assert.equal(replay.applyEvents(events).status, "ok");
  const before = replay.snapshot();
  const duplicate = replay.applyEvents(events);
  assert.equal(duplicate.status, "ok");
  assert.deepEqual(duplicate.value, before);
  assert.equal(duplicate.events.length, 0);

  const owners = new Map<string, Set<LaneId>>();
  for (const claim of replay.snapshot().claims.filter((entry) => entry.state === "granted")) {
    const key = canonicalResourceKey(claim.resource);
    const lanes = owners.get(key) ?? new Set<LaneId>();
    lanes.add(claim.laneId);
    owners.set(key, lanes);
  }
  for (const [key, lanes] of owners) {
    assert.equal(lanes.size, 1, `${key} has ${lanes.size} active owners after replay`);
  }
});
