import type { MemoryClaimId, MemoryEntityId, MemoryEntityKind, MemoryId } from "@codehaven/contracts";
export declare const deriveDeterministicId: (canonical: string) => string;
export declare const deriveEntityId: (entity: {
    kind: MemoryEntityKind;
    name: string;
}) => MemoryEntityId;
export declare const deriveClaimId: (memoryId: MemoryId, tupleKey: string) => MemoryClaimId;
export declare const deriveEdgeId: (tupleKey: string) => string;
//# sourceMappingURL=ids.d.ts.map