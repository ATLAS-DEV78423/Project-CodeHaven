// TypeScript 6 no longer auto-includes @types packages, and this package's tsconfig does
// not opt into them; reference them here so the prompt hash can use node:crypto.
/// <reference types="node" />
import { createHash } from "node:crypto";
import type {
  ContextManifest,
  ExcludedContextEntry,
  IndexHit,
  MemoryManifestEntry,
} from "@codehaven/contracts";
import { applyPreviewRemovals, buildContextPreview } from "./context-preview.ts";
import { buildContextManifest, buildMemoryManifest } from "./manifest.ts";
import {
  MEMORY_PROMPT_VERSION,
  type MemoryContextOptions,
  renderMemoryPrompt,
  selectMemoryForContext,
} from "./memory-context.ts";

/** What the package builder accepts: the memory context, plus what a person excluded. */
export type AgentStartOptions = MemoryContextOptions & {
  readonly removedMemoryIds?: readonly string[];
  readonly removedHitIds?: readonly string[];
};

export type AgentStartMemoryPackage = {
  promptVersion: typeof MEMORY_PROMPT_VERSION;
  renderedInstructions: string;
  approvedMemory: readonly MemoryManifestEntry[];
  contextManifest: ContextManifest;
  promptHash: string;
  excluded: readonly ExcludedContextEntry[];
};

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

const memoryIdsByPathOf = (
  entries: readonly MemoryManifestEntry[],
): ReadonlyMap<string, readonly string[]> => {
  const byPath = new Map<string, Set<string>>();

  for (const entry of entries) {
    for (const anchor of entry.anchors) {
      if (anchor.path === undefined) continue;
      const ids = byPath.get(anchor.path);
      if (ids === undefined) {
        byPath.set(anchor.path, new Set([entry.memoryId]));
      } else {
        ids.add(entry.memoryId);
      }
    }
  }

  return new Map([...byPath].map(([path, ids]) => [path, [...ids]]));
};

/** The contract's cap on `contextManifestSchema.entries`. */
const MAX_MANIFEST_ENTRIES = 500;

const manifestKeyOf = (entry: ContextManifest["entries"][number]): string =>
  `${entry.path}:${entry.startLine}:${entry.endLine}`;

/**
 * The agent-start package: what a fresh agent is told, and the hash of it.
 *
 * The rendered prompt is returned to the caller and hashed locally; this
 * package never logs it. Removals are applied to the preview first, so a
 * removed memory reaches neither the manifest nor the prompt.
 *
 * THE LOCAL INDEX INFORMS *WHERE*, NOT *WHAT*
 *
 * A local index hit lands in `contextManifest` — a path, a line range, a content
 * hash and the reason it was found — and its excerpt stays out of
 * `renderedInstructions` on purpose. The prompt is the memory channel, memory is
 * reviewed, and source text is neither: pasting an excerpt into the prompt would
 * make every retrieval result as authoritative as an approved memory, and would put
 * file content into the one artifact a client might one day log or forward. The
 * excerpt is shown in the context preview, to the person who decides whether to
 * offer it.
 */
export const buildAgentStartMemoryPackage = (
  options: AgentStartOptions,
): AgentStartMemoryPackage => {
  // ponytail: selection runs once here and once inside buildContextPreview; fold
  // the two if a workspace ever carries thousands of memory items.
  const { included } = selectMemoryForContext(options);
  const preview = applyPreviewRemovals(
    buildContextPreview(options),
    options.removedMemoryIds ?? [],
    options.removedHitIds ?? [],
  );
  const keptIds = new Set(
    preview.entries.filter((entry) => !entry.removed).map((entry) => entry.memoryId),
  );
  const kept = included.filter((entry) => keptIds.has(entry.item.id));
  const keptHits = preview.indexHits.filter((hit) => !hit.removed);
  const approvedMemory = buildMemoryManifest(kept);
  const renderedInstructions = renderMemoryPrompt({
    instructions: kept,
    manifest: approvedMemory,
    ...(options.sessionGoal === undefined ? {} : { sessionGoal: options.sessionGoal }),
    ...(options.planSummary === undefined ? {} : { planSummary: options.planSummary }),
    ...(options.recoveryInstructions === undefined
      ? {}
      : { recoveryInstructions: options.recoveryInstructions }),
  });

  return {
    promptVersion: MEMORY_PROMPT_VERSION,
    renderedInstructions,
    approvedMemory,
    contextManifest: buildContextManifest({
      localIndexHits: keptHits,
      memoryIdsByPath: memoryIdsByPathOf(approvedMemory),
    }),
    promptHash: sha256(renderedInstructions),
    excluded: preview.excluded,
  };
};

/**
 * Attach this machine's index hits to a package the backend built.
 *
 * WHY A MERGE AND NOT A REBUILD
 *
 * The backend owns the memory: it has the projection, the policy and the approved
 * items, and the client has none of them. So the client cannot build the package,
 * and the backend must not build the index — it has no checkout and must never be
 * sent one. The merge is the only shape that keeps both true: the server's prompt
 * and hash are returned untouched, and the client adds the hits it found to the
 * manifest.
 *
 * The prompt hash is deliberately not recomputed. It is the hash of what the agent
 * was told, and the agent is told the same thing either way — the manifest is a
 * separate artifact that records what was offered, not what was said.
 *
 * Idempotent: a hit whose path and range are already in the manifest is not added
 * twice, so attaching the same hits to the same package twice changes nothing.
 */
export const attachLocalContext = (options: {
  readonly memoryPackage: AgentStartMemoryPackage;
  readonly localIndexHits: readonly IndexHit[];
  readonly removedHitIds?: readonly string[];
}): AgentStartMemoryPackage => {
  const removed = new Set(options.removedHitIds ?? []);
  const present = new Set(options.memoryPackage.contextManifest.entries.map(manifestKeyOf));
  const added = options.localIndexHits.filter(
    (hit) => !removed.has(hit.id) && !present.has(`${hit.path}:${hit.startLine}:${hit.endLine}`),
  );

  if (added.length === 0) {
    return options.memoryPackage;
  }

  const local = buildContextManifest({
    localIndexHits: added,
    memoryIdsByPath: memoryIdsByPathOf(options.memoryPackage.approvedMemory),
  });

  return {
    ...options.memoryPackage,
    contextManifest: {
      entries: [...options.memoryPackage.contextManifest.entries, ...local.entries].slice(
        0,
        MAX_MANIFEST_ENTRIES,
      ),
      approxBytes: options.memoryPackage.contextManifest.approxBytes + local.approxBytes,
    },
  };
};
