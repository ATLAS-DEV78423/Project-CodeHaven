/// <reference types="node" />
import type { IndexHit } from "@codehaven/contracts";
import { searchIndex } from "./search.ts";
import type { IndexStore } from "./store.ts";

/**
 * The hits this machine will offer for one prompt.
 *
 * WHY THERE IS A BUDGET ON TOP OF THE HIT LIMIT
 *
 * `searchIndex` already caps how many hits a query returns, but a hit may carry an
 * excerpt of up to 2,000 characters and fifty of those is a hundred kilobytes of
 * code aimed at a prompt that also has memory, instructions and a conversation to
 * hold. The budget is the real bound: a hit that does not fit is skipped rather
 * than truncated, and how many were skipped is reported rather than silently
 * forgotten — "your file is not in the context" has an answer.
 *
 * The excerpt is the only thing measured, because it is the only part of a hit
 * that could reach a prompt. A path and a line range cost nothing worth counting.
 */

/** The most excerpt text one prompt may carry from the local index. */
export const LOCAL_CONTEXT_MAX_BYTES = 16_000;

export type LocalContextOptions = {
  readonly store: IndexStore;
  /** What the user asked for. The index is searched with it, not with a summary. */
  readonly userPrompt: string;
  readonly limit?: number;
  readonly maxBytes?: number;
};

export type LocalContextResult = {
  readonly hits: readonly IndexHit[];
  /** Hits that were found and ranked but did not fit the budget. */
  readonly dropped: number;
};

export const localContextHits = (options: LocalContextOptions): LocalContextResult => {
  const maxBytes = options.maxBytes ?? LOCAL_CONTEXT_MAX_BYTES;
  const found = searchIndex({
    store: options.store,
    query: options.userPrompt,
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  });

  const hits: IndexHit[] = [];
  let bytes = 0;
  let dropped = 0;

  for (const hit of found) {
    const size = Buffer.byteLength(hit.excerpt, "utf8");
    if (bytes + size > maxBytes) {
      dropped += 1;
      continue;
    }
    hits.push(hit);
    bytes += size;
  }

  return { hits, dropped };
};
