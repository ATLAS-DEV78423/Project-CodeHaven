# Memory Fabric API

<cite>
**Referenced Files in This Document**
- [shared-memory-fabric.md](file://docs/architecture/shared-memory-fabric.md)
- [agent-memory-prompt.md](file://docs/architecture/agent-memory-prompt.md)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [memory-policy.ts](file://packages/contracts/src/memory-policy.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [claims.ts](file://packages/memory-core/src/claims.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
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
The memory fabric is a pure-domain system for persistent, evidence-based knowledge across agents, sessions, and workspaces. It does not implement networking, database access, or filesystem operations itself; instead, it defines typed records, event schemas, an event-sourced projection engine, freshness checks, conflict detection, and context selection. The project currently documents the in-memory implementation surface and explicitly marks backend persistence, synchronization, and bridge delivery as deferred tasks.

Key design principles are:
- Knowledge is represented as immutable items with claims, anchors, sources, scopes, and status transitions.
- Changes enter through validated events and are replayed into deterministic snapshots.
- Anchors bind memories to observable evidence such as files, symbols, commits, tests, or sessions.
- Conflicts are detected among competing active claims and recorded without silently overwriting either side.
- Context rendering selects approved, non-stale, authorized memories into a bounded agent prompt.

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)

## Project Structure
The memory fabric spans three primary layers:

| Layer | Responsibility | Representative files |
|---|---|---|
| Contracts | Typed shapes, event schemas, capability flags, and policy interfaces | `packages/contracts/src/memory.ts`, `packages/contracts/src/memory-events.ts`, `packages/contracts/src/capabilities.ts`, `packages/contracts/src/memory-policy.ts` |
| Memory core | Event replay, graph projection, freshness, conflicts, identity helpers, export/import | `packages/memory-core/src/replay.ts`, `graph-projector.ts`, `freshness.ts`, `conflicts.ts`, `claims.ts`, `ids.ts`, `index.ts` |
| Context core | Memory selection, ranking, manifest rendering, session-start package | `packages/context-core/src/memory-context.ts`, `session-start.ts`, `manifest.ts` |

```mermaid
graph TB
    subgraph "Contracts"
        M["memory.ts"]
        E["memory-events.ts"]
        C["capabilities.ts"]
        P["memory-policy.ts"]
    end

    subgraph "Memory Core"
        R["replay.ts"]
        G["graph-projector.ts"]
        F["freshness.ts"]
        K["conflicts.ts"]
        L["claims.ts"]
        I["ids.ts"]
        X["index.ts"]
    end

    subgraph "Context Core"
        MC["memory-context.ts"]
        SS["session-start.ts"]
        MF["manifest.ts"]
    end

    M --> R
    E --> R
    C --> MC
    P --> MC
    R --> G
    R --> K
    R --> L
    R --> I
    R --> X
    F --> MC
    MC --> MF
    SS --> MC
```

**Diagram sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [memory-policy.ts](file://packages/contracts/src/memory-policy.ts)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [manifest.ts](file://packages/context-core/src/manifest.ts)

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Core Components
This section summarizes the main concepts that form the memory fabric.

### Memory Items
A memory item is the reviewable unit of knowledge. It includes:
- A deterministic identifier, schema version, scope, kind, statement, status, confidence, author, proposed-by actor, source references, anchors, optional temporal range, optional supersedes reference, and timestamps.
- Scope rules enforce ownership boundaries: workspace-scoped items carry a workspace id, session-scoped items carry both workspace and session ids, and private items must not carry a workspace id.
- Settled statuses (`approved`, `superseded`, `refreshed`) require at least one source reference.
- An approved item must be authored by a user or system actor, not an agent.

### Claims
Claims are typed triples derived from memory items: subject entity, predicate relation, and object (entity or code). They have their own identifiers, confidence, validity window, status, and provenance. Claims allow multiple pieces of evidence to coexist and support historical querying.

### Anchors
Anchors bind memories to evidence without embedding source contents:
- File anchors require a repository-relative path and content hash.
- Symbol anchors add a symbol name.
- Commit anchors record the commit observed when reading the memory.
- Test anchors record test identity and result.
- Session anchors tie a memory to a session.

Paths are rejected if they are absolute, traversing, backslash-based, or contain NUL characters.

### Sources
Source references point to external evidence using kind, opaque ref id, optional content hash, and capture time. They never embed source text.

### Scopes
The five scopes define visibility:
- `agent_private`: readable only by the writing agent lane.
- `user_private`: readable only by its owner.
- `session_shared`: readable within a session.
- `workspace_shared`: readable across a workspace.
- `portable_user`: owned by a user but designed to travel with them between workspaces; treated as private in shared-event validation.

### Status Lifecycle
Statuses model proposal and settlement:
- Proposed, approved, edited, refreshed are content events.
- Rejected, superseded, possibly_stale, stale_confirmed, archived are transition events.
- Refreshed creates a successor and marks predecessor claims stale.
- Archived keeps items queryable while removing them from current views.

**Section sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)

## Architecture Overview
The fabric uses event sourcing: clients submit validated events, and the projection engine replays them into a snapshot containing items, claims, entities, edges, conflicts, and event metadata. Graph edges are computed from claims on demand rather than persisted directly.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Projection as "createMemoryProjection()"
    participant Replay as "apply / applyBatch"
    participant State as "ProjectionState"
    participant Conflict as "detectConflicts"
    participant Graph as "projectGraph"

    Client->>Projection: "apply(event)"
    Projection->>Replay: "validate idempotency, sequence, scope"
    Replay->>State: "mutate items, claims, conflicts, events"
    Replay->>Conflict: "compute conflicts for opened/resolved events"
    Replay-->>Projection: "{status, value, applied}"
    Projection->>Graph: "build entities and edges"
    Graph-->>Projection: "snapshot"
```

**Diagram sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

The projection enforces:
- Idempotent replay of identical canonical events.
- Strict sequencing with gap and out-of-order rejection.
- Private-scope rejection in shared projections.
- Deterministic snapshot ordering.

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

## Detailed Component Analysis

### Memory Anchor System
Anchors provide persistent references to information across sessions. They are part of the memory contract and are used by freshness checking and context selection.

Anchor types and behavior:
- File anchor: compares stored content hash against observed file hashes.
- Symbol anchor: compares file hash first, then symbol hash.
- Commit anchor: compares against head or base commit.
- Test anchor: always unresolvable because the resolver does not run tests.
- Session anchor: always fresh.

Freshness combines per-anchor results using a downgrade order:
- `fresh` → best.
- `unresolvable` → absence of proof.
- `possibly_stale` → some doubt.
- `stale` → known drift.

Selection treats anchored items with no freshness result as stale, and unanchored items with no result as fresh.

```mermaid
flowchart TD
    Start(["Resolve memory anchors"]) --> CheckAnchors{"Has anchors?"}
    CheckAnchars -->|No| NoAnchors["Return fresh with reason 'no_anchors'"]
    CheckAnchars -->|Yes| Iterate["Iterate anchors"]
    Iterate --> FileCheck{"File or symbol anchor?"}
    FileCheck -->|File| FileHash["Compare file content hash"]
    FileHash --> FileResult{"Hash matches?"}
    FileResult -->|Yes| Fresh["Mark fresh"]
    FileResult -->|No| Stale["Mark stale or possibly stale"]
    FileCheck -->|Symbol| SymbolHash["Compare file then symbol hash"]
    SymbolHash --> SymbolResult{"Symbol present and unchanged?"}
    SymbolResult -->|Yes| Fresh
    SymbolResult -->|No| PossiblyStale["Mark possibly stale or stale"]
    FileCheck -->|Commit| CommitCheck["Compare commit to head/base"]
    CommitCheck --> CommitResult{"Head vs base vs other"}
    CommitResult --> Fresh
    CommitResult --> PossiblyStale
    CommitResult --> Stale
    FileCheck -->|Test| Unresolvable["Unresolvable: index unavailable"]
    FileCheck -->|Session| Fresh
    Fresh --> Combine["Combine worst state and deduplicate reasons"]
    PossiblyStale --> Combine
    Stale --> Combine
    Unresolvable --> Combine
    Combine --> End(["FreshnessResult"])
```

**Diagram sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory.ts:200-554](file://packages/contracts/src/memory.ts#L200-L554)

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory.ts:200-554](file://packages/contracts/src/memory.ts#L200-L554)
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

### Memory Items, Claims, and Knowledge Graph
Items and claims together form a graph of interconnected knowledge. Claims express relations between entities such as users, agents, files, symbols, commits, decisions, and memories. Edges are projected from claims rather than persisted independently.

Key relationships:
- Each claim has a subject entity, a closed vocabulary relation, and an object that may be another entity or a bare code string.
- Multiple claims can refer to the same subject–predicate–object triple; they are grouped into deterministic edges.
- Edge provenance is `confirmed` when all backing claims come from settled items, otherwise `inferred`.
- An edge is current when at least one backing claim is active and belongs to a settled item.

```mermaid
classDiagram
    class MemoryItem {
        +id
        +schemaVersion
        +workspaceId
        +sessionId
        +scope
        +kind
        +statement
        +status
        +confidence
        +author
        +sourceRefs
        +anchors
        +validFrom
        +validTo
        +createdAt
        +updatedAt
    }

    class MemoryClaim {
        +id
        +memoryId
        +subject
        +predicate
        +object
        +confidence
        +validFrom
        +validTo
        +status
        +sourceRefs
    }

    class MemoryEntity {
        +id
        +kind
        +name
        +label
    }

    class MemoryGraphEdge {
        +id
        +from
        +relation
        +to
        +claimIds
        +memoryIds
        +confidence
        +provenance
        +current
        +validFrom
        +validTo
    }

    MemoryItem "1" --> "*" MemoryClaim : "produces"
    MemoryClaim --> MemoryEntity : "references subject"
    MemoryClaim --> MemoryEntity : "references object"
    MemoryGraphEdge --> MemoryEntity : "connects"
    MemoryGraphEdge --> MemoryClaim : "backed by"
```

**Diagram sources**
- [memory.ts:200-554](file://packages/contracts/src/memory.ts#L200-L554)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

**Section sources**
- [memory.ts:200-554](file://packages/contracts/src/memory.ts#L200-L554)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

### Memory Log and Event Sourcing
Events are the durable representation of memory changes. The event schema covers proposed, approved, rejected, edited, superseded, possibly stale, stale confirmed, refreshed, archived, conflict opened, conflict resolved, and cursor acknowledged events.

Event invariants:
- Events carry an envelope with event id, workspace id, optional session id, sequence, schema version, actor id, idempotency key, and timestamp.
- Content payloads include full item shape data; transition payloads change status and optionally link conflicts or accepted memories.
- Private scopes are rejected at the event level because the shared event log is workspace-scoped.
- Only human or system actors may settle shared memory.

```mermaid
flowchart TD
    Submit["Submit MemoryEvent"] --> ValidateEnvelope["Validate envelope and schema version"]
    ValidateEnvelope --> ValidatePayload["Validate payload by event type"]
    ValidatePayload --> RejectPrivate{"Scope is private?"}
    RejectPrivate -->|Yes| Reject["Reject: private_scope"]
    RejectPrivate -->|No| ActorCheck{"Settlement requires user/system?"}
    ActorCheck -->|No| Reject
    ActorCheck -->|Yes| Apply["Apply to projection state"]
    Apply --> Record["Record event, id, sequence"]
    Record --> Snapshot["Build deterministic snapshot"]
```

**Diagram sources**
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

**Section sources**
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

### Conflict Detection and Resolution
Conflicts arise when two active claims assert different objects for the same subject and predicate. The system detects these groups and emits conflict sets with deterministic ids based on workspace and normalized claim tuple.

Conflict properties:
- Competing memories remain in the snapshot; neither is deleted.
- Conflict open events attach a `conflictSetId` to involved items.
- Conflict resolution records an accepted memory id without removing the losing memory.
- Conflict ids are stable when additional memories join the same subject–predicate group.

```mermaid
flowchart TD
    Claims["Active claims"] --> Group["Group by subject|predicate"]
    Group --> MultiObject{"More than one object?"}
    MultiObject -->|No| NoConflict["No conflict"]
    MultiObject -->|Yes| BuildSet["Create MemoryConflictSet"]
    BuildSet --> Id["Derive deterministic conflict id"]
    Id --> Open["Mark conflict open"]
    Open --> Resolve["Resolve with accepted memory id"]
    Resolve --> History["Keep both memories as history"]
```

**Diagram sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

### Projection Engine
The projection engine computes derived views from the event log. Its public interface exposes apply, applyBatch, snapshot, eventsAfter, and rebuild.

Processing steps:
1. Canonicalize the event JSON.
2. Reject duplicate event ids with different content.
3. Enforce strict sequence numbering.
4. Reject private scopes.
5. Mutate items, claims, conflicts, events, and sequences.
6. On snapshot, clone and sort items, claims, conflicts, and compute the graph.

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Proj as "MemoryProjection"
    participant State as "ProjectionState"
    participant Snap as "snapshotOf"
    participant Graph as "projectGraph"

    Caller->>Proj: "applyBatch(events)"
    loop For each event
        Proj->>State: "applyToState(event)"
        State-->>Proj: "ok or rejected"
    end
    Proj->>Snap: "commit candidate state"
    Snap->>Graph: "projectGraph(claims, items)"
    Graph-->>Snap: "entities, edges"
    Snap-->>Proj: "sorted snapshot"
    Proj-->>Caller: "{status, value, applied}"
```

**Diagram sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

**Section sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

### Context Selection and Agent Prompt
The context layer selects relevant approved memory for an agent prompt. It applies scope policy, freshness, identity matching, ranking, and budget limits.

Selection pipeline:
1. Exclude rejected, archived, superseded, stale, possibly stale, proposed, and unauthorized items.
2. Rank eligible items by scope, kind, prompt anchor overlap, confidence, creation time, and id.
3. Add entries until 50 items or approximately 32,000 bytes are reached.
4. Render a fixed six-section prompt describing operating instructions, authority, manifest, session context, proposal format, and privacy rules.

```mermaid
flowchart TD
    Input["Memory items + freshness + options"] --> Filter["Filter by status and authorization"]
    Filter --> Rank["Rank eligible items"]
    Rank --> Budget{"Within 50 items and 32,000 bytes?"}
    Budget -->|Yes| Include["Include entry"]
    Budget -->|No| OverBudget["Exclude as over_budget"]
    Include --> Manifest["Render manifest lines"]
    OverBudget --> Manifest
    Manifest --> Prompt["Render six-section prompt"]
```

**Diagram sources**
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [manifest.ts](file://packages/context-core/src/manifest.ts)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)

**Section sources**
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [agent-memory-prompt.md:1-131](file://docs/architecture/agent-memory-prompt.md#L1-L131)

### Persistence Abstraction and Adapter Strategy
At this stage, the repository documents the in-memory projection as the local form of the durable model. Backend persistence, PostgreSQL adapters, and synchronization are marked deferred.

Current state:
- The projection is pure domain logic with no network, database, filesystem, or Git access.
- The only external dependency is deterministic hashing for identifiers.
- Deferred tasks include backend persistence, adapter delivery, two-user synchronization, and review-queue UI.
- The documentation notes that CP3’s durable event store and required tables are not yet present in the working tree.

Implication for adapters:
- Adapters should serialize validated memory events conforming to `memory-events.ts` and deliver them to a durable event store.
- Consumers reconstruct state by replaying events through `createMemoryProjection`.
- A future PostgreSQL adapter would persist event rows and expose read paths compatible with the snapshot shape.

**Section sources**
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

## Dependency Analysis
The following diagram shows how modules depend on each other.

```mermaid
graph LR
    Contracts["contracts/memory.ts"] --> Core["memory-core/replay.ts"]
    Events["contracts/memory-events.ts"] --> Core
    Capabilities["contracts/capabilities.ts"] --> Context["context-core/memory-context.ts"]
    Policy["contracts/memory-policy.ts"] --> Context
    Core --> Graph["memory-core/graph-projector.ts"]
    Core --> Conflicts["memory-core/conflicts.ts"]
    Core --> Claims["memory-core/claims.ts"]
    Core --> Ids["memory-core/ids.ts"]
    Fresh["memory-core/freshness.ts"] --> Context
    Context --> Manifest["context-core/manifest.ts"]
```

**Diagram sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [memory-policy.ts](file://packages/contracts/src/memory-policy.ts)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [manifest.ts](file://packages/context-core/src/manifest.ts)

Coupling observations:
- Contracts are foundational; both memory core and context core import their types.
- Memory core depends on contracts for shapes and on internal helpers for deterministic ids.
- Context core depends on memory core for freshness and on contracts for policy and capability types.
- The barrel in `memory-core/index.ts` deliberately re-exports only the intended public surface.

**Section sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

## Performance Considerations
The memory fabric emphasizes determinism and bounded output rather than high-throughput persistence internals, which are deferred.

Relevant characteristics:
- Snapshot construction clones maps and sorts items, claims, entities, edges, and conflicts before returning.
- Batch application builds a candidate state, applies all events, and commits only on full success.
- Graph projection iterates claims once and groups them by normalized triple keys.
- Context selection ranks eligible items and stops after 50 entries or approximately 32,000 bytes.
- Freshness checking is a pure function over provided workspace state and does not perform I/O.

Optimization recommendations for large knowledge bases:
- Prefer batch replay through `applyBatch` to reduce repeated snapshot computation.
- Cache freshness results keyed by memory id when evaluating many items.
- Avoid rebuilding the full snapshot on every read; keep a live projection and request only delta events via `eventsAfter`.
- Use deterministic ids and sorted outputs to enable stable diffs and cache invalidation.
- Keep claims focused; excessive competing triples increase conflict detection and graph grouping work.
- Limit anchor count per item to the defined maximum to avoid expensive freshness evaluation.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Validation Errors
- Credential leakage: statements, symbols, source ref ids, reasons, and entity names are screened against secret patterns.
- Invalid temporal ranges: `validTo` must be strictly after `validFrom`.
- Scope violations: workspace-scoped items require a workspace id; session-scoped items require both workspace and session ids; private items must not carry a workspace id.
- Settlement requirements: approved, superseded, and refreshed items need source references; approved items must be authored by a user or system actor.
- Event-level private scope rejection: shared event logs cannot carry private scopes.

### Sequence and Idempotency Problems
- Duplicate event id with identical canonical payload: ignored with `applied: 0`.
- Duplicate event id with different content: rejected as event id reuse.
- Gap or out-of-order sequence: rejected without mutating state.

### Freshness Diagnostics
- File missing: check whether the path exists in the observed workspace state.
- File hash changed: compare stored content hash with current file hash.
- Symbol missing or changed: verify symbol index availability and symbol hash.
- Commit mismatch: confirm head and base commits match expectations.
- Index unavailable: test anchors cannot be resolved by this resolver.

### Conflict Handling
- If two memories assert different objects for the same subject and predicate, a conflict set opens.
- Do not delete the losing memory; mark the conflict resolved with an accepted memory id.
- Use deterministic conflict ids to correlate conflicts across systems.

### Authorization Gaps
- The default in-memory policy documented in the fabric is intentionally role-blind and permissive; production authorization should use the role-aware policy from the collaboration domain.
- Context selection now requires a `scopePolicy`; the fallback denies everything to prevent accidental exposure.

**Section sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [shared-memory-fabric.md:1-184](file://docs/architecture/shared-memory-fabric.md#L1-L184)

## Conclusion
The memory fabric defines a rigorous, deterministic foundation for persistent agent knowledge. Its strength lies in clear contracts, event-sourced replay, evidence-bound anchors, explicit conflict recording, and bounded context rendering. Backend persistence and synchronization are deferred, so the current implementation should be viewed as the durable model and in-memory projection that future adapters will serialize and serve.

For practical usage:
- Build knowledge graphs by creating items with typed claims and anchors.
- Query relevant context by selecting approved, fresh, authorized items and rendering the manifest.
- Handle concurrent modifications by replaying ordered events and resolving conflicts through accepted memory ids.
- Ensure consistency by enforcing scope rules, settlement constraints, secret screening, and deterministic ids.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### Memory Operations Reference

| Operation | Contract | Implementation | Notes |
|---|---|---|---|
| Create proposal | `memoryProposalSchema` | Not implemented here; submitted as events | Must validate scope, temporal range, and bounds |
| Propose item | `memory.proposed` | `replay.ts` | Writes proposed item and claims |
| Approve item | `memory.approved` | `replay.ts` | Requires user or system actor |
| Edit item | `memory.edited` | `replay.ts` | Preserves existing author unless overridden |
| Refresh item | `memory.refreshed` | `replay.ts` | Creates successor and stales predecessor claims |
| Settle negative status | `memory.rejected`, `memory.superseded`, `memory.stale_confirmed` | `replay.ts` | Transition events update item and claim status |
| Archive item | `memory.archived` | `replay.ts` | Keeps item queryable but removes from current view |
| Detect conflicts | `conflicts.ts` | `replay.ts` | Groups active claims by subject and predicate |
| Resolve conflicts | `memory.conflict_resolved` | `replay.ts` | Records accepted memory id |
| Compute graph | `graph-projector.ts` | `replay.ts` snapshot | Entities and edges derived from claims |
| Check freshness | `freshness.ts` | `memory-context.ts` selection | Pure function over workspace state |
| Select context | `memory-context.ts` | `session-start.ts` | Applies policy, ranking, and budget |

**Section sources**
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [memory-context.ts:1-380](file://packages/context-core/src/memory-context.ts#L1-L380)
- [session-start.ts](file://packages/context-core/src/session-start.ts)