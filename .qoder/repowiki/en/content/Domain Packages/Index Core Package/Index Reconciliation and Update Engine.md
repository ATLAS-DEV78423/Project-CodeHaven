# Index Reconciliation and Update Engine

<cite>
**Referenced Files in This Document**
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [git.ts](file://packages/index-core/src/git.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [ignore.ts](file://packages/index-core/src/ignore.ts)
- [index.ts](file://packages/index-core/src/index.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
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
This document describes the index reconciliation engine responsible for keeping a searchable local index consistent with a checked-out repository when files change. The system is built around three principles:

- Incremental updates: only changed files are re-indexed.
- Idempotent runs: repeated executions produce the same stable result.
- Crash-safe writes: partial failures leave garbage that can be swept, never stale search results.

The engine does not directly watch the file system itself; instead, it provides a deterministic diff algorithm, a bounded scanner, a chunker that screens sensitive content, and an SQLite-backed store with transaction boundaries. Callers integrate it with their own event sources such as editor save events, file watchers, batch importers, or Git hooks.

## Project Structure
The reconciliation engine lives in `packages/index-core/src`. Its public surface is exported from the package entry point and includes scanning, reconciliation, chunking, Git integration, searching, and the persistent store.

```mermaid
graph TB
  Entry["index.ts<br/>Public exports"] --> Reindex["reindex.ts<br/>Reconciliation orchestrator"]
  Entry --> Reconcile["reconcile.ts<br/>Diff algorithm"]
  Entry --> Scan["scan.ts<br/>Bounded filesystem scan"]
  Entry --> Chunk["chunk.ts<br/>Text chunking and symbol extraction"]
  Entry --> Git["git.ts<br/>Git port interface"]
  Entry --> Store["store.ts<br/>SQLite index store"]
  Entry --> Ignore["ignore.ts<br/>Ignore policy constants"]

  Reindex --> Reconcile
  Reindex --> Scan
  Reindex --> Chunk
  Reindex --> Git
  Reindex --> Store
  Scan --> Ignore
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Core Components
| Component | Responsibility | Key Inputs | Key Outputs |
|---|---|---|---|
| Scanner | Walks the checkout and hashes readable text files while honoring ignore rules and size/file-count caps. | Repository root, optional max file count, optional max file bytes. | Indexed file list, skipped paths with reasons, truncation flag. |
| Reconciler | Compares previous index state with the new scan to classify added, modified, unchanged, and removed files. | Previous indexed files, newly scanned files. | Reconcile plan with added, modified, removed paths, and unchanged count. |
| Chunker | Decides whether bytes are textual, splits them into line-range chunks, extracts lexical symbols, and screens credentials. | File path and raw bytes. | Chunks, symbols, withheld credential-shaped chunks, and a textual flag. |
| Git Port | Queries the checked-out commit, working-tree cleanliness, and path differences between commits. | Repository root and commit identifiers. | HEAD value, clean/dirty status, or list of changed paths. |
| Store | Persists file metadata, chunk text, FTS token bodies, symbols, and metadata under SQLite transactions. | File rows, chunks, symbols, paths to remove. | Queryable index with search and symbol lookup. |
| Reindex Orchestrator | Applies the skip shortcut, scans, diffs, reads changed files, chunks them, writes atomically, and prunes orphaned data. | Root, store, Git port, options. | Reindex result describing skipped/scanned state and write summary. |

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Architecture Overview
The reconciliation workflow is intentionally narrow: it avoids full re-indexing whenever possible and makes every write proportional to actual changes.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Reindex as "Reindex Orchestrator"
  participant Git as "Git Port"
  participant Scan as "Scanner"
  participant Reconcile as "Reconciler"
  participant Chunk as "Chunker"
  participant Store as "Index Store"

  Caller->>Reindex: "reindex(options)"
  Reindex->>Git: "head(root)"
  alt "HEAD unchanged and tree clean"
    Git-->>Reindex: "unchanged head"
    Reindex-->>Caller: "{status: 'skipped'}"
  else "Scan required"
    Reindex->>Scan: "scanRepository(options)"
    Scan-->>Reindex: "IndexedFile[], skipped, truncated"
    Reindex->>Store: "files()"
    Reindex->>Reconcile: "reconcile(previous, scan.files)"
    Reconcile-->>Reindex: "added, modified, removed, unchanged"
    loop "For each added or modified file"
      Reindex->>Reindex: "read absolute path"
      Reindex->>Reindex: "compare current sha256 with scan hash"
      Reindex->>Chunk: "chunkFile(bytes)"
      Chunk-->>Reindex: "chunks, symbols, withheld, textual"
      Reindex->>Store: "replaceChunks(path, hash, chunks, symbols)"
    end
    Reindex->>Store: "upsert(rows)"
    Reindex->>Store: "removeMissing(scan.files.paths)"
    Reindex->>Store: "deleteChunks(removed)"
    Reindex->>Store: "pruneOrphans()"
    Reindex->>Store: "setMeta(last_indexed_head, head)"
    Reindex-->>Caller: "{status: 'scanned', plan, searchable}"
  end
```

**Diagram sources**
- [reindex.ts:40-182](file://packages/index-core/src/reindex.ts#L40-L182)
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [reconcile.ts:29-65](file://packages/index-core/src/reconcile.ts#L29-L65)
- [chunk.ts:247-325](file://packages/index-core/src/chunk.ts#L247-L325)
- [store.ts:285-511](file://packages/index-core/src/store.ts#L285-L511)
- [git.ts:59-94](file://packages/index-core/src/git.ts#L59-L94)

## Detailed Component Analysis

### Reconciler: Diff Algorithm and Change Classification
The reconciler compares two views of the repository: what the index currently holds and what the latest scan found. It classifies files as:

- **Added**: present in the scan but absent from the previous index.
- **Modified**: present in both sides but with a different content hash.
- **Removed**: present in the previous index but absent from the scan.
- **Unchanged**: present in both sides with the same content hash.

The algorithm uses a map keyed by path for fast lookups on the previous side and a set of paths for the new side. It then iterates the new files once to classify additions and modifications, filters the previous files to find removals, sorts removed paths deterministically, and returns a stable plan.

```mermaid
flowchart TD
  Start(["reconcile(previous, next)"]) --> BuildMap["Build map of previous files by path"]
  BuildMap --> BuildSet["Build set of next file paths"]
  BuildSet --> IterateNext["Iterate next files"]
  IterateNext --> CheckKnown{"Path known?"}
  CheckKnown -->|No| Add["Append to added"]
  CheckKnown -->|Yes| CheckHash{"Content hash differs?"}
  CheckHash -->|Yes| Modify["Append to modified"]
  CheckHash -->|No| Unchanged["Increment unchanged"]
  IterateNext --> FilterRemoved["Filter previous paths not in next"]
  FilterRemoved --> SortRemoved["Sort removed paths"]
  SortRemoved --> Return(["Return {added, modified, removed, unchanged}"])
```

**Diagram sources**
- [reconcile.ts:29-65](file://packages/index-core/src/reconcile.ts#L29-L65)

Key design points:

- Identity is based on SHA-256 content hashes, not modification time. A file whose contents are identical but whose timestamp changed is treated as unchanged.
- The result is deterministic: the same inputs produce the same plan in the same order, making plans loggable and testable.
- Time complexity is approximately linear in the number of scanned files plus the number of previously indexed files, because it builds a map, a set, one pass over the new files, and one filter/sort over removed files.
- Space complexity is linear in the number of files on both sides due to the map and set structures.

**Section sources**
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Scanner: Bounded, Reportable, Symlink-Safe Walk
The scanner walks the repository root using a directory queue rather than recursive callbacks. For each entry, it applies safety and filtering decisions before reading:

1. Reject non-directory entries unless they are regular files.
2. Skip symbolic links and other special files.
3. Apply ignore rules for directories, secrets, binaries, oversized files, and dependency/build output.
4. Respect `maxFiles` to cap memory usage.
5. Hash readable file contents and record size, hash, and modification time.
6. Record rejected paths with explicit reasons so callers can explain missing files.

```mermaid
flowchart TD
  Start(["scanRepository(root, options)"]) --> Init["Initialize pending queue, files, skipped, truncated"]
  Init --> PopDir["Pop directory from queue"]
  PopDir --> ReadDir{"List directory"}
  ReadDir -->|Error| SkipDir["Record skipped directory"]
  ReadDir --> SortEntries["Sort entries by name"]
  SortEntries --> LoopEntries["Loop entries"]
  LoopEntries --> IsDir{"Is directory?"}
  IsDir -->|Yes| CheckIgnoreDir["ignoredDirectory(name)"]
  CheckIgnoreDir -->|Ignored| SkipDirEntry["Record skipped directory"]
  CheckIgnoreDir -->|Allowed| PushDir["Push subdirectory"]
  IsDir -->|No| NotRegular{"Regular file?"}
  NotRegular -->|No| SkipSpecial["Record skipped non-regular file"]
  NotRegular -->|Yes| CapCheck{"At maxFiles?"}
  CapCheck -->|Yes| SetTruncated["Set truncated and stop walk"]
  CapCheck -->|No| Stat["Stat file"]
  Stat --> IgnoreFile["ignoredFile(path, name, size)"]
  IgnoreFile -->|Ignored| SkipFile["Record skipped file"]
  IgnoreFile -->|Allowed| Read["Read file bytes"]
  Read --> Hash["Compute sha256"]
  Hash --> Append["Append IndexedFile"]
  Append --> MoreEntries{"More entries?"}
  MoreEntries -->|Yes| LoopEntries
  MoreEntries -->|No| SortFiles["Sort files and skipped by path"]
  SortFiles --> Return(["Return {files, skipped, truncated}"])
```

**Diagram sources**
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

Important characteristics:

- **Bounded:** The walk stops at `MAX_INDEXED_FILES`, returning `truncated: true` rather than silently indexing a prefix.
- **Reportable:** Every rejected path has a reason, such as VCS directory, dependency directory, secret file, binary file, too large, or not a regular file.
- **Symlink-free:** Symbolic links are rejected before resolution to avoid following links outside the repository boundary.
- **Deterministic ordering:** Entries are sorted during traversal and final lists are sorted by path, which makes subsequent diffs stable.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Chunker: Text Screening, Line-Ranged Chunks, and Symbols
The chunker decides what textual evidence the index may keep. Its policy is deliberate:

- Only files already accepted by the scanner are chunked.
- Bytes containing NUL characters or invalid UTF-8 replacement characters are treated as binary.
- Each chunk is a line range; lines are never split across chunks.
- Chunks close early near a target character count, except when a single minified line must stay intact.
- Chunks matching a credential pattern are withheld and counted rather than stored.
- Lexical symbols are extracted from recognizable declaration shapes without a language parser.

```mermaid
flowchart TD
  Start(["chunkFile(path, bytes)"]) --> Textual{"NUL byte or invalid UTF-8?"}
  Textual -->|Yes| Binary["Return {textual: false, empty chunks/symbols}"]
  Textual -->|No| Decode["Decode UTF-8 text"]
  Decode --> Split["Split normalized lines"]
  Split --> Symbols["Scan lines for lexical symbols"]
  Symbols --> ChunkLines["Group lines into chunks"]
  ChunkLines --> Screen{"Credential-shaped chunk?"}
  Screen -->|Yes| Withhold["Record withheld chunk"]
  Screen -->|No| Keep["Keep chunk"]
  Keep --> More{"More chunks?"}
  Withhold --> More
  More -->|Yes| ChunkLines
  More -->|No| Return(["Return {chunks, symbols, withheld, textual: true}"])
```

**Diagram sources**
- [chunk.ts:247-325](file://packages/index-core/src/chunk.ts#L247-L325)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

Complexity notes:

- Scanning for credentials operates per chunk, not per entire file, so a large file pays credential-screening cost per chunk rather than once for the whole buffer.
- Symbol detection is a closed list of regular expressions applied line-by-line.
- Chunking is linear in the number of lines, with deterministic boundaries.

**Section sources**
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

### Git Port: Cheap Questions About State
The Git port isolates repository queries behind an interface suitable for testing and alternate implementations. It supports:

- Reading the current HEAD.
- Checking whether the working tree is clean.
- Listing repository-relative paths changed between two commits.

The implementation spawns `git` with argument arrays, never shell interpolation, and treats missing Git or non-repository directories as non-fatal cases where the caller should fall back to scanning.

```mermaid
classDiagram
  class GitPort {
    +head(root) string|undefined
    +isClean(root) boolean
    +changedBetween(root, from, to) string[]|undefined
  }

  class DefaultGitPort {
    +head(root) string|undefined
    +isClean(root) boolean
    +changedBetween(root, from, to) string[]|undefined
  }

  GitPort <|.. DefaultGitPort : "createGitPort()"
```

**Diagram sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

### Store: Transactional Persistence and Orphan Sweeping
The store persists:

- Indexed file metadata.
- Chunk rows with line ranges, content hash, and text.
- FTS5 virtual table bodies used for lexical search.
- Lexical symbols.
- Schema version and other metadata.

All mutating operations use explicit database transactions. On error, the transaction rolls back rather than leaving a partially committed index. The store also provides:

- Upsert of file rows.
- Removal of rows no longer present in the scan.
- Atomic replacement of chunks and symbols for a file.
- Deletion of chunks and symbols for removed paths.
- Pruning of orphaned chunks, FTS bodies, and symbols whose file is no longer indexed.

```mermaid
classDiagram
  class IndexStore {
    +upsert(files) void
    +removeMissing(present) number
    +files() IndexedFile[]
    +get(path) IndexedFile|undefined
    +meta(key) string|undefined
    +setMeta(key, value) void
    +replaceChunks(path, contentHash, chunks, symbols) void
    +deleteChunks(paths) number
    +pruneOrphans() number
    +chunksOf(path) IndexChunk[]
    +chunkAt(path, line) IndexChunk|undefined
    +chunkCount() number
    +searchText(match, limit) ChunkMatch[]
    +symbolsMatching(terms, limit) SymbolMatch[]
    +close() void
  }
```

**Diagram sources**
- [store.ts:60-190](file://packages/index-core/src/store.ts#L60-L190)
- [store.ts:285-511](file://packages/index-core/src/store.ts#L285-L511)

Transaction behavior:

- The internal `transaction` helper begins a transaction, executes the body, commits on success, and rolls back on failure.
- File upserts, chunk replacements, deletions, and pruning all run inside transactions.
- Large rowids from FTS5 tombstones are handled through statement execution that avoids unsafe numeric conversion of returned values.

Schema evolution:

- A schema version is stored in metadata.
- A mismatch drops and recreates tables rather than attempting migration, because the index is a cache derived from the checkout.

**Section sources**
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

### Reindex Orchestrator: End-to-End Workflow
The orchestrator combines the above components into a single idempotent update operation.

```mermaid
flowchart TD
  Start(["reindex(options)"]) --> GetHead["git.head(root)"]
  GetHead --> SkipCheck{"force off AND head matches last_indexed_head?"}
  SkipCheck -->|Yes| IsClean["git.isClean(root)"]
  IsClean -->|Yes| Skipped["Return {status: 'skipped'}"]
  SkipCheck -->|No| Scan["scanRepository(options)"]
  Scan --> Plan["reconcile(store.files(), scan.files)"]
  Plan --> LoopChanged{"For each added/modified file"}
  LoopChanged --> ReadAbsolute["absolutePathOf(root, path)"]
  ReadAbsolute --> ReadBytes["readFile(absolute)"]
  ReadBytes --> RaceCheck{"sha256(bytes) == scan.contentHash?"}
  RaceCheck -->|No| DropRace["deleteChunks(path), count racedFiles"]
  RaceCheck -->|Yes| Chunk["chunkFile(bytes)"]
  Chunk --> NonText{"textual?"}
  NonText -->|No| ClearChunks["replaceChunks(path, hash, [], [])"]
  NonText -->|Yes| WriteChunks["replaceChunks(path, hash, chunks, symbols)"]
  LoopChanged --> RowUpsert["store.upsert(added+modified)"]
  RowUpsert --> RemoveMissing["store.removeMissing(scan.paths)"]
  RemoveMissing --> DeleteRemoved["store.deleteChunks(plan.removed)"]
  DeleteRemoved --> Prune["store.pruneOrphans()"]
  Prune --> SaveHead{"head exists?"}
  SaveHead -->|Yes| Meta["store.setMeta(last_indexed_head, head)"]
  SaveHead -->|No| Done["Return scanned result"]
  Meta --> Done
```

**Diagram sources**
- [reindex.ts:40-182](file://packages/index-core/src/reindex.ts#L40-L182)
- [git.ts:59-94](file://packages/index-core/src/git.ts#L59-L94)
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [reconcile.ts:29-65](file://packages/index-core/src/reconcile.ts#L29-L65)
- [chunk.ts:247-325](file://packages/index-core/src/chunk.ts#L247-L325)
- [store.ts:285-511](file://packages/index-core/src/store.ts#L285-L511)

Key behaviors:

- **Skip shortcut:** If HEAD matches the last indexed commit and the working tree is clean, the entire scan is skipped.
- **Dirty tree defeats skip:** An unchanged commit with uncommitted edits still scans, because the index must reflect the working tree.
- **Race protection:** Between scanning and reading a file, its contents may change. If the current read no longer matches the scan hash, the orchestrator deletes its old chunks and counts it as raced rather than storing stale excerpts.
- **Write order:** Chunks are written first, then file rows, then removals. This ensures a crash cannot make a file appear searchable while its chunks are missing.
- **Idempotency:** Running twice produces the same stable state. Interrupted runs are recovered by the next run’s reconcile and prune steps.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Dependency Analysis
The reconciliation pipeline has clear layering:

- `index.ts` is the public facade.
- `reindex.ts` coordinates higher-level policy.
- `scan.ts` owns filesystem access and ignore policy.
- `reconcile.ts` owns change classification.
- `chunk.ts` owns text policy and symbol extraction.
- `git.ts` owns repository-state queries.
- `store.ts` owns persistence.

```mermaid
graph LR
  IndexExport["index.ts"] --> ReindexModule["reindex.ts"]
  IndexExport --> ReconcileModule["reconcile.ts"]
  IndexExport --> ScanModule["scan.ts"]
  IndexExport --> ChunkModule["chunk.ts"]
  IndexExport --> GitModule["git.ts"]
  IndexExport --> StoreModule["store.ts"]
  ReindexModule --> ReconcileModule
  ReindexModule --> ScanModule
  ReindexModule --> ChunkModule
  ReindexModule --> GitModule
  ReindexModule --> StoreModule
  ScanModule --> IgnoreModule["ignore.ts"]
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [reindex.ts:1-30](file://packages/index-core/src/reindex.ts#L1-L30)
- [scan.ts:1-20](file://packages/index-core/src/scan.ts#L1-L20)

Coupling observations:

- The orchestrator depends on all core modules, but lower layers do not depend on the orchestrator.
- The scanner depends only on filesystem APIs and the ignore policy.
- The chunker depends on contract-defined credential patterns and pure text processing.
- The store depends on SQLite and chunk types but does not know about filesystem events.
- The Git port is replaceable, reducing coupling to the actual `git` command.

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [reindex.ts:1-30](file://packages/index-core/src/reindex.ts#L1-L30)
- [scan.ts:1-20](file://packages/index-core/src/scan.ts#L1-L20)
- [chunk.ts:1-20](file://packages/index-core/src/chunk.ts#L1-L20)
- [git.ts:1-30](file://packages/index-core/src/git.ts#L1-L30)
- [store.ts:1-60](file://packages/index-core/src/store.ts#L1-L60)

## Performance Considerations
The engine is designed for large codebases by avoiding work proportional to the whole repository whenever possible.

### Minimizing Work
| Optimization | How It Works | Benefit |
|---|---|---|
| HEAD-and-cleanness skip | Compare HEAD with `last_indexed_head` and check for a clean working tree. | Avoids scanning and hashing on common save-and-no-op scenarios. |
| Content-hash identity | Uses SHA-256, not mtime, to detect changes. | Prevents unnecessary rewrites when timestamps change without content changes. |
| Incremental diff | Reconciles previous index state with the new scan. | Writes only added, modified, and removed files. |
| Bounded scan | Stops after `MAX_INDEXED_FILES`. | Prevents memory exhaustion in very large repositories. |
| Per-file size cap | Ignores files larger than `MAX_INDEXED_FILE_BYTES`. | Avoids indexing generated bundles and large artifacts. |
| Line-ranged chunks | Keeps chunks small and human-checkable. | Improves search relevance and limits excerpt size. |
| Credential screening | Withholds chunks matching secret patterns. | Reduces risk and avoids storing sensitive text. |
| Transactional writes | Groups mutations into SQLite transactions. | Reduces disk sync overhead and guarantees atomicity. |
| Orphan pruning | Removes chunks and symbols for files no longer indexed. | Prevents index growth after renames and deletions. |

### Batch Updates
Batch updates should merge multiple filesystem events into one reconciliation call:

- Coalesce adds, modifications, and deletions within a short time window.
- Prefer one `reindex` call per logical batch, such as a user-triggered save burst or a bulk import.
- Use `force` only when necessary; otherwise let the skip shortcut handle trivial events.
- Monitor the returned `SearchableSummary` to distinguish skipped runs from real work.

### Monitoring Progress
Callers can observe reconciliation progress through:

- Status: `skipped` versus `scanned`.
- Plan: number of added, modified, removed, and unchanged files.
- Searchable summary: chunks written, symbols extracted, withheld credential-shaped chunks, non-text files, raced files, and pruned orphan chunks.
- Truncation flag: indicates the scan hit the file-count limit.

### Concurrency and Conflict Handling
The engine does not implement distributed locking or concurrent-write coordination. Its concurrency model is optimistic:

- If two reconciliations run concurrently against the same store, the later write wins because file rows are upserted by path and chunks are replaced atomically per path.
- Concurrent edits can cause race checks: if a file changed between the scan and the read, its text is dropped and retried on the next run.
- For safe multi-process or multi-worker setups, callers should serialize `reindex` calls or coordinate externally so that only one reconciliation mutates the store at a time.

### Failure Recovery
- Failed transactions roll back automatically.
- Interrupted writes can leave orphaned chunks; the next run prunes them.
- Stale chunks under changed hashes are dropped before writing new chunks.
- Schema mismatches drop and rebuild the cache rather than risking incompatible state.

[No sources needed since this section aggregates previously analyzed behavior]

## Troubleshooting Guide

### Common Symptoms and Causes
| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| File not searchable despite being saved | File was ignored, binary, too large, or decoded as non-text. | Inspect `ScanResult.skipped` and `SearchableSummary.nonTextFiles`. |
| File appears missing after rename | Renames are treated as deletion plus addition. | Ensure both old and new paths are represented in the scan. |
| Index grows after deletions | Orphaned chunks remain from interrupted runs. | Run reconciliation again to trigger `pruneOrphans`. |
| Search returns nothing after a save | File changed between scan and read; text was dropped as raced. | Retry reconciliation; check `SearchableSummary.racedFiles`. |
| Very slow initial index | Large repository, many ignored directories, or high file count. | Tune `maxFiles`, verify ignore policy, and monitor `truncated`. |
| Stale content served | Hash mismatch or inconsistent chunk-row state. | Run another reconciliation; verify write order and transaction integrity. |

### Debugging Steps
1. Enable logging of the reconcile plan to see added, modified, removed, and unchanged counts.
2. Inspect scan skips to understand why files were excluded.
3. Check whether HEAD matches the last indexed commit and whether the working tree is clean.
4. Verify that file reads succeed and that the current SHA-256 matches the scan hash.
5. Confirm that chunks are written before file rows and that removals happen last.
6. Run a follow-up reconciliation to sweep orphaned chunks.
7. Validate that the store schema version matches the running build.

**Section sources**
- [reindex.ts:40-182](file://packages/index-core/src/reindex.ts#L40-L182)
- [scan.ts:60-182](file://packages/index-core/src/scan.ts#L60-L182)
- [store.ts:285-511](file://packages/index-core/src/store.ts#L285-L511)

## Conclusion
The index reconciliation engine prioritizes correctness and incremental efficiency over brute-force rescans. Its diff algorithm classifies changes by content hash, its scanner bounds and reports filesystem access safely, its chunker enforces text and credential policies, and its store provides transactional persistence with crash recovery. The orchestrator ties these pieces together into an idempotent update flow that skips when possible, writes proportionally to changes, and cleans up after interruptions.

For production use, integrate the engine with your event source, batch related changes, monitor reconciliation summaries, serialize concurrent updates, and rely on the next run to recover from transient races and partial failures.