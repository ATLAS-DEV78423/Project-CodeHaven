import type { ExcludedContextEntry, MemoryKind, MemoryScope, MemorySourceKind, MemoryStatus } from "@codehaven/contracts";
import { type ManifestAnchor } from "./manifest.ts";
import { type MemoryContextOptions } from "./memory-context.ts";
export type ContextPreviewEntry = {
    memoryId: string;
    scope: MemoryScope;
    kind: MemoryKind;
    status: MemoryStatus;
    confidence: number;
    statement: string;
    reason: string;
    anchors: readonly ManifestAnchor[];
    sourceKind: MemorySourceKind;
    approxBytes: number;
    removed: boolean;
};
export type ContextPreview = {
    promptVersion: string;
    entries: readonly ContextPreviewEntry[];
    excluded: readonly ExcludedContextEntry[];
    approxBytes: number;
};
export declare const buildContextPreview: (options: MemoryContextOptions) => ContextPreview;
export declare const applyPreviewRemovals: (preview: ContextPreview, removedMemoryIds: readonly string[]) => ContextPreview;
//# sourceMappingURL=context-preview.d.ts.map