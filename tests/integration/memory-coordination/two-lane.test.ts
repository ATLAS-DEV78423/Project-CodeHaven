import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalResourceKey,
  createCoordinationEngine,
  operationsConflict,
  resourcesOverlap,
} from "@codehaven/collaboration-domain";
import type {
  CoordinationResource,
  IntentId,
  LaneId,
  MemoryId,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "40000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "40000000-0000-4000-8000-000000000004" as UserId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000005" as LaneId;
const PRIYA_LANE = "40000000-0000-4000-8000-000000000006" as LaneId;
const MEMORY = "40000000-0000-4000-8000-000000000007" as MemoryId;
const OTHER_MEMORY = "40000000-0000-4000-8000-000000000008" as MemoryId;

const generatedIds = Array.from(
  { length: 40 },
  (_, index) => `90000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);

const makeEngine = () => {
  let tick = 0;
  let nextId = 0;
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-23T10:00:${String(tick++).padStart(2, "0")}.000Z`,
    nextId: () => generatedIds[nextId++] ?? "",
  });
};

type Engine = ReturnType<typeof makeEngine>;

const memoryResource = (
  memoryId: MemoryId,
  operation: "read" | "write" = "write",
): CoordinationResource => ({
  kind: "memory",
  key: memoryId,
  operation,
  mode: operation === "read" ? "shared" : "exclusive",
});

const publish = (
  engine: Engine,
  laneId: LaneId,
  actorId: UserId,
  resource: CoordinationResource,
) => {
  const result = engine.publishIntent({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId,
    actorId,
    providerId: "opencode",
    goal: "coordinate a memory write",
    resources: [resource],
    expectedChecks: ["typecheck"],
  });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") throw new Error("intent fixture did not publish");
  return result.value;
};

const claim = (
  engine: Engine,
  intentId: IntentId,
  laneId: LaneId,
  actorId: UserId,
  resource: CoordinationResource,
) =>
  engine.requestResources({
    intentId,
    laneId,
    actorId,
    resources: [resource],
  });

test("an exclusive memory write is held by one lane and queues the second", () => {
  const engine = makeEngine();
  const resource = memoryResource(MEMORY);
  const alexIntent = publish(engine, ALEX_LANE, ALEX, resource);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, resource);

  const alex = claim(engine, alexIntent.intentId, ALEX_LANE, ALEX, resource);
  const priya = claim(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, resource);

  assert.equal(alex.status, "ok");
  assert.equal(priya.status, "waiting");
  assert.equal(
    engine.snapshot().claims.find((entry) => entry.laneId === ALEX_LANE)?.state,
    "granted",
  );
  assert.equal(
    engine.snapshot().claims.find((entry) => entry.laneId === PRIYA_LANE)?.state,
    "waiting",
  );
});

test("releasing a memory claim wakes the waiting lane", () => {
  const engine = makeEngine();
  const resource = memoryResource(MEMORY);
  const alexIntent = publish(engine, ALEX_LANE, ALEX, resource);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, resource);

  const alex = claim(engine, alexIntent.intentId, ALEX_LANE, ALEX, resource);
  assert.equal(alex.status, "ok");
  assert.equal(claim(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, resource).status, "waiting");

  const claimId = alex.status === "ok" ? alex.value.claims[0]?.claimId : undefined;
  assert.ok(claimId);

  // A release only wakes the queue once the lane has handed off what it holds.
  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      claimIds: [claimId],
      resourceKeys: [canonicalResourceKey(resource)],
      decisionCodes: ["memory-updated"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );

  assert.equal(engine.releaseClaim(claimId, ALEX_LANE).status, "ok");
  assert.equal(
    engine.snapshot().claims.find((entry) => entry.laneId === PRIYA_LANE)?.state,
    "granted",
  );
  assert.ok(
    engine
      .eventsAfter(0)
      .some((event) => event.type === "claim.granted" && event.payload.laneId === PRIYA_LANE),
  );
});

test("two lanes may read the same memory item concurrently", () => {
  const engine = makeEngine();
  const read = memoryResource(MEMORY, "read");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, read);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, read);

  assert.equal(claim(engine, alexIntent.intentId, ALEX_LANE, ALEX, read).status, "ok");
  assert.equal(claim(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, read).status, "ok");
  assert.equal(engine.snapshot().claims.filter((entry) => entry.state === "granted").length, 2);
});

test("a shared read blocks an exclusive write of the same memory item", () => {
  const engine = makeEngine();
  const read = memoryResource(MEMORY, "read");
  const write = memoryResource(MEMORY, "write");
  const alexIntent = publish(engine, ALEX_LANE, ALEX, read);
  const priyaIntent = publish(engine, PRIYA_LANE, PRIYA, write);

  assert.equal(claim(engine, alexIntent.intentId, ALEX_LANE, ALEX, read).status, "ok");
  assert.equal(claim(engine, priyaIntent.intentId, PRIYA_LANE, PRIYA, write).status, "waiting");
});

test("memory resources overlap only on the same memory id", () => {
  const write = memoryResource(MEMORY);
  const otherWrite = memoryResource(OTHER_MEMORY);
  const read = memoryResource(MEMORY, "read");

  assert.equal(resourcesOverlap(write, write), true);
  assert.equal(resourcesOverlap(write, read), true);
  assert.equal(resourcesOverlap(write, otherWrite), false);

  // A memory key never collides with a path or process that happens to share
  // the same string: only the resource kind decides.
  assert.equal(
    resourcesOverlap(write, { kind: "file", key: MEMORY, operation: "write", mode: "exclusive" }),
    false,
  );

  // Two shared reads of one item do not conflict; a write against a read does.
  assert.equal(operationsConflict(read, memoryResource(MEMORY, "read")), false);
  assert.equal(operationsConflict(read, write), true);
});

test("the canonical key of a memory resource is stable across lanes", () => {
  assert.equal(
    canonicalResourceKey(memoryResource(MEMORY)),
    canonicalResourceKey(memoryResource(MEMORY)),
  );
  assert.notEqual(
    canonicalResourceKey(memoryResource(MEMORY)),
    canonicalResourceKey(memoryResource(OTHER_MEMORY)),
  );
});
