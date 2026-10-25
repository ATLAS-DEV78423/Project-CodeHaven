import type { IndexedFile } from "./scan.ts";

/**
 * The difference between the index and the tree.
 *
 * A rescan that writes every row is a rescan that touches every row, and the
 * point of the index is to avoid doing work proportional to the repository when
 * almost nothing changed. This is the diff that makes the write proportional to
 * the *change*: the store is handed the files that differ and the paths that went
 * away, and nothing else.
 *
 * THE HASH IS THE IDENTITY, NOT THE MTIME
 *
 * A touched file has a new mtime and identical content. Comparing mtimes would call
 * that a modification, rewrite the row, and — once retrieval exists — invalidate
 * chunks that did not change. Comparing the sha256 says "same file", which is what
 * a cache wants to hear.
 */
export type ReconcilePlan = {
  /** Files the index does not have. */
  readonly added: readonly IndexedFile[];
  /** Files the index has, with different content. */
  readonly modified: readonly IndexedFile[];
  /** Paths the index has that the tree no longer does. */
  readonly removed: readonly string[];
  /** How many files were already identical. */
  readonly unchanged: number;
};

/**
 * Compare what the index holds with what the scan found.
 *
 * Both sides are keyed by path, and the result is deterministic: the same two
 * inputs produce the same plan in the same order, so a plan can be logged,
 * asserted on, and compared between runs.
 */
export const reconcile = (
  previous: readonly IndexedFile[],
  next: readonly IndexedFile[],
): ReconcilePlan => {
  const before = new Map(previous.map((file) => [file.path, file]));
  const after = new Set(next.map((file) => file.path));

  const added: IndexedFile[] = [];
  const modified: IndexedFile[] = [];
  let unchanged = 0;

  for (const file of next) {
    const known = before.get(file.path);
    if (known === undefined) {
      added.push(file);
    } else if (known.contentHash !== file.contentHash) {
      modified.push(file);
    } else {
      unchanged += 1;
    }
  }

  const removed = previous
    .filter((file) => !after.has(file.path))
    .map((file) => file.path)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

  return { added, modified, removed, unchanged };
};
