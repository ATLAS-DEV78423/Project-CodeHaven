# Package Overview and Entry Point

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/index-core/src/index.ts)
- [package.json](file://packages/index-core/package.json)
- [tsconfig.json](file://packages/index-core/tsconfig.json)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [git.ts](file://packages/index-core/src/git.ts)
- [ignore.ts](file://packages/index-core/src/ignore.ts)
- [paths.ts](file://packages/index-core/src/paths.ts)
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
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
The `@codehaven/index-core` package is the local file indexing subsystem for CodeHaven. Its single responsibility is to transform repository files into searchable chunks while keeping source code local and bounded. It does not send code off-machine; it reads a checkout, hashes files, applies ignore rules, splits textual content into line ranges, stores those chunks locally, and answers queries through a SQLite-backed index.

In the broader CodeHaven architecture, this package owns the boundary between filesystem state and searchable memory:
- Consumers ask for context or search results.
- The bridge process coordinates Git operations and higher-level orchestration.
- This package performs scanning, chunking, reconciliation, persistence, and retrieval within one trusted local runtime.

The trust boundary is enforced by rejecting paths outside the repository root, refusing symlinks, treating non-text bytes as unsearchable, screening chunks against credential-shaped patterns, and storing everything under a versioned local SQLite schema.

## Project Structure
The package is a small TypeScript module rooted at `packages/index-core`. Its public surface is re-exported from a single entry point, and its implementation is split into focused modules for scanning, ignoring, chunking, storage, searching, Git coordination, path safety, and reconciliation.

```mermaid
graph TB
  IndexEntry["index.ts<br/>Public exports"] --> Scan["scan.ts<br/>Repository walk"]
  IndexEntry --> Ignore["ignore.ts<br/>Ignore policy"]
  IndexEntry --> Chunk["chunk.ts<br/>Text splitting and symbols"]
  IndexEntry --> Store["store.ts<br/>SQLite index store"]
  IndexEntry --> Search["search.ts<br/>Retrieval and ranking"]
  IndexEntry --> Context["context.ts<br/>Local prompt budget"]
  IndexEntry --> Reindex["reindex.ts<br/>Update pipeline"]
  IndexEntry --> Git["git.ts<br/>Git port interface"]
  IndexEntry --> Paths["paths.ts<br/>Path safety"]
  IndexEntry --> Reconcile["reconcile.ts<br/>Diff planner"]
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Package Configuration
The package declares itself as an ES module with a single export entry pointing to `src/index.ts`, and exposes its types directly from that file. Its only dependency is the workspace contract package, which provides shared schemas such as repository-relative path validation and index hit shapes.

Key configuration points:
- Name: `@codehaven/index-core`
- Version: `0.1.0`
- Module type: ES module
- Export entry: `.` → `./src/index.ts`
- Types entry: `./src/index.ts`
- Dependency: `@codehaven/contracts` via workspace protocol

**Section sources**
- [package.json:1-13](file://packages/index-core/package.json#L1-L13)

### TypeScript Setup
The package extends the repository-wide base TypeScript configuration and restricts compilation to its `src` directory. It emits output to `dist`, records incremental build information, references the contracts package, and includes all `.ts` files under `src`.

TypeScript characteristics:
- Base config inherited from the repository root.
- Source root: `src`.
- Output directory: `dist`.
- Build info file: `dist/.tsbuildinfo`.
- Project reference: `../contracts`.
- Included files: `src/**/*.ts`.

**Section sources**
- [tsconfig.json:1-10](file://packages/index-core/tsconfig.json#L1-L10)

### How Consumers Import the Package
Consumers import from the package root rather than internal modules:

- Basic initialization example: create a Git port, open an index store, and call the main update function.
- Dependency injection pattern: pass `root`, `store`, and `git` into `reindex`; pass `store` into `localContextHits` or `searchIndex`.
- Bridge integration: the bridge supplies the Git runner and the durable store, while this package owns scanning, chunking, and search logic.

Example usage shape (no source code included):
```typescript
import {
  createGitPort,
  openIndexStore,
  reindex,
  localContextHits,
  searchIndex,
} from "@codehaven/index-core";

const git = createGitPort();
const store = openIndexStore({ path: "/path/to/codehaven-index.db" });

await reindex({
  root: "/path/to/repository",
  store,
  git,
});

const context = localContextHits({
  store,
  userPrompt: "where is createGitPort defined",
});

const hits = searchIndex({
  store,
  query: "reconcile plan",
});
```

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

## Core Components
This section summarizes the main responsibilities exposed through the package entry point.

| Module | Main Exports | Responsibility |
|---|---|---|
| `chunk.ts` | `CHUNK_CHARS`, `CHUNK_LINES`, `lexicalBody`, `lexicalTokens`, `chunkFile`, `ChunkResult`, `IndexChunk`, `IndexSymbol`, `SymbolKind`, `WithheldChunk` | Split text into line-based chunks, extract lexical symbols, screen credentials, and decide whether bytes are textual. |
| `context.ts` | `LOCAL_CONTEXT_MAX_BYTES`, `LocalContextOptions`, `LocalContextResult`, `localContextHits` | Wrap search results in a per-prompt byte budget and report dropped hits. |
| `git.ts` | `createGitPort`, `GitPort` | Provide a testable interface for checking HEAD, tree cleanliness, and changed paths. |
| `ignore.ts` | `IgnoreReason`, `ignoredDirectory`, `ignoredFile`, `MAX_INDEXED_FILE_BYTES`, `MAX_INDEXED_FILES` | Define closed ignore rules for VCS, dependencies, build outputs, secrets, binaries, and oversized files. |
| `paths.ts` | `absolutePathOf`, `isUnder`, `PathRejection`, `repoRelativeOf` | Enforce the repository-root path boundary and normalize Windows separators. |
| `reconcile.ts` | `ReconcilePlan`, `reconcile` | Compare previous and scanned files using content hashes to produce an additive update plan. |
| `reindex.ts` | `INDEXED_HEAD_KEY`, `ReindexOptions`, `ReindexResult`, `reindex`, `SearchableSummary` | Coordinate scan, reconcile, chunk, persist, prune, and skip optimization. |
| `scan.ts` | `IndexedFile`, `ScanOptions`, `ScanResult`, `ScanSkip`, `scanRepository` | Walk the repository safely, hash readable files, and report skipped paths. |
| `search.ts` | `MAX_EXCERPT_CHARS`, `MAX_SEARCH_HITS`, `SearchOptions`, `searchIndex` | Parse queries safely, rank matches, build excerpts, and return structured hits. |
| `store.ts` | `ChunkMatch`, `INDEX_SCHEMA_VERSION`, `IndexStore`, `SymbolMatch`, `openIndexStore` | Manage SQLite tables, metadata, chunks, symbols, FTS search, and cleanup. |

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Architecture Overview
The indexing lifecycle has four stages: scan, reconcile, chunk-and-store, and search. The optional skip stage makes unchanged repositories fast by avoiding expensive work.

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
    alt "Head unchanged and tree clean"
      Git-->>Reindex: "unchanged head"
      Reindex-->>Caller: "skipped"
    else "Update needed"
      Reindex->>Scan: "scanRepository(root, limits)"
      Scan-->>Reindex: "files + skipped"
      Reindex->>Reconcile: "reconcile(previousFiles, scannedFiles)"
      Reconcile-->>Reindex: "added / modified / removed"
      loop "Added and modified files"
        Reindex->>Chunk: "chunkFile(path, bytes)"
        Chunk-->>Reindex: "chunks, symbols, withheld"
        Reindex->>Store: "replaceChunks(path, hash, chunks, symbols)"
      end
      Reindex->>Store: "upsert + removeMissing + deleteChunks"
      Reindex->>Store: "pruneOrphans()"
      Reindex-->>Caller: "scanned result"
    end
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

## Detailed Component Analysis

### Public API Surface
The entry point re-exports the stable surface consumers should use. Internal modules like `paths.ts`, `reconcile.ts`, and `git.ts` are also exported so callers can inspect rejection reasons, inspect plans, or supply alternative Git implementations.

Highlights:
- Chunking constants and symbol types come from `chunk.ts`.
- Local context budgeting comes from `context.ts`.
- Git coordination uses the `GitPort` interface.
- Ignore policy constants and helpers come from `ignore.ts`.
- Path utilities expose both conversion functions and rejection reasons.
- Reconciliation exposes both the plan type and the diff algorithm.
- Reindexing exposes options, results, summary, and the indexed-head metadata key.
- Scanning exposes file identity, options, skips, and truncation status.
- Searching exposes options, hit limits, excerpt limits, and the search function.
- Storage exposes schema version, store interface, chunk/symbol match types, and the opener.

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

### Reindex Pipeline
`reindex` is the central orchestrator. Its design emphasizes three properties:
1. Skip when possible.
2. Write only what changed.
3. Recover from interruption without serving stale data.

```mermaid
flowchart TD
  Start(["Start reindex"]) --> ReadHead["Read HEAD from Git"]
  ReadHead --> CheckSkip{"Force disabled?<br/>HEAD equals stored head?"}
  CheckSkip -->|Yes| IsClean["Ask Git if tree is clean"]
  IsClean -->|Yes| ReturnSkipped["Return 'skipped'"]
  IsClean -->|No| Proceed["Proceed with scan"]
  CheckSkip -->|No| Proceed
  Proceed --> Scan["Walk repository"]
  Scan --> Plan["Reconcile previous vs scanned"]
  Plan --> LoopFiles["For each added or modified file"]
  LoopFiles --> ReadBytes["Read file bytes"]
  ReadBytes --> HashCheck{"Hash still matches?"}
  HashCheck -->|No| DropRace["Drop raced file"]
  HashCheck -->|Yes| Chunk["Chunk text and symbols"]
  Chunk --> Textual{"Is textual?"}
  Textual -->|No| ReplaceEmpty["Replace with empty chunks"]
  Textual -->|Yes| Persist["Persist chunks, symbols, rows"]
  Persist --> Cleanup["Remove missing, delete removed chunks, prune orphans"]
  Cleanup --> StoreHead["Store last indexed head"]
  StoreHead --> ReturnScanned["Return 'scanned' result"]
  DropRace --> Cleanup
  ReplaceEmpty --> Cleanup
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

Key behaviors:
- A saved HEAD plus a clean tree avoids scanning entirely.
- A dirty tree defeats the skip even when HEAD is unchanged.
- File bytes are rehashed before chunking to detect races.
- Non-text files stop being searchable by replacing their chunks.
- Chunks are written before rows so crashes leave invisible garbage, not stale paths.
- Orphan cleanup runs after writes.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

### Repository Scanner
`scanRepository` walks the checkout safely and deterministically:
- Directories are visited in sorted order.
- Symlinks and other non-regular entries are skipped.
- Directory names are checked against a closed ignore list.
- File size and extension are checked before reading.
- Only readable regular files are hashed and recorded.
- Truncation is reported instead of silently returning a partial index.

```mermaid
flowchart TD
  Enter(["Enter scanRepository"]) --> Init["Initialize pending queue, files, skipped, truncated"]
  Init --> PopDir["Pop next directory"]
  PopDir --> ListEntries["List directory entries"]
  ListEntries --> Sort["Sort entries by name"]
  Sort --> ForEach["Process each entry"]
  ForEach --> Relative["Compute repo-relative path"]
  Relative --> Valid{"Path under root?"}
  Valid -->|No| RecordSkip["Record path rejection"]
  Valid -->|Yes| Kind{"Regular file or directory?"}
  Kind -->|Directory| Ignored{"Ignored directory?"}
  Ignored -->|Yes| RecordDirSkip["Record directory skip"]
  Ignored -->|No| QueueDir["Queue directory"]
  Kind -->|Not regular| RecordNonRegular["Record non-regular skip"]
  Kind -->|Regular| Limit{"Under maxFiles?"}
  Limit -->|No| SetTruncated["Mark truncated and stop walking"]
  Limit -->|Yes| Stat["Stat file"]
  Stat --> IgnoreCheck{"Ignore policy rejects?"}
  IgnoreCheck -->|Yes| RecordFileSkip["Record file skip"]
  IgnoreCheck -->|No| ReadFile["Read file bytes"]
  ReadFile --> Hash["Compute sha256"]
  Hash --> AddFile["Add IndexedFile"]
  AddFile --> NextEntry["Next entry"]
  RecordSkip --> NextEntry
  RecordDirSkip --> NextEntry
  RecordNonRegular --> NextEntry
  QueueDir --> NextEntry
  SetTruncated --> Done(["Return ScanResult"])
  NextEntry --> PopDir
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

### Ignore Policy
The ignore policy is intentionally closed. It refuses:
- Version control directories.
- Dependency directories.
- Build outputs.
- CodeHaven state directories.
- Secret files by exact name, prefix, or extension.
- `.ssh/` paths.
- Binary media and executable extensions.
- Oversized files.

It does not parse `.gitignore`. That is a deliberate boundary: the index avoids a full ignore parser because its job is to make retrieval cheaper without introducing parsing failure modes or accidental inclusion of sensitive files.

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Path Safety Boundary
Path handling is the first defense against reading private files outside the repository:
- `repoRelativeOf` resolves roots, rejects absolute or escaped paths, normalizes Windows separators, and validates against the contract’s relative-path schema.
- `absolutePathOf` is the inverse and also refuses unsafe relative inputs.
- `isUnder` supports directory-bound checks.

This boundary is applied before file reads and before constructing absolute paths for chunking.

**Section sources**
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

### Chunking and Symbol Extraction
Chunking is responsible for converting textual bytes into searchable units:
- A chunk is a line range, never a split line.
- Chunk targets are `CHUNK_LINES` lines and approximately `CHUNK_CHARS` characters.
- Binary bytes are rejected even when the filename suggests text.
- Chunks matching credential-shaped patterns are withheld and counted rather than stored.
- Lexical tokens split camelCase and Unicode identifiers so searches can match both identifier forms and natural-language phrases.
- Symbols are extracted by closed regex patterns for common declaration shapes across languages.

This module does not parse language syntax; it trades completeness for predictability and low failure risk.

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

### Index Store
The store is a local SQLite database containing:
- Metadata table for values such as the last indexed HEAD.
- Indexed files table for file identity and hashes.
- Chunk table for original text ranges.
- Full-text search virtual table built on tokenized bodies.
- Symbols table for lexical declarations.

Important store properties:
- Schema version is explicit and causes rebuild on mismatch.
- FTS is contentless to avoid duplicating text.
- Transactions replace chunks atomically per file.
- Orphan pruning removes chunks whose files no longer exist.
- Search accepts pre-sanitized FTS expressions, not raw user input.

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

### Search and Local Context
`searchIndex` builds safe FTS expressions from sanitized tokens, ranks candidates by reason and score, produces bounded excerpts, and returns structured hits. `localContextHits` wraps search results in a per-prompt byte budget and reports how many hits were dropped.

Ranking priorities:
- Exact path matches.
- Symbol matches.
- File-name matches.
- Full-text matches.
- Recent session matches are reserved for higher layers; this package does not invent them.

Excerpts are bounded twice:
- By a window of lines around the matched line.
- By the maximum excerpt character count.

**Section sources**
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)

### Git Port
The Git layer is modeled as an interface so the package remains testable and reusable by the bridge:
- `head` reads the current commit.
- `isClean` checks for modified or untracked paths.
- `changedBetween` lists differing paths between two commits.

The default implementation spawns `git` with argument arrays, never shell interpolation, and treats missing binaries or invalid repositories as recoverable failures rather than hard exceptions.

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

### Reconciliation
`reconcile` computes the difference between the previous index and a fresh scan:
- Added files are new.
- Modified files have different content hashes.
- Removed files are no longer present.
- Identical files are counted as unchanged and do not trigger writes.

Using content hashes rather than modification time prevents unnecessary churn when a file is touched but not changed.

**Section sources**
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

## Dependency Analysis
The package has one external runtime dependency and one project dependency:

- External dependency: Node standard library modules (`node:crypto`, `node:fs/promises`, `node:path`, `node:child_process`, `node:sqlite`).
- Project dependency: `@codehaven/contracts` for shared schemas and types.

Internal dependencies form a clear flow from filesystem state toward persistence and retrieval:

```mermaid
graph LR
  Git["git.ts"] --> Reindex["reindex.ts"]
  Ignore["ignore.ts"] --> Scan["scan.ts"]
  Paths["paths.ts"] --> Scan
  Paths --> Reindex
  Scan --> Reconcile["reconcile.ts"]
  Reconcile --> Reindex
  Chunk["chunk.ts"] --> Reindex
  Chunk --> Search["search.ts"]
  Store["store.ts"] --> Reindex
  Store --> Search
  Search --> Context["context.ts"]
```

**Diagram sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Performance Considerations
The package is optimized for cheap updates and bounded memory:
- Skip optimization avoids scanning when HEAD and tree state are unchanged.
- Scans cap total files and per-file size.
- Reconciliation compares content hashes to avoid rewriting unchanged files.
- Only added and modified files are read again and chunked.
- SQLite is used as an in-process cache; losing it costs a rescan, not data loss.
- FTS stores tokenized bodies without duplicating text.
- Search caps hit count and excerpt length.
- Local context adds another byte budget over search hits.

Recommended usage patterns:
- Keep one persistent `IndexStore` instance per process.
- Call `reindex` after repository changes.
- Use `localContextHits` when building prompts to respect prompt budgets.
- Inspect `truncated` on scan results to decide whether to warn users about incomplete indexes.

## Troubleshooting Guide
Common situations and their likely causes:

| Symptom | Likely Cause | What to Inspect |
|---|---|---|
| `reindex` returns `skipped` | HEAD matches stored value and the working tree is clean. | Git HEAD and store metadata key. |
| Files appear in scan but not in search | Bytes failed textual check, matched a credential pattern, or were removed by ignore rules. | Chunk result `textual`, `withheld`, and scan `skipped`. |
| Index stops early | Scan reached `maxFiles`. | Scan result `truncated`. |
| Search returns no hits | Query reduced to no safe tokens, or files are not indexed yet. | Search query sanitization and index state. |
| Stale-looking index after crash | Crash during write or interrupted run. | Orphan pruning and retry behavior. |
| Git errors do not throw | Missing `git` binary or invalid repository. | Git port returns undefined or false instead of throwing. |

Operational guidance:
- If a race occurs between scanning and reading, the file is dropped and retried on the next run.
- If a file becomes non-text, its chunks are cleared so it is no longer searchable.
- If the SQLite schema changes, the store rebuilds rather than attempting migration.
- If Git cannot answer a range query, callers should fall back to scanning.

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

## Conclusion
The `@codehaven/index-core` package is a focused, trust-aware local indexing subsystem. It turns repository state into searchable chunks without sending source code off-machine, enforces strict path boundaries, applies a closed ignore policy, and persists results in a versioned SQLite cache. Consumers interact with it through a small set of well-scoped exports: scanning, chunking, reconciling, storing, searching, and updating. The bridge process owns higher-level coordination and may inject Git runners and stores, while this package owns the transformation from filesystem to searchable index.