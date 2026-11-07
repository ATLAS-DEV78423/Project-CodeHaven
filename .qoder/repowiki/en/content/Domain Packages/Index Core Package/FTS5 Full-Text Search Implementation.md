# FTS5 Full-Text Search Implementation

<cite>
**Referenced Files in This Document**
- [search.ts](file://packages/index-core/src/search.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [index.ts](file://packages/index-core/src/index.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [ADR-0006-local-index-text-boundary.md](file://docs/adr/ADR-0006-local-index-text-boundary.md)
- [search.test.ts](file://packages/index-core/test/search.test.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Security and Query Validation](#security-and-query-validation)
9. [Troubleshooting Guide](#troubleshooting-guide)
10. [Conclusion](#conclusion)

## Introduction
This document explains the full-text search implementation that powers document retrieval in this repository. The system is not a PostgreSQL FTS5 implementation: it is an on-device index built on SQLite's FTS5 virtual table, backed by `node:sqlite`, and used to retrieve relevant code chunks from a participant's checkout. It finds declarations, file names, and matching text, then produces bounded excerpts with stable identifiers, reasons, and content hashes.

The search pipeline has four layers:
- **Chunking:** raw bytes are split into line-range chunks, screened for credentials, and indexed alongside lexical symbols.
- **Storage:** SQLite holds files, chunks, symbol declarations, and a contentless FTS5 token index.
- **Query execution:** user input is parsed into safe tokens, combined with path and symbol matches, and ranked by relevance.
- **Context assembly:** hits are budgeted into the agent context package without putting unapproved source directly into instructions.

## Project Structure
The implementation lives under `packages/index-core` and integrates with `packages/context-core` and the API layer.

```mermaid
graph TB
  subgraph "Index Core"
    Chunk["chunk.ts<br/>Tokenization, chunking, symbol shapes"]
    Store["store.ts<br/>SQLite schema, FTS5 table, queries"]
    Search["search.ts<br/>Query parsing, ranking, deduplication"]
    LocalCtx["context.ts<br/>Local context budget"]
  end

  subgraph "Context Assembly"
    MemoryCtx["memory-context.ts<br/>Agent start context builder"]
    CollabMem["collaboration-memory.ts<br/>API memory service"]
  end

  Chunk --> Store
  Store --> Search
  Search --> LocalCtx
  LocalCtx --> MemoryCtx
  MemoryCtx --> CollabMem
```

**Diagram sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [memory-context.ts:120-140](file://packages/context-core/src/memory-context.ts#L120-L140)
- [collaboration-memory.ts:1-120](file://apps/api/src/collaboration-memory.ts#L1-L120)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

## Core Components
- **Chunker (`chunk.ts`):** Converts file bytes into `IndexChunk` line ranges, extracts lexical symbol declarations, screens chunks against a credential pattern, and provides a tokenizer shared between indexing and querying.
- **Store (`store.ts`):** Opens a SQLite database, creates tables including a contentless FTS5 virtual table, indexes symbols, and exposes read operations for file listing, chunk lookup, FTS search, and symbol prefix search.
- **Search engine (`search.ts`):** Parses the query, builds a safe FTS5 expression, collects path matches, symbol matches, and FTS matches, ranks them by reason and score, deduplicates by hit identifier, and returns bounded excerpts.
- **Local context wrapper (`context.ts`):** Calls the search engine, then applies a per-prompt byte budget over excerpts, reporting how many results were dropped.
- **Context integration (`memory-context.ts`, `collaboration-memory.ts`):** Accepts local index hits as part of the agent-start context, merges them into the approved memory manifest, and keeps the prompt hash unchanged.

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [memory-context.ts:120-140](file://packages/context-core/src/memory-context.ts#L120-L140)

## Architecture Overview
The search architecture separates indexing, storage, query construction, and result projection.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Context as "localContextHits"
  participant Search as "searchIndex"
  participant Store as "IndexStore"
  participant FTS as "SQLite FTS5"

  Caller->>Context: "userPrompt, limit, maxBytes"
  Context->>Search: "query = userPrompt"
  Search->>Store: "files()"
  Search->>Store: "symbolsMatching(terms)"
  Search->>FTS: "matchExpressionOf(safeTokens)"
  Store-->>Search: "ChunkMatch rows with bm25 score"
  Search->>Store: "chunksOf(path), chunkAt(path,line)"
  Search-->>Context: "ranked IndexHit[]"
  Context-->>Caller: "hits within byte budget + dropped count"
```

**Diagram sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:250-374](file://packages/index-core/src/search.ts#L250-L374)
- [store.ts:300-511](file://packages/index-core/src/store.ts#L300-L511)

## Detailed Component Analysis

### Query Construction and Tokenization
The search engine does not pass raw user input into FTS5. Instead, it:
1. Normalizes Windows separators and removes a leading `./`.
2. Splits input using the same camelCase-aware tokenizer used during indexing.
3. Drops single-character tokens because they match too broadly.
4. Builds a joined form of the terms so exact identifier matches can outrank partial matches.
5. Filters each term through `isSafeToken`, allowing only Unicode letters and digits before quoting it inside FTS5.
6. Joins terms with `OR` and suffixes each with a prefix operator.

This means:
- Stemming is not implemented; matching relies on exact token equality after camelCase splitting.
- Fuzzy matching is not implemented; the index uses exact token prefixes.
- Phrase queries are not supported by the public API; quoted phrases are rejected or reduced to individual safe tokens.

```mermaid
flowchart TD
  Start(["User query"]) --> Normalize["Normalize path separators"]
  Normalize --> Tokenize["Split with lexicalTokens"]
  Tokenize --> FilterShort["Drop tokens shorter than 2 characters"]
  FilterShort --> BuildJoined["Build joined identifier form"]
  BuildJoined --> SafeFilter["Keep only Unicode letter/digit tokens"]
  SafeFilter --> Expression["Build OR-prefixed FTS5 expression"]
  Expression --> QueryPaths["Check path-shaped query"]
  QueryPaths --> QuerySymbols["Lookup symbols"]
  QuerySymbols --> QueryFTS["Run FTS5 when expression is non-empty"]
  QueryFTS --> Rank["Rank, dedupe, limit"]
```

**Diagram sources**
- [search.ts:120-240](file://packages/index-core/src/search.ts#L120-L240)
- [chunk.ts:120-180](file://packages/index-core/src/chunk.ts#L120-L180)

**Section sources**
- [search.ts:120-240](file://packages/index-core/src/search.ts#L120-L240)
- [chunk.ts:120-180](file://packages/index-core/src/chunk.ts#L120-L180)
- [search.test.ts:140-200](file://packages/index-core/test/search.test.ts#L140-L200)

### Ranking and Relevance
Hits are grouped by reason and then sorted by:
1. Reason order.
2. Numeric score within the reason.
3. Path name.
4. Start line.

Reason priority depends on whether the query looks like a file path:
- For path-shaped queries: `exact_path`, `name_match`, `symbol`, `fts`, `recent_session`.
- For word-like queries: `exact_path`, `symbol`, `name_match`, `fts`, `recent_session`.

Scores:
- Exact path and name-match candidates use a zero score.
- Symbol candidates use `0` for exact identifier or term match, `1` for prefix match, and `2` for a shared word.
- FTS candidates use SQLite's BM25 score, which is lower for better matches.

Deduplication uses a stable hit identifier formed from path and line range; if the readable form exceeds 128 characters, it is hashed.

```mermaid
flowchart TD
  Collect["Collect candidates"] --> Sort["Sort by reason, score, path, line"]
  Sort --> Dedupe["Deduplicate by id(path, startLine, endLine)"]
  Dedupe --> Limit["Cut at requested limit"]
  Limit --> Output["Return IndexHit[]"]
```

**Diagram sources**
- [search.ts:140-220](file://packages/index-core/src/search.ts#L140-L220)

**Section sources**
- [search.ts:120-220](file://packages/index-core/src/search.ts#L120-L220)
- [search.test.ts:80-140](file://packages/index-core/test/search.test.ts#L80-L140)

### Excerpts and Line Ranges
Each hit carries:
- A path.
- A 1-based inclusive `startLine` and `endLine`.
- A `contentHash` of the indexed file.
- A `reason`.
- An excerpt bounded by character count.

Excerpt construction:
- Chooses a target line near the match.
- Takes up to six lines before and twelve lines after.
- Joins them with newlines.
- Cuts at the contract’s 2,000-character cap, preferring a newline boundary.
- Recalculates `startLine` and `endLine` to describe exactly what was returned.

This preserves the invariant that a reader can open the reported line range and find the shown text.

**Section sources**
- [search.ts:160-200](file://packages/index-core/src/search.ts#L160-L200)
- [search.test.ts:180-200](file://packages/index-core/test/search.test.ts#L180-L200)

### SQLite FTS5 Integration
The store defines:
- `indexed_files`: tracked files, hashes, sizes, timestamps.
- `index_chunks`: original chunk text and line ranges.
- `chunk_fts`: contentless FTS5 virtual table storing tokenized bodies.
- `index_symbols`: declaration names, kinds, lines, and hashes.

Key design decisions:
- The FTS table stores `body` but no copy of the original text (`content=''`).
- `contentless_delete=1` lets old rows be deleted efficiently by rowid.
- The tokenizer is `unicode61`, treating underscores as punctuation.
- CamelCase splitting happens in TypeScript, not in SQLite.
- BM25 scores come from SQLite via `bm25(chunk_fts)`.
- FTS searches join back to `index_chunks` to fetch original text and metadata.

```mermaid
classDiagram
  class IndexStore {
    +upsert(files)
    +removeMissing(present)
    +files()
    +get(path)
    +meta(key)
    +setMeta(key, value)
    +replaceChunks(path, contentHash, chunks, symbols)
    +deleteChunks(paths)
    +pruneOrphans()
    +chunksOf(path)
    +chunkAt(path, line)
    +chunkCount()
    +searchText(match, limit)
    +symbolsMatching(terms, limit)
    +close()
  }

  class SQLiteTables {
    +indexed_files
    +index_chunks
    +chunk_fts
    +index_symbols
    +index_meta
  }

  IndexStore --> SQLiteTables : "uses"
```

**Diagram sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [store.ts:300-511](file://packages/index-core/src/store.ts#L300-L511)

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [store.ts:300-511](file://packages/index-core/src/store.ts#L300-L511)
- [ADR-0006-local-index-text-boundary.md:55-75](file://docs/adr/ADR-0006-local-index-text-boundary.md#L55-L75)

### Chunking, Tokenization, and Symbol Extraction
Chunking rules:
- Files must be UTF-8 textual data; NUL bytes or replacement characters mark binary files.
- Chunks target 40 lines or roughly 4,000 characters.
- A single long minified line is kept intact even if it exceeds the character target.
- Chunks matching the credential pattern are withheld rather than stored.
- Symbols are extracted from line-start patterns across several languages and syntaxes.

Tokenization rules:
- CamelCase boundaries are inserted.
- Non-letter/non-digit sequences split tokens.
- Tokens are lowercased.
- The same function is used both for indexing and for interpreting user queries.

This avoids stemmers and fuzzy logic, favoring predictable, testable behavior suitable for codebases where identifiers are often concatenated.

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [chunk.ts:200-325](file://packages/index-core/src/chunk.ts#L200-L325)
- [ADR-0006-local-index-text-boundary.md:15-55](file://docs/adr/ADR-0006-local-index-text-boundary.md#L15-L55)

### Context Assembly and Agent Consumption
The search results become part of the agent-start context package:
- `localContextHits` calls `searchIndex` with the user prompt.
- It measures excerpt size in UTF-8 bytes.
- Hits that exceed the per-prompt budget are skipped and counted as dropped.
- The resulting `IndexHit[]` is passed to the context builder.
- The broader memory context accepts these hits alongside approved memory items.
- The design intentionally avoids pasting excerpts directly into reviewed instructions; instead, hits carry anchors and reasons.

```mermaid
flowchart TD
  UserPrompt["User prompt"] --> LocalContext["localContextHits"]
  LocalContext --> SearchCall["searchIndex"]
  SearchCall --> RankedHits["Ranked IndexHit[]"]
  RankedHits --> Budget["Apply LOCAL_CONTEXT_MAX_BYTES"]
  Budget --> ContextPackage["Agent start context package"]
  ContextPackage --> Agent["Agent consumes anchors and reasons"]
```

**Diagram sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [memory-context.ts:120-140](file://packages/context-core/src/memory-context.ts#L120-L140)
- [collaboration-memory.ts:1-120](file://apps/api/src/collaboration-memory.ts#L1-L120)

**Section sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [memory-context.ts:120-140](file://packages/context-core/src/memory-context.ts#L120-L140)
- [ADR-0006-local-index-text-boundary.md:75-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L75-L93)

## Dependency Analysis
The index package exports its surface through `index.ts`, making search constants, types, and functions available to callers while keeping internal modules separate.

```mermaid
graph LR
  Chunk["chunk.ts"] --> Store["store.ts"]
  Store --> Search["search.ts"]
  Search --> Context["context.ts"]
  Chunk --> IndexExport["index.ts"]
  Store --> IndexExport
  Search --> IndexExport
  Context --> IndexExport
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Performance Considerations
- **BM25 scoring:** SQLite computes relevance using BM25 over the tokenized FTS body. Lower scores indicate better matches.
- **Contentless FTS:** Storing only tokenized bodies avoids duplicating file text, reducing cache size.
- **Prefix-only tokens:** The safe-token filter and prefix matcher make queries faster than arbitrary FTS expressions.
- **Small-token filtering:** Single-character tokens are dropped to avoid broad scans.
- **Path-shaped optimization:** When the query looks like a file path, the engine first narrows to files by name rather than scanning all chunks.
- **Limit control:** `MAX_SEARCH_HITS` caps default results, and limits are clamped between one and ten times that maximum.
- **Excerpt truncation:** Large excerpts are cut at 2,000 characters to protect prompt budgets.
- **Transaction safety:** Writes use explicit transactions to keep the index consistent even if interrupted.
- **Node 26 rowid handling:** The store avoids `run()` for statements whose return values could expose large SQLite rowids; it uses `all()` instead.

Recommendations for large indexes:
- Keep chunk sizes reasonable; the current targets balance locality and BM25 effectiveness.
- Prefer path-shaped queries when navigating files.
- Use multi-word identifier fragments rather than very short tokens.
- Monitor dropped-hit counts from `localContextHits` to understand budget pressure.
- Avoid adding custom SQL injection-prone query parameters to the FTS layer.

[No sources needed since this section provides general guidance]

## Security and Query Validation
### Query Security
The search engine treats user input as untrusted and rebuilds the FTS expression from sanitized tokens:
- Only Unicode letters and digits are allowed inside FTS terms.
- Special FTS operators such as `-`, `"`, `*`, `NEAR(`, `AND`, `:` are not passed through.
- A query that reduces to nothing returns no hits rather than throwing.
- Tests assert that dangerous-looking inputs do not crash the search.

This prevents SQL injection through FTS expressions because the caller never receives a raw MATCH string.

### SQL Injection Prevention
- The store’s `searchText` method accepts only an already-built FTS expression.
- `symbolsMatching` uses parameterized queries for exact matches and a prepared LIKE prefix with escaped `%` and `_`.
- The migration executor shells out to `psql` for PostgreSQL migrations, but the search layer itself uses SQLite and does not construct SQL from user strings.

### Credential Safety
- Binary files are excluded.
- Chunks matching the memory secret pattern are withheld.
- The policy is “withhold and report,” not redact in place, preserving the truthfulness of stored text.

### Rate Limiting and API Surface
There is no built-in rate limiter in the search module. Rate limiting should be applied at the API boundary:
- Validate request origin and identity.
- Apply per-user or per-session limits before invoking `localContextHits`.
- Cache repeated queries cautiously, because the underlying index may change after reindexing.
- Return structured errors for invalid or empty queries.

The public search entry points exposed by the index package are:
- `searchIndex(options)`
- `localContextHits(options)`
- Constants: `MAX_SEARCH_HITS`, `MAX_EXCERPT_CHARS`, `LOCAL_CONTEXT_MAX_BYTES`

**Section sources**
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [search.ts:250-374](file://packages/index-core/src/search.ts#L250-L374)
- [store.ts:350-511](file://packages/index-core/src/store.ts#L350-L511)
- [search.test.ts:200-260](file://packages/index-core/test/search.test.ts#L200-L260)

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| No results for a single character | Single-character tokens are filtered out | Add more meaningful terms |
| Dangerous FTS syntax throws or behaves unexpectedly | Raw FTS expressions are not accepted | Use plain words; let the engine build the expression |
| A file is listed but not searchable | File bytes are not UTF-8 text | Check for binary content or encoding issues |
| A chunk is missing from search results | Chunk matched the credential pattern | Review the file for secrets or adjust screening policies |
| Excerpt line range does not cover the whole file | Excerpt is bounded to a window around the match | Open the reported `startLine`–`endLine` range |
| Results differ after a rebuild | Schema version mismatch drops and recreates the cache | Reindex the repository |
| Too many hits are dropped | Excerpts exceed the prompt byte budget | Reduce limit, shorten excerpts, or increase `maxBytes` carefully |
| Symbol search misses a declaration | Declaration shape is not recognized by the lexical patterns | Add a pattern or normalize declaration style |

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [search.ts:120-240](file://packages/index-core/src/search.ts#L120-L240)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)

## Conclusion
The search implementation is a deliberate, testable trade-off: it uses SQLite FTS5 for fast, indexed text retrieval, but stays away from stemming, fuzzy matching, and arbitrary FTS expressions. Its strength lies in predictable tokenization, strict query sanitization, clear ranking reasons, bounded excerpts, and secure integration with the agent context system. For future improvements, the most important considerations are expanding tokenization strategies, adding controlled fuzzy or phrase support behind validated APIs, and enforcing rate limits and monitoring at the API layer rather than inside the index.