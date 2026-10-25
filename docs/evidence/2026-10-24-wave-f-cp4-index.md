# Wave F — CP4's local index: retrieval, context, and the egress proof — evidence bundle

**Date:** 2026-10-24
**Wave:** F3 (FTS5 lexical and symbol retrieval), F4 (real `localIndexHits` in context assembly),
F5 (network instrumentation)
**Authority:** `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` §5, "Wave F —
CP4 index and context delivery"
**Decision:** **F3, F4 and F5 are met as library increments.** Retrieval is explainable and bounded;
real hits reach the agent-start manifest and the context preview; and a request-recording test proves
the bytes a client sends carry no source. **CP4's exit gate is not closed**: two of its clauses are
product surface that no package can supply (see §5).

Every number below came from a command run on this machine. The suites that need a database ran
against PostgreSQL 16.14 as `codehaven` (`rolsuper = false`, `rolbypassrls = false`).

## 1. Retrieval is explainable

> F3 — FTS5 lexical + symbol retrieval, bounded excerpts, explainable reasons

**Status: met, over a real FTS5 index, with the reason carried on every hit.**

| Test | What it establishes |
|---|---|
| `a query that names a file returns it as exact_path, from the top of the file` (`packages/index-core/test/search.test.ts`) | a path query produces `reason: "exact_path"` and a range starting at line 1 |
| `a declaration is found at its own line, with reason symbol` | the symbol index reports the declaration's own line, and the excerpt's range contains it |
| `a file name match is name_match, and outranks text that merely mentions the word` | three reasons ranked in one query: `name_match` before `fts` |
| `text is found with reason fts, and the excerpt contains the matched line` | a word in the body produces `fts` with the matching line inside the range |
| `the excerpt is capped at the contract's 2000 characters, and the range describes what was returned` | `excerpt.length <= 2000`, and `endLine - startLine + 1` equals the number of lines actually returned |
| `every hit validates against the contract` | each hit passes `indexHitSchema.safeParse` |
| `a hit carries the file hash` | `contentHash` is the file's sha256, so a hit can be checked for freshness |
| `the same range found twice is one hit, with the better reason` | dedupe by range, keeping the stronger reason |
| `a query made of FTS5 syntax does not throw` | `"`, `-`, `*`, `NEAR(`, `a:b`, `^needle` are reduced to tokens rather than handed to `MATCH` |
| `an exact identifier outranks a symbol that shares one of its words` | `createGitPort` returns `createGitPort`, not `createDurableDelivery` |
| `a path-shaped query answers with the file before a symbol of the same name` | `store.ts` is answered with the file; `store` is answered with the declaration |
| `a path query matches a file name, not every file that shares one of its words` | `packages/src/store.ts` returns one file, not every `index.ts` |

**The query is parsed, not forwarded.** FTS5's `MATCH` is an expression language; a user's string is
not. `search.ts` reduces a query to tokens (camelCase split, `\p{L}\p{N}` only), rebuilds the
expression from those tokens, and returns nothing for a query that reduces to punctuation. That is
why the syntax test asserts *no throw* rather than *no match*.

**Two ranking rules were found by running the index against this repository, not by reading it.** A
probe over `packages/` (128 files) asked for `createGitPort` and got `createDurableDelivery` first,
because the tokenizer splits the identifier into three words and `create*` sorts earlier by path. It
asked for `packages/index-core/src/store.ts` and got every `index.ts` in the tree, because `index` is
one of the query's words. Both are now rules with tests: the joined identifier is searched as well as
its words, and a path-shaped query matches a file *name* rather than any of its words.

**Symbols are lexical and say so.** There is no parser. `chunk.ts` matches a closed list of
declaration shapes at the start of a line, skips comment lines, and documents that it will miss a
declaration written in a way nobody writes. A test pins that `functionality()` and `type = 5` are not
declarations — the first version of the pattern read `functionality` as `function ality`, and the test
caught it.

**What it does not prove.** That the symbol index finds every declaration: it is a lexical scan, and
the shapes it does not list are invisible. `recent_session` is in the contract's reason enum and is
never produced here — this index knows nothing about sessions, and inventing a reason it cannot
support would make every reason mean less.

## 2. The index is private

> F4 — real `localIndexHits` into context assembly; F5 — no source excerpt reaches the backend

**Status: met. The text decision is explicit, the credential screen fires on real code, and the wire
carries no source.**

| Test | What it establishes |
|---|---|
| `a chunk that looks like a credential is withheld, and the rest of the file is still stored` (`packages/index-core/test/chunk.test.ts`) | one chunk with `sk-…` is withheld and counted; the rest of the file is still searchable |
| `bytes with a NUL are not text, whatever the extension says` / `bytes that do not decode as UTF-8 are not text` | a `.txt` of binary is refused before it reaches the cache |
| `a chunk that looks like a credential is withheld, counted, and not stored` (`packages/index-core/test/reindex.test.ts`) | end to end through `reindex`: the file is indexed, `chunksOf` is empty, the secret is absent from the store |
| `a file that is not text is indexed and not searchable, and the count says so` | `nonTextFiles: 1`, and the file still has its row |
| `a hit reaches the manifest as a path, a range and a reason — never its excerpt` (`packages/context-core/test/local-context.test.ts`) | the manifest entry carries path, range, hash, category and reason; the prompt does not contain the excerpt |
| `an excluded hit does not reach the manifest` | a user's exclusion removes the hit from the package |
| `attaching local hits leaves the server's prompt and hash untouched` | the merge changes the manifest only |
| `attaching the same hits twice changes nothing` | the merge is idempotent |
| `no source excerpt reaches the backend` (`tests/integration/context/no-source-egress.test.ts`) | see below |
| `the instrumentation sees a body when there is one, so an empty log means nothing was sent` | the recorder is not vacuous |

**What text the store may hold is now a decision, not an accident.** F1's `store.ts` said it held no
content and that retrieval would have to decide. `chunk.ts` is the decision: text from files the scan
already agreed to read, screened for credentials, in line ranges, with non-text refused. The store
itself still reads nothing — it stores what it is handed, and its only caller goes through `chunk.ts`.

**The screen fires on this repository.** A probe over `packages/` withheld **15 chunks** out of 688 for
credential-shaped content. Those are real files — test fixtures and documentation with key-shaped
strings — and none of them is now searchable, which is the intended trade: a cache that holds a private
key is a leak, and "not searchable" is a smaller cost than "searchable but should not have been read".

**The egress test records the bytes.** `globalThis.fetch` is replaced for the duration of the client's
work; every method, URL and body string is recorded. The client is real: it indexes a checkout through
`@codehaven/index-core`, searches it with the prompt, and posts to the real agent-start route on a real
server. Three guards keep it from passing by accident: the local excerpt must contain the marker before
the request is made; the agent-start request must be among the recorded calls; and the request body's
key set must be exactly `freshness`, `laneId`, `sessionId`, `userPrompt` — there is no field an excerpt
could ride in, so adding one fails the test.

The distinction the test now states precisely: **the prompt travels and the source does not.** A first
version of the test failed because the marker appeared in the request — as part of the user's own
query. That is correct behaviour, and it is why the assertion is on a value that exists only in the
file (`"abcd-efgh"`) and on the identifier as the file spells it, not on the words the user typed.

**What it does not prove.** It observes `fetch` only; a client using `node:http` directly would not be
seen, which is why the request-shape assertion is paired with it rather than standing alone. It does
not prove the server never logs what it is sent — only that the client never sends source. And it does
not cover the realtime channel.

## 3. The index is rebuildable, and a stale excerpt is never served

> F3's storage half: text is replaced with its file, and an interrupted run corrects itself

**Status: met.**

| Test | What it establishes |
|---|---|
| `a modified file's old text is gone, and the new text is what a query finds` (`packages/index-core/test/reindex.test.ts`) | after an edit, the old word returns nothing and the new word returns the file |
| `a removed file's text is not searchable` | an unlinked file leaves no hit |
| `chunks are replaced rather than merged, so a shorter file leaves no orphan lines` (`store.test.ts`) | a file that lost a line loses its second chunk |
| `deleting a file's text removes it from the lexical index, not just the table` | the FTS rows go with the chunks |
| `text whose file is no longer indexed is invisible, and then swept` | the join to `indexed_files` hides an orphan; `pruneOrphans` removes it |
| `text left behind by an interrupted run is swept on the next one` | `prunedChunks: 1` after a simulated crash |
| `a cache written by a different schema is dropped rather than migrated` | `INDEX_SCHEMA_VERSION` is now 2; a version-1 cache has neither chunks nor symbols |

**The write order is the crash recovery.** Chunks first, rows second, removals last: search joins
`indexed_files`, so a chunk whose row is missing is invisible, while a row whose chunks are missing
would be a file that looks indexed and returns nothing. A crash between the two leaves garbage the next
run sweeps, never a hit for a file the index does not list.

**A file that changes between the scan and the read is not mislabelled.** `reindex` hashes the bytes it
reads a second time; if they differ from the hash the scan saw, the text is dropped rather than stored
under a hash that does not describe it, and the next run picks the file up as modified.

## 4. Numbers

| Command | Result |
|---|---|
| `node node_modules/typescript/bin/tsc --build` | clean |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | clean |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | clean, **259 files** |
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` — no `DATABASE_URL` | **1408 tests — 1310 pass, 37 fail, 61 skip** |
| the same command **with** `DATABASE_URL` | **1408 tests — 1366 pass, 41 fail, 1 skip** |
| `node --test "tests/integration/**/*.test.ts"` | **60 tests — 46 pass, 14 fail** |
| `node --test "packages/index-core/test/*.test.ts"` | **83 pass, 0 fail** (36 from F1–F2, 47 from F3–F5) |
| `node --test "packages/context-core/test/*.test.ts"` | **40 pass, 0 fail** (31 before F4, 9 after) |
| `DATABASE_URL=… node --test apps/api/test/memory-agent-start-live.test.ts apps/api/test/memory-routes.test.ts` | **12 pass, 0 fail** |

The 37 failures without a database and the 41 with one are the documented Windows limitations, not
regressions: the bridge suite (37 — Unix sockets and POSIX file modes) and four `packages/db` tests that
`spawn psql`, which this machine does not have. The 14 integration failures are the same bridge suite.

**A real checkout, measured.** Two baselines, because they answer different questions.

| Tree | Files | Chunks | Symbols | Withheld | Non-text | Time |
|---|---|---|---|---|---|---|
| `packages/` | 128 | 688 | 2,858 | 15 | 0 | **1.0 s** |
| this repository (with the vendored `vscode/` tree) | 20,324 | 152,911 | 508,202 | 75 | 50 | **179 s** |

Neither run was truncated: the whole tree fits under `MAX_INDEXED_FILES` (50,000). A second run over
`packages/` reported `unchanged: 128` and wrote nothing — it did not *skip*, because the working tree is
dirty, which is the F2 rule working as designed.

**The 179 seconds is a cold index, and it is the number to watch.** It is not a watcher's budget: an
incremental run reads only the files that differ, and the skip path costs two git commands. But it does
say that a first index of a repository this size is a visible pause, and that 508,202 symbols is a lot
of rows for a symbol table whose only index is `name_lower`. Neither is a correctness problem and
neither is measured against a target — CP4's performance clause has no number in it yet, and inventing
one after the fact would be a claim rather than a measurement.

## 5. What is still open

CP4's exit gate reads: *index private and rebuildable, retrieval explainable, preview inspectable,
secrets and excluded files absent from agent input, baselines recorded.* Four of the five are met above.
The fifth and the caveats:

1. **Preview inspectable — the model exists, the surface does not.** `ContextPreview` now carries
   `indexHits` with excerpts and `removed` flags, and `applyPreviewRemovals` takes hit ids beside memory
   ids. Nothing renders it: the extension has no credential (§8.2 of `progress.md`) and no view. The
   preview is a data structure with tests, not a screen.
2. **The agent still does not see the excerpts.** The prompt carries memory only, and that is a
   deliberate rule this wave preserved rather than changed: an excerpt pasted into the prompt would be
   as authoritative as an approved memory, and would put file content into the one artifact a client
   might log. The hits tell a reader *where*; a delivery path that puts code in front of the agent is a
   bridge/extension decision (CP5), not an index one.
3. **Nothing in production calls any of this.** `reindex`, `searchIndex`, `localContextHits` and
   `attachLocalContext` have no caller outside tests — the same gap §8.2 records for the agent-start
   route. The wiring is proven in-process, not in a client.
4. **Baselines.** Both baselines are in §4: `packages/` at 1.0 s and this repository at 179 s for a
   cold index. Neither has a target to be measured against.
