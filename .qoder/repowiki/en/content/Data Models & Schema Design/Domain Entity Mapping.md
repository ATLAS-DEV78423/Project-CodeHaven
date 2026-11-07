# Domain Entity Mapping

<cite>
**Referenced Files in This Document**
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [ids.ts](file://packages/contracts/src/ids.ts)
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
This document maps CodeHaven’s pure domain entities to their persisted and wire representations. It focuses on three layers:

- **Domain layer:** immutable collaboration entities such as `SessionRecord` and `LaneRecord`.
- **Contracts layer:** Zod schemas, TypeScript types, and durable event payloads for memory, lane, and generic events.
- **Memory-core layer:** replay and projection logic that turns stored events into queryable snapshots.

The key principle is that domain objects are not directly serialized to the database or network. Instead, they are transformed through explicit boundaries:

1. Domain functions validate and produce immutable records.
2. Contracts define the wire and storage shapes with Zod.
3. Memory-core transforms durable events into a consistent snapshot view.

This separation lets domain logic remain free of persistence details while preserving consistency across session state, lane membership, memory claims, anchors, and event sequences.

## Project Structure
The relevant packages form a layered boundary:

```mermaid
graph TB
  subgraph "Domain"
    CD_Session["collaboration-domain<br/>SessionRecord"]
    CD_Lanes["collaboration-domain<br/>LaneRecord"]
  end

  subgraph "Contracts"
    C_Ids["contracts<br/>Id schemas"]
    C_Schemas["contracts<br/>Shared schemas"]
    C_MemoryTypes["contracts<br/>Memory types & anchors"]
    C_MemoryEvents["contracts<br/>Memory events"]
    C_Durable["contracts<br/>Durable event envelope"]
    C_LaneEvents["contracts<br/>Lane event envelopes"]
  end

  subgraph "Persistence Projection"
    MC_Replay["memory-core<br/>Event replay"]
    MC_Graph["memory-core<br/>Graph projector"]
  end

  CD_Session --> C_Ids
  CD_Lanes --> C_Ids
  CD_Session --> C_Schemas
  CD_Lanes --> C_Schemas

  C_MemoryTypes --> C_MemoryEvents
  C_MemoryEvents --> C_Durable
  C_LaneEvents --> C_Durable

  C_Durable --> MC_Replay
  C_MemoryEvents --> MC_Replay
  C_MemoryTypes --> MC_Replay
  MC_Replay --> MC_Graph
```

**Diagram sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

**Section sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)
- [memory-events.ts:1-323](file://packages/contracts/src/memory-events.ts#L1-L323)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

## Core Components
The mapping spans four primary entity families:

| Domain concept | Pure domain type | Persistence/wire representation | Transformation purpose |
|---|---|---|---|
| Session | `SessionRecord`, `SessionInput` | Contract id schemas; shared schema validators | Validate workspace identity, principals, goal length, and base commit before creating an immutable session record. |
| Lane | `LaneRecord`, `LaneJoinInput` | Lane event envelopes and server-stored lane event records | Normalize provider events, attach idempotency keys, run identifiers, and server-assigned sequence numbers. |
| Memory item | `MemoryItem` | Memory event payloads and projected snapshot items | Convert proposals, approvals, edits, transitions, and conflict events into a stable item graph. |
| Memory anchor | `MemoryAnchor` | Anchor schemas inside memory proposals and items | Preserve evidence references without embedding source text. |

Key design rules:

- Domain records are immutable after creation. Mutations return new records rather than mutating existing ones.
- Validation is ordered: early failures report the first problem so callers can fix inputs predictably.
- Contracts use Zod for both runtime validation and TypeScript type inference.
- Shared memory never carries private scope values because the durable log is workspace-scoped.
- Anchors carry identifiers and hashes, not file contents.

**Section sources**
- [session.ts:21-137](file://packages/collaboration-domain/src/session.ts#L21-L137)
- [lanes.ts:16-139](file://packages/collaboration-domain/src/lanes.ts#L16-L139)
- [memory.ts:237-554](file://packages/contracts/src/memory.ts#L237-L554)
- [memory-events.ts:60-120](file://packages/contracts/src/memory-events.ts#L60-L120)

## Architecture Overview
The transformation pipeline has two main paths:

1. **Collaboration lifecycle path:** session creation → lane join → lane event delivery → lane replay.
2. **Memory persistence path:** memory proposal/event → durable event → memory projection → snapshot.

```mermaid
sequenceDiagram
  participant Domain as "Domain Layer"
  participant Contracts as "Contracts Schema Layer"
  participant Storage as "Persistent Event Store"
  participant Replay as "Memory-Core Replay"
  participant Snapshot as "Projection Snapshot"

  Domain->>Contracts: "Validate input with contract schemas"
  Contracts-->>Domain: "Typed domain input"
  Domain->>Domain: "Create immutable SessionRecord/LaneRecord"
  Domain->>Contracts: "Produce typed event payload"
  Contracts->>Storage: "Store durable event or lane event"
  Storage-->>Replay: "Read stored events"
  Replay->>Replay: "Apply events in sequence"
  Replay->>Snapshot: "Build items, claims, graph, conflicts"
  Snapshot-->>Replay: "Return MemorySnapshot"
```

**Diagram sources**
- [session.ts:78-121](file://packages/collaboration-domain/src/session.ts#L78-L121)
- [lanes.ts:85-139](file://packages/collaboration-domain/src/lanes.ts#L85-L139)
- [events.ts:30-66](file://packages/contracts/src/events.ts#L30-L66)
- [memory-events.ts:120-323](file://packages/contracts/src/memory-events.ts#L120-L323)
- [replay.ts:420-501](file://packages/memory-core/src/replay.ts#L420-L501)

## Detailed Component Analysis

### Session Mapping
The session model represents a bounded collaboration goal shared by multiple lanes. Its domain shape includes workspace identity, session identity, principal members, a bounded goal, a base commit, lifecycle state, and creation time.

```mermaid
classDiagram
  class SessionPrincipal {
    +userId
    +role
  }

  class SessionRecord {
    +workspaceId
    +sessionId
    +goal
    +baseCommit
    +principals
    +state
    +createdAt
  }

  class SessionInput {
    +workspaceId
    +sessionId
    +goal
    +baseCommit
    +principals
  }

  SessionInput --> SessionPrincipal : "contains"
  SessionRecord --> SessionPrincipal : "contains"
  SessionInput <.. SessionRecord : "extends with state and createdAt"
```

**Diagram sources**
- [session.ts:21-44](file://packages/collaboration-domain/src/session.ts#L21-L44)

#### Validation and Immutability
`createSession` performs ordered validation:

1. Shape and workspace/session id checks.
2. Principal array validation.
3. Duplicate principal detection.
4. Goal length validation.
5. Base commit format validation.

On success, it returns a new immutable record with state set to open and creation time supplied by an injected clock function. `closeSession` is idempotent: closing an already closed session returns the unchanged record.

```mermaid
flowchart TD
  Start(["Create Session"]) --> ValidateShape["Validate workspace, session, principals"]
  ValidateShape --> Valid{"Valid?"}
  Valid -->|No| RejectInvalid["Reject invalid-session"]
  Valid -->|Yes| CheckPrincipals["Check principals are non-empty and unique"]
  CheckPrincipals --> PrincipalsOK{"Principals OK?"}
  PrincipalsOK -->|No| RejectPrincipals["Reject empty-principals or duplicate-principal"]
  PrincipalsOK -->|Yes| CheckGoal["Validate goal length"]
  CheckGoal --> GoalOK{"Goal valid?"}
  GoalOK -->|No| RejectGoal["Reject invalid-goal"]
  GoalOK -->|Yes| CheckBaseCommit["Validate base commit pattern"]
  CheckBaseCommit --> BaseOK{"Base commit valid?"}
  BaseOK -->|No| RejectBase["Reject invalid-base-commit"]
  BaseOK -->|Yes| BuildRecord["Build immutable SessionRecord"]
  BuildRecord --> End(["Return ok result"])
  RejectInvalid --> End
  RejectPrincipals --> End
  RejectGoal --> End
  RejectBase --> End
```

**Diagram sources**
- [session.ts:56-121](file://packages/collaboration-domain/src/session.ts#L56-L121)

#### Persistence and Wire Implications
The session record uses branded id types from contracts, which means its IDs are validated by contract schemas even when passed between layers. The session itself does not serialize directly to a single table row in this repository snapshot; instead, it participates in lane coordination and memory scoping. Its persistence boundary is expressed through:

- Branded ID schemas.
- Workspace role schema.
- ISO timestamp schema.
- Explicit rejection codes returned by domain functions.

**Section sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [ids.ts:10-26](file://packages/contracts/src/ids.ts#L10-L26)
- [schemas.ts:12-40](file://packages/contracts/src/schemas.ts#L12-L40)

### Lane Mapping
A lane represents one agent process joined to a session. The lane registry tracks per-lane identity, provider, capabilities, agent status, and join/left timestamps.

```mermaid
classDiagram
  class LaneJoinInput {
    +laneId
    +actorId
    +providerId
    +capabilities
  }

  class LaneRecord {
    +laneId
    +actorId
    +providerId
    +capabilities
    +agentStatus
    +joinedAt
    +leftAt
  }

  class LaneRegistry {
    +join(input)
    +leave(laneId)
    +setAgentStatus(laneId, status)
    +lane(laneId)
    +lanes()
  }

  LaneJoinInput --> LaneRecord : "creates"
  LaneRegistry --> LaneRecord : "manages"
```

**Diagram sources**
- [lanes.ts:22-74](file://packages/collaboration-domain/src/lanes.ts#L22-L74)

#### Private Payload Protection
Lane join input is guarded against private payloads before schema validation. This prevents secrets from leaking into lane state.

#### Lane Events and Server-Side State
Lane events use a transport envelope containing:

- Idempotency key (`eventId`).
- Producer-owned run identifier.
- Producer run sequence.
- Normalized agent event fields.

The server-side lane event record adds:

- `laneSequence`: a durable, monotonically increasing cursor.
- `recordedAt`: server insertion timestamp.

```mermaid
sequenceDiagram
  participant Producer as "Lane Producer"
  participant Envelope as "Lane Event Envelope"
  participant Store as "Lane Event Store"
  participant Replay as "Lane Replay"

  Producer->>Envelope: "Send normalized agent event"
  Envelope->>Store: "Insert with eventId and runSequence"
  Store-->>Envelope: "Return laneSequence and recordedAt"
  Replay->>Store: "Request page by laneSequence cursor"
  Store-->>Replay: "Page of laneEventRecord entries"
  Replay-->>Producer: "Replay with nextCursor and caughtUp"
```

**Diagram sources**
- [lane-events.ts:25-114](file://packages/contracts/src/lane-events.ts#L25-L114)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Memory Item Mapping
Memory items are the central persistent domain object in the memory subsystem. They represent statements with scope, kind, status, confidence, authorship, provenance, anchors, temporal validity, and relationships.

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
    +proposedBy
    +sourceRefs
    +anchors
    +basedOnCommit
    +validFrom
    +validTo
    +conflictSetId
    +supersedesMemoryId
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

  class MemoryAnchor {
    <<discriminated union>>
    +kind
  }

  MemoryItem --> MemoryClaim : "claims project to"
  MemoryItem --> MemoryAnchor : "contains"
```

**Diagram sources**
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

#### Event-to-Snapshot Transformation
The memory projection converts events into a snapshot containing:

- Items.
- Claims.
- Graph entities and edges.
- Conflict sets.
- Last event sequence.

```mermaid
flowchart TD
  Input(["MemoryEvent"]) --> Discriminate{"Event type"}
  Discriminate -->|Proposed/Approved/Edited/Refreshed| ApplyContent["Apply content payload"]
  Discriminate -->|Rejected/Superseded/Possibly Stale/Stale Confirmed/Archived| ApplyTransition["Apply transition payload"]
  Discriminate -->|Conflict Opened/Resolved| ApplyConflict["Apply conflict state"]
  Discriminate -->|Cursor Acknowledged| UpdateCursor["Update acknowledged sequence"]
  ApplyContent --> UpdateState["Update item and claims"]
  ApplyTransition --> UpdateState
  ApplyConflict --> UpdateConflicts["Update conflict sets"]
  UpdateState --> Commit["Commit event to history"]
  UpdateConflicts --> Commit
  UpdateCursor --> Commit
  Commit --> Snapshot["Build MemorySnapshot"]
```

**Diagram sources**
- [replay.ts:201-490](file://packages/memory-core/src/replay.ts#L201-L490)

#### Scope Enforcement
The projection enforces that private scopes do not leak into shared snapshots:

- `agent_private`, `user_private`, and `portable_user` are treated as private.
- A shared durable event carrying a private scope is rejected.
- Workspace-scoped and session-scoped memories require the corresponding context identifiers.

**Section sources**
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)
- [memory-events.ts:60-120](file://packages/contracts/src/memory-events.ts#L60-L120)
- [replay.ts:140-180](file://packages/memory-core/src/replay.ts#L140-L180)
- [replay.ts:201-490](file://packages/memory-core/src/replay.ts#L201-L490)

### Memory Anchor Mapping
Anchors identify evidence without embedding source text. Supported kinds include file, symbol, commit, test, and session.

| Anchor kind | Required fields | Purpose |
|---|---|---|
| File | Path, content hash | Detect drift against local files. |
| Symbol | Path, symbol, content hash | Bind a memory to a symbol location. |
| Commit | Commit hash | Record the commit at which evidence was read. |
| Test | Test identifier, result code | Tie a memory to a test outcome. |
| Session | Session identifier | Reference a session as evidence. |

```mermaid
flowchart TD
  Anchor["MemoryAnchor"] --> File["File anchor<br/>path + contentHash"]
  Anchor --> Symbol["Symbol anchor<br/>path + symbol + contentHash"]
  Anchor --> Commit["Commit anchor<br/>commit"]
  Anchor --> Test["Test anchor<br/>testId + resultCode"]
  Anchor --> Session["Session anchor<br/>sessionId"]
```

**Diagram sources**
- [memory.ts:251-286](file://packages/contracts/src/memory.ts#L251-L286)

Anchors appear in memory proposals, items, and manifest summaries. Manifest anchors are intentionally smaller and must not smuggle source text.

**Section sources**
- [memory.ts:251-286](file://packages/contracts/src/memory.ts#L251-L286)
- [memory.ts:400-405](file://packages/contracts/src/memory.ts#L400-L405)
- [memory.ts:483-492](file://packages/contracts/src/memory.ts#L483-L492)

### Plan and Complex Nested Structures
The current repository snapshot exposes plan-related identifiers through contract ID schemas but does not define a standalone `Plan` domain entity in the collaboration-domain package. Relevant plan surface areas visible here include:

- `planStepIdSchema` in contract IDs.
- Plan category in index hit and context manifest schemas.
- Plan references in broader coordination and git contracts.

Because a complete `Plan` domain model is not present in the analyzed files, this document does not map a full plan persistence schema. Where plan data exists, it should follow the same principles used by other entities:

1. Define a pure domain type in the domain layer.
2. Validate with contract schemas.
3. Avoid embedding unbounded transcripts or credentials.
4. Use immutable updates and explicit rejection codes.

**Section sources**
- [ids.ts:10-26](file://packages/contracts/src/ids.ts#L10-L26)
- [schemas.ts:42-92](file://packages/contracts/src/schemas.ts#L42-L92)

### Bidirectional Mapping Between Zod Schemas and TypeScript Interfaces
CodeHaven uses a consistent pattern:

- Zod schemas define runtime validation.
- `z.infer<typeof schema>` derives TypeScript types.
- Domain code imports these types to stay aligned with contracts.
- Some domain modules also import raw schemas when validating external inputs.

Examples in this codebase:

- `DurableEvent` is inferred from `durableEventSchema`.
- `LaneEventEnvelope` and `LaneEventRecord` are inferred from lane event schemas.
- `MemoryEvent` is inferred from the discriminated memory event schema.
- `MemoryItem`, `MemoryClaim`, `MemoryAnchor`, and related types are inferred from memory schemas.

```mermaid
flowchart LR
  Zod["Zod Schema"] --> Infer["TypeScript Type via z.infer"]
  Infer --> Domain["Domain Function Parameters"]
  Infer --> Contracts["Contract API Surface"]
  Zod --> Validate["Runtime Validation"]
  Validate --> Error["Typed Rejection"]
```

**Diagram sources**
- [events.ts:30-66](file://packages/contracts/src/events.ts#L30-L66)
- [lane-events.ts:60-114](file://packages/contracts/src/lane-events.ts#L60-L114)
- [memory-events.ts:120-323](file://packages/contracts/src/memory-events.ts#L120-L323)
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

**Section sources**
- [events.ts:30-66](file://packages/contracts/src/events.ts#L30-L66)
- [lane-events.ts:60-114](file://packages/contracts/src/lane-events.ts#L60-L114)
- [memory-events.ts:120-323](file://packages/contracts/src/memory-events.ts#L120-L323)
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

## Dependency Analysis
The dependency direction is intentionally one-way at the package level:

```mermaid
graph LR
  Collaboration["collaboration-domain"] --> Contracts["@codehaven/contracts"]
  MemoryCore["memory-core"] --> Contracts["@codehaven/contracts"]
  Contracts --> Zod["Zod Runtime"]
```

- `collaboration-domain` depends on contract IDs and shared schemas.
- `memory-core` depends on contract memory types and events.
- `contracts` defines the shared vocabulary and validates data at boundaries.

```mermaid
graph TB
  CD_Index["collaboration-domain index"] --> CD_Session["session module"]
  CD_Index --> CD_Lanes["lanes module"]
  CD_Session --> C_Ids["contract ids"]
  CD_Session --> C_Schemas["contract schemas"]
  CD_Lanes --> C_Ids
  MC_Index["memory-core index"] --> MC_Replay["replay module"]
  MC_Replay --> C_MemoryTypes["memory types"]
  MC_Replay --> C_MemoryEvents["memory events"]
```

**Diagram sources**
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [session.ts:1-20](file://packages/collaboration-domain/src/session.ts#L1-L20)
- [lanes.ts:1-20](file://packages/collaboration-domain/src/lanes.ts#L1-L20)
- [replay.ts:1-30](file://packages/memory-core/src/replay.ts#L1-L30)

**Section sources**
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [session.ts:1-20](file://packages/collaboration-domain/src/session.ts#L1-L20)
- [lanes.ts:1-20](file://packages/collaboration-domain/src/lanes.ts#L1-L20)
- [replay.ts:1-30](file://packages/memory-core/src/replay.ts#L1-L30)

## Performance Considerations
Several patterns influence performance and safety:

- **Event size limits:** Durable event payloads are limited to 64 KiB and 64 keys.
- **Canonical serialization:** The memory replay canonicalizes event JSON to detect duplicate event IDs with different content.
- **Batch application:** Memory projection supports batch application with rollback-like behavior: if any event fails, none of the batch is committed.
- **Deterministic snapshots:** Snapshots sort items, claims, entities, edges, and conflicts by stable keys.
- **Private scope rejection:** Private scopes are rejected early during replay to avoid unnecessary projection work.
- **Lane replay pagination:** Lane replay pages are clamped to a maximum page size.

These choices reduce risk from oversized payloads, cyclic structures, nondeterministic ordering, and accidental leakage of private memory.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Domain Validation Failures
| Failure | Likely cause | Resolution |
|---|---|---|
| Invalid session | Missing or malformed workspace/session IDs or principals | Supply valid branded IDs and ensure every principal has a user ID and role. |
| Empty principals | No principals provided | Add at least one principal. |
| Duplicate principal | Same user appears twice | Remove duplicate user IDs. |
| Invalid goal | Empty, too long, or wrong type | Keep the goal between 1 and 500 characters. |
| Invalid base commit | Not a valid hex commit string | Use a 40- or 64-character hex commit identifier. |
| Private payload in lane join | Input contains hidden private fields | Sanitize lane join input before calling the registry. |
| Session closed | Lane join attempted after session close | Create a new session or reuse only allowed state. |
| Lane already joined | Duplicate lane ID | Ensure each lane ID is unique per session. |
| Lane left | New event sent after lane leave | Treat lane-left as terminal for new events. |

**Section sources**
- [session.ts:78-121](file://packages/collaboration-domain/src/session.ts#L78-L121)
- [lanes.ts:85-139](file://packages/collaboration-domain/src/lanes.ts#L85-L139)

### Common Persistence and Replay Failures
| Failure | Meaning | Resolution |
|---|---|---|
| Duplicate event | Same event ID applied again with identical content | Safe retry; no change applied. |
| Event ID reuse | Same event ID applied with different content | Do not reuse IDs for different payloads. |
| Sequence gap | Event sequence skipped | Deliver missing events or rebuild from a known baseline. |
| Out of order | Event arrived earlier than expected | Buffer and reorder according to sequence. |
| Private scope | Shared event carries private scope | Fix producer to remove private scopes from shared logs. |
| Too large payload | Event payload exceeds byte limit | Reduce payload size or split information. |
| Too many payload keys | Event payload exceeds key count limit | Flatten or restructure payload. |
| Human actor required | Agent tried to settle a shared memory | Require a human or system actor for approval-like events. |

**Section sources**
- [events.ts:10-66](file://packages/contracts/src/events.ts#L10-L66)
- [replay.ts:420-490](file://packages/memory-core/src/replay.ts#L420-L490)
- [memory-events.ts:201-323](file://packages/contracts/src/memory-events.ts#L201-L323)

### Consistency Rules for Immutable Domain Entities
- Never mutate an existing domain record; always return a new record.
- Inject clocks where timestamps are created so tests and retries are deterministic.
- Use rejection codes instead of throwing arbitrary errors at boundaries.
- Keep secrets out of all persisted and wire shapes.
- Validate with Zod at every public boundary.
- Keep free-text fields bounded and screened for credential-shaped values.
- Treat private scopes as ownership boundaries, not just visibility labels.

**Section sources**
- [session.ts:100-137](file://packages/collaboration-domain/src/session.ts#L100-L137)
- [lanes.ts:85-139](file://packages/collaboration-domain/src/lanes.ts#L85-L139)
- [memory.ts:36-46](file://packages/contracts/src/memory.ts#L36-L46)
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

## Conclusion
CodeHaven’s mapping strategy separates concerns cleanly:

- The collaboration-domain package owns immutable session and lane state with explicit validation and rejection codes.
- The contracts package owns the wire, storage, and validation vocabulary through Zod schemas and derived TypeScript types.
- The memory-core package reconstructs consistent snapshots from durable events, enforcing sequence integrity, scope boundaries, and conflict semantics.

Complex nested structures like sessions, lanes, memory items, and anchors are serialized through well-defined contracts rather than ad hoc database mappings. This makes reconstruction reliable, replay deterministic, and security properties such as secret screening and private scope enforcement easier to audit.

[No sources needed since this section summarizes without analyzing specific files]