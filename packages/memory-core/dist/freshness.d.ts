import type { MemoryId, MemoryItem } from "@codehaven/contracts";
/**
 * How much a memory has to be doubted.
 *
 * The states are ordered by how far the memory has drifted from the checkout:
 * `fresh` is proof, `unresolvable` is the absence of proof, and the two stale
 * states are degrees of doubt.
 */
export type FreshnessState = "fresh" | "possibly_stale" | "stale" | "unresolvable";
/**
 * Machine reason codes.
 *
 * A reason is a code and never a sentence: a freshness result is read by
 * other agents, and prose is where a source excerpt would hide.
 */
export type FreshnessReason = "file_hash_changed" | "file_missing" | "symbol_changed" | "symbol_missing" | "commit_mismatch" | "changed_path_overlap" | "index_unavailable" | "no_anchors";
export interface FreshnessResult {
    memoryId: MemoryId;
    state: FreshnessState;
    reasons: readonly FreshnessReason[];
    checkedAt: string;
    observedCommit?: string;
}
/**
 * The facts the resolver is allowed to look at.
 *
 * Every Git and index fact arrives here already observed. The resolver reads
 * this state and nothing else: it opens no file, runs no Git command, and
 * starts no test.
 */
export interface LocalWorkspaceState {
    headCommit: string;
    baseCommit?: string;
    fileHashes: ReadonlyMap<string, string>;
    symbolHashes?: ReadonlyMap<string, string>;
    changedPaths: readonly string[];
}
export interface AnchorResolver {
    resolve(item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult;
    resolveMany(items: readonly MemoryItem[], workspace: LocalWorkspaceState): readonly FreshnessResult[];
}
/**
 * The anchor freshness resolver.
 *
 * It is a pure function over the observed workspace state: no clock except the
 * one it is given, no filesystem, no Git, and no write path at all.
 */
export declare const createAnchorResolver: (options?: {
    now?: () => string;
}) => AnchorResolver;
//# sourceMappingURL=freshness.d.ts.map