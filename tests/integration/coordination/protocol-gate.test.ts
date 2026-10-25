import assert from "node:assert/strict";
import test from "node:test";
import {
  type CoordinationEngine,
  createCoordinationBus,
  createLaneRegistry,
  createSession,
} from "@codehaven/collaboration-domain";
import type { CoordinationEvent, CoordinationResource, LaneId } from "@codehaven/contracts";
import {
  ALEX,
  ALEX_LANE,
  CHECK,
  CHECK_KEY,
  CONTRACT,
  CONTRACT_KEY,
  FakeLane,
  GIT,
  GIT_KEY,
  MODEL,
  MODEL_KEY,
  makeEngine,
  PRIYA,
  PRIYA_LANE,
  REPLACEMENT,
  REPLACEMENT_LANE,
  SESSION,
  WORKSPACE,
} from "./fake-lane.ts";

const GOAL = "prove the coordinator protocol gate";
const BASE_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const CREATED_AT = "2026-10-23T10:00:00.000Z";
const JOINED_AT = "2026-10-23T10:05:00.000Z";
const STRANGER_LANE = "40000000-0000-4000-8000-00000000000a" as LaneId;

/** A read-only lease on the model file: reading is not writing. */
const MODEL_READ = {
  kind: "file",
  key: "apps/desktop-extension/src/coordination/model.ts",
  operation: "read",
  mode: "exclusive",
} as const satisfies CoordinationResource;

const clock =
  (stamp: string): (() => string) =>
  () =>
    stamp;

/** Three joined lanes over one deterministic engine, registry, and bus. */
const openGate = (engine: CoordinationEngine = makeEngine()) => {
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
      ],
    },
    clock(CREATED_AT),
  );
  if (session.status !== "ok") throw new Error(`the gate session was rejected: ${session.code}`);
  const registry = createLaneRegistry(session.value, clock(JOINED_AT));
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
  alex.join();
  priya.join();
  replacement.join();
  return { engine, registry, bus, alex, priya, replacement };
};

test("act requires a granted claim on the exact resource with a matching operation", () => {
  const { engine, alex, priya } = openGate();
  alex.publishIntent([CONTRACT, CHECK], GOAL);
  priya.publishIntent([CONTRACT, MODEL_READ], GOAL);
  alex.request([CONTRACT, CHECK]);
  const waiting = priya.request([CONTRACT]);
  assert.equal(waiting.status, "waiting");
  priya.request([MODEL_READ]);
  const before = engine.snapshot().lastEventSequence;

  // No claim on the resource at all.
  assert.throws(() => priya.act(GIT_KEY, "publish"), /cannot publish git:session-ref/);
  // A waiting claim is not a lease.
  assert.throws(() => priya.act(CONTRACT_KEY, "write"), /waiting/);
  // A read claim does not authorize a write.
  assert.throws(() => priya.act(MODEL_KEY, "write"), /read/);
  assert.equal(engine.snapshot().lastEventSequence, before);
});

test("act on a granted claim with a matching operation succeeds and emits no event", () => {
  const { engine, alex } = openGate();
  alex.publishIntent([CONTRACT, CHECK], GOAL);
  alex.request([CONTRACT, CHECK]);
  const before = engine.snapshot().lastEventSequence;

  const contract = alex.act(CONTRACT_KEY, "write");
  assert.equal(contract.state, "granted");
  const check = alex.act(CHECK_KEY, "execute");
  assert.equal(check.resource.operation, "execute");
  assert.deepEqual(alex.actions, [
    { resourceKey: CONTRACT_KEY, action: "write" },
    { resourceKey: CHECK_KEY, action: "execute" },
  ]);
  assert.equal(engine.snapshot().lastEventSequence, before);
});

test("publishIntent from a lane that never joined throws lane-not-joined before the engine", () => {
  const { engine, registry, bus } = openGate();
  const stranger = new FakeLane(engine, registry, bus, "Stranger", STRANGER_LANE, REPLACEMENT);
  const before = engine.snapshot().lastEventSequence;

  assert.throws(() => stranger.publishIntent([CONTRACT], GOAL), /lane-not-joined/);
  assert.equal(engine.snapshot().lastEventSequence, before);
  assert.equal(engine.snapshot().lanes.length, 0);
});

test("publishIntent from a lane that left throws lane-left before the engine", () => {
  const { engine, registry, replacement } = openGate();
  replacement.publishIntent([MODEL], GOAL);
  registry.leave(replacement.laneId);
  const before = engine.snapshot().lastEventSequence;

  assert.throws(() => replacement.publishIntent([MODEL], GOAL), /lane-left/);
  assert.equal(engine.snapshot().lastEventSequence, before);
});

test("a refused request delivers nothing while ok and waiting publish their own events", () => {
  const { bus, alex, priya } = openGate();
  alex.publishIntent([CONTRACT, CHECK], GOAL);
  priya.publishIntent([CONTRACT, MODEL], GOAL);
  alex.request([CONTRACT]);

  const delivered: CoordinationEvent[] = [];
  let calls = 0;
  bus.subscribe((events) => {
    calls += 1;
    delivered.push(...events);
  });

  // The intent does not cover the git resource: the engine refuses, the
  // client throws, and the bus delivers nothing.
  assert.throws(() => priya.request([GIT]), /could not request its resources/);
  assert.equal(calls, 0);
  assert.deepEqual(delivered, []);

  const model = priya.request([MODEL]);
  if (model.status !== "ok") throw new Error("Priya's model request was refused");
  assert.equal(calls, 1);
  assert.deepEqual(delivered, [...model.events]);

  const contract = priya.request([CONTRACT]);
  assert.equal(contract.status, "waiting");
  assert.equal(calls, 2);
  assert.deepEqual(delivered, [...model.events, ...contract.events]);
});

test("the gate holds under replay of the full log", () => {
  const { engine, alex, priya } = openGate();
  alex.publishIntent([CONTRACT, CHECK], GOAL);
  priya.publishIntent([CONTRACT, MODEL_READ], GOAL);
  alex.request([CONTRACT, CHECK]);
  priya.request([CONTRACT]);
  priya.request([MODEL_READ]);

  const events = engine.eventsAfter(0);
  assert.ok(events.length > 0);
  const replay = makeEngine();
  assert.equal(replay.applyEvents(events).status, "ok");
  assert.deepEqual(replay.snapshot().claims, engine.snapshot().claims);

  // A client against the replayed engine is gated by the replayed claims.
  const { alex: replayAlex, priya: replayPriya } = openGate(replay);
  assert.throws(() => replayPriya.act(CONTRACT_KEY, "write"), /waiting/);
  assert.throws(() => replayPriya.act(CHECK_KEY, "execute"), /no claim/);
  assert.equal(replayAlex.act(CONTRACT_KEY, "write").state, "granted");
});
