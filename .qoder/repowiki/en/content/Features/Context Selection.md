# Context Selection

<cite>
**Referenced Files in This Document**
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
- [context-preview.ts](file://packages/context-core/src/context-preview.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [index.ts](file://packages/context-core/src/index.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [server.ts](file://apps/api/src/server.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [postgres-context.ts](file://apps/api/src/adapters/postgres-context.ts)
- [agent-start.ts](file://apps/desktop-extension/src/session/agent-start.ts)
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
CodeHaven’s intelligent context selection system assembles focused prompts for AI agents by combining two sources:
- Server-side memory anchors and approved memory statements, which are curated, scoped, and policy-controlled.
- Local code index hits from the current workspace checkout, which explain where relevant code lives.

The system separates **what an agent is told** (approved memory plus instructions) from **where relevant code can be found** (a manifest of paths, line ranges, content hashes, and excerpts shown only to users). It enforces strict budgets, scope rules, freshness checks, and preview safety so that a user can inspect what will reach the agent before launch.

This document explains the context assembly pipeline, relevance scoring, filtering and ranking algorithms, the local merge strategy, the REST API endpoints used by clients and extensions, and the VS Code extension integration pattern.

## Project Structure
The context selection feature spans four main areas:

| Area | Responsibility | Key files |
|---|---|---|
| Context core | Memory selection, prompt rendering, preview building, and agent start package construction | `packages/context-core/src/memory-context.ts`, `manifest.ts`, `context-preview.ts`, `session-start.ts` |
| Index core | Local file scanning, tokenization, FTS search, and excerpt generation | `packages/index-core/src/context.ts`, `search.ts`, `store.ts` |
| Contracts | Shared types and validation schemas for index hits and context manifests | `packages/contracts/src/schemas.ts` |
| API server | Authentication, authorization, memory service wiring, and HTTP routes | `apps/api/src/server.ts`, `collaboration-memory.ts`, `adapters/postgres-context.ts` |
| Desktop extension | Agent start flow, freshness resolution, local index merge, and preview presentation | `apps/desktop-extension/src/session/agent-start.ts` |

```mermaid
graph TB
  subgraph "Context Core"
    MC["memory-context.ts"]
    MP["manifest.ts"]
    CP["context-preview.ts"]
    SS["session-start.ts"]
  end

  subgraph "Index Core"
    IC["context.ts"]
    IS["search.ts"]
    IST["store.ts"]
  end

  subgraph "Contracts"
    SC["schemas.ts"]
  end

  subgraph "API Server"
    SV["server.ts"]
    CM["collaboration-memory.ts"]
    PC["postgres-context.ts"]
  end

  subgraph "Desktop Extension"
    AE["agent-start.ts"]
  end

  AE --> SV
  AE --> IC
  SV --> CM
  CM --> MC
  MC --> MP
  MC --> CP
  SS --> CP
  SS --> MP
  IC --> IS
  IS --> IST
  CP --> SC
  SS --> SC
```

**Diagram sources**
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [manifest.ts:1-79](file://packages/context-core/src/manifest.ts#L1-L79)
- [context-preview.ts:1-201](file://packages/context-core/src/context-preview.ts#L1-L201)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)
- [server.ts:4145-4183](file://apps/api/src/server.ts#L4145-L4183)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)

**Section sources**
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)
- [server.ts:4145-4183](file://apps/api/src/server.ts#L4145-L4183)
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)

## Core Components
The system has five operational concerns:

1. **Memory selection and ranking** — chooses which memory items belong in a prompt, ranks them, and applies exclusion reasons.
2. **Prompt rendering** — converts selected memory into a fixed-agent instruction set with manifest lines and privacy constraints.
3. **Preview model** — builds a safe user-facing view of both memory and local code hits, including removed entries.
4. **Agent start package** — combines server-selected memory with local index hits without recomputing the prompt hash.
5. **Local index retrieval** — searches the SQLite-backed local index and bounds excerpts by byte budget.

Key constants and boundaries include:
- Maximum memory items per prompt: 50.
- Maximum memory bytes per prompt: 32,000.
- Session text bound: 1,000 characters.
- Local index hit limit per query: 50.
- Local index excerpt budget: 16,000 bytes.
- Context manifest entry cap: 500.
- Index excerpt character cap: 2,000.

**Section sources**
- [memory-context.ts:13-24](file://packages/context-core/src/memory-context.ts#L13-L24)
- [memory-context.ts:33-54](file://packages/context-core/src/memory-context.ts#L33-L54)
- [context.ts:36-62](file://packages/index-core/src/context.ts#L36-L62)
- [search.ts:54-73](file://packages/index-core/src/search.ts#L54-L73)
- [manifest.ts:37-58](file://packages/context-core/src/manifest.ts#L37-L58)
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)

## Architecture Overview
The context selection pipeline is split between server-owned state and client-owned workspace state.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Extension as "VS Code Extension"
  participant API as "API Server"
  participant MemoryService as "Collaboration Memory Service"
  participant ContextCore as "Context Core"
  participant Index as "Local Index"
  participant Database as "PostgreSQL"

  User->>Extension: Open context panel and type a prompt
  Extension->>Index: Search local index with prompt
  Index-->>Extension: Ranked hits with excerpts
  Extension->>API: GET /v1/workspaces/:id/memory?sessionId=...
  API->>Database: Read approved memories under workspace scope
  Database-->>API: Memory events and projections
  API->>MemoryService: List memories
  MemoryService-->>API: Approved memory items
  Extension->>API: POST /v1/workspaces/:id/memory/agent-start
  API->>MemoryService: Build agent start package
  MemoryService->>ContextCore: Select, rank, filter, render
  ContextCore-->>MemoryService: Agent start memory package
  MemoryService-->>API: Package with approved memory and context manifest
  API-->>Extension: Package + excluded list
  Extension->>ContextCore: Attach local context hits
  Extension->>ContextCore: Build preview from package
  Extension-->>User: Show preview with memory, exclusions, and local hits
```

**Diagram sources**
- [agent-start.ts:120-218](file://apps/desktop-extension/src/session/agent-start.ts#L120-L218)
- [server.ts:4260-4183](file://apps/api/src/server.ts#L4260-L4183)
- [collaboration-memory.ts:150-200](file://apps/api/src/collaboration-memory.ts#L150-L200)
- [session-start.ts:80-170](file://packages/context-core/src/session-start.ts#L80-L170)
- [memory-context.ts:230-380](file://packages/context-core/src/memory-context.ts#L230-L380)
- [context.ts:36-62](file://packages/index-core/src/context.ts#L36-L62)

The important architectural rule is **merge, not rebuild**:
- The server owns memory projection, policy, approvals, and the rendered prompt hash.
- The client owns the working tree, anchor freshness, and local index hits.
- The client attaches local hits to the manifest instead of rebuilding the prompt.
- The preview shows excerpts only locally; they do not become part of the agent’s reviewed prompt.

**Section sources**
- [agent-start.ts:1-79](file://apps/desktop-extension/src/session/agent-start.ts#L1-L79)
- [session-start.ts:110-170](file://packages/context-core/src/session-start.ts#L110-L170)
- [context-preview.ts:130-201](file://packages/context-core/src/context-preview.ts#L130-L201)

## Detailed Component Analysis

### Memory Selection Pipeline
The memory selection pipeline takes raw memory items, a caller identity, freshness results, and a scope policy, then produces included and excluded entries.

#### Filtering
Each memory item goes through these filters in order:
1. Status check: rejected, archived, superseded, stale, possibly stale, or proposed items are excluded.
2. Freshness check: anchors require a fresh result; memories without anchors are considered unproven unless they have no anchors.
3. Scope policy: private and shared scopes are checked against the caller’s actor reference and workspace/session/lane identity.
4. Budget check: items are added until either the maximum number of items or the maximum byte count is reached.

Exclusion reasons include:
- `rejected`
- `archived`
- `superseded`
- `stale`
- `not_approved`
- `scope_denied`
- `over_budget`

#### Relevance Scoring
Relevance is measured by **anchor overlap** with the user prompt:
- Anchor text comes from path or symbol fields.
- Words are extracted using camelCase splitting and lowercase normalization.
- Only words with three or more characters are considered.
- Each matching anchor contributes one point.

Ranking uses a fixed comparator chain:
1. Scope precedence: workspace shared first, then session shared, then user private, agent private, portable user.
2. Kind precedence: constraint, decision, fact, handoff, lesson, preference, episode.
3. Score descending.
4. Confidence descending.
5. Creation time descending.
6. Memory id ascending for determinism.

#### Prompt Rendering
Selected memory is turned into a manifest and then rendered into fixed operating instructions. The renderer includes:
- Operating instructions.
- Scope and authority rules.
- Approved memory manifest.
- Current session and recovery context.
- Proposal format.
- Privacy and non-disclosure rules.

Session context fields such as session goal, plan summary, and recovery instructions are bounded to prevent oversized injection.

```mermaid
flowchart TD
  Start(["Memory selection"]) --> StatusCheck["Check memory status"]
  StatusCheck --> FreshnessCheck["Check freshness and anchors"]
  FreshnessCheck --> ScopeCheck["Check scope and identity"]
  ScopeCheck --> Eligible{"Eligible?"}
  Eligible -->|No| Exclude["Record exclusion reason"]
  Eligible -->|Yes| Rank["Rank by scope, kind, score, confidence, time, id"]
  Rank --> BudgetCheck{"Within max items and bytes?"}
  BudgetCheck -->|No| OverBudget["Mark over_budget"]
  BudgetCheck -->|Yes| Include["Add to included list"]
  OverBudget --> End(["Return included and excluded"])
  Include --> End
  Exclude --> End
```

**Diagram sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

**Section sources**
- [memory-context.ts:24-54](file://packages/context-core/src/memory-context.ts#L24-L54)
- [memory-context.ts:110-199](file://packages/context-core/src/memory-context.ts#L110-L199)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

### Preview Model
The preview model prepares context for rendering and display in the user interface without leaking source excerpts into the agent’s reviewed prompt.

It has two halves:
- **Memory entries** — derived from ranked memory items, showing id, scope, kind, status, confidence, statement, reason, anchors, source kind, and approximate byte size.
- **Index hits** — derived from local index search results, showing id, path, line range, reason, content hash, excerpt, and approximate byte size.

The preview supports removals:
- A removed memory entry remains visible but marked removed.
- A removed index hit remains visible but marked removed.
- Approximate byte totals exclude removed entries.

Two preview builders exist for different ownership models:
- `buildContextPreview` selects memory from raw items and policy.
- `previewFromPackage` reads already-selected memory from the server package and adds local hits.

```mermaid
classDiagram
  class ContextPreview {
    +string promptVersion
    +ContextPreviewEntry[] entries
    +ContextPreviewHit[] indexHits
    +ExcludedContextEntry[] excluded
    +number approxBytes
    +number indexApproxBytes
  }

  class ContextPreviewEntry {
    +string memoryId
    +MemoryScope scope
    +MemoryKind kind
    +MemoryStatus status
    +number confidence
    +string statement
    +string reason
    +ManifestAnchor[] anchors
    +MemorySourceKind sourceKind
    +number approxBytes
    +boolean removed
  }

  class ContextPreviewHit {
    +string id
    +string path
    +number startLine
    +number endLine
    +string reason
    +string contentHash
    +string excerpt
    +number approxBytes
    +boolean removed
  }

  ContextPreview --> ContextPreviewEntry : "contains"
  ContextPreview --> ContextPreviewHit : "contains"
```

**Diagram sources**
- [context-preview.ts:1-129](file://packages/context-core/src/context-preview.ts#L1-L129)

**Section sources**
- [context-preview.ts:1-129](file://packages/context-core/src/context-preview.ts#L1-L129)
- [context-preview.ts:130-201](file://packages/context-core/src/context-preview.ts#L130-L201)

### Agent Start Package and Local Merge Strategy
The agent start package is the artifact sent to an agent lane. It contains:
- The memory prompt version.
- The rendered instructions.
- The approved memory manifest.
- The context manifest describing local index hits.
- The SHA-256 prompt hash.
- The excluded list.

The local merge strategy adds client-found index hits to the server-built package:
1. Remove hits marked by the user.
2. Skip hits whose manifest key (`path:startLine:endLine`) already exists.
3. Build a local context manifest fragment.
4. Append it to the existing manifest.
5. Cap entries at 500.
6. Preserve the original prompt hash because the agent was already told the same instructions.

```mermaid
flowchart TD
  Start(["Attach local context"]) --> RemovedSet["Build removed hit ids set"]
  RemovedSet --> PresentKeys["Build present manifest keys"]
  PresentKeys --> FilterHits["Filter local hits"]
  FilterHits --> AnyAdded{"Any added?"}
  AnyAdded -->|No| ReturnOriginal["Return original package unchanged"]
  AnyAdded -->|Yes| BuildLocal["Build local context manifest"]
  BuildLocal --> MergeEntries["Merge entries and cap at 500"]
  MergeEntries --> UpdateBytes["Update approxBytes"]
  UpdateBytes --> ReturnMerged["Return merged package"]
```

**Diagram sources**
- [session-start.ts:110-170](file://packages/context-core/src/session-start.ts#L110-L170)

**Section sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)

### Local Index Retrieval
The local index provides code evidence behind the selected memory. Its retrieval pipeline:
1. Parses the user prompt into tokens.
2. Determines whether the query looks like a file path.
3. Searches exact paths, symbols, name matches, and full-text search.
4. Ranks candidates according to a fixed reason order.
5. Generates bounded excerpts around matched lines.
6. Caps hits at 50 and excerpts at 2,000 characters.
7. Applies a 16,000-byte budget and reports dropped hits.

The store is backed by SQLite with:
- Indexed files table.
- Chunked text table.
- Contentless FTS virtual table.
- Symbol index table.
- Schema versioning that drops and rebuilds on mismatch.

```mermaid
flowchart TD
  Query(["User prompt"]) --> Tokenize["Tokenize and sanitize"]
  Tokenize --> PathCheck{"Path-shaped query?"}
  PathCheck -->|Yes| ExactPath["Exact path match"]
  PathCheck -->|No| SymbolMatch["Symbol match"]
  ExactPath --> NameMatch["Name match"]
  SymbolMatch --> NameMatch
  NameMatch --> FTS["Full-text search"]
  FTS --> Rank["Rank by reason, score, path, id"]
  Rank --> Excerpt["Generate bounded excerpt"]
  Excerpt --> Budget["Apply 16KB excerpt budget"]
  Budget --> Result(["Hits and dropped count"])
```

**Diagram sources**
- [search.ts:54-200](file://packages/index-core/src/search.ts#L54-L200)
- [context.ts:36-62](file://packages/index-core/src/context.ts#L36-L62)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

**Section sources**
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [search.ts:54-200](file://packages/index-core/src/search.ts#L54-L200)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

### REST API for Context Operations
The API exposes memory operations and an agent-start endpoint.

| Endpoint | Method | Purpose | Request body | Response |
|---|---:|---|---|---|
| `/v1/workspaces/:id/memory` | GET | List approved memories for a session | None | Array of memory items |
| `/v1/workspaces/:id/memory` | POST | Propose a new memory | Proposal fields | Created memory item |
| `/v1/workspaces/:id/memory/agent-start` | POST | Build agent start memory package | Session, lane, prompt, freshness, optional removals | Agent start memory package |
| `/v1/workspaces/:id/memory/:memoryId/decision` | POST | Approve, reject, or archive a memory | Decision and reason code | Updated memory item |
| `/v1/workspaces/:id/memory/:memoryId/refresh` | POST | Refresh a memory by replacing another | New memory id and supersedes id | New memory item |

The agent-start request accepts:
- `sessionId`
- `laneId`
- `userPrompt`
- Optional `sessionGoal`
- `freshness` results computed by the client
- Optional `removedMemoryIds`

The response contains:
- Rendered instructions
- Approved memory manifest
- Context manifest
- Prompt hash
- Excluded entries

Authorization and workspace scoping use PostgreSQL row-level security via session settings:
- `codehaven.workspace_id`
- `codehaven.user_id`
- `codehaven.invitation_token_hash`

These settings are applied transactionally to avoid connection reuse leaks and ensure fail-closed access control.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Router as "HTTP Router"
  participant Auth as "Authentication"
  participant Memory as "Memory Service"
  participant DB as "PostgreSQL"

  Client->>Router: POST /v1/workspaces/:id/memory/agent-start
  Router->>Auth: Validate token and workspace
  Auth-->>Router: Actor and workspace
  Router->>Memory: agentStart(input)
  Memory->>DB: Load memories and projections
  DB-->>Memory: Approved items and events
  Memory-->>Router: Agent start memory package
  Router-->>Client: 200 JSON package
```

**Diagram sources**
- [server.ts:4145-4183](file://apps/api/src/server.ts#L4145-L4183)
- [server.ts:2511-2544](file://apps/api/src/server.ts#L2511-L2544)
- [postgres-context.ts:15-115](file://apps/api/src/adapters/postgres-context.ts#L15-L115)

**Section sources**
- [server.ts:4145-4183](file://apps/api/src/server.ts#L4145-L4183)
- [server.ts:4260-4276](file://apps/api/src/server.ts#L4260-L4276)
- [collaboration-memory.ts:150-200](file://apps/api/src/collaboration-memory.ts#L150-L200)
- [postgres-context.ts:15-115](file://apps/api/src/adapters/postgres-context.ts#L15-L115)

### VS Code Extension Integration
The desktop extension implements the agent start flow that powers the context panel:

1. Retrieve approved memories from the server.
2. Parse and validate memory items.
3. Compute anchor freshness against the local workspace state.
4. Call the server’s agent-start endpoint with freshness and user exclusions.
5. Search the local index with the same user prompt.
6. Attach local hits to the server package.
7. Build a preview from the merged package.
8. Return both the preview and the final package.

Failure handling is explicit:
- Unauthorized, forbidden, or not found becomes `refused`.
- Unavailable or rate-limited becomes `unavailable`.
- Other API failures become `malformed`.

The extension does not throw domain errors; it returns typed failure kinds and messages suitable for UI presentation.

```mermaid
sequenceDiagram
  participant Panel as "Context Panel"
  participant Flow as "runAgentStart"
  participant Client as "ApiClient"
  participant Resolver as "Anchor Freshness Resolver"
  participant Index as "Local Index"
  participant ContextCore as "Context Core"

  Panel->>Flow: Provide workspace, sessionId, laneId, prompt, workspace state, index
  Flow->>Client: GET /v1/workspaces/:id/memory
  Client-->>Flow: Memories
  Flow->>Resolver: Resolve freshness for anchors
  Resolver-->>Flow: Freshness results
  Flow->>Client: POST /v1/workspaces/:id/memory/agent-start
  Client-->>Flow: Agent start package
  Flow->>Index: hitsFor(userPrompt)
  Index-->>Flow: Hits and dropped count
  Flow->>ContextCore: attachLocalContext(package, hits)
  Flow->>ContextCore: previewFromPackage(merged, hits)
  Flow-->>Panel: Preview and final package
```

**Diagram sources**
- [agent-start.ts:120-218](file://apps/desktop-extension/src/session/agent-start.ts#L120-L218)

**Section sources**
- [agent-start.ts:1-218](file://apps/desktop-extension/src/session/agent-start.ts#L1-L218)

## Dependency Analysis
The components have clear ownership boundaries:

| Component | Depends On | Owned By |
|---|---|---|
| Memory selection | Contracts types, freshness results | Context core |
| Manifest building | Contracts types | Context core |
| Preview model | Context core selection, manifest utilities | Context core |
| Agent start package | Context core selection, preview, manifest | Context core |
| Local index search | Contracts schema, index store | Index core |
| Index store | SQLite chunks, FTS, symbols | Index core |
| API routes | Collaboration memory service, authentication | API server |
| Collaboration memory service | Context core, memory projection, membership policy | API server |
| Extension agent start flow | API client, index interface, context core | Desktop extension |

```mermaid
graph LR
  Contracts["contracts/schemas.ts"] --> ContextCore["context-core"]
  Contracts --> IndexCore["index-core"]
  MemoryCore["memory-core freshness"] --> ContextCore
  ContextCore --> API["api collaboration-memory.ts"]
  IndexCore --> Extension["desktop-extension agent-start.ts"]
  API --> Extension
  ContextCore --> Extension
```

**Diagram sources**
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)
- [context-core index.ts:1-27](file://packages/context-core/src/index.ts#L1-L27)
- [agent-start.ts:1-40](file://apps/desktop-extension/src/session/agent-start.ts#L1-L40)
- [collaboration-memory.ts:1-30](file://apps/api/src/collaboration-memory.ts#L1-L30)

Potential coupling risks:
- The preview model must not reselect memory if it is supposed to represent the server’s chosen package.
- The local merge must not change the prompt hash.
- The index budget and the memory budget are separate and must stay independent.
- The API must not accept private-scope memories for workspace storage.

**Section sources**
- [context-preview.ts:130-201](file://packages/context-core/src/context-preview.ts#L130-L201)
- [session-start.ts:110-170](file://packages/context-core/src/session-start.ts#L110-L170)
- [context.ts:1-62](file://packages/index-core/src/context.ts#L1-L62)
- [collaboration-memory.ts:1-60](file://apps/api/src/collaboration-memory.ts#L1-L60)

## Performance Considerations
Optimization guidance based on implementation behavior:

| Area | Current Behavior | Tuning Guidance |
|---|---|---|
| Memory selection | O(n) scan, stable sort by fixed comparator | Keep item lists small; rely on server-side projection rather than client-side filtering. |
| Anchor overlap | Word extraction and set lookup per anchor | Prefer precise prompts with meaningful identifiers; avoid overly generic queries. |
| Memory prompt budget | Hard caps of 50 items and 32 KB | Treat exceeded items as `over_budget`; review exclusions before increasing limits. |
| Local index search | Capped at 50 hits | Tune `limit` only when necessary; prefer focused prompts. |
| Local excerpt budget | 16 KB hard budget | Large files may cause many dropped hits; show the dropped count to the user. |
| Context manifest | Capped at 500 entries | Avoid attaching duplicate hit ranges; deduplication is already implemented. |
| Index store | SQLite with contentless FTS | Accept cache rebuilds on schema mismatch; do not treat index loss as data loss. |
| Prompt hash | Deterministic SHA-256 of rendered instructions | Do not alter rendering after hashing; keep preview and package consistent. |

Recommendations:
- Use the same user prompt for both memory selection and local index search to keep alignment predictable.
- Prefer session goals and plan summaries to narrow memory scope rather than broadening index search.
- Surface dropped hits and excluded memory in the UI so users understand missing context.
- Avoid inflating budgets solely to reduce dropped hits; larger budgets increase prompt cost and risk.
- Cache freshness results per anchor path and content hash when possible, since freshness is client-owned.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| No memory appears in the agent prompt | All items are stale, rejected, archived, superseded, proposed, or denied by scope policy | Check exclusion reasons; approve valid memories and refresh stale anchors. |
| Preview shows memory but agent receives fewer items | Client preview builder selected differently from server package | Use `previewFromPackage` for server packages; do not rebuild selection on the client. |
| Local code excerpts appear in preview but not in agent prompt | Design boundary between reviewed prompt and local evidence | This is expected; excerpts stay local. |
| Many local hits are dropped | Excerpts exceed 16 KB or total hits exceed 50 | Narrow the prompt, remove irrelevant hits, or adjust index budget carefully. |
| Agent start fails with `refused` | Unauthorized, forbidden, or not found | Verify credentials, workspace membership, and session lane permissions. |
| Agent start fails with `unavailable` | Service unavailable or rate-limited | Retry later with backoff. |
| Agent start fails with `malformed` | Unexpected server response shape | Inspect API response and contract parsing logic. |
| Prompt hash changes unexpectedly | Rendered instructions changed or preview rebuilt instead of attached | Keep rendering deterministic and preserve server-computed hash. |
| Anchors marked stale even though file exists | Anchor freshness could not confirm current checkout state | Update workspace state and rerun freshness resolution. |

**Section sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [context-preview.ts:130-201](file://packages/context-core/src/context-preview.ts#L130-L201)
- [agent-start.ts:80-119](file://apps/desktop-extension/src/session/agent-start.ts#L80-L119)
- [context.ts:36-62](file://packages/index-core/src/context.ts#L36-L62)

## Conclusion
CodeHaven’s context selection system is deliberately divided between server-owned memory and client-owned workspace state. Memory is curated through scope, status, freshness, and policy. Local code is represented as searchable, bounded evidence that stays out of the agent’s reviewed prompt but remains available to users in the preview.

The most important design properties are:
- Deterministic ranking and filtering.
- Strict memory and index budgets.
- Clear separation between reviewed prompt and local evidence.
- Preview consistency with the actual agent package.
- Explicit failure kinds for client UX.
- Safe PostgreSQL tenant scoping.

When extending the system, preserve these boundaries: never let local excerpts bypass review, never rebuild the server package on the client, and always expose exclusion and drop counts so users can understand what did and did not reach the agent.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### API Contract Summary
| Field | Type | Constraint |
|---|---|---|
| `indexHit.id` | string | 1–128 characters |
| `indexHit.path` | repository-relative path | Valid repo path |
| `indexHit.startLine` | integer | Positive |
| `indexHit.endLine` | integer | Positive |
| `indexHit.contentHash` | hex string | 64-character SHA-256 format |
| `indexHit.reason` | enum | `exact_path`, `name_match`, `fts`, `symbol`, `recent_session` |
| `indexHit.excerpt` | string | Up to 2,000 characters |
| `contextManifest.entries` | array | Up to 500 entries |
| `contextManifest.approxBytes` | integer | Nonnegative |

**Section sources**
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)

### Configuration Options Summary
| Option | Default | Meaning |
|---|---:|---|
| `memoryPolicy.maxItems` | 50 | Maximum memory items in prompt |
| `memoryPolicy.maxBytes` | 32,000 | Maximum memory bytes in prompt |
| `memoryPolicy.scopePolicy` | Required | Role-based read/proposal/approval/archive policy |
| `localContextOptions.limit` | 50 | Maximum index hits returned |
| `localContextOptions.maxBytes` | 16,000 | Maximum index excerpt bytes |
| `searchOptions.limit` | 50 | Maximum search candidates before budget |
| `contextManifestSchema.entries` | 500 | Maximum manifest entries |

**Section sources**
- [memory-context.ts:13-24](file://packages/context-core/src/memory-context.ts#L13-L24)
- [memory-context.ts:55-77](file://packages/context-core/src/memory-context.ts#L55-L77)
- [context.ts:36-62](file://packages/index-core/src/context.ts#L36-L62)
- [schemas.ts:60-92](file://packages/contracts/src/schemas.ts#L60-L92)