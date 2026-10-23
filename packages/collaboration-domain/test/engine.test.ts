import assert from "node:assert/strict";
import test from "node:test";
import {
  type ClaimId,
  type CoordinationDecision,
  type CoordinationResource,
  coordinationEventSchema,
  type EventId,
  type IntentId,
  type LaneId,
  type SessionId,
  type UserId,
  type WorkspaceId,
} from "@codehaven/contracts";
import {
  type CheckpointDecisionInput,
  type CoordinationEngine,
  createCoordinationEngine,
  type HandoffInput,
  type IntentInput,
  type PauseInput,
  type ResourceRequest,
} from "../src/engine.ts";
import { canonicalResourceKey } from "../src/resource-overlap.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "10000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "10000000-0000-4000-8000-000000000004" as UserId;
const REVIEWER = "10000000-0000-4000-8000-000000000005" as UserId;
const ALEX_LANE = "10000000-0000-4000-8000-000000000006" as LaneId;
const PRIYA_LANE = "10000000-0000-4000-8000-000000000007" as LaneId;
const REPLACEMENT_LANE = "10000000-0000-4000-8000-000000000008" as LaneId;
const REPLACEMENT = "10000000-0000-4000-8000-000000000009" as UserId;

const ids = Array.from(
  { length: 40 },
  (_, index) => `20000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);

const file = (
  key: string,
  operation: CoordinationResource["operation"] = "write",
): CoordinationResource => ({
  kind: "file",
  key,
  operation,
  mode: operation === "read" ? "shared" : "exclusive",
});

const nonPath = (
  kind: CoordinationResource["kind"],
  key: string,
  operation: CoordinationResource["operation"] = "write",
): CoordinationResource => ({
  kind,
  key,
  operation,
  mode: operation === "read" ? "shared" : "exclusive",
});

const makeEngine = (): CoordinationEngine => {
  let nowTick = 0;
  let nextId = 0;
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-20T10:00:${String(nowTick++).padStart(2, "0")}.000Z`,
    nextId: () => ids[nextId++] ?? "",
  });
};

const makeEngineWithIds = (idSequence: string[]): CoordinationEngine => {
  let nowTick = 0;
  let nextId = 0;
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-20T10:00:${String(nowTick++).padStart(2, "0")}.000Z`,
    nextId: () => idSequence[nextId++] ?? "",
  });
};

const intent = (
  laneId: LaneId,
  actorId: UserId,
  resources: CoordinationResource[],
  goal = "coordinate changes",
): IntentInput => ({
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId,
  actorId,
  providerId: "opencode",
  goal,
  resources,
  expectedChecks: ["typecheck"],
});

const publish = (
  engine: CoordinationEngine,
  laneId: LaneId,
  actorId: UserId,
  resources: CoordinationResource[],
) => {
  const result = engine.publishIntent(intent(laneId, actorId, resources));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("intent fixture did not publish");
  return result.value;
};

const request = (
  engine: CoordinationEngine,
  intentId: IntentId | string,
  laneId: LaneId,
  actorId: UserId,
  resources: CoordinationResource[],
) =>
  engine.requestResources({
    intentId: intentId as ResourceRequest["intentId"],
    laneId,
    actorId,
    resources,
  });

test("requires an intent that covers every requested resource before claiming", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const result = request(engine, "20000000-0000-4000-8000-000000000001", ALEX_LANE, ALEX, [
    resource,
  ]);
  assert.equal(result.status, "rejected");
  if (result.status === "rejected") assert.equal(result.code, "intent-not-found");
  assert.equal(engine.snapshot().claims.length, 0);
});

test("only the lane's current intent can authorize a claim", () => {
  const engine = makeEngine();
  const firstResource = file("packages/contracts/src/index.ts");
  const secondResource = file("apps/desktop-extension/src/coordination/model.ts");
  const first = publish(engine, ALEX_LANE, ALEX, [firstResource]);
  publish(engine, ALEX_LANE, ALEX, [secondResource]);
  const result = request(engine, first.intentId, ALEX_LANE, ALEX, [firstResource]);
  assert.equal(result.status, "rejected");
  if (result.status === "rejected") assert.equal(result.code, "intent-not-current");
});

test("grants independent claims and allows shared reads", () => {
  const engine = makeEngine();
  const contractRead = file("packages/contracts/src/index.ts", "read");
  const modelRead = file("apps/desktop-extension/src/coordination/model.ts", "read");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [contractRead]);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [modelRead]);

  const alex = request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [contractRead]);
  const priya = request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [modelRead]);
  assert.equal(alex.status, "ok");
  assert.equal(priya.status, "ok");

  const readerIntent = publish(engine, REPLACEMENT_LANE, REVIEWER, [contractRead]);
  const reader = request(engine, readerIntent.intentId, REPLACEMENT_LANE, REVIEWER, [contractRead]);
  assert.equal(reader.status, "ok");
  if (reader.status === "ok") assert.equal(reader.value.status, "granted");
  assert.equal(engine.snapshot().claims.filter((claim) => claim.state === "granted").length, 3);
});

test("queues conflicting writes FIFO and wakes the first compatible request on release", () => {
  const engine = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [contract]);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [contract]);
  const replacementIntent = publish(engine, REPLACEMENT_LANE, REVIEWER, [contract]);
  const alex = request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [contract]);
  const priya = request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [contract]);
  const replacement = request(engine, replacementIntent.intentId, REPLACEMENT_LANE, REVIEWER, [
    contract,
  ]);
  assert.equal(alex.status, "ok");
  assert.equal(priya.status, "waiting");
  assert.equal(replacement.status, "waiting");

  const alexClaimId = alex.status === "ok" ? alex.value.claims[0]?.claimId : undefined;
  assert.ok(alexClaimId);
  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [alexClaimId as ClaimId],
      resourceKeys: [canonicalResourceKey(contract)],
      decisionCodes: ["ready-for-review"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  const release = engine.releaseClaim(alexClaimId as ClaimId, ALEX_LANE);
  assert.equal(release.status, "ok");
  assert.equal(engine.snapshot().handoffs.length, 1);
  assert.ok(
    engine
      .eventsAfter(0)
      .some((event) => event.type === "handoff.published" && event.payload.laneId === ALEX_LANE),
  );
  const claims = engine.snapshot().claims;
  assert.equal(claims.find((claim) => claim.laneId === PRIYA_LANE)?.state, "granted");
  assert.equal(claims.find((claim) => claim.laneId === REPLACEMENT_LANE)?.state, "waiting");
  assert.ok(
    engine
      .eventsAfter(0)
      .some((event) => event.type === "claim.granted" && event.payload.laneId === PRIYA_LANE),
  );
});

test("uses exact-key overlap for dependency, config, process, port, and git resources", () => {
  const engine = makeEngine();
  const dependency = nonPath("dependency", "zod");
  const config = nonPath("config", "zod");
  const process = nonPath("process", "build");
  const port = nonPath("port", "build");
  const git = nonPath("git", "commit");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [dependency, process, git]);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [dependency, config, port, git]);
  const alex = request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [dependency, process, git]);
  const priya = request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [
    dependency,
    config,
    port,
    git,
  ]);
  assert.equal(alex.status, "ok");
  assert.equal(priya.status, "waiting");
  assert.equal(engine.snapshot().claims.filter((claim) => claim.state === "granted").length, 3);
});

test("approval claims wait even without an active conflict", () => {
  const engine = makeEngine();
  const resource = { ...file("packages/contracts/src/index.ts"), mode: "approval" as const };
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const result = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(result.status, "waiting");
  assert.equal(engine.snapshot().claims[0]?.state, "waiting");
});

test("releases are idempotent and out-of-order commands are typed conflicts", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  const claimId = claimed.status === "ok" ? claimed.value.claims[0]?.claimId : undefined;
  assert.ok(claimId);
  const unknown = engine.releaseClaim("20000000-0000-4000-8000-000000000039" as ClaimId, ALEX_LANE);
  assert.equal(unknown.status, "conflict");
  const wrongLane = engine.releaseClaim(claimId as ClaimId, PRIYA_LANE);
  assert.equal(wrongLane.status, "conflict");
  const withoutHandoff = engine.releaseClaim(claimId as ClaimId, ALEX_LANE);
  assert.equal(withoutHandoff.status, "rejected");
  if (withoutHandoff.status === "rejected") assert.equal(withoutHandoff.code, "handoff-required");
  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [claimId as ClaimId],
      resourceKeys: [canonicalResourceKey(resource)],
      decisionCodes: ["ready-for-review"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  const first = engine.releaseClaim(claimId as ClaimId, ALEX_LANE);
  const second = engine.releaseClaim(claimId as ClaimId, ALEX_LANE);
  assert.equal(first.status, "ok");
  assert.equal(second.status, "ok");
  assert.equal(engine.snapshot().claims.filter((claim) => claim.state === "granted").length, 0);
});

test("release handoffs must cover every current claim before wakeup", () => {
  const engine = makeEngine();
  const first = file("packages/contracts/src/index.ts");
  const second = file("apps/desktop-extension/src/coordination/model.ts");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [first, second]);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [first]);
  const alex = request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [first, second]);
  assert.equal(alex.status, "ok");
  const priya = request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [first]);
  assert.equal(priya.status, "waiting");
  const firstClaim =
    alex.status === "ok"
      ? alex.value.claims.find((claim) => claim.resource.key === first.key)
      : undefined;
  assert.ok(firstClaim);
  const alexClaimIds = alex.status === "ok" ? alex.value.claims.map((claim) => claim.claimId) : [];

  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [firstClaim.claimId],
      resourceKeys: [canonicalResourceKey(first)],
      decisionCodes: ["partial"],
      checks: [],
      unresolvedCodes: ["second-resource-open"],
    }).status,
    "ok",
  );
  const incompleteRelease = engine.releaseClaim(firstClaim.claimId, ALEX_LANE);
  assert.equal(incompleteRelease.status, "rejected");
  if (incompleteRelease.status === "rejected")
    assert.equal(incompleteRelease.code, "handoff-required");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "waiting",
  );

  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: alexClaimIds,
      resourceKeys: [canonicalResourceKey(first), canonicalResourceKey(second)],
      decisionCodes: ["ready-for-review"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  const release = engine.releaseClaim(firstClaim.claimId, ALEX_LANE);
  assert.equal(release.status, "ok");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "granted",
  );
  assert.ok(
    release.status === "ok" &&
      release.events.some(
        (event) => event.type === "claim.released" && event.payload.handoffId !== undefined,
      ),
  );
});

test("pauses ownership into an incomplete checkpoint and requires evidence to accept it", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  const pause: PauseInput = {
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
    anchor: { path: resource.key, line: 12 },
  };
  const paused = engine.pauseLane(pause);
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  assert.equal(paused.value.state, "incomplete");
  assert.equal(engine.snapshot().claims[0]?.state, "paused");
  assert.equal(engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state, "paused");
  assert.ok(engine.eventsAfter(0).some((event) => event.type === "claim.paused"));
  assert.equal("prompt" in paused.value, false);
  assert.equal("transcript" in paused.value, false);

  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [resource]);
  assert.equal(
    request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [resource]).status,
    "waiting",
  );

  const incomplete: CheckpointDecisionInput = {
    actorId: REVIEWER,
    checkpointId: paused.value.checkpointId,
    decision: "accepted",
    inspectedKeys: [],
    checks: [],
    decidedAt: "2026-10-20T10:00:30.000Z",
  };
  assert.equal(engine.decideCheckpoint(incomplete).status, "rejected");

  const accepted: CoordinationDecision = {
    ...incomplete,
    inspectedKeys: [`file:${resource.key}`],
    checks: [{ checkId: "typecheck", result: "passed" }],
  };
  const decision = engine.decideCheckpoint(accepted);
  assert.equal(decision.status, "ok");
  assert.equal(engine.snapshot().checkpoints[0]?.state, "accepted");
  assert.equal(engine.snapshot().claims[0]?.state, "released");
  assert.equal(
    engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state,
    "completed",
  );
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "granted",
  );
  assert.equal(engine.decideCheckpoint(accepted).status, "ok");
});

test("records the original agent accepting its own interrupted checkpoint", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
    anchor: { path: resource.key, line: 12 },
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");

  const decision: CoordinationDecision = {
    actorId: ALEX,
    checkpointId: paused.value.checkpointId,
    decision: "accepted",
    inspectedKeys: [canonicalResourceKey(resource)],
    checks: [{ checkId: "typecheck", result: "passed" }],
    decidedAt: "2026-10-20T10:00:30.000Z",
  };
  const decided = engine.decideCheckpoint(decision);
  assert.equal(decided.status, "ok");
  assert.equal(engine.snapshot().checkpoints[0]?.state, "accepted");
  assert.equal(engine.snapshot().checkpoints[0]?.decision?.actorId, ALEX);
  assert.equal(engine.snapshot().claims[0]?.state, "released");
  assert.equal(
    engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state,
    "completed",
  );
  const decidedEvent = engine.eventsAfter(0).find((event) => event.type === "checkpoint.decided");
  assert.ok(decidedEvent);
  assert.equal(decidedEvent?.actorId, ALEX);
});

test("transfers paused claims to a replacement lane without exposing private payloads", () => {
  const engine = makeEngine();
  const resource = nonPath("config", "build-mode");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  const replacementIntent = publish(engine, REPLACEMENT_LANE, REPLACEMENT, [resource]);
  assert.equal(replacementIntent.laneId, REPLACEMENT_LANE);
  const transfer: CoordinationDecision = {
    actorId: REPLACEMENT,
    checkpointId: paused.value.checkpointId,
    decision: "transferred",
    inspectedKeys: [],
    checks: [],
    replacementLaneId: REPLACEMENT_LANE,
    decidedAt: "2026-10-20T10:00:30.000Z",
  };
  const result = engine.decideCheckpoint(transfer);
  assert.equal(result.status, "ok");
  assert.equal(engine.snapshot().claims[0]?.state, "transferred");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === REPLACEMENT_LANE)?.state,
    "granted",
  );
  assert.equal(
    engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state,
    "released",
  );
  assert.equal(engine.snapshot().checkpoints[0]?.decision?.replacementLaneId, REPLACEMENT_LANE);
  assert.ok(engine.eventsAfter(0).some((event) => event.type === "claim.replacement-granted"));
  const replay = makeEngine();
  const replayed = replay.applyEvents(engine.eventsAfter(0));
  assert.equal(replayed.status, "ok");
  assert.deepEqual(
    replay.snapshot().claims.map((claim) => [claim.laneId, claim.resource.key, claim.state]),
    engine.snapshot().claims.map((claim) => [claim.laneId, claim.resource.key, claim.state]),
  );
  assert.equal(replay.snapshot().checkpoints[0]?.state, "transferred");
  const lateAcceptance = engine.decideCheckpoint({
    actorId: REVIEWER,
    checkpointId: paused.value.checkpointId,
    decision: "accepted",
    inspectedKeys: [canonicalResourceKey(resource)],
    checks: [{ checkId: "typecheck", result: "passed" }],
    decidedAt: "2026-10-20T10:00:31.000Z",
  });
  assert.equal(lateAcceptance.status, "conflict");
  for (const event of engine.eventsAfter(0)) {
    assert.equal("prompt" in event.payload, false);
    assert.equal("transcript" in event.payload, false);
    assert.equal("stdout" in event.payload, false);
    assert.equal("credential" in event.payload, false);
    assert.equal("source" in event.payload, false);
  }
});

test("publishes bounded handoffs and rejects private handoff fields", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const publishedIntent = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimResult = request(engine, publishedIntent.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimResult.status, "ok");
  const claimId = claimResult.status === "ok" ? claimResult.value.claims[0]?.claimId : undefined;
  assert.ok(claimId);
  const handoff: HandoffInput = {
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: [claimId as ClaimId],
    resourceKeys: [`file:${resource.key}`],
    decisionCodes: ["ready-for-review"],
    checks: [{ checkId: "typecheck", result: "passed" }],
    unresolvedCodes: [],
  };
  const published = engine.publishHandoff(handoff);
  assert.equal(published.status, "ok");
  if (published.status === "ok") {
    assert.equal("prompt" in published.value, false);
    assert.equal(published.events[0]?.type, "handoff.published");
  }
  const privatePayload = { ...handoff, prompt: "private prompt" } as HandoffInput & {
    prompt: string;
  };
  assert.equal(engine.publishHandoff(privatePayload).status, "rejected");
});

test("replays events in order after a cursor and does not duplicate idempotent commands", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  const claimId = claimed.status === "ok" ? claimed.value.claims[0]?.claimId : undefined;
  assert.ok(claimId);
  const beforeRelease = engine.eventsAfter(1);
  assert.ok(beforeRelease.length > 0);
  assert.ok(
    beforeRelease.every((event, index) => {
      const previous = beforeRelease[index - 1];
      return index === 0 || (previous !== undefined && event.sequence > previous.sequence);
    }),
  );
  engine.releaseClaim(claimId as ClaimId, ALEX_LANE);
  engine.releaseClaim(claimId as ClaimId, ALEX_LANE);
  const events = engine.eventsAfter(0);
  assert.equal(new Set(events.map((event) => event.eventId)).size, events.length);
  assert.equal(events.at(-1)?.sequence, engine.snapshot().lastEventSequence);
  assert.deepEqual(
    engine.eventsAfter(2).map((event) => event.sequence),
    events.filter((event) => event.sequence > 2).map((event) => event.sequence),
  );
});

test("deduplicates replayed event IDs and rejects delayed or out-of-order delivery", () => {
  const source = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(source, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(source, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const sourceEvents = source.eventsAfter(0);
  assert.equal(sourceEvents.length, 3);

  const projection = makeEngineWithIds([
    "40000000-0000-4000-8000-000000000001",
    "40000000-0000-4000-8000-000000000002",
    "40000000-0000-4000-8000-000000000003",
  ]);
  const applied = projection.applyEvents(sourceEvents);
  assert.equal(applied.status, "ok");
  if (applied.status !== "ok") throw new Error("projection did not apply source events");

  const beforeDuplicate = projection.snapshot();
  const duplicate = projection.applyEvents([sourceEvents[0] as (typeof sourceEvents)[number]]);
  assert.equal(duplicate.status, "ok");
  if (duplicate.status !== "ok") throw new Error("duplicate replay was not idempotent");
  assert.deepEqual(duplicate.value, beforeDuplicate);
  assert.equal(duplicate.events.length, 0);

  const delayed = makeEngine();
  const delayedResult = delayed.applyEvents([sourceEvents[1] as (typeof sourceEvents)[number]]);
  assert.equal(delayedResult.status, "conflict");
  if (delayedResult.status === "conflict")
    assert.equal(delayedResult.code, "event-sequence-not-monotonic");

  const partial = makeEngine();
  assert.equal(
    partial.applyEvents([sourceEvents[0] as (typeof sourceEvents)[number]]).status,
    "ok",
  );
  const outOfOrder = partial.applyEvents([sourceEvents[2] as (typeof sourceEvents)[number]]);
  assert.equal(outOfOrder.status, "conflict");
  if (outOfOrder.status === "conflict")
    assert.equal(outOfOrder.code, "event-sequence-not-monotonic");
  assert.equal(partial.snapshot().lastEventSequence, 1);

  const atomic = makeEngine();
  const atomicResult = atomic.applyEvents([
    sourceEvents[0] as (typeof sourceEvents)[number],
    sourceEvents[2] as (typeof sourceEvents)[number],
  ]);
  assert.equal(atomicResult.status, "conflict");
  assert.equal(atomic.snapshot().lastEventSequence, 0);
  assert.equal(atomic.snapshot().claims.length, 0);
});

test("rebuilds waiting groups during replay so approval and retry remain safe", () => {
  const source = makeEngine();
  const resource = { ...file("packages/contracts/src/index.ts"), mode: "approval" as const };
  const published = publish(source, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(source, published.intentId, ALEX_LANE, ALEX, [resource]).status, "waiting");
  const waitingEvents = source
    .eventsAfter(0)
    .filter((event) => event.type !== "claim.approved" && event.type !== "claim.granted");

  const projection = makeEngineWithIds([
    "40000000-0000-4000-8000-000000000001",
    "40000000-0000-4000-8000-000000000002",
    "40000000-0000-4000-8000-000000000003",
  ]);
  assert.equal(projection.applyEvents(waitingEvents).status, "ok");
  const claimId = projection.snapshot().claims[0]?.claimId;
  assert.ok(claimId);
  const retry = request(projection, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(retry.status, "waiting");
  if (retry.status === "waiting") assert.equal(retry.code, "already-waiting");
  const approved = projection.approveClaim(claimId as ClaimId, ALEX_LANE, REVIEWER);
  assert.equal(approved.status, "ok");
  assert.equal(projection.snapshot().claims[0]?.state, "granted");
});

test("keeps a new overlapping request behind an earlier approval waiter", () => {
  const engine = makeEngine();
  const resource = { ...file("packages/contracts/src/index.ts"), mode: "approval" as const };
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [resource]);
  const approval = request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(approval.status, "waiting");
  const approvalClaimId = engine
    .snapshot()
    .claims.find((claim) => claim.laneId === ALEX_LANE)?.claimId;
  assert.ok(approvalClaimId);

  const priyaResource = file(resource.key);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [priyaResource]);
  assert.equal(
    request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [priyaResource]).status,
    "waiting",
  );

  const approved = engine.approveClaim(approvalClaimId as ClaimId, ALEX_LANE, REVIEWER);
  assert.equal(approved.status, "ok");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === ALEX_LANE)?.state,
    "granted",
  );
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "waiting",
  );

  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [approvalClaimId as ClaimId],
      resourceKeys: [canonicalResourceKey(resource)],
      decisionCodes: ["approved-work-ready"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  const release = engine.releaseClaim(approvalClaimId as ClaimId, ALEX_LANE);
  assert.equal(release.status, "ok");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "granted",
  );
});

test("rejects duplicate and internally conflicting resources before creating claims", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const duplicateIntent = publish(engine, ALEX_LANE, ALEX, [resource]);
  const beforeDuplicate = engine.eventsAfter(0).length;
  const duplicate = request(engine, duplicateIntent.intentId, ALEX_LANE, ALEX, [
    resource,
    { ...resource },
  ]);
  assert.equal(duplicate.status, "rejected");
  if (duplicate.status === "rejected") assert.equal(duplicate.code, "duplicate-resource");
  assert.equal(engine.snapshot().claims.length, 0);
  assert.equal(engine.eventsAfter(0).length, beforeDuplicate);

  const directory = { ...file("packages/contracts", "write"), kind: "directory" as const };
  const child = file("packages/contracts/src/index.ts");
  const conflictIntent = publish(engine, PRIYA_LANE, PRIYA, [directory, child]);
  const beforeConflict = engine.eventsAfter(0).length;
  const conflict = request(engine, conflictIntent.intentId, PRIYA_LANE, PRIYA, [directory, child]);
  assert.equal(conflict.status, "rejected");
  if (conflict.status === "rejected") assert.equal(conflict.code, "internal-resource-conflict");
  assert.equal(engine.snapshot().claims.length, 0);
  assert.equal(engine.eventsAfter(0).length, beforeConflict);
});

test("treats reordered resource retries as the same request", () => {
  const engine = makeEngine();
  const first = file("packages/contracts/src/index.ts");
  const second = file("apps/desktop-extension/src/coordination/model.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [first, second]);
  const initial = request(engine, published.intentId, ALEX_LANE, ALEX, [first, second]);
  assert.equal(initial.status, "ok");
  if (initial.status !== "ok") throw new Error("initial request did not grant");

  const reordered = request(engine, published.intentId, ALEX_LANE, ALEX, [second, first]);
  assert.equal(reordered.status, "ok");
  if (reordered.status !== "ok") throw new Error("reordered request was not idempotent");
  assert.deepEqual(
    reordered.value.claims.map((claim) => claim.claimId),
    initial.value.claims.map((claim) => claim.claimId),
  );
  assert.equal(reordered.events.length, 0);
  assert.equal(engine.snapshot().claims.length, 2);
});

test("authorizes pause retries before the idempotent checkpoint fast path", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const pause: PauseInput = {
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  };
  const first = engine.pauseLane(pause);
  assert.equal(first.status, "ok");
  if (first.status !== "ok") throw new Error("pause fixture did not create a checkpoint");

  const wrongActor = engine.pauseLane({ ...pause, actorId: PRIYA });
  assert.equal(wrongActor.status, "rejected");
  if (wrongActor.status === "rejected") assert.equal(wrongActor.code, "lane-actor-mismatch");
  const same = engine.pauseLane(pause);
  assert.equal(same.status, "ok");
  const different = engine.pauseLane({ ...pause, reasonCode: "different-reason" });
  assert.equal(different.status, "conflict");
  if (different.status === "conflict") assert.equal(different.code, "pause-already-recorded");
  assert.equal(engine.snapshot().checkpoints.length, 1);
});

test("binds checkpoint evidence to every claimed resource", () => {
  const engine = makeEngine();
  const first = file("packages/contracts/src/index.ts");
  const second = file("apps/desktop-extension/src/coordination/model.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [first, second]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [first, second]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(first), canonicalResourceKey(second)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");

  const missingEvidence: CoordinationDecision = {
    actorId: REVIEWER,
    checkpointId: paused.value.checkpointId,
    decision: "accepted",
    inspectedKeys: [canonicalResourceKey(first)],
    checks: [{ checkId: "typecheck", result: "passed" }],
    decidedAt: "2026-10-20T10:00:30.000Z",
  };
  assert.equal(engine.decideCheckpoint(missingEvidence).status, "rejected");

  const unrelatedEvidence: CoordinationDecision = {
    ...missingEvidence,
    inspectedKeys: ["file:packages/contracts/package.json", canonicalResourceKey(second)],
  };
  assert.equal(engine.decideCheckpoint(unrelatedEvidence).status, "rejected");
  assert.equal(engine.snapshot().checkpoints[0]?.state, "incomplete");
});

test("requires known active lane state for handoffs and rejects released lanes for new intents", () => {
  const engine = makeEngine();
  const resource = nonPath("config", "build-mode");
  const unknownHandoff: HandoffInput = {
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: REPLACEMENT_LANE,
    actorId: REPLACEMENT,
    claimIds: [],
    resourceKeys: [canonicalResourceKey(resource)],
    decisionCodes: [],
    checks: [],
    unresolvedCodes: [],
  };
  const unknown = engine.publishHandoff(unknownHandoff);
  assert.equal(unknown.status, "rejected");
  if (unknown.status === "rejected") assert.equal(unknown.code, "lane-not-found");

  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  publish(engine, REPLACEMENT_LANE, REPLACEMENT, [resource]);
  const transferred = engine.decideCheckpoint({
    actorId: REPLACEMENT,
    checkpointId: paused.value.checkpointId,
    decision: "transferred",
    inspectedKeys: [],
    checks: [],
    replacementLaneId: REPLACEMENT_LANE,
    decidedAt: "2026-10-20T10:00:30.000Z",
  });
  assert.equal(transferred.status, "ok");
  assert.equal(
    engine.publishHandoff({ ...unknownHandoff, laneId: ALEX_LANE, actorId: ALEX }).status,
    "rejected",
  );
  assert.equal(engine.publishIntent(intent(ALEX_LANE, ALEX, [resource])).status, "rejected");
  const replacementHandoff = engine.publishHandoff({
    ...unknownHandoff,
    laneId: REPLACEMENT_LANE,
    actorId: PRIYA,
  });
  assert.equal(replacementHandoff.status, "rejected");
  if (replacementHandoff.status === "rejected")
    assert.equal(replacementHandoff.code, "lane-actor-mismatch");
});

test("rejects self-transfer without reactivating the paused source lane", () => {
  const engine = makeEngine();
  const resource = nonPath("config", "build-mode");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  const result = engine.decideCheckpoint({
    actorId: REPLACEMENT,
    checkpointId: paused.value.checkpointId,
    decision: "transferred",
    inspectedKeys: [],
    checks: [],
    replacementLaneId: ALEX_LANE,
    decidedAt: "2026-10-20T10:00:30.000Z",
  });
  assert.equal(result.status, "conflict");
  if (result.status === "conflict") assert.equal(result.code, "self-transfer");
  assert.equal(engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state, "paused");
});

test("approves approval claims once and wakes waiting FIFO groups", () => {
  const engine = makeEngine();
  const resource = { ...file("packages/contracts/src/index.ts"), mode: "approval" as const };
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const waiting = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(waiting.status, "waiting");
  const claimId = engine.snapshot().claims[0]?.claimId;
  assert.ok(claimId);
  const first = engine.approveClaim(claimId as ClaimId, ALEX_LANE, REVIEWER);
  assert.equal(first.status, "ok");
  if (first.status !== "ok") throw new Error("approval did not grant");
  assert.equal(first.value.state, "granted");
  assert.equal(engine.snapshot().approvals[0]?.approverId, REVIEWER);
  assert.ok(engine.eventsAfter(0).some((event) => event.type === "claim.approved"));
  const second = engine.approveClaim(claimId as ClaimId, ALEX_LANE, REVIEWER);
  assert.equal(second.status, "ok");
  assert.equal(second.events.length, 0);

  const ordinaryResource = file("apps/desktop-extension/src/coordination/model.ts");
  const ordinaryIntent = publish(engine, PRIYA_LANE, PRIYA, [ordinaryResource]);
  const ordinary = request(engine, ordinaryIntent.intentId, PRIYA_LANE, PRIYA, [ordinaryResource]);
  assert.equal(ordinary.status, "ok");
  const ordinaryClaimId = ordinary.status === "ok" ? ordinary.value.claims[0]?.claimId : undefined;
  assert.ok(ordinaryClaimId);
  const invalidApproval = engine.approveClaim(ordinaryClaimId as ClaimId, PRIYA_LANE, REVIEWER);
  assert.equal(invalidApproval.status, "conflict");
  if (invalidApproval.status === "conflict")
    assert.equal(invalidApproval.code, "claim-not-approval");
});

test("rejects invalid approval retries and ambiguous handoff aliases", () => {
  const engine = makeEngine();
  const approvalResource = {
    ...file("packages/contracts/src/index.ts"),
    mode: "approval" as const,
  };
  const published = publish(engine, ALEX_LANE, ALEX, [approvalResource]);
  assert.equal(
    request(engine, published.intentId, ALEX_LANE, ALEX, [approvalResource]).status,
    "waiting",
  );
  const claimId = engine.snapshot().claims[0]?.claimId;
  assert.ok(claimId);
  assert.equal(
    engine.approveClaim(claimId as ClaimId, ALEX_LANE, "not-a-user" as UserId).status,
    "rejected",
  );
  assert.equal(engine.approveClaim(claimId as ClaimId, ALEX_LANE, REVIEWER).status, "ok");
  assert.equal(engine.approveClaim(claimId as ClaimId, ALEX_LANE, PRIYA).status, "conflict");

  const dependency = nonPath("dependency", "zod");
  const config = nonPath("config", "zod");
  const handoffEngine = makeEngine();
  const handoffIntent = publish(handoffEngine, ALEX_LANE, ALEX, [dependency, config]);
  assert.equal(
    request(handoffEngine, handoffIntent.intentId, ALEX_LANE, ALEX, [dependency, config]).status,
    "ok",
  );
  const handoff: HandoffInput = {
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: [handoffEngine.snapshot().claims[0]?.claimId as ClaimId],
    resourceKeys: ["zod"],
    decisionCodes: [],
    checks: [],
    unresolvedCodes: [],
  };
  assert.equal(handoffEngine.publishHandoff(handoff).status, "rejected");
});

test("returns typed rejection for malformed paused retries", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  assert.equal(
    engine.pauseLane({
      actorId: ALEX,
      laneId: ALEX_LANE,
      reasonCode: "interrupted",
      resourceKeys: [canonicalResourceKey(resource)],
    }).status,
    "ok",
  );
  assert.equal(
    engine.pauseLane({
      actorId: ALEX,
      laneId: ALEX_LANE,
      reasonCode: "interrupted",
      resourceKeys: null,
    } as never).status,
    "rejected",
  );
  assert.equal(engine.publishHandoff({ resourceKeys: null } as never).status, "rejected");
});

test("rejects syntactically invalid actors at mutation boundaries", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  const claimId = claimed.status === "ok" ? claimed.value.claims[0]?.claimId : undefined;
  assert.ok(claimId);
  const invalidRequest = request(engine, published.intentId, ALEX_LANE, "not-a-user" as UserId, [
    resource,
  ]);
  assert.equal(invalidRequest.status, "rejected");
  if (invalidRequest.status === "rejected") assert.equal(invalidRequest.code, "invalid-actor");
  const invalidHandoff = engine.publishHandoff({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: "not-a-user" as UserId,
    claimIds: [claimId as ClaimId],
    resourceKeys: [canonicalResourceKey(resource)],
    decisionCodes: [],
    checks: [],
    unresolvedCodes: [],
  });
  assert.equal(invalidHandoff.status, "rejected");
  if (invalidHandoff.status === "rejected") assert.equal(invalidHandoff.code, "invalid-actor");
});

test("keeps canonical resource identity for checkpoints with duplicate raw keys", () => {
  const engine = makeEngine();
  const dependency = nonPath("dependency", "zod");
  const config = nonPath("config", "zod");
  const published = publish(engine, ALEX_LANE, ALEX, [dependency, config]);
  assert.equal(
    request(engine, published.intentId, ALEX_LANE, ALEX, [dependency, config]).status,
    "ok",
  );
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: ["dependency:zod", "config:zod"],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  assert.deepEqual(paused.value.resourceKeys, ["config:zod", "dependency:zod"]);
});

test("requires a published replacement intent and grants replacement ownership", () => {
  const engine = makeEngine();
  const resource = nonPath("config", "build-mode");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const replacementIntent = publish(engine, REPLACEMENT_LANE, REPLACEMENT, [resource]);
  assert.equal(replacementIntent.laneId, REPLACEMENT_LANE);
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  const transfer = engine.decideCheckpoint({
    actorId: REPLACEMENT,
    checkpointId: paused.value.checkpointId,
    decision: "transferred",
    inspectedKeys: [],
    checks: [],
    replacementLaneId: REPLACEMENT_LANE,
    decidedAt: "2026-10-20T10:00:30.000Z",
  });
  assert.equal(transfer.status, "ok");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === REPLACEMENT_LANE)?.state,
    "granted",
  );
  assert.ok(engine.eventsAfter(0).some((event) => event.type === "claim.transferred"));
});

test("rejects event-id reuse without mutating state or returning a stale event", () => {
  const firstIntentId = "30000000-0000-4000-8000-000000000001";
  const firstEventId = "30000000-0000-4000-8000-000000000002";
  const secondIntentId = "30000000-0000-4000-8000-000000000003";
  const engine = makeEngineWithIds([firstIntentId, firstEventId, secondIntentId, firstEventId]);
  const resource = file("packages/contracts/src/index.ts");
  const first = publish(engine, ALEX_LANE, ALEX, [resource]);
  const before = engine.snapshot();
  const result = engine.publishIntent(intent(PRIYA_LANE, PRIYA, [resource]));
  assert.equal(result.status, "conflict");
  if (result.status === "conflict") assert.equal(result.code, "event-id-already-used");
  assert.deepEqual(engine.snapshot(), before);
  assert.equal(result.events.length, 0);
  assert.deepEqual(
    engine.eventsAfter(0).map((event) => event.eventId),
    [firstEventId],
  );
  assert.equal(first.intentId, firstIntentId);
});

test("validates generated events and protects returned values from mutation", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const intentResult = engine.publishIntent(intent(ALEX_LANE, ALEX, [resource]));
  assert.equal(intentResult.status, "ok");
  if (intentResult.status !== "ok") throw new Error("intent fixture did not publish");
  const claimResult = request(engine, intentResult.value.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimResult.status, "ok");
  if (claimResult.status !== "ok") throw new Error("claim fixture did not grant");
  for (const event of engine.eventsAfter(0))
    assert.equal(coordinationEventSchema.safeParse(event).success, true);

  const returnedIntentResource = intentResult.value.resources[0];
  assert.ok(returnedIntentResource);
  returnedIntentResource.key = "changed";
  const intentEvent = intentResult.events.find((event) => event.type === "intent.published");
  if (intentEvent && intentEvent.type === "intent.published")
    intentEvent.payload.resourceKeys[0] = "changed";
  const returnedClaim = claimResult.value.claims[0];
  assert.ok(returnedClaim);
  returnedClaim.resource.key = "changed";
  const snapshot = engine.snapshot();
  const snapshotClaim = snapshot.claims[0];
  assert.ok(snapshotClaim);
  snapshotClaim.resource.key = "changed";
  assert.equal(engine.snapshot().claims[0]?.resource.key, resource.key);
  assert.equal(
    engine.eventsAfter(0).find((event) => event.type === "intent.published")?.payload
      .resourceKeys[0],
    `file:${resource.key}`,
  );
});

test("private-payload checks safely reject null and primitive inputs", () => {
  const engine = makeEngine();
  assert.doesNotThrow(() => {
    assert.equal(engine.publishIntent(null as never).status, "rejected");
    assert.equal(engine.requestResources(1 as never).status, "rejected");
    assert.equal(engine.publishHandoff("handoff" as never).status, "rejected");
  });
});

test("rejection keeps the marker, hands back a repair handoff, and leaves the lane able to repair", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(engine, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
    anchor: { path: resource.key, line: 12 },
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [resource]);
  assert.equal(
    request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [resource]).status,
    "waiting",
  );

  const rejected = engine.decideCheckpoint({
    actorId: REVIEWER,
    checkpointId: paused.value.checkpointId,
    decision: "rejected",
    inspectedKeys: [canonicalResourceKey(resource)],
    checks: [{ checkId: "typecheck", result: "failed" }],
    decidedAt: "2026-10-20T10:00:30.000Z",
  });
  assert.equal(rejected.status, "ok");

  // The checkpoint stays as the marker and the audit record.
  assert.equal(engine.snapshot().checkpoints[0]?.state, "rejected");
  assert.equal(engine.snapshot().checkpoints[0]?.decision?.actorId, REVIEWER);

  // The lane is not wedged: it keeps the resource and can act again.
  assert.equal(engine.snapshot().lanes.find((lane) => lane.laneId === ALEX_LANE)?.state, "active");
  const alexClaim = engine.snapshot().claims.find((claim) => claim.laneId === ALEX_LANE);
  assert.equal(alexClaim?.state, "granted");

  // The repair handoff says what must be repaired, and it addresses the lane.
  const repair = engine.snapshot().handoffs.at(-1);
  assert.equal(repair?.laneId, ALEX_LANE);
  assert.equal(repair?.actorId, ALEX);
  assert.deepEqual(repair?.decisionCodes, ["repair-required"]);
  assert.deepEqual(repair?.unresolvedCodes, ["connection-interrupted"]);
  assert.ok(engine.eventsAfter(0).some((event) => event.type === "handoff.published"));

  // Alex repairs, hands off, and releases; the waiting lane wakes.
  const claimId = alexClaim?.claimId as ClaimId;
  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [claimId],
      resourceKeys: [canonicalResourceKey(resource)],
      decisionCodes: ["repair-complete"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  assert.equal(engine.releaseClaim(claimId, ALEX_LANE).status, "ok");
  assert.equal(
    engine.snapshot().claims.find((claim) => claim.laneId === PRIYA_LANE)?.state,
    "granted",
  );
});

test("replay reproduces the live projection when two requests share a coarse clock", () => {
  let liveIndex = 0;
  let replayIndex = 20;
  const live = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => "2026-10-20T10:00:00.000Z",
    nextId: () => ids[liveIndex++] ?? "",
  });
  const projection = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => "2026-10-20T10:00:00.000Z",
    nextId: () => ids[replayIndex++] ?? "",
  });
  const first = file("packages/contracts/src/index.ts");
  const second = file("packages/contracts/src/errors.ts");

  const priyaIntent = publish(live, PRIYA_LANE, PRIYA, [second]);
  const priyaClaim = request(live, priyaIntent.intentId, PRIYA_LANE, PRIYA, [second]);
  assert.equal(priyaClaim.status, "ok");
  if (priyaClaim.status !== "ok") throw new Error("priya claim fixture did not grant");

  // One intent, two separate requests, one clock tick for both.
  const alexIntent = publish(live, ALEX_LANE, ALEX, [first, second]);
  assert.equal(request(live, alexIntent.intentId, ALEX_LANE, ALEX, [first]).status, "ok");
  assert.equal(request(live, alexIntent.intentId, ALEX_LANE, ALEX, [second]).status, "waiting");

  const priyaClaimId = priyaClaim.value.claims[0]?.claimId as ClaimId;
  assert.equal(
    live.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: PRIYA_LANE,
      actorId: PRIYA,
      claimIds: [priyaClaimId],
      resourceKeys: [canonicalResourceKey(second)],
      decisionCodes: ["done"],
      checks: [],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  assert.equal(live.releaseClaim(priyaClaimId, PRIYA_LANE).status, "ok");

  const alexSecond = live
    .snapshot()
    .claims.find((claim) => claim.laneId === ALEX_LANE && claim.resource.key === second.key);
  assert.equal(alexSecond?.state, "granted");

  const applied = projection.applyEvents(live.eventsAfter(0));
  assert.equal(applied.status, "ok");
  if (applied.status !== "ok") throw new Error("projection did not apply source events");
  assert.equal(
    projection
      .snapshot()
      .claims.find((claim) => claim.laneId === ALEX_LANE && claim.resource.key === second.key)
      ?.state,
    "granted",
  );
});

test("replay rejects a release whose handoff does not bind the released claim", () => {
  const source = makeEngine();
  const first = file("packages/contracts/src/index.ts");
  const second = file("packages/contracts/src/errors.ts");
  const published = publish(source, ALEX_LANE, ALEX, [first, second]);
  const claimed = request(source, published.intentId, ALEX_LANE, ALEX, [first, second]);
  assert.equal(claimed.status, "ok");
  if (claimed.status !== "ok") throw new Error("claim fixture did not grant");
  const firstClaim = claimed.value.claims.find((claim) => claim.resource.key === first.key);
  const secondClaim = claimed.value.claims.find((claim) => claim.resource.key === second.key);
  assert.ok(firstClaim);
  assert.ok(secondClaim);
  const firstClaimId = firstClaim?.claimId as ClaimId;
  const secondClaimId = secondClaim?.claimId as ClaimId;

  const partial = source.publishHandoff({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: [secondClaimId],
    resourceKeys: [canonicalResourceKey(second)],
    decisionCodes: ["partial"],
    checks: [],
    unresolvedCodes: [],
  });
  assert.equal(partial.status, "ok");
  const full = source.publishHandoff({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: [firstClaimId, secondClaimId],
    resourceKeys: [canonicalResourceKey(first), canonicalResourceKey(second)],
    decisionCodes: ["ready-for-review"],
    checks: [{ checkId: "typecheck", result: "passed" }],
    unresolvedCodes: [],
  });
  assert.equal(full.status, "ok");
  assert.equal(source.releaseClaim(firstClaimId, ALEX_LANE).status, "ok");

  const events = source.eventsAfter(0);
  const tampered = events.map((event) =>
    event.type === "claim.released" && event.payload.handoffId === full.value.handoffId
      ? { ...event, payload: { ...event.payload, handoffId: partial.value.handoffId } }
      : event,
  );
  assert.notDeepEqual(tampered, events);

  const projection = makeEngine();
  const applied = projection.applyEvents(tampered);
  assert.equal(applied.status, "conflict");
  if (applied.status === "conflict") assert.equal(applied.code, "replay-release-handoff-not-bound");
});

test("a replacement lane that already released its claims can still receive a transfer", () => {
  const engine = makeEngine();
  const earlier = nonPath("config", "build-mode");
  const target = file("packages/contracts/src/index.ts");

  const earlierIntent = publish(engine, REPLACEMENT_LANE, REPLACEMENT, [earlier]);
  const earlierClaim = request(engine, earlierIntent.intentId, REPLACEMENT_LANE, REPLACEMENT, [
    earlier,
  ]);
  assert.equal(earlierClaim.status, "ok");
  if (earlierClaim.status !== "ok") throw new Error("earlier claim fixture did not grant");
  const earlierClaimId = earlierClaim.value.claims[0]?.claimId as ClaimId;
  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: REPLACEMENT_LANE,
      actorId: REPLACEMENT,
      claimIds: [earlierClaimId],
      resourceKeys: [canonicalResourceKey(earlier)],
      decisionCodes: ["done"],
      checks: [],
      unresolvedCodes: [],
    }).status,
    "ok",
  );
  assert.equal(engine.releaseClaim(earlierClaimId, REPLACEMENT_LANE).status, "ok");

  const alexIntent = publish(engine, ALEX_LANE, ALEX, [target]);
  assert.equal(request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [target]).status, "ok");
  const paused = engine.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(target)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");

  publish(engine, REPLACEMENT_LANE, REPLACEMENT, [target]);
  const transfer: CoordinationDecision = {
    actorId: REPLACEMENT,
    checkpointId: paused.value.checkpointId,
    decision: "transferred",
    inspectedKeys: [],
    checks: [],
    replacementLaneId: REPLACEMENT_LANE,
    decidedAt: "2026-10-20T10:00:30.000Z",
  };
  const result = engine.decideCheckpoint(transfer);
  assert.equal(result.status, "ok");
  assert.equal(
    engine
      .snapshot()
      .claims.find(
        (claim) => claim.laneId === REPLACEMENT_LANE && claim.resource.key === target.key,
      )?.state,
    "granted",
  );
});

test("replay rejects a paused lane that holds a granted claim", () => {
  const source = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(source, ALEX_LANE, ALEX, [resource]);
  assert.equal(request(source, published.intentId, ALEX_LANE, ALEX, [resource]).status, "ok");
  const paused = source.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(resource)],
  });
  assert.equal(paused.status, "ok");
  const events = source.eventsAfter(0);
  const granted = events.find((event) => event.type === "claim.granted");
  assert.ok(granted);
  if (granted?.type !== "claim.granted") {
    throw new Error("grant event fixture is missing");
  }
  // A forged resume: the claim goes back to granted with no decision behind it.
  const forged = {
    ...granted,
    eventId: "30000000-0000-4000-8000-000000000001" as EventId,
    sequence: (events.at(-1)?.sequence ?? 0) + 1,
  };
  const projection = makeEngine();
  const applied = projection.applyEvents([...events, forged]);
  assert.equal(applied.status, "conflict");
  if (applied.status === "conflict")
    assert.equal(applied.code, "replay-lane-claim-state-inconsistent");
});

test("an interruption does not turn a queued request into a lease", () => {
  const engine = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [contract]);
  assert.equal(request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [contract]).status, "ok");
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [contract]);
  assert.equal(
    request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [contract]).status,
    "waiting",
  );

  // Priya holds no lease: her only claim is queued, so there is nothing to
  // interrupt and nothing to checkpoint.
  const paused = engine.pauseLane({
    actorId: PRIYA,
    laneId: PRIYA_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(contract)],
  });
  assert.equal(paused.status, "rejected");
  if (paused.status === "rejected") assert.equal(paused.code, "no-claims-to-pause");

  const granted = engine.snapshot().claims.filter((claim) => claim.state === "granted");
  assert.equal(granted.length, 1, "the interruption produced a second owner");
  assert.equal(granted[0]?.laneId, ALEX_LANE);
});

test("an interruption cancels the lane's queued requests and keeps its lease", () => {
  const engine = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const model = file("apps/desktop-extension/src/coordination/model.ts");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [contract]);
  assert.equal(request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [contract]).status, "ok");
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [contract, model]);
  const priya = request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [model]);
  assert.equal(priya.status, "ok");
  assert.equal(
    request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [contract]).status,
    "waiting",
  );

  const paused = engine.pauseLane({
    actorId: PRIYA,
    laneId: PRIYA_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(model)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  assert.deepEqual(paused.value.resourceKeys, [canonicalResourceKey(model)]);

  const claims = engine.snapshot().claims;
  assert.equal(
    claims.find((claim) => claim.laneId === PRIYA_LANE && claim.resource.key === contract.key)
      ?.state,
    "released",
    "the queued request became a lease",
  );
  assert.equal(
    claims.find((claim) => claim.laneId === PRIYA_LANE && claim.resource.key === model.key)?.state,
    "paused",
  );
  const granted = claims.filter((claim) => claim.state === "granted");
  assert.equal(granted.length, 1, "the interruption produced a second owner");
  assert.equal(granted[0]?.laneId, ALEX_LANE);
});

test("a repair never grants a lease another lane holds", () => {
  const engine = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const model = file("apps/desktop-extension/src/coordination/model.ts");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, [contract]);
  assert.equal(request(engine, alexIntent.intentId, ALEX_LANE, ALEX, [contract]).status, "ok");
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, [model]);
  assert.equal(request(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, [model]).status, "ok");
  const paused = engine.pauseLane({
    actorId: PRIYA,
    laneId: PRIYA_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(model)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  const repaired = engine.decideCheckpoint({
    actorId: REVIEWER,
    checkpointId: paused.value.checkpointId,
    decision: "unresolved",
    inspectedKeys: [],
    checks: [],
    decidedAt: "2026-10-20T10:00:30.000Z",
  });
  assert.equal(repaired.status, "ok");
  const granted = engine.snapshot().claims.filter((claim) => claim.state === "granted");
  assert.equal(granted.length, 2, "the repair produced a second owner");
});

test("replay rejects an accepted decision that does not cover the checkpoint", () => {
  const source = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const model = file("apps/desktop-extension/src/coordination/model.ts");
  const published = publish(source, ALEX_LANE, ALEX, [contract, model]);
  assert.equal(
    request(source, published.intentId, ALEX_LANE, ALEX, [contract, model]).status,
    "ok",
  );
  const paused = source.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(contract), canonicalResourceKey(model)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  assert.deepEqual(paused.value.resourceKeys, [
    canonicalResourceKey(model),
    canonicalResourceKey(contract),
  ]);
  assert.equal(
    source.decideCheckpoint({
      actorId: REVIEWER,
      checkpointId: paused.value.checkpointId,
      decision: "accepted",
      inspectedKeys: [canonicalResourceKey(contract)],
      checks: [{ checkId: "typecheck", result: "passed" }],
      decidedAt: "2026-10-20T10:00:30.000Z",
    }).status,
    "rejected",
    "the live path accepted a decision that does not cover the checkpoint",
  );
  assert.equal(
    source.decideCheckpoint({
      actorId: REVIEWER,
      checkpointId: paused.value.checkpointId,
      decision: "accepted",
      inspectedKeys: [canonicalResourceKey(contract), canonicalResourceKey(model)],
      checks: [{ checkId: "typecheck", result: "passed" }],
      decidedAt: "2026-10-20T10:00:30.000Z",
    }).status,
    "ok",
  );
  const events = source.eventsAfter(0);
  const tampered = events.map((event) =>
    event.type === "checkpoint.decided"
      ? { ...event, payload: { ...event.payload, inspectedKeys: [canonicalResourceKey(contract)] } }
      : event,
  );
  const projection = makeEngine();
  const applied = projection.applyEvents(tampered);
  assert.equal(applied.status, "conflict");
  if (applied.status === "conflict")
    assert.equal(applied.code, "replay-checkpoint-evidence-mismatch");
});

test("a replayed projection reproduces the live records exactly", () => {
  const source = makeEngine();
  const contract = file("packages/contracts/src/index.ts");
  const model = file("apps/desktop-extension/src/coordination/model.ts");
  const published = publish(source, ALEX_LANE, ALEX, [contract, model]);
  assert.equal(
    request(source, published.intentId, ALEX_LANE, ALEX, [contract, model]).status,
    "ok",
  );
  const held = source.snapshot().claims;
  const handoff = source.publishHandoff({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: held.map((claim) => claim.claimId),
    resourceKeys: [canonicalResourceKey(contract), canonicalResourceKey(model)],
    decisionCodes: ["ready-for-review"],
    checks: [{ checkId: "typecheck", result: "passed" }],
    unresolvedCodes: [],
  });
  assert.equal(handoff.status, "ok");
  const contractClaim = held.find((claim) => claim.resource.key === contract.key);
  assert.ok(contractClaim);
  assert.equal(source.releaseClaim(contractClaim.claimId, ALEX_LANE).status, "ok");
  const paused = source.pauseLane({
    actorId: ALEX,
    laneId: ALEX_LANE,
    reasonCode: "connection-interrupted",
    resourceKeys: [canonicalResourceKey(model)],
  });
  assert.equal(paused.status, "ok");
  if (paused.status !== "ok") throw new Error("pause fixture did not create a checkpoint");
  assert.equal(
    source.decideCheckpoint({
      actorId: REVIEWER,
      checkpointId: paused.value.checkpointId,
      decision: "accepted",
      inspectedKeys: [canonicalResourceKey(model)],
      checks: [{ checkId: "typecheck", result: "passed" }],
      decidedAt: "2026-10-20T10:00:30.000Z",
    }).status,
    "ok",
  );

  const projection = makeEngine();
  assert.equal(projection.applyEvents(source.eventsAfter(0)).status, "ok");
  assert.deepEqual(projection.snapshot().claims, source.snapshot().claims);
  assert.deepEqual(projection.snapshot().handoffs, source.snapshot().handoffs);
  assert.deepEqual(projection.snapshot().checkpoints, source.snapshot().checkpoints);
  assert.deepEqual(projection.snapshot().lanes, source.snapshot().lanes);
});
