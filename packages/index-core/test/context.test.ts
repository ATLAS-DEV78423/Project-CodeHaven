/// <reference types="node" />
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { chunkFile } from "../src/chunk.ts";
import { LOCAL_CONTEXT_MAX_BYTES, localContextHits } from "../src/context.ts";
import { openIndexStore } from "../src/store.ts";

/**
 * The producer: what this machine offers for one prompt, and the budget it offers
 * it under.
 */

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const indexOf = (files: Readonly<Record<string, string>>) => {
  const store = openIndexStore({ path: ":memory:" });
  for (const [path, text] of Object.entries(files)) {
    const bytes = Buffer.from(text, "utf8");
    const hash = sha256(bytes);
    const chunked = chunkFile({ path, bytes });
    store.upsert([{ path, size: bytes.byteLength, contentHash: hash, modifiedAt: 1 }]);
    store.replaceChunks(path, hash, chunked.chunks, chunked.symbols);
  }
  return store;
};

/** A file whose single chunk is four short lines, so an excerpt has a known size. */
const smallFile = (word: string): string =>
  [`const ${word} = 1;`, "const second = 2;", "const third = 3;", "const fourth = 4;"].join("\n");

test("the prompt is what the index is searched with", () => {
  const store = indexOf({ "src/a.ts": "export function reindexLoop(): void {}\n" });
  try {
    const result = localContextHits({ store, userPrompt: "how does reindexLoop work" });

    assert.equal(result.hits[0]?.path, "src/a.ts");
    assert.equal(result.hits[0]?.reason, "symbol");
    assert.equal(result.dropped, 0);
  } finally {
    store.close();
  }
});

test("an empty prompt offers nothing, rather than everything", () => {
  const store = indexOf({ "src/a.ts": smallFile("alpha") });
  try {
    assert.deepEqual(localContextHits({ store, userPrompt: "" }), { hits: [], dropped: 0 });
    assert.deepEqual(localContextHits({ store, userPrompt: "!!!" }), { hits: [], dropped: 0 });
  } finally {
    store.close();
  }
});

test("the byte budget cuts the offer, and counts what it cut", () => {
  const store = indexOf({
    "src/a.ts": smallFile("alpha"),
    "src/b.ts": smallFile("alpha"),
    "src/c.ts": smallFile("alpha"),
  });
  try {
    const full = localContextHits({ store, userPrompt: "alpha" });
    assert.equal(full.hits.length, 3);

    const perHit = Buffer.byteLength(full.hits[0]?.excerpt ?? "", "utf8");
    assert.ok(perHit > 0);

    const budgeted = localContextHits({
      store,
      userPrompt: "alpha",
      maxBytes: perHit * 2,
    });
    assert.equal(budgeted.hits.length, 2);
    assert.equal(budgeted.dropped, 1);
  } finally {
    store.close();
  }
});

test("a hit that does not fit is skipped rather than truncated", () => {
  const store = indexOf({ "src/a.ts": smallFile("alpha") });
  try {
    const result = localContextHits({ store, userPrompt: "alpha", maxBytes: 10 });

    // Half an excerpt is not a smaller excerpt: it is a line range that no longer
    // matches the text, so the hit is left out and the count says so.
    assert.deepEqual(result, { hits: [], dropped: 1 });
  } finally {
    store.close();
  }
});

test("the default budget is large enough for a real prompt and bounded anyway", () => {
  assert.ok(LOCAL_CONTEXT_MAX_BYTES >= 8_000);
  assert.ok(LOCAL_CONTEXT_MAX_BYTES <= 64_000);
});
