# Context Assembly and Preview Generation

<cite>
**Referenced Files in This Document**
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [context-preview.ts](file://packages/context-core/src/context-preview.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
- [index.ts](file://packages/context-core/src/index.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [chunk.ts](file://packages/index-core/src/chunk.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [memory-policy.ts](file://packages/contracts/src/memory-policy.ts)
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
This document explains how the context assembly system turns search results, approved memory items, freshness information, and policy decisions into agent-ready context objects. It covers:

- How relevant chunks are selected from a local index.
- How memory items are ranked, filtered, bounded, and combined into a prompt.
- How a preview is generated for human review without leaking file contents to the agent prompt.
- The scoring and ranking algorithms used for both memory and index retrieval.
- How context size is managed against item and byte budgets.
- Deduplication, ordering strategies, and source attribution through manifests.
- Examples of building contexts and customizing selection behavior.

The implementation is split between two main areas:

- **Index retrieval and chunking** (`packages/index-core`), which finds code fragments and builds safe, bounded excerpts.
- **Context assembly** (`packages/context-core`), which selects approved memory, renders instructions, attaches manifest evidence, and produces both the agent package and the human-facing preview.

## Project Structure
The relevant packages form a small pipeline:

```mermaid
graph TB
  User["User query or request"] --> IndexSearch["Local index search<br/>packages/index-core/src/search.ts"]
  IndexSearch --> Hits["Ranked IndexHit[]"]
  MemoryItems["Approved MemoryItem[]"] --> Selection["Memory selection and ranking<br/>packages/context-core/src/memory-context.ts"]
  Freshness["FreshnessResult[]"] --> Selection
  Policy["MemoryPolicy<br/>packages/contracts/src/memory-policy.ts"] --> Selection
  Selection --> Manifest["Manifest builders<br/>packages/context-core/src/manifest.ts"]
  Selection --> Prompt["Rendered memory prompt"]
  Hits --> Manifest
  Manifest --> Package["Agent start package<br/>packages/context-core/src/session-start.ts"]
  Package --> Preview["Human preview<br/>packages/context-core/src/context-preview.ts"]
```

**Diagram sources**
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)

**Section sources**
- [memory-context.ts:1-200](file://packages/context-core/src/memory-context.ts#L1-L200)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)

## Core Components
The system has four core responsibilities:

| Responsibility | Primary Module | Purpose |
|---|---|---|
| Chunking files | `packages/index-core/src/chunk.ts` | Split readable text into line-range chunks, detect symbols, and refuse credential-shaped content. |
| Search and ranking | `packages/index-core/src/search.ts` | Build FTS expressions, find exact paths, names, symbols, and full-text matches, then rank and dedupe hits. |
| Memory selection and ranking | `packages/context-core/src/memory-context.ts` | Filter by status, identity, scope policy, and freshness; rank by scope, kind, anchor overlap, confidence, timestamp, and id; bound by items and bytes. |
| Manifests, prompts, previews, and packages | `packages/context-core/src/manifest.ts`, `session-start.ts`, `context-preview.ts` | Produce compact manifest anchors, render agent instructions, build the agent package, and generate a human preview with excerpts. |

Key exported entry points:

- `rankMemory` and `selectMemoryForContext`: score and select memory items.
- `renderMemoryPrompt`: produce the agent instruction text.
- `buildMemoryManifest` and `buildContextManifest`: produce stable, compact evidence structures.
- `buildAgentStartMemoryPackage` and `attachLocalContext`: build the final agent package.
- `buildContextPreview` and `previewFromPackage`: create the human review view.
- `applyPreviewRemovals`: mark user-excluded entries without removing them.

**Section sources**
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [memory-context.ts:287-380](file://packages/context-core/src/memory-context.ts#L287-L380)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)

## Architecture Overview
The context assembly flow separates what the agent sees from what a person reviews:

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Index as "Local Index<br/>search.ts"
  participant Selection as "Memory Selection<br/>memory-context.ts"
  participant Manifest as "Manifest Builders<br/>manifest.ts"
  participant Package as "Package Builder<br/>session-start.ts"
  participant Preview as "Preview Builder<br/>context-preview.ts"

  Caller->>Index: "searchIndex(query)"
  Index-->>Caller: "IndexHit[]"
  Caller->>Selection: "selectMemoryForContext(options)"
  Selection-->>Caller: "included[], excluded[]"
  Caller->>Package: "buildAgentStartMemoryPackage(options)"
  Package->>Manifest: "buildMemoryManifest(included)"
  Package->>Manifest: "buildContextManifest(keptHits)"
  Package-->>Caller: "AgentStartMemoryPackage"
  Caller->>Preview: "buildContextPreview(options)"
  Preview-->>Caller: "ContextPreview"
```

**Diagram sources**
- [search.ts:201-374](file://packages/index-core/src/search.ts#L201-L374)
- [memory-context.ts:287-380](file://packages/context-core/src/memory-context.ts#L287-L380)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [session-start.ts:60-170](file://packages/context-core/src/session-start.ts#L60-L170)
- [context-preview.ts:60-201](file://packages/context-core/src/context-preview.ts#L60-L201)

The important architectural contract is that **file excerpts live only in the human preview**, while the agent receives a rendered prompt plus manifest evidence. Source attribution is preserved through path, symbol, content hash, category, reason, and associated memory ids.

## Detailed Component Analysis

### Index Chunking
Chunking is the foundation of local search. It enforces three safety rules:

1. Text follows the read decision: ignore lists run earlier, so this module assumes scanning already chose readable files.
2. Credential-shaped chunks are withheld rather than stored.
3. Chunks are line ranges, never split lines, so a reported line range maps back to a real file position.

Important constants:

| Constant | Meaning |
|---|---|
| `CHUNK_LINES = 40` | Lines per chunk before starting a new one. |
| `CHUNK_CHARS = 4_000` | Target character count per chunk. |
| `MAX_EXCERPT_CHARS = 2_000` | Contract cap on an `IndexHit.excerpt`. |
| `MAX_SEARCH_HITS = 50` | Default number of search hits returned per query. |

The chunker splits text into chunks, scans declaration shapes at the start of non-comment lines, tokenizes identifiers using camelCase-aware lexical splitting, and refuses chunks matching the shared secret pattern.

```mermaid
flowchart TD
  Start["Input bytes"] --> CheckText["Is UTF-8 text?<br/>no NUL, no replacement characters"]
  CheckText -->|No| NotTextual["Return textual=false,<br/>empty chunks"]
  CheckText -->|Yes| SplitLines["Split into lines"]
  SplitLines --> ScanSymbols["Scan declaration patterns<br/>function, class, type, enum, variable, struct, trait, method"]
  ScanSymbols --> ChunkLines["Create line-range chunks"]
  ChunkLines --> SecretCheck{"Chunk matches secret pattern?"}
  SecretCheck -->|Yes| Withheld["Record withheld chunk"]
  SecretCheck -->|No| Keep["Keep chunk"]
  Withheld --> Done["Return chunks, symbols, withheld"]
  Keep --> Done
```

**Diagram sources**
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)

Complexity notes:

- Chunk creation is linear in the number of lines.
- Symbol scanning applies a fixed list of patterns per line.
- Tokenization is linear in the length of identifiers and punctuation.

**Section sources**
- [chunk.ts:1-120](file://packages/index-core/src/chunk.ts#L1-L120)
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)

### Index Search and Ranking
The search pipeline supports four concrete reasons for a hit:

| Reason | Meaning |
|---|---|
| `exact_path` | The query names the file directly. |
| `symbol` | The query names a declaration known to the index. |
| `name_match` | The query names part of a filename. |
| `fts` | Query terms appear in indexed text. |

A fifth reason, `recent_session`, exists in the schema but is not produced by the index itself because the index does not know about sessions.

Ranking order depends on whether the query looks like a file path:

- Path-shaped queries prioritize `exact_path`, then `name_match`, then `symbol`, then `fts`.
- Word-like queries prioritize `exact_path`, then `symbol`, then `name_match`, then `fts`.

Deduplication uses a stable id built from path and line range, hashed when the readable form exceeds the contract's 128-character limit.

```mermaid
flowchart TD
  Input["Query string"] --> Tokens["Lexical tokens<br/>camelCase split, lowercase, min length 2"]
  Tokens --> PathCheck{"Path-shaped query?"}
  PathCheck -->|Yes| FileMatch["Find exact path and name matches"]
  PathCheck -->|No| FileMatch
  FileMatch --> Symbols["Symbol lookup by joined and split terms"]
  Symbols --> FTS["FTS expression over tokens"]
  FTS --> Candidates["Build candidates with reason and score"]
  Candidates --> Sort["Sort by reason, score, path, line"]
  Sort --> Dedupe["Remove duplicate path+range ids"]
  Dedupe --> Limit["Cut to requested limit"]
  Limit --> Hits["IndexHit[]"]
```

**Diagram sources**
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [search.ts:201-374](file://packages/index-core/src/search.ts#L201-L374)

Excerpt generation bounds context twice:

1. A window of six lines before and twelve lines after the matched line.
2. A hard 2,000-character truncation aligned to a newline when possible.

The excerpt’s reported line range describes what was actually returned, not what was considered, so readers can open the file at those lines.

**Section sources**
- [search.ts:1-120](file://packages/index-core/src/search.ts#L1-L120)
- [search.ts:201-374](file://packages/index-core/src/search.ts#L201-L374)
- [schemas.ts:35-60](file://packages/contracts/src/schemas.ts#L35-L60)

### Memory Selection and Ranking
Memory selection is the heart of the agent prompt. It processes five scopes:

| Scope | Readability rule |
|---|---|
| `workspace_shared` | Must belong to the same workspace. |
| `session_shared` | Must belong to the same workspace and session. |
| `user_private` | Allowed only if explicitly included by policy and authorized by the role policy. |
| `agent_private` | Allowed only if explicitly included and belongs to the caller lane. |
| `portable_user` | Allowed only if explicitly included and authorized by the role policy. |

Exclusion logic rejects items by status first:

| Status | Exclusion reason |
|---|---|
| `rejected` | `rejected` |
| `archived` | `archived` |
| `superseded` | `superseded` |
| `stale` | `stale` |
| `possibly_stale` | `stale` |
| `proposed` | `not_approved` |
| `approved` / `refreshed` | Passes to freshness and scope checks |

Freshness semantics:

- An item with anchors and no freshness result is treated as unproven and therefore stale.
- Only `fresh` freshness state passes the freshness gate.
- Items without anchors may still pass if they have no provenance to verify.

After filtering, eligible items are ranked by:

1. Scope precedence: workspace shared first, then session shared, user private, agent private, portable user.
2. Kind precedence: constraint, decision, fact, handoff, lesson, preference, episode.
3. Anchor overlap with the user prompt (relevance score).
4. Confidence descending.
5. Creation time descending.
6. Stable id comparison.

The relevance score counts how many anchor texts share words with the user prompt. Anchors include paths and symbols, split by camelCase boundaries.

```mermaid
flowchart TD
  Start["MemoryItem[] + FreshnessResult[] + MemoryPolicy"] --> Exclude["Filter by status, identity, scope, authorization"]
  Exclude --> Rank["Rank by scope, kind, anchor overlap, confidence, time, id"]
  Rank --> Budget["Apply maxItems and maxBytes budget"]
  Budget --> Result["Included RankedMemoryEntry[]<br/>ExcludedContextEntry[]"]
```

**Diagram sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

Default budgets:

| Constraint | Default value |
|---|---|
| `MEMORY_PROMPT_MAX_ITEMS` | 50 memory items. |
| `MEMORY_PROMPT_MAX_BYTES` | 32,000 bytes. |
| `SESSION_TEXT_MAX_LENGTH` | 1,000 characters for session goal, plan summary, and recovery instructions. |

These defaults can be overridden through `MemoryContextPolicy.maxItems` and `maxBytes`.

**Section sources**
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

### Rendering the Agent Prompt
`renderMemoryPrompt` builds a deterministic instruction text containing:

- Operating instructions stating that memory is evidence, not authority.
- Scope and authority rules.
- The approved memory manifest.
- Session context including optional goal, plan summary, and recovery instructions.
- Proposal format and privacy rules.

The prompt deliberately omits raw file contents. Instead, it includes:

- Memory statement summaries.
- Manifest anchors describing where evidence lives.
- Confidence and source metadata.

```mermaid
flowchart TD
  Input["RankedMemoryEntry[] + MemoryManifestEntry[] + Optional session data"] --> ManifestLines["Format manifest entries"]
  Input --> SessionLines["Bound session goal, plan summary, recovery instructions"]
  ManifestLines --> Sections["Assemble sections"]
  SessionLines --> Sections
  Sections --> Prompt["Rendered instruction string"]
```

**Diagram sources**
- [memory-context.ts:320-380](file://packages/context-core/src/memory-context.ts#L320-L380)

**Section sources**
- [memory-context.ts:320-380](file://packages/context-core/src/memory-context.ts#L320-L380)

### Manifests and Source Attribution
Manifests separate evidence references from evidence contents:

- `buildMemoryManifest` converts ranked memory entries into compact manifest entries.
- `buildContextManifest` converts local index hits into context manifest entries.
- `manifestAnchors` drops volatile provenance such as commit ids, keeping only kind, path, symbol, and content hash.
- `sourceKindOf` records the original source reference kind, falling back to `agent_proposal`.

Context manifest entries include:

| Field | Meaning |
|---|---|
| `path` | Repository-relative file path. |
| `startLine`, `endLine` | Bounded line range. |
| `contentHash` | Content identity. |
| `category` | Always `index_hit` for local index entries. |
| `reason` | Always `local_index_hit` for local index entries. |
| `memoryIds` | Up to 50 memory ids linked by path. |

The manifest caps entries at 500 to match the contract schema.

**Section sources**
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [schemas.ts:40-60](file://packages/contracts/src/schemas.ts#L40-L60)

### Building the Agent Package
`buildAgentStartMemoryPackage` composes the final artifact:

1. Run `selectMemoryForContext` once.
2. Build the human preview and apply removals.
3. Filter included memory to only entries the human kept.
4. Build the memory manifest.
5. Render instructions with the kept entries.
6. Attach the context manifest linking local hits to memory ids.
7. Hash the rendered instructions.
8. Return excluded entries for auditability.

`attachLocalContext` merges client-side index hits into a backend-built package without recomputing the prompt hash. It is idempotent: duplicate path+range hits are skipped, and excess entries are truncated to 500.

```mermaid
sequenceDiagram
  participant Builder as "buildAgentStartMemoryPackage"
  participant Selector as "selectMemoryForContext"
  participant Preview as "buildContextPreview"
  participant Remover as "applyPreviewRemovals"
  participant Manifest as "buildMemoryManifest/buildContextManifest"

  Builder->>Selector: "Select eligible, ranked memory"
  Builder->>Preview: "Build preview"
  Builder->>Remover: "Apply removedMemoryIds and removedHitIds"
  Builder->>Manifest: "Build memory and context manifests"
  Builder-->>Caller: "AgentStartMemoryPackage"
```

**Diagram sources**
- [session-start.ts:60-170](file://packages/context-core/src/session-start.ts#L60-L170)
- [context-preview.ts:90-170](file://packages/context-core/src/context-preview.ts#L90-L170)
- [manifest.ts:40-79](file://packages/context-core/src/manifest.ts#L40-L79)

**Section sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

### Human Preview Generation
The preview is a review surface, not the agent payload. It contains:

- `promptVersion`: the memory operating version.
- `entries`: approved memory entries with scope, kind, status, confidence, statement, reason, anchors, source kind, and approximate byte size.
- `indexHits`: local index hits with path, line range, reason, content hash, excerpt, and approximate byte size.
- `excluded`: rejected or omitted items with reasons.
- `approxBytes` and `indexApproxBytes`: separate byte estimates for memory and index halves.

Two construction paths exist:

- `buildContextPreview`: rebuilds the selection from raw inputs. Used where the caller owns policy and items.
- `previewFromPackage`: reads server-approved memory from a package and attaches local index hits. Used by clients that cannot reselect.

User exclusions are applied through `applyPreviewRemovals`, which marks entries as removed instead of deleting them, preserving auditability.

```mermaid
flowchart TD
  Raw["Raw inputs or backend package"] --> SelectOrRead["selectMemoryForContext or read approvedMemory"]
  SelectOrRead --> Entries["ContextPreviewEntry[]"]
  LocalHits["Local IndexHit[]"] --> Hits["ContextPreviewHit[]"]
  Entries --> Merge["Merge with excluded and removals"]
  Hits --> Merge
  Merge --> Preview["ContextPreview"]
```

**Diagram sources**
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)

Important design note: the preview shows file excerpts, but those excerpts must not enter the agent prompt. The comment in the preview builder explicitly states that the excerpt is the only artifact showing code itself, and that it never leaves the machine.

**Section sources**
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)

## Dependency Analysis
The dependency direction is intentionally narrow:

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>types, schemas, policies"] --> ContextCore["context-core"]
  MemoryCore["memory-core<br/>FreshnessResult"] --> ContextCore
  Contracts --> IndexCore["index-core"]
  IndexCore --> ContextCore
  ContextCore --> SessionStart["session-start"]
  ContextCore --> Manifest["manifest"]
  ContextCore --> MemoryContext["memory-context"]
  ContextCore --> ContextPreview["context-preview"]
```

Key contracts:

- `IndexHit`: id, path, line range, content hash, reason, and bounded excerpt.
- `ContextManifest`: up to 500 entries with path, line range, content hash, category, reason, and up to 50 memory ids.
- `MemoryPolicy`: interface defining who may read, propose, approve, or archive memory.

**Diagram sources**
- [schemas.ts:35-60](file://packages/contracts/src/schemas.ts#L35-L60)
- [memory-policy.ts:1-20](file://packages/contracts/src/memory-policy.ts#L1-L20)
- [index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)

Coupling analysis:

- `memory-context.ts` depends on contracts types and the manifest helpers for byte estimation and anchor shaping.
- `context-preview.ts` depends on both memory selection and manifest helpers.
- `session-start.ts` depends on preview, manifest, and memory selection to compose the package.
- `search.ts` depends on contracts and chunking for safe, bounded excerpts.
- `chunk.ts` depends on contracts for the shared secret pattern.

There are no circular imports among these modules. The most direct coupling is between `session-start.ts` and `context-preview.ts`, because the package builder needs the same removal decisions for both the agent prompt and the human preview.

**Section sources**
- [memory-context.ts:1-40](file://packages/context-core/src/memory-context.ts#L1-L40)
- [context-preview.ts:1-40](file://packages/context-core/src/context-preview.ts#L1-L40)
- [session-start.ts:1-40](file://packages/context-core/src/session-start.ts#L1-L40)
- [search.ts:1-40](file://packages/index-core/src/search.ts#L1-L40)
- [chunk.ts:1-40](file://packages/index-core/src/chunk.ts#L1-L40)

## Performance Considerations
- **Memory selection** is linear in the number of memory items, followed by sorting. Sorting cost is dominated by the comparator chain and is acceptable for the default 50-item budget.
- **Anchor overlap** splits anchor paths and symbols into words and checks membership in a prompt-word set. This is linear in total anchor text.
- **Index search** is synchronous because SQLite is synchronous. It limits default hits to 50 and allows a larger internal limit before deduplication.
- **Chunking** is linear in file lines and bounded by `CHUNK_LINES` and `CHUNK_CHARS`.
- **Excerpts** are bounded twice: by line window and by 2,000 characters.
- **Manifests** are capped at 500 entries.
- **Byte estimates** use string length plus JSON-encoded anchor size for memory, and excerpt length for index entries. These are approximations, not exact token counts.

Optimization opportunities present in the code comments:

- The package builder calls selection twice during preview and package construction; the comment suggests folding them if workspaces grow large enough.
- Byte estimation currently uses character count; switching to byte-length measurement could help multibyte strings approach token-budget accuracy.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### No memory appears in the prompt
Likely causes:

- All items are excluded by status (`rejected`, `archived`, `superseded`, `stale`, `possibly_stale`, `not_approved`).
- Scope policy denies access.
- Identity check fails: workspace-shared items do not belong to the requested workspace, or session-shared items do not belong to the requested session.
- Private items are not enabled through `includeUserPrivate` or `includeAgentPrivate`.
- Freshness check fails: anchored items without a fresh freshness result are treated as stale.

Check the `excluded` field in the context preview or package to see reasons such as `scope_denied`, `stale`, `not_approved`, `over_budget`, `rejected`, `archived`, or `superseded`.

**Section sources**
- [memory-context.ts:201-320](file://packages/context-core/src/memory-context.ts#L201-L320)

### Too few search results
Likely causes:

- The query reduces to fewer than two tokens.
- The query matches nothing in filenames, symbols, or FTS text.
- The file has no textual chunks.
- The chunk was withheld because it matched the secret pattern.
- The limit cut off additional candidates after ranking and deduplication.

Use the preview’s `indexHits` to inspect reasons: `exact_path`, `symbol`, `name_match`, or `fts`.

**Section sources**
- [search.ts:120-200](file://packages/index-core/src/search.ts#L120-L200)
- [chunk.ts:201-325](file://packages/index-core/src/chunk.ts#L201-L325)

### Preview disagrees with the agent package
If using `previewFromPackage`, the preview should agree with the backend package because it reads `approvedMemory` directly. If using `buildContextPreview`, ensure the same policy, items, freshness, and exclusion list are used. Rebuilding locally can disagree if policy or input differs from the server.

**Section sources**
- [context-preview.ts:120-201](file://packages/context-core/src/context-preview.ts#L120-L201)

### File excerpts appear in the agent prompt
This is a security boundary violation. The implementation deliberately keeps excerpts out of `renderedInstructions`; excerpts belong only to the preview. If integrating elsewhere, do not copy `IndexHit.excerpt` into the prompt. Use `buildContextManifest` for evidence and keep excerpts for human review.

**Section sources**
- [session-start.ts:40-60](file://packages/context-core/src/session-start.ts#L40-L60)
- [context-preview.ts:30-60](file://packages/context-core/src/context-preview.ts#L30-L60)

## Conclusion
The context assembly system separates three concerns cleanly:

1. **Relevant evidence discovery**: local index search and approved memory selection.
2. **Scoring and ranking**: deterministic comparators for memory scope/kind/relevance/confidence/time/id, and reason-based ranking for index hits.
3. **Bounded packaging**: strict item and byte budgets, manifest-only agent payloads, and a human preview that preserves excerpts and source attribution.

For different agent capabilities:

- Reduce `maxItems` and `maxBytes` for smaller models.
- Disable private or session-scoped memory by adjusting `MemoryContextPolicy.include*` flags.
- Tune local search by limiting query terms and relying on path-shaped queries for precise file selection.
- Use `attachLocalContext` when the backend owns memory and the client owns checkout-based index hits.
- Use `previewFromPackage` on clients to avoid diverging from the server’s selection.
- Use `buildContextPreview` only when the caller owns policy and inputs and wants to reconstruct the same selection locally.

The resulting design ensures agents receive compact, reviewed, attributable context while keeping sensitive file content out of agent-visible artifacts.