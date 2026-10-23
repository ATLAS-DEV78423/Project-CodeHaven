import { type MemoryProposal, type MemoryScope } from "@codehaven/contracts";
export interface MemPalaceEntity {
    id: string;
    name: string;
    type?: string;
}
export interface MemPalaceTriple {
    subject: string;
    predicate: string;
    object: string;
    confidence?: number;
    validFrom?: string;
    validTo?: string;
    source?: string;
}
export interface MemPalaceDrawer {
    id: string;
    triples: readonly MemPalaceTriple[];
}
export type MemPalaceImportExclusionReason = "unsupported_predicate" | "non_code_entity" | "credential_shaped" | "invalid_temporal_range" | "invalid_confidence" | "workspace_id_required" | "invalid_proposal";
export interface MemPalaceImportExclusion {
    refId: string;
    reason: MemPalaceImportExclusionReason;
}
export interface MemPalaceImportResult {
    proposals: readonly MemoryProposal[];
    excluded: readonly MemPalaceImportExclusion[];
}
export interface MemPalaceImportOptions {
    scope?: MemoryScope;
    now?: () => string;
}
export declare const importMemPalace: (input: {
    entities?: readonly MemPalaceEntity[];
    triples: readonly MemPalaceTriple[];
    drawers?: readonly MemPalaceDrawer[];
}, options?: MemPalaceImportOptions) => MemPalaceImportResult;
//# sourceMappingURL=import-mempalace.d.ts.map