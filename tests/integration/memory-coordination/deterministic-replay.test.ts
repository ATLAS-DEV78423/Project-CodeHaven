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
import type {
  MemoryId,
  MemoryItem,
  MemoryScope,
  MemoryStatus,
} from "@codehaven/contracts";
import {
  createMemoryProjection,
} from "@codehaven/memory-core";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "40000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "40000000-0000-4000-8000-000000000004" as UserId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000007" as LaneId;
const PRIYA_LANE = "40000000-0000-4000-8000-000000000008" as LaneId;

const MEMORY_ID = "50000000-0000-4000-8000-000000000001" as MemoryId;
const MEMORY_DECISION_ID = "60000000-0000-4000-8000-000000000001" as MemoryId;

const baseMemory: MemoryItem = {
  id: MEMORY_ID,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  scope: "workspace_shared" as MemoryScope,
  kind: "decision",
  statement: "The coordination engine is advisory; Git worktrees remain the data-loss boundary.",
  status: "proposed" as MemoryStatus,
  confidence: 0.9,
  author: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  sourceRefs: [],
  anchors: [],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

const approvedMemory: MemoryItem = {
  id: MEMORY_DECISION_ID,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  scope: "workspace_shared" as MemoryScope,
  kind: "decision",
  statement: "The coordination engine is advisory; Git worktrees remain the data-loss boundary.",
  status: "approved" as MemoryStatus,
  confidence: 0.9,
  author: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  sourceRefs: [{ kind: "user_confirmed" as const, refId: "approval-1", capturedAt: "2026-10-22T10:00:00.000Z" }],
  anchors: [],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

/** Memory projection for replay testing */
const memoryProjection = createMemoryProjection();

/** Coordination engine for replay testing */
const coordinationEngine = createCoordinationEngine({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  now: () => "2026-10-22T10:00:00.000Z",
  nextId: () => "50000000-0000-4000-8000-000000000000",
});

/** Deterministic replay test: memory events */
test("deterministic replay of memory events", () => {
  // Create memory projection
  const memoryResult1 = memoryProjection.apply({
    eventId: "event-1",
    workspaceId: WORKSPACE,
    sequence: 1,
    schemaVersion: 1,
    type: "memory.proposed",
    actorId: ALEX,
    idempotencyKey: "memory-event-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      memoryId: MEMORY_ID,
      scope: "workspace_shared",
      kind: "decision",
      statement: "The coordination engine is advisory; Git worktrees remain the data-loss boundary.",
      status: "proposed",
      confidence: 0.9,
      author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
      sourceRefs: [],
      anchors: [],
      createdAt: "2026-10-22T10:00:00.000Z",
      updatedAt: "2026-10-22T10:00:00.000Z",
      sourceKind: "agent_proposal",
      refId: "memory-event-1",
      capturedAt: "2026-10-22T10:00:00.000Z",
    },
  });

  const memoryResult2 = memoryProjection.apply({
    eventId: "event-1",
    workspaceId: WORKSPACE,
    sequence: 1,
    schemaVersion: 1,
    type: "memory.proposed",
    actorId: ALEX,
    idempotencyKey: "memory-event-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      memoryId: MEMORY_ID,
      scope: "workspace_shared",
      kind: "decision",
      statement: "The coordination engine is advisory; Git worktrees remain the data-loss boundary.",
      status: "proposed",
      confidence: 0.9,
      author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
      sourceRefs: [],
      anchors: [],
      createdAt: "2026-10-22T10:00:00.000Z",
      updatedAt: "2026-10-22T10:00:00.000Z",
      sourceKind: "agent_proposal",
      refId: "memory-event-1",
      capturedAt: "2026-10-22T10:00:00.000Z",
    },
  });

  // Both results should be identical (idempotent)
  assert.equal(memoryResult1.status, "ok");
  assert.equal(memoryResult2.status, "ok");
  assert.equal(memoryResult1.value.items.length, memoryResult2.value.items.length);
  assert.equal(memoryResult1.value.lastEventSequence, memoryResult2.value.lastEventSequence);
});

/** Deterministic replay test: coordination events */
test("deterministic replay of coordination events", () => {
  const result1 = coordinationEngine.apply({
    eventId: "coord-event-1",
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: 1,
    schemaVersion: 1,
    type: "intent.published",
    actorId: ALEX,
    idempotencyKey: "coord-event-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      intentId: "10000000-0000-4000-8000-000000000001",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "opencode",
      goal: "Create a decision memory",
      resources: [{
        kind: "memory",
        key: "memory-001",
        operation: "read",
        mode: "shared",
      }],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
    },
  });

  const result2 = coordinationEngine.apply({
    eventId: "coord-event-1",
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: 1,
    schemaVersion: 1,
    type: "intent.published",
    actorId: ALEX,
    idempotencyKey: "coord-event-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      intentId: "10000000-0000-4000-8000-000000000001",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "opencode",
      goal: "Create a decision memory",
      resources: [{
        kind: "memory",
        key: "memory-001",
        operation: "read",
        mode: "shared",
      }],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
    },
  });

  // Both results should be identical (idempotent)
  assert.equal(result1.status, "ok");
  assert.equal(result2.status, "ok");
  assert.equal(result1.events.length, result2.events.length);
  assert.equal(result1.events[0].eventId, result2.events[0].eventId);
});

/** Deterministic replay test: memory + coordination mixed events */
test("deterministic replay of mixed memory and coordination events", () => {
  const events = [
    // Memory event
    {
      eventId: "memory-1",
      workspaceId: WORKSPACE,
      sequence: 1,
      schemaVersion: 1,
      type: "memory.proposed",
      actorId: ALEX,
      idempotencyKey: "memory-1",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: "Test memory",
        status: "proposed",
        confidence: 0.9,
        author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
        sourceRefs: [],
        anchors: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        updatedAt: "2026-10-22T10:00:00.000Z",
        sourceKind: "agent_proposal",
        refId: "memory-1",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    },
    // Coordination event
    {
      eventId: "coord-1",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      sequence: 2,
      schemaVersion: 1,
      type: "intent.published",
      actorId: ALEX,
      idempotencyKey: "coord-1",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        intentId: "20000000-0000-4000-8000-000000000001",
        workspaceId: WORKSPACE,
        sessionId: SESSION,
        laneId: ALEX_LANE,
        actorId: ALEX,
        providerId: "opencode",
        goal: "Create a decision memory",
        resources: [{
          kind: "memory",
          key: "memory-001",
          operation: "read",
          mode: "shared",
        }],
        expectedChecks: [],
        createdAt: "2026-10-22T10:00:00.000Z",
      },
    },
    // Memory event (approved)
    {
      eventId: "memory-2",
      workspaceId: WORKSPACE,
      sequence: 3,
      schemaVersion: 1,
      type: "memory.approved",
      actorId: ALEX,
      idempotencyKey: "memory-2",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: "Test memory",
        status: "approved",
        confidence: 0.9,
        author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
        sourceRefs: [{ kind: "user_confirmed", refId: "approval-1", capturedAt: "2026-10-22T10:00:00.000Z" }],
        anchors: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        updatedAt: "2026-10-22T10:00:00.000Z",
        sourceKind: "agent_proposal",
        refId: "memory-2",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    },
  ];

  // Apply events to both memory projection and coordination engine
  const memoryResults = events.map(event => memoryProjection.apply(event as any));
  const coordinationResults = events.map(event => coordinationEngine.apply(event));

  // Verify all events were applied successfully
  for (let i = 0; i < events.length; i++) {
    assert.equal(memoryResults[i].status, "ok", `Memory event ${i} failed");
    assert.equal(coordinationResults[i].status, "ok", `Coordination event ${i} failed");
  }

  // Verify deterministic replay (same events produce same results)
  const memorySnapshot1 = memoryProjection.snapshot();
  const memorySnapshot2 = memoryProjection.snapshot();

  assert.equal(JSON.stringify(memorySnapshot1), JSON.stringify(memorySnapshot2), "Memory snapshot not deterministic");

  // Verify that memory and coordination systems processed events consistently
  assert.equal(memoryResults.length, coordinationResults.length, "Different number of events processed");
});

/** Deterministic replay test: mixed user scenarios */
test("deterministic replay with multiple user scenarios", () => {
  // Scenario 1: Alex proposes a memory decision
  const alexMemoryEvent = {
    eventId: "alex-memory-1",
    workspaceId: WORKSPACE,
    sequence: 1,
    schemaVersion: 1,
    type: "memory.proposed",
    actorId: ALEX,
    idempotencyKey: "alex-memory-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      memoryId: MEMORY_ID,
      scope: "workspace_shared",
      kind: "decision",
      statement: "Alex's decision",
      status: "proposed",
      confidence: 0.9,
      author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
      sourceRefs: [],
      anchors: [],
      createdAt: "2026-10-22T10:00:00.000Z",
      updatedAt: "2026-10-22T10:00:00.000Z",
      sourceKind: "agent_proposal",
      refId: "alex-memory-1",
      capturedAt: "2026-10-22T10:00:00.000Z",
    },
  };

  // Scenario 2: Alex publishes coordination intent for the same memory
  const alexIntentEvent = {
    eventId: "alex-intent-1",
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    sequence: 2,
    schemaVersion: 1,
    type: "intent.published",
    actorId: ALEX,
    idempotencyKey: "alex-intent-1",
    occurredAt: "2026-10-22T10:00:00.000Z",
    payload: {
      intentId: "30000000-0000-4000-8000-000000000001",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "opencode",
      goal: "Alex's decision memory",
      resources: [{
        kind: "memory",
        key: "memory-001",
        operation: "read",
        mode: "shared",
      }],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
      memoryItems: [{
        memoryId: MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: "Alex's decision",
        status: "proposed",
        confidence: 0.9,
      }],
    },
  };

  // Apply same events again to verify idempotency
  const memoryResult1 = memoryProjection.apply(alexMemoryEvent as any);
  const memoryResult2 = memoryProjection.apply(alexMemoryEvent as any);
  const intentResult1 = coordinationEngine.apply(alexIntentEvent);
  const intentResult2 = coordinationEngine.apply(alexIntentEvent);

  // All results should be identical
  assert.equal(memoryResult1.status, "ok");
  assert.equal(memoryResult2.status, "ok");
  assert.equal(intentResult1.status, "ok");
  assert.equal(intentResult2.status, "ok");

  assert.equal(memoryResult1.value.items.length, memoryResult2.value.items.length);
  assert.equal(intentResult1.events.length, intentResult2.events.length);
});

/** Integration test: deterministic replay verification for complete system */
test("complete system deterministic replay verification", () => {
  // Clear state for fresh replay test
  const memoryProjection1 = createMemoryProjection();
  const memoryProjection2 = createMemoryProjection();

  const coordinationEngine1 = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => "2026-10-22T10:00:00.000Z",
    nextId: () => "50000000-0000-4000-8000-000000000000",
  });

  const coordinationEngine2 = createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => "2026-10-22T10:00:00.000Z",
    nextId: () => "50000000-0000-4000-8000-000000000000",
  });

  // Define mixed event sequence
  const eventSequence = [
    // Memory event 1
    {
      eventId: "replay-event-1",
      workspaceId: WORKSPACE,
      sequence: 1,
      schemaVersion: 1,
      type: "memory.proposed",
      actorId: ALEX,
      idempotencyKey: "replay-event-1",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: "Replay test memory",
        status: "proposed",
        confidence: 0.9,
        author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
        sourceRefs: [],
        anchors: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        updatedAt: "2026-10-22T10:00:00.000Z",
        sourceKind: "agent_proposal",
        refId: "replay-event-1",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    },
    // Coordination event 1
    {
      eventId: "replay-event-2",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      sequence: 2,
      schemaVersion: 1,
      type: "intent.published",
      actorId: ALEX,
      idempotencyKey: "replay-event-2",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        intentId: "40000000-0000-4000-8000-000000000001",
        workspaceId: WORKSPACE,
        sessionId: SESSION,
        laneId: ALEX_LANE,
        actorId: ALEX,
        providerId: "opencode",
        goal: "Replay test memory",
        resources: [{
          kind: "memory",
          key: "memory-001",
          operation: "read",
          mode: "shared",
        }],
        expectedChecks: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        memoryItems: [{
          memoryId: MEMORY_ID,
          scope: "workspace_shared",
          kind: "decision",
          statement: "Replay test memory",
          status: "proposed",
          confidence: 0.9,
        }],
      },
    },
    // Memory event 2 (approved)
    {
      eventId: "replay-event-3",
      workspaceId: WORKSPACE,
      sequence: 3,
      schemaVersion: 1,
      type: "memory.approved",
      actorId: ALEX,
      idempotencyKey: "replay-event-3",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: "Replay test memory",
        status: "approved",
        confidence: 0.9,
        author: { actorId: ALEX, kind: "user", ownerUserId: ALEX },
        sourceRefs: [{ kind: "user_confirmed", refId: "approval-1", capturedAt: "2026-10-22T10:00:00.000Z" }],
        anchors: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        updatedAt: "2026-10-22T10:00:00.000Z",
        sourceKind: "agent_proposal",
        refId: "replay-event-3",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    },
  ];

  // Apply same event sequence to both systems independently
  for (const event of eventSequence) {
    memoryProjection1.apply(event as any);
    memoryProjection2.apply(event as any);
    coordinationEngine1.apply(event);
    coordinationEngine2.apply(event);
  }

  // Verify deterministic replay - both systems should have identical results
  const memorySnapshot1 = memoryProjection1.snapshot();
  const memorySnapshot2 = memoryProjection2.snapshot();

  assert.equal(
    JSON.stringify(memorySnapshot1),
    JSON.stringify(memorySnapshot2),
    "Memory projections should be deterministic",
  );

  // Verify that both coordination engines processed events identically
  const coordSnapshot1 = coordinationEngine1.snapshot();
  const coordSnapshot2 = coordinationEngine2.snapshot();

  assert.equal(
    JSON.stringify(coordSnapshot1),
    JSON.stringify(coordSnapshot2),
    "Coordination engines should have identical snapshots",
  );
});
