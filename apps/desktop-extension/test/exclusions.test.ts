import assert from "node:assert/strict";
import test from "node:test";
import {
  createExclusions,
  type ExclusionStore,
  parseExcludedIds,
  splitExclusions,
} from "../src/shell/exclusions.ts";

/**
 * A store that is a map, with the writes recorded.
 *
 * The real store is the editor's per-workspace state, whose `update` is a
 * thenable; this one settles immediately, which is what lets the toggle tests
 * be about the toggle rather than about a queue.
 */
const createStore = (
  initial: readonly string[] = [],
): ExclusionStore & { readonly written: string[][] } => {
  let current: readonly string[] = [...initial];
  const written: string[][] = [];
  return {
    written,
    read: async () => current,
    write: async (ids) => {
      current = [...ids];
      written.push([...ids]);
    },
  };
};

const MEMORY_ID = "memory:11111111-1111-4111-8111-111111111111";
const HIT_ID = "hit:chunk-42";

test("a toggle takes an id out, and the same toggle puts it back", async () => {
  const store = createStore();
  const exclusions = createExclusions(store);

  assert.deepEqual(await exclusions.read(), []);
  assert.deepEqual(await exclusions.toggle(MEMORY_ID), [MEMORY_ID]);
  assert.deepEqual(await exclusions.read(), [MEMORY_ID]);
  assert.deepEqual(await exclusions.toggle(MEMORY_ID), []);
  assert.deepEqual(await exclusions.read(), []);
});

test("every toggle writes the store, so a restart keeps what was taken out", async () => {
  const store = createStore();
  const exclusions = createExclusions(store);

  await exclusions.toggle(MEMORY_ID);
  await exclusions.toggle(HIT_ID);

  assert.deepEqual(store.written, [[MEMORY_ID], [MEMORY_ID, HIT_ID]]);
});

test("two rapid toggles cannot both compute from the same list", async () => {
  // The store settles writes in order, so the second toggle reads the list the
  // first one wrote — not the list it also started from, which would lose the
  // first exclusion without a word.
  const store = createStore();
  const exclusions = createExclusions(store);

  const [first, second] = await Promise.all([
    exclusions.toggle(MEMORY_ID),
    exclusions.toggle(HIT_ID),
  ]);

  assert.deepEqual(first, [MEMORY_ID]);
  // The second answer contains the first's id: it saw the first write.
  assert.deepEqual(second, [MEMORY_ID, HIT_ID]);
  assert.deepEqual(await exclusions.read(), [MEMORY_ID, HIT_ID]);
});

test("a store this build cannot parse reads as no exclusions", async () => {
  const store: ExclusionStore = {
    read: async () => parseExcludedIds({ not: "an array of ids" }),
    write: async () => {},
  };
  const exclusions = createExclusions(store);

  assert.deepEqual(await exclusions.read(), []);
});

test("a foreign key in the store is dropped rather than applied", async () => {
  // The worst case of an unreadable store is taking something out again; the
  // alternative is a key that silently excludes context nobody excluded.
  assert.deepEqual(parseExcludedIds([MEMORY_ID, "excluded:something", 42, null]), [MEMORY_ID]);
});

test("a toggle of an id the surface never produced changes nothing", async () => {
  const store = createStore([MEMORY_ID]);
  const exclusions = createExclusions(store);

  assert.deepEqual(await exclusions.toggle("excluded:whatever"), [MEMORY_ID]);
  assert.deepEqual(store.written, []);
});

test("the split recovers the two id lists the flow takes", () => {
  assert.deepEqual(splitExclusions([MEMORY_ID, HIT_ID]), {
    memoryIds: ["11111111-1111-4111-8111-111111111111"],
    hitIds: ["chunk-42"],
  });
});

test("two stores never share a list, which is what per-workspace means", async () => {
  // The separation itself is the host's workspace state; what this proves is
  // that nothing in the exclusions reaches around its store to find another.
  const first = createExclusions(createStore());
  const second = createExclusions(createStore());

  await first.toggle(MEMORY_ID);

  assert.deepEqual(await first.read(), [MEMORY_ID]);
  assert.deepEqual(await second.read(), []);
});
