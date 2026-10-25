/// <reference types="node" />
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { indexHitSchema } from "@codehaven/contracts";
import { chunkFile } from "../src/chunk.ts";
import { MAX_EXCERPT_CHARS, searchIndex } from "../src/search.ts";
import { type IndexStore, openIndexStore } from "../src/store.ts";

/**
 * Retrieval, against a real FTS5 index.
 *
 * The store is `":memory:"` and filled through the same `chunkFile` +
 * `replaceChunks` path `reindex` uses, so what is searched here is what a real run
 * would have written. Nothing is stubbed: an FTS5 query that this file proves works
 * is a query that works.
 */

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** Index a set of `path -> text` pairs the way `reindex` would. */
const indexOf = (files: Readonly<Record<string, string>>): IndexStore => {
  const store = openIndexStore({ path: ":memory:" });

  for (const [path, text] of Object.entries(files)) {
    const bytes = Buffer.from(text, "utf8");
    const hash = sha256(bytes);
    const chunked = chunkFile({ path, bytes });
    // The row first: search joins `indexed_files`, so a chunk without one is
    // deliberately invisible.
    store.upsert([{ path, size: bytes.byteLength, contentHash: hash, modifiedAt: 1 }]);
    store.replaceChunks(path, hash, chunked.chunks, chunked.symbols);
  }

  return store;
};

const withIndex = (files: Readonly<Record<string, string>>, body: (store: IndexStore) => void) => {
  const store = indexOf(files);
  try {
    body(store);
  } finally {
    store.close();
  }
};

test("a query that names a file returns it as exact_path, from the top of the file", () => {
  withIndex({ "src/store.ts": "export const a = 1;\nexport const b = 2;\n" }, (store) => {
    const hits = searchIndex({ store, query: "src/store.ts" });

    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.reason, "exact_path");
    assert.equal(hits[0]?.path, "src/store.ts");
    assert.equal(hits[0]?.startLine, 1);
    assert.match(hits[0]?.excerpt ?? "", /export const a = 1/);
  });
});

test("a path suffix is enough, and a Windows separator is not a second path", () => {
  withIndex({ "src/store.ts": "export const a = 1;\n" }, (store) => {
    assert.equal(searchIndex({ store, query: "store.ts" })[0]?.reason, "exact_path");
    assert.equal(searchIndex({ store, query: "src\\store.ts" })[0]?.reason, "exact_path");
    assert.equal(searchIndex({ store, query: "./src/store.ts" })[0]?.reason, "exact_path");
  });
});

test("a declaration is found at its own line, with reason symbol", () => {
  const text = `${"\n".repeat(8)}export function createGitPort(): void {\n  return undefined;\n}\n`;

  withIndex({ "src/git.ts": text }, (store) => {
    const hits = searchIndex({ store, query: "createGitPort" });
    const hit = hits.find((candidate) => candidate.reason === "symbol");

    assert.ok(hit, "expected a symbol hit");
    assert.equal(hit.path, "src/git.ts");
    // The excerpt is a window around line 9, so the range must contain it.
    assert.ok(hit.startLine <= 9 && hit.endLine >= 9);
    assert.match(hit.excerpt, /createGitPort/);
  });
});

test("a symbol name is matched case-insensitively", () => {
  withIndex({ "src/git.ts": "export function createGitPort(): void {}\n" }, (store) => {
    const hits = searchIndex({ store, query: "creategitport" });
    assert.equal(hits[0]?.reason, "symbol");
    assert.match(hits[0]?.excerpt ?? "", /createGitPort/);
  });
});

test("a file name match is name_match, and outranks text that merely mentions the word", () => {
  withIndex(
    {
      "src/widget.ts": "// the widget module\nconst value = 1;\n",
      "src/other.ts": "// the widget is assembled elsewhere\nexport const other = 1;\n",
    },
    (store) => {
      const hits = searchIndex({ store, query: "widget" });

      assert.equal(hits[0]?.path, "src/widget.ts");
      assert.equal(hits[0]?.reason, "name_match");
      assert.equal(hits[1]?.path, "src/other.ts");
      assert.equal(hits[1]?.reason, "fts");
    },
  );
});

test("a declaration outranks a file name when the query names both", () => {
  // `widget` is a file name and a declaration. The declaration is the better
  // evidence: it points at a line, and a file name only points at a file.
  withIndex({ "src/widget.ts": "export const widget = 1;\n" }, (store) => {
    const hits = searchIndex({ store, query: "widget" });
    assert.equal(hits[0]?.reason, "symbol");
    assert.match(hits[0]?.excerpt ?? "", /export const widget/);
  });
});

test("text is found with reason fts, and the excerpt contains the matched line", () => {
  const text = ["const a = 1;", "const b = 2;", "const needle = findThis();", "const c = 3;"].join(
    "\n",
  );

  withIndex({ "src/search.ts": text }, (store) => {
    const hits = searchIndex({ store, query: "findThis" });

    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.reason, "fts");
    assert.ok(hits[0] !== undefined && hits[0].startLine <= 3 && hits[0].endLine >= 3);
    assert.match(hits[0]?.excerpt ?? "", /const needle = findThis\(\);/);
  });
});

test("camelCase is searchable by its words, which is the whole reason the body is tokenized", () => {
  withIndex({ "src/wiring.ts": "const value = createGitPort();\n" }, (store) => {
    const hits = searchIndex({ store, query: "git port" });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.reason, "fts");
  });
});

test("the excerpt is capped at the contract's 2000 characters, and the range describes what was returned", () => {
  const filler = "x".repeat(140);
  const lines = Array.from({ length: 40 }, (_, index) =>
    index === 20 ? `${filler} needle ${filler}` : `${filler} ${index}`,
  );

  withIndex({ "src/long.ts": `${lines.join("\n")}\n` }, (store) => {
    const hits = searchIndex({ store, query: "needle" });
    const hit = hits[0];

    assert.ok(hit !== undefined);
    assert.ok(hit.excerpt.length <= MAX_EXCERPT_CHARS);
    // The range is the excerpt's own line count, so a reader who opens the file at
    // `startLine` finds the text they were shown.
    assert.equal(hit.excerpt.split("\n").length, hit.endLine - hit.startLine + 1);
    assert.match(hit.excerpt, /needle/);
  });
});

test("every hit validates against the contract", () => {
  withIndex(
    {
      "src/store.ts": "export function openIndexStore() {\n  return null;\n}\n",
      "src/other.ts": "// openIndexStore is called once\nexport const other = 1;\n",
    },
    (store) => {
      const hits = searchIndex({ store, query: "openIndexStore" });
      assert.ok(hits.length > 0);
      for (const hit of hits) {
        const parsed = indexHitSchema.safeParse(hit);
        assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
      }
    },
  );
});

test("a hit carries the file hash, so a caller can tell whether it is still current", () => {
  const text = "const needle = 1;\n";
  withIndex({ "src/a.ts": text }, (store) => {
    const hit = searchIndex({ store, query: "needle" })[0];
    assert.equal(hit?.contentHash, sha256(Buffer.from(text, "utf8")));
  });
});

test("a query made of FTS5 syntax does not throw, and finds what it can", () => {
  withIndex({ "src/a.ts": "const needle = 1;\n// uses the assembler\n" }, (store) => {
    for (const query of ['"', "-", "*", "NEAR(", "needle AND", "a:b", 'needle" OR "x', "^needle"]) {
      assert.doesNotThrow(() => searchIndex({ store, query }), `query: ${query}`);
    }
    // `needle:1` is two tokens and only one of them is a word the index holds; the
    // query is reduced rather than rejected, so it still finds its line.
    assert.equal(searchIndex({ store, query: "assembler:1" })[0]?.reason, "fts");
    // `a:b` reduces to the single character `b`, and a one-character token is not
    // a query: it would match nearly every line and rank nothing.
    assert.deepEqual(searchIndex({ store, query: "a:b" }), []);
  });
});

test("an empty query returns nothing rather than everything", () => {
  withIndex({ "src/a.ts": "const needle = 1;\n" }, (store) => {
    assert.deepEqual(searchIndex({ store, query: "" }), []);
    assert.deepEqual(searchIndex({ store, query: "   " }), []);
    assert.deepEqual(searchIndex({ store, query: "!!!" }), []);
  });
});

test("a file with no stored text is never a hit", () => {
  const store = openIndexStore({ path: ":memory:" });
  try {
    store.upsert([
      { path: "binary.dat", contentHash: "a".repeat(64), size: 10, modifiedAt: 1 },
      { path: "empty.ts", contentHash: "b".repeat(64), size: 0, modifiedAt: 1 },
    ]);
    store.replaceChunks("empty.ts", "b".repeat(64), [], []);

    assert.deepEqual(searchIndex({ store, query: "binary.dat" }), []);
    assert.deepEqual(searchIndex({ store, query: "empty" }), []);
  } finally {
    store.close();
  }
});

test("the same range found twice is one hit, with the better reason", () => {
  withIndex({ "src/a.ts": "export function createGitPort(): void {}\n" }, (store) => {
    const hits = searchIndex({ store, query: "createGitPort" }).filter(
      (hit) => hit.path === "src/a.ts",
    );

    // The symbol index and the text index both match line 1; saying so twice would
    // spend two slots of a prompt budget on one line of code.
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.reason, "symbol");
  });
});

test("the limit is honoured, and the order is stable across calls", () => {
  const files = Object.fromEntries(
    Array.from({ length: 5 }, (_, index) => [`src/file${index}.ts`, "const needle = 1;\n"]),
  );

  withIndex(files, (store) => {
    assert.equal(searchIndex({ store, query: "needle", limit: 2 }).length, 2);
    assert.deepEqual(
      searchIndex({ store, query: "needle" }),
      searchIndex({ store, query: "needle" }),
    );
  });
});

test("an exact identifier outranks a symbol that shares one of its words", () => {
  withIndex(
    {
      "src/a-create.ts": "export function createDurableDelivery(): void {}\n",
      "src/b-git.ts": "export function createGitPort(): void {}\n",
    },
    (store) => {
      const hits = searchIndex({ store, query: "createGitPort" });

      // The query is one identifier the tokenizer splits into three words. Searching
      // only the words would rank `createDurableDelivery` first because it shares
      // `create` and sorts earlier by path, which is how a symbol search stops being
      // useful.
      assert.equal(hits[0]?.path, "src/b-git.ts");
      assert.match(hits[0]?.excerpt ?? "", /createGitPort/);
    },
  );
});

test("a path-shaped query answers with the file before a symbol of the same name", () => {
  withIndex(
    {
      "src/store.ts": "const value = 1;\n",
      "src/other.ts": "export const store = createStore();\n",
    },
    (store) => {
      // `store` is a variable in half the files in a repository; `store.ts` is a
      // file. The dot is what tells the two apart.
      const named = searchIndex({ store, query: "store.ts" });
      assert.equal(named[0]?.path, "src/store.ts");
      assert.equal(named[0]?.reason, "exact_path");

      const word = searchIndex({ store, query: "store" });
      assert.equal(word[0]?.reason, "symbol");
    },
  );
});

test("a path query matches a file name, not every file that shares one of its words", () => {
  withIndex(
    {
      "src/index.ts": "export const a = 1;\n",
      "lib/index.ts": "export const b = 2;\n",
      "src/store.ts": "export const c = 3;\n",
    },
    (store) => {
      // The path does not exist under this root, so nothing is an exact path match;
      // the file name is still the part the user meant, and the two `index.ts`
      // files are not.
      const hits = searchIndex({ store, query: "packages/src/store.ts" });

      assert.deepEqual(
        hits.map((hit) => hit.path),
        ["src/store.ts"],
      );
      assert.equal(hits[0]?.reason, "name_match");
    },
  );
});

test("a query with no match returns nothing, not the nearest thing", () => {
  withIndex({ "src/a.ts": "const needle = 1;\n" }, (store) => {
    assert.deepEqual(searchIndex({ store, query: "aardvark" }), []);
  });
});
