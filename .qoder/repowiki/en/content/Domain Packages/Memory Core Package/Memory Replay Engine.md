# Memory Replay Engine

<cite>
**Referenced Files in This Document**
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [replay.test.ts](file://packages/memory-core/test/replay.test.ts)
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
The memory replay engine implements event-sourced state reconstruction for the memory fabric. It consumes an ordered stream of `MemoryEvent` objects and produces a canonical, queryable snapshot consisting of items, claims, entities, edges, and conflicts. Its central contract is the `MemoryProjection` interface, which exposes single-event mutation, batch mutation, snapshot inspection, tail-event queries, and full rebuild capabilities.

This document explains:
- How `MemoryProjection.apply` and `MemoryProjection.applyBatch` process events.
- How the projection maintains the canonical snapshot across item lifecycle transitions, claim updates, conflict detection, and graph projection.
- The complete rejection model: `duplicate_event`, `event_id_reuse`, `sequence_gap`, `out_of_order`, and `private_scope`.
- Verification patterns for replaying streams and validating reconstructed state.
- Performance characteristics and strategies for efficient replay of large histories.

## Project Structure
The replay engine lives in the memory-core package. Its public surface is re-exported from the package index so consumers can import projection types without importing implementation details directly.

```mermaid
graph TB
  Consumer["Consumer code"] --> Index["packages/memory-core/src/index.ts"]
  Index --> Replay["packages/memory-core/src/replay.ts"]
  Replay --> Contracts["@codehaven/contracts<br/>types used by MemoryEvent, MemorySnapshot, etc."]
```

**Diagram sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [replay.ts:1-30](file://packages/memory-core/src/replay.ts#L1-L30)

**Section sources**
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [replay.ts:1-30](file://packages/memory-core/src/replay.ts#L1-L30)

## Core Components
The replay engine is built around these core concepts:

| Concept | Responsibility |
|---|---|
| `MemoryProjection` | Interface describing single-event and batch processing, snapshot access, tail-event retrieval, and full rebuild. |
| `MemorySnapshot` | Canonical view of items, claims, entities, edges, conflicts, and the last processed sequence number. |
| `ProjectionResult` | Success result containing the snapshot and applied count, or a rejection result with a structured code and message. |
| `ProjectionRejectionCode` | Enumerated rejection reasons for invalid or disallowed events. |
| `ProjectionState` | Internal mutable state holding items, claims, conflicts, committed events, id-to-canonical mapping, and sequence tracking. |
| `createMemoryProjection` | Factory that builds a fresh projection instance with its own isolated state. |

Key behaviors:
- Content events (`memory.proposed`, `memory.approved`, `memory.edited`, `memory.refreshed`) create or update items and their claims.
- Transition events (`memory.rejected`, `memory.superseded`, `memory.possibly_stale`, `memory.stale_confirmed`, `memory.archived`) mutate item status and claim status.
- Conflict events (`memory.conflict_opened`, `memory.conflict_resolved`) open, track, and resolve competing claim sets.
- Cursor acknowledgment events update the acknowledged sequence without mutating domain state.

**Section sources**
- [replay.ts:12-49](file://packages/memory-core/src/replay.ts#L12-L49)
- [replay.ts:51-77](file://packages/memory-core/src/replay.ts#L51-L77)

## Architecture Overview
The replay engine separates validation, mutation, and snapshot generation into distinct phases inside each event application.

```mermaid
flowchart TD
  Start(["apply(event)"]) --> ValidateId["Check duplicate event id and payload"]
  ValidateId --> IdValid{"Id valid?"}
  IdValid -->|No| RejectReuse["Reject as event_id_reuse"]
  IdValid -->|Yes| ValidateSequence["Check expected sequence"]
  ValidateSequence --> SeqOk{"Sequence ok?"}
  SeqOk -->|No| RejectOrder["Reject as sequence_gap or out_of_order"]
  SeqOk -->|Yes| ValidateScope["Check private scope"]
  ValidateScope --> ScopeOk{"Scope allowed?"}
  ScopeOk -->|No| RejectScope["Reject as private_scope"]
  ScopeOk -->|Yes| Mutate["Mutate internal state"]
  Mutate --> Record["Record event, id, and sequence"]
  Record --> Snapshot["Build canonical snapshot"]
  Snapshot --> Ok(["Return ProjectionResult.ok"])
  RejectReuse --> End(["Return rejected result"])
  RejectOrder --> End
  RejectScope --> End
```

**Diagram sources**
- [replay.ts:320-383](file://packages/memory-core/src/replay.ts#L320-L383)

At a higher level, the system composes three concerns:

```mermaid
classDiagram
  class MemoryProjection {
    +apply(event) ProjectionResult
    +applyBatch(events) ProjectionResult
    +snapshot() MemorySnapshot
    +eventsAfter(sequence) MemoryEvent[]
    +rebuild(events) MemorySnapshot
  }

  class ProjectionState {
    -workspaceId
    -items Map
    -claims Map
    -conflicts Map
    -events MemoryEvent[]
    -eventIds Map
    -lastEventSequence number
    -acknowledgedSequence number
  }

  class MemorySnapshot {
    +items MemoryItem[]
    +claims MemoryClaim[]
    +entities MemoryEntity[]
    +edges MemoryGraphEdge[]
    +conflicts MemoryConflictSet[]
    +lastEventSequence number
  }

  class GraphProjector {
    +projectGraph(claims, items)
  }

  MemoryProjection --> ProjectionState : "owns"
  ProjectionState --> MemorySnapshot : "produces"
  MemorySnapshot --> GraphProjector : "uses for entities and edges"
```

**Diagram sources**
- [replay.ts:12-49](file://packages/memory-core/src/replay.ts#L12-L49)
- [replay.ts:51-77](file://packages/memory-core/src/replay.ts#L51-L77)
- [replay.ts:385-416](file://packages/memory-core/src/replay.ts#L385-L416)

**Section sources**
- [replay.ts:320-416](file://packages/memory-core/src/replay.ts#L320-L416)

## Detailed Component Analysis

### MemoryProjection Interface and Lifecycle
`MemoryProjection` defines five operations:

| Method | Input | Output | Purpose |
|---|---|---|---|
| `apply` | Single `MemoryEvent` | `ProjectionResult` | Validates, mutates, snapshots, and returns either success or rejection. |
| `applyBatch` | Array of `MemoryEvent` | `ProjectionResult` | Applies all events atomically against a cloned candidate state; commits only if every event succeeds. |
| `snapshot` | None | `MemorySnapshot` | Returns the current canonical state without mutating it. |
| `eventsAfter` | Sequence number | Read-only array of events | Returns committed events whose sequence is strictly greater than the given value. |
| `rebuild` | Array of `MemoryEvent` | `MemorySnapshot` | Creates a fresh projection and replays the provided event stream to verify deterministic reconstruction. |

Lifecycle summary:
1. Create a projection with an optional workspace context.
2. Feed events through `apply` or `applyBatch`.
3. Inspect the canonical snapshot for items, claims, entities, edges, and conflicts.
4. Use `eventsAfter` to obtain incremental tails for downstream systems.
5. Use `rebuild` to verify that a stored event log reproduces the same snapshot.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Projection as "MemoryProjection"
  participant State as "ProjectionState"
  participant Snapshot as "MemorySnapshot"

  Caller->>Projection: "apply(event)"
  Projection->>State: "validate id, sequence, scope"
  alt "Validation fails"
    State-->>Projection: "rejected outcome"
    Projection-->>Caller: "ProjectionResult.rejected"
  else "Validation succeeds"
    Projection->>State: "mutate items, claims, conflicts"
    Projection->>Snapshot: "build canonical snapshot"
    Snapshot-->>Projection: "MemorySnapshot"
    Projection-->>Caller: "ProjectionResult.ok"
  end
```

**Diagram sources**
- [replay.ts:418-474](file://packages/memory-core/src/replay.ts#L418-L474)

**Section sources**
- [replay.ts:12-49](file://packages/memory-core/src/replay.ts#L12-L49)
- [replay.ts:418-501](file://packages/memory-core/src/replay.ts#L418-L501)

### Event Processing Pipeline
Events are classified into content, transition, conflict, and cursor categories before mutation.

```mermaid
flowchart TD
  Event["MemoryEvent"] --> TypeCheck{"Event type"}
  TypeCheck -->|proposed/approved/edited/refreshed| Content["Apply content mutation"]
  TypeCheck -->|rejected/superseded/possibly_stale/stale_confirmed/archived| Transition["Apply transition mutation"]
  TypeCheck -->|conflict_opened/conflict_resolved| Conflict["Apply conflict mutation"]
  TypeCheck -->|cursor_acknowledged| Cursor["Update acknowledged sequence"]
  Content --> Mutated["Commit event and update sequence"]
  Transition --> MaybeConflict{"Conflict event?"}
  MaybeConflict -->|Yes| Conflict
  MaybeConflict -->|No| Mutated
  Conflict --> Mutated
  Cursor --> Mutated
```

**Diagram sources**
- [replay.ts:201-319](file://packages/memory-core/src/replay.ts#L201-L319)
- [replay.ts:320-383](file://packages/memory-core/src/replay.ts#L320-L383)

#### Content Events
Content events construct or update an item and replace its claim set:
- `memory.proposed` creates a proposed item.
- `memory.approved` marks an item approved and makes its claims current.
- `memory.edited` preserves authorship semantics while updating content.
- `memory.refreshed` creates a successor item and marks the predecessor item and its claims stale.

Claims are derived deterministically from subject, predicate, object, confidence, and source references. They remain queryable even when an item becomes superseded, archived, or stale.

#### Transition Events
Transition events change item and claim status without replacing content:
- `memory.rejected` marks an item rejected.
- `memory.superseded` marks an item superseded and its claims superseded.
- `memory.possibly_stale` marks claims possibly stale.
- `memory.stale_confirmed` marks claims stale.
- `memory.archived` archives an item while keeping it in the snapshot.

#### Conflict Events
Conflict handling detects competing active claims and records conflict sets:
- `memory.conflict_opened` opens a conflict set and associates conflicting memory identifiers.
- `memory.conflict_resolved` closes a conflict set and optionally records the accepted memory identifier.

Conflict resolution does not delete history; it records the decision alongside the original events.

#### Cursor Acknowledgment
Cursor acknowledgment events update the projection’s acknowledged sequence but do not mutate items, claims, or conflicts. They enable callers to know how far downstream consumers have consumed the stream.

**Section sources**
- [replay.ts:201-319](file://packages/memory-core/src/replay.ts#L201-L319)

### Rejection Codes and Validation Rules
The engine enforces five rejection codes:

| Code | When It Occurs | Validation Rule | State Mutation |
|---|---|---|---|
| `duplicate_event` | An identical event is applied again. | The event’s canonical JSON representation matches a previously applied event. | No mutation; returns zero applied events. |
| `event_id_reuse` | The same event id is reused with different content. | The event id exists in the id map but its canonical payload differs. | No mutation. |
| `sequence_gap` | A future sequence arrives after the last accepted sequence. | Expected next sequence is greater than the incoming sequence. | No mutation. |
| `out_of_order` | A past sequence arrives. | Incoming sequence is less than the expected next sequence. | No mutation. |
| `private_scope` | A shared projection receives an event carrying a private scope. | The payload scope is `agent_private`, `user_private`, or `portable_user`. | No mutation. |

Important sequencing rules:
- The first event may use sequence `0` or `1`.
- After the first accepted event, subsequent events must match the expected sequence exactly.
- A stream starting at sequence `2` is rejected as a gap because the initial sequence window is limited to `0` or `1`.

```mermaid
flowchart TD
  Event["Incoming event"] --> IdCheck["Has eventId been applied?"]
  IdCheck -->|Yes| PayloadCheck{"Same canonical payload?"}
  PayloadCheck -->|Yes| Duplicate["Return duplicate_event behavior"]
  PayloadCheck -->|No| Reuse["Reject event_id_reuse"]
  IdCheck -->|No| SeqCheck["Compare with lastEventSequence"]
  SeqCheck --> First{"First event?"}
  First -->|Yes| FirstWindow{"Sequence 0 or 1?"}
  FirstWindow -->|No| Gap["Reject sequence_gap"]
  FirstWindow -->|Yes| Accept["Accept"]
  First -->|No| Ahead{"Ahead or behind?"}
  Ahead -->|Ahead| Gap
  Ahead -->|Behind| OutOfOrder["Reject out_of_order"]
  Accept --> ScopeCheck{"Private scope?"}
  ScopeCheck -->|Yes| Private["Reject private_scope"]
  ScopeCheck -->|No| Commit["Commit event"]
```

**Diagram sources**
- [replay.ts:320-383](file://packages/memory-core/src/replay.ts#L320-L383)

**Section sources**
- [replay.ts:320-383](file://packages/memory-core/src/replay.ts#L320-L383)
- [replay.test.ts:201-254](file://packages/memory-core/test/replay.test.ts#L201-L254)

### Snapshot Construction
A `MemorySnapshot` is built from four layers:
1. Items: cloned, sorted by memory identifier.
2. Claims: cloned, sorted by claim identifier.
3. Entities and edges: produced by projecting the claim graph over items.
4. Conflicts: cloned, sorted by conflict-set identifier.

The snapshot is read-only from the caller’s perspective because each field is cloned before exposure. This prevents accidental mutation of projection internals.

```mermaid
flowchart TD
  State["ProjectionState"] --> CloneItems["Clone and sort items"]
  State --> CloneClaims["Clone and sort claims"]
  State --> Conflicts["Clone and sort conflicts"]
  ClaimsAndItems["Claims + Items"] --> Graph["projectGraph"]
  Graph --> Entities["Entities"]
  Graph --> Edges["Edges"]
  CloneItems --> Result["MemorySnapshot"]
  CloneClaims --> Result
  Entities --> Result
  Edges --> Result
  Conflicts --> Result
```

**Diagram sources**
- [replay.ts:385-416](file://packages/memory-core/src/replay.ts#L385-L416)

**Section sources**
- [replay.ts:385-416](file://packages/memory-core/src/replay.ts#L385-L416)

### Batch Processing Semantics
`applyBatch` processes events against a cloned candidate state rather than the live state. If any event rejects, the entire batch is discarded and the live projection remains unchanged. On full success, the candidate state replaces the live state, and the total applied count is returned.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Projection as "MemoryProjection"
  participant Candidate as "Cloned State"
  participant Live as "Live State"

  Caller->>Projection: "applyBatch([e1, e2, ...])"
  loop "For each event"
    Projection->>Candidate: "applyToState(candidate, event)"
    alt "Event rejects"
      Candidate-->>Projection: "rejected outcome"
      Projection-->>Caller: "rejected result"
    else "Event accepts"
      Candidate-->>Projection: "ok outcome"
    end
  end
  alt "All events succeeded"
    Projection->>Live: "commit candidate state"
    Projection-->>Caller: "ok result with total applied count"
  else "Any event failed"
    Projection-->>Caller: "rejected result; live state unchanged"
  end
```

**Diagram sources**
- [replay.ts:441-474](file://packages/memory-core/src/replay.ts#L441-L474)

**Section sources**
- [replay.ts:441-474](file://packages/memory-core/src/replay.ts#L441-L474)

### State Reconstruction Verification
The `rebuild` method provides deterministic verification:
- Create a new projection.
- Replay the exact event stream.
- Compare the rebuilt snapshot with the live snapshot.

Tests assert that serializing both snapshots yields identical values, ensuring that item ordering, claim derivation, graph projection, and conflict recording are deterministic.

**Section sources**
- [replay.ts:476-501](file://packages/memory-core/src/replay.ts#L476-L501)
- [replay.test.ts:256-266](file://packages/memory-core/test/replay.test.ts#L256-L266)

## Dependency Analysis
The replay module depends on:
- Contract types for events, identifiers, scopes, actors, and snapshot structures.
- Claim utilities for deriving claim identifiers and canonical claim keys.
- Conflict detection for identifying competing claims.
- Graph projection for building entities and edges from claims and items.
- Identifier helpers for deterministic claim and edge construction.

```mermaid
graph LR
  Replay["replay.ts"] --> Claims["claims.ts"]
  Replay --> Conflicts["conflicts.ts"]
  Replay --> Graph["graph-projector.ts"]
  Replay --> Ids["ids.ts"]
  Replay --> Contracts["@codehaven/contracts"]
```

**Diagram sources**
- [replay.ts:1-11](file://packages/memory-core/src/replay.ts#L1-L11)

Public consumers receive projection types through the package index rather than importing the implementation file directly.

**Section sources**
- [replay.ts:1-11](file://packages/memory-core/src/replay.ts#L1-L11)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Performance Considerations
The replay engine prioritizes correctness and determinism. For large event histories, consider the following characteristics and strategies:

| Concern | Current Behavior | Practical Implication |
|---|---|---|
| Full snapshot creation | Each successful `apply` and `applyBatch` builds a complete snapshot. | Frequent snapshots over very large histories can be expensive because items, claims, conflicts, and graph structures are cloned and sorted. |
| In-memory maps | Items, claims, and conflicts are stored in `Map` collections keyed by identifiers. | Lookup is generally constant time, but snapshot conversion iterates all entries. |
| Event log growth | Committed events are retained indefinitely. | `eventsAfter` and rebuild operations grow with history length. |
| Batch isolation | Batches clone state before applying events. | Batch failures are cheap to discard, but successful batches pay cloning cost. |
| Deterministic serialization | Event ids are mapped to canonical JSON representations. | Ensures idempotency and reuse detection at the cost of canonicalization. |

Recommended strategies:
- Prefer `applyBatch` for bounded, consistent chunks rather than many small single-event calls when you need atomicity.
- Cache snapshots for read-heavy consumers and refresh them only after successful batches.
- Use `eventsAfter` to deliver incremental deltas instead of rebuilding the entire snapshot.
- Limit replay windows where possible; avoid repeatedly replaying extremely long histories unless required for integrity checks.
- Monitor memory usage during rebuilds because both the live and temporary candidate states may coexist briefly.
- Treat snapshot equality as an integrity test rather than a frequent operation; compare snapshots after critical migrations or recovery steps.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Rejections

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `event_id_reuse` | The same event id was emitted with different content. | Ensure idempotent event emission; regenerate or deduplicate identifiers. |
| `sequence_gap` | Events arrived out of order or were dropped. | Recover missing events or restart replay from a known baseline. |
| `out_of_order` | A later event was received before an earlier one. | Buffer events until the expected sequence is available. |
| `private_scope` | A shared projection received a private-scoped event. | Route private-scoped events to a user-specific projection, not a shared one. |
| Batch applies zero events | One event in the batch rejected. | Inspect the rejected code and message; fix the failing event and retry the batch. |

### Verifying Reconstruction
Use the following pattern:
1. Capture the live snapshot after a known-good batch.
2. Store the event list used to reach that state.
3. Call `rebuild` with the same event list.
4. Compare serialized snapshots.
5. Fail fast if they differ, indicating a non-deterministic mutation or version drift.

### Debugging Private-Scope Rejections
The shared projection refuses three scopes:
- `agent_private`
- `user_private`
- `portable_user`

Even though `portable_user` follows a user across workspaces, it is treated as private because accepting it would place user-owned memory into every member’s replay without a proper workspace boundary.

**Section sources**
- [replay.ts:90-117](file://packages/memory-core/src/replay.ts#L90-L117)
- [replay.test.ts:308-324](file://packages/memory-core/test/replay.test.ts#L308-L324)

## Conclusion
The memory replay engine provides a strict, deterministic event-sourced projection over the memory fabric. It validates identity, sequence continuity, and scope boundaries before mutating state, then exposes a canonical snapshot of items, claims, entities, edges, and conflicts. Batch processing guarantees atomicity, while rebuild support enables replay verification. For large histories, callers should combine batching, incremental event delivery, and cached snapshots to balance correctness with performance.

[No sources needed since this section summarizes without analyzing specific files]