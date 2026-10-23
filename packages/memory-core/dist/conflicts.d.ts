import type { ConflictSetId, MemoryClaim, MemoryId, WorkspaceId } from "@codehaven/contracts";
export interface MemoryConflictSet {
    conflictSetId: ConflictSetId;
    workspaceId: WorkspaceId;
    subject: string;
    predicate: string;
    memoryIds: readonly MemoryId[];
    status: "open" | "resolved";
    openedAt: string;
    acceptedMemoryId?: MemoryId;
}
export declare const detectConflicts: (claims: readonly MemoryClaim[], context: {
    workspaceId: WorkspaceId;
    openedAt: string;
}) => readonly MemoryConflictSet[];
//# sourceMappingURL=conflicts.d.ts.map