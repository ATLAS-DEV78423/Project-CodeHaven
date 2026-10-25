/// <reference types="node" />
import assert from "node:assert/strict";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { GitPort } from "../src/git.ts";
import { INDEXED_HEAD_KEY, reindex } from "../src/reindex.ts";
import { searchIndex } from "../src/search.ts";
import { openIndexStore } from "../src/store.ts";

/**
 * The reindex loop, against a real filesystem and a fake git.
 *
 * The fake is the point: the interesting behaviour is what the index does when the
 * head moves, when the tree is dirty, and when neither happened — and those are
 * three states a test can state directly instead of constructing a repository for.
 * `git.test.ts` proves the real port against real git; this file proves the loop.
 */

const HEAD = "a".repeat(40);
const NEXT = "b".repeat(40);

const fakeGit = (state: { head?: string; clean?: boolean }): GitPort => ({
  head: async () => state.head,
  isClean: async () => state.clean ?? true,
  changedBetween: async () => [],
});

const withFixture = async (t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<{ root: string; store: ReturnType<typeof openIndexStore> }> => {
  const root = await mkdtemp(path.join(tmpdir(), "codehaven-reindex-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const store = openIndexStore({ path: ":memory:" });
  t.after(async () => {
    store.close();
  });
  await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
  await writeFile(path.join(root, "b.ts"), "export const b = 1;\n");
  return { root, store };
};

test("the first run indexes everything and remembers the head", async (t) => {
  const { root, store } = await withFixture(t);

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }) });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }
  assert.equal(result.plan.added.length, 2);
  assert.equal(result.plan.modified.length, 0);
  assert.equal(result.truncated, false);
  assert.equal(store.files().length, 2);
  assert.equal(store.meta(INDEXED_HEAD_KEY), HEAD);
});

test("an unchanged head with a clean tree skips the scan", async (t) => {
  const { root, store } = await withFixture(t);
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });

  const again = await reindex({ root, store, git: fakeGit({ head: HEAD, clean: true }) });
  assert.equal(again.status, "skipped");
  assert.equal(again.status === "skipped" ? again.reason : "", "head-unchanged");
});

test("an unchanged head with a dirty tree scans, because the tree changed anyway", async (t) => {
  const { root, store } = await withFixture(t);
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });

  await writeFile(path.join(root, "a.ts"), "export const a = 2;\n");
  const result = await reindex({ root, store, git: fakeGit({ head: HEAD, clean: false }) });

  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }
  // One modified, one unchanged, nothing added: the write is proportional to the
  // edit rather than to the repository.
  assert.deepEqual(
    result.plan.modified.map((file) => file.path),
    ["a.ts"],
  );
  assert.equal(result.plan.unchanged, 1);
  assert.equal(store.get("a.ts")?.contentHash.length, 64);
});

test("a new commit rescans and writes only what moved", async (t) => {
  const { root, store } = await withFixture(t);
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });

  await writeFile(path.join(root, "b.ts"), "export const b = 2;\n");
  await writeFile(path.join(root, "c.ts"), "export const c = 1;\n");
  await unlink(path.join(root, "a.ts"));

  const result = await reindex({ root, store, git: fakeGit({ head: NEXT }) });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }
  assert.deepEqual(
    result.plan.added.map((file) => file.path),
    ["c.ts"],
  );
  assert.deepEqual(
    result.plan.modified.map((file) => file.path),
    ["b.ts"],
  );
  assert.deepEqual(result.plan.removed, ["a.ts"]);
  assert.deepEqual(
    store.files().map((file) => file.path),
    ["b.ts", "c.ts"],
  );
  assert.equal(store.meta(INDEXED_HEAD_KEY), NEXT);
});

test("force scans even when the head and the tree agree", async (t) => {
  const { root, store } = await withFixture(t);
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }), force: true });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }
  // A forced rescan still writes nothing when nothing changed: force defeats the
  // skip, not the diff.
  assert.deepEqual(result.plan.added, []);
  assert.deepEqual(result.plan.modified, []);
  assert.equal(result.plan.unchanged, 2);
});

test("a directory that is not a repository scans every time and stores no head", async (t) => {
  const { root, store } = await withFixture(t);

  const first = await reindex({ root, store, git: fakeGit({}) });
  assert.equal(first.status, "scanned");
  assert.equal(store.meta(INDEXED_HEAD_KEY), undefined);

  // No head means no skip, so the second run scans too — and finds the edit.
  await writeFile(path.join(root, "a.ts"), "export const a = 3;\n");
  const second = await reindex({ root, store, git: fakeGit({}) });
  assert.equal(second.status, "scanned");
  if (second.status !== "scanned") {
    return;
  }
  assert.deepEqual(
    second.plan.modified.map((file) => file.path),
    ["a.ts"],
  );
});

/**
 * The text half of a reindex: what a scan stores, and what it stops storing.
 *
 * The reindex loop is the only writer of text, so these are the tests that decide
 * whether a query can return something the checkout no longer contains.
 */

test("a scan stores text, so a query finds what was indexed", async (t) => {
  const { root, store } = await withFixture(t);
  await writeFile(path.join(root, "a.ts"), "export function aardvark(): void {}\n");

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }) });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }

  assert.ok(result.searchable.chunks > 0);
  assert.ok(result.searchable.symbols > 0);
  const hits = searchIndex({ store, query: "aardvark" });
  assert.equal(hits[0]?.path, "a.ts");
  assert.equal(hits[0]?.reason, "symbol");
});

test("a modified file's old text is gone, and the new text is what a query finds", async (t) => {
  const { root, store } = await withFixture(t);
  await writeFile(path.join(root, "a.ts"), "export const aardvark = 1;\n");
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });
  assert.equal(searchIndex({ store, query: "aardvark" }).length, 1);

  await writeFile(path.join(root, "a.ts"), "export const pangolin = 1;\n");
  await reindex({ root, store, git: fakeGit({ head: HEAD, clean: false }) });

  // This is the failure the whole index exists to avoid: a hit for a word the file
  // no longer contains, served as if it were current.
  assert.deepEqual(searchIndex({ store, query: "aardvark" }), []);
  assert.equal(searchIndex({ store, query: "pangolin" }).length, 1);
});

test("a removed file's text is not searchable", async (t) => {
  const { root, store } = await withFixture(t);
  await writeFile(path.join(root, "a.ts"), "export const aardvark = 1;\n");
  await reindex({ root, store, git: fakeGit({ head: HEAD }) });

  await unlink(path.join(root, "a.ts"));
  await reindex({ root, store, git: fakeGit({ head: NEXT }) });

  assert.deepEqual(searchIndex({ store, query: "aardvark" }), []);
  assert.equal(store.get("a.ts"), undefined);
});

test("a chunk that looks like a credential is withheld, counted, and not stored", async (t) => {
  const { root, store } = await withFixture(t);
  const secret = `sk-${"a".repeat(24)}`;
  await writeFile(path.join(root, "config.ts"), `export const key = "${secret}";\n`);

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }) });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }

  assert.equal(result.searchable.withheldChunks, 1);
  // The file is still indexed — it is a real file — but its text never reached the
  // cache, which is the difference between "not searchable" and "not present".
  assert.ok(store.get("config.ts") !== undefined);
  assert.deepEqual(store.chunksOf("config.ts"), []);
  assert.equal(JSON.stringify(store.chunksOf("config.ts")).includes(secret), false);
});

test("a file that is not text is indexed and not searchable, and the count says so", async (t) => {
  const { root, store } = await withFixture(t);
  await writeFile(path.join(root, "blob.txt"), Buffer.from([0x61, 0x00, 0x62]));

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }) });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }

  assert.equal(result.searchable.nonTextFiles, 1);
  assert.ok(store.get("blob.txt") !== undefined);
  assert.deepEqual(store.chunksOf("blob.txt"), []);
});

test("text left behind by an interrupted run is swept on the next one", async (t) => {
  const { root, store } = await withFixture(t);
  // A chunk whose file never got its row: what a crash between the two writes
  // leaves behind, and what would otherwise be searchable forever.
  store.replaceChunks(
    "ghost.ts",
    "a".repeat(64),
    [{ startLine: 1, endLine: 1, text: "ghost" }],
    [],
  );

  const result = await reindex({ root, store, git: fakeGit({ head: HEAD }), force: true });
  assert.equal(result.status, "scanned");
  if (result.status !== "scanned") {
    return;
  }

  assert.equal(result.searchable.prunedChunks, 1);
  assert.equal(store.chunkCount(), 2);
});
