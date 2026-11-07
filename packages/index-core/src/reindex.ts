/// <reference types="node" />
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chunkFile } from "./chunk.ts";
import type { GitPort } from "./git.ts";
import { absolutePathOf } from "./paths.ts";
import { type ReconcilePlan, reconcile } from "./reconcile.ts";
import { scanRepository } from "./scan.ts";
import type { IndexStore } from "./store.ts";

/**
 * Bring the index up to date with the checkout, doing as little as possible.
 *
 * THE SKIP IS THE FEATURE
 *
 * The cheapest index update is the one that does not happen. A HEAD that matches
 * the last indexed commit **and** a clean working tree means the files are the
 * ones the index already read — so the scan is skipped and the call returns in one
 * `git rev-parse` and one `git status`. That is the case a watcher hits most: a
 * save that changed nothing, a rebuild, an editor restart.
 *
 * A dirty tree defeats the skip deliberately. HEAD equality proves what is
 * *committed*; it says nothing about an uncommitted edit, and an index that
 * trusted it would serve a retrieval result for a file the user changed five
 * minutes ago.
 *
 * WHEN IT DOES SCAN, IT WRITES THE DIFFERENCE
 *
 * `reconcile` compares hashes, so a touched file with identical content is not a
 * write. The store receives only added and modified rows plus the paths to delete,
 * which keeps the write proportional to the change rather than to the repository.
 * The text follows the same rule: only an added or modified file is read a second
 * time, chunked, and written.
 *
 * THE WRITE ORDER IS THE CRASH RECOVERY
 *
 * Chunks first, rows second, removals last — in that order, for one reason: a
 * search joins `indexed_files`, so a chunk whose row is missing is invisible while
 * a row whose chunks are missing would be a file that looks indexed and returns
 * nothing. A crash between the two leaves garbage the next run sweeps
 * (`pruneOrphans`), never a hit for a file the index does not list, and never a
 * stale excerpt served under a hash that no longer describes it.
 *
 * IDEMPOTENT BY CONSTRUCTION
 *
 * Running it twice in a row is safe: the second call sees the head it just stored,
 * a clean tree, and skips. If a write fails halfway, the next run recomputes the
 * same plan from the store's actual contents and finishes the job.
 */

/** What the run stored, so a caller can report it rather than guess. */
export type SearchableSummary = {
  /** Chunks written for added and modified files. */
  readonly chunks: number;
  readonly symbols: number;
  /** Chunks read but not stored, because they looked like a credential. */
  readonly withheldChunks: number;
  /** Files that decoded as something other than UTF-8 text, so were not chunked. */
  readonly nonTextFiles: number;
  /** Files that changed between the scan and the read; their text was dropped. */
  readonly racedFiles: number;
  /** Orphaned chunks swept from an earlier interrupted run. */
  readonly prunedChunks: number;
};

export type ReindexResult =
  | {
      readonly status: "skipped";
      readonly reason: "head-unchanged";
      readonly head: string;
    }
  | {
      readonly status: "scanned";
      readonly head?: string;
      readonly plan: ReconcilePlan;
      readonly truncated: boolean;
      readonly searchable: SearchableSummary;
    };

export type ReindexOptions = {
  readonly root: string;
  readonly store: IndexStore;
  readonly git: GitPort;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
  /** Scan even when the head and the tree say nothing changed. */
  readonly force?: boolean;
};

/** The metadata key the indexed commit is stored under. */
export const INDEXED_HEAD_KEY = "last_indexed_head";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export const reindex = async (options: ReindexOptions): Promise<ReindexResult> => {
  const { root, store, git } = options;
  const head = await git.head(root);

  if (options.force !== true && head !== undefined && store.meta(INDEXED_HEAD_KEY) === head) {
    // Both halves are required: an unchanged commit with a dirty tree is a tree
    // that changed anyway, and skipping it would serve a stale index.
    if (await git.isClean(root)) {
      return { status: "skipped", reason: "head-unchanged", head };
    }
  }

  const scan = await scanRepository({
    root,
    ...(options.maxFiles === undefined ? {} : { maxFiles: options.maxFiles }),
    ...(options.maxFileBytes === undefined ? {} : { maxFileBytes: options.maxFileBytes }),
  });
  const plan = reconcile(store.files(), scan.files);

  const searchable = {
    chunks: 0,
    symbols: 0,
    withheldChunks: 0,
    nonTextFiles: 0,
    racedFiles: 0,
    prunedChunks: 0,
  };

  /** How many file reads run at once. Same bound as the scan batch. */
  const BATCH = 16;

  const processFile = async (file: (typeof plan.added)[number]): Promise<void> => {
    const absolute = absolutePathOf(root, file.path);
    if (absolute === undefined) {
      return;
    }

    let bytes: Buffer;
    try {
      bytes = await readFile(absolute);
    } catch {
      // It was readable during the scan and is not now. The row still lands, and
      // the next run sees a difference and tries again.
      return;
    }

    // The scan hashed these bytes once; this is a second read, and a file can
    // change between the two. Text stored under a hash that does not describe it
    // is exactly the stale excerpt the index exists not to serve, so the text is
    // dropped rather than mislabelled — and the next run picks the file up as
    // modified, because the row it wrote carries the hash the scan saw.
    if (sha256(bytes) !== file.contentHash) {
      store.deleteChunks([file.path]);
      searchable.racedFiles += 1;
      return;
    }

    const chunked = chunkFile({ path: file.path, bytes });
    if (!chunked.textual) {
      // A file that stopped being text must stop being searchable; the empty
      // replace is what clears the chunks it had.
      store.replaceChunks(file.path, file.contentHash, [], []);
      searchable.nonTextFiles += 1;
      return;
    }

    store.replaceChunks(file.path, file.contentHash, chunked.chunks, chunked.symbols);
    searchable.chunks += chunked.chunks.length;
    searchable.symbols += chunked.symbols.length;
    searchable.withheldChunks += chunked.withheld.length;
  };

  const changed = [...plan.added, ...plan.modified];
  for (let start = 0; start < changed.length; start += BATCH) {
    await Promise.all(changed.slice(start, start + BATCH).map((file) => processFile(file)));
  }

  // Rows before removals' text: a path the index no longer lists is already
  // invisible to search, so the deletion order cannot serve a removed file.
  store.upsert([...plan.added, ...plan.modified]);
  store.removeMissing(scan.files.map((file) => file.path));
  store.deleteChunks(plan.removed);
  searchable.prunedChunks = store.pruneOrphans();

  if (head !== undefined) {
    store.setMeta(INDEXED_HEAD_KEY, head);
  }

  return {
    status: "scanned",
    ...(head === undefined ? {} : { head }),
    plan,
    truncated: scan.truncated,
    searchable,
  };
};
