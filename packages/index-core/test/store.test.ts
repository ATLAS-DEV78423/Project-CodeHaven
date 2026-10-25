/// <reference types="node" />
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { INDEX_SCHEMA_VERSION, openIndexStore } from "../src/store.ts";

/**
 * The store, against real SQLite.
 *
 * `":memory:"` where the test does not need to reopen the file, and a temporary
 * file where it does — the schema-version behaviour is only observable across two
 * opens.
 */

const file = (
  overrides: Partial<{ path: string; contentHash: string; size: number; modifiedAt: number }> = {},
) => ({
  path: "src/index.ts",
  contentHash: "a".repeat(64),
  size: 10,
  modifiedAt: 1_700_000_000_000,
  ...overrides,
});

test("files come back in path order, whatever order they went in", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([
      file({ path: "b.ts", contentHash: "b".repeat(64) }),
      file({ path: "a.ts", contentHash: "a".repeat(64) }),
    ]);
    assert.deepEqual(
      store.files().map((entry) => entry.path),
      ["a.ts", "b.ts"],
    );
    assert.equal(store.get("a.ts")?.contentHash, "a".repeat(64));
    assert.equal(store.get("missing.ts"), undefined);
  } finally {
    store.close();
  }
});

test("upserting the same path replaces it rather than adding a second row", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file({ contentHash: "a".repeat(64) })]);
    store.upsert([file({ contentHash: "b".repeat(64), size: 20 })]);
    assert.equal(store.files().length, 1);
    assert.equal(store.get("src/index.ts")?.contentHash, "b".repeat(64));
    assert.equal(store.get("src/index.ts")?.size, 20);
  } finally {
    store.close();
  }
});

test("a file that is no longer in the tree is removed, and counted", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file({ path: "a.ts" }), file({ path: "b.ts" }), file({ path: "c.ts" })]);
    const removed = store.removeMissing(["a.ts", "c.ts"]);
    assert.equal(removed, 1);
    assert.deepEqual(
      store.files().map((entry) => entry.path),
      ["a.ts", "c.ts"],
    );
    // Nothing to remove is a zero, not a rewrite.
    assert.equal(store.removeMissing(["a.ts", "c.ts"]), 0);
  } finally {
    store.close();
  }
});

test("a cache written by a different schema is dropped rather than migrated", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "codehaven-store-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const databasePath = path.join(directory, "index.sqlite");

  const first = openIndexStore({ path: databasePath });
  first.upsert([file()]);
  assert.equal(first.files().length, 1);
  first.close();

  // An older (or newer) build's cache: the version is what makes the shape
  // checkable, so a mismatch has to be observable without reading the DDL.
  const raw = new DatabaseSync(databasePath);
  raw
    .prepare("update index_meta set value = ? where key = 'schema_version'")
    .run(String(INDEX_SCHEMA_VERSION + 1));
  raw.close();

  const reopened = openIndexStore({ path: databasePath });
  try {
    // The content is derivable from the checkout, so it is rebuilt empty rather
    // than migrated: a migration here would be code that only runs on upgrade.
    assert.deepEqual(reopened.files(), []);
  } finally {
    reopened.close();
  }
});

const HASH = "a".repeat(64);

const chunk = (startLine: number, text: string) => ({
  startLine,
  endLine: startLine + text.split("\n").length - 1,
  text,
});

test("chunks are replaced rather than merged, so a shorter file leaves no orphan lines", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file()]);
    store.replaceChunks(
      "src/index.ts",
      HASH,
      [chunk(1, "const a = 1;"), chunk(2, "const b = 2;")],
      [],
    );
    assert.equal(store.chunkCount(), 2);

    // The file lost a line: the second chunk describes text that no longer exists,
    // and a merge would keep serving it.
    store.replaceChunks("src/index.ts", HASH, [chunk(1, "const a = 1;")], []);
    assert.equal(store.chunkCount(), 1);
    assert.deepEqual(
      store.chunksOf("src/index.ts").map((entry) => entry.text),
      ["const a = 1;"],
    );
  } finally {
    store.close();
  }
});

test("deleting a file's text removes it from the lexical index, not just the table", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file()]);
    store.replaceChunks("src/index.ts", HASH, [chunk(1, "const needle = 1;")], []);
    assert.equal(store.searchText('"needle"*', 10).length, 1);

    assert.equal(store.deleteChunks(["src/index.ts"]), 1);
    // The FTS table has its own copy of the tokens; deleting the row without the
    // body would leave a match pointing at a chunk that is gone.
    assert.deepEqual(store.searchText('"needle"*', 10), []);
    assert.equal(store.chunkCount(), 0);
  } finally {
    store.close();
  }
});

test("a symbol is replaced with its file", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file()]);
    store.replaceChunks(
      "src/index.ts",
      HASH,
      [chunk(1, "export const needle = 1;")],
      [{ name: "needle", kind: "variable", line: 1 }],
    );
    assert.equal(store.symbolsMatching(["needle"], 10).length, 1);

    store.replaceChunks(
      "src/index.ts",
      HASH,
      [chunk(1, "export const other = 1;")],
      [{ name: "other", kind: "variable", line: 1 }],
    );
    assert.deepEqual(store.symbolsMatching(["needle"], 10), []);
    assert.equal(store.symbolsMatching(["other"], 10).length, 1);
  } finally {
    store.close();
  }
});

test("text whose file is no longer indexed is invisible, and then swept", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([file()]);
    store.replaceChunks("src/index.ts", HASH, [chunk(1, "const needle = 1;")], []);

    store.removeMissing([]);
    assert.deepEqual(store.files(), []);
    // The chunk survived the row deletion — a crash between the two writes leaves
    // exactly this — and search must not serve it.
    assert.equal(store.chunkCount(), 1);
    assert.deepEqual(store.searchText('"needle"*', 10), []);

    assert.equal(store.pruneOrphans(), 1);
    assert.equal(store.chunkCount(), 0);
  } finally {
    store.close();
  }
});
