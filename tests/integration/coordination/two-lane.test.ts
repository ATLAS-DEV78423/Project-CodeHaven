import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalResourceKey,
  createCoordinationBus,
  createLaneRegistry,
  createSession,
} from "@codehaven/collaboration-domain";
import type { LaneId, UserId } from "@codehaven/contracts";
import { deriveCoordinationPresentation } from "desktop-extension/coordination";
import {
  ALEX,
  ALEX_LANE,
  acceptAsReviewer,
  assertNoPrivateWords,
  CHECK,
  CHECK_KEY,
  CONTRACT,
  CONTRACT_KEY,
  DEPENDENCY,
  DEPENDENCY_KEY,
  FakeLane,
  FIXTURES,
  FIXTURES_KEY,
  GIT,
  GIT_KEY,
  MODEL,
  MODEL_KEY,
  makeEngine,
  PRIYA,
  PRIYA_LANE,
  REPLACEMENT,
  REPLACEMENT_LANE,
  REVIEWER,
  SESSION,
  WORKSPACE,
} from "./fake-lane.ts";

/** The scenario, run once and asserted on by the tests below. */
const runScenario = () => {
  const engine = makeEngine();
  const session = createSession(
    {
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      goal: "two lanes coordinate one shared contract without blocking independent work",
      baseCommit: "0123456789abcdef0123456789abcdef01234567",
      principals: [
        { userId: ALEX, role: "owner" },
        { userId: PRIYA, role: "editor" },
        { userId: REPLACEMENT, role: "editor" },
        { userId: REVIEWER, role: "commenter" },
      ],
    },
    () => "2026-10-20T09:00:00.000Z",
  );
  if (session.status !== "ok") throw new Error(`the session was rejected: ${session.code}`);
  const registry = createLaneRegistry(session.value, () => "2026-10-20T09:05:00.000Z");
  const bus = createCoordinationBus();
  const alex = new FakeLane(engine, registry, bus, "Alex", ALEX_LANE, ALEX);
  const priya = new FakeLane(engine, registry, bus, "Priya", PRIYA_LANE, PRIYA);
  const replacement = new FakeLane(
    engine,
    registry,
    bus,
    "Replacement",
    REPLACEMENT_LANE,
    REPLACEMENT,
  );
  // Joining emits no engine events, so the lanes are known to the registry
  // before the first intent without touching the coordination log.
  alex.join();
  priya.join();
  replacement.join();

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
