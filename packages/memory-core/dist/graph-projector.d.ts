import type { MemoryClaim, MemoryClaimId, MemoryEntityId, MemoryEntityKind, MemoryId, MemoryItem, MemoryRelation } from "@codehaven/contracts";
export interface MemoryEntity {
    id: MemoryEntityId;
    kind: MemoryEntityKind;
    name: string;
    label?: string;
}
export interface MemoryGraphEdge {
    id: string;
    from: MemoryEntityId;
    relation: MemoryRelation;
    to: MemoryEntityId;
    claimIds: readonly MemoryClaimId[];
    memoryIds: readonly MemoryId[];
    confidence: number;
    provenance: "confirmed" | "inferred";
    current: boolean;
    validFrom?: string;
    validTo?: string;
}
export declare const projectGraph: (claims: readonly MemoryClaim[], items: readonly MemoryItem[]) => {
    entities: readonly MemoryEntity[];
    edges: readonly MemoryGraphEdge[];
};
//# sourceMappingURL=graph-projector.d.ts.map