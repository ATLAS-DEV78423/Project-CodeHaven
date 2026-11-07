# Context Selection

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/context-core/src/index.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [context-preview.ts](file://packages/context-core/src/context-preview.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [worktree-provisioning.ts](file://apps/desktop-extension/src/session/worktree-provisioning.ts)
- [context-preview.ts](file://apps/desktop-extension/src/session/context-preview.ts)
- [worktree.ts](file://apps/local-agent-bridge/src/commands/worktree.ts)
- [data-flow.md](file://docs/architecture/data-flow.md)
</cite>

## Table of Contents
1. Introduction
2. Project Structure
3. Core Components
4. Architecture Overview
5. Detailed Component Analysis
6. Dependency Analysis
7. Performance Considerations
8. Troubleshooting Guide
9. Conclusion

## Introduction
This document explains the context selection system that assembles relevant information for agent prompts. It covers three cooperating layers:

- **Context selection:** chooses memory items and builds a bounded, policy-gated prompt package.
- **Local indexing:** scans files, chunks text safely, stores searchable fragments, and answers queries with ranked hits.
- **Worktree provisioning:** creates isolated Git worktrees for lanes so agents operate against an isolated development environment.

The system is intentionally split between what may enter the agent prompt (memory and selected index excerpts) and what remains local to the user machine (preview excerpts, source text, and Git worktree paths). The preview shows users exactly what will be included in agent requests without exposing it beyond the machine.

## Project Structure
The implementation lives in two packages and a few application seams:

| Area | Package or location | Responsibility |
| --- | --- | --- |
| Context core | `packages/context-core` | Memory ranking, selection, manifest building, session-start package, and context preview model |
| Index core | `packages/index-core` | Repository scanning, chunking, SQLite storage, lexical search, and incremental reindexing |
| Desktop extension | `apps/desktop-extension/src/session/*` | UI-facing preview presentation and lane worktree provisioning |
| Local agent bridge | `apps/local-agent-bridge/src/commands/worktree.ts` | Git worktree creation, listing, and path resolution |

```mermaid
graph TB
    subgraph "Context Core"
        MC["memory-context.ts"]
        MS["session-start.ts"]
        MP["context-preview.ts"]
        MF["manifest.ts"]
    end

    subgraph "Index Core"
        SC["scan.ts"]
        CK["chunk.ts"]
        ST["store.ts"]
        SR["search.ts"]
        CTX["context.ts"]
        RI["reindex.ts"]
    end

    subgraph "Desktop Extension"
        WTP["worktree-provisioning.ts"]
        PREVIEW["context-preview.ts"]
    end

    subgraph "Local Agent Bridge"
        WT["worktree.ts"]
    end

    SC --> RI
    RI --> ST
    CK --> ST
    SR --> ST
    CTX --> SR

    MC --> MF
    MS --> MC
    MS --> MP
    MP --> MC

    PREVIEW --> MP
    WTP --> WT
```

**Diagram sources**
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [worktree-provisioning.ts:1-200](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L200)
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Core Components
The system has five primary responsibilities:

1. **Memory ranking and selection** — filter, scope-check, freshness-check, rank, and budget-limit memory items.
2. **Agent-start package construction** — assemble instructions, approved memory, local index references, exclusions, and a prompt hash.
3. **Context preview generation** — render what a human can review before anything reaches an agent.
4. **Local file indexing** — scan repositories, chunk safe UTF-8 text, store chunks and symbols, and support FTS search.
5. **Lane worktree provisioning** — create and verify isolated Git worktrees for each agent lane.

Key constants and boundaries include:

| Boundary | Value or rule | Purpose |
| --- | --- | --- |
| Memory item limit | 50 items | Prevents memory from overwhelming the prompt |
| Memory byte limit | 32,000 approximate bytes | Keeps memory within a bounded size |
| Session text bound | 1,000 characters per field | Bounds goal, plan summary, and recovery instructions |
| Local index excerpt limit | 2,000 characters per hit | Protects the contract’s excerpt cap |
| Local context byte budget | 16,000 bytes per prompt | Caps total index excerpts offered to one agent request |
| Maximum search hits | 50 default | Limits initial query results before the byte budget |
| Manifest entries cap | 500 | Protects the context manifest schema |

**Section sources**
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)

## Architecture Overview
The context selection flow connects memory, local search, and the agent prompt while keeping sensitive excerpts out of remote artifacts.

```mermaid
sequenceDiagram
    participant User as "User"
    participant Preview as "Context preview"
    participant Selector as "Memory selector"
    participant Builder as "Agent-start builder"
    participant Index as "Local index"
    participant Agent as "Agent process"

    User->>Preview: Open context preview
    Preview->>Selector: Build preview with policy
    Selector-->>Preview: Ranked memory + excluded list
    Preview->>Index: Search user prompt
    Index-->>Preview: Ranked hits with excerpts
    User->>Preview: Toggle exclusions
    Preview->>Builder: Build agent-start package
    Builder->>Selector: Select memory again
    Builder->>Index: Attach local index hits
    Builder-->>Agent: Prompt, approved memory, manifest, hash
```

**Diagram sources**
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)

The design keeps four things separate:

- **Prompt text:** memory operating instructions, approved memory manifest lines, and session context.
- **Manifest entries:** paths, line ranges, content hashes, and reasons — no file contents.
- **Preview excerpts:** code snippets shown only to the user reviewing the preview.
- **Excluded entries:** records explaining why memory or index data was not included.

**Section sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [data-flow.md:60-134](file://docs/architecture/data-flow.md#L60-L134)

## Detailed Component Analysis

### Context Selection and Memory Ranking
Memory selection is the first gate in context assembly. It takes raw memory items, freshness results, and a required scope policy, then produces two lists:

- **Included:** items allowed by status, identity, scope, freshness, and budgets.
- **Excluded:** items rejected with a reason such as `not_approved`, `stale`, `scope_denied`, `rejected`, `archived`, `superseded`, or `over_budget`.

Ranking uses a fixed comparator chain:

1. Scope precedence: workspace shared, session shared, user private, agent private, portable user.
2. Kind precedence: constraint, decision, fact, handoff, lesson, preference, episode.
3. Anchor overlap with the user prompt.
4. Confidence descending.
5. Creation time descending.
6. Memory id ascending.

Freshness matters because memory anchors must point to evidence still present in the current checkout. An anchor-less memory can pass freshness; an anchored memory without a fresh result is treated as stale.

```mermaid
flowchart TD
    Start(["Receive memory items"]) --> FilterStatus["Filter by status<br/>and identity"]
    FilterStatus --> FreshnessCheck["Check freshness per memory id"]
    FreshnessCheck --> ScopePolicy["Apply scope policy"]
    ScopePolicy --> Eligible["Eligible items"]
    Eligible --> Rank["Rank by scope, kind, overlap,<br/>confidence, time, id"]
    Rank --> Budget{"Fits item count<br/>and byte budget?"}
    Budget -->|No| ExcludeBudget["Mark over_budget"]
    Budget -->|Yes| Include["Add to included"]
    Include --> Budget
    ExcludeBudget --> End(["Return included + excluded"])
```

**Diagram sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

**Section sources**
- [memory-context.ts:1-200](file://packages/context-core/src/memory-context.ts#L1-L200)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

### Agent-Start Package Construction
The agent-start package is the artifact handed to a fresh agent. It contains:

- A versioned prompt string.
- Approved memory as manifest entries.
- A context manifest describing local index hits.
- A SHA-256 prompt hash.
- An exclusion list.

The builder runs selection once, builds the preview, applies user removals, then filters approved memory to match kept preview entries. This ensures the preview and the actual package stay aligned: if a user removes a memory entry from the preview, it is also removed from the final package.

A key invariant is that the local index informs *where* context came from but does not put file content into the prompt. File excerpts appear only in the preview and in the context manifest’s indexed entries; the prompt itself carries memory, not raw source.

```mermaid
classDiagram
    class AgentStartOptions {
        +actor
        +workspaceId
        +sessionId
        +laneId
        +userPrompt
        +sessionGoal
        +planSummary
        +recoveryInstructions
        +memoryPolicy
        +memoryItems
        +freshness
        +localIndexHits
        +removedMemoryIds
        +removedHitIds
    }

    class AgentStartMemoryPackage {
        +promptVersion
        +renderedInstructions
        +approvedMemory
        +contextManifest
        +promptHash
        +excluded
    }

    class ContextManifest {
        +entries
        +approxBytes
    }

    class MemoryManifestEntry {
        +memoryId
        +scope
        +kind
        +status
        +confidence
        +statement
        +reason
        +sourceKind
        +anchors
        +approxBytes
    }

    AgentStartOptions --> AgentStartMemoryPackage : "buildAgentStartMemoryPackage"
    AgentStartMemoryPackage --> ContextManifest : "contains"
    AgentStartMemoryPackage --> MemoryManifestEntry : "approvedMemory[]"
```

**Diagram sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)

**Section sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)

### Context Preview Generation
The preview is the user-facing representation of what the system would offer an agent. It has two halves:

| Half | Content | Security boundary |
| --- | --- | --- |
| Memory half | Statements, scopes, kinds, statuses, confidence, anchors, byte estimates | Never leaves the machine |
| Index half | Paths, line ranges, reasons, content hashes, and excerpts | Never leaves the machine |

The preview supports removals: toggling an entry marks it removed rather than deleting it, so users can see what they excluded and restore it later. Removals are applied both when building a local preview and when rendering a backend-built package on the client.

The desktop extension layer converts this model into rows and sections, including a dedicated excluded section for server-decided rejections. Only memory and index rows carry toggle commands; excluded rows are informational.

```mermaid
flowchart TD
    Input["Raw memory + index hits"] --> Select["selectMemoryForContext"]
    Select --> PreviewEntries["Memory preview entries"]
    Select --> Excluded["Excluded entries"]
    Input --> Hits["Index hits"]
    Hits --> PreviewHits["Index preview hits"]
    PreviewEntries --> ApplyRemovals["applyPreviewRemovals"]
    PreviewHits --> ApplyRemovals
    Excluded --> ApplyRemovals
    ApplyRemovals --> Presentation["UI row model"]
```

**Diagram sources**
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)

**Section sources**
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)

### Local Index Integration

#### File Scanning
The scanner walks a repository root and collects file identities: path, size, sha256 content hash, and modification time. It is bounded, reported, and symlink-free:

- **Bounded:** stops after `maxFiles`.
- **Reported:** every refused path appears in `skipped` with a reason.
- **Symlink-free:** non-regular entries are skipped instead of followed.
- **Deterministic:** directories are sorted so unchanged trees produce the same order.

It does not parse `.gitignore`, decode text, or extract symbols. That separation prevents the scanner from becoming a language parser.

```mermaid
flowchart TD
    Root["Repository root"] --> Walk["Iterate directory entries"]
    Walk --> EntryType{"Regular file?"}
    EntryType -->|No| SkipDir["Record skip reason"]
    EntryType -->|Yes| SizeCheck{"Within max file bytes?"}
    SizeCheck -->|No| SkipSize["Record ignored file"]
    SizeCheck -->|Yes| Read["Read bytes"]
    Read --> Hash["sha256(bytes)"]
    Hash --> Indexed["IndexedFile(path, size, hash, mtime)"]
    Walk --> Limit{"Under maxFiles?"}
    Limit -->|No| Truncated["truncated = true"]
    Limit -->|Yes| Walk
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

#### Text Chunking and Symbol Extraction
Chunking splits accepted files into line-range chunks with these rules:

- Only UTF-8 text is chunked; binary-like bytes are rejected even if the filename looks textual.
- Chunks close near a character target but never split a single line.
- Every chunk is screened for credential-shaped content using the same pattern used by the memory fabric.
- Symbols are found by closed-line-shape patterns, not by a full-language parser.
- Withheld chunks are counted and reported rather than silently dropped.

The tokenizer splits camelCase identifiers and normalizes tokens so queries like “git port” can match `createGitPort`.

```mermaid
flowchart TD
    Bytes["File bytes"] --> Textual{"UTF-8 text?"}
    Textual -->|No| NonText["textual = false"]
    Textual -->|Yes| Split["Split into lines"]
    Split --> Chunk["Accumulate chunks by lines and chars"]
    Chunk --> Credential{"Credential-shaped?"}
    Credential -->|Yes| Withhold["Withheld chunk"]
    Credential -->|No| Store["IndexChunk(startLine, endLine, text)"]
    Split --> Symbols["Match declaration shapes"]
    Symbols --> IndexSymbol["IndexSymbol(name, kind, line)"]
```

**Diagram sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

**Section sources**
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)

#### Storage
The index store is an SQLite database with tables for metadata, indexed files, chunks, an FTS virtual table, and symbols. Important properties:

- Schema version is stored; mismatches drop and rebuild the cache.
- FTS uses `content=''` and `contentless_delete=1`, so the FTS body is tokenized text without duplicating the original chunk text.
- Original text lives in `index_chunks.text`; excerpts returned by search come from there.
- Chunks are written before rows during reindexing so a crash cannot make a missing chunk look like a valid indexed file.
- Orphan cleanup removes chunks whose file is no longer indexed.

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

#### Search
Search combines three candidate sources:

1. **Path or file-name matches** — fast exact-path or stem matches.
2. **Symbol matches** — name equality, prefix, or shared-word matches.
3. **FTS matches** — sanitized tokens matched through the FTS expression.

Each candidate becomes a candidate with a reason and score, then is deduplicated by path and line range, ranked, and cut to the requested limit. Excerpts are built around the matched line with bounded context lines and a hard character cap.

```mermaid
flowchart TD
    Query["User query"] --> Tokens["Lexical tokens"]
    Tokens --> PathCheck{"Path-shaped?"}
    PathCheck -->|Yes| PathMatches["exact_path / name_match"]
    PathCheck -->|No| SymbolQuery["symbol queries"]
    TokenList["Token list"] --> FTS["FTS expression"]
    PathMatches --> Candidates["Candidates"]
    SymbolQuery --> Candidates
    FTS --> Candidates
    Candidates --> Rank["Rank by reason, score, path, line"]
    Rank --> Dedupe["Deduplicate by path+range"]
    Dedupe --> Limit{"Under limit?"}
    Limit -->|Yes| Hits["IndexHit[]"]
```

**Diagram sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)

**Section sources**
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)

#### Context Assembly from the Index
`localContextHits` runs `searchIndex` and then applies a 16,000-byte budget over excerpts. Hits that exceed the budget are counted as dropped rather than truncated. This budget sits on top of the internal hit limit because a hit can carry up to 2,000 characters of excerpt.

**Section sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)

### Incremental Reindexing
Reindexing is designed around the idea that the cheapest update is the one that does nothing. If the repository HEAD equals the last indexed commit and the working tree is clean, reindexing returns immediately.

If a scan is needed, reconciliation compares the existing indexed files with the new scan and computes added, modified, and removed paths. Only added and modified files are read and chunked again. Removed files have their chunks deleted. The write order is:

1. Chunks for changed files.
2. Upsert file rows.
3. Delete missing files.
4. Delete removed chunks.
5. Prune orphan chunks.
6. Update indexed head.

This order protects against crashes: missing chunks are invisible, and orphan cleanup repairs partial state on the next run.

```mermaid
flowchart TD
    Start(["reindex(root, store, git)"]) --> Head["git.head()"]
    Head --> Skip{"Head unchanged<br/>and working tree clean?"}
    Skip -->|Yes| Skipped["status: skipped"]
    Skip -->|No| Scan["scanRepository()"]
    Scan --> Plan["reconcile(existing, scanned)"]
    Plan --> Changed["For each added/modified file"]
    Changed --> Read["readFile()"]
    Read --> HashCheck{"Hash matches scan?"}
    HashCheck -->|No| Race["Drop text; racedFiles++"]
    HashCheck -->|Yes| Chunk["chunkFile()"]
    Chunk --> Store["replaceChunks()"]
    Store --> Rows["upsert + removeMissing + deleteChunks"]
    Rows --> Orphans["pruneOrphans()"]
    Orphans --> Meta["setMeta(last_indexed_head)"]
    Meta --> Result(["scanned + searchable summary"])
```

**Diagram sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

### Worktree Provisioning System
Worktree provisioning manages isolated Git worktrees for agent lanes. There are two related layers:

1. **Bridge-side worktree manager:** performs Git operations, validates branch names and paths, and exposes create/list/remove operations.
2. **Extension-side provisioning seam:** orchestrates creation, verification against a live listing, and safe attachment of lane metadata.

Key safety rules include:

- Worktree branches follow a stable naming convention tied to session and lane ids.
- Target paths are validated to stay inside the expected managed directory.
- Existing worktrees are checked for branch and head consistency.
- Verification uses a second bridge-local listing rather than trusting the create callback alone.
- Lane start handoffs keep the absolute local path local to the bridge; API metadata contains only safe fields such as label, branch, base commit, and state.

```mermaid
sequenceDiagram
    participant Extension as "Desktop extension"
    participant Bridge as "Worktree provisioner"
    participant Manager as "GitWorktreeManager"
    participant Git as "Git"
    participant Store as "Lane metadata store"

    Extension->>Bridge: Create worktree(workspace, session, lane, label, baseCommit)
    Bridge->>Manager: create(payload)
    Manager->>Git: validate repository and branch
    Manager->>Git: create or reuse worktree
    Manager-->>Bridge: created + metadata + path
    Bridge->>Bridge: listWorktrees(workspace)
    Bridge->>Bridge: verify(branch, head, path, label, state)
    Bridge->>Store: attachMetadata(safe metadata only)
    Store-->>Bridge: ok or failure
    Bridge-->>Extension: ready or failure with retained worktree
```

**Diagram sources**
- [worktree-provisioning.ts:1-200](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

**Section sources**
- [worktree-provisioning.ts:1-200](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

## Dependency Analysis
The main dependency relationships are:

```mermaid
graph LR
    Contracts["@codehaven/contracts"] --> ContextCore["@codehaven/context-core"]
    Contracts --> IndexCore["@codehaven/index-core"]
    MemoryCore["@codehaven/memory-core"] --> ContextCore

    ContextCore -->|exports| ContextPreview["context-preview.ts"]
    ContextCore -->|exports| MemoryContext["memory-context.ts"]
    ContextCore -->|exports| SessionStart["session-start.ts"]
    ContextCore -->|exports| Manifest["manifest.ts"]

    IndexCore -->|exports| Scan["scan.ts"]
    IndexCore -->|exports| Chunk["chunk.ts"]
    IndexCore -->|exports| Store["store.ts"]
    IndexCore -->|exports| Search["search.ts"]
    IndexCore -->|exports| Reindex["reindex.ts"]
    IndexCore -->|exports| LocalContext["context.ts"]

    DesktopExtension["desktop-extension"] --> ContextCore
    DesktopExtension --> IndexCore
    DesktopExtension --> WorktreeProvision["worktree-provisioning.ts"]
    LocalBridge["local-agent-bridge"] --> WorktreeCmd["worktree.ts"]
```

**Diagram sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)
- [memory-context.ts:1-40](file://packages/context-core/src/memory-context.ts#L1-L40)
- [context-preview.ts:1-40](file://packages/context-core/src/context-preview.ts#L1-L40)
- [search.ts:1-40](file://packages/index-core/src/search.ts#L1-L40)
- [reindex.ts:1-40](file://packages/index-core/src/reindex.ts#L1-L40)

Coupling characteristics:

- **Context core depends on contracts and memory-core freshness types,** but its functions are pure and do not access the filesystem, network, or database directly.
- **Index core owns all filesystem and SQLite access.** It exposes typed operations (`scanRepository`, `chunkFile`, `searchIndex`, `reindex`) rather than leaking I/O primitives.
- **Application code composes these libraries:** the desktop extension renders previews and provisions worktrees; the bridge executes Git worktree commands.
- **There is no circular dependency between context selection and local indexing:** the context layer consumes index hits as plain data.

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [index.ts:1-55](file://packages/index-core/src/index.ts#L1-L55)

## Performance Considerations

### Caching Strategy
The local index is explicitly a cache, not durable authority:

- Its content is fully derived from the repository checkout plus the index package.
- Losing the cache costs only a rescan; it does not lose user state.
- Schema version changes cause a clean rebuild rather than migration.
- FTS avoids duplicating text by storing tokenized bodies separately from original chunks.

### Incremental Updates
Reindexing avoids rescanning unchanged repos by checking:

1. Whether the HEAD commit equals the stored indexed head.
2. Whether the working tree is clean.

When updates are needed, reconciliation writes only changed files, and race detection drops text that changed between scanning and reading.

### Large Repository Behavior
Large repositories are handled by multiple independent bounds:

| Stage | Bound | Effect |
| --- | --- | --- |
| Scanning | `maxFiles` | Stops directory walk early and reports truncation |
| File filtering | `maxFileBytes` | Skips oversized files |
| Chunking | `CHUNK_LINES`, `CHUNK_CHARS` | Keeps chunks readable and bounded |
| Search | `MAX_SEARCH_HITS` | Limits candidates before the byte budget |
| Local context budget | 16,000 bytes | Drops excess excerpts |
| Memory selection | 50 items, 32,000 bytes | Limits memory contribution |
| Manifest entries | 500 | Protects the manifest schema |

### Prompt Safety
The prompt is separated from index excerpts:

- The prompt carries memory statements and manifests.
- The manifest carries paths, ranges, hashes, and reasons.
- The preview carries excerpts.
- The agent-start package does not embed index excerpts in the prompt string.

This separation prevents retrieval results from becoming authoritative simply because they were pasted into the prompt.

**Section sources**
- [store.ts:1-120](file://packages/index-core/src/store.ts#L1-L120)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

## Troubleshooting Guide

### Why Is a File Not in the Context?
Possible causes include:

- The file was skipped during scanning because it exceeded the size limit or was ignored.
- The file was not UTF-8 text and therefore was not chunked.
- Chunks looked credential-shaped and were withheld.
- The query did not match the file name, symbol, or FTS body.
- The hit was ranked below the limit.
- The hit’s excerpt exceeded the local context byte budget.
- The user explicitly removed the hit from the preview.

Use the context preview to distinguish server-decided exclusions from user removals, and inspect the index hit reason.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [chunk.ts:1-200](file://packages/index-core/src/chunk.ts#L1-L200)
- [search.ts:1-374](file://packages/index-core/src/search.ts#L1-L374)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [context-preview.ts:1-200](file://apps/desktop-extension/src/session/context-preview.ts#L1-L200)

### Why Is Memory Missing from the Prompt?
Check the excluded list and its reason:

- `not_approved`: memory is still proposed.
- `stale`: anchor moved or freshness check failed.
- `scope_denied`: scope policy denied access.
- `rejected`, `archived`, `superseded`: lifecycle decisions.
- `over_budget`: passed identity, scope, and freshness checks but exceeded the item or byte budget.

Also verify that the memory belongs to the correct workspace, session, or lane depending on its scope.

**Section sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)

### Why Did Worktree Provisioning Fail?
Failure phases are explicit:

- **Create:** the bridge could not create the worktree.
- **Verification:** the created worktree did not match the live listing or had an unexpected branch, head, label, or state.
- **Attachment:** attaching safe lane metadata failed.

In verification or attachment failures, the local worktree is retained so recovery can act on it. In creation failures, no worktree is assumed to exist.

**Section sources**
- [worktree-provisioning.ts:1-200](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

### What Happens When the Index Cache Is Corrupted or Outdated?
A schema version mismatch drops and rebuilds the index. Partial writes are repaired by pruning orphan chunks. If a file changed between scanning and reading, its text is dropped and the next run recomputes it.

**Section sources**
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)

## Conclusion
The context selection system separates concerns cleanly:

- **Context core** selects and renders memory and builds a bounded agent-start package.
- **Index core** scans, chunks, stores, and searches repository text without leaking secrets or unbounded code into prompts.
- **Worktree provisioning** isolates agent lanes in Git worktrees while keeping local paths and unsafe metadata off the API surface.
- **The preview** gives users visibility into what will reach an agent, including source excerpts, while keeping those excerpts local.

Performance is protected by layered budgets, incremental updates, deterministic scanning, and SQLite-based caching. Correctness is protected by explicit exclusion reasons, freshness checks, schema versions, write ordering, and strict scope policies.