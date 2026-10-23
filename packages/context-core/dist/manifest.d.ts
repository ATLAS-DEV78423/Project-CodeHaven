import type { ContextManifest, IndexHit, MemoryAnchor, MemoryItem, MemoryManifestEntry, MemorySourceKind } from "@codehaven/contracts";
import type { RankedMemoryEntry } from "./memory-context.ts";
export type ManifestAnchor = MemoryManifestEntry["anchors"][number];
export declare const manifestAnchors: (anchors: readonly MemoryAnchor[]) => MemoryManifestEntry["anchors"];
export declare const approxMemoryBytes: (statement: string, anchors: MemoryManifestEntry["anchors"]) => number;
/**
 * The first source reference is the provenance a manifest shows.
 *
 * A settled memory always has one; the fallback keeps the function total for
 * callers that hand it an item the contract would reject.
 */
export declare const sourceKindOf: (item: MemoryItem) => MemorySourceKind;
export declare const buildMemoryManifest: (entries: readonly RankedMemoryEntry[]) => readonly MemoryManifestEntry[];
export declare const buildContextManifest: (options: {
    localIndexHits: readonly IndexHit[];
    memoryIdsByPath: ReadonlyMap<string, readonly string[]>;
}) => ContextManifest;
//# sourceMappingURL=manifest.d.ts.map