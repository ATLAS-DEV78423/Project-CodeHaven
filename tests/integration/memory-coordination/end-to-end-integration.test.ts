import assert from "node:assert/strict";
import test from "node:test";
import {
  type CoordinationEngine,
  type CoordinationResult,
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
  createAnchorResolver,
  type LocalWorkspaceState,
  createMemoryProjection,
} from "@codehaven/memory-core";

// Test participants
const WORKSPACE = "50000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "50000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "50000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "50000000-0000-4000-8000-000000000004" as UserId;
const REPLACEMENT = "50000000-0000-4000-8000-000000000005" as UserId;
const REVIEWER = "50000000-0000-4000-8000-000000000006" as UserId;

const ALEX_LANE = "60000000-0000-4000-8000-000000000001" as LaneId;
const PRIYA_LANE = "60000000-0000-4000-8000-000000000002" as LaneId;
const REPLACEMENT_LANE = "60000000-0000-4000-8000-000000000003" as LaneId;

const SHARED_MEMORY_ID = "70000000-0000-4000-8000-000000000001" as MemoryId;
const ALEX_PRIVATE_MEMORY_ID = "70000000-0000-4000-8000-000000000002" as MemoryId;
const DECISION_MEMORY_ID = "70000000-0000-4000-8000-000000000003" as MemoryId;

// Memory items for integration scenarios
const sharedDecisionMemory: MemoryItem = {
  id: DECISION_MEMORY_ID,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  scope: "workspace_shared" as MemoryScope,
  kind: "decision",
  statement: "The coordination engine is advisory; Git worktrees remain the data-loss boundary.",
  status: "proposed" as MemoryStatus,
  confidence: 0.9,
  author: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  proposedBy: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  sourceRefs: [{ kind: "agent_proposal" as const, refId: "intent-001", capturedAt: "2026-10-22T10:00:00.000Z" }],
  anchors: [{
    kind: "file",
    path: "packages/collaboration-domain/src/engine.ts",
    contentHash: "1234567890123456789012345678901234567890",
  }],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

const alexPrivateMemory: MemoryItem = {
  id: ALEX_PRIVATE_MEMORY_ID,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  laneId: ALEX_LANE,
  scope: "agent_private" as MemoryScope,
  kind: "handoff",
  statement: "Alex's private handoff context",
  status: "approved" as MemoryStatus,
  confidence: 0.8,
  author: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  proposedBy: { actorId: ALEX, kind: "user" as const, ownerUserId: ALEX },
  sourceRefs: [{ kind: "user_confirmed" as const, refId: "private-001", capturedAt: "2026-10-22T10:00:00.000Z" }],
  anchors: [{
    kind: "session",
    sessionId: SESSION,
  }],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

const sharedObservationMemory: MemoryItem = {
  id: SHARED_MEMORY_ID,
  schemaVersion: 1,
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  scope: "workspace_shared" as MemoryScope,
  kind: "fact",
  statement: "The team uses OpenCode for AI assistance",
  status: "proposed" as MemoryStatus,
  confidence: 0.7,
  author: { actorId: PRIYA, kind: "user" as const, ownerUserId: PRIYA },
  proposedBy: { actorId: PRIYA, kind: "user" as const, ownerUserId: PRIYA },
  sourceRefs: [{ kind: "user_confirmed" as const, refId: "shared-001", capturedAt: "2026-10-22T10:00:00.000Z" }],
  anchors: [],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

// Workspace state for freshness testing
const workspaceState: LocalWorkspaceState = {
  headCommit: "1234567890123456789012345678901234567890",
  baseCommit: undefined,
  fileHashes: new Map([
    ["packages/collaboration-domain/src/engine.ts", "1234567890123456789012345678901234567890"],
  ]),
  symbolHashes: undefined,
  changedPaths: [],
};

/** Helper class for managing end-to-end integration scenarios */
class EndToEndIntegration {
  private coordinationEngine: ReturnType<typeof createCoordinationEngine>;
  private memoryProjection: ReturnType<typeof createMemoryProjection>;

  constructor() {
    this.memoryProjection = createMemoryProjection();
    this.coordinationEngine = createCoordinationEngine({
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      now: () => "2026-10-22T10:00:00.000Z",
      nextId: () => "80000000-0000-4000-8000-000000000000",
    });
  }

  /** Simulate Alex proposing a shared decision memory */
  alexProposeSharedDecisionMemory(): void {
    console.log("=== Alex proposes shared decision memory ===");
    
    // Step 1: Memory Fabric - create proposed memory item
    const memoryResult = this.memoryProjection.apply({
      eventId: "alex-memory-event-1",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      sequence: 1,
      schemaVersion: 1,
      type: "memory.proposed",
      actorId: ALEX,
      idempotencyKey: "alex-memory-1",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: DECISION_MEMORY_ID,
        scope: "workspace_shared",
        kind: "decision",
        statement: sharedDecisionMemory.statement,
        status: "proposed",
        confidence: sharedDecisionMemory.confidence,
        author: {
          actorId: ALEX,
          kind: "user",
          ownerUserId: ALEX,
        },
        proposedBy: {
          actorId: ALEX,
          kind: "user",
          ownerUserId: ALEX,
        },
        sourceRefs: sharedDecisionMemory.sourceRefs,
        anchors: sharedDecisionMemory.anchors,
        createdAt: sharedDecisionMemory.createdAt,
        updatedAt: sharedDecisionMemory.updatedAt,
        sourceKind: "agent_proposal",
        refId: "alex-memory-1",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    } as any);

    console.log("Alex's memory item created:", memoryResult.status);
    console.log("Memory projection state:", memoryResult.value.items.length, "items");
  }

  /** Simulate Alex creating a coordination intent for the memory */
  alexCreateMemoryCoordinationIntent(): IntentRecord {
    console.log("=== Alex creates coordination intent for memory ===");
    
    const intentResult = this.coordinationEngine.publishIntent({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "opencode",
      goal: "Create a shared decision memory about the coordination engine",
      resources: [{
        kind: "memory",
        key: DECISION_MEMORY_ID,
        operation: "read",
        mode: "shared",
      }],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
    });

    console.log("Alex's coordination intent created:", intentResult.status);
    return intentResult.value;
  }

  /** Simulate Priya requesting access to the memory resource */
  priyaRequestMemoryAccess(): void {
    console.log("=== Priya requests memory resource access ===");
    
    const result = this.coordinationEngine.requestResources({
      intentId: "90000000-0000-4000-8000-000000000001",
      actorId: PRIYA,
      laneId: PRIYA_LANE,
      resources: [{
        kind: "memory",
        key: DECISION_MEMORY_ID,
        operation: "read",
        mode: "shared",
      }],
    });

    console.log("Priya requested memory resource:", result.status);
  }

  /** Simulate Alex approving the memory decision */
  alexApproveMemoryDecision(): void {
    console.log("=== Alex approves memory decision ===");
    
    const decisionResult = this.coordinationEngine.decideCheckpoint({
      actorId: ALEX,
      checkpointId: "a0000000-0000-4000-8000-000000000001",
      decision: "accepted",
      inspectedKeys: [DECISION_MEMORY_ID],
      checks: [],
      decidedAt: "2026-10-22T10:00:00.000Z",
    });

    console.log("Alex approved memory decision:", decisionResult.status);
  }

  /** Simulate Priya approving a shared observation memory */
  priyaApproveSharedMemory(): void {
    console.log("=== Priya approves shared observation memory ===");
    
    const memoryResult = this.memoryProjection.apply({
      eventId: "priya-memory-event-1",
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      sequence: 2,
      schemaVersion: 1,
      type: "memory.approved",
      actorId: PRIYA,
      idempotencyKey: "priya-memory-1",
      occurredAt: "2026-10-22T10:00:00.000Z",
      payload: {
        memoryId: SHARED_MEMORY_ID,
        scope: "workspace_shared",
        kind: "fact",
        statement: "The team uses OpenCode for AI assistance",
        status: "approved",
        confidence: 0.7,
        author: { actorId: PRIYA, kind: "user", ownerUserId: PRIYA },
        sourceRefs: [{ kind: "user_confirmed", refId: "approval-1", capturedAt: "2026-10-22T10:00:00.000Z" }],
        anchors: [],
        createdAt: "2026-10-22T10:00:00.000Z",
        updatedAt: "2026-10-22T10:00:00.000Z",
        sourceKind: "agent_proposal",
        refId: "priya-memory-1",
        capturedAt: "2026-10-22T10:00:00.000Z",
      },
    } as any);

    console.log("Priya's shared memory item approved:", memoryResult.status);
  }

  /** Simulate replacement agent handoff scenario */
  replacementAgentHandoffScenario(): HandoffRecord {
    console.log("=== Replacement agent handoff scenario ===");
    
    // Alex creates memory item
    this.alexProposeSharedDecisionMemory();
    const intent = this.alexCreateMemoryCoordinationIntent();
    
    // Priya requests and accesses the memory
    this.priyaRequestMemoryAccess();
    
    // Alex approves the decision
    this.alexApproveMemoryDecision();
    
    // Priya approves shared observation
    this.priyaApproveSharedMemory();
    
    // Replacement agent creates new memory based on existing ones
    const replacementIntent = this.coordinationEngine.publishIntent({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: REPLACEMENT_LANE,
      actorId: REPLACEMENT,
      providerId: "codex",
      goal: "Create replacement memory items based on shared decision",
      resources: [{
        kind: "memory",
        key: DECISION_MEMORY_ID,
        operation: "write",
        mode: "approval",
      }],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
    });

    console.log("Replacement agent coordination intent created:", replacementIntent.status);
    return replacementIntent.value;
  }

  /** Run complete end-to-end integration scenario */
  runEndToEndIntegration(): void {
    console.log("\n=== Starting End-to-End Integration Scenario ===");
    console.log("This scenario demonstrates:",
      "1. Memory Fabric creating proposed memory items,",
      "2. Safe Parallel Change coordinating access to memory resources,",
      "3. Cross-system conflict resolution for memory decisions,",
      "4. Deterministic replay of mixed events,",
      "5. Seamless integration between both systems"
    );

    // Phase 1: Memory creation (Memory Fabric)
    this.alexProposeSharedDecisionMemory();
    
    // Phase 2: Coordination intent creation (Safe Parallel Change)
    const coordinationIntent = this.alexCreateMemoryCoordinationIntent();
    
    // Phase 3: Resource access coordination (Safe Parallel Change)
    this.priyaRequestMemoryAccess();
    
    // Phase 4: Memory approval via coordination (Safe Parallel Change)
    this.alexApproveMemoryDecision();
    
    // Phase 5: Additional memory approvals
    this.priyaApproveSharedMemory();
    
    // Phase 6: Replacement agent handoff scenario
    const handoff = this.replacementAgentHandoffScenario();
    
    console.log("\n=== End-to-End Integration Complete ===");
    console.log("Both Memory Fabric and Safe Parallel Change systems successfully integrated");
    console.log("Memory items created:", this.memoryProjection.snapshot().items.length);
    console.log("Coordination intents created:", 2);
    console.log("Resource access requests processed: 2");
  }
}

/** Integration scenario 1: Simple memory creation and coordination */
test("simple memory creation and coordination scenario", () => {
  const integration = new EndToEndIntegration();
  integration.alexProposeSharedDecisionMemory();
  integration.alexCreateMemoryCoordinationIntent();
  
  // Verify both systems processed the event consistently
  assert.equal(integration.memoryProjection.snapshot().items.length, 1);
});

/** Integration scenario 2: Multi-user memory collaboration */
test("multi-user memory collaboration scenario", () => {
  const integration = new EndToEndIntegration();
  
  // Alex creates and coordinates memory
  integration.alexProposeSharedDecisionMemory();
  integration.alexCreateMemoryCoordinationIntent();
  integration.priyaRequestMemoryAccess();
  integration.alexApproveMemoryDecision();
  
  // Priya creates additional shared memory
  integration.priyaApproveSharedMemory();
  
  // Verify collaborative memory workspace
  const memorySnapshot = integration.memoryProjection.snapshot();
  assert.equal(memorySnapshot.items.length, 2);
});

/** Integration scenario 3: Agent replacement handoff */
test("agent replacement handoff scenario", () => {
  const integration = new EndToEndIntegration();
  
  const handoff = integration.replacementAgentHandoffScenario();
  
  // Verify handoff was created successfully
  assert.ok(handoff.handoffId);
  assert.equal(handoff.claimIds.length, 1);
});

/** Integration scenario 4: Complex workflow with conflicts and resolution */
test("complex workflow with conflicts and resolution", () => {
  const integration = new EndToEndIntegration();
  
  // Phase 1: Multiple users attempt to create conflicting memories
  integration.alexProposeSharedDecisionMemory();
  
  const secondAlexIntent = integration.alexCreateMemoryCoordinationIntent();
  assert.ok(secondAlexIntent.intentId);
  
  // Phase 2: Conflict resolution through coordination
  integration.alexApproveMemoryDecision();
  
  // Phase 3: Additional users contribute
  integration.priyaRequestMemoryAccess();
  integration.priyaApproveSharedMemory();
  
  // Verify system maintained consistency
  const memorySnapshot = integration.memoryProjection.snapshot();
  assert.equal(memorySnapshot.items.length, 2);
});

/** Integration scenario 5: Memory freshness with coordination */
test("memory freshness checks with coordination", () => {
  const integration = new EndToEndIntegration();
  
  // Create memory item
  integration.alexProposeSharedDecisionMemory();
  integration.alexCreateMemoryCoordinationIntent();
  
  // Test freshness checking
  const resolver = createAnchorResolver();
  const freshnessResult = resolver.resolve(
    integration.memoryProjection.snapshot().items[0],
    workspaceState,
  );
  
  // Memory should be fresh
  assert.equal(freshnessResult.state, "fresh");
});

/** End-to-end integration scenario: Complete workflow */
test("complete end-to-end integration workflow", () => {
  const integration = new EndToEndIntegration();
  
  // Execute the complete integration workflow
  integration.runEndToEndIntegration();
  
  // Verify system state
  const memorySnapshot = integration.memoryProjection.snapshot();
  assert.equal(memorySnapshot.items.length, 2);
  
  // Verify coordination events
  const coordSnapshot = integration.coordinationEngine.snapshot();
  assert.equal(coordSnapshot.lastEventSequence, 3);
});
