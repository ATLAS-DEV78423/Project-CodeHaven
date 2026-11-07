# File Scanning and Path Resolution

<cite>
**Referenced Files in This Document**
- [scan.ts](file://packages/index-core/src/scan.ts)
- [ignore.ts](file://packages/index-core/src/ignore.ts)
- [paths.ts](file://packages/index-core/src/paths.ts)
- [git.ts](file://packages/index-core/src/git.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [reconcile.ts](file://packages/index-core/src/reconcile.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [index.ts](file://packages/index-core/src/index.ts)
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
This document explains the file scanning subsystem that turns a checked-out repository into an indexed, searchable form. The scanner walks directories, hashes files, refuses unsafe or unwanted paths, resolves filesystem paths to normalized repository-relative index paths, and integrates with Git for incremental updates.

The system is intentionally conservative: it does not parse `.gitignore` files itself, it avoids following symlinks, it rejects binary and secret files by policy, and it reports every skipped path so callers can explain missing results rather than silently pretending nothing was found.

## Project Structure
The scanning pipeline lives primarily in `packages/index-core`. Its responsibility boundaries are narrow:

| Module | Responsibility |
|---|---|
| `scan.ts` | Directory traversal, symlink avoidance, hashing, bounded walk, skip reporting |
| `ignore.ts` | Closed ignore policy for directories, secrets, binaries, and oversized files |
| `paths.ts` | Safe conversion between absolute filesystem paths and normalized repository-relative index paths |
| `git.ts` | Cheap Git queries for HEAD, cleanliness, and changed paths |
| `reindex.ts` | Orchestration: skip when unchanged, scan, reconcile, chunk text, write store |
| `reconcile.ts` | Deterministic diff between previous and scanned file lists |
| `chunk.ts` | Text detection, credential screening, line-chunking, lexical symbol extraction |
| `store.ts` | SQLite-backed persistence of file metadata, chunks, symbols, and FTS search data |
| `index.ts` | Public exports from the package |

```mermaid
graph TB
  Reindex["reindex.ts<br/>Orchestrator"] --> Scan["scan.ts<br/>Directory traversal"]
  Reindex --> Git["git.ts<br/>HEAD, clean, changedBetween"]
  Reindex --> Reconcile["reconcile.ts<br/>Diff previous vs scanned"]
  Reindex --> Chunk["chunk.ts<br/>Text, symbols, credentials"]
  Reindex --> Store["store.ts<br/>SQLite persistence"]
  Scan --> Ignore["ignore.ts<br/>Closed ignore policy"]
  Scan --> Paths["paths.ts<br/>Path normalization"]
  Reindex --> Paths
  Chunk --> Store
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Core Components

### Scanner: directory discovery and file enumeration
The scanner performs a bounded, deterministic walk over the checkout root:

- It resolves the root once and maintains a queue of absolute directory paths.
- Each directory entry is sorted by name so repeated scans produce the same order.
- Directories are tested against a closed list before descending.
- Non-regular entries such as symlinks, sockets, FIFOs, and device nodes are skipped.
- Symlink safety is enforced at the entry type check, not after resolving the link target.
- Regular files are stat-checked, ignored through the policy, optionally size-limited, read, hashed with SHA-256, and recorded with size, content hash, and mtime.
- If the configured maximum number of indexed files is reached, the walk stops and returns `truncated: true`.
- Every refusal goes into `skipped`, with a reason string instead of failing the whole scan.

Important design notes from the implementation:

- The scanner is **bounded**: it caps both the number of indexed files and the bytes read per file.
- The scanner is **reported**: skipped paths include reasons like VCS directories, dependency directories, build outputs, secrets, binaries, oversized files, or non-regular files.
- The scanner is **symlink-free**: it never follows symbolic links.
- The scanner does **not parse `.gitignore`**: ignore logic is a closed list in `ignore.ts`.
- The scanner does **not decode text** or extract symbols: that belongs to later stages.

```mermaid
flowchart TD
  Start(["Scan start"]) --> ResolveRoot["Resolve root to absolute path"]
  ResolveRoot --> InitQueue["Initialize pending directory queue"]
  InitQueue --> PopDir{"More directories?"}
  PopDir -->|No| SortAndReturn["Sort files and skips, return result"]
  PopDir -->|Yes| ListDir["List directory entries"]
  ListDir --> SortEntries["Sort entries by name"]
  SortEntries --> ForEach["For each entry"]
  ForEach --> Relative["Compute repository-relative path"]
  Relative --> Outside{"Outside root?"}
  Outside -->|Yes| SkipBadPath["Skip with path rejection"]
  Outside -->|No| IsDir{"Is directory?"}
  IsDir -->|Yes| DirIgnored{"Ignored directory?"}
  DirIgnored -->|Yes| SkipDir["Skip directory with reason"]
  DirIgnored -->|No| EnqueueDir["Enqueue absolute directory"]
  IsDir -->|No| IsFile{"Is regular file?"}
  IsFile -->|No| SkipNotRegular["Skip non-regular file"]
  IsFile -->|Yes| CheckLimit{"Under maxFiles?"}
  CheckLimit -->|No| SetTruncated["Mark truncated and stop walk"]
  CheckLimit -->|Yes| Stat["Stat file"]
  Stat --> IgnoreCheck["Apply ignore policy"]
  IgnoreCheck --> Ignored{"Ignored?"}
  Ignored -->|Yes| SkipReason["Skip with ignore reason"]
  Ignored -->|No| ReadFile["Read file bytes"]
  ReadFile --> Hash["SHA-256 hash"]
  Hash --> Record["Record indexed file"]
  Record --> ForEach
  SkipBadPath --> ForEach
  SkipDir --> ForEach
  SkipNotRegular --> ForEach
  EnqueueDir --> PopDir
  SetTruncated --> SortAndReturn
  SkipReason --> ForEach
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

### Ignore policy: directories, secrets, binaries, and size limits
The ignore layer is deliberately small and explicit. It exists because a general `.gitignore` parser would introduce parsing bugs, edge cases, and the risk of indexing something the user meant to exclude.

Policy categories:

| Category | Examples | Reason |
|---|---|---|
| Version control directories | `.git`, `.hg`, `.svn` | `vcs_directory` |
| Dependency directories | `node_modules`, `bower_components`, `.venv`, `venv`, `__pycache__`, `vendor` | `dependency_directory` |
| Build output directories | `dist`, `build`, `out`, `target`, `coverage`, `.next`, `.turbo` | `build_output` |
| Index state | `.codehaven` | `codehaven_state` |
| Secret names | `.env`, `.netrc`, `.npmrc`, `.pgpass`, SSH keys | `secret_file` |
| Secret extensions | `.pem`, `.key`, `.p12`, `.pfx`, `.keystore`, `.jks`, `.asc`, `.gpg` | `secret_file` |
| Secret paths | Any path under `.ssh/` | `secret_file` |
| Binary extensions | Images, media, archives, executables, objects, fonts, databases | `binary_file` |
| Oversized files | Larger than the byte limit | `too_large` |

Key configuration constants:

- Maximum indexed file bytes: 512 KiB.
- Maximum indexed files per scan: 50,000.

The policy is applied to directory names first, then to file basenames, extension checks, secret-path patterns, binary extensions, and finally file size.

```mermaid
flowchart TD
  Entry["Ignore decision"] --> DirCheck["Directory name ignored?"]
  DirCheck -->|Yes| ReturnDir["Return directory reason"]
  DirCheck -->|No| NameSecret["Name matches secret name or prefix?"]
  NameSecret -->|Yes| ReturnSecret["Return secret_file"]
  NameSecret -->|No| ExtSecret["Extension matches secret extension?"]
  ExtSecret -->|Yes| ReturnSecret
  ExtSecret -->|No| SshPath[".ssh/ path match?"]
  SshPath -->|Yes| ReturnSecret
  SshPath -->|No| BinaryExt["Binary extension?"]
  BinaryExt -->|Yes| ReturnBinary["Return binary_file"]
  BinaryExt -->|No| SizeCheck["Exceeds max file bytes?"]
  SizeCheck -->|Yes| ReturnTooLarge["Return too_large"]
  SizeCheck -->|No| Allow["Allow indexing"]
```

**Diagram sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Path resolution: filesystem paths to normalized index paths
The path module enforces a strict boundary between arbitrary filesystem paths and safe, normalized repository-relative index paths.

Responsibilities:

- `repoRelativeOf(root, absolute)` converts an absolute filesystem path to a normalized repository-relative path.
- `absolutePathOf(root, relative)` converts a validated relative index path back to an absolute filesystem path.
- `isUnder(directory, relative)` supports directory-boundary checks.

Normalization rules:

- The root is resolved to an absolute path.
- The input absolute path is resolved to an absolute path.
- A relative path is computed; if it is empty, absolute, or starts with `..`, it is rejected.
- Platform separators are converted to forward slashes.
- The resulting path is validated against the contract’s `repoRelativePathSchema`, which rejects shapes like leading slashes, backslashes, and other unsafe forms.
- Windows drive-letter paths and any path escaping the root are rejected.

Security rationale:

- Every path produced or accepted by the index passes through this boundary.
- Symlinks inside the repository cannot be used to escape the checkout because the final path must resolve back under the root.
- Callers do not get exceptions for bad paths; they receive structured rejections.

```mermaid
flowchart TD
  In["Input: root and absolute path"] --> ResolveBoth["Resolve both to absolute paths"]
  ResolveBoth --> Relative["Compute relative path"]
  Relative --> Empty{"Empty?"}
  Empty -->|Yes| RejectEmpty["Reject as empty"]
  Empty -->|No| Escape{"Absolute or starts with '..'?"}
  Escape -->|Yes| RejectOutside["Reject as outside_root"]
  Escape -->|No| Normalize["Convert separators to forward slashes"]
  Normalize --> Schema["Validate against repoRelativePathSchema"]
  Schema --> Valid{"Valid shape?"}
  Valid -->|No| RejectShape["Reject as invalid_shape"]
  Valid -->|Yes| Output["Return normalized relative path"]
```

**Diagram sources**
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

**Section sources**
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

### Git integration and incremental scanning
Git support is modeled as a port interface so the index can be tested without a real repository and so bridge layers can supply their own runner.

Supported operations:

- `head(root)` returns the current commit or `undefined` if this is not a repository.
- `isClean(root)` returns whether the working tree has no modified or untracked paths.
- `changedBetween(root, from, to)` returns repository-relative changed paths or `undefined` when the range cannot be read.

Incremental strategy:

1. Ask Git for the current HEAD.
2. Compare it with the last indexed HEAD stored in the index metadata.
3. If they match and the working tree is clean, skip the scan entirely.
4. If forced, or if HEAD differs, or if the tree is dirty, run the full scan-and-reconcile pipeline.
5. When comparing commits, use `--no-renames` because renames are treated as removal plus addition.
6. When a path changes between scanning and reading, drop its text and count it as raced.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Reindex as "Reindex"
  participant Git as "GitPort"
  participant Store as "IndexStore"
  participant Scanner as "Scanner"
  participant Chunker as "Chunker"

  Caller->>Reindex: "reindex(root, store, git)"
  Reindex->>Git: "head(root)"
  Git-->>Reindex: "commit or undefined"
  alt Head unchanged and not forced
    Reindex->>Git: "isClean(root)"
    Git-->>Reindex: "clean flag"
    Reindex-->>Caller: "skipped"
  else Need update
    Reindex->>Scanner: "scanRepository(root)"
    Scanner-->>Reindex: "files, skipped, truncated"
    Reindex->>Store: "files()"
    Store-->>Reindex: "previous files"
    Reindex->>Reindex: "reconcile(previous, scanned)"
    loop Added and modified files
      Reindex->>Store: "read file bytes"
      Reindex->>Reindex: "verify content hash"
      alt Hash mismatch
        Reindex->>Store: "deleteChunks(path)"
      else Textual
        Reindex->>Chunker: "chunkFile(bytes)"
        Chunker-->>Reindex: "chunks, symbols, withheld"
        Reindex->>Store: "replaceChunks(path, hash, chunks, symbols)"
      else Not textual
        Reindex->>Store: "replaceChunks(path, hash, [], [])"
      end
    end
    Reindex->>Store: "upsert, removeMissing, deleteRemovedChunks"
    Reindex->>Store: "pruneOrphans"
    Reindex->>Store: "setMeta(last_indexed_head)"
    Reindex-->>Caller: "scanned summary"
  end
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

### Text chunking and credential screening
After the scanner agrees to read a file, the chunker applies a second gate before storing text:

- A NUL byte means binary regardless of extension.
- UTF-8 decoding that produces replacement characters means the bytes are not valid text.
- Only textual files are chunked.
- Chunks are line ranges, never split lines.
- A chunk closes when adding another line would exceed the character target.
- Credentials shaped like API keys are detected using the same pattern the memory fabric uses; those chunks are withheld and counted rather than stored.
- Lexical tokens split camelCase and normalize identifiers so searches are consistent across naming styles.
- Symbols are extracted using a closed list of declaration shapes for common languages.

```mermaid
flowchart TD
  Bytes["File bytes"] --> HasNul{"Contains NUL?"}
  HasNul -->|Yes| Binary["Mark non-textual"]
  HasNul -->|No| Decode["Decode as UTF-8"]
  Decode --> Replacement{"Replacement character?"}
  Replacement -->|Yes| Binary
  Replacement -->|No| Tokenize["Tokenize and screen for credentials"]
  Tokenize --> Credential{"Credential-shaped chunk?"}
  Credential -->|Yes| Withhold["Withhold chunk"]
  Credential -->|No| ChunkLines["Split into line ranges"]
  ChunkLines --> Emit["Emit chunks and symbols"]
```

**Diagram sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

## Architecture Overview
The complete scanning pipeline connects filesystem access, policy, Git, reconciliation, text processing, and persistence.

```mermaid
graph TB
  FS["Filesystem"] --> Scanner["scanRepository"]
  Policy["ignore.ts"] --> Scanner
  Paths["paths.ts"] --> Scanner
  Scanner --> Reindex["reindex"]
  Git["git.ts"] --> Reindex
  Reindex --> Reconcile["reconcile.ts"]
  Reconcile --> Store["store.ts"]
  Reindex --> Chunk["chunk.ts"]
  Chunk --> Store
  Store --> Search["Search and retrieval"]
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

## Detailed Component Analysis

### Scan pipeline end-to-end
The pipeline is designed so each stage makes a small, auditable decision:

1. **Discover root.** The scanner resolves the caller-provided root.
2. **Enumerate directories.** It reads directory entries one level at a time.
3. **Normalize paths.** Every absolute path is converted to a repository-relative path through the path boundary.
4. **Apply ignore policy.** Directories are refused before descent; files are refused before reading.
5. **Avoid unsafe entries.** Symlinks and other non-regular files are skipped.
6. **Bound work.** The scan stops after the configured maximum number of indexed files.
7. **Hash files.** Indexed files record SHA-256 content hashes, sizes, and mtimes.
8. **Report skips.** Every refused path carries a reason.
9. **Reconcile.** Previous and new file lists are compared deterministically.
10. **Chunk text.** Only files still matching the scan hash are chunked.
11. **Persist.** Rows and chunks are written in a crash-safe order.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Reindex as "Reindex"
  participant Git as "GitPort"
  participant Scanner as "Scanner"
  participant Reconcile as "Reconcile"
  participant Chunker as "Chunker"
  participant Store as "Store"

  Caller->>Reindex: "Run reindex"
  Reindex->>Git: "Query HEAD"
  Git-->>Reindex: "HEAD or undefined"
  Reindex->>Scanner: "Walk repository"
  Scanner-->>Reindex: "Indexed files, skipped, truncated"
  Reindex->>Reconcile: "Compare previous vs scanned"
  Reconcile-->>Reindex: "Added, modified, removed"
  Reindex->>Chunker: "Process added and modified files"
  Chunker-->>Reindex: "Chunks, symbols, withheld"
  Reindex->>Store: "Write rows, chunks, symbols"
  Store-->>Reindex: "Persistence complete"
  Reindex-->>Caller: "Result summary"
```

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

### How the scanner respects worktrees
The scanner does not inspect `.git/worktrees` directly. Instead, it treats the checkout root provided by the caller as the boundary. Git integration asks about HEAD and cleanliness, but the traversal itself is filesystem-based.

This means:

- A worktree is just another checked-out directory from the scanner’s perspective.
- Worktree-specific behavior comes from how the caller chooses the root and how Git answers questions about that root.
- The scanner’s root boundary and path normalization protect against traversing outside the selected checkout.

If you need worktree-aware scanning, configure the caller to pass the correct worktree root to `scanRepository` or `reindex`.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

### Handling symlinks, nested repositories, and workspace-relative paths
- **Symlinks:** The scanner rejects non-regular entries, including symlinks. It does not follow them, so a link pointing outside the repository cannot leak files into the index.
- **Nested repositories:** Subrepositories are not special-cased by the scanner. Their roots will normally appear as directories named `.git`, `.hg`, or `.svn`, which are blocked by the ignore policy. Other nested project directories are walked unless explicitly ignored.
- **Workspace-relative paths:** The index stores normalized forward-slash paths validated by the contract schema. Absolute filesystem paths are converted to relative index paths only through `repoRelativeOf`; reverse conversion uses `absolutePathOf`.

```mermaid
flowchart TD
  FsEntry["Filesystem entry"] --> Type{"Regular file?"}
  Type -->|No| Reject["Reject symlink/device/socket/FIFO"]
  Type -->|Yes| Normalize["Normalize to repository-relative path"]
  Normalize --> Valid{"Under root and valid shape?"}
  Valid -->|No| RejectPath["Reject as outside_root, not_relative, empty, or invalid_shape"]
  Valid -->|Yes| Policy["Apply ignore policy"]
  Policy --> Result["Index or skip with reason"]
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Ignore semantics versus `.gitignore`
The scanner does **not** parse `.gitignore` or `.ignore` files. Its ignore semantics are a closed list implemented in `ignore.ts`. This is a deliberate architectural choice:

- It avoids implementing a `.gitignore` parser.
- It prevents accidental indexing of sensitive or generated files.
- It keeps scanning failures predictable and reportable.
- It separates “reading is wrong” from “this file might be large or irrelevant.”

Precedence in the ignore decision:

1. Directory name is ignored.
2. Exact secret name or secret-name prefix.
3. Secret extension.
4. `.ssh/` path pattern.
5. Binary extension.
6. File size exceeds the configured limit.

If your workflow requires `.gitignore`-style patterns, extend the ignore policy or wrap the scanner with a prefilter that computes an allowed path set from `.gitignore` before calling the scanner.

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

## Dependency Analysis

```mermaid
graph LR
  IndexExport["index.ts"] --> ScanMod["scan.ts"]
  IndexExport --> IgnoreMod["ignore.ts"]
  IndexExport --> PathsMod["paths.ts"]
  IndexExport --> GitMod["git.ts"]
  IndexExport --> ReindexMod["reindex.ts"]
  IndexExport --> ReconcileMod["reconcile.ts"]
  IndexExport --> ChunkMod["chunk.ts"]
  IndexExport --> StoreMod["store.ts"]

  ScanMod --> IgnoreMod
  ScanMod --> PathsMod
  ReindexMod --> ScanMod
  ReindexMod --> GitMod
  ReindexMod --> ReconcileMod
  ReindexMod --> ChunkMod
  ReindexMod --> StoreMod
  ReconcileMod --> ScanMod
  ChunkMod --> StoreMod
```

**Diagram sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Performance Considerations

### Bounded scanning
- Maximum indexed files: 50,000.
- Maximum indexed file bytes: 512 KiB.
- When the file limit is reached, the scanner returns `truncated: true` instead of silently indexing a prefix.

### Deterministic traversal
- Entries are sorted by name during directory listing.
- Results are sorted by path before returning.
- This makes diffs between scans meaningful and reproducible.

### Incremental updates
- Unchanged HEAD plus a clean working tree skips scanning entirely.
- Changed paths are identified by comparing previous and scanned file hashes.
- Only added and modified files are read a second time and chunked.
- Removed files’ chunks are deleted, and orphan chunks are pruned.

### Large repositories
- Avoid scanning monorepos with huge dependency trees unless you restrict the root or increase the bounds deliberately.
- Use a smaller `maxFiles` when you need faster feedback at the cost of truncation.
- Keep `.gitignore`-equivalent exclusions aligned with the built-in ignore policy so unnecessary directories are not entered.
- Prefer targeted roots for worktrees or subprojects rather than scanning the entire repository.

### Race conditions
- If a file changes between scanning and reading, its text is dropped and counted as raced.
- The next reindex sees the changed hash and retries.
- This prevents serving stale excerpts under a content hash that no longer describes the file.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [reconcile.ts:1-65](file://packages/index-core/src/reconcile.ts#L1-L65)

## Troubleshooting Guide

### A file is missing from the index
Check the scan’s `skipped` list. Common reasons:

| Symptom | Likely reason | Fix |
|---|---|---|
| File under `.git` is missing | `vcs_directory` | Do not index version-control metadata |
| File under `node_modules` is missing | `dependency_directory` | Exclude dependencies at the repository boundary |
| Generated bundle is missing | `build_output` or `too_large` | Move generated output out of the scanned root or increase limits |
| Private key is missing | `secret_file` | Keep secrets out of the repository or rely on the built-in protection |
| Image or archive is missing | `binary_file` | Binary files are intentionally excluded |
| File is not readable | `not_a_regular_file` | Check permissions or confirm it is not a symlink |

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### A path looks wrong in the index
Verify the path normalization:

- Ensure the root passed to the scanner is the intended checkout root.
- Confirm the path is under that root after resolution.
- Check for Windows backslashes, leading slashes, or `..` segments.
- Remember that the index expects forward-slash, contract-validated paths.

**Section sources**
- [paths.ts:1-84](file://packages/index-core/src/paths.ts#L1-L84)

### A symlinked file is not indexed
This is expected. The scanner refuses symlinks because following them could read outside the checkout.

If you need to include linked content:

- Copy or hard-link the content inside the repository.
- Configure the repository so the desired source is a regular file.
- Adjust the scanner’s policy only if you understand the security implications.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

### The scan reports `truncated: true`
The scan stopped because it reached the maximum number of indexed files.

Options:

- Increase `maxFiles` if the repository legitimately needs more indexed files.
- Narrow the root to a subproject.
- Add custom ignore rules at the caller level to exclude generated or irrelevant directories.
- Investigate whether large dependency trees are being scanned unintentionally.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)

### Text is not searchable even though the file is indexed
A file can be hashed and listed while still being non-textual:

- The file contains NUL bytes.
- The file decodes as invalid UTF-8.
- The file changed between scanning and reading, causing its text to be dropped.
- All chunks in the file were screened as credential-shaped.

Check the searchable summary fields for non-text files, raced files, and withheld chunks.

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

### Custom ignore rules
Because ignore rules are closed, extend them by wrapping the scanner:

- Precompute an allowed path set from `.gitignore` or another policy.
- Filter paths before passing them to the scanner.
- Preserve the scanner’s skip-reporting contract so callers can distinguish intentional exclusions from errors.
- Keep secret, binary, and oversized protections intact.

[No sources needed since this section provides general guidance based on existing architecture]

## Conclusion
The file scanning subsystem prioritizes safety, determinism, and bounded performance over generality. It walks the filesystem carefully, refuses unsafe and unwanted paths, normalizes all index paths through a strict boundary, and integrates with Git to avoid unnecessary work. It does not parse `.gitignore`, which is a deliberate trade-off: the ignore policy remains small, testable, and secure, while callers retain control over broader exclusion strategies.

For large repositories, the most important controls are the root selection, the file and byte limits, and alignment between the built-in ignore policy and repository conventions. For correctness, always inspect skipped paths, honor truncation, and treat race conditions as transient signals for the next reindex.