import type {
  ExcludedContextEntry,
  IndexHit,
  MemoryKind,
  MemoryScope,
  MemorySourceKind,
  MemoryStatus,
} from "@codehaven/contracts";
import {
  approxMemoryBytes,
  type ManifestAnchor,
  manifestAnchors,
  sourceKindOf,
} from "./manifest.ts";
import {
  MEMORY_PROMPT_VERSION,
  type MemoryContextOptions,
  type RankedMemoryEntry,
  selectMemoryForContext,
} from "./memory-context.ts";
import type { AgentStartMemoryPackage } from "./session-start.ts";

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

/**
 * One local index hit, as a person sees it before it is offered.
 *
 * The excerpt is here and nowhere else in the package: the prompt carries memory,
 * the manifest carries paths and line ranges, and this is the only artifact that
 * shows the code itself. That is what makes the preview worth looking at, and it is
 * also why it never leaves the machine.
 */
export type ContextPreviewHit = {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  reason: IndexHit["reason"];
  contentHash: string;
  excerpt: string;
  approxBytes: number;
  removed: boolean;
};

export type ContextPreview = {
  promptVersion: string;
  entries: readonly ContextPreviewEntry[];
  indexHits: readonly ContextPreviewHit[];
  excluded: readonly ExcludedContextEntry[];
  /** Memory bytes. The index has its own count, because it has its own budget. */
  approxBytes: number;
  indexApproxBytes: number;
};

const toPreviewEntry = (entry: RankedMemoryEntry): ContextPreviewEntry => {
  const anchors = manifestAnchors(entry.item.anchors);
  return {
    memoryId: entry.item.id,
    scope: entry.item.scope,
    kind: entry.item.kind,
    status: entry.item.status,
    confidence: entry.item.confidence,
    statement: entry.item.statement,
    reason: entry.reason,
    anchors,
    sourceKind: sourceKindOf(entry.item),
    approxBytes: approxMemoryBytes(entry.item.statement, anchors),
    removed: false,
  };
};

const toPreviewHit = (hit: IndexHit): ContextPreviewHit => ({
  id: hit.id,
  path: hit.path,
  startLine: hit.startLine,
  endLine: hit.endLine,
  reason: hit.reason,
  contentHash: hit.contentHash,
  excerpt: hit.excerpt,
  approxBytes: hit.excerpt.length,
  removed: false,
});

export const buildContextPreview = (options: MemoryContextOptions): ContextPreview => {
  const { included, excluded } = selectMemoryForContext(options);
  const entries = included.map(toPreviewEntry);
  const indexHits = options.localIndexHits.map(toPreviewHit);

  return {
    promptVersion: MEMORY_PROMPT_VERSION,
    entries,
    indexHits,
    excluded,
    approxBytes: entries.reduce((total, entry) => total + entry.approxBytes, 0),
    indexApproxBytes: indexHits.reduce((total, hit) => total + hit.approxBytes, 0),
  };
};

/**
 * Apply a user's exclusions to both halves of the preview.
 *
 * A removal is a decision, not a deletion: the entry stays visible and marked, so
 * a person can see what they took out and put it back. The memory list and the
 * index list are separate because their ids are: a memory id is opaque, and a hit
 * id is a path and a range.
 */
export const applyPreviewRemovals = (
  preview: ContextPreview,
  removedMemoryIds: readonly string[],
  removedHitIds: readonly string[] = [],
): ContextPreview => {
  const removedMemory = new Set(removedMemoryIds);
  const removedHits = new Set(removedHitIds);
  const entries = preview.entries.map((entry) =>
    removedMemory.has(entry.memoryId) ? { ...entry, removed: true } : entry,
  );
  const indexHits = preview.indexHits.map((hit) =>
    removedHits.has(hit.id) ? { ...hit, removed: true } : hit,
  );

  return {
    ...preview,
    entries,
    indexHits,
    approxBytes: entries.reduce(
      (total, entry) => total + (entry.removed ? 0 : entry.approxBytes),
      0,
    ),
    indexApproxBytes: indexHits.reduce(
      (total, hit) => total + (hit.removed ? 0 : hit.approxBytes),
      0,
    ),
  };
};

/**
 * The preview of a package the backend built, with this machine's hits attached.
 *
 * WHY THIS IS NOT `buildContextPreview`
 *
 * `buildContextPreview` *selects*: it takes raw memory items and a policy and
 * decides which of them belong in the context. A client has neither — the server
 * owns the policy, the projection and the approved items, and it has already
 * decided. Re-selecting on the client would mean showing a preview that can
 * disagree with the package the agent is actually given, which is the one thing a
 * preview must never do.
 *
 * So the memory half is read from the package: `approvedMemory` is already a
 * manifest entry per memory (scope, kind, status, confidence, statement, reason,
 * anchors, byte estimate), the exclusions are the server's own, and the index half
 * is what this checkout found. The two budgets stay separate, exactly as they do
 * in `buildContextPreview`.
 */
export const previewFromPackage = (options: {
  readonly memoryPackage: AgentStartMemoryPackage;
  readonly localIndexHits: readonly IndexHit[];
  readonly removedMemoryIds?: readonly string[];
  readonly removedHitIds?: readonly string[];
}): ContextPreview => {
  const entries: ContextPreviewEntry[] = options.memoryPackage.approvedMemory.map((entry) => ({
    memoryId: entry.memoryId,
    scope: entry.scope,
    kind: entry.kind,
    status: entry.status,
    confidence: entry.confidence,
    statement: entry.statement,
    reason: entry.reason,
    // The package's anchors are already `ManifestAnchor` — the same type this
    // module's entries carry — so nothing is re-shaped and nothing is added.
    anchors: entry.anchors,
    sourceKind: entry.sourceKind,
    approxBytes: entry.approxBytes,
    removed: false,
  }));
  const indexHits = options.localIndexHits.map(toPreviewHit);

  return applyPreviewRemovals(
    {
      promptVersion: options.memoryPackage.promptVersion,
      entries,
      indexHits,
      excluded: options.memoryPackage.excluded,
      approxBytes: entries.reduce((total, entry) => total + entry.approxBytes, 0),
      indexApproxBytes: indexHits.reduce((total, hit) => total + hit.approxBytes, 0),
    },
    options.removedMemoryIds ?? [],
    options.removedHitIds ?? [],
  );
};
