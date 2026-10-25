import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionContext,
  canonicalResourceKey,
  createCoordinationBus,
  createEventCursor,
  createLaneRegistry,
  createSession,
  type MemoryManifestItem,
} from "@codehaven/collaboration-domain";
import {
  type CoordinationEvent,
  type CoordinationResource,
  coordinationEventSchema,
  type EventId,
  type LaneId,
} from "@codehaven/contracts";
import {
  buildRecoveryInstruction,
  deriveCoordinationPresentation,
} from "desktop-extension/coordination";
import {
  ALEX,
  ALEX_LANE,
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
  REVIEWER,
  SESSION,
  WORKSPACE,
} from "./fake-lane.ts";

const GOAL = "two lanes coordinate one shared contract without blocking independent work";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const CREATED_AT = "2026-10-23T09:00:00.000Z";
const JOINED_AT = "2026-10-23T09:05:00.000Z";

/** The focused contract tests: the check resource Alex runs before handing off. */
const CONTRACT_TESTS = {
  kind: "check",
  key: "contract-tests",
  operation: "execute",
  mode: "exclusive",
} as const satisfies CoordinationResource;

const CONTRACT_TESTS_KEY = canonicalResourceKey(CONTRACT_TESTS);

/** The current approved project memory manifest: references, never statements. */
const MEMORY_MANIFEST: readonly MemoryManifestItem[] = [
  { memoryId: "coordination-contract", scope: "workspace_shared", contentHash: "0".repeat(64) },
  { memoryId: "editor-experience", scope: "session_shared", contentHash: "1".repeat(64) },
];

/** The only actions a lane may record; nothing else reaches the action log. */
const MODELED_ACTIONS: readonly string[] = ["write", "execute", "publish", "review"];

/** An event id no event in the log uses, for the delayed-delivery check. */
const LATE_EVENT_ID = "50000000-0000-4000-8000-0000000000ff" as EventId;

/** The spec's acceptance scenario, run once and asserted on by the tests below. */
const runScenario = () => {
  const engine = makeEngine();
  const session = createSession(
    {
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      goal: GOAL,
      baseCommit: BASE_COMMIT,
      principals: [
        { userId: ALEX, role: "owner" },
        { userId: PRIYA, role: "editor" },
        { userId: REPLACEMENT, role: "editor" },
        { userId: REVIEWER, role: "commenter" },
      ],
    },
    () => CREATED_AT,
  );
  if (session.status !== "ok") throw new Error(`the session was rejected: ${session.code}`);
  const registry = createLaneRegistry(session.value, () => JOINED_AT);
  const bus = createCoordinationBus();
  const alex = new FakeLane(engine, registry, bus, "Alex", ALEX_LANE, ALEX);
  const priya = new FakeLane(engine, registry, bus, "Priya", PRIYA_LANE, PRIYA);
  // Joining emits no engine events, so the lanes are known to the registry
  // before the first intent without touching the coordination log.
  alex.join();
  priya.join();

  // 1. Both lanes receive the same shared session context.
  const alexContext = buildSessionContext({
    session: session.value,
    laneId: ALEX_LANE,
    memoryManifest: MEMORY_MANIFEST,
  });
  if (alexContext.status !== "ok") {
    throw new Error(`Alex's context was rejected: ${alexContext.code}`);
  }
  const priyaContext = buildSessionContext({
    session: session.value,
    laneId: PRIYA_LANE,
    memoryManifest: MEMORY_MANIFEST,
  });
  if (priyaContext.status !== "ok") {
    throw new Error(`Priya's context was rejected: ${priyaContext.code}`);
  }

  // 2. Both lanes publish their proposals before any lease is granted.
  const alexIntent = alex.publishIntent(
    [CONTRACT, DEPENDENCY, GIT, CONTRACT_TESTS],
    "own the shared coordination contract, its focused tests, and the dependency seam",
  );
  const priyaIntent = priya.publishIntent(
    [MODEL, FIXTURES, CHECK, CONTRACT],
    "own the editor coordination model, its fixtures, and the integration check",
  );
  const afterIntents = engine.snapshot();

  // The focused contract tests run on their own check lease. The engine refuses
  // a release while any current claim remains uncovered — the handoff must
  // carry every current claim id — so this lease is opened, exercised, and
  // handed off before the contract lease opens. The check evidence it produces
  // is what the step-5 handoff carries, which keeps the spec's order: the
  // focused tests run before the handoff that reports them.
  const contractTests = alex.request([CONTRACT_TESTS]);
  assert.equal(contractTests.status, "ok");
  if (contractTests.status !== "ok") throw new Error("Alex's check request was refused");
  assert.equal(contractTests.value.status, "granted");
  const contractTestsClaimId = contractTests.value.claims[0]?.claimId;
  assert.ok(contractTestsClaimId !== undefined, "Alex holds no contract-tests claim");
  alex.act(CONTRACT_TESTS_KEY, "execute");
  alex.release(
    contractTestsClaimId,
    [CONTRACT_TESTS_KEY],
    ["contract-tests-green"],
    [{ checkId: "contract-tests", result: "passed" }],
  );

  // 3. Independent resources are worked on in parallel.
  const alexContract = alex.request([CONTRACT]);
  assert.equal(alexContract.status, "ok");
  if (alexContract.status !== "ok") throw new Error("Alex's contract request was refused");
  assert.equal(alexContract.value.status, "granted");
  const priyaIndependent = priya.request([MODEL, FIXTURES, CHECK]);
  assert.equal(priyaIndependent.status, "ok");
  if (priyaIndependent.status !== "ok") throw new Error("Priya's independent request was refused");
  assert.equal(priyaIndependent.value.status, "granted");
  alex.act(CONTRACT_KEY, "write");
  priya.act(MODEL_KEY, "write");
  priya.act(FIXTURES_KEY, "write");
  priya.act(CHECK_KEY, "execute");
  const afterParallel = engine.snapshot();

  // 4. The overlapping request waits without blocking the independent work.
  const priyaContract = priya.request([CONTRACT]);
  assert.equal(priyaContract.status, "waiting");
  assert.equal(priyaContract.code, "resource-conflict");
  const afterOverlap = engine.snapshot();

  // 5. The owner hands the work over and releases; the waiter wakes up.
  const alexClaimId = alexContract.value.claims[0]?.claimId;
  assert.ok(alexClaimId !== undefined, "Alex holds no contract claim");
  const handoff = alex.release(
    alexClaimId,
    [CONTRACT_KEY],
    ["contract-published"],
    [{ checkId: "contract-tests", result: "passed" }],
  );
  priya.reviewHandoff(handoff.handoffId, CONTRACT_KEY);

  // 6. The waiting lane runs the focused tests it has and records its review
  // before adapting its own model.
  priya.act(CHECK_KEY, "execute");
  priya.act(MODEL_KEY, "write");

  // 7. The owning lane claims more, and the connection is lost.
  const alexDependency = alex.request([DEPENDENCY, GIT]);
  assert.equal(alexDependency.status, "ok");
  if (alexDependency.status !== "ok") throw new Error("Alex's dependency request was refused");
  assert.equal(alexDependency.value.status, "granted");
  const alexCheckpoint = alex.interrupt("connection-interrupted", {
    path: CONTRACT.key,
    line: 42,
  });
  assert.equal(alexCheckpoint.state, "incomplete");
  const afterInterruption = engine.snapshot();

  // 8. The original agent resumes and accepts its own checkpoint. The decision
  // is durable and visible, so the other lane's cursor observes it too.
  const originalAcceptance = alex.accept(
    alexCheckpoint.checkpointId,
    [DEPENDENCY_KEY, GIT_KEY],
    [{ checkId: "dependency-check", result: "passed" }],
  );
  assert.equal(originalAcceptance.state, "accepted");
  priya.drain();

  return {
    engine,
    registry,
    session: session.value,
    alex,
    priya,
    alexContext: alexContext.value,
    priyaContext: priyaContext.value,
    alexIntent,
    priyaIntent,
    afterIntents,
    afterParallel,
    afterOverlap,
    afterInterruption,
    handoff,
    alexCheckpoint,
    originalAcceptance,
  };
};

const scenario = runScenario();

test("two lanes join one session and receive the same shared context", () => {
  const { registry, session, alexContext, priyaContext } = scenario;
  assert.equal(
    session.principals.length,
    4,
    "the session does not carry the four fixture principals",
  );
  assert.equal(session.state, "open");
  const lanes = registry.lanes();
  assert.equal(lanes.length, 2, "both lanes did not join the session");
  assert.equal(
    new Set(lanes.map((lane) => lane.actorId)).size,
    2,
    "the two lanes do not publish distinct identities",
  );
  assert.equal(alexContext.sessionId, SESSION);
  assert.equal(priyaContext.sessionId, SESSION);
  assert.equal(alexContext.laneId, ALEX_LANE);
  assert.equal(priyaContext.laneId, PRIYA_LANE);
  assert.notEqual(alexContext.laneId, priyaContext.laneId);
  assert.equal(alexContext.goal, session.goal);
  assert.equal(alexContext.baseCommit, session.baseCommit);
  assert.equal(alexContext.goal, priyaContext.goal);
  assert.equal(alexContext.baseCommit, priyaContext.baseCommit);
  assert.deepEqual(alexContext.resourceKinds, priyaContext.resourceKinds);
  assert.deepEqual(alexContext.memoryManifest, priyaContext.memoryManifest);
  assert.deepEqual(
    { ...alexContext, laneId: priyaContext.laneId },
    priyaContext,
    "the two contexts differ by more than the lane id",
  );
  assert.equal(alexContext.memoryManifest.length, 2, "the manifest does not carry the two items");
  assertNoPrivateWords(JSON.stringify(alexContext), "Alex's session context");
  assertNoPrivateWords(JSON.stringify(priyaContext), "Priya's session context");
});

test("both proposals are recorded before any write lease exists", () => {
  const { engine, afterIntents, alexIntent, priyaIntent } = scenario;
  const published = engine.eventsAfter(0).filter((event) => event.type === "intent.published");
  assert.equal(published.length, 2, "both lanes did not publish an intent");
  assert.equal(
    afterIntents.claims.length,
    0,
    "a lease was granted before the proposals were recorded",
  );
  const alexKeys = alexIntent.resources.map(canonicalResourceKey);
  const priyaKeys = priyaIntent.resources.map(canonicalResourceKey);
  assert.ok(alexKeys.includes(CONTRACT_KEY), "Alex's proposal does not list the shared contract");
  assert.ok(priyaKeys.includes(CONTRACT_KEY), "Priya's proposal does not list the shared contract");
  assert.equal(
    alexKeys.filter((key) => priyaKeys.includes(key)).length,
    1,
    "the recorded proposals do not show the one overlapping resource",
  );
});

test("independent resources are worked on in parallel with one owner each", () => {
  const { afterParallel } = scenario;
  const granted = afterParallel.claims.filter((claim) => claim.state === "granted");
  assert.equal(granted.length, 4, "the independent work did not proceed in parallel");
  const byResource = new Map<string, Set<LaneId>>();
  for (const claim of granted) {
    const key = canonicalResourceKey(claim.resource);
    const lanes = byResource.get(key) ?? new Set<LaneId>();
    lanes.add(claim.laneId);
    byResource.set(key, lanes);
  }
  assert.equal(byResource.size, 4, "the four claims do not cover four distinct resources");
  for (const [key, lanes] of byResource) {
    assert.equal(lanes.size, 1, `${key} has ${lanes.size} active owners`);
  }
});

test("the overlapping request waits without blocking the independent work", () => {
  const { priya, afterOverlap } = scenario;
  const waiting = afterOverlap.claims.filter((claim) => claim.state === "waiting");
  assert.equal(waiting.length, 1, "the overlapping request did not wait");
  assert.equal(waiting[0]?.laneId, PRIYA_LANE);
  const independent = priya.heldClaims.filter(
    (claim) => canonicalResourceKey(claim.resource) !== CONTRACT_KEY,
  );
  assert.equal(independent.length, 3, "the waiting request blocked the independent work");
  assert.ok(
    independent.every((claim) => claim.state === "granted"),
    "the unrelated work is no longer granted",
  );
  const presentation = deriveCoordinationPresentation(afterOverlap);
  const waitingRow = presentation.items.find((item) => item.label === `Waiting: ${CONTRACT_KEY}`);
  assert.ok(waitingRow !== undefined, "the waiting claim has no presentation row");
  assert.ok(
    waitingRow.description.includes(ALEX_LANE),
    "the waiting row does not name the lane holding the contract",
  );
});

test("the release carries the handoff and wakes the waiting lane", () => {
  const { engine, priya, handoff } = scenario;
  const release = engine
    .eventsAfter(0)
    .find(
      (event) => event.type === "claim.released" && event.payload.handoffId === handoff.handoffId,
    );
  assert.ok(release !== undefined, "the release event does not reference the handoff");
  if (release?.type !== "claim.released") throw new Error("the release event fixture is missing");
  assert.equal(release.payload.handoffId, handoff.handoffId);
  assert.equal(release.payload.resourceKey, CONTRACT_KEY);
  assert.deepEqual(handoff.claimIds, [release.payload.claimId]);

  // The waiting lane's cursor receives the handoff, the release, and then the
  // wakeup, in that order.
  const received = priya.received;
  const handoffIndex = received.findIndex(
    (event) => event.type === "handoff.published" && event.payload.handoffId === handoff.handoffId,
  );
  const releaseIndex = received.findIndex(
    (event) => event.type === "claim.released" && event.payload.handoffId === handoff.handoffId,
  );
  const wakeIndex = received.findIndex(
    (event) =>
      event.type === "claim.granted" &&
      event.payload.laneId === PRIYA_LANE &&
      event.payload.resourceKey === CONTRACT_KEY,
  );
  assert.ok(handoffIndex >= 0, "the handoff event never reached the waiting lane");
  assert.ok(releaseIndex > handoffIndex, "the release did not follow the handoff");
  assert.ok(wakeIndex > releaseIndex, "the wakeup did not follow the release");
});

test("the review carries the owner's evidence and no action moves source", () => {
  const { alex, priya, handoff } = scenario;
  assert.equal(priya.reviews.length, 1);
  const review = priya.reviews[0];
  assert.ok(review !== undefined);
  assert.equal(review.handoffId, handoff.handoffId);
  assert.equal(review.resourceKey, CONTRACT_KEY);
  assert.deepEqual(review.decisionCodes, ["contract-published"]);
  assert.deepEqual(review.checkIds, ["contract-tests"]);

  // The evidence is read out of the received handoff event, never from a value
  // the caller supplied: reviewHandoff takes no evidence argument at all.
  const handoffEvent = priya.received.find(
    (event) => event.type === "handoff.published" && event.payload.handoffId === handoff.handoffId,
  );
  if (handoffEvent?.type !== "handoff.published") throw new Error("the handoff event is missing");
  assert.deepEqual(review.decisionCodes, [...handoffEvent.payload.decisionCodes]);
  assert.deepEqual(
    review.checkIds,
    handoffEvent.payload.checks.map((check) => check.checkId),
  );

  // No source movement: the action log holds only modeled actions, and the
  // reserved git resource was never applied.
  const actions = [...alex.actions, ...priya.actions];
  assert.ok(actions.length > 0, "no modeled action was performed");
  for (const action of actions) {
    assert.ok(MODELED_ACTIONS.includes(action.action), `${action.action} is not a modeled action`);
  }
  assert.ok(
    !actions.some((action) => action.resourceKey === GIT_KEY),
    "an action targeted git:session-ref, which is reserved and never applied",
  );
  assert.ok(
    actions.some(
      (action) => action.resourceKey === CONTRACT_TESTS_KEY && action.action === "execute",
    ),
    "the focused contract tests were never run",
  );
});

test("the interrupted lane is paused and incomplete with a bounded recovery instruction", () => {
  const { engine, alexCheckpoint, afterInterruption } = scenario;
  assert.equal(alexCheckpoint.state, "incomplete");
  const alexClaims = afterInterruption.claims.filter((claim) => claim.laneId === ALEX_LANE);
  const paused = alexClaims.filter((claim) => claim.state === "paused");
  assert.deepEqual(
    paused.map((claim) => canonicalResourceKey(claim.resource)).sort(),
    [DEPENDENCY_KEY, GIT_KEY].sort(),
    "the claimed resources are paused",
  );
  assert.ok(
    !paused.some((claim) => claim.state === "released"),
    "a paused claim was silently released",
  );
  const events = engine.eventsAfter(0);
  assert.ok(events.some((event) => event.type === "lane.paused"));
  assert.ok(events.some((event) => event.type === "claim.paused"));

  const presentation = deriveCoordinationPresentation(afterInterruption);
  assert.equal(
    presentation.overlays.length,
    1,
    "the interruption did not produce exactly one overlay",
  );
  const overlay = presentation.overlays[0];
  assert.ok(overlay !== undefined);
  assert.equal(overlay.checkpointId, alexCheckpoint.checkpointId);
  assert.equal(overlay.laneId, ALEX_LANE);
  assert.equal(overlay.path, CONTRACT.key);
  assert.equal(overlay.line, 42);

  const instruction = overlay.recoveryInstruction;
  assert.ok(instruction.includes(ALEX_LANE), "the instruction does not name the lane");
  assert.ok(
    instruction.includes(DEPENDENCY_KEY),
    "the instruction does not name the paused resources",
  );
  assert.ok(instruction.includes(GIT_KEY), "the instruction does not name the paused resources");
  assert.ok(
    instruction.includes("connection-interrupted"),
    "the instruction does not name the reason code",
  );
  assert.ok(instruction.includes("checkpoint"), "the instruction does not ask for verification");
  assert.ok(instruction.includes("diff"), "the instruction does not ask for verification");
  assert.ok(
    instruction.includes("resource claims"),
    "the instruction does not ask for verification",
  );
  assert.ok(instruction.includes("checks"), "the instruction does not ask for verification");
  assert.ok(
    instruction.includes("Do not assume the previous intent was completed."),
    "the instruction does not warn against assuming completion",
  );
  assert.ok(instruction.length <= 500, "the recovery instruction is not bounded");
  assert.ok(
    alexCheckpoint.recoveryInstruction.length <= 500,
    "the stored recovery instruction is not bounded",
  );
});

test("the resumed agent's acceptance is durable and visible to both lanes", () => {
  const { engine, alex, priya, alexCheckpoint, originalAcceptance } = scenario;
  assert.equal(originalAcceptance.state, "accepted");
  const decided = engine.eventsAfter(0).find((event) => event.type === "checkpoint.decided");
  assert.ok(decided !== undefined, "no checkpoint decision was recorded");
  if (decided?.type !== "checkpoint.decided")
    throw new Error("the decision event fixture is missing");
  assert.equal(decided.actorId, ALEX);
  assert.equal(decided.payload.decision, "accepted");
  for (const lane of [alex, priya]) {
    const observed = lane.received.filter((event) => event.type === "checkpoint.decided");
    assert.equal(observed.length, 1, `${lane.name} did not observe the decision exactly once`);
  }
  assert.equal(
    engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state,
    "completed",
    "the accepting lane did not complete",
  );
  const audit = engine.snapshot().checkpoints;
  assert.equal(audit.length, 1);
  const record = audit[0];
  assert.ok(record !== undefined);
  assert.equal(record.checkpointId, alexCheckpoint.checkpointId);
  assert.equal(record.state, "accepted");
  assert.equal(record.decision?.actorId, ALEX);
  assert.deepEqual(record.decision?.inspectedKeys, [DEPENDENCY_KEY, GIT_KEY]);
  assert.deepEqual(record.decision?.checks, [{ checkId: "dependency-check", result: "passed" }]);
  assert.ok(
    buildRecoveryInstruction(record).includes(ALEX_LANE),
    "the audit record no longer names the interrupted lane",
  );
});

test("replay, duplicate, delayed, and privacy checks hold for the whole log", () => {
  const { engine, handoff, alexCheckpoint } = scenario;
  const events = engine.eventsAfter(0);
  assert.ok(events.length > 0);

  // Replay: the whole log in two halves at an event boundary. The boundary is
  // the contract handoff: every request batch before it is closed by its own
  // granted or waiting events, and no checkpoint decision straddles it.
  const boundary = events.findIndex(
    (event) => event.type === "handoff.published" && event.payload.handoffId === handoff.handoffId,
  );
  assert.ok(boundary > 0, "the replay boundary was not found");
  const replay = makeEngine();
  assert.equal(replay.applyEvents(events.slice(0, boundary)).status, "ok");
  assert.equal(replay.applyEvents(events.slice(boundary)).status, "ok");
  assert.deepEqual(replay.snapshot(), engine.snapshot());

  // Duplicates: re-applying the full log applies nothing and changes nothing.
  const before = replay.snapshot();
  const duplicate = replay.applyEvents(events);
  assert.equal(duplicate.status, "ok");
  assert.deepEqual(duplicate.value, before);
  assert.equal(duplicate.events.length, 0);

  // Delayed: a late event is refused without mutating the projection, and a
  // client cursor refuses it without advancing.
  const first = events[0];
  const second = events[1];
  const third = events[2];
  assert.ok(
    first !== undefined && second !== undefined && third !== undefined,
    "the log is too short to delay an event",
  );
  const late: CoordinationEvent = { ...first, eventId: LATE_EVENT_ID };
  const refused = replay.applyEvents([late]);
  assert.equal(refused.status, "conflict");
  assert.equal(refused.code, "event-sequence-not-monotonic");
  assert.deepEqual(replay.snapshot(), before);
  const cursor = createEventCursor();
  assert.equal(cursor.apply(first).status, "applied");
  assert.equal(cursor.apply(second).status, "applied");
  assert.equal(cursor.apply(third).status, "applied");
  assert.equal(cursor.apply(late).status, "delayed");
  assert.equal(cursor.sequence, third.sequence);
  assert.equal(cursor.applied, 3);

  // Privacy: no event and neither recovery instruction carries private context.
  assertNoPrivateWords(JSON.stringify(events), "the event log");
  for (const event of events) {
    assertNoPrivateWords(JSON.stringify(event), `the ${event.type} event`);
  }
  assertNoPrivateWords(alexCheckpoint.recoveryInstruction, "the engine recovery instruction");
  assertNoPrivateWords(
    buildRecoveryInstruction(alexCheckpoint),
    "the session recovery instruction",
  );

  // Validation: every event parses through the contracts schema.
  for (const event of events) {
    assert.ok(
      coordinationEventSchema.safeParse(event).success,
      `the ${event.type} event does not parse`,
    );
  }
});
