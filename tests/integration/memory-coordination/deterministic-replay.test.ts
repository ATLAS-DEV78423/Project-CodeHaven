import assert from "node:assert/strict";
import test from "node:test";
import { canonicalResourceKey, createCoordinationEngine } from "@codehaven/collaboration-domain";
import type {
  AgentId,
  CoordinationResource,
  EventId,
  LaneId,
  MemoryActorRef,
  MemoryClaimInput,
  MemoryEvent,
  MemoryId,
  MemorySourceRef,
  MemoryStatus,
  SessionId,
  UserId,
  WorkspaceId,
} from "@codehaven/contracts";
import { createMemoryProjection } from "@codehaven/memory-core";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const USER = "40000000-0000-4000-8000-000000000003" as UserId;
const AGENT = "40000000-0000-4000-8000-000000000004" as AgentId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000005" as LaneId;
const MEMORY_A = "40000000-0000-4000-8000-000000000006" as MemoryId;
const MEMORY_B = "40000000-0000-4000-8000-000000000007" as MemoryId;
const TIMESTAMP = "2026-10-23T10:00:00.000Z";

const AGENT_ACTOR: MemoryActorRef = {
  actorId: AGENT,
  kind: "agent",
  ownerUserId: USER,
  laneId: ALEX_LANE,
};

const SOURCE_REF: MemorySourceRef = {
  kind: "user_confirmed",
  refId: "turn-1",
  capturedAt: TIMESTAMP,
};

const CLAIM: MemoryClaimInput = {
  subject: { kind: "workspace", name: "codehaven" },
  predicate: "works_on",
  object: { kind: "resource", name: "biome" },
};

type ContentType = "memory.proposed" | "memory.approved";

const memoryEvent = (input: {
  eventId: string;
  sequence: number;
  type: ContentType;
  memoryId?: MemoryId;
  status?: MemoryStatus;
  statement?: string;
}): MemoryEvent =>
  ({
    eventId: input.eventId as EventId,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: input.sequence,
    schemaVersion: 1,
    type: input.type,
    actorId: AGENT,
    idempotencyKey: `idem-${input.eventId}`,
    occurredAt: TIMESTAMP,
    payload: {
      memoryId: input.memoryId ?? MEMORY_A,
      scope: "workspace_shared",
      status: input.status ?? "proposed",
      kind: "fact",
      statement: input.statement ?? "the workspace lints with biome",
      claims: [CLAIM],
      anchors: [],
      sourceRefs: [SOURCE_REF],
      confidence: 0.8,
      revision: 1,
      actor: AGENT_ACTOR,
      reasonCode: "test-event",
    },
  }) as MemoryEvent;

const eventId = (index: number) =>
  `80000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

const stream = (): MemoryEvent[] => [
  memoryEvent({ eventId: eventId(0), sequence: 1, type: "memory.proposed" }),
  memoryEvent({ eventId: eventId(1), sequence: 2, type: "memory.approved", status: "approved" }),
  memoryEvent({
    eventId: eventId(2),
    sequence: 3,
    type: "memory.proposed",
    memoryId: MEMORY_B,
    statement: "the workspace formats with biome",
  }),
];

test("rebuilding from the same stream reproduces the live memory snapshot", () => {
  const events = stream();
  const live = createMemoryProjection({ workspaceId: WORKSPACE });
  const result = live.applyBatch(events);
  assert.equal(result.status, "ok");

  const rebuilt = createMemoryProjection({ workspaceId: WORKSPACE }).rebuild(events);

  assert.deepEqual(rebuilt, live.snapshot());
  assert.equal(rebuilt.items.length, 2);
  assert.equal(rebuilt.lastEventSequence, 3);
});

test("a memory batch that fails applies nothing", () => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const before = projection.snapshot();

  // The second event skips sequence 2, so the whole batch must be discarded.
  const result = projection.applyBatch([
    memoryEvent({ eventId: eventId(0), sequence: 1, type: "memory.proposed" }),
    memoryEvent({
      eventId: eventId(1),
      sequence: 3,
      type: "memory.proposed",
      memoryId: MEMORY_B,
    }),
  ]);

  assert.equal(result.status, "rejected");
  assert.deepEqual(projection.snapshot(), before);
  assert.equal(projection.eventsAfter(0).length, 0);
});

const makeEngine = () => {
  let tick = 0;
  let nextId = 0;
  const ids = Array.from(
    { length: 40 },
    (_, index) => `91000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  );
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-23T10:00:${String(tick++).padStart(2, "0")}.000Z`,
    nextId: () => ids[nextId++] ?? "",
  });
};

type Engine = ReturnType<typeof makeEngine>;

const resource: CoordinationResource = {
  kind: "memory",
  key: MEMORY_A,
  operation: "write",
  mode: "exclusive",
};

const runScenario = (engine: Engine): void => {
  const intent = engine.publishIntent({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: USER,
    providerId: "opencode",
    goal: "record a workspace decision",
    resources: [resource],
    expectedChecks: ["typecheck"],
  });
  assert.equal(intent.status, "ok");
  if (intent.status !== "ok") throw new Error("intent fixture did not publish");

  const claim = engine.requestResources({
    intentId: intent.value.intentId,
    laneId: ALEX_LANE,
    actorId: USER,
    resources: [resource],
  });
  assert.equal(claim.status, "ok");
  if (claim.status !== "ok") throw new Error("claim fixture did not grant");
  const claimId = claim.value.claims[0]?.claimId;
  assert.ok(claimId);

  assert.equal(
    engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: USER,
      claimIds: [claimId],
      resourceKeys: [canonicalResourceKey(resource)],
      decisionCodes: ["decision-recorded"],
      checks: [{ checkId: "typecheck", result: "passed" }],
      unresolvedCodes: [],
    }).status,
    "ok",
  );

  assert.equal(engine.releaseClaim(claimId, ALEX_LANE).status, "ok");
};

test("coordination events replay into an identical snapshot", () => {
  const source = makeEngine();
  runScenario(source);

  const events = source.eventsAfter(0);
  assert.ok(events.length > 0);

  const replayed = makeEngine();
  assert.equal(replayed.applyEvents(events).status, "ok");
  assert.deepEqual(replayed.snapshot(), source.snapshot());

  // Replaying the same log a second time lands in the same place, which is
  // what makes the durable log sufficient to rebuild state.
  const replayedAgain = makeEngine();
  assert.equal(replayedAgain.applyEvents(events).status, "ok");
  assert.deepEqual(replayedAgain.snapshot(), source.snapshot());
});

test("an independent run of the same scenario produces the same snapshot", () => {
  const first = makeEngine();
  const second = makeEngine();
  runScenario(first);
  runScenario(second);

  assert.deepEqual(first.snapshot(), second.snapshot());
  assert.deepEqual(first.eventsAfter(0), second.eventsAfter(0));
});
