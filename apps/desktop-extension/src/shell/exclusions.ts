/**
 * What the person took out of the context preview, and where that lives.
 *
 * WHY THE EXCLUSIONS BELONG TO THE CHECKOUT, NOT THE MACHINE
 *
 * A row that was taken out is a fact about one repository: "this file's excerpt
 * is not offered here". The same person opens other folders in the same editor,
 * and a machine-wide store would take a hit out of every one of them — including
 * the repositories it was never taken out of. So the store is the workspace's
 * own state (per-workspace, in the editor), never a settings file: settings
 * sync, get committed by accident, and show up in a support bundle.
 *
 * WHY THE STORE IS ASYNC AND THE TOGGLE READS THROUGH
 *
 * The editor's workspace state is a `Memento`, whose `update` is a thenable.
 * The store says so rather than hiding it, and every read and toggle goes
 * through one queue: the toggle reads the current list, mutates it and writes
 * it back, so two rapid clicks cannot both compute from the same list and the
 * first is never silently lost. There is no cache to fall out of step with the
 * store, because there is no cache.
 *
 * AN UNREADABLE STORE IS AN EMPTY ONE
 *
 * A blob this build cannot parse — another version's format, a foreign key, a
 * hand-edited file — reads as no exclusions. The worst case is that a person
 * takes something out again; the alternative is a key that silently excludes
 * context nobody excluded.
 */

/** The row-id prefixes `session/context-preview.ts` assigns. */
const MEMORY_PREFIX = "memory:";
const HIT_PREFIX = "hit:";

/** One exclusion id: the row it was taken from, which is also its identity. */
const isExclusionId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > MEMORY_PREFIX.length &&
  (value.startsWith(MEMORY_PREFIX) || value.startsWith(HIT_PREFIX));

/** The ids a stored value carries, or none when it cannot be read. */
export const parseExcludedIds = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter(isExclusionId) : [];

/** The exclusions as the two lists the flow takes them in. */
export type SplitExclusions = {
  readonly memoryIds: readonly string[];
  readonly hitIds: readonly string[];
};

/**
 * Split the stored ids by the section they came from.
 *
 * The prefixes are the row ids `deriveContextPreview` assigns; stripping them
 * recovers the ids the flow and the manifest use. An id with neither prefix
 * cannot survive `parseExcludedIds`, so nothing is silently dropped here.
 */
export const splitExclusions = (ids: readonly string[]): SplitExclusions => ({
  memoryIds: ids
    .filter((id) => id.startsWith(MEMORY_PREFIX))
    .map((id) => id.slice(MEMORY_PREFIX.length)),
  hitIds: ids.filter((id) => id.startsWith(HIT_PREFIX)).map((id) => id.slice(HIT_PREFIX.length)),
});

/** Where the exclusions persist. One store per workspace. */
export interface ExclusionStore {
  read(): Promise<readonly string[]>;
  write(ids: readonly string[]): Promise<void>;
}

/** The person's exclusions, read and toggled through the store. */
export interface Exclusions {
  read(): Promise<readonly string[]>;
  /** Take an id out, or put it back. Returns the list as it now stands. */
  toggle(id: string): Promise<readonly string[]>;
}

export const createExclusions = (store: ExclusionStore): Exclusions => {
  // One operation at a time. Two rapid clicks must not both compute from the
  // same list — the first toggle would be silently lost — so reads and toggles
  // share a queue rather than a cache: the store stays the only state, and a
  // read that starts after a write sees what the write left.
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  return {
    read: () => serialized(() => store.read().then(parseExcludedIds)),

    toggle: (id) =>
      serialized(async () => {
        if (!isExclusionId(id)) {
          // A row the surface did not produce is not an exclusion this build
          // made; writing it would persist a key nobody chose.
          return store.read().then(parseExcludedIds);
        }
        const current = await store.read().then(parseExcludedIds);
        const next = current.includes(id)
          ? current.filter((entry) => entry !== id)
          : [...current, id];
        await store.write(next);
        return next;
      }),
  };
};
