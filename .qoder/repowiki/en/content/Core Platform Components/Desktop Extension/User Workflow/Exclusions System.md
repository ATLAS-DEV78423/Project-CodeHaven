# Exclusions System

<cite>
**Referenced Files in This Document**
- [mvp-exclusions.md](file://docs/architecture/mvp-exclusions.md)
- [ignore.ts](file://packages/index-core/src/ignore.ts)
- [ignore.test.ts](file://packages/index-core/test/ignore.test.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [scan.test.ts](file://packages/index-core/test/scan.test.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [exclusions.ts](file://apps/desktop-extension/src/shell/exclusions.ts)
- [exclusions.test.ts](file://apps/desktop-extension/test/exclusions.test.ts)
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
This document explains the exclusions system that controls which files, directories, and operations are excluded from agent access and indexing. The system is intentionally narrow: it does not implement a full `.gitignore` parser or an open-ended glob engine. Instead, it uses a closed list of safety-driven rules to avoid reading dependency trees, secrets, binaries, oversized files, and generated build output.

There are two related but distinct exclusion mechanisms:

| Mechanism | Scope | Purpose |
|---|---|---|
| Index scan exclusions | Filesystem walk and indexing | Prevent the index from reading or storing large, sensitive, binary, or irrelevant files. |
| Context-preview exclusions | Per-workspace UI state | Let a user remove specific memory rows or search hits from the context preview offered by the editor extension. |

The MVP architecture also documents broader product-level exclusions — for example, server-hosted agents, cloud-first indexing, and automatic source upload — which are boundaries the first release deliberately does not cross. Those product exclusions are separate from the file-system and context-preview exclusion logic covered below.

**Section sources**
- [mvp-exclusions.md:1-45](file://docs/architecture/mvp-exclusions.md#L1-L45)

## Project Structure
The exclusions system spans three layers:

| Layer | Responsibility | Key Files |
|---|---|---|
| Policy definitions | Closed lists of ignored directories, secret names/extensions, binary extensions, and size caps | `packages/index-core/src/ignore.ts` |
| Scan and indexing | Bounded filesystem traversal, symlink protection, hashing, chunking, and reconciliation | `packages/index-core/src/scan.ts`, `packages/index-core/src/chunk.ts`, `packages/index-core/src/reindex.ts` |
| User-driven context exclusions | Per-workspace persistence of excluded memory and hit row IDs | `apps/desktop-extension/src/shell/exclusions.ts` |

```mermaid
graph TB
    Ignore["Ignore policy<br/>directories, secrets, binaries, sizes"]
    Scan["Repository scanner<br/>bounded walk, symlinks, skips"]
    Chunk["Chunker<br/>text gate, credential screening"]
    Reindex["Reconciler<br/>head check, plan, writes"]
    ContextExclusions["Context-preview exclusions<br/>per-workspace toggle store"]

    Ignore --> Scan
    Scan --> Reindex
    Reindex --> Chunk
    ContextExclusions -->|"User toggles row ids"| ContextExclusions
```

**Diagram sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

## Core Components
The index exclusions are defined by constants and pure functions rather than configuration objects. This makes the behavior deterministic, auditable, and easy to test.

| Concept | Definition | Behavior |
|---|---|---|
| Ignored directories | A map from directory name to an ignore reason | Directories with these names are never descended into. |
| Secret names and extensions | Exact names and extension lists | Files matching them are treated as secrets and excluded. |
| Binary extensions | Extensions known to be non-text | Files matching them are excluded from text-based indexing. |
| Size cap | Maximum bytes a file may have to be hashed and indexed | Larger files are skipped. |
| File count cap | Maximum files one scan will process | Prevents memory exhaustion on huge repositories. |
| Symlink policy | Symbolic links are not followed | Prevents escaping the repository boundary. |
| Context-preview exclusions | Per-workspace list of memory/hit row IDs | Lets users exclude specific rows from the context preview. |

Key defaults include:

| Setting | Default Value | Meaning |
|---|---:|---|
| `MAX_INDEXED_FILE_BYTES` | 524,288 bytes (512 KiB) | Largest file hashed during scanning. |
| `MAX_INDEXED_FILES` | 50,000 | Maximum files processed per scan. |
| `CHUNK_LINES` | 40 | Target number of lines per text chunk. |
| `CHUNK_CHARS` | 4,000 | Target character count per chunk. |

These values appear in tests and implementation comments as part of the contract between scanning, chunking, and storage.

**Section sources**
- [ignore.ts:17-184](file://packages/index-core/src/ignore.ts#L17-L184)
- [chunk.ts:53-86](file://packages/index-core/src/chunk.ts#L53-L86)
- [ignore.test.ts:1-46](file://packages/index-core/test/ignore.test.ts#L1-L46)
- [scan.test.ts:1-124](file://packages/index-core/test/scan.test.ts#L1-L124)

## Architecture Overview
The index pipeline applies exclusions at multiple stages. A file must pass every stage to become searchable text.

```mermaid
flowchart TD
    Start(["Start reindex"]) --> HeadCheck["Check HEAD and working tree"]
    HeadCheck -->|Clean and unchanged| Skip["Return skipped"]
    HeadCheck -->|Needs update| Scan["Scan repository"]
    Scan --> DirFilter["Skip ignored directories"]
    DirFilter --> TypeFilter["Reject non-regular files and symlinks"]
    TypeFilter --> NameFilter["Reject secrets by name or extension"]
    NameFilter --> PathFilter["Reject .ssh paths"]
    PathFilter --> ExtFilter["Reject binary extensions"]
    ExtFilter --> SizeFilter["Reject files larger than cap"]
    SizeFilter --> ReadFile["Read file bytes"]
    ReadFile --> Hash["Hash content"]
    Hash --> Chunk["Chunk text"]
    Chunk --> TextGate{"UTF-8 text?"}
    TextGate -->|No| NonText["Mark non-text; drop chunks"]
    TextGate -->|Yes| CredentialGate["Screen for credential-shaped chunks"]
    CredentialGate --> Store["Write chunks, symbols, and rows"]
    Store --> End(["Done"])
```

**Diagram sources**
- [reindex.ts:65-182](file://packages/index-core/src/reindex.ts#L65-L182)
- [scan.ts:62-182](file://packages/index-core/src/scan.ts#L62-L182)
- [ignore.ts:59-184](file://packages/index-core/src/ignore.ts#L59-L184)
- [chunk.ts:87-200](file://packages/index-core/src/chunk.ts#L87-L200)

### Stage-by-stage meaning
1. **HEAD and clean-tree check:** If the last indexed Git commit matches the current HEAD and the working tree is clean, reindexing is skipped entirely.
2. **Directory filter:** Ignored directories such as version-control metadata, dependency managers, and build outputs are skipped.
3. **Type filter:** Only regular files are indexed. Symlinks, sockets, FIFOs, and devices are rejected.
4. **Name and path filter:** Secrets are rejected by exact or prefixed name, by convention extension, or by `.ssh` path.
5. **Extension filter:** Known binary media, archives, executables, databases, fonts, and documents are excluded.
6. **Size filter:** Files exceeding the configured byte limit are skipped.
7. **Text gate:** During chunking, bytes without UTF-8 semantics are treated as non-text even if their extension suggests otherwise.
8. **Credential gate:** Chunks that look like credentials are withheld from storage.
9. **Storage:** Chunks, symbols, and file rows are written in a crash-safe order.

**Section sources**
- [reindex.ts:18-182](file://packages/index-core/src/reindex.ts#L18-L182)
- [scan.ts:23-182](file://packages/index-core/src/scan.ts#L23-L182)
- [chunk.ts:10-200](file://packages/index-core/src/chunk.ts#L10-L200)

## Detailed Component Analysis

### Index Ignore Policy
The ignore policy is a closed set of reasons why a path should not be indexed. It is designed to prevent accidental exposure of secrets, unnecessary parsing of binaries, and indexing of generated or vendored code.

#### Built-in Exclusion Categories
| Category | Examples | Reason |
|---|---|---|
| Version control directories | `.git`, `.hg`, `.svn` | `vcs_directory` |
| Dependency directories | `node_modules`, `bower_components`, `.venv`, `venv`, `__pycache__`, `vendor` | `dependency_directory` |
| Build outputs | `dist`, `build`, `out`, `target`, `coverage`, `.next`, `.turbo` | `build_output` |
| Codehaven state | `.codehaven` | `codehaven_state` |
| Secret names | `.env`, `.netrc`, `.npmrc`, `.pgpass`, SSH private keys | `secret_file` |
| Secret extensions | `.pem`, `.key`, `.p12`, `.pfx`, `.keystore`, `.jks`, `.asc`, `.gpg` | `secret_file` |
| Secret paths | Any path under `.ssh/` | `secret_file` |
| Binary extensions | Images, media, archives, executables, object files, PDFs, databases, fonts | `binary_file` |
| Oversized files | Anything over the configured byte limit | `too_large` |
| Non-regular files | Symlinks, sockets, FIFOs, devices | `not_a_regular_file` |

#### Directory Exclusion Rules
Directories are matched by exact name before any contents are read. This prevents walking tens of thousands of dependency or build artifacts.

| Directory | Result |
|---|---|
| `.git` | Never entered |
| `.hg` | Never entered |
| `.svn` | Never entered |
| `node_modules` | Never entered |
| `bower_components` | Never entered |
| `.venv` | Never entered |
| `venv` | Never entered |
| `__pycache__` | Never entered |
| `vendor` | Never entered |
| `dist` | Never entered |
| `build` | Never entered |
| `out` | Never entered |
| `target` | Never entered |
| `coverage` | Never entered |
| `.next` | Never entered |
| `.turbo` | Never entered |
| `.codehaven` | Never entered |

#### File Exclusion Rules
Files are evaluated by base name, extension, path prefix, and size. The evaluation order is important because later checks can override earlier assumptions:

1. Secret name match or secret-prefix match.
2. Secret extension match.
3. `.ssh` path match.
4. Binary extension match.
5. File-size cap match.

#### Precedence and Nesting
There is no recursive pattern-matching engine. Nested exclusions work through directory filtering and path checks:

- A directory listed in the ignore map is never entered, so its entire subtree is excluded.
- A file named after a secret name or having a secret extension is excluded wherever it appears.
- Any file under a `.ssh` directory is excluded regardless of name or extension.
- Binary and size checks apply only to regular files that survived earlier gates.

```mermaid
flowchart TD
    Enter(["Evaluate file"]) --> SecretName["Is secret name or secret prefix?"]
    SecretName -->|Yes| Secret["Exclude as secret_file"]
    SecretName -->|No| SecretExt["Is secret extension?"]
    SecretExt -->|Yes| Secret
    SecretExt -->|No| SshPath["Is under .ssh/?"]
    SshPath -->|Yes| Secret
    SshPath -->|No| BinaryExt["Is binary extension?"]
    BinaryExt -->|Yes| Binary["Exclude as binary_file"]
    BinaryExt -->|No| TooLarge["Is too large?"]
    TooLarge -->|Yes| Large["Exclude as too_large"]
    TooLarge -->|No| Allow["Allow indexing"]
```

**Diagram sources**
- [ignore.ts:59-184](file://packages/index-core/src/ignore.ts#L59-L184)

**Section sources**
- [ignore.ts:17-184](file://packages/index-core/src/ignore.ts#L17-L184)
- [ignore.test.ts:1-46](file://packages/index-core/test/ignore.test.ts#L1-L46)

### Repository Scanner
The scanner performs a bounded, deterministic walk of the repository root. Its key design decisions are:

| Property | Implementation |
|---|---|
| Bounded | Stops after `MAX_INDEXED_FILES`; returns `truncated: true`. |
| Reported | Every refused path is recorded with a reason. |
| Symlink-free | Symlinks are rejected before resolving them. |
| Deterministic | Entries are sorted by name so repeated scans produce stable order. |
| Safe | Unreadable directories and files are reported rather than failing the whole index. |

The scanner does not parse `.gitignore`. It relies on the closed ignore policy. This avoids implementing `.gitignore` syntax while still excluding high-risk and high-cost paths.

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Scanner as "scanRepository"
    participant FS as "Filesystem"
    participant Ignore as "ignore.ts"

    Caller->>Scanner: scanRepository({root, maxFiles, maxFileBytes})
    Scanner->>FS: readdir(root)
    FS-->>Scanner: entries
    loop For each entry
        Scanner->>Ignore: ignoredDirectory(name)
        alt directory ignored
            Scanner->>Scanner: record skip
        else regular file
            Scanner->>FS: stat(path)
            FS-->>Scanner: size
            Scanner->>Ignore: ignoredFile({path, name, size})
            alt ignored
                Scanner->>Scanner: record skip
            else allowed
                Scanner->>FS: readFile(path)
                FS-->>Scanner: bytes
                Scanner->>Scanner: hash and enqueue
            end
        end
    end
    Scanner-->>Caller: {files, skipped, truncated}
```

**Diagram sources**
- [scan.ts:62-182](file://packages/index-core/src/scan.ts#L62-L182)
- [ignore.ts:59-184](file://packages/index-core/src/ignore.ts#L59-L184)

**Section sources**
- [scan.ts:23-182](file://packages/index-core/src/scan.ts#L23-L182)
- [scan.test.ts:37-124](file://packages/index-core/test/scan.test.ts#L37-L124)

### Text Chunking and Credential Screening
After a file passes the scan, chunking adds a second layer of safety:

1. **Text gate:** Bytes containing NUL characters or invalid UTF-8 replacement sequences are treated as non-text.
2. **Credential screening:** Chunks that match a credential pattern are withheld from storage.
3. **Lexical tokenization:** Identifiers are split into searchable tokens.
4. **Symbol extraction:** Declaration shapes are extracted using a closed list of lexical patterns.

Important constraints:

| Constraint | Rule |
|---|---|
| Chunk size target | 40 lines or 4,000 characters, whichever closes the chunk first. |
| Single-line rule | Minified or long single lines are kept intact. |
| Textual flag | A file can be hashed but remain unsearchable if it is not UTF-8 text. |
| Withheld chunks | Credential-shaped chunks are counted and reported rather than stored. |

```mermaid
flowchart TD
    Bytes["File bytes"] --> TextCheck{"Has NUL or invalid UTF-8?"}
    TextCheck -->|Yes| NotText["textual = false<br/>no chunks"]
    TextCheck -->|No| Split["Split into line ranges"]
    Split --> CharLimit{"Would exceed CHUNK_CHARS?"}
    CharLimit -->|Yes| Close["Close chunk"]
    CharLimit -->|No| Continue["Continue"]
    Close --> Screen["Screen for credential-shaped content"]
    Continue --> Screen
    Screen -->|Credential shaped| Withhold["Withhold chunk"]
    Screen -->|Safe| Store["Keep chunk"]
```

**Diagram sources**
- [chunk.ts:10-200](file://packages/index-core/src/chunk.ts#L10-L200)

**Section sources**
- [chunk.ts:10-200](file://packages/index-core/src/chunk.ts#L10-L200)

### Reindex Pipeline
The reconciler coordinates scanning, hashing, chunking, and storage. Its main properties are:

| Property | Meaning |
|---|---|
| Skip is the feature | An unchanged HEAD with a clean tree skips scanning. |
| Dirty tree defeats skip | Committed HEAD equality does not prove uncommitted edits are unchanged. |
| Diff-aware write | Only added and modified files are read and chunked again. |
| Crash-safe order | Chunks first, rows second, removals last. |
| Idempotent | Running twice produces the same result. |

The returned summary includes counts for chunks written, symbols extracted, withheld chunks, non-text files, raced files, and pruned orphan chunks.

**Section sources**
- [reindex.ts:18-182](file://packages/index-core/src/reindex.ts#L18-L182)

### Context-Preview Exclusions
The desktop extension maintains a per-workspace list of excluded row IDs. These are not file globs; they identify previously produced context rows such as memory snippets or search hits.

Key behaviors:

| Behavior | Detail |
|---|---|
| Storage model | One exclusion store per workspace. |
| Persistence | Asynchronous, queued reads and toggles. |
| Toggle semantics | Adds or removes an ID; returns the resulting list. |
| Unknown IDs | Toggling an ID the surface did not produce leaves the store unchanged. |
| Corrupt data | Unknown or malformed entries are dropped; unreadable stores behave as empty. |
| ID prefixes | Memory IDs use a `memory:` prefix; hit IDs use a `hit:` prefix. |
| Splitting | Stored IDs can be split back into memory and hit lists for downstream flows. |

```mermaid
classDiagram
    class ExclusionStore {
        +read() Promise~string[]~
        +write(ids) Promise~void~
    }

    class Exclusions {
        +read() Promise~string[]~
        +toggle(id) Promise~string[]~
    }

    class SplitExclusions {
        +memoryIds string[]
        +hitIds string[]
    }

    Exclusions --> ExclusionStore : "uses"
    Exclusions --> SplitExclusions : "produces via split"
```

**Diagram sources**
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

**Section sources**
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)
- [exclusions.test.ts:1-115](file://apps/desktop-extension/test/exclusions.test.ts#L1-L115)

## Dependency Analysis
The following diagram shows how the exclusion-related modules depend on each other.

```mermaid
graph LR
    Ignore["ignore.ts"]
    Scan["scan.ts"]
    Chunk["chunk.ts"]
    Reindex["reindex.ts"]
    ContextExclusions["shell/exclusions.ts"]

    Ignore --> Scan
    Ignore --> Chunk
    Scan --> Reindex
    Chunk --> Reindex
    ContextExclusions -->|"Per-workspace row exclusions"| ContextExclusions
```

**Diagram sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

### Coupling and Cohesion
- `ignore.ts` is the most cohesive policy module: it defines reasons, directory names, secret conventions, binary extensions, and size limits.
- `scan.ts` depends only on `ignore.ts` for policy and on Node filesystem APIs for traversal.
- `chunk.ts` depends on `ignore.ts` indirectly through the pipeline contract: files reaching chunking have already passed the scan’s exclusion gates.
- `reindex.ts` orchestrates Git state, scanning, reconciliation, chunking, and storage.
- `exclusions.ts` is independent of the index policy; it manages user-driven context-row exclusions.

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)

## Performance Considerations
Strategic exclusions reduce filesystem I/O, hashing cost, memory usage, and index size.

| Optimization | Effect |
|---|---|
| Do not descend into `node_modules`, `dist`, `build`, `target`, `.next`, `.turbo`, `.venv`, `__pycache__`, and similar directories | Avoids reading tens of thousands of generated or vendored files. |
| Reject secrets by name and extension | Prevents caching credentials. |
| Reject `.ssh` paths | Blocks SSH keys regardless of filename. |
| Reject binary extensions | Avoids putting images, archives, databases, and binaries into a text index. |
| Enforce `MAX_INDEXED_FILE_BYTES` | Prevents large bundles or generated assets from dominating hashing and storage. |
| Enforce `MAX_INDEXED_FILES` | Prevents a massive repository from exhausting memory. |
| Skip unchanged HEAD with clean tree | Eliminates redundant scans on saves and editor restarts. |
| Use diff-aware reconciliation | Reads and writes only changed files. |
| Drop raced files’ text | Avoids serving stale excerpts when a file changes between hashing and reading. |
| Use context-preview exclusions for noisy rows | Reduces visible context without changing the index. |

Recommended workflow guidance:

| Workflow | Recommended approach |
|---|---|
| Monorepo with many packages | Rely on built-in dependency and build-directory exclusions; do not add broad globs unless necessary. |
| Generated code | Exclude the generator output directory (for example, `dist`, `build`, `out`, `target`). |
| Local secrets | Keep secrets outside tracked source or rely on secret-name and secret-extension rules; do not commit `.env` files. |
| Large binaries | Keep images, archives, databases, and compiled artifacts out of source control or ensure they are excluded by extension/path. |
| Noisy search results | Use context-preview exclusions to hide specific memory or hit rows without removing them from the index. |

**Section sources**
- [ignore.ts:59-184](file://packages/index-core/src/ignore.ts#L59-L184)
- [scan.ts:23-61](file://packages/index-core/src/scan.ts#L23-L61)
- [reindex.ts:18-64](file://packages/index-core/src/reindex.ts#L18-L64)

## Troubleshooting Guide

### Why Is My File Not Indexed?
Use the scan result’s `skipped` array. Each skipped entry contains the relative path and a reason:

| Symptom | Likely Reason | Action |
|---|---|---|
| Directory is missing | `vcs_directory`, `dependency_directory`, `build_output`, or `codehaven_state` | Move source out of an ignored directory. |
| File inside `node_modules` is missing | `dependency_directory` | Treat dependencies as external to the index. |
| `.env.local` is missing | `secret_file` | Do not commit secrets. |
| SSH key is missing | `secret_file` | Remove from source or move to an excluded location. |
| File under `.ssh` is missing | `secret_file` | Do not place SSH keys in source control. |
| Image or archive is missing | `binary_file` | Binary files are intentionally excluded from text indexing. |
| Huge generated bundle is missing | `too_large` | Reduce bundle size or move generated output out of the scanned tree. |
| Symlink is missing | `not_a_regular_file` | Use real files inside the repository boundary. |
| Nothing appears in search but files exist | File was hashed but decoded as non-text | Check whether the file contains NUL bytes or invalid UTF-8. |
| Search misses a credential-like value | `credential_shaped` chunk withheld | Review wording around secrets; avoid literal API keys in source. |

### How Do I Debug Unexpected Inclusion or Exclusion?
1. Run a scan and inspect both `files` and `skipped`.
2. Check directory names against the ignore map.
3. Check file base names against secret-name conventions.
4. Check file extensions against binary and secret extension lists.
5. Check `.ssh` path presence.
6. Compare file size to `MAX_INDEXED_FILE_BYTES`.
7. If using a custom cap, verify the caller passed `maxFileBytes`.
8. Confirm the file is a regular file and not a symlink.
9. If text is missing, confirm the file decodes as UTF-8 and is not non-textual.
10. If context-preview rows appear unexpectedly, inspect the per-workspace exclusion store and toggle state.

### Why Did a Scan Report Truncation?
A scan reports truncation when it reached `MAX_INDEXED_FILES`. This means the repository may contain more files than were processed. The caller decides what to do with a truncated scan; the scanner itself does not silently pretend the index is complete.

Common causes:

| Cause | Fix |
|---|---|
| Dependency directory included | Ensure dependencies are outside the scanned root or excluded by directory policy. |
| Generated output included | Move generated artifacts outside the repository or exclude the output directory. |
| Very large monorepo | Add project-specific excludes at a higher level or split workspaces. |
| Test reduced the cap | Tests can lower `MAX_INDEXED_FILES` to avoid expensive fixtures. |

**Section sources**
- [scan.ts:62-182](file://packages/index-core/src/scan.ts#L62-L182)
- [scan.test.ts:37-124](file://packages/index-core/test/scan.test.ts#L37-L124)
- [ignore.test.ts:1-46](file://packages/index-core/test/ignore.test.ts#L1-L46)
- [chunk.ts:87-200](file://packages/index-core/src/chunk.ts#L87-L200)
- [exclusions.test.ts:1-115](file://apps/desktop-extension/test/exclusions.test.ts#L1-L115)

## Conclusion
The exclusions system is intentionally conservative. It does not try to interpret arbitrary glob syntax or `.gitignore` semantics. Instead, it applies a small, auditable set of safety and performance rules:

- Ignore directories by name to avoid walking dependency and build trees.
- Reject secrets by name, extension, and path.
- Reject binary and oversized files.
- Reject symlinks and non-regular files.
- Limit total files and file size.
- Gate text by UTF-8 validity.
- Withhold credential-shaped chunks.
- Persist user-driven context-preview exclusions per workspace.

For most projects, the built-in categories—version control directories, dependency directories, build outputs, secrets, binaries, and size caps—are sufficient. Custom exclusions should be added only when a project structure genuinely requires excluding additional directories or files, and they should be targeted rather than broadly scoped.

**Section sources**
- [ignore.ts:1-184](file://packages/index-core/src/ignore.ts#L1-L184)
- [scan.ts:23-182](file://packages/index-core/src/scan.ts#L23-L182)
- [chunk.ts:10-200](file://packages/index-core/src/chunk.ts#L10-L200)
- [reindex.ts:18-182](file://packages/index-core/src/reindex.ts#L18-L182)
- [exclusions.ts:1-107](file://apps/desktop-extension/src/shell/exclusions.ts#L1-L107)