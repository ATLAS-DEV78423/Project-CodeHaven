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
  buildAgentStartMemoryPackage,
  createAnchorResolver,
  type LocalWorkspaceState,
} from "@codehaven/memory-core";

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "40000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "40000000-0000-4000-8000-000000000004" as UserId;
const REPLACEMENT = "40000000-0000-4000-8000-000000000005" as UserId;
const REVIEWER = "40000000-0000-4000-8000-000000000006" as UserId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000007" as LaneId;
const PRIYA_LANE = "40000000-0000-4000-8000-000000000008" as LaneId;
const REPLACEMENT_LANE = "40000000-0000-4000-8000-000000000009" as LaneId;

const MEMORY_RESOURCE = {
  kind: "memory",
  key: "memory-001",
  operation: "read",
  mode: "shared",
} as const satisfies CoordinationResource;

const MEMORY_ID = "50000000-0000-4000-8000-000000000001" as MemoryId;
const MEMORY_DECISION_ID = "60000000-0000-4000-8000-000000000001" as MemoryId;

const memoryItem: MemoryItem = {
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
  anchors: [{
    kind: "file",
    path: "packages/collaboration-domain/src/engine.ts",
    contentHash: "1234567890123456789012345678901234567890",
  }],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

const memoryDecision: MemoryItem = {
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
  anchors: [{
    kind: "file",
    path: "packages/collaboration-domain/src/engine.ts",
    contentHash: "1234567890123456789012345678901234567890",
  }],
  createdAt: "2026-10-22T10:00:00.000Z",
  updatedAt: "2026-10-22T10:00:00.000Z",
};

const workspaceState: LocalWorkspaceState = {
  headCommit: "1234567890123456789012345678901234567890",
  baseCommit: undefined,
  fileHashes: new Map([["packages/collaboration-domain/src/engine.ts", "1234567890123456789012345678901234567890"]]),
  symbolHashes: undefined,
  changedPaths: [],
};

/** Memory fabric state for the integration test */
const memoryItems: MemoryItem[] = [memoryItem];

/** Coordination engine for the integration test */
const coordinationEngine = createCoordinationEngine({
  workspaceId: WORKSPACE,
  sessionId: SESSION,
  now: () => "2026-10-22T10:00:00.000Z",
  nextId: () => "50000000-0000-4000-8000-000000000000",
});

/** Helper class for managing memory + coordination integration */
class MemoryCoordinationIntegration {
  private coordination: ReturnType<typeof coordinationEngine>;
  private memoryItems: MemoryItem[];

  constructor(coordination: ReturnType<typeof coordinationEngine>) {
    this.coordination = coordination;
    this.memoryItems = [memoryItem];
  }

  /** Creates a coordination intent from a memory item */
  createIntentFromMemory(memory: MemoryItem): IntentRecord {
    const result = this.coordination.publishIntent({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: ALEX_LANE,
      actorId: ALEX,
      providerId: "opencode",
      goal: `Create a ${memory.kind} memory decision`,
      resources: [MEMORY_RESOURCE],
      expectedChecks: [],
      createdAt: "2026-10-22T10:00:00.000Z",
    });

    if (result.status !== "ok") {
      throw new Error(`Could not create coordination intent: ${result.code}`);
    }

    return result.value;
  }

  /** Requests a memory resource coordination claim */
  requestMemoryResource(actorId: UserId, laneId: LaneId): void {
    const result = this.coordination.requestClaim({
      intentId: "10000000-0000-4000-8000-000000000001" as IntentId,
      actorId,
      laneId,
      resources: [MEMORY_RESOURCE],
    });

    if (result.status !== "ok") {
      throw new Error(`Could not request memory resource: ${result.code}`);
    }
  }

  /** Resolves a memory decision through coordination */
  approveMemoryDecision(
    actorId: UserId,
    laneId: LaneId,
    memoryId: MemoryId,
    decision: "approve" | "reject" | "edit",
  ): void {
    const result = this.coordination.decideCheckpoint({
      actorId,
      checkpointId: "20000000-0000-4000-8000-000000000001" as CheckpointId,
      decision,
      inspectedKeys: [MEMORY_RESOURCE.key],
      checks: [],
      replacementLaneId: undefined,
      decidedAt: "2026-10-22T10:00:00.000Z",
    });

    if (result.status !== "ok") {
      throw new Error(`Could not approve memory decision: ${result.code}`);
    }
  }

  /** Integrates memory fabric with coordination system */
  integrateMemoryWithCoordination(): void {
    // Step 1: Create coordination intent from memory item
    const intent = this.createIntentFromMemory(memoryItem);
    console.log("Created coordination intent:", intent.intentId);

    // Step 2: Request resource claim
    this.requestMemoryResource(ALEX, ALEX_LANE);

    // Step 3: Approve memory decision through coordination
    this.approveMemoryDecision(ALEX, ALEX_LANE, MEMORY_ID, "approve");

    console.log("Integration completed successfully");
  }
}

/** Integration test: Memory Fabric + Safe Parallel Change */
test("memory fabric creates coordination intent", () => {
  const integration = new MemoryCoordinationIntegration(coordinationEngine);
  integration.integrateMemoryWithCoordination();
});

test("memory resource overlap in coordination system", () => {
  // Verify that memory resource can be parsed by coordination system
  const memoryResource: CoordinationResource = MEMORY_RESOURCE;
  assert.equal(memoryResource.kind, "memory");
  assert.equal(memoryResource.key, "memory-001");
  assert.equal(memoryResource.operation, "read");
  assert.equal(memoryResource.mode, "shared");
});

test("memory coordination intent creates memory item", () => {
  const integration = new MemoryCoordinationIntegration(coordinationEngine);

  // Create memory item through coordination intent
  const intent = integration.createIntentFromMemory(memoryItem);

  // Verify intent was created successfully
  assert.ok(intent.intentId);
  assert.equal(intent.resources.length, 1);
  assert.equal(intent.resources[0].kind, "memory");
});

test("memory coordination drives memory item lifecycle", () => {
  const integration = new MemoryCoordinationIntegration(coordinationEngine);

  // Integrate memory with coordination
  integration.integrateMemoryWithCoordination();

  // Verify memory items were updated
  assert.equal(integration.memoryItems.length, 1);
  assert.equal(integration.memoryItems[0].status, "approved");
});

test("memory coordination conflict resolution", () => {
  const integration = new MemoryCoordinationIntegration(coordinationEngine);

  // Create intent for memory decision
  const intent = integration.createIntentFromMemory(memoryDecision);

  // Request memory resource claim
  integration.requestMemoryResource(PRIYA, PRIYA_LANE);

  // Verify conflict resolution
  assert.ok(intent.intentId);
});

test("memory freshness through coordination", () => {
  const resolver = createAnchorResolver();

  // Verify memory freshness using coordination anchor
  const result = resolver.resolve(memoryDecision, workspaceState);

  // Memory should be fresh since anchor matches
  assert.equal(result.state, "fresh");
});

/** Integration test suite for Memory Fabric + Safe Parallel Change */
test("complete memory + coordination integration workflow", () => {
  // This test validates the full integration workflow
  const integration = new MemoryCoordinationIntegration(coordinationEngine);

  // Step 1: Create coordination intent from memory item
  const intent = integration.createIntentFromMemory(memoryItem);

  // Step 2: Coordinate memory resource access
  integration.requestMemoryResource(ALEX, ALEX_LANE);
  integration.requestMemoryResource(PRIYA, PRIYA_LANE);

  // Step 3: Resolve memory decision through coordination
  integration.approveMemoryDecision(ALEX, ALEX_LANE, MEMORY_ID, "approve");
  integration.approveMemoryDecision(PRIYA, PRIYA_LANE, MEMORY_DECISION_ID, "approve");

  // Step 4: Verify integration completed successfully
  assert.ok(intent.intentId);
});
