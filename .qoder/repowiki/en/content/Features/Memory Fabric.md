# Memory Fabric

<cite>
**Referenced Files in This Document **
- [shared-memory-fabric.md](file://docs/architecture/shared-memory-fabric.md)
- [memory-threat-model.md](file://docs/architecture/memory-threat-model.md)
- [memory-coordination-integration.md](file://docs/architecture/memory-coordination-integration.md)
- [index.ts](file://packages/memory-core/src/index.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [claims.ts](file://packages/memory-core/src/claims.ts)
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [export.ts](file://packages/memory-core/src/export.ts)
- [import-mempalace.ts](file://packages/memory-core/src/import-mempalace.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [memory-fabric.ts](file://apps/api/src/adapters/memory-fabric.ts)
- [postgres-memory-fabric.ts](file://apps/api/src/adapters/postgres-memory-fabric.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [server.ts](file://apps/api/src/server.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [context-preview.ts](file://apps/desktop-extension/src/session/context-preview.ts)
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
CodeHaven's memory fabric is a pure-domain system for persistent collaborative knowledge. It turns user or agent contributions into durable, reviewable memory items whose relationships are modeled as claims and projected into a graph. Memories can carry anchors to repository files, symbols, commits, tests, or sessions so that freshness can be checked against the local workspace. Conflicts between competing claims are detected deterministically, remain queryable, and are resolved by recording which side was accepted rather than deleting evidence.

At this stage, the core model, projection, conflict detection, freshness checking, import/export, and context packaging exist. Network persistence, authorization enforcement at the wire, and two-user synchronization are deferred behind later checkpoints.

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

## Project Structure
The memory fabric spans three layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Contracts | Record shapes, vocabularies, validation rules, and type exports | `packages/contracts/src/memory.ts` |
| Memory core | Event-sourced projection, conflict detection, graph projection, freshness, IDs, export/import | `packages/memory-core/src/*` |
| API integration | Collaboration service, ports, in-memory adapter, Postgres adapter, HTTP routes | `apps/api/src/collaboration-memory.ts`, `ports.ts`, `adapters/*`, `server.ts` |
| VS Code extension | Context preview presentation for browsing included and excluded memories | `apps/desktop-extension/src/session/context-preview.ts` |

```mermaid
graph TB
  subgraph "Contracts"
    contracts["memory.ts"]
  end

  subgraph "Memory Core"
    replay["replay.ts"]
    conflicts["conflicts.ts"]
    claims["claims.ts"]
    freshness["freshness.ts"]
    graph["graph-projector.ts"]
    ids["ids.ts"]
    index_barrel["index.ts"]
  end

  subgraph "API"
    collaboration["collaboration-memory.ts"]
    ports["ports.ts"]
    mem_adapter["memory-fabric.ts"]
    pg_adapter["postgres-memory-fabric.ts"]
    server["server.ts"]
  end

  subgraph "VS Code Extension"
    preview["context-preview.ts"]
  end

  contracts --> replay
  contracts --> collaboration
  claims --> conflicts
  claims --> graph
  ids --> graph
  replay --> collaboration
  freshness --> collaboration
  ports --> collaboration
  collaboration --> mem_adapter
  collaboration --> pg_adapter
  server --> collaboration
  preview --> collaboration
```

**Diagram sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [collaboration-memory.ts:1-493](file://apps/api/src/collaboration-memory.ts#L1-L493)
- [server.ts:1266-1282](file://apps/api/src/server.ts#L1266-L1282)
- [context-preview.ts:18-277](file://apps/desktop-extension/src/session/context-preview.ts#L18-L277)

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)
- [memory-coordination-integration.md:1-107](file://docs/architecture/memory-coordination-integration.md#L1-L107)

## Core Components
The fabric is built around five concepts:

1. **Memory item**: The reviewable unit containing scope, kind, statement, confidence, author, source references, anchors, status, timestamps, optional supersedes reference, and optional conflict set identifier.
2. **Claim**: A typed triple (subject entity, predicate relation, object entity or code). Claims are stored records with identity, confidence, temporal validity, lifecycle status, and source provenance.
3. **Anchor**: Evidence linking an item to a file path plus content hash, symbol, commit, test result, or session. Anchors enable freshness checks but do not carry source text.
4. **Event log**: Append-only events describing proposed/approved/edited/refreshed content and transition states such as rejected, superseded, stale, archived, and conflict changes.
5. **Projection**: Deterministic state rebuilt from events into items, claims, entities, edges, and conflict sets.

The package barrel re-exports the public surface while keeping internal helpers like manifest anchor types and byte approximation utilities private.

**Section sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Architecture Overview
The memory fabric uses event sourcing. Clients propose memories; the collaboration service validates membership and role policy, then asks the storage port to append a draft event. The store applies it through the same pure projection used for reads. On success, the service returns the materialized item.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Server as "server.ts"
  participant Service as "collaboration-memory.ts"
  participant Store as "MemoryPort"
  participant Projection as "createMemoryProjection"
  participant Graph as "graph-projector.ts"

  Client->>Server: POST /{workspaceId}/memory
  Server->>Service: propose(...)
  Service->>Store: append(draft)
  Store->>Projection: replay events
  Projection->>Graph: projectGraph(claims, items)
  Graph-->>Projection: {entities, edges}
  Projection-->>Store: snapshot
  Store-->>Service: append result
  Service-->>Server: approved MemoryItem
  Server-->>Client: 200 MemoryItem
```

**Diagram sources**
- [server.ts:1266-1282](file://apps/api/src/server.ts#L1266-L1282)
- [collaboration-memory.ts:223-326](file://apps/api/src/collaboration-memory.ts#L223-L326)
- [replay.ts:384-501](file://packages/memory-core/src/replay.ts#L384-L501)
- [graph-projector.ts:45-136](file://packages/memory-core/src/graph-projector.ts#L45-L136)

### Current Integration State
The memory fabric is fully implemented as pure domain logic: contracts, projection, freshness, conflict detection, graph projection, MemPalace import, export, and context packaging. Production persistence, authenticated ingestion, and cross-system synchronization are deferred. The coordination seam exists as a resource kind and event schemas, but automatic wiring between memory events and parallel-change intents is not yet implemented.

**Section sources**
- [shared-memory-fabric.md:133-184](file://docs/architecture/shared-memory-fabric.md#L133-L184)
- [memory-coordination-integration.md:1-107](file://docs/architecture/memory-coordination-integration.md#L1-L107)

## Detailed Component Analysis

### Anchor Model
An anchor identifies evidence without carrying it. Five kinds are supported:

| Kind | Required fields | Purpose |
|---|---|---|
| `file` | `path`, `contentHash` | Detect file drift by comparing the observed working-tree hash with the stored hash |
| `symbol` | `path`, `symbol`, `contentHash` | Tie a memory to a specific symbol definition |
| `commit` | `commit` | Freeze the memory to a known Git commit |
| `test` | `testId`, `resultCode` | Record a test-based assertion when test results are available |
| `session` | `sessionId` | Mark a memory scoped to a particular session |

Validation enforces:
- Repository-relative paths for file and symbol anchors.
- 64-hex lowercase content hashes for file and symbol anchors.
- 40-hex lowercase commit identifiers.
- Bounded statements, claim counts, source refs, anchors, and entity names.
- Secret screening on free-text fields and related identifiers.

Creation follows the proposal schema: clients propose claims, anchors, and source references, but cannot assign the memory id. The service assigns event identity and sequence, and the projection materializes the final item.

Retrieval patterns include:
- Listing approved or refreshed items visible to the caller.
- Building the agent-start package filtered by policy and freshness.
- Exporting only approved/refreshed items with their claims and mentioned entities.
- Reading anchors from the materialized projection or Postgres `memory_anchors` table.

```mermaid
flowchart TD
  Start(["Create or retrieve memory"]) --> Validate["Validate scope, statement, anchors, claims"]
  Validate --> AnchorType{"Anchor kind?"}
  AnchorType -->|file| CheckPath["Reject absolute, traversing, backslash, NUL paths"]
  AnchorType -->|symbol| CheckSymbol["Validate symbol and content hash"]
  AnchorType -->|commit| CheckCommit["Validate 40-hex commit"]
  AnchorType -->|test| CheckTest["Validate test id and result"]
  AnchorType -->|session| CheckSession["Validate session id"]
  CheckPath --> Proposal["Propose through collaboration service"]
  CheckSymbol --> Proposal
  CheckCommit --> Proposal
  CheckTest --> Proposal
  CheckSession --> Proposal
  Proposal --> Projection["Rebuild projection from event log"]
  Projection --> Retrieve["List, agent-start, export, or read anchors"]
```

**Diagram sources**
- [memory.ts:260-430](file://packages/contracts/src/memory.ts#L260-L430)
- [collaboration-memory.ts:223-326](file://apps/api/src/collaboration-memory.ts#L223-L326)
- [replay.ts:201-326](file://packages/memory-core/src/replay.ts#L201-L326)

**Section sources**
- [memory.ts:260-430](file://packages/contracts/src/memory.ts#L260-L430)
- [shared-memory-fabric.md:12-44](file://docs/architecture/shared-memory-fabric.md#L12-L44)

### Metadata Management and Lifecycle
A memory item carries:
- Identity and schema version.
- Optional workspace and session identifiers tied to scope.
- Scope, kind, statement, confidence, author, proposer, source references, anchors.
- Status: `proposed`, `approved`, `possibly_stale`, `stale`, `refreshed`, `superseded`, `rejected`, `archived`.
- Temporal range (`validFrom`, `validTo`) where valid.
- Conflict set identifier after a conflict is opened.
- Supersedes reference when replacing another memory.
- Creation and update timestamps.

Lifecycle transitions are driven by events:
- Content events: `memory.proposed`, `memory.approved`, `memory.edited`, `memory.refreshed`.
- Transition events: `memory.rejected`, `memory.superseded`, `memory.possibly_stale`, `memory.stale_confirmed`, `memory.archived`, `memory.conflict_opened`, `memory.conflict_resolved`.
- Cursor acknowledgment is consumed for ordering but does not mutate memory state.

Refresh creates a new item and marks the predecessor's claims stale and its status stale. Approval requires a human or system actor. Settling reads the last content event and resends its payload so derived claims stay consistent with the proposal.

```mermaid
stateDiagram-v2
  [*] --> Proposed : "memory.proposed"
  Proposed --> Approved : "memory.approved"
  Proposed --> Rejected : "memory.rejected"
  Proposed --> Archived : "memory.archived"
  Proposed --> PossiblyStale : "memory.possibly_stale"
  Proposed --> Stale : "memory.stale_confirmed"
  Approved --> Refreshed : "memory.refreshed"
  Refreshed --> Stale : "predecessor marked stale"
  Approved --> Superseded : "memory.superseded"
  Approved --> Archived : "memory.archived"
  Approved --> PossiblyStale : "memory.possibly_stale"
  Approved --> Stale : "memory.stale_confirmed"
  Rejected --> Archived : "memory.archived"
  Superseded --> Archived : "memory.archived"
```

**Diagram sources**
- [replay.ts:201-384](file://packages/memory-core/src/replay.ts#L201-L384)
- [memory.ts:430-554](file://packages/contracts/src/memory.ts#L430-L554)

**Section sources**
- [replay.ts:201-501](file://packages/memory-core/src/replay.ts#L201-L501)
- [memory.ts:430-554](file://packages/contracts/src/memory.ts#L430-L554)

### Graph Projection System
Claims are normalized into canonical tuples and grouped by subject, predicate, and object. Each group becomes one edge; subjects and objects become entities. Edge properties include deterministic identity, confidence (maximum backing claim), provenance (`confirmed` only when every backing claim belongs to a settled item), current status, claim identifiers, memory identifiers, and optional validity window.

The projector does not persist edges. Every snapshot recomputes them from claims and items, preventing projection drift. Sorting is explicit and deterministic across entities and edges.

```mermaid
classDiagram
  class MemoryClaim {
    +string id
    +string memoryId
    +entityRef subject
    +relation predicate
    +entityRefOrCode object
    +number confidence
    +string validFrom
    +string validTo
    +status status
    +sourceRef[] sourceRefs
  }

  class MemoryEntity {
    +string id
    +entityKind kind
    +string name
    +string label
  }

  class MemoryGraphEdge {
    +string id
    +string from
    +relation relation
    +string to
    +string[] claimIds
    +string[] memoryIds
    +number confidence
    +provenance provenance
    +boolean current
    +string validFrom
    +string validTo
  }

  MemoryClaim --> MemoryEntity : "subject and object"
  MemoryGraphEdge --> MemoryClaim : "backed by"
  MemoryGraphEdge --> MemoryEntity : "from/to"
```

**Diagram sources**
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [memory.ts:310-380](file://packages/contracts/src/memory.ts#L310-L380)

**Section sources**
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)
- [memory-threat-model.md:108-158](file://docs/architecture/memory-threat-model.md#L108-L158)

### Conflict Detection and Resolution
Conflict detection groups active claims by normalized subject and predicate. If two active claims assert different objects, they form a competing group. Each group produces a deterministically identified conflict set listing all competing memory ids in sorted order.

Key properties:
- Competing claims are never overwritten.
- Both sides remain queryable.
- Opening a conflict stamps the conflict set identifier on each involved item.
- Resolving a conflict records the accepted memory id instead of deleting the other.
- Superseding and staleness propagate through claim statuses.

```mermaid
flowchart TD
  Start(["Detect conflicts"]) --> GroupClaims["Group active claims by subject|predicate"]
  GroupClaims --> HasObjects{"More than one distinct object?"}
  HasObjects -->|No| NoConflict["No conflict"]
  HasObjects -->|Yes| BuildSet["Build conflict set with deterministic id"]
  BuildSet --> StampItem["Stamp conflictSetId on involved items"]
  StampItem --> Emit["Emit memory.conflict_opened"]
  Emit --> End(["Conflicting memories coexist"])

  NoConflict --> End
```

**Diagram sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [replay.ts:326-384](file://packages/memory-core/src/replay.ts#L326-L384)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [memory-threat-model.md:84-107](file://docs/architecture/memory-threat-model.md#L84-L107)

### Freshness and Anchor Resolution
Freshness evaluates whether a memory's anchors still match the local workspace. The resolver takes `LocalWorkspaceState`: head commit, optional base commit, file hashes, optional symbol hashes, and changed paths. It performs no filesystem or Git operations.

Verdicts:
- `fresh`: anchor matches observed state.
- `unresolvable`: anchor cannot be checked (missing path/symbol, unavailable index, test anchor).
- `possibly_stale`: weak signal of drift (base-commit mismatch, moved file, unknown symbol).
- `stale`: strong signal of drift (hash mismatch, changed symbol, wrong commit).

For a memory with multiple anchors, the worst state wins using the fixed order `fresh < unresolvable < possibly_stale < stale`. Reasons are deduplicated machine codes. Selection excludes anchored memories with no freshness result, treating them as stale.

```mermaid
flowchart TD
  Start(["Resolve anchors"]) --> HasAnchors{"Has anchors?"}
  HasAnchors -->|No| FreshNoAnchors["fresh, reason: no_anchors"]
  HasAnchors -->|Yes| Iterate["Iterate anchors"]
  Iterate --> File{"kind == file?"}
  File -->|Yes| CompareFile["Compare path hash"]
  CompareFile --> FileMatch{"Hash matches?"}
  FileMatch -->|Yes| Fresh["fresh"]
  FileMatch -->|No| Stale["stale, file_hash_changed"]
  File -->|Unknown path| Missing["unresolvable or possibly_stale"]
  Iterate --> Symbol{"kind == symbol?"}
  Symbol -->|Yes| SymbolCheck["Check file hash, then symbol hash"]
  SymbolCheck --> SymbolFresh["fresh if both match"]
  SymbolCheck --> SymbolStale["stale or possibly_stale"]
  Iterate --> Commit{"kind == commit?"}
  Commit -->|Yes| CommitCheck["Compare head/base/wrong"]
  CommitCheck --> CommitFresh["fresh or possibly_stale or stale"]
  Iterate --> Test{"kind == test?"}
  Test -->|Yes| Unresolvable["unresolvable, index_unavailable"]
  Iterate --> Session{"kind == session?"}
  Session -->|Yes| FreshSession["fresh"]
  FreshNoAnchors --> Aggregate["Aggregate worst state and reasons"]
  Fresh --> Aggregate
  Stale --> Aggregate
  Missing --> Aggregate
  SymbolFresh --> Aggregate
  SymbolStale --> Aggregate
  CommitFresh --> Aggregate
  Unresolvable --> Aggregate
  FreshSession --> Aggregate
  Aggregate --> Result(["FreshnessResult"])
```

**Diagram sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory-threat-model.md:56-83](file://docs/architecture/memory-threat-model.md#L56-L83)

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory-threat-model.md:56-83](file://docs/architecture/memory-threat-model.md#L56-L83)

### REST API Surface
The server exposes workspace-scoped memory endpoints. When memory ports are configured, requests reach the collaboration service; otherwise they return unsupported.

| Endpoint | Method | Purpose | Request body | Response |
|---|---|---|---|---|
| `/api/{workspaceId}/memory` | `POST` | Propose a memory | `memoryId`, `scope`, `kind`, `statement`, `claims`, `anchors`, `sourceRefs`, `confidence`, `reasonCode`, optional `sessionId` | Approved or refreshed memory item, or rejection |
| `/api/{workspaceId}/memory/{memoryId}/decision` | `POST` | Approve, reject, or archive | `decision`, `reasonCode` | Updated memory item, or rejection |
| `/api/{workspaceId}/memory/{memoryId}/refresh` | `POST` | Replace an existing memory | Same content shape plus `supersedesMemoryId` | New refreshed memory item, or rejection |
| `/api/{workspaceId}/memory/agent-start` | `POST` | Build the agent-start memory package | `sessionId`, `laneId`, `userPrompt`, optional `sessionGoal`, `freshness`, bounded `removedMemoryIds` | Agent start memory package |
| `/api/{workspaceId}/events` | `GET` | Read raw events | None | Event stream |

Authorization and policy:
- Private scopes are invalid at the collaboration service because the shared store would publish them.
- Proposing requires `canPropose`; approving, rejecting, archiving, and refreshing require approval authority over the target item.
- Listing filters by `canRead` and optional session scope.
- The agent-start endpoint rebuilds the projection, applies the real role-aware policy, and builds the context package.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Routes as "server.ts"
  participant Service as "collaboration-memory.ts"
  participant Policy as "role memory policy"
  participant Port as "MemoryPort"

  Client->>Routes: POST /{workspaceId}/memory
  Routes->>Service: propose(parsed)
  Service->>Policy: canPropose(actor, scope)
  Policy-->>Service: permitted or denied
  Service->>Port: append(proposal draft)
  Port-->>Service: append result
  Service-->>Routes: MemoryItem
  Routes-->>Client: 200 or error

  Client->>Routes: POST /{workspaceId}/memory/{id}/decision
  Routes->>Service: settle(decision)
  Service->>Policy: canApprove or canArchive
  Policy-->>Service: permitted or denied
  Service->>Port: append(settlement draft)
  Port-->>Service: updated MemoryItem
  Service-->>Routes: MemoryItem
  Routes-->>Client: 200 or error
```

**Diagram sources**
- [server.ts:1266-1282](file://apps/api/src/server.ts#L1266-L1282)
- [server.ts:947-1020](file://apps/api/src/server.ts#L947-L1020)
- [collaboration-memory.ts:223-493](file://apps/api/src/collaboration-memory.ts#L223-L493)

**Section sources**
- [server.ts:1266-1282](file://apps/api/src/server.ts#L1266-L1282)
- [server.ts:947-1020](file://apps/api/src/server.ts#L947-L1020)
- [collaboration-memory.ts:223-493](file://apps/api/src/collaboration-memory.ts#L223-L493)

### VS Code Extension Integration
The desktop extension does not implement its own memory store. It consumes the server’s context preview and presents:
- Included memory rows showing statement labels, scope, kind, confidence, and anchors.
- Local index hits.
- Excluded entries with human-readable reasons such as not approved, stale, scope denied, rejected, archived, superseded, over budget, or redaction required.

The preview separates memory bytes and index bytes because they belong to separate budgets. Removal actions apply only to the caller’s own memory rows and local index hits; excluded rows represent server decisions and cannot be toggled by the client.

```mermaid
flowchart TD
  Fetch["Fetch context preview from server"] --> Separate["Separate included and excluded entries"]
  Separate --> MemoryRows["Render memory rows"]
  Separate --> IndexRows["Render index rows"]
  Separate --> ExcludedRows["Render excluded reasons"]
  MemoryRows --> UserAction["User may remove their own memories"]
  IndexRows --> UserAction
  ExcludedRows --> ReadOnly["Excluded list is read-only"]
  UserAction --> UpdatePreview["Update removed ids and refresh"]
```

**Diagram sources**
- [context-preview.ts:18-277](file://apps/desktop-extension/src/session/context-preview.ts#L18-L277)

**Section sources**
- [context-preview.ts:18-277](file://apps/desktop-extension/src/session/context-preview.ts#L18-L277)

## Dependency Analysis
The dependency direction is intentionally narrow:

```mermaid
graph LR
  contracts["@codehaven/contracts"] --> memory_core["@codehaven/memory-core"]
  contracts --> api_collab["apps/api collaboration-memory.ts"]
  memory_core --> api_collab
  api_collab --> api_ports["apps/api ports.ts"]
  api_collab --> api_mem_adapter["apps/api adapters/memory-fabric.ts"]
  api_collab --> api_pg_adapter["apps/api adapters/postgres-memory-fabric.ts"]
  server_routes["apps/api server.ts"] --> api_collab
  vscode_preview["apps/desktop-extension context-preview.ts"] --> api_collab
```

**Diagram sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [collaboration-memory.ts:1-493](file://apps/api/src/collaboration-memory.ts#L1-L493)
- [server.ts:54-58](file://apps/api/src/server.ts#L54-L58)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)
- [postgres-memory-fabric.ts:1-200](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L200)

### Coupling and Cohesion
- Contracts define the immutable boundary. All downstream packages depend on validated shapes rather than duplicating vocabulary.
- Memory core is cohesive around pure domain logic: projection, conflict detection, graph projection, freshness, IDs, and import/export.
- The collaboration service owns workflow orchestration and authorization seams but delegates storage to `MemoryPort`.
- Adapters share behavior through `appendToLog` and replay the event log into the same projection.

### External Dependencies
- `node:crypto` provides deterministic UUID generation and hashing.
- Postgres is used by the production adapter for event persistence and materialized projection tables.
- The extension depends on the server’s REST endpoints and preview model.

**Section sources**
- [shared-memory-fabric.md:1-44](file://docs/architecture/shared-memory-fabric.md#L1-L44)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)
- [postgres-memory-fabric.ts:1-200](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L200)

## Performance Considerations
- Event replay is O(n) per append because the Postgres adapter rebuilds the entire materialized projection from the workspace event log inside the appending transaction. This avoids maintaining a second incremental implementation of the projection.
- In practice, workspaces contain tens to hundreds of events, making pure arithmetic replay practical compared to a SQL reimplementation of the domain projection.
- Snapshot queries sort items, claims, entities, and edges explicitly for deterministic output.
- Graph edges are recomputed on every snapshot rather than persisted, eliminating drift cost at the expense of CPU during reads.
- Context packaging caps items and approximate bytes, excluding lowest-ranked entries deterministically and reporting exclusions rather than silently dropping them.
- Byte accounting currently counts characters rather than UTF-8 bytes, which can undercost multibyte-heavy statements.

Best practices:
- Keep statements concise; the free-text field is bounded but still contributes to prompt size.
- Prefer precise anchors so freshness resolution can prove freshness instead of returning `unresolvable`.
- Use appropriate scopes: avoid sending private data through the shared workspace store.
- Batch proposals carefully; each settlement appends another event and triggers projection updates.
- Track exclusions and reasons when building agent prompts so omitted context remains explainable.

**Section sources**
- [postgres-memory-fabric.ts:1-200](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L200)
- [memory-threat-model.md:149-158](file://docs/architecture/memory-threat-model.md#L149-L158)
- [shared-memory-fabric.md:100-132](file://docs/architecture/shared-memory-fabric.md#L100-L132)

## Troubleshooting Guide

### Common Validation Errors
| Symptom | Likely cause | Resolution |
|---|---|---|
| Statement rejected as credential | Statement matches secret pattern | Redact secrets before proposing |
| Anchor path rejected | Absolute, traversing, backslash, or NUL path | Use repository-relative POSIX path |
| Claim object rejected as prose | Entity name contains uppercase, spaces, or non-code characters | Use lowercase code-shaped entity name |
| Scope validation fails | Missing workspace or session id for shared scope, or private scope carries workspace id | Match scope to envelope identifiers |
| Approved item rejected | Author is not a user or system | Route approvals through a human or system actor |
| Settled item has no source reference | Approval/refresh requires evidence | Attach at least one source reference |
| Freshness says `unresolvable` | Missing path, missing symbol, or test anchor with unavailable index | Supply accurate workspace state or switch to stronger anchor |
| Freshness says `stale` | Hash mismatch or changed symbol | Update the memory or the underlying code |
| Conflict remains open | Competing active claims share subject/predicate with different objects | Review competing memories and resolve by accepting one |

### Authorization Failures
- Private scopes are refused by the collaboration service because they must not enter the shared workspace store.
- Viewers cannot approve workspace memory; the production policy delegates to the role-aware rule.
- Listing responses hide items the caller cannot read; absence is not proof the item does not exist.

### Event Ordering Issues
- `duplicate_event`: Idempotent replay with identical canonical JSON payload returns applied zero.
- `event_id_reuse`: Same event id with different content is rejected.
- `sequence_gap`: Expected next sequence was skipped.
- `out_of_order`: Earlier event arrived after a later one.

**Section sources**
- [memory.ts:260-554](file://packages/contracts/src/memory.ts#L260-L554)
- [replay.ts:352-430](file://packages/memory-core/src/replay.ts#L352-L430)
- [collaboration-memory.ts:223-493](file://apps/api/src/collaboration-memory.ts#L223-L493)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)

## Conclusion
CodeHaven's memory fabric models collaborative knowledge as event-sourced memories with typed claims, anchors, and deterministic projections. Its strengths are clear: strict contracts, reproducible snapshots, conflict preservation, freshness-aware anchoring, and separation of concerns between domain logic, storage adapters, and API orchestration.

The main gap is production wiring: durable event persistence, authenticated ingestion, role-aware authorization at the wire, and two-user synchronization are deferred. Until those are implemented, the fabric should be treated as a well-defined domain layer ready to be composed with identity, transport, and persistence layers rather than a complete networked service.

**Section sources**
- [shared-memory-fabric.md:133-184](file://docs/architecture/shared-memory-fabric.md#L133-L184)
- [memory-coordination-integration.md:1-107](file://docs/architecture/memory-coordination-integration.md#L1-L107)

## Appendices

### Appendix A: Public Module Surface
The memory-core barrel exposes:
- Deterministic ID derivation functions.
- Canonical claim tuple helpers.
- Conflict detection and conflict set type.
- Export function and export type.
- Anchor resolver, freshness types, and workspace state types.
- Graph entity and edge types plus graph projector.
- MemPalace importer and associated types.
- Event projection, snapshot, rejection codes, and result types.
- Workspace state collection helpers.

Internal modules such as manifest anchors, approximate byte calculation, source-kind helpers, and memory prompt sections are intentionally not exported.

**Section sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

### Appendix B: Data Model Summary
| Concept | Key attributes | Notes |
|---|---|---|
| Memory item | id, scope, kind, statement, status, confidence, author, anchors, sourceRefs, timestamps, optional supersedes/conflict metadata | Reviewable unit; strict schema |
| Claim | id, memoryId, subject, predicate, object, confidence, temporal range, status, sourceRefs | Stored record, not mutable edge |
| Anchor | kind-dependent fields | Evidence pointer, not source content |
| Event | eventId, workspaceId, sessionId?, sequence, type, schemaVersion, actorId, idempotencyKey, occurredAt, payload | Append-only, strictly sequenced |
| Conflict set | conflictSetId, workspaceId, subject, predicate, memoryIds, status, openedAt, optional acceptedMemoryId | Deterministic id per competing group |
| Entity | id, kind, name, optional label | Derived from claims |
| Edge | id, from, relation, to, claimIds, memoryIds, confidence, provenance, current, optional validity | Recomputed from claims and items |

**Section sources**
- [memory.ts:260-554](file://packages/contracts/src/memory.ts#L260-L554)
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)