import {
  createGitPort,
  type LocalContextResult,
  localContextHits,
  openIndexStore,
  type ReindexResult,
  reindex,
} from "@codehaven/index-core";

/**
 * The local index, opened once per workspace and asked for hits.
 *
 * WHY THIS IS A CACHE AND MAY BE THROWN AWAY
 *
 * Everything in `indexPath` is a function of the checkout plus `index-core`: the
 * file list, the chunks and the commit they were read at. Losing it costs one
 * rescan and nothing else, which is why the store is allowed to drop its tables
 * on a schema mismatch and why this module never treats an index failure as a
 * data failure. The workspace folder is the source of truth; the SQLite file is a
 * way to avoid reading it twice.
 *
 * WHY `hitsFor` IS SYNCHRONOUS
 *
 * SQLite is on this machine and answers in microseconds; the only genuinely slow
 * part of indexing is reading the checkout, and that happens exactly once, in the
 * awaited `reindex` below. So the flow is: await the open (which brings the index
 * up to date), then ask for hits as many times as the prompt changes. Making
 * `hitsFor` async would put a promise between the caller and an answer that is
 * already in memory, and would suggest work is happening that is not.
 *
 * WHERE THE PIPELINE LIVES
 *
 * Not here. Scanning, screening and ranking belong to `index-core`; this file only
 * owns the lifetime of the store — open it, bring it up to date, hand out a
 * synchronous query, close it — so the extension has one place to hold the handle
 * rather than one per caller.
 */

export type LocalIndexOptions = {
  readonly root: string;
  /** Where the cache lives. Losing it costs a rescan, never data. */
  readonly indexPath: string;
  readonly force?: boolean;
};

export type LocalIndex = {
  readonly hitsFor: (prompt: string) => LocalContextResult;
  readonly close: () => void;
};

export type OpenLocalIndex = {
  readonly index: LocalIndex;
  /** What the opening reindex did, so a caller can report it rather than guess. */
  readonly result: ReindexResult;
};

export const openLocalIndex = async (options: LocalIndexOptions): Promise<OpenLocalIndex> => {
  const store = openIndexStore({ path: options.indexPath });
  const result = await reindex({
    root: options.root,
    store,
    git: createGitPort(),
    ...(options.force === undefined ? {} : { force: options.force }),
  });

  return {
    index: {
      hitsFor: (prompt) => localContextHits({ store, userPrompt: prompt }),
      close: () => store.close(),
    },
    result,
  };
};
