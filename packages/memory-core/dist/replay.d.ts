import type { MemoryClaim, MemoryEvent, MemoryItem, WorkspaceId } from "@codehaven/contracts";
import { type MemoryConflictSet } from "./conflicts.ts";
import { type MemoryEntity, type MemoryGraphEdge } from "./graph-projector.ts";
export type ProjectionRejectionCode = "duplicate_event" | "event_id_reuse" | "sequence_gap" | "out_of_order" | "private_scope";
export type ProjectionResult = {
    status: "ok";
    value: MemorySnapshot;
    applied: number;
} | {
    status: "rejected";
    code: ProjectionRejectionCode;
    message: string;
};
export interface MemorySnapshot {
    items: readonly MemoryItem[];
    claims: readonly MemoryClaim[];
    entities: readonly MemoryEntity[];
    edges: readonly MemoryGraphEdge[];
    conflicts: readonly MemoryConflictSet[];
    lastEventSequence: number;
}
export interface MemoryProjection {
    apply(event: MemoryEvent): ProjectionResult;
    applyBatch(events: readonly MemoryEvent[]): ProjectionResult;
    snapshot(): MemorySnapshot;
    eventsAfter(sequence: number): readonly MemoryEvent[];
    rebuild(events: readonly MemoryEvent[]): MemorySnapshot;
}
export declare const createMemoryProjection: (options?: {
    workspaceId?: WorkspaceId;
}) => MemoryProjection;
//# sourceMappingURL=replay.d.ts.map