import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { type LocalIndex, openLocalIndex } from "../src/session/local-index.ts";

/**
 * The extension's handle on the local index: open, reindex, ask, close.
 *
 * These run against a real checkout-shaped directory and a real SQLite file,
 * because the claims being made are about what reaches a prompt and what stays out
 * of the cache — a fake store could satisfy either without evidence. The temp tree
 * is not a git repository, which is also the interesting case: no HEAD to skip on,
 * so the scan runs.
 */

/** A temp directory holding the given repo-relative files. */
const makeTree = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "codehaven-local-index-"));
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path);
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, text, "utf8");
  }
  return root;
};

/** A temp directory to hold the cache, kept apart from the tree it describes. */
const makeCache = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "codehaven-local-index-cache-"));

test("a prompt finds the file it names, at the lines the hit describes", async (t) => {
  const root = await makeTree({ "src/reindex.ts": "export const reindexLoop = () => 1;\n" });
  const cache = await makeCache();
  const opened = await openLocalIndex({ root, indexPath: join(cache, "index.sqlite") });
  t.after(async () => {
    opened.index.close();
    await rm(root, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  });

  // No repository here, so nothing can be skipped: the first open scans.
  assert.equal(opened.result.status, "scanned");

  const result = opened.index.hitsFor("reindex loop");
  assert.equal(result.dropped, 0);
  const hit = result.hits[0];
  assert.ok(hit !== undefined, "no hit for a prompt that names the declaration");
  assert.equal(hit.path, "src/reindex.ts");
  assert.equal(hit.startLine, 1);
  assert.equal(hit.endLine, 1);
});

test("a credential-shaped chunk is withheld, and searching for it finds nothing", async (t) => {
  const secret = 'const KEY = "sk-live-abcdef0123456789abcdef0123456789";';
  const root = await makeTree({ "src/config.ts": `${secret}\n` });
  const cache = await makeCache();
  const opened = await openLocalIndex({ root, indexPath: join(cache, "index.sqlite") });
  t.after(async () => {
    opened.index.close();
    await rm(root, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  });

  assert.equal(opened.result.status, "scanned");
  if (opened.result.status !== "scanned") {
    return;
  }
  // Withheld, not redacted: the chunk never reached the cache, so there is no
  // version of this file in the index that carries a masked copy of the key.
  assert.equal(opened.result.searchable.withheldChunks, 1);

  assert.deepEqual(opened.index.hitsFor("sk-live-abcdef0123456789abcdef0123456789"), {
    hits: [],
    dropped: 0,
  });
});

test("closing is safe, and the cache file is reused by the next open", async (t) => {
  const root = await makeTree({ "src/reindex.ts": "export const reindexLoop = () => 1;\n" });
  const cache = await makeCache();
  const indexPath = join(cache, "index.sqlite");
  // The handle the hook has to close before the file can go: Windows refuses to
  // delete a SQLite file that is still open, so one hook owns both steps.
  let open: LocalIndex | undefined;
  t.after(async () => {
    open?.close();
    await rm(root, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  });

  const first = await openLocalIndex({ root, indexPath });
  open = first.index;
  first.index.close();
  open = undefined;

  // The same file, opened again: a cache that could not be reopened would make
  // every extension restart a full scan.
  const second = await openLocalIndex({ root, indexPath });
  open = second.index;

  const result = second.index.hitsFor("reindex loop");
  assert.equal(result.hits[0]?.path, "src/reindex.ts");
  assert.equal(result.dropped, 0);
});
