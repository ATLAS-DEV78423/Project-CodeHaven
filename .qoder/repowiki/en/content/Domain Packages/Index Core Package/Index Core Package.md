# Index Core Package

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/index-core/src/index.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [git.ts](file://packages/index-core/src/git.ts)
- [paths.ts](file://packages/index-core/src/paths.ts)
- [ignore.ts](file://packages/index-core/src/ignore.ts)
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
The index core package is the local indexing and search layer for a code repository. It turns a checked-out workspace into a searchable SQLite-backed cache by scanning files, splitting readable text into bounded line-range chunks, extracting lightweight lexical symbols, building an FTS5 full-text index, and exposing ranking search results with bounded excerpts.

It intentionally avoids heavy language parsing and external native dependencies:
- Scanning rejects symlinks, binaries, secrets, dependency directories, oversized files, and paths outside the repository root.
- Text chunking splits only UTF-8-safe text into stable line ranges.
- Symbol extraction uses a closed set of regular expressions against declaration shapes rather than a per-language parser.
- Search sanitizes user input, builds safe FTS5 expressions, and ranks path, symbol, filename, and full-text matches together.
- The store is built on Node’s built-in `node:sqlite` and is rebuilt from scratch when its schema version changes.

This makes the package suitable as a durable-but-rebuildable cache: losing it costs a rescan, not data migration.

## Project Structure
The package exports a single public surface through `index.ts`, which re-exports scanning, chunking, searching, context budgeting, Git integration, path safety, ignore rules, reconciliation, and store operations.

```mermaid
graph TB
  A["Public API<br/>index.ts"] --> B["File scanning<br/>scan.ts"]
  A --> C["Text chunking + symbols<br/>chunk.ts"]
  A --> D["Search orchestration<br/>search.ts"]
  A --> E["SQLite store + FTS5<br/>store.ts"]
  A --> F["Update pipeline<br/>reindex.ts"]
  A --> G["Change diff<br/>reconcile.ts"]
  A --> H["Context budgeting<br/>context.ts"]
  A --> I["Git interface<br/>git.ts"]
  A --> J["Path boundary<br/>paths.ts"]
  A --> K["Ignore policy<br/>ignore.ts"]
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Core Components
| Component | Responsibility | Key Outputs / Contracts |
|---|---|---|
| `scanRepository` | Walks a checkout safely and hashes allowed files | `ScanResult` with indexed files, skipped reasons, truncation flag |
| `chunkFile` | Decides whether bytes are textual, splits lines, screens credentials, extracts symbols | `ChunkResult` with chunks, symbols, withheld chunks, textual flag |
| `IndexStore` | Persists file metadata, chunks, symbols, metadata, and FTS5 content | CRUD methods, FTS search, symbol lookup, orphan pruning |
| `searchIndex` | Parses, sanitizes, and ranks queries across path, name, symbol, and FTS | Ranked `IndexHit[]` with bounded excerpts |
| `localContextHits` | Applies a byte budget over ranked hits for prompt context | `LocalContextResult` with hits and dropped count |
| `reindex` | Brings the index up to date using Git hints, scan, reconcile, and chunk writes | `ReindexResult` with skip, plan, truncated status, and searchable summary |
| `reconcile` | Computes added, modified, removed, and unchanged files | `ReconcilePlan` keyed by content hash |
| `createGitPort` | Runs cheap Git commands without shell interpolation | `GitPort` with HEAD, cleanliness, and changed-path queries |
| `repoRelativeOf` / `absolutePathOf` | Enforces repository-relative path boundaries | Safe relative or absolute paths, or rejection reason |
| `ignoredDirectory` / `ignoredFile` | Closed list of VCS, dependency, build output, secret, binary, and oversized refusals | `IgnoreReason` or undefined |

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

## Architecture Overview
The indexing pipeline has two main flows: update (write) and retrieval (read).

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Reindex as "reindex.ts"
  participant Git as "git.ts"
  participant Scan as "scan.ts"
  participant Reconcile as "reconcile.ts"
  participant Chunk as "chunk.ts"
  participant Store as "store.ts"

  Caller->>Reindex: "reindex(options)"
  Reindex->>Git: "head(root)"
  alt Head unchanged and tree clean
    Git-->>Reindex: "HEAD value"
    Reindex-->>Caller: "{ status: 'skipped' }"
  else Update needed
    Reindex->>Scan: "scanRepository(root, limits)"
    Scan-->>Reindex: "{ files, skipped, truncated }"
    Reindex->>Reconcile: "reconcile(previousFiles, scannedFiles)"
    Reconcile-->>Reindex: "{ added, modified, removed, unchanged }"
    loop For each added or modified file
      Reindex->>Reindex: "read file bytes"
      Reindex->>Reindex: "compare current sha256 with scan hash"
      alt Hash differs
        Reindex->>Store: "deleteChunks(path)"
      else Bytes match
        Reindex->>Chunk: "chunkFile(path, bytes)"
        Chunk-->>Reindex: "{ chunks, symbols, withheld, textual }"
        Reindex->>Store: "replaceChunks(path, hash, chunks, symbols)"
      end
    end
    Reindex->>Store: "upsert(files), removeMissing(scan.files)"
    Reindex->>Store: "deleteChunks(removed), pruneOrphans()"
    Store-->>Reindex: "counts"
    Reindex-->>Caller: "{ status: 'scanned', plan, truncated, searchable }"
  end
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

## Detailed Component Analysis

### File Scanning Pipeline
`scanRepository` performs a bounded, reported, symlink-free directory walk:
- Directories are sorted before traversal so scans are deterministic.
- Entries are classified as directories, regular files, or other types.
- Symlinks and non-regular entries are skipped and recorded.
- Path safety is enforced before reading: every entry is validated against the repository root.
- Ignore rules reject VCS and dependency directories, secrets, binaries, and oversized files.
- A `maxFiles` cap stops the walk early and marks the result truncated.
- Read failures are reported as skips rather than fatal errors.
- Allowed files are hashed with SHA-256 and returned with size, mtime, and normalized path.

```mermaid
flowchart TD
  Start(["Start scan"]) --> ResolveRoot["Resolve root"]
  ResolveRoot --> Init["Initialize files, skipped, truncated"]
  Init --> Loop{"Pending directory?"}
  Loop -->|No| SortAndReturn["Sort results and return"]
  Loop -->|Yes| ListDir["List directory entries"]
  ListDir --> SortEntries["Sort entries by name"]
  SortEntries --> ForEach["For each entry"]
  ForEach --> Relative["Compute repo-relative path"]
  Relative --> ValidPath{"Path under root?"}
  ValidPath -->|No| SkipPath["Record skip with rejection"] --> NextEntry["Next entry"]
  ValidPath -->|Yes| TypeCheck{"Directory?"}
  TypeCheck -->|Yes| IgnoredDir{"Ignored directory?"}
  IgnoredDir -->|Yes| SkipDir["Record skip"] --> NextEntry
  IgnoredDir -->|No| PushDir["Push directory to pending"] --> NextEntry
  TypeCheck -->|No| Regular{"Regular file?"}
  Regular -->|No| SkipOther["Record skip as not regular"] --> NextEntry
  Regular --> CapCheck{"Reached maxFiles?"}
  CapCheck -->|Yes| MarkTruncated["Set truncated and stop walk"] --> SortAndReturn
  CapCheck -->|No| StatFile["Stat file"]
  StatFile --> IgnoreCheck["Apply ignore policy"]
  IgnoreCheck --> IsIgnored{"Ignored?"}
  IsIgnored -->|Yes| SkipIgnored["Record skip with reason"] --> NextEntry
  IsIgnored -->|No| ReadFile["Read file bytes"]
  ReadFile --> HashBytes["Hash bytes with SHA-256"]
  HashBytes --> Record["Record IndexedFile"] --> NextEntry
  NextEntry --> Loop
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Text Chunking and Symbol Extraction
`chunkFile` applies three deliberate gates after scanning already agreed to read a file:
1. **Textual gate:** Rejects bytes containing NUL characters or UTF-8 replacement characters.
2. **Credential gate:** Screens each chunk against the memory contract’s secret pattern; matched chunks are withheld rather than stored.
3. **Boundary gate:** Splits text into stable line-range chunks capped at both a target character count and a maximum number of lines.

Symbol extraction is lexical and line-oriented:
- Comment lines are ignored.
- A closed list of patterns recognizes declarations such as classes, interfaces, functions, variables, structs, traits, enums, modules, and some method-like forms.
- Patterns are ordered from specific to general, and the first match wins.
- Symbols record the declaration kind, name, and 1-based line.

```mermaid
flowchart TD
  Input["bytes, path"] --> TextCheck{"Has NUL or invalid UTF-8?"}
  TextCheck -->|Yes| NonText["Return textual=false, empty chunks/symbols"]
  TextCheck -->|No| Decode["Decode as UTF-8 text"]
  Decode --> SplitLines["Normalize line endings and split lines"]
  SplitLines --> SymbolScan["Scan each line for declaration patterns"]
  SymbolScan --> ChunkLines["Split lines into bounded chunks"]
  ChunkLines --> SecretCheck{"Chunk matches secret pattern?"}
  SecretCheck -->|Yes| Withheld["Record withheld chunk"] --> MoreChunks{"More chunks?"}
  SecretCheck -->|No| KeepChunk["Keep chunk"] --> MoreChunks
  MoreChunks -->|Yes| ChunkLines
  MoreChunks -->|No| Result["Return chunks, symbols, withheld, textual=true"]
```

**Diagram sources**
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

**Section sources**
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

### PostgreSQL FTS5 Integration
There is no PostgreSQL integration in this package. The implementation uses SQLite with FTS5:
- `chunk_fts` is a virtual FTS5 table tokenized with `unicode61`.
- The FTS body stores tokenized text, while original chunk text lives in `index_chunks.text`.
- The FTS table is contentless (`content=''`) with `contentless_delete=1`, so deletes can use rowids efficiently.
- Queries are sanitized into quoted prefix-matching terms joined by OR.
- Scores come from BM25 and are exposed as lower-is-better numeric values.

```mermaid
classDiagram
  class IndexStore {
    +upsert(files)
    +removeMissing(paths)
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

  class SQLiteFTS5 {
    +virtual_table "chunk_fts"
    +tokenize "unicode61"
    +contentless_delete=1
    +match(expression)
    +bm25_score()
  }

  IndexStore --> SQLiteFTS5 : "queries FTS5 expression"
```

**Diagram sources**
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

**Section sources**
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

### Code Structure Analysis for Symbol Extraction
Symbols are not parsed through a language grammar. Instead, they are extracted from the start of each line after comment filtering. This design trades completeness for simplicity, predictability, and low failure modes.

Key characteristics:
- Pattern order matters because earlier patterns override later ones.
- Only the first capturing group becomes the symbol name.
- Supported kinds include function, class, interface, type, enum, variable, method, struct, trait, and module.
- Because scope is not tracked, the index answers “where is this declared?” rather than “which scope owns this identifier.”

```mermaid
flowchart TD
  Line["One source line"] --> Comment{"Is comment line?"}
  Comment -->|Yes| NoSymbol["Skip symbol extraction"]
  Comment -->|No| TryPatterns["Try closed pattern list"]
  TryPatterns --> Match{"Pattern captures name?"}
  Match -->|Yes| Emit["Emit { name, kind, line }"]
  Match -->|No| NextPattern["Try next pattern"]
  NextPattern --> TryPatterns
  Emit --> Done["Done for this line"]
  NoSymbol --> Done
```

**Diagram sources**
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

**Section sources**
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

### Search Query Processing and Ranking
`searchIndex` is synchronous because SQLite is synchronous and callers on hot paths should not await a cache lookup. Its processing stages are:
1. Normalize query and Windows separators.
2. Tokenize identifiers using camelCase-aware logic.
3. Drop one-character tokens.
4. Build safe FTS5 expressions from letters and digits only.
5. Detect path-shaped queries by slashes or extensions.
6. Collect candidates from:
   - Exact path matches.
   - Filename stem matches.
   - Lexical symbol matches.
   - FTS5 text matches.
7. Rank candidates by reason, score, path, and line.
8. Deduplicate by generated hit ID.
9. Cut to the requested limit.

```mermaid
flowchart TD
  Q["User query"] --> Normalize["Normalize separators and casing"]
  Normalize --> Tokenize["Lexical tokens"]
  Tokenize --> FilterShort["Drop single-character tokens"]
  FilterShort --> PathShaped{"Path-shaped query?"}
  PathShaped -->|Yes| PathCandidates["Find exact_path and name_match candidates"]
  PathShaped -->|No| SymbolCandidates["Find symbol candidates"]
  PathShaped -->|No| FTSExpression["Build safe FTS5 expression"]
  FTSExpression --> FTSCandidates["Find FTS candidates"]
  PathCandidates --> Rank["Rank, dedupe, limit"]
  SymbolCandidates --> Rank
  FTSCandidates --> Rank
  Rank --> Hits["Ranked IndexHit[]"]
```

**Diagram sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

**Section sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)

### Context Budgeting
`localContextHits` wraps `searchIndex` and enforces a byte budget for prompt context:
- It iterates ranked hits.
- It measures excerpt bytes using UTF-8 length.
- It drops hits that would exceed the budget rather than truncating excerpts.
- It reports how many hits were found but dropped.

This is important because a raw hit limit does not bound the prompt payload: fifty hits with 2,000-character excerpts could otherwise exceed a prompt budget.

**Section sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)

### Update Mechanism and Crash Safety
`reindex` implements a careful update strategy:
- **Fast skip:** If the last indexed commit equals HEAD and the working tree is clean, it returns immediately.
- **Scan:** Walks the repository and records hashes.
- **Reconcile:** Compares previous and new file sets by content hash, not mtime.
- **Idempotent chunk write:** Reads changed files once more, compares their current hash with the scan hash, and drops stale text if a race occurred.
- **Write order:** Chunks first, then file rows, then removals. A crash between these phases leaves garbage chunks that `pruneOrphans` removes later.
- **Metadata:** Stores the indexed HEAD so future runs can skip.

```mermaid
flowchart TD
  Start(["Start reindex"]) --> CheckHead["Read HEAD and compare with indexed head"]
  CheckHead --> FastSkip{"Force off, head equal, tree clean?"}
  FastSkip -->|Yes| ReturnSkipped["Return skipped"]
  FastSkip -->|No| Scan["Scan repository"]
  Scan --> Plan["Reconcile previous vs scanned"]
  Plan --> ProcessChanged["Process added and modified files"]
  ProcessChanged --> RaceCheck{"Current hash equals scan hash?"}
  RaceCheck -->|No| DeleteStale["Delete chunks for raced file"]
  RaceCheck -->|Yes| ChunkAndStore["Chunk, screen, extract symbols, replace chunks"]
  ChunkAndStore --> UpsertRows["Upsert file rows and remove missing"]
  DeleteStale --> UpsertRows
  UpsertRows --> Cleanup["Delete removed chunks and prune orphans"]
  Cleanup --> SaveHead["Save indexed HEAD"]
  SaveHead --> ReturnScanned["Return scanned result"]
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Indexing Strategies
- **Content-hash identity:** Files are compared by SHA-256, so touched-but-unchanged files do not trigger redundant work.
- **Bounded scanning:** `MAX_INDEXED_FILES` prevents unbounded growth and forces callers to handle truncation.
- **Per-file size gating:** Default and configurable byte limits avoid indexing large generated bundles.
- **Closed ignore lists:** VCS, dependency, build output, secret, binary, and oversized files are excluded early.
- **Line-range chunks:** Stable boundaries make hits checkable and enable incremental updates.
- **Credential screening:** Chunks matching the secret pattern are withheld and counted, not silently stored.
- **Schema-versioned store:** A mismatch drops and rebuilds the cache rather than attempting migration.

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

### Search Query Optimization
- **Token sanitization:** Only Unicode letters and digits are accepted in FTS5 expressions.
- **Prefix matching:** Each term is prefix-matched, so partial identifiers still find relevant code.
- **CamelCase tokenization:** Identifiers like `createGitPort` become multiple words so searches for either form can match.
- **Path-shaped optimization:** Queries with slashes or extensions are treated as filenames and ranked above word matches.
- **BM25 scoring:** FTS5 scores are preserved so better matches rank ahead of weaker matches within the same reason.
- **Excerpt bounds:** Excerpts are windowed around the matched line and hard-capped at 2,000 characters.
- **Hit ID stability:** IDs are readable when short and hashed when long, avoiding collisions for deep paths.

**Section sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

### Examples of Building Indexes, Executing Searches, and Integrating
These examples describe usage patterns without embedding code.

#### Build an index for a repository
1. Open an `IndexStore` at a persistent path or `":memory:"` for tests.
2. Create a `GitPort` with `createGitPort`.
3. Call `reindex` with `root`, `store`, and `git`.
4. Inspect the result:
   - `status === "skipped"` means the cached commit and clean tree made a rescan unnecessary.
   - `status === "scanned"` includes the reconciliation plan, truncation flag, and searchable summary.
5. On error or shutdown, close the store.

Expected behaviors:
- A dirty working tree prevents the fast skip even if HEAD is unchanged.
- Truncation means the scan stopped early; callers may need to report or adjust limits.
- Raced files cause chunk deletion because the file changed between scan hashing and reading.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)

#### Execute a search
1. Use `searchIndex` with a store, query string, and optional limit.
2. Handle ranked hits by reason:
   - `exact_path`: strongest match when the user names a file.
   - `symbol`: declaration matches, scored by exactness.
   - `name_match`: filename-based matches.
   - `fts`: full-text matches with BM25 scores.
3. Render excerpts using the hit’s line range and content hash.

Optimization tips:
- Avoid extremely broad queries; short tokens are filtered out.
- Prefer path-shaped queries when naming files.
- Use the context budget wrapper when sending excerpts to prompts.

**Section sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)

#### Integrate with broader search infrastructure
- The package exposes contracts compatible with the surrounding system through shared types such as `IndexHit`, `MemorySecretPattern`, and repository-relative path schemas.
- Consumers should treat the index as a local cache:
  - Refresh it on repository events.
  - Honor truncation and skipped-file reasons.
  - Treat credential-shaped chunks as absent rather than failing silently.
  - Close the store when no longer needed.

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)

## Dependency Analysis
The package is layered by responsibility and keeps coupling minimal:

```mermaid
graph LR
  Ignore["ignore.ts"] --> Scan["scan.ts"]
  Paths["paths.ts"] --> Scan
  Scan --> Reconcile["reconcile.ts"]
  Scan --> Reindex["reindex.ts"]
  Paths --> Reindex
  Chunk["chunk.ts"] --> Reindex
  Reconcile --> Reindex
  Store["store.ts"] --> Reindex
  Git["git.ts"] --> Reindex
  Store --> Search["search.ts"]
  Chunk --> Search
  Search --> Context["context.ts"]
  Index["index.ts"] --> All["All modules"]
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Performance Considerations
- **Avoid full rescans:** Use the HEAD and cleanliness checks to skip when possible.
- **Limit scan breadth:** Tune `maxFiles` and `maxFileBytes` for your repository size.
- **Reuse the store:** Opening and closing a persistent store repeatedly is expensive; reuse it for related operations.
- **Prefer targeted queries:** Path-shaped and symbol queries are cheaper and more precise than broad full-text queries.
- **Budget context:** Use `LOCAL_CONTEXT_MAX_BYTES` to prevent prompt payloads from growing linearly with hit count.
- **Watch truncation:** A truncated scan means the index is incomplete; callers should expose that state to users or operators.
- **Expect idempotent retries:** The pipeline is designed to be rerun safely after interruptions.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| A file is never searchable | It was rejected by ignore rules, decoded as binary, or contained only credential-shaped chunks | Check skipped reasons and `withheld` counts; verify extension and content |
| Search returns nothing | Query reduced to fewer than two characters, or no tokens survived sanitization | Expand the query or remove punctuation-only input |
| Results feel irrelevant | Broad FTS query outranked by weak matches | Use path-shaped or symbol-focused queries; rely on ranking |
| Index grows unexpectedly | `.codehaven` state was indexed or ignore rules were relaxed | Confirm `.codehaven` remains ignored and review `IGNORED_DIRECTORIES` |
| A saved change is not visible | Working tree was dirty but HEAD was unchanged, causing a fast skip that was later invalidated | Force a reindex or wait for the watcher to detect changes |
| A race condition drops text | File changed between scan hashing and chunk writing | The package deletes stale chunks; rerun reindex to repopulate |
| SQLite throws a large-number error | Node 26 converts `lastInsertRowid` to a JavaScript number beyond safe integer range | The store avoids this by using `all()` instead of `run()` for statements whose rowid is not consumed |
| Schema mismatch rebuilds the index | `INDEX_SCHEMA_VERSION` changed | Accept the rebuild; the cache is intentionally derivable |

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [chunk.ts:1-325](file://packages/index-core/src/chunk.ts#L1-L325)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [store.ts:1-511](file://packages/index-core/src/store.ts#L1-L511)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Conclusion
The index core package defines a clear boundary around local repository indexing:
- It scans safely and deterministically.
- It chunks only textual content into stable line ranges.
- It extracts lightweight lexical symbols without language-specific parsers.
- It persists metadata, chunks, symbols, and FTS5 bodies in SQLite.
- It sanitizes and ranks user queries across path, filename, symbol, and full-text signals.
- It budgets context for prompts and handles crashes, races, and schema evolution gracefully.

Its primary design principle is transparency: every refusal, skip, truncation, and withheld chunk is observable so callers can explain what the index did and did not do.

[No sources needed since this section summarizes without analyzing specific files]