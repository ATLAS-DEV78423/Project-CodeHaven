import {
  type CheckpointId,
  type ClaimId,
  type CoordinationCheck,
  type CoordinationCheckpoint,
  type CoordinationClaim,
  type CoordinationDecision,
  type CoordinationEvent,
  type CoordinationHandoff,
  type CoordinationIntent,
  type CoordinationLaneState,
  type CoordinationResource,
  coordinationCheckpointSchema,
  coordinationClaimSchema,
  coordinationDecisionSchema,
  coordinationEventSchema,
  coordinationHandoffSchema,
  coordinationIntentSchema,
  coordinationResourceSchema,
  type EventId,
  type HandoffId,
  type IntentId,
  type LaneId,
  parseCanonicalResourceKey,
  type SessionId,
  type UserId,
  userIdSchema,
  type WorkspaceId,
} from "@codehaven/contracts";
import { canonicalResourceKey, resourcesConflict, resourcesOverlap } from "./resource-overlap.ts";

export type IntentInput = Omit<CoordinationIntent, "intentId" | "createdAt">;
export type ResourceRequest = {
  intentId: IntentId;
  actorId: UserId;
  laneId: LaneId;
  resources: CoordinationResource[];
};
export type HandoffInput = Omit<CoordinationHandoff, "handoffId" | "createdAt">;
export type PauseInput = {
  actorId: UserId;
  laneId: LaneId;
  reasonCode: string;
  resourceKeys: string[];
  anchor?: CoordinationCheckpoint["anchor"];
};
export type CheckpointDecisionInput = CoordinationDecision;

export type IntentRecord = CoordinationIntent;
export type ClaimRecord = CoordinationClaim;
export type HandoffRecord = CoordinationHandoff;
export type CheckpointRecord = CoordinationCheckpoint;

export interface ApprovalRecord {
  claimId: ClaimId;
  laneId: LaneId;
  approverId: UserId;
  approvedAt: string;
}

export interface ClaimDecision {
  status: "granted" | "waiting" | "rejected";
  claims: readonly ClaimRecord[];
}

export interface LaneSnapshot {
  laneId: LaneId;
  state: CoordinationLaneState;
}

export interface CoordinationSnapshot {
  lanes: readonly LaneSnapshot[];
  claims: readonly ClaimRecord[];
  handoffs: readonly HandoffRecord[];
  checkpoints: readonly CheckpointRecord[];
  approvals: readonly ApprovalRecord[];
  lastEventSequence: number;
}

export type CoordinationResult<T> =
  | { status: "ok"; value: T; events: readonly CoordinationEvent[] }
  | {
      status: "rejected" | "conflict" | "waiting";
      code: string;
      events: readonly CoordinationEvent[];
    };

export interface CoordinationEngineOptions {
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  now: () => string;
  nextId: () => string;
}

/**
 * Authorization is intentionally fixture-scoped in CP1: callers provide
 * pre-authorized principals, while this engine enforces syntactic actor
 * validity and lane ownership at the mutation boundaries it can observe.
 * Workspace membership, roles, revocation, and human decision authorization
 * remain CP2 responsibilities.
 */
export interface CoordinationEngine {
  publishIntent(input: IntentInput): CoordinationResult<IntentRecord>;
  requestResources(input: ResourceRequest): CoordinationResult<ClaimDecision>;
  releaseClaim(claimId: ClaimId, laneId: LaneId): CoordinationResult<ClaimRecord>;
  /** Approve a waiting approval-mode claim and wake eligible FIFO waiters. */
  approveClaim(
    claimId: ClaimId,
    laneId: LaneId,
    approverId: UserId,
  ): CoordinationResult<ClaimRecord>;
  publishHandoff(input: HandoffInput): CoordinationResult<HandoffRecord>;
  pauseLane(input: PauseInput): CoordinationResult<CheckpointRecord>;
  decideCheckpoint(input: CheckpointDecisionInput): CoordinationResult<CheckpointRecord>;
  /** Apply a durable event stream to this engine's projection. Events must start at the next sequence. */
  applyEvents(events: readonly CoordinationEvent[]): CoordinationResult<CoordinationSnapshot>;
  snapshot(): CoordinationSnapshot;
  eventsAfter(sequence: number): readonly CoordinationEvent[];
}

type WaitingRequest = {
  order: number;
  claimIds: readonly ClaimId[];
};

class CoordinationMutationError extends Error {
  readonly status: "rejected" | "conflict";
  readonly code: string;

  constructor(status: "rejected" | "conflict", code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const emptyEvents: readonly CoordinationEvent[] = [];

const cloneResource = (resource: CoordinationResource): CoordinationResource => ({ ...resource });

const cloneIntent = (intent: CoordinationIntent): CoordinationIntent => ({
  ...intent,
  resources: intent.resources.map(cloneResource),
  expectedChecks: [...intent.expectedChecks],
});

const cloneClaim = (claim: CoordinationClaim): CoordinationClaim => ({
  ...claim,
  resource: cloneResource(claim.resource),
});

const cloneHandoff = (handoff: CoordinationHandoff): CoordinationHandoff => ({
  ...handoff,
  claimIds: [...handoff.claimIds],
  resourceKeys: [...handoff.resourceKeys],
  decisionCodes: [...handoff.decisionCodes],
  checks: handoff.checks.map((check: CoordinationCheck) => ({ ...check })),
  unresolvedCodes: [...handoff.unresolvedCodes],
});

const cloneCheckpoint = (checkpoint: CoordinationCheckpoint): CoordinationCheckpoint => ({
  ...checkpoint,
  resourceKeys: [...checkpoint.resourceKeys],
  ...(checkpoint.anchor ? { anchor: { ...checkpoint.anchor } } : {}),
  ...(checkpoint.decision
    ? {
        decision: {
          ...checkpoint.decision,
          inspectedKeys: [...checkpoint.decision.inspectedKeys],
          checks: checkpoint.decision.checks.map((check: CoordinationCheck) => ({ ...check })),
        },
      }
    : {}),
});

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const cloneEvent = (event: CoordinationEvent): CoordinationEvent => cloneJson(event);

const sameResource = (left: CoordinationResource, right: CoordinationResource): boolean =>
  left.kind === right.kind &&
  left.key === right.key &&
  left.operation === right.operation &&
  left.mode === right.mode;

const sameJson = (left: unknown, right: unknown): boolean => {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
};

const isCurrentClaim = (claim: CoordinationClaim): boolean =>
  claim.state === "granted" || claim.state === "waiting" || claim.state === "paused";

export const hasPrivateKey = (value: unknown): boolean =>
  value !== null &&
  typeof value === "object" &&
  ["prompt", "transcript", "stdout", "credential", "source"].some((key) => key in value);

export const createCoordinationEngine = (
  options: CoordinationEngineOptions,
): CoordinationEngine => {
  const intents = new Map<IntentId, IntentRecord>();
  const currentIntents = new Map<LaneId, IntentId>();
  const claims = new Map<ClaimId, ClaimRecord>();
  const handoffs = new Map<HandoffId, HandoffRecord>();
  const checkpoints = new Map<CheckpointId, CheckpointRecord>();
  const laneStates = new Map<LaneId, CoordinationLaneState>();
  const laneActors = new Map<LaneId, UserId>();
  const requestGroups = new Map<string, readonly ClaimId[]>();
  const pendingRequestedClaims: ClaimId[] = [];
  const approvals = new Map<ClaimId, ApprovalRecord>();
  const waitingRequests: WaitingRequest[] = [];
  const events: CoordinationEvent[] = [];
  let requestOrder = 0;

  const resultOk = <T>(value: T, emitted: readonly CoordinationEvent[]): CoordinationResult<T> => ({
    status: "ok",
    value,
    events: emitted.map(cloneEvent),
  });

  const resultError = <T>(
    status: "rejected" | "conflict" | "waiting",
    code: string,
    emitted: readonly CoordinationEvent[] = emptyEvents,
  ): CoordinationResult<T> => ({ status, code, events: emitted.map(cloneEvent) });

  type MutationSnapshot = {
    intents: Map<IntentId, IntentRecord>;
    currentIntents: Map<LaneId, IntentId>;
    claims: Map<ClaimId, ClaimRecord>;
    handoffs: Map<HandoffId, HandoffRecord>;
    checkpoints: Map<CheckpointId, CheckpointRecord>;
    laneStates: Map<LaneId, CoordinationLaneState>;
    laneActors: Map<LaneId, UserId>;
    requestGroups: Map<string, readonly ClaimId[]>;
    pendingRequestedClaims: ClaimId[];
    approvals: Map<ClaimId, ApprovalRecord>;
    waitingRequests: WaitingRequest[];
    events: CoordinationEvent[];
    requestOrder: number;
  };

  const captureState = (): MutationSnapshot => ({
    intents: new Map([...intents].map(([id, intent]) => [id, cloneIntent(intent)])),
    currentIntents: new Map(currentIntents),
    claims: new Map([...claims].map(([id, claim]) => [id, cloneClaim(claim)])),
    handoffs: new Map([...handoffs].map(([id, handoff]) => [id, cloneHandoff(handoff)])),
    checkpoints: new Map(
      [...checkpoints].map(([id, checkpoint]) => [id, cloneCheckpoint(checkpoint)]),
    ),
    laneStates: new Map(laneStates),
    laneActors: new Map(laneActors),
    requestGroups: new Map([...requestGroups].map(([key, claimIds]) => [key, [...claimIds]])),
    pendingRequestedClaims: [...pendingRequestedClaims],
    approvals: new Map([...approvals].map(([id, approval]) => [id, { ...approval }])),
    waitingRequests: waitingRequests.map((waiting) => ({
      ...waiting,
      claimIds: [...waiting.claimIds],
    })),
    events: events.map(cloneEvent),
    requestOrder,
  });

  const restoreState = (snapshot: MutationSnapshot): void => {
    intents.clear();
    for (const [id, intent] of snapshot.intents) intents.set(id, cloneIntent(intent));
    currentIntents.clear();
    for (const [laneId, intentId] of snapshot.currentIntents) currentIntents.set(laneId, intentId);
    claims.clear();
    for (const [id, claim] of snapshot.claims) claims.set(id, cloneClaim(claim));
    handoffs.clear();
    for (const [id, handoff] of snapshot.handoffs) handoffs.set(id, cloneHandoff(handoff));
    checkpoints.clear();
    for (const [id, checkpoint] of snapshot.checkpoints)
      checkpoints.set(id, cloneCheckpoint(checkpoint));
    laneStates.clear();
    for (const [laneId, state] of snapshot.laneStates) laneStates.set(laneId, state);
    laneActors.clear();
    for (const [laneId, actorId] of snapshot.laneActors) laneActors.set(laneId, actorId);
    requestGroups.clear();
    for (const [key, claimIds] of snapshot.requestGroups) requestGroups.set(key, [...claimIds]);
    pendingRequestedClaims.splice(
      0,
      pendingRequestedClaims.length,
      ...snapshot.pendingRequestedClaims,
    );
    approvals.clear();
    for (const [claimId, approval] of snapshot.approvals) approvals.set(claimId, { ...approval });
    waitingRequests.splice(
      0,
      waitingRequests.length,
      ...snapshot.waitingRequests.map((waiting) => ({
        ...waiting,
        claimIds: [...waiting.claimIds],
      })),
    );
    events.splice(0, events.length, ...snapshot.events.map(cloneEvent));
    requestOrder = snapshot.requestOrder;
  };

  const runMutation = <T>(operation: () => CoordinationResult<T>): CoordinationResult<T> => {
    const before = captureState();
    try {
      return operation();
    } catch (error) {
      restoreState(before);
      if (error instanceof CoordinationMutationError) return resultError(error.status, error.code);
      throw error;
    }
  };

  const appendEvent = <T extends CoordinationEvent["type"]>(
    type: T,
    actorId: UserId,
    payload: Extract<CoordinationEvent, { type: T }>["payload"],
    occurredAt?: string,
  ): CoordinationEvent => {
    const event = {
      eventId: options.nextId() as EventId,
      schemaVersion: 1 as const,
      workspaceId: options.workspaceId,
      sessionId: options.sessionId,
      sequence: events.length + 1,
      type,
      actorId,
      occurredAt: occurredAt ?? options.now(),
      payload,
    };
    const parsed = coordinationEventSchema.safeParse(event);
    if (!parsed.success) throw new CoordinationMutationError("rejected", "invalid-event");
    if (events.some((candidate) => candidate.eventId === parsed.data.eventId)) {
      throw new CoordinationMutationError("conflict", "event-id-already-used");
    }
    const expectedSequence = (events.at(-1)?.sequence ?? 0) + 1;
    if (parsed.data.sequence !== expectedSequence) {
      throw new CoordinationMutationError("conflict", "event-sequence-not-monotonic");
    }
    events.push(parsed.data);
    return parsed.data;
  };

  const claimEvent = (
    type: "claim.requested" | "claim.granted" | "claim.waiting",
    claim: CoordinationClaim,
    emitted: CoordinationEvent[],
  ): void => {
    const state = type.slice("claim.".length) as "requested" | "granted" | "waiting";
    emitted.push(
      appendEvent(type, claim.actorId, {
        claimId: claim.claimId,
        intentId: claim.intentId,
        laneId: claim.laneId,
        resourceKey: canonicalResourceKey(claim.resource),
        resource: cloneResource(claim.resource),
        requestedAt: claim.requestedAt,
        updatedAt: claim.updatedAt,
        state,
      }),
    );
  };

  const claimReleasedEvent = (
    claim: CoordinationClaim,
    emitted: CoordinationEvent[],
    handoffId?: HandoffId,
  ): void => {
    emitted.push(
      appendEvent("claim.released", claim.actorId, {
        claimId: claim.claimId,
        intentId: claim.intentId,
        laneId: claim.laneId,
        resourceKey: canonicalResourceKey(claim.resource),
        resource: cloneResource(claim.resource),
        requestedAt: claim.requestedAt,
        updatedAt: claim.updatedAt,
        state: "released",
        ...(handoffId ? { handoffId } : {}),
      }),
    );
  };

  const claimPausedEvent = (
    claim: CoordinationClaim,
    checkpointId: CheckpointId,
    emitted: CoordinationEvent[],
  ): void => {
    emitted.push(
      appendEvent("claim.paused", claim.actorId, {
        claimId: claim.claimId,
        intentId: claim.intentId,
        laneId: claim.laneId,
        resourceKey: canonicalResourceKey(claim.resource),
        resource: cloneResource(claim.resource),
        requestedAt: claim.requestedAt,
        updatedAt: claim.updatedAt,
        state: "paused",
        checkpointId,
      }),
    );
  };

  const laneHasWaitingClaim = (laneId: LaneId): boolean =>
    [...claims.values()].some((claim) => claim.laneId === laneId && claim.state === "waiting");

  const setLaneAfterClaims = (laneId: LaneId): void => {
    if (laneStates.get(laneId) === "paused" || laneStates.get(laneId) === "completed") return;
    laneStates.set(laneId, laneHasWaitingClaim(laneId) ? "waiting" : "active");
  };

  const activeConflicts = (resource: CoordinationResource): readonly CoordinationClaim[] =>
    [...claims.values()].filter(
      (claim) =>
        (claim.state === "granted" || claim.state === "paused") &&
        resourcesConflict(claim.resource, resource),
    );

  const resourceTuple = (resource: CoordinationResource): string =>
    JSON.stringify([resource.kind, resource.key, resource.operation, resource.mode]);

  const compareResources = (left: CoordinationResource, right: CoordinationResource): number => {
    const leftTuple = resourceTuple(left);
    const rightTuple = resourceTuple(right);
    return leftTuple < rightTuple ? -1 : leftTuple > rightTuple ? 1 : 0;
  };

  const groupKey = (intentId: IntentId, resources: readonly CoordinationResource[]): string =>
    JSON.stringify([intentId, ...resources.map(resourceTuple).sort()]);

  const sameStringSet = (left: readonly string[], right: readonly string[]): boolean => {
    const leftSet = new Set(left);
    const rightSet = new Set(right);
    return (
      leftSet.size === left.length &&
      rightSet.size === right.length &&
      leftSet.size === rightSet.size &&
      [...leftSet].every((key) => rightSet.has(key))
    );
  };

  const canonicalizeKeysForClaims = (
    keys: readonly string[],
    laneClaims: readonly CoordinationClaim[],
  ): readonly string[] | undefined => {
    const normalized: string[] = [];
    for (const key of keys) {
      if (!parseCanonicalResourceKey(key)) return undefined;
      if (!laneClaims.some((claim) => canonicalResourceKey(claim.resource) === key))
        return undefined;
      normalized.push(key);
    }
    return normalized;
  };

  const releaseHandoffForLane = (laneId: LaneId, actorId: UserId): HandoffRecord | undefined => {
    const currentClaims = [...claims.values()].filter(
      (claim) => claim.laneId === laneId && isCurrentClaim(claim),
    );
    const currentClaimIds = currentClaims.map((claim) => claim.claimId).sort();
    const currentKeys = currentClaims.map((claim) => canonicalResourceKey(claim.resource));
    return [...handoffs.values()]
      .filter(
        (handoff) =>
          handoff.workspaceId === options.workspaceId &&
          handoff.sessionId === options.sessionId &&
          handoff.laneId === laneId &&
          handoff.actorId === actorId &&
          currentKeys.length > 0 &&
          sameStringSet(handoff.claimIds, currentClaimIds) &&
          currentKeys.every((key) => handoff.resourceKeys.includes(key)),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  };

  const hasEarlierWaitingOverlap = (resources: readonly CoordinationResource[]): boolean =>
    waitingRequests.some((waiting) =>
      waiting.claimIds.some((claimId) => {
        const claim = claims.get(claimId);
        return (
          claim?.state === "waiting" &&
          resources.some((resource) => resourcesOverlap(claim.resource, resource))
        );
      }),
    );

  const groupRecords = (claimIds: readonly ClaimId[]): ClaimRecord[] =>
    claimIds.flatMap((claimId) => {
      const claim = claims.get(claimId);
      return claim ? [cloneClaim(claim)] : [];
    });

  const waitingGroupCanGrant = (waiting: WaitingRequest): boolean => {
    const waitingClaims = waiting.claimIds.flatMap((claimId) => {
      const claim = claims.get(claimId);
      return claim ? [claim] : [];
    });
    if (waitingClaims.length === 0 || waitingClaims.some((claim) => claim.state !== "waiting"))
      return false;
    if (
      waitingClaims.some(
        (claim) => claim.resource.mode === "approval" && !approvals.has(claim.claimId),
      )
    ) {
      return false;
    }
    for (const claim of waitingClaims) {
      if (activeConflicts(claim.resource).length > 0) return false;
    }
    const earlier = waitingRequests.filter((candidate) => candidate.order < waiting.order);
    for (const candidate of earlier) {
      const candidateClaims = candidate.claimIds.flatMap((claimId) => {
        const claim = claims.get(claimId);
        return claim?.state === "waiting" ? [claim] : [];
      });
      if (
        candidateClaims.some((candidateClaim) =>
          waitingClaims.some((waitingClaim) =>
            resourcesOverlap(candidateClaim.resource, waitingClaim.resource),
          ),
        )
      ) {
        return false;
      }
    }
    return true;
  };

  const wakeWaiting = (emitted: CoordinationEvent[]): void => {
    let changed = true;
    while (changed) {
      changed = false;
      waitingRequests.sort((left, right) => left.order - right.order);
      for (const waiting of [...waitingRequests]) {
        if (!waitingGroupCanGrant(waiting)) continue;
        const waitingClaims = waiting.claimIds.flatMap((claimId) => {
          const claim = claims.get(claimId);
          return claim ? [claim] : [];
        });
        for (const claim of waitingClaims) {
          const updated = { ...claim, state: "granted" as const, updatedAt: options.now() };
          claims.set(claim.claimId, updated);
          claimEvent("claim.granted", updated, emitted);
        }
        waitingRequests.splice(
          waitingRequests.findIndex((candidate) => candidate.order === waiting.order),
          1,
        );
        const firstClaim = waitingClaims[0];
        if (firstClaim) setLaneAfterClaims(firstClaim.laneId);
        changed = true;
      }
    }
  };

  const removeWaitingForLane = (laneId: LaneId): void => {
    for (let index = waitingRequests.length - 1; index >= 0; index -= 1) {
      const waiting = waitingRequests[index];
      if (!waiting) continue;
      const belongsToLane = waiting.claimIds.some(
        (claimId) => claims.get(claimId)?.laneId === laneId,
      );
      if (belongsToLane) waitingRequests.splice(index, 1);
    }
  };

  const removeWaitingForClaim = (claimId: ClaimId): WaitingRequest | undefined => {
    const index = waitingRequests.findIndex((waiting) => waiting.claimIds.includes(claimId));
    if (index < 0) return undefined;
    return waitingRequests.splice(index, 1)[0];
  };

  /**
   * Replay rebuilds a request group from the batch of `claim.requested`
   * events, never from a timestamp.
   *
   * The live engine emits one `claim.requested` event per claim and the whole
   * batch consecutively, so the pending run of requested claims is exactly one
   * request. Grouping by `requestedAt` instead merged two distinct requests
   * that shared a coarse clock, and the merged group could never wake because
   * it carried a granted sibling.
   *
   * ponytail: a batch split across two `applyEvents` calls stays pending
   * until the next call; chunk at request boundaries if that ever matters.
   */
  const flushReplayRequestGroup = (): void => {
    if (pendingRequestedClaims.length === 0) return;
    const claimIds = [...pendingRequestedClaims];
    pendingRequestedClaims.length = 0;
    const members = claimIds.flatMap((claimId) => {
      const claim = claims.get(claimId);
      return claim ? [claim] : [];
    });
    const intentId = members[0]?.intentId;
    if (intentId === undefined || members.length === 0) return;
    const resources = members.map((member) => member.resource).sort(compareResources);
    requestGroups.set(groupKey(intentId, resources), claimIds);
  };

  const ensureReplayWaitingGroup = (claim: CoordinationClaim): void => {
    if (waitingRequests.some((waiting) => waiting.claimIds.includes(claim.claimId))) return;
    const requestGroup = [...requestGroups.values()].find((claimIds) =>
      claimIds.includes(claim.claimId),
    );
    if (requestGroup) waitingRequests.push({ order: requestOrder++, claimIds: [...requestGroup] });
  };

  const assertReplayClaimIdentity = (
    existing: CoordinationClaim,
    incoming: CoordinationClaim,
  ): void => {
    if (
      existing.intentId !== incoming.intentId ||
      existing.workspaceId !== incoming.workspaceId ||
      existing.sessionId !== incoming.sessionId ||
      existing.laneId !== incoming.laneId ||
      existing.actorId !== incoming.actorId ||
      existing.requestedAt !== incoming.requestedAt ||
      !sameResource(existing.resource, incoming.resource)
    ) {
      throw new CoordinationMutationError("conflict", "replay-claim-identity-mismatch");
    }
  };

  const validateWorkspace = (workspaceId: WorkspaceId, sessionId: SessionId): boolean =>
    workspaceId === options.workspaceId && sessionId === options.sessionId;

  const publishIntent = (input: IntentInput): CoordinationResult<IntentRecord> =>
    runMutation(() => {
      if (hasPrivateKey(input)) return resultError("rejected", "private-payload");
      if (input === null || typeof input !== "object")
        return resultError("rejected", "invalid-intent");
      if ("intentId" in input || "createdAt" in input)
        return resultError("rejected", "invalid-intent");
      if (!validateWorkspace(input.workspaceId, input.sessionId))
        return resultError("rejected", "wrong-session");
      const laneState = laneStates.get(input.laneId);
      if (laneState === "paused") return resultError("rejected", "lane-paused");
      if (laneState === "completed") return resultError("rejected", "lane-completed");
      if (laneState === "released") return resultError("rejected", "lane-released");
      const laneActor = laneActors.get(input.laneId);
      if (laneActor && laneActor !== input.actorId)
        return resultError("rejected", "lane-actor-mismatch");
      const candidate = {
        ...input,
        intentId: options.nextId() as IntentId,
        createdAt: options.now(),
      };
      const parsed = coordinationIntentSchema.safeParse(candidate);
      if (!parsed.success) return resultError("rejected", "invalid-intent");
      const record = parsed.data;
      if (intents.has(record.intentId)) return resultError("conflict", "intent-id-already-used");
      intents.set(record.intentId, record);
      currentIntents.set(record.laneId, record.intentId);
      laneActors.set(record.laneId, record.actorId);
      if (!laneStates.has(record.laneId)) laneStates.set(record.laneId, "active");
      const emitted = [
        appendEvent("intent.published", record.actorId, {
          intentId: record.intentId,
          laneId: record.laneId,
          resources: record.resources.map(cloneResource),
          resourceKeys: record.resources.map((resource: CoordinationResource) =>
            canonicalResourceKey(resource),
          ),
          providerId: record.providerId,
          expectedChecks: [...record.expectedChecks],
          createdAt: record.createdAt,
          goal: record.goal,
        }),
      ];
      return resultOk(cloneIntent(record), emitted);
    });

  const requestResources = (input: ResourceRequest): CoordinationResult<ClaimDecision> =>
    runMutation(() => {
      if (hasPrivateKey(input)) return resultError("rejected", "private-payload");
      if (input === null || typeof input !== "object")
        return resultError("rejected", "invalid-request");
      if (!userIdSchema.safeParse(input.actorId).success)
        return resultError("rejected", "invalid-actor");
      const intentRecord = intents.get(input.intentId);
      if (!intentRecord) return resultError("rejected", "intent-not-found");
      if (currentIntents.get(input.laneId) !== input.intentId)
        return resultError("rejected", "intent-not-current");
      if (intentRecord.laneId !== input.laneId || intentRecord.actorId !== input.actorId) {
        return resultError("rejected", "intent-owner-mismatch");
      }
      const laneState = laneStates.get(input.laneId);
      if (laneState === "paused") return resultError("rejected", "lane-paused");
      if (laneState === "completed" || laneState === "released")
        return resultError("rejected", "lane-not-active");
      if (!Array.isArray(input.resources) || input.resources.length === 0)
        return resultError("rejected", "invalid-resource");
      if (
        input.resources.some((resource) => !coordinationResourceSchema.safeParse(resource).success)
      ) {
        return resultError("rejected", "invalid-resource");
      }
      const resourceTuples = input.resources.map(resourceTuple);
      if (new Set(resourceTuples).size !== resourceTuples.length)
        return resultError("rejected", "duplicate-resource");
      for (let leftIndex = 0; leftIndex < input.resources.length; leftIndex += 1) {
        for (let rightIndex = leftIndex + 1; rightIndex < input.resources.length; rightIndex += 1) {
          const left = input.resources[leftIndex];
          const right = input.resources[rightIndex];
          if (left && right && resourcesConflict(left, right)) {
            return resultError("rejected", "internal-resource-conflict");
          }
        }
      }
      if (
        input.resources.some(
          (resource: CoordinationResource) =>
            !intentRecord.resources.some((covered: CoordinationResource) =>
              sameResource(covered, resource),
            ),
        )
      ) {
        return resultError("rejected", "resource-not-covered");
      }
      const canonicalResources = [...input.resources].sort(compareResources);
      const key = groupKey(input.intentId, canonicalResources);
      const existingGroup = requestGroups.get(key);
      if (existingGroup) {
        const existingRecords = groupRecords(existingGroup);
        if (existingRecords.length !== existingGroup.length)
          return resultError("conflict", "claim-request-corrupt");
        if (existingRecords.every((claim) => claim.state === "granted")) {
          return resultOk({ status: "granted", claims: existingRecords }, emptyEvents);
        }
        if (existingRecords.every((claim) => claim.state === "waiting")) {
          return resultError("waiting", "already-waiting");
        }
        return resultError("conflict", "claim-request-already-processed");
      }
      const conflicts = canonicalResources.flatMap((resource) => activeConflicts(resource));
      if (conflicts.some((claim) => claim.laneId === input.laneId))
        return resultError("conflict", "claim-already-held");
      const earlierWaitingOverlap = hasEarlierWaitingOverlap(canonicalResources);
      const requestedAt = options.now();
      const claimIds = canonicalResources.map(() => options.nextId() as ClaimId);
      if (
        new Set(claimIds).size !== claimIds.length ||
        claimIds.some((claimId) => claims.has(claimId))
      ) {
        return resultError("conflict", "claim-id-already-used");
      }
      const validRecords: ClaimRecord[] = [];
      for (const [index, resource] of canonicalResources.entries()) {
        const claimId = claimIds[index];
        if (!claimId) return resultError("rejected", "invalid-claim");
        const claim: ClaimRecord = {
          schemaVersion: 1,
          claimId,
          intentId: input.intentId,
          workspaceId: options.workspaceId,
          sessionId: options.sessionId,
          laneId: input.laneId,
          actorId: input.actorId,
          resource: cloneResource(resource),
          state: "requested",
          requestedAt,
          updatedAt: requestedAt,
        };
        const parsed = coordinationClaimSchema.safeParse(claim);
        if (!parsed.success) return resultError("rejected", "invalid-claim");
        validRecords.push(parsed.data);
      }
      for (const claim of validRecords) claims.set(claim.claimId, claim);
      requestGroups.set(key, claimIds);
      const emitted: CoordinationEvent[] = [];
      for (const claim of validRecords) claimEvent("claim.requested", claim, emitted);
      const requiresApproval = canonicalResources.some((resource) => resource.mode === "approval");
      const shouldWait = requiresApproval || conflicts.length > 0 || earlierWaitingOverlap;
      if (shouldWait) {
        for (const claim of validRecords) {
          const updated = { ...claim, state: "waiting" as const, updatedAt: options.now() };
          claims.set(claim.claimId, updated);
          claimEvent("claim.waiting", updated, emitted);
        }
        waitingRequests.push({ order: requestOrder++, claimIds });
        laneStates.set(input.laneId, "waiting");
        const code = requiresApproval
          ? "approval-required"
          : conflicts.length > 0
            ? "resource-conflict"
            : "earlier-request-waiting";
        return resultError("waiting", code, emitted);
      }
      for (const claim of validRecords) {
        const updated = { ...claim, state: "granted" as const, updatedAt: options.now() };
        claims.set(claim.claimId, updated);
        claimEvent("claim.granted", updated, emitted);
      }
      setLaneAfterClaims(input.laneId);
      return resultOk({ status: "granted", claims: groupRecords(claimIds) }, emitted);
    });

  const releaseClaim = (claimId: ClaimId, laneId: LaneId): CoordinationResult<ClaimRecord> =>
    runMutation(() => {
      const claim = claims.get(claimId);
      if (!claim) return resultError("conflict", "claim-not-found");
      if (claim.laneId !== laneId) return resultError("conflict", "claim-owner-mismatch");
      if (claim.state === "released" || claim.state === "transferred")
        return resultOk(cloneClaim(claim), emptyEvents);
      if (claim.state === "paused")
        return resultError("conflict", "paused-claim-requires-decision");
      const handoff = releaseHandoffForLane(laneId, claim.actorId);
      if (!handoff) return resultError("rejected", "handoff-required");
      if (claim.state === "waiting") {
        const waiting = removeWaitingForClaim(claimId);
        const emitted: CoordinationEvent[] = [];
        for (const waitingClaimId of waiting?.claimIds ?? [claimId]) {
          const waitingClaim = claims.get(waitingClaimId);
          if (waitingClaim?.state !== "waiting") continue;
          approvals.delete(waitingClaimId);
          const released = {
            ...waitingClaim,
            state: "released" as const,
            updatedAt: options.now(),
          };
          claims.set(waitingClaimId, released);
          claimReleasedEvent(released, emitted, handoff.handoffId);
        }
        wakeWaiting(emitted);
        setLaneAfterClaims(laneId);
        const released = claims.get(claimId);
        return released
          ? resultOk(cloneClaim(released), emitted)
          : resultError("conflict", "claim-not-found", emitted);
      }
      approvals.delete(claimId);
      const updated = { ...claim, state: "released" as const, updatedAt: options.now() };
      claims.set(claimId, updated);
      const emitted: CoordinationEvent[] = [];
      claimReleasedEvent(updated, emitted, handoff.handoffId);
      wakeWaiting(emitted);
      setLaneAfterClaims(laneId);
      return resultOk(cloneClaim(updated), emitted);
    });

  const approveClaim = (
    claimId: ClaimId,
    laneId: LaneId,
    _approverId: UserId,
  ): CoordinationResult<ClaimRecord> =>
    runMutation(() => {
      const claim = claims.get(claimId);
      if (!claim) return resultError("conflict", "claim-not-found");
      if (claim.laneId !== laneId) return resultError("conflict", "claim-owner-mismatch");
      if (claim.resource.mode !== "approval") return resultError("conflict", "claim-not-approval");
      if (!userIdSchema.safeParse(_approverId).success) {
        return resultError("rejected", "invalid-approver");
      }
      const existingApproval = approvals.get(claimId);
      if (existingApproval && existingApproval.approverId !== _approverId) {
        return resultError("conflict", "claim-already-approved");
      }
      if (claim.state === "granted") return resultOk(cloneClaim(claim), emptyEvents);
      if (claim.state !== "waiting") return resultError("conflict", "claim-not-waiting");
      if (!waitingRequests.some((waiting) => waiting.claimIds.includes(claimId))) {
        return resultError("conflict", "claim-not-waiting");
      }

      if (existingApproval) {
        const emitted: CoordinationEvent[] = [];
        wakeWaiting(emitted);
        const updated = claims.get(claimId);
        if (!updated) return resultError("conflict", "claim-not-found", emitted);
        return resultOk(cloneClaim(updated), emitted);
      }

      const emitted: CoordinationEvent[] = [];
      const approval: ApprovalRecord = {
        claimId,
        laneId,
        approverId: _approverId,
        approvedAt: options.now(),
      };
      approvals.set(claimId, approval);
      emitted.push(
        appendEvent("claim.approved", _approverId, {
          claimId: claim.claimId,
          intentId: claim.intentId,
          laneId: claim.laneId,
          resourceKey: canonicalResourceKey(claim.resource),
          resource: cloneResource(claim.resource),
          requestedAt: claim.requestedAt,
          updatedAt: claim.updatedAt,
          state: "approved",
        }),
      );
      wakeWaiting(emitted);
      const updated = claims.get(claimId);
      if (!updated) return resultError("conflict", "claim-not-found", emitted);
      if (updated.state === "granted") return resultOk(cloneClaim(updated), emitted);
      return resultError("waiting", "approval-recorded", emitted);
    });

  const publishHandoff = (input: HandoffInput): CoordinationResult<HandoffRecord> =>
    runMutation(() => {
      if (hasPrivateKey(input)) return resultError("rejected", "private-payload");
      if (input === null || typeof input !== "object")
        return resultError("rejected", "invalid-handoff");
      if (
        !Array.isArray(input.resourceKeys) ||
        input.resourceKeys.some((key) => typeof key !== "string")
      ) {
        return resultError("rejected", "invalid-handoff");
      }
      if (
        !Array.isArray(input.claimIds) ||
        input.claimIds.some((claimId) => typeof claimId !== "string")
      ) {
        return resultError("rejected", "invalid-handoff");
      }
      if ("handoffId" in input || "createdAt" in input)
        return resultError("rejected", "invalid-handoff");
      if (!userIdSchema.safeParse(input.actorId).success)
        return resultError("rejected", "invalid-actor");
      if (!validateWorkspace(input.workspaceId, input.sessionId))
        return resultError("rejected", "wrong-session");
      const laneState = laneStates.get(input.laneId);
      if (laneState === undefined) return resultError("rejected", "lane-not-found");
      if (laneState !== "active" && laneState !== "waiting" && laneState !== "paused") {
        return resultError("rejected", "lane-not-active");
      }
      const laneActor = laneActors.get(input.laneId);
      if (!laneActor || laneActor !== input.actorId)
        return resultError("rejected", "lane-actor-mismatch");
      if (input.resourceKeys.some((key) => !parseCanonicalResourceKey(key))) {
        return resultError("rejected", "non-canonical-resource-key");
      }
      const currentClaims = [...claims.values()].filter(
        (claim) => claim.laneId === input.laneId && isCurrentClaim(claim),
      );
      const currentClaimIds = currentClaims.map((claim) => claim.claimId);
      if (
        input.claimIds.length === 0 ||
        input.claimIds.some((claimId) => !currentClaimIds.includes(claimId))
      ) {
        return resultError("rejected", "handoff-claims-mismatch");
      }
      const resourceKeys = [...input.resourceKeys];
      // One timestamp for the handoff and for its event: a replayed
      // projection then reproduces the live record exactly.
      const createdAt = options.now();
      const candidate = {
        ...input,
        resourceKeys,
        handoffId: options.nextId() as HandoffId,
        createdAt,
      };
      const parsed = coordinationHandoffSchema.safeParse(candidate);
      if (!parsed.success) return resultError("rejected", "invalid-handoff");
      const record = parsed.data;
      if (handoffs.has(record.handoffId)) return resultError("conflict", "handoff-id-already-used");
      handoffs.set(record.handoffId, record);
      const emitted = [
        appendEvent(
          "handoff.published",
          record.actorId,
          {
            handoffId: record.handoffId,
            laneId: record.laneId,
            claimIds: [...record.claimIds],
            resourceKeys: [...record.resourceKeys],
            decisionCodes: [...record.decisionCodes],
            checks: record.checks.map((check: CoordinationCheck) => ({ ...check })),
            unresolvedCodes: [...record.unresolvedCodes],
          },
          createdAt,
        ),
      ];
      return resultOk(cloneHandoff(record), emitted);
    });

  const pauseLane = (input: PauseInput): CoordinationResult<CheckpointRecord> =>
    runMutation(() => {
      if (hasPrivateKey(input)) return resultError("rejected", "private-payload");
      if (input === null || typeof input !== "object")
        return resultError("rejected", "invalid-pause");
      if (!userIdSchema.safeParse(input.actorId).success)
        return resultError("rejected", "invalid-actor");
      if (
        !Array.isArray(input.resourceKeys) ||
        input.resourceKeys.some((key) => typeof key !== "string") ||
        typeof input.reasonCode !== "string"
      ) {
        return resultError("rejected", "invalid-pause");
      }
      const currentState = laneStates.get(input.laneId);
      if (currentState === undefined) return resultError("rejected", "lane-not-found");
      if (laneActors.get(input.laneId) !== input.actorId)
        return resultError("rejected", "lane-actor-mismatch");
      if (currentState === "paused") {
        const existing = [...checkpoints.values()].find(
          (checkpoint) => checkpoint.laneId === input.laneId && checkpoint.state === "incomplete",
        );
        if (existing) {
          const pausedClaims = [...claims.values()].filter(
            (claim) => claim.laneId === input.laneId,
          );
          const normalizedResourceKeys = canonicalizeKeysForClaims(
            input.resourceKeys,
            pausedClaims,
          );
          const samePause =
            existing.reasonCode === input.reasonCode &&
            normalizedResourceKeys !== undefined &&
            sameStringSet(existing.resourceKeys, normalizedResourceKeys) &&
            sameJson(existing.anchor, input.anchor);
          return samePause
            ? resultOk(cloneCheckpoint(existing), emptyEvents)
            : resultError("conflict", "pause-already-recorded");
        }
        return resultError("conflict", "pause-already-recorded");
      }
      if (currentState === "completed" || currentState === "released") {
        return resultError("rejected", "lane-not-active");
      }

      // A lane holds a lease only through a granted claim. A queued request is
      // not a lease: interrupting the lane cancels it instead of turning it
      // into a hold that would block every other lane.
      const currentClaims = [...claims.values()].filter(
        (claim) => claim.laneId === input.laneId && claim.state === "granted",
      );
      if (currentClaims.length === 0) {
        return resultError("rejected", "no-claims-to-pause");
      }
      const queuedClaims = [...claims.values()].filter(
        (claim) => claim.laneId === input.laneId && claim.state === "waiting",
      );
      const currentResourceKeys = currentClaims.map((claim) =>
        canonicalResourceKey(claim.resource),
      );
      const normalizedInputKeys = canonicalizeKeysForClaims(input.resourceKeys, currentClaims);
      if (
        normalizedInputKeys === undefined ||
        !sameStringSet(currentResourceKeys, normalizedInputKeys)
      ) {
        return resultError("rejected", "checkpoint-resources-mismatch");
      }
      const checkpointId = options.nextId() as CheckpointId;
      const resourceKeys = [...new Set(currentResourceKeys)].sort();
      const recoveryInstruction = `Inspect checkpoint ${checkpointId} for lane ${input.laneId}; review the current diff and checks before continuing.`;
      // One timestamp for the checkpoint and for its event: a replayed
      // projection then reproduces the live record exactly.
      const createdAt = options.now();
      const candidate = {
        schemaVersion: 1 as const,
        checkpointId,
        workspaceId: options.workspaceId,
        sessionId: options.sessionId,
        laneId: input.laneId,
        resourceKeys,
        state: "incomplete" as const,
        reasonCode: input.reasonCode,
        recoveryInstruction,
        ...(input.anchor ? { anchor: { ...input.anchor } } : {}),
        createdAt,
      };
      const parsed = coordinationCheckpointSchema.safeParse(candidate);
      if (!parsed.success) return resultError("rejected", "invalid-checkpoint");
      if (checkpoints.has(checkpointId))
        return resultError("conflict", "checkpoint-id-already-used");
      removeWaitingForLane(input.laneId);
      const emitted: CoordinationEvent[] = [];
      for (const claim of queuedClaims) {
        approvals.delete(claim.claimId);
        const released = { ...claim, state: "released" as const, updatedAt: createdAt };
        claims.set(claim.claimId, released);
        claimReleasedEvent(released, emitted);
      }
      for (const claim of currentClaims) {
        approvals.delete(claim.claimId);
        claims.set(claim.claimId, { ...claim, state: "paused", updatedAt: createdAt });
      }
      laneStates.set(input.laneId, "paused");
      const record = parsed.data;
      checkpoints.set(record.checkpointId, record);
      emitted.push(
        appendEvent(
          "lane.paused",
          input.actorId,
          {
            laneId: input.laneId,
            checkpointId: record.checkpointId,
            resourceKeys: [...record.resourceKeys],
            reasonCode: record.reasonCode,
            recoveryInstruction: record.recoveryInstruction,
            ...(record.anchor ? { anchor: { ...record.anchor } } : {}),
          },
          createdAt,
        ),
      );
      for (const claim of currentClaims) {
        const paused = claims.get(claim.claimId);
        if (paused) claimPausedEvent(paused, record.checkpointId, emitted);
      }
      return resultOk(cloneCheckpoint(record), emitted);
    });

  const decideCheckpoint = (input: CheckpointDecisionInput): CoordinationResult<CheckpointRecord> =>
    runMutation(() => {
      if (hasPrivateKey(input)) return resultError("rejected", "private-payload");
      const parsedDecision = coordinationDecisionSchema.safeParse(input);
      if (!parsedDecision.success) return resultError("rejected", "invalid-decision");
      const checkpoint = checkpoints.get(input.checkpointId);
      if (!checkpoint) return resultError("conflict", "checkpoint-not-found");
      const normalizedDecision = { ...input, inspectedKeys: [...input.inspectedKeys] };
      if (checkpoint.decision) {
        return sameJson(checkpoint.decision, normalizedDecision)
          ? resultOk(cloneCheckpoint(checkpoint), emptyEvents)
          : resultError("conflict", "checkpoint-already-decided");
      }
      if (checkpoint.state !== "incomplete")
        return resultError("conflict", "checkpoint-not-incomplete");
      const normalizedInspectedKeys = normalizedDecision.inspectedKeys;
      if (normalizedInspectedKeys.some((key) => !parseCanonicalResourceKey(key))) {
        return resultError("rejected", "non-canonical-resource-key");
      }
      if (normalizedInspectedKeys.some((key) => !checkpoint.resourceKeys.includes(key))) {
        return resultError("rejected", "checkpoint-evidence-mismatch");
      }
      if (
        input.decision === "accepted" &&
        !sameStringSet(checkpoint.resourceKeys, normalizedInspectedKeys)
      ) {
        return resultError("rejected", "checkpoint-evidence-mismatch");
      }
      if (input.decision === "transferred" && input.replacementLaneId === checkpoint.laneId) {
        return resultError("conflict", "self-transfer");
      }
      let replacementIntent: IntentRecord | undefined;
      const replacementResources: CoordinationResource[] = [];
      if (input.decision === "transferred") {
        const replacementLaneId = input.replacementLaneId;
        if (replacementLaneId === undefined) return resultError("rejected", "invalid-decision");
        replacementIntent = intents.get(currentIntents.get(replacementLaneId) ?? ("" as IntentId));
        if (!replacementIntent || replacementIntent.laneId !== replacementLaneId) {
          return resultError("rejected", "replacement-intent-required");
        }
        if (laneStates.get(replacementLaneId) !== "active") {
          return resultError("conflict", "replacement-lane-not-active");
        }
        if (
          [...claims.values()].some(
            (claim) => claim.laneId === replacementLaneId && isCurrentClaim(claim),
          )
        ) {
          return resultError("conflict", "replacement-lane-not-empty");
        }
        for (const key of checkpoint.resourceKeys) {
          const matches = replacementIntent.resources.filter(
            (resource) => canonicalResourceKey(resource) === key,
          );
          if (matches.length !== 1 || !matches[0]) {
            return resultError("rejected", "replacement-intent-not-covered");
          }
          const source = [...claims.values()].find(
            (claim) =>
              claim.laneId === checkpoint.laneId &&
              claim.state === "paused" &&
              canonicalResourceKey(claim.resource) === key,
          );
          if (!source || !sameResource(source.resource, matches[0])) {
            return resultError("rejected", "replacement-intent-not-covered");
          }
          replacementResources.push(matches[0]);
        }
        // The replacement takes the lease: granting it must not create a
        // second owner of a resource another lane already holds.
        const foreignConflict = replacementResources.some((resource) =>
          activeConflicts(resource).some((other) => other.laneId !== checkpoint.laneId),
        );
        if (foreignConflict) {
          return resultError("conflict", "resource-conflict");
        }
      }
      const candidate = {
        ...checkpoint,
        state: input.decision,
        decision: {
          ...input,
          inspectedKeys: [...normalizedInspectedKeys],
          checks: input.checks.map((check: CoordinationCheck) => ({ ...check })),
        },
      };
      const parsedCheckpoint = coordinationCheckpointSchema.safeParse(candidate);
      if (!parsedCheckpoint.success) return resultError("rejected", "invalid-checkpoint-decision");
      const emitted: CoordinationEvent[] = [];
      if (input.decision === "accepted") {
        for (const claim of claims.values()) {
          if (claim.laneId !== checkpoint.laneId || claim.state !== "paused") continue;
          approvals.delete(claim.claimId);
          const released = { ...claim, state: "released" as const, updatedAt: options.now() };
          claims.set(claim.claimId, released);
          claimReleasedEvent(released, emitted);
        }
        laneStates.set(checkpoint.laneId, "completed");
      } else if (input.decision === "transferred") {
        for (const claim of claims.values()) {
          if (claim.laneId !== checkpoint.laneId || claim.state !== "paused") continue;
          approvals.delete(claim.claimId);
          const transferred = { ...claim, state: "transferred" as const, updatedAt: options.now() };
          claims.set(claim.claimId, transferred);
          emitted.push(
            appendEvent("claim.transferred", transferred.actorId, {
              claimId: transferred.claimId,
              intentId: transferred.intentId,
              laneId: transferred.laneId,
              resourceKey: canonicalResourceKey(transferred.resource),
              resource: cloneResource(transferred.resource),
              requestedAt: transferred.requestedAt,
              updatedAt: transferred.updatedAt,
              state: "transferred",
              checkpointId: checkpoint.checkpointId,
            }),
          );
        }
        laneStates.set(checkpoint.laneId, "released");
        if (input.replacementLaneId && replacementIntent) {
          laneStates.set(input.replacementLaneId, "active");
          const sourceClaims = [...claims.values()].filter(
            (claim) => claim.laneId === checkpoint.laneId && claim.state === "transferred",
          );
          for (const resource of replacementResources) {
            const source = sourceClaims.find(
              (claim) => canonicalResourceKey(claim.resource) === canonicalResourceKey(resource),
            );
            if (!source) throw new CoordinationMutationError("conflict", "transfer-source-missing");
            const requestedAt = options.now();
            const replacementClaim: ClaimRecord = {
              schemaVersion: 1,
              claimId: options.nextId() as ClaimId,
              intentId: replacementIntent.intentId,
              workspaceId: options.workspaceId,
              sessionId: options.sessionId,
              laneId: replacementIntent.laneId,
              actorId: replacementIntent.actorId,
              resource: cloneResource(resource),
              state: "granted",
              requestedAt,
              updatedAt: requestedAt,
            };
            const parsedReplacement = coordinationClaimSchema.safeParse(replacementClaim);
            if (!parsedReplacement.success || claims.has(replacementClaim.claimId)) {
              throw new CoordinationMutationError("rejected", "invalid-replacement-claim");
            }
            claims.set(replacementClaim.claimId, parsedReplacement.data);
            emitted.push(
              appendEvent("claim.replacement-granted", replacementIntent.actorId, {
                claimId: replacementClaim.claimId,
                intentId: replacementClaim.intentId,
                laneId: replacementClaim.laneId,
                resourceKey: canonicalResourceKey(replacementClaim.resource),
                resource: cloneResource(replacementClaim.resource),
                requestedAt: replacementClaim.requestedAt,
                updatedAt: replacementClaim.updatedAt,
                state: "granted",
                checkpointId: checkpoint.checkpointId,
                sourceClaimId: source.claimId,
              }),
            );
          }
        }
      } else {
        // A rejected or unresolved checkpoint keeps the audit marker but
        // resumes the paused lane so it can repair. The spec requires that
        // rejection "keeps the marker active and creates a new handoff
        // describing what must be repaired", so the resumed lane is handed a
        // repair instruction. The handoff is addressed to the lane's own
        // actor: it tells the lane what to fix, it is not a review verdict.
        const pausedClaims = [...claims.values()].filter(
          (claim) => claim.laneId === checkpoint.laneId && claim.state === "paused",
        );
        const foreignConflict = pausedClaims.some((claim) =>
          activeConflicts(claim.resource).some((other) => other.laneId !== checkpoint.laneId),
        );
        if (foreignConflict) {
          return resultError("conflict", "resource-conflict");
        }
        const repairedAt = options.now();
        for (const claim of pausedClaims) {
          const resumed = { ...claim, state: "granted" as const, updatedAt: repairedAt };
          claims.set(claim.claimId, resumed);
          claimEvent("claim.granted", resumed, emitted);
        }
        laneStates.set(checkpoint.laneId, "active");

        const repairActor = laneActors.get(checkpoint.laneId);
        if (repairActor !== undefined && pausedClaims.length > 0) {
          const repairCandidate = {
            schemaVersion: 1 as const,
            workspaceId: options.workspaceId,
            sessionId: options.sessionId,
            laneId: checkpoint.laneId,
            actorId: repairActor,
            claimIds: pausedClaims.map((claim) => claim.claimId),
            resourceKeys: pausedClaims.map((claim) => canonicalResourceKey(claim.resource)),
            decisionCodes: ["repair-required"],
            checks: input.checks.map((check: CoordinationCheck) => ({ ...check })),
            unresolvedCodes: [checkpoint.reasonCode],
            handoffId: options.nextId() as HandoffId,
            createdAt: repairedAt,
          };
          const repairParsed = coordinationHandoffSchema.safeParse(repairCandidate);
          if (repairParsed.success) {
            const repair = repairParsed.data;
            handoffs.set(repair.handoffId, repair);
            emitted.push(
              appendEvent(
                "handoff.published",
                repair.actorId,
                {
                  handoffId: repair.handoffId,
                  laneId: repair.laneId,
                  claimIds: [...repair.claimIds],
                  resourceKeys: [...repair.resourceKeys],
                  decisionCodes: [...repair.decisionCodes],
                  checks: repair.checks.map((check: CoordinationCheck) => ({ ...check })),
                  unresolvedCodes: [...repair.unresolvedCodes],
                },
                repairedAt,
              ),
            );
          }
        }
      }
      const record = parsedCheckpoint.data;
      checkpoints.set(record.checkpointId, record);
      emitted.push(
        appendEvent("checkpoint.decided", input.actorId, {
          checkpointId: record.checkpointId,
          laneId: record.laneId,
          decision: input.decision,
          inspectedKeys: [...normalizedInspectedKeys],
          checks: input.checks.map((check: CoordinationCheck) => ({ ...check })),
          decidedAt: input.decidedAt,
          ...(input.replacementLaneId ? { replacementLaneId: input.replacementLaneId } : {}),
        }),
      );
      wakeWaiting(emitted);
      return resultOk(cloneCheckpoint(record), emitted);
    });

  const currentSnapshot = (): CoordinationSnapshot => ({
    lanes: [...laneStates.entries()].map(([laneId, state]) => ({ laneId, state })),
    claims: [...claims.values()].map(cloneClaim),
    handoffs: [...handoffs.values()].map(cloneHandoff),
    checkpoints: [...checkpoints.values()].map(cloneCheckpoint),
    approvals: [...approvals.values()].map((approval) => ({ ...approval })),
    lastEventSequence: events.at(-1)?.sequence ?? 0,
  });

  const applyEvent = (event: CoordinationEvent): void => {
    switch (event.type) {
      case "intent.published": {
        const payload = event.payload;
        const intent: CoordinationIntent = {
          schemaVersion: 1,
          intentId: payload.intentId,
          workspaceId: event.workspaceId,
          sessionId: event.sessionId,
          laneId: payload.laneId,
          actorId: event.actorId,
          providerId: payload.providerId,
          goal: payload.goal,
          resources: payload.resources.map(cloneResource),
          expectedChecks: [...payload.expectedChecks],
          createdAt: payload.createdAt,
        };
        const parsed = coordinationIntentSchema.safeParse(intent);
        if (!parsed.success || intents.has(intent.intentId))
          throw new CoordinationMutationError("conflict", "replay-invalid-intent");
        intents.set(intent.intentId, parsed.data);
        currentIntents.set(intent.laneId, intent.intentId);
        laneActors.set(intent.laneId, intent.actorId);
        laneStates.set(intent.laneId, "active");
        return;
      }
      case "claim.requested":
      case "claim.granted":
      case "claim.waiting": {
        const payload = event.payload;
        const claim: ClaimRecord = {
          schemaVersion: 1,
          claimId: payload.claimId,
          intentId: payload.intentId,
          workspaceId: event.workspaceId,
          sessionId: event.sessionId,
          laneId: payload.laneId,
          actorId: event.actorId,
          resource: cloneResource(payload.resource),
          state: payload.state,
          requestedAt: payload.requestedAt,
          updatedAt: payload.updatedAt,
        };
        const parsed = coordinationClaimSchema.safeParse(claim);
        if (!parsed.success)
          throw new CoordinationMutationError("conflict", "replay-invalid-claim");
        const intent = intents.get(claim.intentId);
        if (
          !intent ||
          intent.laneId !== claim.laneId ||
          intent.actorId !== claim.actorId ||
          !intent.resources.some((resource) => sameResource(resource, claim.resource))
        ) {
          throw new CoordinationMutationError("conflict", "replay-claim-not-covered");
        }
        const existing = claims.get(claim.claimId);
        if (existing) assertReplayClaimIdentity(existing, parsed.data);
        if (claim.state === "requested") {
          if (existing)
            throw new CoordinationMutationError("conflict", "replay-claim-already-requested");
        } else if (!existing) {
          throw new CoordinationMutationError("conflict", "replay-claim-transition-invalid");
        } else if (claim.state === "waiting" && existing.state !== "requested") {
          throw new CoordinationMutationError("conflict", "replay-claim-transition-invalid");
        } else if (
          claim.state === "granted" &&
          !["requested", "waiting", "paused"].includes(existing.state)
        ) {
          throw new CoordinationMutationError("conflict", "replay-claim-transition-invalid");
        }
        claims.set(claim.claimId, parsed.data);
        laneActors.set(claim.laneId, claim.actorId);
        if (claim.state === "requested") {
          pendingRequestedClaims.push(claim.claimId);
        } else {
          // The live engine emits the whole requested run of a batch before the
          // batch's first waiting/granted event, so that event closes the batch.
          flushReplayRequestGroup();
        }
        if (claim.state === "waiting") {
          ensureReplayWaitingGroup(parsed.data);
          laneStates.set(claim.laneId, "waiting");
        } else if (claim.state === "granted") {
          removeWaitingForClaim(claim.claimId);
          setLaneAfterClaims(claim.laneId);
        }
        return;
      }
      case "claim.approved": {
        const payload = event.payload;
        const claim = claims.get(payload.claimId);
        if (!claim || claim.intentId !== payload.intentId)
          throw new CoordinationMutationError("conflict", "replay-claim-not-found");
        const incoming: CoordinationClaim = {
          ...claim,
          intentId: payload.intentId,
          laneId: payload.laneId,
          actorId: claim.actorId,
          resource: cloneResource(payload.resource),
          requestedAt: payload.requestedAt,
          updatedAt: payload.updatedAt,
        };
        assertReplayClaimIdentity(claim, incoming);
        if (claim.state !== "waiting")
          throw new CoordinationMutationError("conflict", "replay-approval-transition-invalid");
        if (!waitingRequests.some((waiting) => waiting.claimIds.includes(claim.claimId)))
          ensureReplayWaitingGroup(claim);
        if (!waitingRequests.some((waiting) => waiting.claimIds.includes(claim.claimId)))
          throw new CoordinationMutationError("conflict", "replay-approval-not-waiting");
        approvals.set(payload.claimId, {
          claimId: payload.claimId,
          laneId: payload.laneId,
          approverId: event.actorId,
          approvedAt: event.occurredAt,
        });
        return;
      }
      case "claim.released":
      case "claim.transferred": {
        const payload = event.payload;
        const claim = claims.get(payload.claimId);
        if (!claim || claim.intentId !== payload.intentId)
          throw new CoordinationMutationError("conflict", "replay-claim-not-found");
        const incoming: CoordinationClaim = {
          ...claim,
          intentId: payload.intentId,
          laneId: payload.laneId,
          actorId: event.actorId,
          resource: cloneResource(payload.resource),
          requestedAt: payload.requestedAt,
          updatedAt: payload.updatedAt,
        };
        assertReplayClaimIdentity(claim, incoming);
        if (
          (payload.state === "released" &&
            !["granted", "waiting", "paused"].includes(claim.state)) ||
          (payload.state === "transferred" && claim.state !== "paused")
        ) {
          throw new CoordinationMutationError("conflict", "replay-claim-transition-invalid");
        }
        if (payload.state === "released" && claim.state === "granted") {
          // Releasing a lease needs a handoff that binds the claim. A paused
          // claim released by a checkpoint decision and a queued request the
          // lane lost to an interruption are authorized elsewhere.
          const handoff = payload.handoffId ? handoffs.get(payload.handoffId) : undefined;
          if (!handoff) {
            throw new CoordinationMutationError("conflict", "replay-release-handoff-missing");
          }
          if (!handoff.claimIds.includes(payload.claimId)) {
            throw new CoordinationMutationError("conflict", "replay-release-handoff-not-bound");
          }
        }
        if (payload.state === "transferred") {
          const checkpoint = checkpoints.get(payload.checkpointId);
          if (!checkpoint || checkpoint.laneId !== claim.laneId) {
            throw new CoordinationMutationError("conflict", "replay-transfer-checkpoint-missing");
          }
        }
        const nextState = payload.state;
        claims.set(claim.claimId, {
          ...claim,
          state: nextState,
          updatedAt: payload.updatedAt,
        });
        approvals.delete(claim.claimId);
        removeWaitingForClaim(claim.claimId);
        setLaneAfterClaims(claim.laneId);
        return;
      }
      case "claim.paused": {
        const payload = event.payload;
        const claim = claims.get(payload.claimId);
        const checkpoint = checkpoints.get(payload.checkpointId);
        if (
          !claim ||
          claim.intentId !== payload.intentId ||
          !checkpoint ||
          checkpoint.laneId !== claim.laneId
        ) {
          throw new CoordinationMutationError("conflict", "replay-pause-transition-invalid");
        }
        const incoming: CoordinationClaim = {
          ...claim,
          intentId: payload.intentId,
          laneId: payload.laneId,
          actorId: event.actorId,
          resource: cloneResource(payload.resource),
          requestedAt: payload.requestedAt,
          updatedAt: payload.updatedAt,
        };
        assertReplayClaimIdentity(claim, incoming);
        if (!["requested", "granted", "waiting", "paused"].includes(claim.state)) {
          throw new CoordinationMutationError("conflict", "replay-claim-transition-invalid");
        }
        claims.set(claim.claimId, {
          ...claim,
          state: "paused",
          updatedAt: payload.updatedAt,
        });
        approvals.delete(claim.claimId);
        return;
      }
      case "claim.replacement-granted": {
        const payload = event.payload;
        const source = claims.get(payload.sourceClaimId);
        const replacementIntent = intents.get(payload.intentId);
        if (
          source?.state !== "transferred" ||
          !replacementIntent ||
          replacementIntent.laneId !== payload.laneId ||
          replacementIntent.actorId !== event.actorId ||
          !replacementIntent.resources.some(
            (resource) => canonicalResourceKey(resource) === payload.resourceKey,
          ) ||
          canonicalResourceKey(source.resource) !== payload.resourceKey
        )
          throw new CoordinationMutationError("conflict", "replay-transfer-source-missing");
        const replacementResource = replacementIntent.resources.find(
          (resource) => canonicalResourceKey(resource) === payload.resourceKey,
        );
        if (!replacementResource || !sameResource(replacementResource, payload.resource)) {
          throw new CoordinationMutationError("conflict", "replay-replacement-resource-mismatch");
        }
        const claim: ClaimRecord = {
          schemaVersion: 1,
          claimId: payload.claimId,
          intentId: payload.intentId,
          workspaceId: event.workspaceId,
          sessionId: event.sessionId,
          laneId: payload.laneId,
          actorId: event.actorId,
          resource: cloneResource(payload.resource),
          state: "granted",
          requestedAt: payload.requestedAt,
          updatedAt: payload.updatedAt,
        };
        const parsed = coordinationClaimSchema.safeParse(claim);
        if (!parsed.success || claims.has(claim.claimId))
          throw new CoordinationMutationError("conflict", "replay-invalid-replacement-claim");
        claims.set(claim.claimId, parsed.data);
        laneActors.set(claim.laneId, claim.actorId);
        laneStates.set(claim.laneId, "active");
        return;
      }
      case "handoff.published": {
        const payload = event.payload;
        const handoff: HandoffRecord = {
          schemaVersion: 1,
          handoffId: payload.handoffId,
          workspaceId: event.workspaceId,
          sessionId: event.sessionId,
          laneId: payload.laneId,
          actorId: event.actorId,
          claimIds: [...payload.claimIds],
          resourceKeys: [...payload.resourceKeys],
          decisionCodes: [...payload.decisionCodes],
          checks: payload.checks.map((check) => ({ ...check })),
          unresolvedCodes: [...payload.unresolvedCodes],
          createdAt: event.occurredAt,
        };
        const parsed = coordinationHandoffSchema.safeParse(handoff);
        if (!parsed.success || handoffs.has(handoff.handoffId))
          throw new CoordinationMutationError("conflict", "replay-invalid-handoff");
        const handoffClaims = parsed.data.claimIds.map((claimId) => claims.get(claimId));
        if (
          handoffClaims.some(
            (claim) =>
              !claim ||
              claim.laneId !== parsed.data.laneId ||
              claim.actorId !== parsed.data.actorId,
          ) ||
          !parsed.data.resourceKeys.every((key) =>
            handoffClaims.some((claim) => claim && canonicalResourceKey(claim.resource) === key),
          )
        ) {
          throw new CoordinationMutationError("conflict", "replay-handoff-claims-mismatch");
        }
        handoffs.set(handoff.handoffId, parsed.data);
        return;
      }
      case "lane.paused": {
        const payload = event.payload;
        const checkpoint: CheckpointRecord = {
          schemaVersion: 1,
          checkpointId: payload.checkpointId,
          workspaceId: event.workspaceId,
          sessionId: event.sessionId,
          laneId: payload.laneId,
          resourceKeys: [...payload.resourceKeys],
          state: "incomplete",
          reasonCode: payload.reasonCode,
          recoveryInstruction: payload.recoveryInstruction,
          ...(payload.anchor ? { anchor: { ...payload.anchor } } : {}),
          createdAt: event.occurredAt,
        };
        const parsed = coordinationCheckpointSchema.safeParse(checkpoint);
        if (!parsed.success || checkpoints.has(checkpoint.checkpointId))
          throw new CoordinationMutationError("conflict", "replay-invalid-checkpoint");
        for (const claim of claims.values()) {
          if (claim.laneId !== payload.laneId || !isCurrentClaim(claim)) continue;
          // Only the resources the checkpoint names are interrupted. A queued
          // request is cancelled by its own release event, not paused here.
          if (!payload.resourceKeys.includes(canonicalResourceKey(claim.resource))) continue;
          claims.set(claim.claimId, { ...claim, state: "paused", updatedAt: event.occurredAt });
        }
        removeWaitingForLane(payload.laneId);
        laneStates.set(payload.laneId, "paused");
        checkpoints.set(checkpoint.checkpointId, parsed.data);
        return;
      }
      case "checkpoint.decided": {
        const payload = event.payload;
        const checkpoint = checkpoints.get(payload.checkpointId);
        if (!checkpoint || checkpoint.laneId !== payload.laneId || checkpoint.decision)
          throw new CoordinationMutationError("conflict", "replay-checkpoint-not-incomplete");
        const decision: CoordinationDecision = {
          actorId: event.actorId,
          checkpointId: payload.checkpointId,
          decision: payload.decision,
          inspectedKeys: [...payload.inspectedKeys],
          checks: payload.checks.map((check) => ({ ...check })),
          ...(payload.replacementLaneId ? { replacementLaneId: payload.replacementLaneId } : {}),
          decidedAt: payload.decidedAt ?? event.occurredAt,
        };
        // The live path only accepts a checkpoint whose inspected keys cover
        // every resource it names. The replay boundary enforces the same rule.
        if (
          payload.decision === "accepted" &&
          !sameStringSet(checkpoint.resourceKeys, payload.inspectedKeys)
        ) {
          throw new CoordinationMutationError("conflict", "replay-checkpoint-evidence-mismatch");
        }
        const parsed = coordinationCheckpointSchema.safeParse({
          ...checkpoint,
          state: payload.decision,
          decision,
        });
        if (!parsed.success)
          throw new CoordinationMutationError("conflict", "replay-invalid-decision");
        checkpoints.set(checkpoint.checkpointId, parsed.data);
        if (payload.decision === "accepted") laneStates.set(checkpoint.laneId, "completed");
        if (payload.decision === "rejected" || payload.decision === "unresolved") {
          laneStates.set(checkpoint.laneId, "active");
          for (const claim of claims.values()) {
            if (claim.laneId !== checkpoint.laneId || claim.state !== "paused") continue;
            claims.set(claim.claimId, {
              ...claim,
              state: "granted" as const,
              updatedAt: event.occurredAt,
            });
          }
        }
        if (payload.decision === "transferred") {
          laneStates.set(checkpoint.laneId, "released");
          if (payload.replacementLaneId) laneStates.set(payload.replacementLaneId, "active");
        }
        return;
      }
    }
  };

  /**
   * A paused lane owns only paused claims.
   *
   * The live path never leaves a paused lane holding a granted or waiting
   * claim: a rejection resumes the claims and the lane to `active` in the same
   * mutation. A replay that ends with a paused lane holding a live claim came
   * from a tampered or truncated log.
   *
   * ponytail: the check runs after the whole batch, so a batch that splits a
   * decision between its resume and its `checkpoint.decided` is rejected;
   * apply a whole decision as one batch.
   */
  const assertReplayLaneClaimStates = (): void => {
    for (const [laneId, state] of laneStates) {
      if (state !== "paused") continue;
      const live = [...claims.values()].filter(
        (claim) =>
          claim.laneId === laneId && (claim.state === "granted" || claim.state === "waiting"),
      );
      if (live.length > 0) {
        throw new CoordinationMutationError("conflict", "replay-lane-claim-state-inconsistent");
      }
    }
  };

  const applyEvents = (
    incoming: readonly CoordinationEvent[],
  ): CoordinationResult<CoordinationSnapshot> => {
    return runMutation(() => {
      if (!Array.isArray(incoming)) return resultError("rejected", "invalid-event-batch");
      const applied: CoordinationEvent[] = [];

      for (const candidate of incoming) {
        const parsed = coordinationEventSchema.safeParse(candidate);
        if (!parsed.success) throw new CoordinationMutationError("rejected", "invalid-event");
        const event = parsed.data;

        if (event.workspaceId !== options.workspaceId || event.sessionId !== options.sessionId) {
          throw new CoordinationMutationError("rejected", "wrong-session");
        }

        const existing = events.find((candidateEvent) => candidateEvent.eventId === event.eventId);
        if (existing) {
          if (!sameJson(existing, event)) {
            throw new CoordinationMutationError("conflict", "event-id-already-used");
          }
          continue;
        }

        const expectedSequence = (events.at(-1)?.sequence ?? 0) + 1;
        if (event.sequence !== expectedSequence) {
          throw new CoordinationMutationError("conflict", "event-sequence-not-monotonic");
        }
        applyEvent(event);
        events.push(cloneEvent(event));
        applied.push(event);
      }

      assertReplayLaneClaimStates();
      return resultOk(currentSnapshot(), applied);
    });
  };

  return {
    publishIntent,
    requestResources,
    releaseClaim,
    approveClaim,
    publishHandoff,
    pauseLane,
    decideCheckpoint,
    applyEvents,
    snapshot: currentSnapshot,
    eventsAfter: (sequence: number) =>
      events.filter((event) => event.sequence > sequence).map(cloneEvent),
  };
};
