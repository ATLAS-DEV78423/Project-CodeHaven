import { type ClaimId, type CoordinationCheckpoint, type CoordinationClaim, type CoordinationDecision, type CoordinationEvent, type CoordinationHandoff, type CoordinationIntent, type CoordinationLaneState, type CoordinationResource, type IntentId, type LaneId, type SessionId, type UserId, type WorkspaceId } from "@codehaven/contracts";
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
export type CoordinationResult<T> = {
    status: "ok";
    value: T;
    events: readonly CoordinationEvent[];
} | {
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
    approveClaim(claimId: ClaimId, laneId: LaneId, approverId: UserId): CoordinationResult<ClaimRecord>;
    publishHandoff(input: HandoffInput): CoordinationResult<HandoffRecord>;
    pauseLane(input: PauseInput): CoordinationResult<CheckpointRecord>;
    decideCheckpoint(input: CheckpointDecisionInput): CoordinationResult<CheckpointRecord>;
    /** Apply a durable event stream to this engine's projection. Events must start at the next sequence. */
    applyEvents(events: readonly CoordinationEvent[]): CoordinationResult<CoordinationSnapshot>;
    snapshot(): CoordinationSnapshot;
    eventsAfter(sequence: number): readonly CoordinationEvent[];
}
export declare const createCoordinationEngine: (options: CoordinationEngineOptions) => CoordinationEngine;
//# sourceMappingURL=engine.d.ts.map