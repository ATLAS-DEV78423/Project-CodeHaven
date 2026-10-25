import assert from "node:assert/strict";
import test from "node:test";
import type {
  ClaimId,
  CoordinationEvent,
  CoordinationResource,
  EventId,
  LaneId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createCoordinationBus, createEventCursor, retryDelayMs } from "../src/delivery.ts";
import {
  type CoordinationEngine,
  createCoordinationEngine,
  type HandoffInput,
  type IntentInput,
  type ResourceRequest,
} from "../src/engine.ts";
import { canonicalResourceKey } from "../src/resource-overlap.ts";

const WORKSPACE = "10000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "10000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "10000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "10000000-0000-4000-8000-000000000004" as UserId;
const ALEX_LANE = "10000000-0000-4000-8000-000000000006" as LaneId;
const PRIYA_LANE = "10000000-0000-4000-8000-000000000007" as LaneId;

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

const request = (
  engine: CoordinationEngine,
  intentId: string,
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

/** One lane's ordered log: an intent, its claim request, and its grant. */
const eventLog = (): readonly CoordinationEvent[] => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  return engine.eventsAfter(0);
};

/** Words that must never reach a coordination record from a lane. */
const PRIVATE_WORDS = ["prompt", "transcript", "stdout", "credential", "secret", "source"] as const;

const assertNoPrivateWords = (text: string, what: string): void => {
  for (const word of PRIVATE_WORDS) {
    assert.ok(
      !new RegExp(`\\b${word}\\b`, "i").test(text),
      `${what} must not contain the word "${word}": ${text}`,
    );
  }
};

/**
 * A full coordination run against a real engine. Every engine result — ok,
 * waiting, rejected, or conflict — is published to the bus exactly as the
 * engine returned it; nothing is published that the engine did not return.
 */
const runScenario = (
  engine: CoordinationEngine,
  bus: ReturnType<typeof createCoordinationBus>,
): void => {
  const contract = file("packages/contracts/src/index.ts");
  const model = file("apps/desktop-extension/src/coordination/model.ts");
  const alexIntent = engine.publishIntent(intent(ALEX_LANE, ALEX, [contract, model]));
  bus.publishResult(alexIntent);
  assert.equal(alexIntent.status, "ok");
  if (alexIntent.status !== "ok") return;
  const alexGranted = request(engine, alexIntent.value.intentId, ALEX_LANE, ALEX, [
    contract,
    model,
  ]);
  bus.publishResult(alexGranted);
  assert.equal(alexGranted.status, "ok");
  if (alexGranted.status !== "ok") return;
  const alexClaimIds = alexGranted.value.claims.map((claim) => claim.claimId);

  const priyaIntent = engine.publishIntent(intent(PRIYA_LANE, PRIYA, [contract]));
  bus.publishResult(priyaIntent);
  assert.equal(priyaIntent.status, "ok");
  if (priyaIntent.status !== "ok") return;
  // A waiting result still carries the events the engine appended.
  const priyaWaiting = request(engine, priyaIntent.value.intentId, PRIYA_LANE, PRIYA, [contract]);
  bus.publishResult(priyaWaiting);
  assert.equal(priyaWaiting.status, "waiting");

  // A release without a handoff is refused before any event exists.
  const refused = engine.releaseClaim(alexClaimIds[0] as ClaimId, ALEX_LANE);
  bus.publishResult(refused);
  assert.equal(refused.status, "rejected");
  assert.equal(refused.events.length, 0);

  const handoff: HandoffInput = {
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: ALEX,
    claimIds: alexClaimIds,
    resourceKeys: [canonicalResourceKey(model), canonicalResourceKey(contract)],
    decisionCodes: ["ready-for-review"],
    checks: [{ checkId: "typecheck", result: "passed" }],
    unresolvedCodes: [],
  };
  const publishedHandoff = engine.publishHandoff(handoff);
  bus.publishResult(publishedHandoff);
  assert.equal(publishedHandoff.status, "ok");

  const release = engine.releaseClaim(alexClaimIds[0] as ClaimId, ALEX_LANE);
  bus.publishResult(release);
  assert.equal(release.status, "ok");
};

test("delivers a published batch to every current subscriber in order", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");

  const bus = createCoordinationBus();
  const first: CoordinationEvent[] = [];
  const second: CoordinationEvent[] = [];
  bus.subscribe((events) => first.push(...events));
  bus.subscribe((events) => second.push(...events));
  assert.equal(bus.subscriberCount, 2);

  bus.publishResult(claimed);
  assert.deepEqual(first, [...claimed.events]);
  assert.deepEqual(second, [...claimed.events]);
  const sequences = first.map((event) => event.sequence);
  assert.ok(
    sequences.every((sequence, index) => index === 0 || sequence > (sequences[index - 1] ?? 0)),
  );
});

test("stops delivering to an unsubscribed subscriber and drops the count", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const bus = createCoordinationBus();
  const received: CoordinationEvent[] = [];
  const unsubscribe = bus.subscribe((events) => received.push(...events));
  assert.equal(bus.subscriberCount, 1);

  unsubscribe();
  assert.equal(bus.subscriberCount, 0);

  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  bus.publishResult(claimed);
  assert.equal(received.length, 0);
});

test("delivers nothing to anyone for a rejected or conflict result with empty events", () => {
  const engine = makeEngine();
  const bus = createCoordinationBus();
  let deliveries = 0;
  bus.subscribe(() => {
    deliveries += 1;
  });

  const resource = file("packages/contracts/src/index.ts");
  const rejected = request(engine, ids[0] ?? "", ALEX_LANE, ALEX, [resource]);
  assert.equal(rejected.status, "rejected");
  const conflict = engine.releaseClaim(ids[38] as ClaimId, ALEX_LANE);
  assert.equal(conflict.status, "conflict");

  bus.publishResult(rejected);
  bus.publishResult(conflict);
  assert.equal(deliveries, 0);
});

test("an ok result's events reach every current subscriber exactly once", () => {
  const engine = makeEngine();
  const resource = file("packages/contracts/src/index.ts");
  const published = publish(engine, ALEX_LANE, ALEX, [resource]);
  const bus = createCoordinationBus();
  let calls = 0;
  let delivered = 0;
  bus.subscribe((events) => {
    calls += 1;
    delivered += events.length;
  });

  const claimed = request(engine, published.intentId, ALEX_LANE, ALEX, [resource]);
  assert.equal(claimed.status, "ok");
  bus.publishResult(claimed);
  assert.equal(calls, 1);
  assert.equal(delivered, claimed.events.length);
});

test("publishes only what the engine already appended, so broadcast follows the durable write", () => {
  // Seam 3: the bus fans out only events the engine has already appended
  // (CoordinationResult.events), so "broadcast only after commit" holds by
  // construction — a rolled-back mutation's events never leave the engine.
  const engine = makeEngine();
  const bus = createCoordinationBus();
  const stream: CoordinationEvent[] = [];
  bus.subscribe((events) => stream.push(...events));
  const before = engine.eventsAfter(0).length;

  runScenario(engine, bus);

  assert.ok(engine.eventsAfter(0).length > before);
  assert.deepEqual(stream, [...engine.eventsAfter(0)]);
});

test("a rolled-back mutation never reaches the bus because its events never leave the engine", () => {
  const firstEventId = "30000000-0000-4000-8000-000000000002";
  const engine = makeEngineWithIds([
    "30000000-0000-4000-8000-000000000001",
    firstEventId,
    "30000000-0000-4000-8000-000000000003",
    firstEventId, // event-id reuse rolls the whole mutation back
  ]);
  const resource = file("packages/contracts/src/index.ts");
  const bus = createCoordinationBus();
  const stream: CoordinationEvent[] = [];
  bus.subscribe((events) => stream.push(...events));

  const first = engine.publishIntent(intent(ALEX_LANE, ALEX, [resource]));
  bus.publishResult(first);
  assert.equal(first.status, "ok");
  const before = engine.eventsAfter(0).length;

  const rolledBack = engine.publishIntent(intent(PRIYA_LANE, PRIYA, [resource]));
  bus.publishResult(rolledBack);
  assert.equal(rolledBack.status, "conflict");
  if (rolledBack.status === "conflict") assert.equal(rolledBack.code, "event-id-already-used");
  assert.equal(rolledBack.events.length, 0);
  assert.equal(engine.eventsAfter(0).length, before);
  assert.deepEqual(
    stream.map((event) => event.eventId),
    [firstEventId],
  );
});

test("applies the next expected sequence and advances the cursor", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const [first, second, third] = log;
  assert.ok(first && second && third);
  assert.equal(cursor.sequence, 0);
  assert.equal(cursor.applied, 0);

  const decision = cursor.apply(first);
  assert.equal(decision.status, "applied");
  if (decision.status === "applied") assert.equal(decision.event.eventId, first.eventId);
  assert.equal(cursor.sequence, 1);
  assert.equal(cursor.applied, 1);
  assert.equal(cursor.apply(second).status, "applied");
  assert.equal(cursor.apply(third).status, "applied");
  assert.equal(cursor.sequence, 3);
  assert.equal(cursor.applied, 3);
});

test("reports a duplicate for an already-applied event id", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const [first, second] = log;
  assert.ok(first && second);
  assert.equal(cursor.apply(first).status, "applied");
  assert.equal(cursor.apply(second).status, "applied");

  const duplicate = cursor.apply(first);
  assert.equal(duplicate.status, "duplicate");
  if (duplicate.status === "duplicate") assert.equal(duplicate.event.eventId, first.eventId);
  assert.equal(cursor.sequence, 2);
  assert.equal(cursor.applied, 2);
});

test("reports a gap when the sequence is above the expected one", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const third = log[2];
  assert.ok(third);

  const gap = cursor.apply(third);
  assert.equal(gap.status, "gap");
  if (gap.status === "gap") {
    assert.equal(gap.expected, 1);
    assert.equal(gap.received, 3);
  }
  assert.equal(cursor.sequence, 0);
  assert.equal(cursor.applied, 0);
});

test("reports a delayed event when the sequence is below the expected one with an unseen id", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const [first, second] = log;
  assert.ok(first && second);
  assert.equal(cursor.apply(first).status, "applied");
  assert.equal(cursor.apply(second).status, "applied");

  const late: CoordinationEvent = {
    ...first,
    eventId: "50000000-0000-4000-8000-000000000001" as EventId,
  };
  const delayed = cursor.apply(late);
  assert.equal(delayed.status, "delayed");
  if (delayed.status === "delayed") {
    assert.equal(delayed.expected, 3);
    assert.equal(delayed.received, 1);
  }
  assert.equal(cursor.sequence, 2);
  assert.equal(cursor.applied, 2);
});

test("gap, delayed, and duplicate decisions leave sequence and applied unchanged", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const [first, second, third] = log;
  assert.ok(first && second && third);

  assert.equal(cursor.apply(second).status, "gap");
  assert.equal(cursor.apply(first).status, "applied");
  const late: CoordinationEvent = {
    ...first,
    eventId: "50000000-0000-4000-8000-000000000002" as EventId,
  };
  assert.equal(cursor.apply(late).status, "delayed");
  assert.equal(cursor.apply(third).status, "gap");
  assert.equal(cursor.apply(first).status, "duplicate");
  assert.equal(cursor.sequence, 1);
  assert.equal(cursor.applied, 1);
});

test("re-delivering an entire applied log produces only duplicate decisions", () => {
  const cursor = createEventCursor();
  const log = eventLog();

  const firstPass = log.map((event) => cursor.apply(event));
  assert.ok(firstPass.every((decision) => decision.status === "applied"));
  assert.equal(cursor.applied, log.length);
  assert.equal(cursor.sequence, log.at(-1)?.sequence);

  // No second owner is possible: the cursor refuses to apply any event twice.
  const secondPass = log.map((event) => cursor.apply(event));
  assert.ok(secondPass.every((decision) => decision.status === "duplicate"));
  assert.equal(cursor.applied, log.length);
  assert.equal(cursor.sequence, log.at(-1)?.sequence);
});

test("cursor decisions carry no private words", () => {
  const cursor = createEventCursor();
  const log = eventLog();
  const decisions = [
    ...log.map((event) => cursor.apply(event)),
    ...log.map((event) => cursor.apply(event)),
  ];
  assert.equal(decisions.filter((decision) => decision.status === "duplicate").length, log.length);
  for (const decision of decisions) {
    assertNoPrivateWords(JSON.stringify(decision), `the ${decision.status} decision`);
  }
});

test("backs off exponentially and clamps at five seconds", () => {
  assert.equal(retryDelayMs(0), 100);
  assert.equal(retryDelayMs(1), 200);
  assert.equal(retryDelayMs(2), 400);
  assert.equal(retryDelayMs(5), 3200);
  assert.equal(retryDelayMs(6), 5000);
  assert.equal(retryDelayMs(99), 5000);
});

test("treats a negative attempt as zero and never decreases", () => {
  assert.equal(retryDelayMs(-1), 100);
  assert.equal(retryDelayMs(-100), 100);
  let previous = retryDelayMs(-10);
  for (let attempt = -9; attempt <= 120; attempt += 1) {
    const delay = retryDelayMs(attempt);
    assert.ok(delay >= previous, `retryDelayMs(${attempt}) decreased below ${previous}`);
    previous = delay;
  }
});
