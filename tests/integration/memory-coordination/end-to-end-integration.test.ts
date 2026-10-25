import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalResourceKey,
  createCoordinationEngine,
  createRoleMemoryPolicy,
} from "@codehaven/collaboration-domain";
import { buildAgentStartMemoryPackage } from "@codehaven/context-core";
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
  WorkspaceRole,
} from "@codehaven/contracts";
import {
  createMemoryProjection,
  type FreshnessResult,
  type FreshnessState,
} from "@codehaven/memory-core";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const USER = "40000000-0000-4000-8000-000000000003" as UserId;
const AGENT = "40000000-0000-4000-8000-000000000004" as AgentId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000005" as LaneId;
const MEMORY_A = "40000000-0000-4000-8000-000000000006" as MemoryId;
const MEMORY_B = "40000000-0000-4000-8000-000000000007" as MemoryId;
const TIMESTAMP = "2026-10-23T10:00:00.000Z";

const USER_ACTOR: MemoryActorRef = { actorId: USER, kind: "user", ownerUserId: USER };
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

const eventId = (index: number) => `82000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;

const memoryEvent = (input: {
  index: number;
  sequence: number;
  type: "memory.proposed" | "memory.approved" | "memory.superseded";
  memoryId?: MemoryId;
  status?: MemoryStatus;
  statement?: string;
}): MemoryEvent =>
  ({
    eventId: eventId(input.index) as EventId,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: input.sequence,
    schemaVersion: 1,
    type: input.type,
    actorId: AGENT,
    idempotencyKey: `idem-${input.index}`,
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

const freshness = (memoryId: MemoryId, state: FreshnessState = "fresh"): FreshnessResult => ({
  memoryId,
  state,
  reasons: [],
  checkedAt: TIMESTAMP,
});

/**
 * The package one caller would receive, under the REAL authorization rule.
 *
 * `memoryPolicy` used to be `{}`, which reached a role-blind default: the
 * cross-system suite therefore never exercised the rule it was supposed to be
 * proving, and a viewer approving workspace memory passed it. Now the policy is
 * built from an actual workspace role, and the role is a parameter.
 */
const packageFor = (
  items: ReturnType<ReturnType<typeof createMemoryProjection>["snapshot"]>["items"],
  states: readonly FreshnessResult[],
  role: WorkspaceRole = "owner",
  actor: MemoryActorRef = USER_ACTOR,
) =>
  buildAgentStartMemoryPackage({
    actor,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    userPrompt: "continue the workspace decision work",
    memoryPolicy: {
      scopePolicy: createRoleMemoryPolicy({
        actor: { userId: USER, role, workspaceId: WORKSPACE },
      }),
    },
    memoryItems: items,
    freshness: states,
    localIndexHits: [],
  });

const projectionWith = (events: readonly MemoryEvent[]) => {
  const projection = createMemoryProjection({ workspaceId: WORKSPACE });
  const result = projection.applyBatch(events);
  assert.equal(result.status, "ok");
  return projection;
};

test("a viewer receives workspace memory but cannot approve it", () => {
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
    memoryEvent({ index: 1, sequence: 2, type: "memory.approved", status: "approved" }),
  ]);
  const approvedItem = projection.snapshot().items[0];
  assert.ok(approvedItem, "the projection must hold the approved item");

  // Reading is every member's right, so a viewer's package still carries it.
  const viewerPackage = packageFor(projection.snapshot().items, [freshness(MEMORY_A)], "viewer");
  assert.equal(viewerPackage.approvedMemory.length, 1);

  // Settling it is not. This is the assertion the cross-system suite was
  // missing: it passed `memoryPolicy: {}` into a role-blind default, so a
  // viewer approving workspace memory passed every test in the repository.
  const policyFor = (role: WorkspaceRole) =>
    createRoleMemoryPolicy({ actor: { userId: USER, role, workspaceId: WORKSPACE } });

  for (const role of ["viewer", "commenter", "editor"] as const) {
    assert.equal(
      policyFor(role).canApprove(USER_ACTOR, approvedItem),
      false,
      `${role} must not approve workspace memory`,
    );
    assert.equal(policyFor(role).canArchive(USER_ACTOR, approvedItem), false);
  }

  // Only the owner settles shared memory — the workspace action matrix's rule,
  // reached through the memory policy rather than restated in it.
  assert.equal(policyFor("owner").canApprove(USER_ACTOR, approvedItem), true);
});

test("an approved, fresh memory item reaches the agent-start package", () => {
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
    memoryEvent({ index: 1, sequence: 2, type: "memory.approved", status: "approved" }),
  ]);

  const startPackage = packageFor(projection.snapshot().items, [freshness(MEMORY_A)]);

  assert.equal(startPackage.approvedMemory.length, 1);
  assert.equal(startPackage.approvedMemory[0]?.memoryId, MEMORY_A);
  assert.deepEqual(startPackage.excluded, []);
  assert.match(startPackage.promptHash, /^[0-9a-f]{64}$/);
});

test("an unapproved item is withheld with a reason instead of being dropped silently", () => {
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
  ]);

  const startPackage = packageFor(projection.snapshot().items, [freshness(MEMORY_A)]);

  assert.equal(startPackage.approvedMemory.length, 0);
  assert.deepEqual(
    startPackage.excluded.map((entry) => [entry.memoryId, entry.reason]),
    [[MEMORY_A, "not_approved"]],
  );
});

test("a stale anchor withholds an otherwise approved item", () => {
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
    memoryEvent({ index: 1, sequence: 2, type: "memory.approved", status: "approved" }),
  ]);

  const startPackage = packageFor(projection.snapshot().items, [freshness(MEMORY_A, "stale")]);

  assert.equal(startPackage.approvedMemory.length, 0);
  assert.deepEqual(
    startPackage.excluded.map((entry) => [entry.memoryId, entry.reason]),
    [[MEMORY_A, "stale"]],
  );
});

test("a superseded item is withheld from the next session", () => {
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
    memoryEvent({ index: 1, sequence: 2, type: "memory.approved", status: "approved" }),
    memoryEvent({
      index: 2,
      sequence: 3,
      type: "memory.superseded",
      status: "superseded",
      memoryId: MEMORY_A,
    }),
    memoryEvent({
      index: 3,
      sequence: 4,
      type: "memory.proposed",
      memoryId: MEMORY_B,
      statement: "the workspace formats with biome",
    }),
  ]);

  const startPackage = packageFor(projection.snapshot().items, [
    freshness(MEMORY_A),
    freshness(MEMORY_B),
  ]);

  const reasons = new Map(startPackage.excluded.map((entry) => [entry.memoryId, entry.reason]));
  assert.equal(reasons.get(MEMORY_A), "superseded");
  assert.equal(reasons.get(MEMORY_B), "not_approved");
  assert.equal(startPackage.approvedMemory.length, 0);
});

test("a coordinated memory write ends in a prompt package that carries the decision", () => {
  const resource: CoordinationResource = {
    kind: "memory",
    key: MEMORY_A,
    operation: "write",
    mode: "exclusive",
  };

  let tick = 0;
  let nextId = 0;
  const ids = Array.from(
    { length: 40 },
    (_, index) => `92000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  );
  const engine = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => `2026-10-23T10:00:${String(tick++).padStart(2, "0")}.000Z`,
    nextId: () => ids[nextId++] ?? "",
  });

  const intent = engine.publishIntent({
    schemaVersion: 1,
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    laneId: ALEX_LANE,
    actorId: USER,
    providerId: "opencode",
    goal: "record the linting decision",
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

  // The lane writes and approves the memory while it holds the claim.
  const projection = projectionWith([
    memoryEvent({ index: 0, sequence: 1, type: "memory.proposed" }),
    memoryEvent({ index: 1, sequence: 2, type: "memory.approved", status: "approved" }),
  ]);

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

  const startPackage = packageFor(projection.snapshot().items, [freshness(MEMORY_A)]);

  assert.equal(startPackage.approvedMemory.length, 1);
  assert.equal(startPackage.approvedMemory[0]?.memoryId, MEMORY_A);
  assert.equal(
    engine.snapshot().claims.every((entry) => entry.state === "released"),
    true,
  );
});
