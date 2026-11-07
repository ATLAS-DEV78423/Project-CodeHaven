# Full Reindex Orchestration

<cite>
**Referenced Files in This Document**
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [reindex.test.ts](file://packages/index-core/test/reindex.test.ts)
- [snapshots.ts](file://apps/api/src/snapshots.ts)
- [snapshot-publish-plan.md](file://docs/superpowers/plans/2026-10-31-cp6.7-6.9-snapshot-publish.md)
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

## Introduction
This document describes the full reindex orchestration system that coordinates complete rebuilds of the search index. It covers the pipeline from repository scan through chunking, persistence, and verification, as well as how the current implementation achieves idempotent incremental updates, crash recovery, resource bounds, progress reporting, error handling, and validation.

The system is centered on a single orchestrator function that:
- Determines whether a full rescan is needed.
- Scans the repository with bounded file discovery.
- Computes a diff against the existing index.
- Reads changed files once.
- Chunks text safely.
- Persists chunks, symbol metadata, and file rows in a deterministic order.
- Prunes orphaned data left by interrupted runs.
- Records the indexed commit so future runs can skip unchanged work.

A separate snapshot service exists in the API layer for lane-based change publication; it is not the reindex orchestrator but is relevant when coordinating external checkpoints or applying changes after an index rebuild.

## Project Structure
The reindex logic lives in `packages/index-core`, split into small, testable responsibilities:

| File | Responsibility |
|---|---|
| `reindex.ts` | Orchestrates scanning, reconciliation, chunking, persistence, pruning, and head tracking. |
| `scan.ts` | Bounded filesystem walk producing identity hashes and skipping non-text or excluded paths. |
| `reconcile.ts` | Computes added, modified, removed, and unchanged files between old and new scans. |
| `chunk.ts` | Splits textual content into line-range chunks, extracts lexical symbols, and screens credentials. |
| `store.ts` | SQLite-backed persistence for file rows, chunks, symbols, FTS tokens, and metadata. |
| `reindex.test.ts` | End-to-end loop tests over a real filesystem and a fake Git port. |
| `snapshots.ts` | Lane-scoped snapshot publish/review/apply service (separate from indexing). |
| `snapshot-publish-plan.md` | Contract and state-machine documentation for snapshots. |

```mermaid
graph TB
  Caller["Caller"] --> Reindex["Reindex Orchestrator<br/>packages/index-core/src/reindex.ts"]
  Reindex --> Scan["Repository Scanner<br/>packages/index-core/src/scan.ts"]
  Reindex --> Reconcile["Diff Engine<br/>packages/index-core/src/reconcile.ts"]
  Reindex --> Chunker["Chunker & Symbol Extractor<br/>packages/index-core/src/chunk.ts"]
  Reindex --> Store["SQLite Index Store<br/>packages/index-core/src/store.ts"]
  Caller --> SnapshotService["Snapshot Service<br/>apps/api/src/snapshots.ts"]
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [snapshots.ts:1-200](file://apps/api/src/snapshots.ts#L1-L200)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [snapshots.ts:1-200](file://apps/api/src/snapshots.ts#L1-L200)

## Core Components
The reindex orchestrator exposes a single primary operation with options for root path, store, Git port, file limits, optional force rescans, and a result type describing whether work was skipped or scanned.

Key responsibilities:
- **Skip decision**: If the last indexed HEAD matches the current HEAD and the working tree is clean, return immediately without scanning.
- **Scan**: Walk the repository, hash readable files, report skipped paths, and signal truncation when the configured file limit is reached.
- **Reconcile**: Compare previous and new scans to compute only what must be written.
- **Text processing**: Read changed files exactly once, detect races where content changed between scan and read, and chunk only UTF-8 text while screening credential-shaped chunks.
- **Persistence**: Write chunks first, then file rows, then removals, enabling safe crash recovery.
- **Verification**: Prune orphaned chunks after row updates and record the indexed HEAD.

The orchestrator returns:
- A skipped result when no work is necessary.
- A scanned result including the reconciliation plan, truncation flag, and searchable summary counters such as chunks written, symbols extracted, withheld credential chunks, non-text files, raced files, and pruned orphan chunks.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reindex.test.ts:1-200](file://packages/index-core/test/reindex.test.ts#L1-L200)

## Architecture Overview
The reindex pipeline is a sequential, deterministic process rather than a concurrent worker pool. Concurrency control and cancellation are delegated to the caller; the orchestrator itself performs one coherent transactional update per call.

```mermaid
flowchart TD
  Start(["Start reindex"]) --> CheckHead["Read repository HEAD"]
  CheckHead --> SkipCheck{"Force disabled?<br/>HEAD unchanged?<br/>Tree clean?"}
  SkipCheck -->|Yes| Skipped["Return skipped result"]
  SkipCheck -->|No| Scan["Bounded repository scan"]
  Scan --> Plan["Compute reconcile plan"]
  Plan --> LoopFiles["Iterate added and modified files"]
  LoopFiles --> ReadFile["Read file bytes"]
  ReadFile --> RaceCheck{"Bytes still match scan hash?"}
  RaceCheck -->|No| DropRace["Delete stale chunks and count raced file"]
  RaceCheck -->|Yes| Chunk["Chunk text and extract symbols"]
  Chunk --> Textual{"Is UTF-8 text?"}
  Textual -->|No| ClearChunks["Replace with empty chunks"]
  Textual -->|Yes| PersistChunks["Persist chunks and symbols"]
  ClearChunks --> NextFile["Next file"]
  PersistChunks --> NextFile
  DropRace --> NextFile
  NextFile -->|More| LoopFiles
  NextFile -->|Done| PersistRows["Upsert file rows"]
  PersistRows --> RemoveMissing["Remove missing file rows"]
  RemoveMissing --> DeleteRemoved["Delete chunks for removed files"]
  DeleteRemoved --> Prune["Prune orphaned chunks"]
  Prune --> RecordHead["Record indexed HEAD if available"]
  RecordHead --> Result(["Return scanned result"])
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

## Detailed Component Analysis

### Reindex Orchestrator
The orchestrator implements the end-to-end workflow. Its design emphasizes three properties:
1. The cheapest update is no update at all.
2. Writes are proportional to changes, not repository size.
3. Crash recovery leaves garbage that is swept, never stale searchable results.

Important behaviors:
- **Skip optimization**: Compares stored indexed HEAD with current HEAD and checks whether the working tree is clean. A dirty tree defeats the skip even when HEAD has not moved.
- **Force mode**: Allows rescanning even when HEAD and tree appear unchanged. Force does not bypass the reconcile diff; it only bypasses the early skip.
- **Race detection**: Re-reads changed files and compares their SHA-256 with the hash recorded during scanning. If they differ, the old text is dropped rather than stored under a stale hash.
- **Write order**: Chunks before rows before removals. This prevents two bad states:
  - A chunk visible without its file row.
  - A file row visible without any chunks.
- **Idempotency**: Re-running the same reindex after success is safe because the next run sees the stored HEAD and a clean tree and skips.

```mermaid
classDiagram
  class ReindexOrchestrator {
    +reindex(options) ReindexResult
    -INDEXED_HEAD_KEY string
    -sha256(bytes) string
  }
  class ReindexOptions {
    +root string
    +store IndexStore
    +git GitPort
    +maxFiles number
    +maxFileBytes number
    +force boolean
  }
  class ReindexResult {
    <<union>>
  }
  class SearchableSummary {
    +chunks number
    +symbols number
    +withheldChunks number
    +nonTextFiles number
    +racedFiles number
    +prunedChunks number
  }

  ReindexOrchestrator --> ReindexOptions : "consumes"
  ReindexOrchestrator --> ReindexResult : "returns"
  ReindexResult --> SearchableSummary : "scanned variant"
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reindex.test.ts:1-200](file://packages/index-core/test/reindex.test.ts#L1-L200)

### Repository Scanner
The scanner walks the checkout deterministically and produces a list of indexed files along with skipped entries.

Key characteristics:
- **Bounded**: Stops at `maxFiles`. Returns `truncated: true` instead of silently indexing a prefix.
- **Reported**: Every rejected directory or file appears in `skipped` with a reason.
- **Symlink-safe**: Non-regular entries are skipped without following symlinks.
- **Deterministic**: Directories are sorted by name, and the final file list is sorted by path, making scans comparable across runs.
- **Hashing**: Uses SHA-256 over file bytes so content identity, not mtime, drives reconciliation.

Complexity:
- Time: O(N log N) for sorting plus I/O proportional to discovered files.
- Space: O(F + S) for file records and skipped records, where F is indexed files and S is skipped entries.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

### Reconciliation Engine
Reconciliation computes the minimal set of writes needed to make the index match the scanned tree.

It returns:
- `added`: files present in the scan but absent from the index.
- `modified`: files with a different content hash.
- `removed`: paths present in the index but absent from the scan.
- `unchanged`: files whose hash matches.

Design decisions:
- Identity is based on content hash, not modification time.
- The algorithm builds a map from old paths and a set of new paths, then iterates the new scan to classify changes.
- Removed paths are sorted deterministically.

Complexity:
- Time: O(P + N), where P is previous file count and N is new scan count.
- Space: O(P + N) for the map and result collections.

```mermaid
flowchart TD
  Input["Previous files<br/>New scan"] --> BuildMap["Build path→file map from previous"]
  BuildMap --> Classify["Classify each new file"]
  Classify --> Added{"Path missing?"}
  Added -->|Yes| Add["Add to added"]
  Added -->|No| HashCompare{"Content hash differs?"}
  HashCompare -->|Yes| Modify["Add to modified"]
  HashCompare -->|No| Unchanged["Increment unchanged"]
  Classify --> Removed["Collect removed paths"]
  Removed --> SortRemoved["Sort removed paths"]
  SortRemoved --> Output["Return plan"]
```

**Diagram sources**
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

**Section sources**
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Chunking and Symbol Extraction
Chunking transforms textual file content into searchable units while protecting secrets.

Rules:
- Only files already accepted by the scanner are chunked.
- Binary files are detected by NUL bytes or invalid UTF-8 decoding.
- Each chunk is screened for credential-shaped patterns using the shared memory secret pattern.
- Credential-shaped chunks are withheld and counted rather than stored.
- Chunks are line ranges; a single minified line may exceed the character target but is never split.
- Symbols are extracted using lexical patterns for common declaration shapes across languages.

Configuration constants:
- `CHUNK_LINES`: lines per chunk before starting a new chunk.
- `CHUNK_CHARS`: target character count per chunk.

Output includes:
- Stored chunks.
- Extracted symbols.
- Withheld chunks.
- A boolean indicating whether the file is textual.

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

### Persistence Store
The store uses SQLite via Node’s built-in SQLite binding. It persists:
- File metadata in `indexed_files`.
- Line-range chunks in `index_chunks`.
- Lexical symbols in `index_symbols`.
- Tokenized text in an FTS5 virtual table.
- Metadata such as the last indexed HEAD.

Key design points:
- Schema version is embedded; mismatch drops and rebuilds the cache rather than attempting migration.
- FTS is contentless: tokenization is stored separately from the original text to avoid duplication.
- Transactions protect per-file chunk replacement.
- Orphan cleanup removes chunks whose file is no longer indexed.

Operations exposed to the orchestrator:
- `upsert(files)`
- `removeMissing(present)`
- `replaceChunks(path, contentHash, chunks, symbols)`
- `deleteChunks(paths)`
- `pruneOrphans()`
- `meta(key)` / `setMeta(key, value)`

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

### Snapshot Service (External Coordination Surface)
The snapshot service is not part of the reindex orchestrator. It manages lane-scoped snapshots with authorization, transitions, audit recording, and conflict handling. It is relevant when coordinating external checkpoints or applying changes after an index rebuild.

Responsibilities:
- Publish snapshots with strict attribution checks.
- List snapshots with pagination limits.
- Review snapshots while preventing self-review.
- Record apply outcomes and distinguish recovery-required failures from ordinary dirty targets.

State machine:
- Local → Published → Reviewed → Applied or Conflicted.

**Section sources**
- [snapshots.ts:1-360](file://apps/api/src/snapshots.ts#L1-L360)
- [snapshot-publish-plan.md:1-200](file://docs/superpowers/plans/2026-10-31-cp6.7-6.9-snapshot-publish.md#L1-L200)

## Dependency Analysis
The reindex system has a clear dependency direction:

```mermaid
graph LR
  Reindex["reindex.ts"] --> Scan["scan.ts"]
  Reindex --> Reconcile["reconcile.ts"]
  Reindex --> Chunk["chunk.ts"]
  Reindex --> Store["store.ts"]
  Scan --> Ignore["ignore.ts"]
  Scan --> Paths["paths.ts"]
  Reconcile --> ScanTypes["IndexedFile from scan.ts"]
  Chunk --> Contracts["@codehaven/contracts MEMORY_SECRET_PATTERN"]
  Store --> ChunkTypes["IndexChunk, IndexSymbol, lexicalBody"]
```

Coupling and cohesion:
- `reindex.ts` is the highest-level coordinator but remains thin; most behavior lives in focused modules.
- `scan.ts` owns filesystem traversal and ignore policy integration.
- `reconcile.ts` is stateless and purely functional.
- `chunk.ts` owns text safety rules and lexical analysis.
- `store.ts` owns persistence schema and SQL operations.

Potential circular dependencies:
- None observed among these core files. Imports flow from orchestrator toward utilities.

External integration points:
- Git operations are abstracted through a `GitPort`, allowing tests to simulate HEAD and tree state.
- Contracts provide shared secret patterns and schema types.

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

## Performance Considerations

### Concurrency Model
The current orchestrator runs sequentially:
- One scan.
- One reconciliation.
- One pass over changed files.
- One persistence phase.

There is no internal concurrency for reading files, chunking, or writing chunks. This avoids race conditions around file reads and simplifies crash recovery.

Concurrency should be introduced at the caller level if needed, with explicit coordination:
- Limit parallel reindexes per repository.
- Serialize conflicting operations on the same workspace or lane.
- Use cancellation tokens or abort signals externally.

### Resource Limits
- `maxFiles` bounds the scan walk.
- `maxFileBytes` filters oversized files during scanning.
- `CHUNK_LINES` and `CHUNK_CHARS` bound chunk size.
- Per-file byte caps prevent unbounded memory usage from a single large file.

### Memory Usage Patterns
- The scanner accumulates all indexed files and skipped entries until completion.
- Changed files are read one at a time.
- Chunks are accumulated per file and written immediately.
- SQLite holds the persistent index in disk-backed tables; FTS stores tokenized bodies separately.
- In-memory testing uses an in-memory SQLite database, which keeps memory pressure low during tests but does not reflect production disk-backed storage.

### Optimization Strategies
- Prefer the default skip: unchanged HEAD and clean tree avoids scanning entirely.
- Use force mode sparingly; it bypasses the skip but still benefits from reconcile.
- Tune `maxFiles` for very large repositories to avoid long scans.
- Run reindexes during low-traffic periods to reduce contention with live queries and user edits.
- Monitor `truncated` to ensure the caller knows when the scan did not cover the entire repository.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Failure Modes

| Symptom | Likely Cause | Recovery |
|---|---|---|
| Reindex returns skipped repeatedly | HEAD unchanged and tree clean | No action needed; verify the caller intended a forced rescan. |
| Reindex scans every run | No HEAD stored or HEAD changes frequently | Check Git integration and whether the repository root is version-controlled. |
| Search returns nothing after edit | File became binary or content changed between scan and read | Inspect `searchable.racedFiles` and `searchable.nonTextFiles`; rerun after stabilizing the file. |
| Index grows but searches remain incomplete | Scan hit `maxFiles` | Increase `maxFiles` and investigate ignored directories. |
| Orphaned data appears after crash | Process interrupted during write | The next run calls `pruneOrphans`; check `searchable.prunedChunks`. |
| Credential-shaped content is not searchable | Chunk screened by secret pattern | Review `searchable.withheldChunks`; redact or move secrets outside indexed scope. |

### Progress Reporting
The orchestrator does not emit streaming progress events. Callers can report progress by:
- Recording whether the run was skipped or scanned.
- Reading `plan.added.length`, `plan.modified.length`, and `plan.removed.length`.
- Tracking total files from the scan.
- Counting persisted chunks and symbols.
- Monitoring truncated scans and raced files.

For fine-grained progress, wrap the orchestrator in a caller that tracks iteration state and emits periodic status updates.

### Error Handling
- Unreadable directories during scanning are reported as skipped entries rather than failing the whole scan.
- Files readable during scanning but unavailable during the read phase are skipped, and the next run retries them because the row still reflects the earlier hash.
- Stale text is explicitly dropped when the file’s hash changes between scan and read.
- Orphan cleanup is automatic after row updates.

### Validation Steps
After a reindex:
1. Confirm the result status is either `skipped` or `scanned`.
2. If scanned, inspect `truncated`.
3. Verify `plan.added`, `plan.modified`, and `plan.removed` match expectations.
4. Check `searchable.chunks` and `searchable.symbols` are nonzero for expected text files.
5. Investigate `searchable.withheldChunks`, `searchable.nonTextFiles`, and `searchable.racedFiles`.
6. Confirm the indexed HEAD is set when running over a Git repository.
7. Run representative search queries to validate retrieval.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reindex.test.ts:1-200](file://packages/index-core/test/reindex.test.ts#L1-L200)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

## Conclusion
The full reindex orchestration system is a carefully ordered, deterministic pipeline designed for correctness, idempotency, and crash resilience. It avoids unnecessary work through HEAD and tree checks, minimizes writes through hashing-based reconciliation, protects secrets through credential-shaped chunk screening, and guarantees index integrity through a strict persistence order followed by orphan cleanup.

Concurrent execution and cancellation are not implemented inside the orchestrator; they belong to the caller. For production use, callers should:
- Run one reindex per repository unless explicitly coordinating multiple independent workspaces.
- Enforce resource limits through `maxFiles` and `maxFileBytes`.
- Report progress using the returned plan and searchable summary.
- Treat `truncated` as a signal that the scan was incomplete.
- Schedule heavy reindexes during low-traffic windows.
- Use the snapshot service when coordinating lane-scoped checkpoints or applied changes alongside indexing.