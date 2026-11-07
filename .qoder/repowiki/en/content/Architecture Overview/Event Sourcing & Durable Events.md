# Event Sourcing & Durable Events

<cite>
**Referenced Files in This Document**   
- [events.ts](file://packages/contracts/src/events.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [logging.ts](file://packages/contracts/src/logging.ts)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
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
CodeHaven models system state as a sequence of durable, immutable events rather than mutable records updated by CRUD operations. An event is a statement about something that happened: a session started, a lane changed status, a memory item was proposed or approved, a snapshot was reviewed, or an activity occurred. The current application state is derived by replaying those events through deterministic domain logic.

This approach makes the event log the single source of truth. Clients and servers reconstruct the same state from the same ordered events, which avoids drift caused by race conditions, partial updates, or inconsistent projections. It also preserves history, enables replay after failure, supports auditing, and separates what happened from how it is rendered.

The repository currently implements several event-sourced layers:
- A generic durable event envelope used for general workspace-scoped logging.
- A dedicated lane-event stream for normalized agent-run events, backed by PostgreSQL.
- Memory events describing proposals, approvals, transitions, conflicts, and cursor acknowledgements.
- Coordination engine events representing intents, claims, handoffs, pauses, checkpoints, and decisions.
- Activity logs and snapshots that extend the event model into collaboration and Git lifecycle concerns.

## Project Structure
The event-sourcing implementation spans contracts, database migrations, API services, and pure domain replays:

```mermaid
graph TB
  subgraph "Contracts"
    ContractsEvents["Durable event envelope<br/>packages/contracts/src/events.ts"]
    ContractsLane["Lane event wire contract<br/>packages/contracts/src/lane-events.ts"]
    ContractsCapabilities["Normalized agent event<br/>packages/contracts/src/capabilities.ts"]
    ContractsMemory["Memory event schema<br/>packages/contracts/src/memory-events.ts"]
    ContractsLogging["Structured logger + redaction<br/>packages/contracts/src/logging.ts"]
  end

  subgraph "Persistence"
    LaneTable["lane_events table<br/>packages/db/migrations/0015_lane_events.sql"]
  end

  subgraph "API"
    LaneService["Lane event service<br/>apps/api/src/lane-events.ts"]
  end

  subgraph "Domain Replay"
    MemoryReplay["Memory projection + replay<br/>packages/memory-core/src/replay.ts"]
    CoordEngine["Coordination engine<br/>packages/collaboration-domain/src/engine.ts"]
  end

  ContractsCapabilities --> ContractsLane
  ContractsEvents --> LaneTable
  ContractsLane --> LaneService
  LaneService --> LaneTable
  ContractsMemory --> MemoryReplay
  CoordEngine --> MemoryReplay
```

**Diagram sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [logging.ts:1-200](file://packages/contracts/src/logging.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [lane-events.ts:1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)
- [engine.ts:1-200](file://packages/collaboration-domain/src/engine.ts#L1-L200)

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Core Components
CodeHaven’s event layer consists of five main responsibilities:

| Responsibility | Contract or Implementation | Purpose |
|---|---|---|
| Generic durable event envelope | `packages/contracts/src/events.ts` | Defines workspace-scoped events with id, sequence, type, schema version, actor, timestamp, and bounded payload. |
| Lane event transport | `packages/contracts/src/lane-events.ts` | Wraps normalized agent events with idempotency key, run identity, producer sequence, server-assigned lane cursor, and replay page shape. |
| Normalized agent events | `packages/contracts/src/capabilities.ts` | Describes provider-neutral states such as queued, running, waiting-approval, blocked, completed, failed, and cancelled. |
| Memory events | `packages/contracts/src/memory-events.ts` | Models memory lifecycle: proposed, approved, rejected, edited, superseded, staleness, refresh, archive, conflict open/resolved, and cursor acknowledgement. |
| Structured logging | `packages/contracts/src/logging.ts` | Redacts secrets from identifiers, timings, counts, result codes, and allowed fields before emitting JSON lines. |

### Generic Durable Event Envelope
The generic durable event is the shared foundation for workspace-scoped facts:

- `eventId`: immutable event identifier.
- `workspaceId`: scope boundary.
- `sessionId`: optional session association.
- `sequence`: non-negative global sequence within the workspace context.
- `type`: lowercase dotted string matching a strict pattern.
- `schemaVersion`: explicit version; currently only version 1 is supported.
- `actorId`: user who caused the event.
- `occurredAt`: provider or producer timestamp.
- `payload`: bounded record with a maximum number of keys and serialized size.

The payload limit protects the event store from oversized payloads and rejects cyclic objects or unsupported types early during validation.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)

### Lane Event Transport
Lane events are not arbitrary provider transcripts. They are normalized agent events wrapped in a retryable transport envelope:

- `eventId`: immutable idempotency key for duplicate detection.
- `runId`: opaque CodeHaven run identity minted per execution, not a provider session id.
- `runSequence`: producer-managed positive integer starting at 1 per run.
- `laneSequence`: server-assigned strictly increasing cursor for the lane.
- `recordedAt`: server timestamp when the row was inserted.
- Replay pages include `nextCursor`, `latest`, and `caughtUp`.

The transport deliberately excludes free-form transcript text, credentials, tool output, or native frames. Only the normalized event contract plus the bounded transport envelope is accepted.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Memory Event Model
Memory events describe structured knowledge items and their lifecycle:

| Event Type | Meaning |
|---|---|
| `memory.proposed` | A new memory item is proposed with statement, claims, anchors, confidence, and revision. |
| `memory.approved` | A human or system approves a proposal, keeping its content but changing authority. |
| `memory.rejected` | A proposal is rejected with a reason code and optional source references. |
| `memory.edited` | Content is revised while preserving scope, kind, and auditability. |
| `memory.superseded` | One item replaces another, often via a newer revision. |
| `memory.possibly_stale` | Evidence suggests the item may no longer be accurate. |
| `memory.stale_confirmed` | Staleness is confirmed. |
| `memory.refreshed` | Anchors are re-evaluated and freshness is updated. |
| `memory.archived` | The item is archived without being treated as ordinary active state. |
| `memory.conflict_opened` | Two sides propose conflicting versions. |
| `memory.conflict_resolved` | A conflict set is resolved by accepting one side. |
| `memory.cursor_acknowledged` | A consumer acknowledges processing up to a durable sequence. |

Private scopes are rejected from shared event payloads because the workspace-scoped log would otherwise leak private data across all clients.

**Section sources**
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

### Structured Logging and Redaction
Event-driven systems generate many diagnostics. CodeHaven uses a structured logger that enforces two defenses:

1. Key allow list: only identifiers, counts, codes, results, timestamps, durations, sizes, and related metadata keys may reach logs.
2. Value redaction: known secret patterns, home directories, circular references, invalid dates, and disallowed values are replaced.

This ensures that debugging information does not become a secret smuggling channel.

**Section sources**
- [logging.ts:1-200](file://packages/contracts/src/logging.ts#L1-L200)

## Architecture Overview
The event architecture separates three concerns:

1. **Append-only durable storage**: Events are written once and never mutated.
2. **Deterministic projection**: Domain logic transforms events into current state.
3. **Client-safe replay**: Clients consume cursored pages and reconstruct identical state.

```mermaid
sequenceDiagram
  participant Producer as "Lane Producer"
  participant Api as "Lane Event Service"
  participant Store as "lane_events Table"
  participant Client as "Lane Consumer"
  
  Producer->>Api: "POST /lanes/:laneId/events<br/>normalized event + transport envelope"
  Api->>Api: "Validate envelope, authorize caller, scope to session and lane"
  Api->>Store: "Append event with unique eventId and runSequence"
  Store-->>Api: "laneSequence and recordedAt"
  Api-->>Producer: "Stored lane event record"
  
  Client->>Api: "GET /lanes/:laneId/events?after=N&limit=M"
  Api->>Store: "Select rows where laneSequence > N"
  Store-->>Api: "Page of lane events"
  Api-->>Client: "{events, nextCursor, latest, caughtUp}"
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Why Not Use Activity Events for Agent Runs
ADR-0009 explicitly keeps agent-run events out of the coordination activity log. The activity log carries the coordination engine’s per-session sequence and represents coordination facts. Agent runs have a different producer, ordering, authorization, and lifecycle. Mixing them would either misuse the engine’s sequence or make provider status read like a coordination decision.

**Section sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Detailed Component Analysis

### Lane Event Lifecycle
A lane event goes through creation, persistence, projection, and replay.

```mermaid
flowchart TD
  Start(["Lane event created"]) --> Normalize["Normalize provider frame to agent event"]
  Normalize --> Envelope["Wrap in lane event envelope<br/>eventId, runId, runSequence"]
  Envelope --> Validate["Validate schema and bounds"]
  Validate --> Authorize{"Authorized lane actor?"}
  Authorize -->|No| Reject["Return invalid or forbidden"]
  Authorize -->|Yes| Persist["Append to lane_events"]
  Persist --> Conflict{"Conflict?"}
  Conflict -->|Duplicate eventId| ReturnOriginal["Return stored event"]
  Conflict -->|Run sequence gap/duplicate| ReportConflict["Return machine-readable conflict"]
  Conflict -->|Lane left| ReportLaneLeft["Return lane_left conflict"]
  Conflict -->|None| AssignCursor["Assign laneSequence and recordedAt"]
  AssignCursor --> Result["Return stored lane event"]
  Result --> Replay["Consumer replays from last cursor"]
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

#### Idempotency and Run Ordering
The lane event store enforces three structural invariants:

- Unique `(lane_id, lane_sequence)`: lane cursors are never renumbered.
- Unique `(lane_id, event_id)`: retries with the same idempotency key return the original row.
- Unique `(run_id, run_sequence)`: each run’s events are contiguous and ordered.

These constraints prevent silent overwrites, gaps, and reordering.

**Section sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

#### Projection from Agent State
The lane service maps normalized agent states into a current lane status projection:

| Agent State | Lane Projection |
|---|---|
| `queued` | Working |
| `running` | Working |
| `waiting-approval` | Waiting |
| `blocked` | Waiting |
| `completed` | Idle |
| `failed` | Idle |
| `cancelled` | Idle |

`session_error` intentionally produces no projection change because it is diagnostic evidence, not a terminal outcome. A true terminal distinction between failure and interruption lives in the durable event history.

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [lane-events.ts:1-200](file://apps/api/src/lane-events.ts#L1-L200)

### Memory Replay and Deterministic Reconstruction
Memory replay is implemented as a pure projection over events. Its interface exposes:

- `apply(event)`: apply one event to current state.
- `applyBatch(events)`: apply multiple events.
- `snapshot()`: produce the current projection.
- `eventsAfter(sequence)`: export events after a given sequence.
- `rebuild(events)`: reconstruct state from an event array.

The projection tracks items, claims, conflicts, entities, graph edges, event IDs, last sequence, and acknowledged sequence. Rejection codes include duplicate events, reused event IDs, sequence gaps, out-of-order events, and private scope leaks.

```mermaid
flowchart TD
  Events["Memory events"] --> Apply["Apply events in order"]
  Apply --> CheckSequence{"Sequence valid?"}
  CheckSequence -->|No| RejectSeq["Reject: gap, reuse, or out of order"]
  CheckSequence -->|Yes| UpdateState["Update items, claims, conflicts"]
  UpdateState --> PrivateCheck{"Scope allowed?"}
  PrivateCheck -->|No| RejectScope["Reject: private scope in shared event"]
  PrivateCheck -->|Yes| Snapshot["Produce MemorySnapshot"]
  Snapshot --> Graph["Compute entities and edges on demand"]
```

**Diagram sources**
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

#### Complexity Notes
- Event application is linear in the number of events processed.
- Item and claim lookup uses maps keyed by stable identifiers.
- Conflict detection operates over claims and memory IDs.
- Graph construction is recomputed from items and claims rather than persisted, making it a rebuildable projection.

**Section sources**
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

### Coordination Engine Events
The collaboration domain defines coordination events for intents, resources, claims, handoffs, pauses, checkpoints, and decisions. Its engine exposes mutation methods and an `applyEvents` method that consumes a durable event stream to reconstruct a coordination snapshot.

This separation is important: lane events represent agent-run progress, while coordination events represent collaborative control-plane decisions such as resource requests and approvals.

**Section sources**
- [engine.ts:1-200](file://packages/collaboration-domain/src/engine.ts#L1-L200)

### Data Flow Boundary
The overall data flow emphasizes that source code and transcripts do not travel to the platform by default. Only metadata crosses desktop-to-platform boundaries, while Git operations happen directly between desktop and Git host.

| Boundary | What Crosses | Direction | Form | Authenticated |
|---|---|---|---|---|
| Editor ↔ local bridge | Commands and results | Both | NDJSON line frames | Per-run token |
| Bridge ↔ agent process | Executable, argv, cwd, environment, pid, exit code, signal | Both | Argument arrays and pipes | OS user plus approval |
| Desktop ↔ Git host | Refs, commits, trees, blobs | Both | Git protocol | User’s Git credential |
| Desktop → platform | Workspace, session, plan, comment, memory, activity, snapshot, Git metadata | Up | Typed JSON | Device token and workspace authorization |
| Platform → desktop | Same records plus realtime fan-out | Down | Sequenced durable events and ephemeral frames | Same token; subscription re-checked on revocation |

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Dependency Analysis
The event contracts form a layered dependency graph. Lower layers define identifiers and schemas; higher layers compose them into domain-specific events.

```mermaid
graph LR
  Ids["Identifiers and schemas"] --> Events["Generic durable event envelope"]
  Ids --> Capabilities["Normalized agent event"]
  Capabilities --> LaneTransport["Lane event transport"]
  Ids --> MemoryTypes["Memory domain types"]
  MemoryTypes --> MemoryEvents["Memory event schema"]
  Events --> LaneTable["lane_events migration"]
  LaneTransport --> LaneService["Lane event service"]
  LaneService --> LaneTable
  MemoryEvents --> MemoryReplay["Memory replay"]
```

**Diagram sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

### Coupling and Cohesion
- Contracts are cohesive around specific domains: generic events, lane events, capabilities, memory, and logging.
- The lane transport depends on the normalized agent event contract but does not redefine its payload fields.
- The lane service depends on session, lane, membership, and lane-event ports, keeping authorization and persistence separate from route handling.
- Memory replay is independent of network and database concerns, enabling deterministic tests.

### Potential Circular Dependencies
There is no evidence of circular imports among the analyzed files. The contracts package is consumed by both API and domain packages, while domain packages do not import API code.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

## Performance Considerations
### Event Size Limits
The generic durable event envelope limits payload size to 64 KiB and restricts payload keys to 64. These limits reduce serialization cost, memory pressure, and the risk of malformed payloads reaching the database.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)

### Database Constraints
The lane event table uses primary keys, unique constraints, and check constraints to enforce append-only behavior and ordering at the storage layer:

- `unique (lane_id, lane_sequence)` prevents cursor reuse.
- `unique (lane_id, event_id)` supports idempotent retries.
- `unique (run_id, run_sequence)` enforces run continuity.
- `check (detail <= 500 characters)` prevents unbounded status text.
- `check (changed_paths <= 200 entries)` bounds path lists.
- Row-level security forces workspace scoping.

**Section sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

### Replay Efficiency
Lane replay reads by `laneSequence`, leveraging the unique constraint serving the append decision. Consumers should persist the last `laneCursor` only after successful processing, then reconnect using `after=lastCursor`. Pages are clamped to a maximum of 500 events.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:200-309](file://apps/api/src/lane-events.ts#L200-L309)

### Streaming Patterns
The initial implementation uses polling-style replay through the GET endpoint. The design notes that a future push transport may notify consumers that a lane cursor advanced, but it must preserve the durable-first rule and existing lane cursor semantics rather than invent a second ordering scheme.

**Section sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Troubleshooting Guide

### Common Lane Event Conflicts
The lane event contract exposes three machine-readable conflicts:

| Conflict | Cause | Recommended Action |
|---|---|---|
| `event_id_reused` | Same `eventId` submitted with different content. | Generate a fresh event id. |
| `run_sequence_conflict` | Producer sent a run sequence that is not the expected next value. | Sync with the server’s view of the run; do not silently resend. |
| `lane_left` | Attempted to append to a lane that has already reached a terminal state. | Treat the lane as finished; do not retry indefinitely. |

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Debugging Secrets and Logs
When investigating event-driven issues, use the structured logger instead of dumping raw payloads. Allowed fields carry identifiers, timing, counts, and state transitions; everything else is redacted. This prevents accidental exposure of prompts, transcripts, credentials, environment values, or invite tokens.

**Section sources**
- [logging.ts:1-200](file://packages/contracts/src/logging.ts#L1-L200)

### Drift Between Clients and Servers
Drift usually means one side is applying events in a different order, skipping sequences, or treating retries as new events. To diagnose:

1. Compare the client’s last applied `laneSequence` with the server’s `latest`.
2. Verify that retries use the same `eventId` and identical immutable envelope.
3. Confirm that `runSequence` advances by exactly one per run.
4. Inspect rejection codes before resending events.
5. For memory state, compare the event log against the reconstructed snapshot rather than trusting the UI alone.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:200-309](file://apps/api/src/lane-events.ts#L200-L309)
- [replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

## Conclusion
CodeHaven’s event-sourcing design treats durable events as the authoritative record of what happened, replacing traditional update-based CRUD with append-only facts and deterministic reconstruction. The lane-event stream provides ordered, idempotent, workspace-scoped agent-run history. Memory events model a richer domain lifecycle with approvals, staleness, and conflict resolution. The coordination engine maintains collaborative control-plane state separately from agent-run progress.

Key benefits include:

- Single source of truth: current state is always derivable from the event log.
- Deterministic replay: clients and servers can reconstruct identical state.
- Robust recovery: retries, disconnects, and interruptions are handled through cursors and conflict codes.
- Privacy and safety: normalized lanes reject provider-native transcripts; memory events reject private scopes; logs redact secrets.
- Clear evolution path: explicit schema versions and bounded payloads support future compatibility work.

For future maintenance, prioritize:

- Keeping event payloads minimal and bounded.
- Preserving backward-compatible replay logic.
- Adding schema version migration paths before changing durable event shapes.
- Treating the event log as immutable and the projection as rebuildable.
- Using structured, redacted logs for observability.
- Testing replay determinism alongside business rules.