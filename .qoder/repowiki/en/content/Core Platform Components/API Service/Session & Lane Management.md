# Session & Lane Management

<cite>
**Referenced Files in This Document**
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [delivery.ts](file://packages/collaboration-domain/src/delivery.ts)
- [context-package.ts](file://packages/collaboration-domain/src/context-package.ts)
- [resource-overlap.ts](file://packages/collaboration-domain/src/resource-overlap.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)
- [index.ts (collaboration-domain)](file://packages/collaboration-domain/src/index.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
- [2026-10-26-cp5.7-lane-surface.md](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md)
- [2026-10-31-cp6.7-6.9-snapshot-publish.md](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md)
</cite>

## Update Summary
**Changes Made**
- Added snapshot-based synchronization section documenting publish, review, and apply transitions
- Updated authorization matrix to include new snapshot actions
- Enhanced coordination engine documentation with snapshot workflow integration
- Added evidence references for CP6.7–6.9 snapshot publish implementation

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Snapshot-Based Synchronization](#snapshot-based-synchronization)
7. [Dependency Analysis](#dependency-analysis)
8. [Performance Considerations](#performance-considerations)
9. [Troubleshooting Guide](#troubleshooting-guide)
10. [Conclusion](#conclusion)

## Introduction
This document explains the collaborative session and lane management model implemented in the collaboration domain package and its contracts. The system models a workspace session as a bounded coordination boundary shared by one or more lanes, where each lane represents an isolated agent workstream. Coordination decisions—intent publication, resource claims, handoffs, pauses, checkpoints, approvals, and **snapshot-based synchronization**—are recorded as an ordered event log so that multiple lanes can coordinate safely and durable state can be reconstructed from events.

The documentation covers:
- The session lifecycle from creation to closure.
- Lane membership and agent status tracking.
- The coordination engine's mutation surface and event types.
- **New**: Snapshot-based synchronization with publish, review, and apply transitions coordinating work through committed metadata rather than direct file sharing.
- The event sourcing pattern used for durable replay and conflict handling.
- How sessions coordinate multiple lanes and support handoffs between agents.
- The separate durable lane-event stream used for normalized agent progress.
- Concurrency, ordering, consistency guarantees, and debugging guidance.

## Project Structure
The relevant implementation lives in two layers:

- **Contracts layer**: type-safe schemas and enum-based constants describing coordination resources, claims, intents, handoffs, checkpoints, events, and the durable lane-event transport envelope.
- **Collaboration domain layer**: pure in-memory implementations of session records, lane registry, coordination engine, delivery bus, session context builder, resource overlap/conflict helpers, and identity/authorization for snapshot operations.

```mermaid
graph TB
  subgraph "Contracts"
    C_coord["coordination.ts"]
    C_lane["lane-events.ts"]
  end

  subgraph "Collaboration Domain"
    S_session["session.ts"]
    L_lanes["lanes.ts"]
    E_engine["engine.ts"]
    D_delivery["delivery.ts"]
    X_context["context-package.ts"]
    R_overlap["resource-overlap.ts"]
    I_actions["identity/actions.ts"]
  end

  C_coord --> E_engine
  C_lane --> E_engine
  S_session --> L_lanes
  S_session --> X_context
  R_overlap --> E_engine
  D_delivery --> E_engine
  I_actions --> E_engine
```

**Diagram sources**
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [delivery.ts](file://packages/collaboration-domain/src/delivery.ts)
- [context-package.ts](file://packages/collaboration-domain/src/context-package.ts)
- [resource-overlap.ts](file://packages/collaboration-domain/src/resource-overlap.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)

**Section sources**
- [index.ts (collaboration-domain):1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)

## Core Components
The collaboration domain exposes six core concerns:

| Component | Responsibility | Key Types / Methods |
|---|---|---|
| Session | Bounded goal, base commit, principals, open/closed state | `createSession`, `closeSession`, `isSessionPrincipal` |
| Lane Registry | Per-session lane membership and agent status | `join`, `leave`, `setAgentStatus`, `lane`, `lanes` |
| Coordination Engine | Intent publication, resource claims, handoffs, pauses, checkpoints, approvals, event replay | `publishIntent`, `requestResources`, `releaseClaim`, `approveClaim`, `publishHandoff`, `pauseLane`, `decideCheckpoint`, `applyEvents`, `snapshot`, `eventsAfter` |
| Delivery Bus | Fan-out of committed coordination events and ordered client-side cursor | `publishResult`, `subscribe`, `createEventCursor` |
| Context Builder | Derives per-lane shared session context without leaking private data | `buildSessionContext` |
| Resource Overlap | Canonical key computation and overlap/conflict checks | `canonicalResourceKey`, `resourcesOverlap`, `operationsConflict`, `resourcesConflict` |
| Identity Actions | Authorization matrix for workspace and snapshot operations | `WorkspaceAction`, `AUTHORIZABLE_RESOURCE_KINDS`, `WORKSPACE_ACTION_MATRIX` |

These components are intentionally layered: lanes track membership; the engine owns coordination state; the delivery bus publishes only after mutations commit; the context builder derives a safe read-only view for lanes; identity actions provide authorization for snapshot-based synchronization workflows.

**Section sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [engine.ts:101-119](file://packages/collaboration-domain/src/engine.ts#L101-L119)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

## Architecture Overview
At runtime, a session is created once and shared by lanes. Each lane belongs to an actor and provider process and has a small agent-status projection. Before execution, a lane publishes an intent declaring resources it needs. Other lanes then request claims over those resources. Conflicts may result in waiting, approval-mode coordination, handoffs, pauses, or checkpoints. All coordination mutations produce typed, sequenced events.

**Updated** The architecture now includes snapshot-based synchronization where lanes coordinate through committed metadata rather than direct file sharing, using publish, review, and apply transitions.

```mermaid
sequenceDiagram
  participant Producer as "Lane Producer"
  participant Engine as "CoordinationEngine"
  participant Bus as "CoordinationBus"
  participant Subscriber as "Observer"

  Producer->>Engine: publishIntent(intent)
  Engine-->>Producer: { ok, intentRecord, events }
  Engine->>Bus: publishResult({ events })
  Bus-->>Subscriber: events

  Producer->>Engine: requestResources(request)
  Engine-->>Producer: { ok|waiting|conflict, claimDecision, events }
  Engine->>Bus: publishResult({ events })
  Bus-->>Subscriber: events

  Note over Engine,Subscriber: Handoffs, pauses, checkpoints, approvals<br/>follow the same event-return + bus-delivery pattern.
  
  Note over Engine,Subscriber: Snapshot-based synchronization:<br/>publish → review → apply transitions
```

**Diagram sources**
- [engine.ts:630-674](file://packages/collaboration-domain/src/engine.ts#L630-L674)
- [engine.ts:676-799](file://packages/collaboration-domain/src/engine.ts#L676-L799)
- [delivery.ts:14-33](file://packages/collaboration-domain/src/delivery.ts#L14-L33)

### Event Ordering and Replay Guarantees
- Every coordination event has a monotonically increasing `sequence` within the engine's event list.
- Mutations append events through `appendEvent`, which rejects duplicate IDs and non-monotonic sequences.
- `applyEvents` replays incoming events into the in-memory projection and requires strict sequence continuity.
- `eventsAfter(sequence)` returns all events newer than a given sequence for downstream persistence or replication.

```mermaid
flowchart TD
  Start(["Mutation"]) --> Validate["Validate input and ownership"]
  Validate --> Mutate["Update intents, claims, handoffs, checkpoints, lane states"]
  Mutate --> Append["appendEvent(type, actorId, payload)"]
  Append --> Dedupe{"Duplicate eventId?"}
  Dedupe -->|Yes| Conflict["Return conflict"]
  Dedupe -->|No| Monotonic{"Sequence monotonic?"}
  Monotonic -->|No| Conflict
  Monotonic -->|Yes| Emit["Append to events list"]
  Emit --> Return["Return result with events"]
```

**Diagram sources**
- [engine.ts:305-344](file://packages/collaboration-domain/src/engine.ts#L305-L344)
- [engine.ts:1746-1776](file://packages/collaboration-domain/src/engine.ts#L1746-L1776)

**Section sources**
- [engine.ts:305-344](file://packages/collaboration-domain/src/engine.ts#L305-L344)
- [engine.ts:1746-1776](file://packages/collaboration-domain/src/engine.ts#L1746-L1776)

## Detailed Component Analysis

### Session Lifecycle
A session is the bounded coordination scope for one workspace. It carries:
- Workspace and session identifiers.
- A bounded human-readable goal.
- One base commit shared by all lanes.
- Principals authorized to participate.
- An open or closed state.

Creation validates:
- Workspace ID, session ID, principal array shape, and principal identity/role fields.
- No empty or duplicate principals.
- Goal length bounds.
- Base commit format.

Closing is idempotent: reopening a closed session is not supported by this module; closing an already closed session returns the unchanged record. Membership helpers let callers check whether a user is a session principal and retrieve their role.

```mermaid
stateDiagram-v2
  [*] --> Open : "createSession succeeds"
  Open --> Closed : "closeSession"
  Closed --> Closed : "closeSession again"
```

**Diagram sources**
- [session.ts:19-35](file://packages/collaboration-domain/src/session.ts#L19-L35)
- [session.ts:55-118](file://packages/collaboration-domain/src/session.ts#L55-L118)
- [session.ts:120-137](file://packages/collaboration-domain/src/session.ts#L120-L137)

**Section sources**
- [session.ts:19-35](file://packages/collaboration-domain/src/session.ts#L19-L35)
- [session.ts:55-118](file://packages/collaboration-domain/src/session.ts#L55-L118)
- [session.ts:120-137](file://packages/collaboration-domain/src/session.ts#L120-L137)

### Lane Membership and Agent Status
Each lane is a per-agent-process workstream inside a session. The lane registry tracks:
- Lane identifier.
- Actor and provider identifiers.
- Agent capabilities.
- Agent status: idle, working, waiting, interrupted.
- Join and optional leave timestamps.

Join validation rejects:
- Private payloads.
- Invalid lane, actor, provider, or capability shapes.
- Closed sessions.
- Non-principal actors.
- Duplicate lane identifiers.

Leave and agent-status updates are guarded by presence and left-state checks. Leave is idempotent.

```mermaid
flowchart TD
  Join["Lane join(input)"] --> CheckPrivate["Reject private payload"]
  CheckPrivate --> ValidateSchema["Validate laneId, actorId, providerId, capabilities"]
  ValidateSchema --> SessionOpen{"Session open?"}
  SessionOpen -->|No| RejectClosed["Reject session-closed"]
  SessionOpen -->|Yes| PrincipalCheck{"Actor is session principal?"}
  PrincipalCheck -->|No| RejectUnauthorized["Reject actor-not-authorized"]
  PrincipalCheck -->|Yes| DuplicateCheck{"Lane already joined?"}
  DuplicateCheck -->|Yes| RejectDuplicate["Reject lane-already-joined"]
  DuplicateCheck -->|No| CreateRecord["Create LaneRecord with agentStatus=idle"]
```

**Diagram sources**
- [lanes.ts:22-58](file://packages/collaboration-domain/src/lanes.ts#L22-L58)
- [lanes.ts:72-104](file://packages/collaboration-domain/src/lanes.ts#L72-L104)

**Section sources**
- [lanes.ts:22-58](file://packages/collaboration-domain/src/lanes.ts#L22-L58)
- [lanes.ts:72-104](file://packages/collaboration-domain/src/lanes.ts#L72-L104)

### Coordination Engine: Intent, Claims, Handoffs, Pauses, Checkpoints
The coordination engine is the single authority for lane coordination state: active, waiting, paused, released, completed. Its public methods model the lifecycle of collaborative work:

| Operation | Purpose | Main Outcome |
|---|---|---|
| `publishIntent` | Declares a lane's bounded goal and requested resources | Emits `intent.published`; initializes current intent per lane |
| `requestResources` | Requests a claim over one or more resources | Emits `claim.requested`; may grant, wait, or conflict |
| `releaseClaim` | Releases a granted claim | Emits `claim.released` |
| `approveClaim` | Approves a waiting approval-mode claim | Emits `claim.approved`; wakes eligible FIFO waiters |
| `publishHandoff` | Transfers claims and decision evidence to another lane | Emits `handoff.published` |
| `pauseLane` | Records a checkpoint with reason, inspected keys, and recovery instruction | Emits `lane.paused` |
| `decideCheckpoint` | Accepts, rejects, transfers, or leaves a checkpoint unresolved | Emits `checkpoint.decided`; may transfer claims |
| `applyEvents` | Replays a durable event stream into the projection | Reconstructs intents, claims, handoffs, checkpoints, lane states |
| `snapshot` | Exposes current projections for diagnostics or persistence | Includes last event sequence |
| `eventsAfter` | Returns events newer than a sequence | Used by downstream stores or streams |

```mermaid
classDiagram
  class CoordinationEngine {
    +publishIntent(input)
    +requestResources(input)
    +releaseClaim(claimId, laneId)
    +approveClaim(claimId, laneId, approverId)
    +publishHandoff(input)
    +pauseLane(input)
    +decideCheckpoint(input)
    +applyEvents(events)
    +snapshot()
    +eventsAfter(sequence)
  }

  class IntentRecord
  class ClaimRecord
  class HandoffRecord
  class CheckpointRecord
  class CoordinationSnapshot

  CoordinationEngine --> IntentRecord : "creates"
  CoordinationEngine --> ClaimRecord : "creates/releases/approves/transfers"
  CoordinationEngine --> HandoffRecord : "creates"
  CoordinationEngine --> CheckpointRecord : "pauses/decides"
  CoordinationEngine --> CoordinationSnapshot : "projects"
```

**Diagram sources**
- [engine.ts:101-119](file://packages/collaboration-domain/src/engine.ts#L101-L119)
- [engine.ts:630-674](file://packages/collaboration-domain/src/engine.ts#L630-L674)
- [engine.ts:676-799](file://packages/collaboration-domain/src/engine.ts#L676-L799)
- [engine.ts:801-842](file://packages/collaboration-domain/src/engine.ts#L801-L842)
- [engine.ts:844-900](file://packages/collaboration-domain/src/engine.ts#L844-L900)
- [engine.ts:902-978](file://packages/collaboration-domain/src/engine.ts#L902-L978)
- [engine.ts:980-1104](file://packages/collaboration-domain/src/engine.ts#L980-L1104)
- [engine.ts:1107-1133](file://packages/collaboration-domain/src/engine.ts#L1107-L1133)

#### Resource Overlap and Conflict Resolution
Two resources can overlap even if they are not identical. The overlap logic treats:
- Memory resources as overlapping only when both kind and key match.
- File and directory resources using ancestor relationships.
- Other resource kinds as overlapping only on exact kind and key.

Operations conflict unless both are shared reads. This distinction lets the engine allow concurrent readers while serializing writers, approvals, exclusives, and mixed operations.

```mermaid
flowchart TD
  Left["Left resource"] --> Overlap["resourcesOverlap(left, right)"]
  Right["Right resource"] --> Overlap
  Overlap --> OpConflict{"operationsConflict(left, right)"}
  OpConflict -->|True| Conflict["resourcesConflict = true"]
  OpConflict -->|False| NoConflict["resourcesConflict = false"]
```

**Diagram sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

**Section sources**
- [engine.ts:101-119](file://packages/collaboration-domain/src/engine.ts#L101-L119)
- [engine.ts:305-344](file://packages/collaboration-domain/src/engine.ts#L305-L344)
- [engine.ts:630-674](file://packages/collaboration-domain/src/engine.ts#L630-L674)
- [engine.ts:676-799](file://packages/collaboration-domain/src/engine.ts#L676-L799)
- [engine.ts:801-900](file://packages/collaboration-domain/src/engine.ts#L801-L900)
- [engine.ts:902-1133](file://packages/collaboration-domain/src/engine.ts#L902-L1133)
- [engine.ts:1746-L1795](file://packages/collaboration-domain/src/engine.ts#L1746-L1795)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

### Event Types and Event Sourcing
The coordination event schema defines a discriminated union over coordination facts. Event types include:
- Intent publication.
- Claim requested, granted, waiting, approved, paused, released, transferred, replacement-granted.
- Handoff published.
- Lane paused.
- Checkpoint decided.
- Memory coordination variants for memory fabric integration.

Every event contains:
- Global event ID.
- Schema version.
- Workspace and session identifiers.
- Sequence number.
- Actor ID.
- Occurred timestamp.
- Typed payload.

The engine's internal event list is immutable after append. Cloning occurs around intents, claims, handoffs, checkpoints, and events to prevent shared-mutation bugs.

```mermaid
erDiagram
  COORDINATION_EVENT {
    string eventId PK
    number schemaVersion
    string workspaceId
    string sessionId
    number sequence
    string actorId
    string occurredAt
    string type
    json payload
  }

  INTENT_RECORD {
    string intentId PK
    string workspaceId
    string sessionId
    string laneId
    string actorId
    string providerId
    string goal
    json resources
    json expectedChecks
    string createdAt
  }

  CLAIM_RECORD {
    string claimId PK
    string intentId FK
    string workspaceId
    string sessionId
    string laneId
    string actorId
    json resource
    string state
    string requestedAt
    string updatedAt
  }

  HANDOFF_RECORD {
    string handoffId PK
    string workspaceId
    string sessionId
    string laneId
    string actorId
    json claimIds
    json resourceKeys
    json decisionCodes
    json checks
    json unresolvedCodes
    string createdAt
  }

  CHECKPOINT_RECORD {
    string checkpointId PK
    string workspaceId
    string sessionId
    string laneId
    json resourceKeys
    string state
    string reasonCode
    string recoveryInstruction
    json anchor
    string createdAt
    json decision
  }

  COORDINATION_EVENT ||--o{ INTENT_RECORD : "references"
  COORDINATION_EVENT ||--o{ CLAIM_RECORD : "references"
  COORDINATION_EVENT ||--o{ HANDOFF_RECORD : "references"
  COORDINATION_EVENT ||--o{ CHECKPOINT_RECORD : "references"
```

**Diagram sources**
- [coordination.ts:200-733](file://packages/contracts/src/coordination.ts#L200-L733)
- [coordination.ts:734-764](file://packages/contracts/src/coordination.ts#L734-L764)
- [engine.ts:247-303](file://packages/collaboration-domain/src/engine.ts#L247-L303)

**Section sources**
- [coordination.ts:200-733](file://packages/contracts/src/coordination.ts#L200-L733)
- [coordination.ts:734-764](file://packages/contracts/src/coordination.ts#L734-L764)
- [engine.ts:247-303](file://packages/collaboration-domain/src/engine.ts#L247-L303)

### Durable Lane Events and Replay
Beyond coordination events, normalized agent progress uses a separate durable lane-event stream defined by the lane-event contract. This separation avoids mixing provider-run history with the coordination activity log.

Key properties:
- `eventId` is the immutable idempotency key.
- `runId` is a fresh CodeHaven run identifier for each execution.
- `runSequence` is the producer's per-run positive integer starting at 1.
- `laneSequence` is the server-assigned strictly increasing cursor stored durably.
- Replay pages use `nextCursor`, `latest`, and `caughtUp`.
- Conflicts include reused event IDs with different content, non-sequential run numbers, and new events for a lane that has left.

```mermaid
flowchart TD
  Producer["Lane producer"] --> Envelope["Build LaneEventEnvelope<br/>eventId, runId, runSequence, normalized event"]
  Envelope --> Server["Server append"]
  Server --> Store["Durable lane_events row"]
  Store --> Cursor["Assign laneSequence"]
  Cursor --> Response["Return success or machine-readable conflict"]

  Client["Lane consumer"] --> Replay["GET events after N"]
  Replay --> Page["Page of events with nextCursor, latest, caughtUp"]
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Delivery Bus and Ordered Client Cursors
The delivery bus ensures that observers receive only events attached to successful results. The "broadcast only after commit" rule is enforced by construction because the engine returns events only after appending them, and the bus delivers exactly those events.

Client-side cursors deduplicate by event ID and enforce ordering:
- Exact next sequence → applied.
- Higher received sequence → gap.
- Lower received sequence → delayed.
- Duplicate ID → duplicate.

```mermaid
flowchart TD
  Result["CoordinationResult with events"] --> Bus["CoordinationBus.publishResult"]
  Bus --> Subscribers["Subscribers receive events"]

  Cursor["EventCursor.apply(event)"] --> Seen{"event.id seen?"}
  Seen -->|Yes| Duplicate["duplicate"]
  Seen -->|No| Expected{"sequence == next?"}
  Expected -->|Yes| Applied["applied"]
  Expected -->|No| Delayed{"received > expected?"}
  Delayed -->|Yes| Gap["gap"]
  Delayed -->|No| Delay["delayed"]
```

**Diagram sources**
- [delivery.ts:14-33](file://packages/collaboration-domain/src/delivery.ts#L14-L33)
- [delivery.ts:35-85](file://packages/collaboration-domain/src/delivery.ts#L35-L85)

**Section sources**
- [delivery.ts:14-33](file://packages/collaboration-domain/src/delivery.ts#L14-L33)
- [delivery.ts:35-85](file://packages/collaboration-domain/src/delivery.ts#L35-L85)

### Shared Session Context for Lanes
Before a lane executes, it receives a derived session context containing:
- Workspace and session identifiers.
- Lane identifier.
- Session goal.
- Base commit.
- Allowed resource kinds derived from the contracts schema.
- Memory manifest references as hashes and bounded metadata.

The builder validates the lane identity, goal bounds, and manifest shape, rejecting unknown or unbounded fields to prevent accidental leakage of statements, prompts, transcripts, or credentials.

**Section sources**
- [context-package.ts:18-40](file://packages/collaboration-domain/src/context-package.ts#L18-L40)
- [context-package.ts:63-123](file://packages/collaboration-domain/src/context-package.ts#L63-L123)
- [session.ts:23-35](file://packages/collaboration-domain/src/session.ts#L23-L35)

## Snapshot-Based Synchronization

**New Section** The collaboration domain now supports snapshot-based synchronization, enabling lanes to coordinate work through committed metadata rather than direct file sharing. This pattern introduces three distinct transitions: publish, review, and apply.

### Authorization Matrix for Snapshots
The identity system has been extended with three new workspace actions:

| Action | Description | Authorized Roles |
|---|---|---|
| `snapshot.read` | Read snapshot metadata and state | All roles |
| `snapshot.publish` | Publish a new snapshot from a lane | Owner, Editor |
| `snapshot.review` | Review and approve pending snapshots | Owner, Editor |
| `snapshot.apply` | Apply approved snapshots to target lanes | Owner, Editor |

```mermaid
stateDiagram-v2
  [*] --> Published : "snapshot.publish"
  Published --> UnderReview : "snapshot.review"
  UnderReview --> Approved : "snapshot.review"
  UnderReview --> Rejected : "snapshot.review"
  Approved --> Applied : "snapshot.apply"
  Rejected --> [*]
  Applied --> [*]
```

**Diagram sources**
- [actions.ts:32-34](file://packages/collaboration-domain/src/identity/actions.ts#L32-L34)
- [actions.ts:111-113](file://packages/collaboration-domain/src/identity/actions.ts#L111-L113)

### Snapshot Workflow Integration
Snapshot synchronization integrates with the existing coordination engine through:

1. **Publish Phase**: Lanes create snapshots of their current state and metadata, emitting `snapshot.published` events.
2. **Review Phase**: Other participants review the snapshot for conflicts and approval.
3. **Apply Phase**: Approved snapshots are applied to target lanes, updating their state through the coordination engine.

The snapshot workflow complements the existing intent/claim/handoff patterns by providing a higher-level abstraction for coordinated state changes across multiple lanes.

### Metadata-First Coordination
Unlike direct file sharing, snapshot-based synchronization coordinates work through:

- **Committed Metadata**: Snapshots contain structured metadata about the intended changes, not the actual file contents.
- **Conflict Detection**: The system detects conflicts between snapshots and existing lane state before application.
- **Audit Trail**: All snapshot transitions are recorded as coordination events for full auditability.
- **Lane Isolation**: Each lane maintains its own snapshot state, preventing cross-lane contamination.

**Section sources**
- [actions.ts:32-34](file://packages/collaboration-domain/src/identity/actions.ts#L32-L34)
- [actions.ts:111-113](file://packages/collaboration-domain/src/identity/actions.ts#L111-L113)
- [2026-10-31-cp6.7-6.9-snapshot-publish.md:164](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md#L164)

## Dependency Analysis
The collaboration domain has clear inward dependencies on contracts and outward exports for consumers.

```mermaid
graph LR
  Contracts["contracts/src/*.ts"] --> Collaboration["collaboration-domain/src/*"]
  Collaboration --> Index["collaboration-domain/src/index.ts"]
  Session["session.ts"] --> Lanes["lanes.ts"]
  Session --> Context["context-package.ts"]
  ResourceOverlap["resource-overlap.ts"] --> Engine["engine.ts"]
  Delivery["delivery.ts"] --> Engine
  IdentityActions["identity/actions.ts"] --> Engine
```

**Diagram sources**
- [index.ts (collaboration-domain):1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [engine.ts:1-119](file://packages/collaboration-domain/src/engine.ts#L1-L119)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

### Coupling and Cohesion
- **Low coupling to external systems**: The domain package is in-memory and parameterized by clocks and ID generators.
- **High cohesion**: Each file owns one responsibility—session records, lane membership, coordination mutations, delivery, context derivation, resource overlap, or identity/authorization.
- **Single source of truth for resource kinds**: The context builder derives allowed resource kinds from the contracts schema rather than duplicating a hard-coded list.
- **Clear boundaries**: Lane registry writes no coordination state; engine emits no lane-membership state; delivery bus only fans out committed results; identity actions provide authorization boundaries.

**Section sources**
- [lanes.ts:10-21](file://packages/collaboration-domain/src/lanes.ts#L10-L21)
- [context-package.ts:49-57](file://packages/collaboration-domain/src/context-package.ts#L49-L57)
- [delivery.ts:19-24](file://packages/collaboration-domain/src/delivery.ts#L19-L24)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

## Performance Considerations
- **Event cloning**: The engine clones intents, claims, handoffs, checkpoints, and events to avoid shared mutable state during replay and snapshotting. This improves safety but adds allocation cost proportional to the size of affected structures.
- **Linear event filtering**: `eventsAfter` filters the entire event list, making it O(n) in the number of stored events. For long-lived sessions, downstream stores should persist snapshots and only fetch deltas.
- **In-memory state maps**: Intents, claims, handoffs, checkpoints, lane states, and request groups use maps or arrays. Operations such as searching for current claims or pending request groups are generally O(k) in the number of related objects.
- **Backoff helper**: The delivery cursor includes a bounded exponential backoff helper for retry scenarios, clamped to a maximum delay.
- **Snapshot overhead**: Snapshot operations add additional metadata processing but enable more efficient coordination patterns for complex multi-lane workflows.

Recommended practices:
- Keep batches of `applyEvents` aligned with transaction boundaries.
- Persist engine snapshots and resume from `lastEventSequence`.
- Avoid repeatedly scanning large event lists from the UI; prefer cursor-based queries.
- Use lane-scoped replay for agent-run history instead of broadcasting every lane event globally.
- Leverage snapshot-based synchronization for coordinated multi-lane changes to reduce contention.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Session Issues
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Session creation fails immediately | Invalid workspace/session IDs, missing principals, duplicate principals, invalid goal, or invalid base commit | Fix the earliest reported rejection code in order: invalid session, empty principals, duplicate principal, invalid goal, invalid base commit |
| Lane join rejected as session-closed | The session was already closed before joining | Create a new session or ensure join happens while the session is open |
| Lane join rejected as actor-not-authorized | The actor is not listed as a session principal | Add the actor to the session's principals before creating the session |
| Lane join rejected as lane-already-joined | The same `laneId` was used twice | Mint a unique lane identifier per agent process |

**Section sources**
- [session.ts:55-118](file://packages/collaboration-domain/src/session.ts#L55-L118)
- [lanes.ts:72-104](file://packages/collaboration-domain/src/lanes.ts#L72-L104)

### Coordination Conflicts
| Symptom | Meaning | Recommended Action |
|---|---|---|
| `private-payload` | Input contained fields considered sensitive, such as prompt, transcript, stdout, credential, or source | Remove private fields before calling the engine |
| `claim-not-found` or `claim-owner-mismatch` | Release or approval was called with wrong claim or lane | Verify claim identity and lane ownership |
| `conflict` on resource requests | Overlapping resources with conflicting operations or modes | Serialize writers, use shared reads where possible, or redesign resource granularity |
| `invalid-event` or `event-sequence-not-monotonic` | Replayed or persisted event batch has bad structure or gaps | Repair the event stream and restart replay from the last known good sequence |

**Section sources**
- [engine.ts:305-344](file://packages/collaboration-domain/src/engine.ts#L305-L344)
- [engine.ts:801-842](file://packages/collaboration-domain/src/engine.ts#L801-L842)
- [engine.ts:1746-1776](file://packages/collaboration-domain/src/engine.ts#L1746-L1776)

### Snapshot Synchronization Issues
| Symptom | Meaning | Recommended Action |
|---|---|---|
| `unknown_action` | Attempted to perform an unauthorized snapshot operation | Verify the caller has appropriate workspace role for the action |
| `snapshot-conflict` | Snapshot conflicts with existing lane state | Review the conflict details and resolve before reattempting |
| `review-required` | Snapshot requires manual review before application | Route to reviewer queue and await approval |
| `apply-failed` | Snapshot application failed due to lane state changes | Retry after resolving underlying conflicts |

**Section sources**
- [actions.ts:32-34](file://packages/collaboration-domain/src/identity/actions.ts#L32-L34)
- [actions.ts:111-113](file://packages/collaboration-domain/src/identity/actions.ts#L111-L113)

### Lane Event Delivery Problems
| Symptom | Meaning | Recommended Action |
|---|---|---|
| `event_id_reused` | Same event ID sent with different content | Treat as a collision; do not silently retry with changed content |
| `run_sequence_conflict` | Run sequence is not the expected next value for that run | Restart the run with a new `runId` and reset `runSequence` to 1 |
| `lane_left` | New event appended after the lane has left | Do not start new runs; only terminal completion may finish an in-flight run under shutdown rules |
| Cursor reports `gap` or `delayed` | Client received out-of-order or future events | Pause application, request replay from `after=expected-1`, and handle duplicates |

**Section sources**
- [lane-events.ts:83-114](file://packages/contracts/src/lane-events.ts#L83-L114)
- [ADR-0009-dedicated-durable-lane-events.md:79-140](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L79-L140)
- [delivery.ts:35-85](file://packages/collaboration-domain/src/delivery.ts#L35-L85)

### Debugging Lane Execution
Use these artifacts together:
1. **Lane membership**: Inspect `LaneRecord` values via the lane registry to verify actor, provider, capabilities, and agent status.
2. **Coordination snapshot**: Call `engine.snapshot()` to see active lanes, claims, handoffs, checkpoints, approvals, and last event sequence.
3. **Event log**: Use `engine.eventsAfter(lastKnownSequence)` to inspect coordination history.
4. **Durable lane events**: Use the lane-event replay surface to inspect normalized agent progress and terminal outcomes.
5. **Snapshot audit trail**: Review snapshot publish, review, and apply events for coordination workflow analysis.
6. **Evidence documents**: The CP5.7 lane-surface evidence demonstrates how lane listing, prioritization, termination, and privacy boundaries are validated.

**Section sources**
- [lanes.ts:94-139](file://packages/collaboration-domain/src/lanes.ts#L94-L139)
- [engine.ts:1355-1358](file://packages/collaboration-domain/src/engine.ts#L1355-L1358)
- [engine.ts:1792-1795](file://packages/collaboration-domain/src/engine.ts#L1792-L1795)
- [2026-10-26-cp5.7-lane-surface.md:1-60](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md#L1-L60)

## Conclusion
The collaboration domain models collaborative agent work as a layered system:

- Sessions define the bounded coordination boundary.
- Lanes represent isolated agent workstreams with membership and lightweight agent-status state.
- The coordination engine serializes multi-lane interactions through intents, claims, handoffs, pauses, checkpoints, and approvals.
- **New**: Snapshot-based synchronization enables coordinated work through committed metadata with publish, review, and apply transitions.
- All coordination mutations emit typed, sequenced events, enabling durable replay and consistent reconstruction.
- The delivery bus enforces broadcast-after-commit semantics for observers.
- The durable lane-event stream separates normalized agent-run history from the coordination activity log.
- Resource overlap and operation-mode logic provide fine-grained concurrency control.
- Identity and authorization provide secure boundaries for snapshot operations.

For production use, combine engine snapshots, event replay, lane-event replay, lane membership state, and snapshot audit trails to build robust lane orchestration, handoff workflows, and debugging tooling. The snapshot-based synchronization pattern provides an additional coordination mechanism for complex multi-lane workflows that benefit from metadata-first collaboration rather than direct file sharing.

[No sources needed since this section summarizes without analyzing specific files]