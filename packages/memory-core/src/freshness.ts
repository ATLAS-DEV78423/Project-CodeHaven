import type { MemoryAnchor, MemoryId, MemoryItem } from "@codehaven/contracts";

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
export type FreshnessReason =
  | "file_hash_changed"
  | "file_missing"
  | "symbol_changed"
  | "symbol_missing"
  | "commit_mismatch"
  | "changed_path_overlap"
  | "index_unavailable"
  | "no_anchors";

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
  resolveMany(
    items: readonly MemoryItem[],
    workspace: LocalWorkspaceState,
  ): readonly FreshnessResult[];
}

/**
 * The downgrade order.
 *
 * `unresolvable` sits between `fresh` and the stale states on purpose: a
 * memory whose anchor cannot be checked is not yet known to be wrong, so it
 * is doubted, but it is not replaced by a stale verdict either.
 */
const DOWNGRADE_RANK: Readonly<Record<FreshnessState, number>> = {
  fresh: 0,
  unresolvable: 1,
  possibly_stale: 2,
  stale: 3,
};

interface AnchorOutcome {
  state: FreshnessState;
  reasons: readonly FreshnessReason[];
}

const FRESH: AnchorOutcome = { state: "fresh", reasons: [] };

const worse = (left: FreshnessState, right: FreshnessState): FreshnessState =>
  DOWNGRADE_RANK[left] >= DOWNGRADE_RANK[right] ? left : right;

const symbolKey = (path: string, symbol: string): string => `${path}#${symbol}`;

/**
 * The verdict on a path whose hash is not in the workspace state.
 *
 * A path that changed since the base commit but has no comparable hash is
 * not missing by accident: something touched it, so the memory is at least
 * possibly stale even though the hash could not settle it.
 */
const missingPathOutcome = (path: string, workspace: LocalWorkspaceState): AnchorOutcome => {
  const reasons: FreshnessReason[] = ["file_missing"];
  if (workspace.changedPaths.includes(path)) {
    reasons.push("changed_path_overlap");
    return { state: "possibly_stale", reasons };
  }
  return { state: "unresolvable", reasons };
};

const resolveFileAnchor = (
  anchor: Extract<MemoryAnchor, { kind: "file" }>,
  workspace: LocalWorkspaceState,
): AnchorOutcome => {
  const observed = workspace.fileHashes.get(anchor.path);
  if (observed === undefined) {
    return missingPathOutcome(anchor.path, workspace);
  }
  if (observed !== anchor.contentHash) {
    return { state: "stale", reasons: ["file_hash_changed"] };
  }
  return FRESH;
};

const resolveSymbolAnchor = (
  anchor: Extract<MemoryAnchor, { kind: "symbol" }>,
  workspace: LocalWorkspaceState,
): AnchorOutcome => {
  const observed = workspace.fileHashes.get(anchor.path);
  if (observed === undefined) {
    return missingPathOutcome(anchor.path, workspace);
  }
  if (observed !== anchor.contentHash) {
    // The file moved, so the symbol's own state is unknown rather than wrong.
    return { state: "possibly_stale", reasons: ["file_hash_changed"] };
  }
  const symbolHash = workspace.symbolHashes?.get(symbolKey(anchor.path, anchor.symbol));
  if (symbolHash === undefined) {
    return { state: "unresolvable", reasons: ["symbol_missing"] };
  }
  if (symbolHash !== anchor.contentHash) {
    return { state: "stale", reasons: ["symbol_changed"] };
  }
  return FRESH;
};

const resolveCommitAnchor = (
  anchor: Extract<MemoryAnchor, { kind: "commit" }>,
  workspace: LocalWorkspaceState,
): AnchorOutcome => {
  if (anchor.commit === workspace.headCommit) {
    return FRESH;
  }
  if (workspace.baseCommit !== undefined && anchor.commit === workspace.baseCommit) {
    return { state: "possibly_stale", reasons: ["commit_mismatch"] };
  }
  return { state: "stale", reasons: ["commit_mismatch"] };
};

const resolveAnchor = (anchor: MemoryAnchor, workspace: LocalWorkspaceState): AnchorOutcome => {
  switch (anchor.kind) {
    case "file":
      return resolveFileAnchor(anchor, workspace);
    case "symbol":
      return resolveSymbolAnchor(anchor, workspace);
    case "commit":
      return resolveCommitAnchor(anchor, workspace);
    case "test":
      // The resolver never runs a test, so a test anchor is only ever as
      // fresh as an index it does not have.
      return { state: "unresolvable", reasons: ["index_unavailable"] };
    case "session":
      return FRESH;
  }
};

/**
 * The anchor freshness resolver.
 *
 * It is a pure function over the observed workspace state: no clock except the
 * one it is given, no filesystem, no Git, and no write path at all.
 */
export const createAnchorResolver = (options?: { now?: () => string }): AnchorResolver => {
  const now = options?.now ?? ((): string => new Date().toISOString());

  const resolve = (item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult => {
    const checkedAt = now();

    if (item.anchors.length === 0) {
      return {
        memoryId: item.id,
        state: "fresh",
        reasons: ["no_anchors"],
        checkedAt,
        observedCommit: workspace.headCommit,
      };
    }

    let state: FreshnessState = "fresh";
    const reasons: FreshnessReason[] = [];

    for (const anchor of item.anchors) {
      const outcome = resolveAnchor(anchor, workspace);
      state = worse(state, outcome.state);
      for (const reason of outcome.reasons) {
        if (!reasons.includes(reason)) {
          reasons.push(reason);
        }
      }
    }

    return {
      memoryId: item.id,
      state,
      reasons,
      checkedAt,
      observedCommit: workspace.headCommit,
    };
  };

  return {
    resolve,
    resolveMany: (items, workspace) => items.map((item) => resolve(item, workspace)),
  };
};
