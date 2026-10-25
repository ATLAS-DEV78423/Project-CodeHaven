import assert from "node:assert/strict";
import {
  type CheckpointRecord,
  type ClaimDecision,
  type ClaimRecord,
  type CoordinationBus,
  type CoordinationEngine,
  type CoordinationResult,
  canonicalResourceKey,
  createCoordinationEngine,
  createEventCursor,
  type HandoffRecord,
  type IntentRecord,
  type LaneRecord,
  type LaneRegistry,
} from "@codehaven/collaboration-domain";
import type {
  AgentCapabilities,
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

const WORKSPACE = "40000000-0000-4000-8000-000000000001" as WorkspaceId;
const SESSION = "40000000-0000-4000-8000-000000000002" as SessionId;
const ALEX = "40000000-0000-4000-8000-000000000003" as UserId;
const PRIYA = "40000000-0000-4000-8000-000000000004" as UserId;
const REPLACEMENT = "40000000-0000-4000-8000-000000000005" as UserId;
const REVIEWER = "40000000-0000-4000-8000-000000000006" as UserId;
const ALEX_LANE = "40000000-0000-4000-8000-000000000007" as LaneId;
const PRIYA_LANE = "40000000-0000-4000-8000-000000000008" as LaneId;
const REPLACEMENT_LANE = "40000000-0000-4000-8000-000000000009" as LaneId;

const CONTRACT = {
  kind: "file",
  key: "packages/contracts/src/coordination.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const MODEL = {
  kind: "file",
  key: "apps/desktop-extension/src/coordination/model.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const FIXTURES = {
  kind: "file",
  key: "tests/integration/coordination/two-lane.test.ts",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const CHECK = {
  kind: "check",
  key: "test:integration",
  operation: "execute",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const DEPENDENCY = {
  kind: "dependency",
  key: "pnpm-lock.yaml",
  operation: "write",
  mode: "exclusive",
} as const satisfies CoordinationResource;
const GIT = {
  kind: "git",
  key: "session-ref",
  operation: "publish",
  mode: "exclusive",
} as const satisfies CoordinationResource;

const CONTRACT_KEY = canonicalResourceKey(CONTRACT);
const MODEL_KEY = canonicalResourceKey(MODEL);
const FIXTURES_KEY = canonicalResourceKey(FIXTURES);
const CHECK_KEY = canonicalResourceKey(CHECK);
const DEPENDENCY_KEY = canonicalResourceKey(DEPENDENCY);
const GIT_KEY = canonicalResourceKey(GIT);

/** The claim states that still hold a resource. */
const CURRENT_CLAIM_STATES: readonly CoordinationClaimState[] = ["granted", "waiting", "paused"];

/** Words that must never reach a coordination record from a lane. */
const PRIVATE_WORDS = [
  "prompt",
  "transcript",
  "stdout",
  "credential",
  "secret",
  "token",
  "source",
] as const;

export const assertNoPrivateWords = (text: string, what: string): void => {
  for (const word of PRIVATE_WORDS) {
    assert.ok(
      !new RegExp(`\\b${word}\\b`, "i").test(text),
      `${what} must not contain the word "${word}": ${text}`,
    );
  }
};

/** A deterministic engine: fixed clock, fixed identifier sequence. */
const makeEngine = (): CoordinationEngine => {
  let tick = 0;
  let id = 0;
  const base = Date.parse("2026-10-20T10:00:00.000Z");
  return createCoordinationEngine({
    workspaceId: WORKSPACE,
    sessionId: SESSION,
    now: () => new Date(base + tick++ * 1000).toISOString(),
    nextId: () => `50000000-0000-4000-8000-${String(id++ + 1).padStart(12, "0")}`,
  });
};

/** What a lane reviewed and accepted, read from the handoff it received. */
interface ReviewRecord {
  handoffId: HandoffId;
  resourceKey: string;
  claimId: ClaimId;
  decisionCodes: readonly string[];
  checkIds: readonly string[];
}

/** What a joining lane declares: the shared capability flags, nothing else. */
const CAPABILITIES: AgentCapabilities = {
  structuredEvents: true,
  approvals: true,
  cancellation: true,
  resume: true,
  hooks: true,
  modelSelection: true,
  transcriptExport: true,
  localOnly: true,
  memoryContext: false,
  structuredMemoryProposals: false,
};

/** A modeled consequential action a lane may perform once it is authorized. */
export type ModeledAction = "write" | "execute" | "publish" | "review";

/**
 * An OpenCode-shaped lane.
 *
 * The lane only ever performs an action the engine authorized: every engine
 * call that is not `ok` throws instead of being recorded, so the lane cannot
 * act on work the coordinator refused.
 *
 * The registry answers who is in the session and the bus fans out the events
 * the engine already appended: a lane publishes each result only after the
 * engine returned it, so a refusal reaches neither the bus nor the lane's
 * own event cursor.
 */
export class FakeLane {
  readonly name: string;
  readonly laneId: LaneId;
  readonly actorId: UserId;
  received: readonly CoordinationEvent[] = [];
  readonly reviews: ReviewRecord[] = [];
  private readonly engine: CoordinationEngine;
  private readonly registry: LaneRegistry;
  private readonly bus: CoordinationBus;
  private readonly cursor = createEventCursor();
  private readonly performed: {
    readonly resourceKey: string;
    readonly action: ModeledAction;
  }[] = [];
  private intentId: IntentId | undefined;
  private lastSequence = 0;

  constructor(
    engine: CoordinationEngine,
    registry: LaneRegistry,
    bus: CoordinationBus,
    name: string,
    laneId: LaneId,
    actorId: UserId,
  ) {
    this.engine = engine;
    this.registry = registry;
    this.bus = bus;
    this.name = name;
    this.laneId = laneId;
    this.actorId = actorId;
  }

  /** The modeled actions this lane performed, in order. */
  get actions(): readonly { readonly resourceKey: string; readonly action: ModeledAction }[] {
    return this.performed;
  }

  /** The intent this lane published last. */
  get currentIntentId(): IntentId {
    assert.ok(this.intentId !== undefined, `${this.name} published no intent`);
    return this.intentId;
  }

  /** The claims this lane currently holds. */
  get heldClaims() {
    return this.engine
      .snapshot()
      .claims.filter(
        (claim) => claim.laneId === this.laneId && CURRENT_CLAIM_STATES.includes(claim.state),
      );
  }

  /** Joins the session through the registry; any rejection throws. */
  join(): LaneRecord {
    const result = this.registry.join({
      laneId: this.laneId,
      actorId: this.actorId,
      providerId: "opencode",
      capabilities: { ...CAPABILITIES },
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not join: ${result.code}`);
    }
    return result.value;
  }

  publishIntent(resources: readonly CoordinationResource[], goal: string): IntentRecord {
    const membership = this.registry.lane(this.laneId);
    if (membership === undefined) {
      throw new Error(`${this.name} cannot publish an intent: lane-not-joined`);
    }
    if (membership.leftAt !== undefined) {
      throw new Error(`${this.name} cannot publish an intent: lane-left`);
    }
    const result = this.engine.publishIntent({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: this.laneId,
      actorId: this.actorId,
      providerId: "opencode",
      goal,
      resources: [...resources],
      expectedChecks: ["typecheck"],
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not publish its intent: ${result.code}`);
    }
    this.intentId = result.value.intentId;
    this.bus.publishResult(result);
    this.drain();
    return result.value;
  }

  /**
   * Requests resources.
   *
   * A waiting outcome is a legitimate answer — the lane waits — so it is
   * returned. A refusal or a conflict throws: the lane must not act on work
   * the coordinator refused.
   */
  request(resources: readonly CoordinationResource[]): CoordinationResult<ClaimDecision> {
    const result = this.engine.requestResources({
      intentId: this.currentIntentId,
      laneId: this.laneId,
      actorId: this.actorId,
      resources: [...resources],
    });
    if (result.status === "rejected" || result.status === "conflict") {
      throw new Error(`${this.name} could not request its resources: ${result.code}`);
    }
    this.bus.publishResult(result);
    this.drain();
    return result;
  }

  /** Publishes the handoff that covers the release, then releases the claim. */
  release(
    claimId: ClaimId,
    resourceKeys: readonly string[],
    decisionCodes: readonly string[],
    checks: readonly CoordinationCheck[],
  ): HandoffRecord {
    const handoff = this.engine.publishHandoff({
      schemaVersion: 1,
      workspaceId: WORKSPACE,
      sessionId: SESSION,
      laneId: this.laneId,
      actorId: this.actorId,
      claimIds: [claimId],
      resourceKeys: [...resourceKeys],
      decisionCodes: [...decisionCodes],
      checks: checks.map((check) => ({ ...check })),
      unresolvedCodes: [],
    });
    if (handoff.status !== "ok") {
      throw new Error(`${this.name} could not publish its handoff: ${handoff.code}`);
    }
    this.bus.publishResult(handoff);
    const released = this.engine.releaseClaim(claimId, this.laneId);
    if (released.status !== "ok") {
      throw new Error(`${this.name} could not release its claim: ${released.code}`);
    }
    this.bus.publishResult(released);
    this.drain();
    return handoff.value;
  }

  /**
   * Records that this lane reviewed a handoff and accepted the work behind it.
   *
   * The lane may only accept work the coordinator actually handed over: the
   * handoff event has to name the resource, and the lane has to hold it. The
   * evidence is read out of the received handoff, not from a value the
   * caller supplies: a lane that is handed its own answer proves nothing.
   */
  reviewHandoff(handoffId: HandoffId, resourceKey: string): void {
    this.drain();
    const event = this.received.find(
      (entry) => entry.type === "handoff.published" && entry.payload.handoffId === handoffId,
    );
    assert.ok(event !== undefined, `${this.name} received no handoff ${handoffId}`);
    if (event?.type !== "handoff.published") throw new Error("handoff event fixture is missing");
    assert.ok(
      event.payload.resourceKeys.includes(resourceKey),
      `the handoff does not cover ${resourceKey}`,
    );
    const claim = this.heldClaims.find(
      (entry) => canonicalResourceKey(entry.resource) === resourceKey,
    );
    assert.ok(claim !== undefined, `${this.name} holds no claim on ${resourceKey}`);
    assert.equal(claim.state, "granted", `${this.name} does not hold ${resourceKey}`);
    this.reviews.push({
      handoffId,
      resourceKey,
      claimId: claim.claimId,
      decisionCodes: [...event.payload.decisionCodes],
      checkIds: event.payload.checks.map((check) => check.checkId),
    });
  }

  /** The simulated connection loss. */
  interrupt(reasonCode: string, anchor?: { path: string; line: number }): CheckpointRecord {
    const result = this.engine.pauseLane({
      actorId: this.actorId,
      laneId: this.laneId,
      reasonCode,
      resourceKeys: this.heldClaims.map((claim) => canonicalResourceKey(claim.resource)).sort(),
      ...(anchor === undefined ? {} : { anchor }),
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not be interrupted: ${result.code}`);
    }
    this.bus.publishResult(result);
    this.drain();
    return result.value;
  }

  accept(
    checkpointId: CheckpointId,
    inspectedKeys: readonly string[],
    checks: readonly CoordinationCheck[],
  ): CheckpointRecord {
    const result = this.engine.decideCheckpoint({
      actorId: this.actorId,
      checkpointId,
      decision: "accepted",
      inspectedKeys: [...inspectedKeys],
      checks: checks.map((check) => ({ ...check })),
      decidedAt: "2026-10-20T11:00:00.000Z",
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not accept the checkpoint: ${result.code}`);
    }
    this.bus.publishResult(result);
    this.drain();
    return result.value;
  }

  transfer(
    checkpointId: CheckpointId,
    inspectedKeys: readonly string[],
    checks: readonly CoordinationCheck[],
    replacementLaneId: LaneId,
  ): CheckpointRecord {
    const result = this.engine.decideCheckpoint({
      actorId: this.actorId,
      checkpointId,
      decision: "transferred",
      inspectedKeys: [...inspectedKeys],
      checks: checks.map((check) => ({ ...check })),
      replacementLaneId,
      decidedAt: "2026-10-20T11:00:00.000Z",
    });
    if (result.status !== "ok") {
      throw new Error(`${this.name} could not transfer the checkpoint: ${result.code}`);
    }
    this.bus.publishResult(result);
    this.drain();
    return result.value;
  }

  /** The events this lane has received since the last drain. */
  drain(): readonly CoordinationEvent[] {
    const events = this.engine.eventsAfter(this.lastSequence);
    this.lastSequence = this.engine.snapshot().lastEventSequence;
    for (const event of events) {
      // The lane's own cursor dedupes by event id: a duplicate decision is
      // ignored, so no received event is recorded twice.
      if (this.cursor.apply(event).status === "duplicate") continue;
      this.received = [...this.received, event];
    }
    return events;
  }

  /**
   * A modeled consequential action.
   *
   * The gate: only a granted claim on the exact canonical resource key whose
   * declared operation equals the action authorizes the work. The action
   * itself is local work — it emits no coordination event.
   */
  act(resourceKey: string, action: ModeledAction): ClaimRecord {
    const claims = this.engine
      .snapshot()
      .claims.filter(
        (claim) =>
          claim.laneId === this.laneId && canonicalResourceKey(claim.resource) === resourceKey,
      );
    const claim = claims.find((entry) => entry.state === "granted") ?? claims[0];
    if (claim === undefined) {
      throw new Error(
        `${this.name} cannot ${action} ${resourceKey}: the lane holds no claim on that resource`,
      );
    }
    if (claim.state !== "granted") {
      throw new Error(
        `${this.name} cannot ${action} ${resourceKey}: the claim is ${claim.state}, not granted`,
      );
    }
    if (claim.resource.operation !== action) {
      throw new Error(
        `${this.name} cannot ${action} ${resourceKey}: the claim grants ${claim.resource.operation}, not ${action}`,
      );
    }
    this.performed.push({ resourceKey, action });
    return claim;
  }
}

/** The human reviewer is not a lane: it only decides checkpoints. */
const acceptAsReviewer = (
  engine: CoordinationEngine,
  checkpointId: CheckpointId,
  inspectedKeys: readonly string[],
  checks: readonly CoordinationCheck[],
): CheckpointRecord => {
  const result = engine.decideCheckpoint({
    actorId: REVIEWER,
    checkpointId,
    decision: "accepted",
    inspectedKeys: [...inspectedKeys],
    checks: checks.map((check) => ({ ...check })),
    decidedAt: "2026-10-20T11:30:00.000Z",
  });
  if (result.status !== "ok") {
    throw new Error(`the reviewer could not accept the checkpoint: ${result.code}`);
  }
  return result.value;
};

export {
  ALEX,
  ALEX_LANE,
  acceptAsReviewer,
  CHECK,
  CHECK_KEY,
  CONTRACT,
  CONTRACT_KEY,
  DEPENDENCY,
  DEPENDENCY_KEY,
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
  REPLACEMENT_LANE,
  REVIEWER,
  SESSION,
  WORKSPACE,
};
