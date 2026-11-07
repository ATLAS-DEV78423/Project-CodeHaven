# Memory Core Package

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/memory-core/src/index.ts)
- [claims.ts](file://packages/memory-core/src/claims.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [export.ts](file://packages/memory-core/src/export.ts)
- [import-mempalace.ts](file://packages/memory-core/src/import-mempalace.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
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
The memory core package is the persistent knowledge layer for structured memory claims, graph projection, conflict detection, anchor-based freshness checking, and event replay. It does not implement a production authorization policy itself; instead, it re-exports the shared `MemoryPolicy` type from the contracts package so that role-aware policy logic can live elsewhere while still sharing the same claim interface.

Its responsibilities are:
- Representing canonical triples and detecting conflicting triples.
- Projecting active claims into a deterministic entity graph with edges, confidence, provenance, and temporal validity.
- Replaying ordered memory events into an immutable snapshot containing items, claims, projected entities, edges, and detected conflicts.
- Detecting competing claims across workspaces and grouping them into conflict sets.
- Checking whether anchored memory remains fresh against observed workspace state.
- Exporting approved memory as a stable export shape.
- Importing legacy MemPalace triples into validated memory proposals.
- Deriving deterministic IDs for entities, claims, edges, and other identifiers.

## Project Structure
The package is organized by responsibility rather than feature nesting. Each source file owns one concept:

| File | Responsibility |
|---|---|
| `src/index.ts` | Public API surface and re-exports |
| `src/claims.ts` | Canonical triple tuple, keying, and pairwise conflict check |
| `src/conflicts.ts` | Competing-group analysis and conflict set creation |
| `src/graph-projector.ts` | Entity and edge projection from claims plus item settlement metadata |
| `src/workspace-state.ts` | Observed git-backed workspace state used by anchor freshness |
| `src/freshness.ts` | Pure anchor resolver over file, symbol, commit, test, and session anchors |
| `src/replay.ts` | Event-driven projection engine producing snapshots |
| `src/export.ts` | Stable export of approved items, claims, and mentioned entities |
| `src/import-mempalace.ts` | Safe import of legacy triples into validated proposals |
| `src/ids.ts` | Deterministic SHA-256 ID derivation |

```mermaid
graph TB
  Index["Public index<br/>Re-exports"] --> Claims["Canonical triples<br/>and pairwise conflict"]
  Index --> Conflicts["Conflict set detection"]
  Index --> Graph["Graph projector"]
  Index --> Replay["Event replay engine"]
  Index --> Freshness["Anchor freshness resolver"]
  Index --> WorkspaceState["Workspace state observer"]
  Index --> Export["Approved memory export"]
  Index --> ImportMemPalace["Legacy MemPalace import"]
  Index --> Ids["Deterministic IDs"]

  Replay --> Claims
  Replay --> Conflicts
  Replay --> Graph
  Replay --> Ids

  Graph --> Claims
  Graph --> Ids

  Conflicts --> Claims
  Conflicts --> Ids

  Freshness --> WorkspaceState

  Export --> Graph
  Export --> Ids

  ImportMemPalace --> Ids
```

**Diagram sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

**Section sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Core Components

### Anchor System
Anchors attach durable references to memory items. The freshness system supports:
- **File anchors**: compare stored content hash with the current workspace file hash.
- **Symbol anchors**: compare file hash first, then symbol index entry.
- **Commit anchors**: compare stored commit with head or base commit.
- **Test anchors**: marked unresolvable because the resolver does not execute tests.
- **Session anchors**: treated as always fresh because they are session-scoped facts.

Freshness outcomes are ordered from most trustworthy to least:
1. `fresh`
2. `unresolvable`
3. `possibly_stale`
4. `stale`

The resolver merges multiple anchor results using this downgrade order and collects unique reasons.

```mermaid
flowchart TD
  Start(["Resolve Memory Item"]) --> HasAnchors{"Has Anchors?"}
  HasAnchors -->|No| FreshNoAnchors["Return fresh with reason 'no_anchors'"]
  HasAnchors -->|Yes| IterateAnchors["Iterate Anchors"]
  IterateAnchors --> KindCheck{"Anchor Kind"}
  KindCheck -->|file| CheckFile["Compare stored content hash<br/>with workspace file hash"]
  KindCheck -->|symbol| CheckSymbol["Check file hash,<br/>then symbol hash"]
  KindCheck -->|commit| CheckCommit["Compare stored commit<br/>with head/base commit"]
  KindCheck -->|test| UnresolvableTest["Mark unresolvable"]
  KindCheck -->|session| SessionFresh["Mark fresh"]
  CheckFile --> OutcomeMerge["Merge Worst State and Reasons"]
  CheckSymbol --> OutcomeMerge
  CheckCommit --> OutcomeMerge
  UnresolvableTest --> OutcomeMerge
  SessionFresh --> OutcomeMerge
  OutcomeMerge --> Result["Return FreshnessResult"]
```

**Diagram sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)

#### Anchor Lifecycle Management
An anchor lifecycle has two phases:
1. **Observation**: `collectLocalWorkspaceState` runs git commands, enumerates tracked files, computes per-file SHA-256 hashes, records changed paths, and determines merge-base when an upstream exists.
2. **Resolution**: `createAnchorResolver` consumes only the observed state and returns a pure freshness verdict without touching the filesystem again.

This separation is intentional: the producer observes Git and files, while the consumer evaluates trust based on machine-readable codes.

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)

### Projection Engine
The projection engine converts ordered memory events into a consistent snapshot:
- Items track author, scope, statement, status, confidence, anchors, timestamps, and optional workspace/session identifiers.
- Claims are built from claim inputs and linked to their parent memory item.
- Edges group claims by subject-predicate-object tuples, compute confidence as the maximum across backing claims, mark provenance as confirmed when all backing items are settled, and mark edges as current when at least one active claim points to a settled item.
- Conflict sets are recomputed from active claims whenever conflict-related events arrive.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Projection as "MemoryProjection"
  participant State as "ProjectionState"
  participant Graph as "Graph Projector"
  participant Conflicts as "Conflict Detector"

  Caller->>Projection: apply(event)
  Projection->>State: validate sequence, id reuse, private scope
  alt Content event
    Projection->>State: update item and claims
  else Transition event
    Projection->>State: update item status
  end
  alt Conflict event
    Projection->>Conflicts: detectConflicts(activeClaims)
    Conflicts-->>Projection: conflict sets
    Projection->>State: open or resolve conflict set
  end
  Projection->>Graph: projectGraph(claims, items)
  Graph-->>Projection: entities and edges
  Projection-->>Caller: {status, value, applied}
```

**Diagram sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

**Section sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

### Conflict Detection
Conflict detection groups active claims by subject and predicate. When more than one distinct object exists under the same subject-predicate pair, a competing group is created. Each competing group becomes a `MemoryConflictSet` with:
- A deterministic conflict-set identifier.
- The originating workspace identifier.
- The conflicting subject and predicate.
- All involved memory identifiers.
- An initial open status and opening timestamp.

```mermaid
flowchart TD
  Input["Active Claims"] --> GroupBySP["Group by Subject + Predicate"]
  GroupBySP --> MultipleObjects{"Multiple Objects?"}
  MultipleObjects -->|No| Ignore["No conflict"]
  MultipleObjects -->|Yes| BuildGroup["Build Competing Group"]
  BuildGroup --> ConflictSet["Create MemoryConflictSet"]
  ConflictSet --> Output["Conflict Sets"]
```

**Diagram sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

## Architecture Overview
The memory fabric architecture separates observation, projection, verification, and persistence concerns:

```mermaid
graph LR
  Events["Memory Events"] --> Projection["Replay Engine"]
  Projection --> Snapshot["Memory Snapshot"]
  Snapshot --> GraphView["Projected Entities and Edges"]
  Snapshot --> ConflictsView["Detected Conflict Sets"]

  Workspace["Workspace Observer"] --> Freshness["Anchor Resolver"]
  Freshness --> Verdict["Freshness Verdict"]

  Exporter["Approved Exporter"] --> Snapshot
  Importer["MemPalace Importer"] --> Proposal["Memory Proposals"]
  Proposal --> Events
```

**Diagram sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)

## Detailed Component Analysis

### Claims Module
The claims module defines the canonical triple representation used across conflict detection and graph projection. A canonical tuple normalizes both string objects and structured entity objects into subject, predicate, and object fields. The tuple key is a deterministic separator-delimited string used for hashing and grouping. Pairwise conflict detection checks whether two active claims share the same subject and predicate but disagree on the object.

Complexity:
- Tuple construction: constant time per claim.
- Tuple key generation: linear in tuple length.
- Pairwise conflict check: constant time per claim pair.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

### Conflict Module
The conflict module groups active claims by subject-predicate keys and filters out groups with only one distinct object. Conflict sets are deterministic and scoped to a workspace. The implementation uses maps and sets to avoid repeated scans.

Complexity:
- Grouping: O(n) claim iterations with O(1) map/set operations.
- Filtering: O(g) where g is the number of groups.
- Conflict set creation: O(c) where c is the number of competing groups.

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

### Graph Projector
The graph projector builds entities and edges from claims and settles provenance using item status. Its main design choices are:
- Bare code objects become resource entities.
- Edge identity is derived from the canonical subject-predicate-object tuple.
- Entity identity is derived deterministically from kind and name.
- Confidence is the maximum across backing claims.
- Provenance is confirmed only when every backing item is approved or refreshed.
- Current edge membership requires at least one active claim pointing to a settled item.
- Valid-from timestamps are taken from the earliest valid claim when present.

```mermaid
classDiagram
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

  class GraphProjector {
    +projectGraph(claims, items)
    -addEntity(kind, name)
    -isSettled(item)
  }

  GraphProjector --> MemoryEntity : "creates"
  GraphProjector --> MemoryGraphEdge : "creates"
```

**Diagram sources**
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

**Section sources**
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

### Replay Engine
The replay engine maintains internal state for items, claims, conflicts, events, and sequence tracking. Its guarantees include:
- Duplicate-event rejection when the same event ID carries different canonical content.
- Strict sequence enforcement: gaps and out-of-order events are rejected.
- Private-scope rejection for scopes intended to be user- or agent-specific.
- Content events create or update items and rebuild claims for that memory item.
- Transition events change item status and optionally clear claim status.
- Conflict events reopen or resolve conflict sets and link items to conflict sets.
- Snapshots clone state and return sorted, deterministic outputs.

```mermaid
stateDiagram-v2
  [*] --> Empty
  Empty --> Growing : "apply(valid event)"
  Growing --> Growing : "apply(next event)"
  Growing --> Snapshot : "snapshot()"
  Growing --> Rejected : "invalid event"
  Rejected --> Growing : "retry with corrected event"
  Snapshot --> Growing : "rebuild(events)"
```

**Diagram sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

**Section sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

### Workspace State Observer
The workspace observer is a Node.js producer that:
- Finds the repository root.
- Reads HEAD and optional upstream merge-base.
- Lists tracked files.
- Parses porcelain status output for changed paths.
- Computes SHA-256 file hashes safely, skipping unreadable or out-of-root symlinks.
- Returns either an outcome with observed state or a failure reason.

Failure reasons are intentionally coarse-grained:
- `git_unavailable`: git binary could not run.
- `not_a_repository`: no repository at the working directory.
- `no_commits`: repository exists but has no HEAD commit.

**Section sources**
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)

### Freshness Resolver
The freshness resolver is a pure function over `LocalWorkspaceState`. It never calls git, opens files, or executes tests. It compares:
- Stored file hashes with observed file hashes.
- Symbol keys composed from path and symbol name.
- Stored commit values with head and base commits.
- Test anchors as unresolvable.
- Session anchors as fresh.

It aggregates anchor results using a defined downgrade ranking and deduplicates reasons.

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)

### Export Module
Exported memory includes:
- Approved items.
- Claims referencing those items.
- Entities mentioned by exported claims.
- Excluded items with their original statuses.

Bare object references are expanded into resource entities during export, mirroring graph projection behavior.

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)

### MemPalace Importer
The importer transforms legacy triple data into validated memory proposals. It validates:
- Subject and object as memory code.
- Absence of credential-shaped values.
- Supported predicates.
- Confidence bounds.
- Temporal ranges.
- Shared scope requirements.
- Final proposal schema conformance.

Invalid triples are excluded with explicit reasons rather than failing the whole import.

**Section sources**
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)

### Identifier Derivation
All identifiers are deterministic SHA-256-derived strings formatted as four hyphen-separated segments. Functions exist for:
- Generic deterministic IDs.
- Entity IDs from kind and name.
- Claim IDs from memory ID and tuple key.
- Edge IDs from tuple key.

**Section sources**
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

## Dependency Analysis

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Claims
  Contracts --> Conflicts
  Contracts --> Graph
  Contracts --> Replay
  Contracts --> Freshness
  Contracts --> ImportMemPalace

  Claims --> Conflicts
  Claims --> Graph
  Claims --> Replay

  Ids --> Conflicts
  Ids --> Graph
  Ids --> Replay
  Ids --> ImportMemPalace

  WorkspaceState --> Freshness
  Graph --> Replay
  Conflicts --> Replay
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

Coupling observations:
- `replay.ts` is the heaviest integrator, depending on claims, conflicts, graph projection, and ID derivation.
- `graph-projector.ts` depends on claims and IDs.
- `conflicts.ts` depends on claims and IDs.
- `freshness.ts` depends only on contract types and its own resolver logic; it consumes workspace state produced separately.
- `workspace-state.ts` depends on Node.js APIs and freshness types only through its exported shape.
- `import-mempalace.ts` depends on contracts validation and ID derivation.

There are no circular imports among the analyzed modules.

**Section sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Performance Considerations

### Large Knowledge Graphs
- **Claim grouping**: Both conflict detection and graph projection group claims by tuple keys. Use prefiltered active claims before calling these functions to avoid unnecessary work.
- **Map-based lookups**: Both modules use maps for O(1) average lookup, which is important when many claims target the same subject-predicate combinations.
- **Sorting costs**: Graph projection sorts entities and edges deterministically. For very large graphs, consider batching or paginating downstream consumers rather than sorting everything in one snapshot.
- **Item settlement scan**: Provenance computation checks item status per claim. Keeping `items` indexed by ID avoids repeated scans.

### Event Replay
- **Single-event apply**: O(1) amortized per event for updates, plus O(c) for conflict recomputation when conflict events occur.
- **Batch apply**: Applies events to a cloned candidate state before committing, avoiding partial mutation on failure. This adds memory overhead proportional to the event batch but preserves atomicity.
- **Snapshot cost**: Snapshotting clones maps and sorts arrays. Cache snapshots when possible and rebuild only after meaningful event batches.

### Anchor Resolution
- **Workspace observation**: Hashing every tracked file is O(worktree). This is acceptable for the current slice but may become expensive for very large repositories. Consider caching file hashes between invocations if callers perform repeated freshness checks.
- **Resolver purity**: Because the resolver is pure over observed state, repeated resolution against the same workspace snapshot is cheap after the initial observation.

### Query Optimization Strategies
- Prefer filtering claims to active ones before conflict detection.
- Filter items to approved or refreshed status before exporting.
- Use deterministic IDs to enable client-side deduplication and indexing.
- Avoid rebuilding full snapshots unless necessary; use `eventsAfter(sequence)` to fetch incremental changes.
- When importing MemPalace triples, pre-validate ref IDs and scope to reduce exclusion churn.

[No sources needed since this section provides general guidance derived from the analyzed implementations]

## Troubleshooting Guide

### Replay Rejections
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Event rejected as duplicate | Same event ID was already applied with identical content | Treat as idempotent; do not count as newly applied |
| Event rejected due to event ID reuse | Same event ID applied with different content | Investigate event generator uniqueness |
| Sequence gap | Event sequence skipped ahead | Buffer events until expected sequence arrives |
| Out of order | Earlier sequence arrived later | Reorder or buffer events |
| Private scope rejection | Event carries agent-private, user-private, or portable-user scope | Ensure shared projections only accept shared scopes |

**Section sources**
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

### Workspace State Failures
| Reason | Meaning | Action |
|---|---|---|
| `git_unavailable` | Git process failed or missing | Install git or ensure it is available to the process |
| `not_a_repository` | Working directory is not a git repository | Run from a repository root or adjust workspace root |
| `no_commits` | Repository has no HEAD commit | Initialize repository and make an initial commit |

**Section sources**
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)

### Freshness Issues
| Verdict | Typical Reason | Interpretation |
|---|---|---|
| `fresh` | Anchors match observed state | Memory is trusted |
| `unresolvable` | Missing file, missing symbol, unavailable index, or test anchor | Doubt memory; cannot prove wrong |
| `possibly_stale` | Changed path overlap, symbol file moved, or base commit mismatch | Higher doubt; investigate drift |
| `stale` | File hash changed or commit mismatch | Memory is likely outdated |

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)

### Conflict Handling
- Open conflicts are identified automatically from active claims.
- A conflict is resolved by linking an accepted memory ID to the conflict set.
- Items associated with conflicts receive a `conflictSetId` so consumers can surface resolution state.

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)

### Import Problems
| Exclusion Reason | Meaning | Fix |
|---|---|---|
| `unsupported_predicate` | Relation is not a known memory relation | Use a supported predicate |
| `non_code_entity` | Subject or object is not memory code | Normalize identifiers |
| `credential_shaped` | Value looks like a secret | Redact or remove secrets |
| `invalid_temporal_range` | `validFrom` or `validTo` is malformed or reversed | Supply valid ISO timestamps |
| `invalid_confidence` | Confidence outside 0 to 1 | Clamp or recalculate confidence |
| `workspace_id_required` | Shared scope needs a workspace context | Provide workspace context at import boundary |
| `invalid_proposal` | Final proposal fails schema validation | Inspect generated proposal fields |

**Section sources**
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)

## Conclusion
The memory core package implements a compact but powerful foundation for persistent knowledge management. Anchors provide durability against code drift, the projection engine turns claims into a deterministic graph, and conflict detection surfaces concurrent disagreements. The replay engine enforces ordering, scope boundaries, and reproducible snapshots, while workspace-state separation keeps observation separate from evaluation.

For large knowledge graphs, the most important optimizations are input filtering, snapshot caching, incremental event processing, and avoiding unnecessary rehashing of workspace state. For concurrency, rely on active-claim grouping and explicit conflict resolution rather than ad hoc merging. For reliability, treat replay rejections, workspace failures, freshness doubts, and import exclusions as first-class signals rather than exceptions.