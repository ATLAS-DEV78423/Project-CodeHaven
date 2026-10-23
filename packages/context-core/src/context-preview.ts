import type {
  ExcludedContextEntry,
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

export const buildContextPreview = (options: MemoryContextOptions): ContextPreview => {
  const { included, excluded } = selectMemoryForContext(options);
  const entries = included.map(toPreviewEntry);

  return {
    promptVersion: MEMORY_PROMPT_VERSION,
    entries,
    excluded,
    approxBytes: entries.reduce((total, entry) => total + entry.approxBytes, 0),
  };
};

export const applyPreviewRemovals = (
  preview: ContextPreview,
  removedMemoryIds: readonly string[],
): ContextPreview => {
  const removed = new Set(removedMemoryIds);
  const entries = preview.entries.map((entry) =>
    removed.has(entry.memoryId) ? { ...entry, removed: true } : entry,
  );

  return {
    ...preview,
    entries,
    approxBytes: entries.reduce(
      (total, entry) => total + (entry.removed ? 0 : entry.approxBytes),
      0,
    ),
  };
};
