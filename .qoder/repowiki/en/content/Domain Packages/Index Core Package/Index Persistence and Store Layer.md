# Index Persistence and Store Layer

<cite>
**Referenced Files in This Document**
- [store.ts](file://packages/index-core/src/store.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [wave-f-cp4-index.md](file://docs/evidence/2026-10-24-wave-f-cp4-index.md)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)
10. [Appendices](#appendices)

## Introduction
This document describes the index persistence layer responsible for storing indexed chunks, their metadata, and symbol information. It explains how raw files are scanned, chunked, screened for sensitive content, reconciled against the working tree, and persisted into a local SQLite-backed store. It also documents the search interface, retrieval ranking, crash recovery, schema versioning, and operational considerations such as retention, backup, and recovery.

The index is intentionally treated as a durable cache: its content is fully derivable from the checkout plus the package version. If the database is lost or corrupted, it can be rebuilt without losing product data.

## Project Structure
The index persistence layer lives under `packages/index-core/src`. Its responsibilities are divided by concern:

| File | Responsibility |
|---|---|
| `scan.ts` | Bounded filesystem walk that hashes allowed files and reports skips. |
| `reconcile.ts` | Computes added, modified, removed, and unchanged files between the previous index state and a new scan. |
| `chunk.ts` | Splits text into line-range chunks, extracts lexical symbols, and screens for credentials. |
| `store.ts` | SQLite-backed `IndexStore` abstraction with file metadata, chunk storage, FTS5 text search, symbol lookup, transactions, and schema migration. |
| `search.ts` | Query parsing, candidate collection, ranking, deduplication, and excerpt construction. |
| `reindex.ts` | End-to-end indexing workflow that coordinates Git, scanning, reconciliation, chunking, and persistence. |
| `0016_snapshots.sql` | Separate PostgreSQL snapshot table used by the lane/publish pipeline; not part of the local SQLite index but relevant to overall data durability and consistency. |

```mermaid
graph TB
  Scan["scan.ts<br/>Bounded repository walk"] --> Reconcile["reconcile.ts<br/>Added / modified / removed"]
  Reconcile --> Reindex["reindex.ts<br/>Indexing orchestrator"]
  Reindex --> Chunk["chunk.ts<br/>Chunk + symbol extraction"]
  Reindex --> Store["store.ts<br/>SQLite IndexStore"]
  Search["search.ts<br/>Query, ranking, excerpts"] --> Store
  Snapshot["0016_snapshots.sql<br/>Lane snapshot metadata"] -.-> Reindex
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Core Components

### IndexStore Interface
`IndexStore` is the persistence abstraction backed by `node:sqlite`. It exposes:

- File metadata operations: `upsert`, `removeMissing`, `files`, `get`.
- Metadata storage: `meta`, `setMeta`.
- Chunk lifecycle: `replaceChunks`, `deleteChunks`, `pruneOrphans`, `chunksOf`, `chunkAt`, `chunkCount`.
- Search: `searchText`, `symbolsMatching`.
- Lifecycle: `close`.

Key design decisions:

- The store does not read source files itself. It persists only what callers hand it.
- File metadata and chunk/symbol data are stored together, but text is never duplicated unnecessarily in the FTS index.
- Schema changes trigger a full rebuild rather than an in-place migration.
- All mutating operations are wrapped in explicit transactions.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Chunk and Symbol Model
A chunk represents a contiguous range of lines from one indexed file. It carries:

- Start and end line numbers (1-based, inclusive).
- Original text.

Symbols are extracted lexically from declaration-like patterns at the start of a line. They carry name, kind, and line number.

Important rules:

- Binary files or bytes that fail UTF-8 decoding are rejected before chunking.
- Chunks exceeding a credential pattern are withheld and not stored.
- A chunk closes early when it reaches a character target, but never splits a single line.
- Symbols are lexical and do not parse language scope.

Complexity:

- Text screening and tokenization are linear in the number of characters.
- Symbol extraction scans each line once.
- Chunk generation is linear in the number of lines.

**Section sources**
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)

### Search Contract
Search returns ranked hits with:

- Path.
- Start and end line.
- Content hash.
- Reason: `exact_path`, `symbol`, `name_match`, `fts`, or `recent_session`.
- Excerpt bounded to a maximum character count.

The query is sanitized before being turned into an FTS5 expression. User input is never passed directly to SQL.

Ranking order depends on whether the query looks path-shaped:

- Exact path matches rank highest.
- Symbol matches may outrank generic file-name matches.
- Full-text search ranks last.

Deduplication keeps the best reason for the same range.

**Section sources**
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [search.ts:201-374](file://packages/index-core/src/search.ts#L201-L374)

### Reindex Workflow
The reindex orchestrator brings the index up to date with the checked-out workspace:

1. Read the current Git HEAD.
2. Skip if HEAD matches the last indexed head and the working tree is clean.
3. Scan the repository.
4. Compute a reconcile plan.
5. For added and modified files:
   - Read bytes again.
   - Compare the second hash to the scan hash to detect races.
   - Chunk and screen the file.
   - Replace chunks and symbols atomically.
6. Update file metadata rows.
7. Remove missing files.
8. Delete chunks for removed files.
9. Prune orphaned chunks left by interrupted runs.
10. Persist the indexed HEAD.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Reindex as "reindex.ts"
    participant Git as "GitPort"
    participant Scan as "scan.ts"
    participant Reconcile as "reconcile.ts"
    participant Chunker as "chunk.ts"
    participant Store as "store.ts"

    Caller->>Reindex: "reindex(options)"
    Reindex->>Git: "head(root)"
    alt "HEAD unchanged and tree clean"
      Git-->>Reindex: "unchanged"
      Reindex-->>Caller: "skipped"
    else "needs update"
      Reindex->>Scan: "scanRepository(root)"
      Scan-->>Reindex: "IndexedFile[]"
      Reindex->>Reconcile: "reconcile(previousFiles, scannedFiles)"
      Reconcile-->>Reindex: "added / modified / removed"
      loop "added and modified files"
        Reindex->>Reindex: "read bytes and compare hash"
        Reindex->>Chunker: "chunkFile(path, bytes)"
        Chunker-->>Reindex: "chunks, symbols, withheld"
        Reindex->>Store: "replaceChunks(path, hash, chunks, symbols)"
      end
      Reindex->>Store: "upsert(files)"
      Reindex->>Store: "removeMissing(scan.files)"
      Reindex->>Store: "deleteChunks(removed)"
      Reindex->>Store: "pruneOrphans()"
      Reindex->>Store: "setMeta(last_indexed_head, head)"
      Reindex-->>Caller: "scanned result"
    end
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

## Detailed Component Analysis

### Database Schema
The local index uses four primary tables plus an FTS virtual table:

| Table | Purpose | Key Columns | Notes |
|---|---|---|---|
| `index_meta` | Persistent key/value metadata | `key`, `value` | Stores `schema_version` and `last_indexed_head`. |
| `indexed_files` | Identity and metadata for indexed files | `path`, `content_hash`, `size`, `modified_at`, `indexed_at` | Primary key is `path`; additional index on `content_hash`. |
| `index_chunks` | Stored text ranges | `id`, `path`, `chunk_index`, `start_line`, `end_line`, `content_hash`, `text` | Indexed by `path`. |
| `chunk_fts` | FTS5 full-text index | `body` | Contentless; references `index_chunks.id` via rowid. |
| `index_symbols` | Lexical declarations | `path`, `name`, `name_lower`, `kind`, `line`, `content_hash` | Composite primary key `(path, name, line)`; index on `name_lower`. |

Schema versioning:

- `INDEX_SCHEMA_VERSION` is exported from the store.
- On open, the store reads the stored schema version.
- If it differs from the current build, all tables are dropped and recreated.
- There is no incremental migration because the index is rebuildable from the checkout.

FTS configuration:

- Uses `unicode61` tokenization.
- Stores tokenized bodies only.
- Uses `content=''` and `contentless_delete=1` so deletion can reference chunk rowids efficiently.

```mermaid
erDiagram
  INDEX_META {
    text key PK
    text value
  }

  INDEXED_FILES {
    text path PK
    text content_hash
    integer size
    integer modified_at
    integer indexed_at
  }

  INDEX_CHUNKS {
    integer id PK
    text path
    integer chunk_index
    integer start_line
    integer end_line
    text content_hash
    text text
  }

  CHUNK_FTS {
    text body
  }

  INDEX_SYMBOLS {
    text path
    text name
    text name_lower
    text kind
    integer line
    text content_hash
  }

  INDEXED_FILES ||--o{ INDEX_CHUNKS : "path"
  INDEXED_FILES ||--o{ INDEX_SYMBOLS : "path"
  INDEX_CHUNKS ||--|| CHUNK_FTS : "rowid"
```

**Diagram sources**
- [store.ts:120-200](file://packages/index-core/src/store.ts#L120-L200)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

**Section sources**
- [store.ts:120-200](file://packages/index-core/src/store.ts#L120-L200)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Store Abstraction and Transaction Handling
The store implements a small transaction helper around SQLite’s `begin`/`commit`/`rollback`:

- Mutating operations wrap their work in `transaction(body)`.
- On error, the transaction rolls back and the error is rethrown.
- Bulk file upserts use one transaction per logical operation.
- Chunk replacement deletes old chunks, symbols, and FTS bodies before inserting new ones.

Consistency guarantees:

- `upsert` writes file metadata atomically.
- `replaceChunks` replaces all chunks and symbols for a file atomically.
- `deleteChunks` removes chunks, symbols, and FTS entries atomically.
- `pruneOrphans` removes leftover chunks and symbols whose file is no longer listed.
- `removeMissing` deletes stale file rows.

Connection handling:

- One `DatabaseSync` instance per opened store.
- No connection pool is implemented.
- The caller must invoke `close()` to release the SQLite connection.

Error handling:

- Statement execution uses a helper that avoids reading `lastInsertRowid` through `run()` where large rowids could cause numeric overflow issues.
- Transactions catch errors and roll back.
- Missing rows return undefined values rather than throwing.

**Section sources**
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Data Consistency Across Concurrent Operations
The index is designed for single-process usage backed by SQLite. Concurrency controls come from two layers:

1. **Transactional boundaries**: Each logical write group is committed or rolled back as one unit.
2. **Write ordering**: Reindex writes chunks first, then file metadata rows, then removals. This ordering ensures that a crash leaves invisible garbage rather than exposing a searchable path with no chunks.

Race detection:

- Reindex reads file bytes twice.
- If the second hash differs from the scan-time hash, the file’s existing chunks are deleted and the file is counted as raced.
- The next run will rescan and rewrite the correct content.

Interruption recovery:

- Orphan pruning removes chunks whose path is no longer in `indexed_files`.
- A crashed reindex can resume safely because the reconcile step recomputes the difference from actual store contents.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Indexing Workflow from Raw Files to Storage

```mermaid
flowchart TD
  Start(["Start reindex"]) --> Head["Read Git HEAD"]
  Head --> SkipCheck{"Head unchanged<br/>and tree clean?"}
  SkipCheck -->|Yes| Skipped["Return skipped"]
  SkipCheck -->|No| Scan["Scan repository"]
  Scan --> Plan["Compute reconcile plan"]
  Plan --> Loop{"For each added/modified file"}
  Loop --> Read["Read bytes again"]
  Read --> HashCheck{"Hash matches scan?"}
  HashCheck -->|No| Race["Delete existing chunks<br/>count as raced"]
  HashCheck -->|Yes| Chunk["Chunk and extract symbols"]
  Chunk --> Screen{"Contains credential?"}
  Screen -->|Yes| Withhold["Withhold chunk"]
  Screen -->|No| Persist["replaceChunks()"]
  Persist --> NextFile["Next file"]
  Race --> NextFile
  Withhold --> NextFile
  NextFile --> Metadata["upsert(file metadata)"]
  Metadata --> Cleanup["removeMissing + deleteChunks"]
  Cleanup --> Prune["pruneOrphans()"]
  Prune --> MetaHead["Persist last_indexed_head"]
  MetaHead --> Done(["Return scanned result"])
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Error Handling and Rollback Strategies
- **Transaction rollback**: Any failure inside a transaction causes SQLite to roll back.
- **File read failures during reindex**: If a file cannot be read after the scan, the metadata row still lands and the next run retries.
- **Race detection**: Changed bytes between scan and read cause chunk deletion and race counting.
- **Non-text files**: Non-UTF-8 files stop being searchable; their chunks are cleared by replacing with empty arrays.
- **Credential-shaped chunks**: Withheld and counted; they do not enter the store.
- **Schema mismatch**: Old cache tables are dropped and rebuilt.
- **FTS rowid overflow avoidance**: A custom executor avoids reading large rowids through `run()`.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Caching, Connection Pooling, and Performance Characteristics
Caching characteristics:

- The SQLite database itself is the persistent cache.
- The index is rebuildable, so loss of the cache is acceptable.
- There is no in-memory LRU or process-level cache beyond JavaScript objects scoped to the running process.

Connection pooling:

- Not implemented.
- One `DatabaseSync` instance per store.
- Callers should reuse a store instance for multiple operations instead of opening and closing frequently.

Performance notes:

- Chunking is linear in file size.
- Symbol extraction is linear in line count.
- FTS queries are delegated to SQLite.
- Ranking and deduplication happen in memory after retrieval.
- Cold indexing of large repositories can take noticeable time; incremental updates aim to touch only changed files.
- Evidence baselines show cold indexing behavior across different repository sizes.

Operational guidance:

- Avoid opening a store per query.
- Use `force` reindex only when necessary.
- Monitor `nonTextFiles`, `withheldChunks`, `racedFiles`, and `prunedChunks` from the reindex summary.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [wave-f-cp4-index.md:1-188](file://docs/evidence/2026-10-24-wave-f-cp4-index.md#L1-L188)

## Dependency Analysis

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Chunk["chunk.ts"]
  Contracts --> Search["search.ts"]
  Scan["scan.ts"] --> Reconcile["reconcile.ts"]
  Reconcile --> Reindex["reindex.ts"]
  Chunk["chunk.ts"] --> Store["store.ts"]
  Reindex --> Store
  Search --> Store
  Paths["paths.ts"] --> Reindex
  Git["git.ts"] --> Reindex
  Ignore["ignore.ts"] --> Scan
```

**Diagram sources**
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)

### Coupling and Cohesion
- `chunk.ts` has low coupling: it operates on bytes and strings and exports pure transformation functions.
- `store.ts` is cohesive around SQLite persistence and exposes a focused `IndexStore` surface.
- `search.ts` depends on `store.ts` but does not mutate it.
- `reindex.ts` is the highest-coupling orchestrator, coordinating Git, scan, reconcile, chunking, and store mutations.
- `scan.ts` is independent of persistence and focuses on safe filesystem traversal.

### External Dependencies
- Node built-ins: `node:sqlite`, `node:crypto`, `node:fs/promises`, `node:path`.
- `@codehaven/contracts` for shared types and secret patterns.
- PostgreSQL snapshots table is separate from the local SQLite index but part of the broader durability model.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Performance Considerations
- Prefer a single store instance per process.
- Avoid forcing reindex unless required; the default skip path is optimized for unchanged HEAD and clean trees.
- Watch cold indexing time; incremental runs should be much cheaper.
- Limit concurrent access to one store instance because SQLite concurrency is not modeled here.
- Use search limits appropriately; the default limit exists, but search implementations allow larger internal limits before ranking.
- Be aware that non-text files and withheld chunks reduce searchability even though metadata may remain.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Issues
- **Index not found**: The store path may point to an in-memory database or a stale file. Verify the path passed to the store opener.
- **Schema mismatch**: If the cache was written by another build, tables are dropped and rebuilt automatically.
- **Stale results after edit**: Ensure reindex is called after changes; skipping only happens when HEAD is unchanged and the tree is clean.
- **File not searchable**: Check whether the file is binary, oversized, ignored, or contained credential-shaped content.
- **Crash recovery**: Run reindex again; `pruneOrphans` removes leftover chunks from interrupted runs.
- **Slow search**: Verify the query is meaningful; very short tokens are filtered out, and excessive terms increase candidate processing.

### Direct Store Operations
Typical direct operations include:

- Open a store at a file path or in-memory location.
- Upsert file metadata.
- Replace chunks and symbols for a file.
- Delete chunks for removed paths.
- Prune orphaned data.
- List or retrieve indexed files.
- Search text and symbols.
- Close the store.

These operations are exposed through `IndexStore` methods and should be wrapped in application-level transactions when multiple related mutations must succeed together.

**Section sources**
- [store.ts:201-511](file://packages/index-core/src/store.ts#L201-L511)

### Bulk Indexing Scenarios
Bulk indexing is what `reindex` performs:

- Scan many files.
- Compute added/modified/removed sets.
- Read and chunk only changed files.
- Atomically replace chunks and symbols.
- Update file metadata.
- Clean up removed and orphaned data.

If integrating bulk ingestion outside `reindex`, follow the same write order:

1. Write chunks.
2. Write file metadata rows.
3. Remove missing and deleted chunks.
4. Prune orphans.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Migration Procedures
Local index migrations:

- Change `INDEX_SCHEMA_VERSION` when the schema changes.
- On startup, the store drops and recreates tables if the stored version differs.
- Do not attempt in-place migration; rebuild the index from the checkout.

PostgreSQL snapshot migration:

- The snapshot migration defines the lane snapshot schema, constraints, policies, and indexes.
- It is separate from the local index but part of the system’s durability story.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Data Retention Policies
- The index is a cache derived from the checkout.
- Retention is effectively “keep until rebuilt”.
- There is no automatic expiration policy in the store; cleanup is driven by reindex’s reconcile and prune steps.
- Orphan cleanup prevents long-term accumulation of abandoned chunks.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

### Backup Strategies
- Back up the SQLite file containing the index if you want to avoid rebuilding.
- Since the index is rebuildable, backups are optional but useful for performance during cold starts.
- Back up the PostgreSQL snapshot table separately if lane publication state matters.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Recovery Procedures for Corrupted Indexes
1. Stop writers to avoid further corruption.
2. Preserve the current SQLite file for forensics.
3. Run `reindex` to rebuild the index from the checkout.
4. If schema corruption occurs, rely on automatic schema rebuild.
5. Verify that `last_indexed_head` reflects the expected commit.
6. Inspect reindex summaries for unexpected churn, raced files, or non-text files.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Conclusion
The index persistence layer is a carefully bounded, rebuildable cache built on SQLite. It separates concerns cleanly: scanning, reconciliation, chunking, persistence, and search. Transactions and write ordering provide crash-safe semantics, while schema versioning and orphan pruning keep the index consistent over time. Credentials are screened before storage, and retrieval is deliberately bounded and explainable. For production durability, treat the SQLite index as fast recoverable state and pair it with appropriate backup practices and external snapshot records where cross-process or backend consistency is required.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### API Surface Summary

| Component | Public Surface | Purpose |
|---|---|---|
| `IndexStore` | `upsert`, `removeMissing`, `files`, `get`, `meta`, `setMeta`, `replaceChunks`, `deleteChunks`, `pruneOrphans`, `chunksOf`, `chunkAt`, `chunkCount`, `searchText`, `symbolsMatching`, `close` | Local SQLite-backed index persistence. |
| `chunkFile` | Returns chunks, symbols, withheld chunks, and textual flag. | Splits text and extracts symbols. |
| `searchIndex` | Returns ranked `IndexHit[]`. | Builds query, collects candidates, ranks, deduplicates. |
| `reindex` | Returns skipped or scanned result. | Orchestrates full indexing workflow. |
| `scanRepository` | Returns files, skips, and truncation flag. | Safe bounded filesystem walk. |
| `reconcile` | Returns added, modified, removed, unchanged. | Difference between previous and new scan. |

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)