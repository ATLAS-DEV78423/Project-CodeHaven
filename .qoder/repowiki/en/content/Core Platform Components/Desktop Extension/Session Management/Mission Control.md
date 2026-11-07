# Mission Control

<cite>
**Referenced Files in This Document**   
- [main.ts](file://apps/api/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [memory-core index.ts](file://packages/memory-core/src/index.ts)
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
This document explains the mission control subsystem that orchestrates multi-agent workflows across lanes, sessions, plans, and durable event streams. The system coordinates parallel agent work through structured handoffs, resource claims, checkpoints, and lane state transitions while preserving consistency through an event-driven coordination engine and a typed wire protocol shared between the backend, desktop extension, and local agent bridge.

At a high level:
- A **session** groups participants, a bounded goal, and one base commit for all lanes.
- A **lane** is an execution context for one agent or provider process.
- A **plan** defines ordered steps and dependencies that constrain when tasks may start.
- The **coordination engine** models intents, resource claims, handoffs, and checkpoints with deterministic events.
- **Lane events** carry provider status updates into a durable, replayable log.
- The **realtime stream** fans out activity and lane notifications to connected clients.
- The **bridge wire protocol** structures commands and results exchanged between the desktop extension and local agent bridge.

## Project Structure
The relevant code is split between the API application (orchestration, authorization, persistence wiring, and HTTP/SSE endpoints) and reusable packages (domain logic, contracts, agent adapters, and memory utilities).

```mermaid
graph TB
  Client["Client / Desktop Extension"] --> Server["API Server"]
  Server --> Sessions["Session & Lane Service"]
  Server --> Plan["Plan Service"]
  Server --> LaneEvents["Lane Event Service"]
  Server --> Realtime["Realtime Stream"]
  Server --> CoordinationEngine["Coordination Engine"]
  CoordinationEngine --> Contracts["Contracts"]
  Server --> Contracts
  Server --> MemoryCore["Memory Core"]
  LocalBridge["Local Agent Bridge"] --> BridgeWire["Bridge Wire Protocol"]
  BridgeWire --> Server
```

**Diagram sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [collaboration-sessions.ts:1-60](file://apps/api/src/collaboration-sessions.ts#L1-L60)
- [collaboration-plan.ts:1-60](file://apps/api/src/collaboration-plan.ts#L1-L60)
- [lane-events.ts:1-60](file://apps/api/src/lane-events.ts#L1-L60)
- [realtime-stream.ts:1-60](file://apps/api/src/realtime-stream.ts#L1-L60)
- [engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)
- [coordination.ts:1-40](file://packages/contracts/src/coordination.ts#L1-L40)
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)

**Section sources**
- [main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)

## Core Components
This section identifies the runtime roles responsible for mission orchestration.

| Component | Responsibility | Key Contract or Behavior |
|---|---|---|
| Composition root | Starts the API, validates configuration, migrates schema, creates ports, and closes resources | Fails fast without `DATABASE_URL`; binds loopback by default |
| API server | Composes routes, services, ports, rate limiting, authentication, and error envelopes | Centralizes rejection messages and request limits |
| Session and lane service | Creates sessions, manages participants, joins/leaves lanes, tracks agent status | Authorization is enforced inside the service against live membership |
| Plan service | Manages plan steps, ordinals, states, and dependency edges | Refuses stale writes and cycles; never deletes retired steps |
| Lane event service | Ingests provider events and replays them per lane | Enforces lane ownership and produces stable projections |
| Realtime stream | Streams activity and lane notifications via SSE | Rechecks membership on a timer and supports cursor-based resume |
| Coordination engine | Models intents, claims, handoffs, checkpoints, and event replay | Returns typed results with events and snapshots |
| Bridge wire protocol | Defines framed requests, responses, approvals, and environment allowlists | Versioned protocol with strict payload caps |

**Section sources**
- [main.ts:60-180](file://apps/api/src/main.ts#L60-L180)
- [server.ts:120-220](file://apps/api/src/server.ts#L120-L220)
- [collaboration-sessions.ts:60-140](file://apps/api/src/collaboration-sessions.ts#L60-L140)
- [collaboration-plan.ts:60-140](file://apps/api/src/collaboration-plan.ts#L60-L140)
- [lane-events.ts:60-140](file://apps/api/src/lane-events.ts#L60-L140)
- [realtime-stream.ts:60-160](file://apps/api/src/realtime-stream.ts#L60-L160)
- [engine.ts:80-160](file://packages/collaboration-domain/src/engine.ts#L80-L160)
- [bridge.ts:40-120](file://packages/contracts/src/bridge.ts#L40-L120)

## Architecture Overview
Mission control is layered:

1. **Transport layer**: HTTP routes and SSE streams accept client input and fan out events.
2. **Service layer**: Session, plan, and lane-event services enforce authorization, validation, and business rules.
3. **Domain layer**: The coordination engine computes state transitions over intents, claims, handoffs, and checkpoints.
4. **Persistence and projection layer**: Durable events, lane events, session/plan records, and lane projections provide consistent history.
5. **Agent transport layer**: The bridge wire protocol launches agents, sends write frames, and receives output events.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Server as "API Server"
  participant Sessions as "Session & Lane Service"
  participant Plan as "Plan Service"
  participant Engine as "Coordination Engine"
  participant Events as "Durable Events"
  participant Stream as "Realtime Stream"

  Client->>Server: Create session and lanes
  Server->>Sessions: createSession()
  Sessions-->>Server: Session view
  Server->>Sessions: joinLane()
  Sessions-->>Server: Stored lane
  Client->>Server: Define plan steps and dependencies
  Server->>Plan: addDependency()
  Plan-->>Server: Plan view
  Client->>Server: Publish intent and claim resources
  Server->>Engine: publishIntent() / requestResources()
  Engine-->>Server: CoordinationResult with events
  Server->>Events: Append durable events
  Server->>Stream: Fan out activity and lane updates
  Stream-->>Client: SSE frames
```

**Diagram sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [collaboration-sessions.ts:140-240](file://apps/api/src/collaboration-sessions.ts#L140-L240)
- [collaboration-plan.ts:140-240](file://apps/api/src/collaboration-plan.ts#L140-L240)
- [engine.ts:160-240](file://packages/collaboration-domain/src/engine.ts#L160-L240)
- [realtime-stream.ts:160-240](file://apps/api/src/realtime-stream.ts#L160-L240)

## Detailed Component Analysis

### Session and Lane Orchestration
The session and lane service is the entry point for multi-agent workflow creation. It ensures:
- A session has exactly one workspace, session identifier, bounded goal, base commit, and principals.
- Authorization uses live membership rather than a potentially stale device role.
- Lanes are attached to open sessions and track agent status.
- Closed sessions refuse new mutations.

```mermaid
classDiagram
  class CollaborationSessionService {
    +createSession(input)
    +listSessions(input)
    +readSession(input)
    +endSession(input)
    +addParticipant(input)
    +removeParticipant(input)
    +joinLane(input)
    +leaveLane(input)
    +setAgentStatus(input)
    +attachLaneWorktree(input)
    +readLanes(input)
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

  CollaborationSessionService --> SessionRecord : "creates and reads"
```

**Diagram sources**
- [collaboration-sessions.ts:140-240](file://apps/api/src/collaboration-sessions.ts#L140-L240)
- [session.ts:20-100](file://packages/collaboration-domain/src/session.ts#L20-L100)

Key behaviors:
- Session creation validates identifiers, principals, goals, and base commits.
- Participants cannot be assigned roles above their workspace membership.
- Lane joining records the provider identity and capabilities.
- Agent status updates flow through lanes and eventually project into lane status.

**Section sources**
- [collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

### Plan and Task Dependencies
The plan service models tasks as ordered steps with optional lane assignments and explicit dependencies. Its design decisions are important for consistency:

- Stale writes are rejected with the current winning row.
- Dependency cycles are refused before insertion.
- Retired steps use an abandoned state instead of deletion.
- Dependency graph cycle detection runs iteratively and delegates final constraint evaluation to the port transaction.

```mermaid
flowchart TD
  Start(["Add dependency"]) --> Validate["Validate step IDs and session"]
  Validate --> CheckSelf["Reject self-dependency"]
  CheckSelf --> Walk["Iterative reachability walk from dependsOn"]
  Walk --> CycleFound{"Would reach step?"}
  CycleFound -->|Yes| RejectCycle["Refuse with cycle"]
  CycleFound -->|No| PortCheck["Delegate cycle check to port transaction"]
  PortCheck --> InsertEdge["Insert dependency edge"]
  InsertEdge --> ReturnPlan["Return plan view"]
  RejectCycle --> End(["Exit"])
  ReturnPlan --> End
```

**Diagram sources**
- [collaboration-plan.ts:140-220](file://apps/api/src/collaboration-plan.ts#L140-L220)

Complexity notes:
- The iterative walk builds a map from each step to its dependents, then traverses reachable nodes until it reaches the target step or exhausts visited nodes.
- For small plan graphs this is efficient; for very large graphs the cost is proportional to reachable edges.

**Section sources**
- [collaboration-plan.ts:1-220](file://apps/api/src/collaboration-plan.ts#L1-L220)

### Coordination Engine: Handoffs, Claims, and State Consistency
The coordination engine is the core of multi-agent conflict management. It represents:
- **Intents**: declarations of what an actor wants to do and which resources they expect.
- **Claims**: requested access to resources under shared, exclusive, or approval modes.
- **Handoffs**: transfer of authority or context between actors.
- **Checkpoints**: pause points with optional anchor data and human or automated decisions.
- **Lane states**: active, waiting, paused, released, completed.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Waiting : "approval-mode claim waiting"
  Active --> Paused : "checkpoint paused"
  Waiting --> Active : "claim approved"
  Waiting --> Released : "claim rejected or withdrawn"
  Paused --> Active : "checkpoint accepted"
  Paused --> Released : "checkpoint rejected"
  Active --> Completed : "mission complete"
  Released --> Active : "transferred or resumed"
  Completed --> [*]
```

**Diagram sources**
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)
- [coordination.ts:40-120](file://packages/contracts/src/coordination.ts#L40-L120)

Important consistency properties:
- Mutations return a result with either success plus produced events, or a rejection/conflict/waiting code plus events.
- Resource keys are canonical kind-prefixed identifiers, preventing free text from entering durable logs.
- Claims have lifecycle states: requested, granted, waiting, released, paused, transferred.
- Handoffs carry decision codes and unresolved checks so downstream consumers can understand partial outcomes.
- Event replay is supported through `applyEvents`, enabling deterministic reconstruction of projections.

**Section sources**
- [engine.ts:1-200](file://packages/collaboration-domain/src/engine.ts#L1-L200)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)

### Lane Events and Progress Tracking
Lane events capture provider-side agent behavior separately from the coordination log. This separation preserves ordering boundaries and authorization semantics:

- Provider events are appended with lane-specific sequence numbers.
- Idempotency is enforced by comparing the full immutable envelope.
- Lane status projections derive from event type and agent state.
- Error events are durable diagnostics but do not force a terminal lane status.

```mermaid
sequenceDiagram
  participant Adapter as "Agent Adapter"
  participant LaneEvents as "Lane Event Service"
  participant Projection as "Lane Projection"
  participant Stream as "Realtime Stream"

  Adapter->>LaneEvents: Append lane event envelope
  LaneEvents->>LaneEvents: Validate and deduplicate
  LaneEvents->>Projection: Compute projected agent status
  Projection-->>LaneEvents: LaneAgentStatus
  LaneEvents-->>Adapter: LaneEventRecord
  LaneEvents->>Stream: Notify lane change
  Stream-->>Client: SSE frame with lane status
```

**Diagram sources**
- [lane-events.ts:60-180](file://apps/api/src/lane-events.ts#L60-L180)
- [realtime-stream.ts:120-220](file://apps/api/src/realtime-stream.ts#L120-L220)

**Section sources**
- [lane-events.ts:1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)

### Realtime Collaboration and Status Updates
The realtime stream delivers activity and lane notifications through Server-Sent Events. Its design emphasizes safe long-lived authorization and durable catch-up:

- Each connection is scoped to one workspace.
- Membership is rechecked periodically; removal closes the stream immediately.
- Activity cursor-based resume avoids losing durable events after reconnect.
- Lane notifications use a separate event name and embedded sequence so reconnects do not skip activity events.

```mermaid
flowchart TD
  Connect["Attach SSE connection"] --> Init["Initialize cursor and lane watermark"]
  Init --> Poll["Poll activity log"]
  Poll --> HasEvents{"New events?"}
  HasEvents -->|Yes| WriteEvents["Write activity frames"]
  WriteEvents --> UpdateCursor["Update cursor"]
  UpdateCursor --> Poll
  HasEvents -->|No| Heartbeat["Send heartbeat comment"]
  Heartbeat --> Recheck["Recheck membership"]
  Recheck --> RemoveMember{"Removed?"}
  RemoveMember -->|Yes| Close["Close stream"]
  RemoveMember -->|No| Poll
```

**Diagram sources**
- [realtime-stream.ts:60-200](file://apps/api/src/realtime-stream.ts#L60-L200)

**Section sources**
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)

### Bridge Wire Protocol
The bridge wire protocol structures communication between the desktop extension and the local agent bridge. It covers:
- Handshake with protocol version and workspace list.
- Process launch, stop, and environment allowlisting.
- Git operations such as status, diff, identity, and worktrees.
- Snapshot and apply operations.
- Agent launch, write, end-input, and stop frames.

```mermaid
sequenceDiagram
  participant Extension as "Desktop Extension"
  participant Bridge as "Local Agent Bridge"
  participant Server as "API Server"

  Extension->>Bridge: Handshake
  Bridge-->>Extension: Handshake result with protocol version
  Extension->>Bridge: Launch agent with allowed environment
  Bridge->>Server: Agent launch request
  Server-->>Bridge: Agent launch result
  Extension->>Bridge: Agent write payload
  Bridge->>Server: Agent write
  Server-->>Bridge: Agent output event
  Bridge-->>Extension: Agent output event
  Extension->>Bridge: Agent stop
  Bridge->>Server: Agent stop
  Server-->>Bridge: Agent stop result
```

**Diagram sources**
- [bridge.ts:40-120](file://packages/contracts/src/bridge.ts#L40-L120)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

Protocol safety characteristics:
- Frame size, workspace count, workspace root length, environment variable count, and environment total length are capped.
- Environment variables are explicitly allowlisted; unknown variables make the launch invalid rather than silently dropped.
- Approvals name the executable, arguments, and working directory once, preventing mismatch between approval and execution.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

### Workflow Examples

#### Creating a Complex Workflow
A complex workflow typically involves:
1. Creating a session with a bounded goal and base commit.
2. Adding participants based on their live workspace membership.
3. Attaching multiple lanes for different providers or agents.
4. Defining plan steps representing phases such as analysis, implementation, review, and integration.
5. Adding dependencies so later steps wait for earlier ones.
6. Publishing coordination intents to reserve shared resources.
7. Requesting resource claims under shared, exclusive, or approval modes.
8. Using handoffs to pass responsibility between agents.
9. Pausing at checkpoints and recording anchors for later review.

These steps combine session orchestration, plan dependencies, and coordination events.

#### Defining Task Dependencies
Dependencies express “this step cannot start until that step is done.” The plan service:
- Validates step identifiers and session scope.
- Refuses self-dependencies.
- Detects transitive cycles using an iterative walk.
- Delegates final cycle enforcement to the storage transaction.

#### Monitoring Execution Progress
Progress monitoring combines:
- Lane event replay for provider-level output and state changes.
- Lane status projection into a small set of agent statuses.
- Realtime SSE for near-live updates.
- Activity log subscription for cross-lane coordination events.
- Plan view for task state and dependency resolution.

**Section sources**
- [collaboration-sessions.ts:120-240](file://apps/api/src/collaboration-sessions.ts#L120-L240)
- [collaboration-plan.ts:120-220](file://apps/api/src/collaboration-plan.ts#L120-L220)
- [lane-events.ts:120-200](file://apps/api/src/lane-events.ts#L120-L200)
- [realtime-stream.ts:120-200](file://apps/api/src/realtime-stream.ts#L120-L200)

### Conflict Resolution for Shared Resources
Conflict resolution is centered on the coordination contract:

- Resources are identified by canonical keys combining kind and opaque or repository-relative path.
- Modes include shared, exclusive, and approval.
- Claims move through requested, granted, waiting, released, paused, and transferred states.
- Conflicts produce typed results rather than generic errors.
- Handoffs carry decision codes and unresolved checks so partial conflicts are visible.

```mermaid
flowchart TD
  Claim["Request resource claim"] --> Mode{"Mode?"}
  Mode -->|Shared| GrantOrWait["Grant if available or wait"]
  Mode -->|Exclusive| ExclusiveCheck["Check exclusive availability"]
  ExclusiveCheck --> Available{"Available?"}
  Available -->|Yes| Granted["Granted"]
  Available -->|No| Waiting["Waiting"]
  Mode -->|Approval| ApprovalFlow["Create approval-mode claim"]
  ApprovalFlow --> Approved{"Approved?"}
  Approved -->|Yes| Granted
  Approved -->|No| Waiting
  Granted --> Use["Use resource"]
  Waiting --> Release["Release or withdraw"]
  Use --> Release
  Release --> Released["Released"]
```

**Diagram sources**
- [coordination.ts:40-120](file://packages/contracts/src/coordination.ts#L40-L120)
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)

**Section sources**
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [engine.ts:100-200](file://packages/collaboration-domain/src/engine.ts#L100-L200)

### Error Propagation, Rollback, and Recovery
Error propagation follows a layered pattern:

- Route-level messages are fixed and user-facing.
- Service-layer outcomes distinguish forbidden, not found, invalid, conflict, already exists, session closed, version conflict, and cycle.
- Lane events distinguish rejection reasons from retryable conflicts.
- Durable events carry machine-readable codes and payloads.

Rollback and recovery strategies implied by the code:
- Stale writes are rejected with the current row, forcing the caller to reconcile and retry.
- Dependency cycles are refused before insertion, avoiding corrupt graph state.
- Lane events are idempotent by envelope identity, allowing safe retries.
- Realtime streams resume from a cursor, reducing replay risk.
- The coordination engine supports applying a durable event stream to reconstruct state.
- Lane status projections deliberately preserve diagnostic error events without falsely marking a lane idle.

```mermaid
flowchart TD
  Mutation["Mutation attempt"] --> Validate["Validate input and authorization"]
  Validate --> Apply["Apply domain rule"]
  Apply --> Success{"Success?"}
  Success -->|Yes| EmitEvents["Emit durable events"]
  EmitEvents --> Fanout["Fan out via realtime stream"]
  Success -->|No| Classify["Classify rejection or conflict"]
  Classify --> ReturnCode["Return typed code and details"]
  Fanout --> End(["Consistent outcome"])
  ReturnCode --> End
```

**Diagram sources**
- [server.ts:200-300](file://apps/api/src/server.ts#L200-L300)
- [collaboration-plan.ts:200-300](file://apps/api/src/collaboration-plan.ts#L200-L300)
- [lane-events.ts:140-220](file://apps/api/src/lane-events.ts#L140-L220)
- [engine.ts:200-280](file://packages/collaboration-domain/src/engine.ts#L200-L280)

**Section sources**
- [server.ts:200-300](file://apps/api/src/server.ts#L200-L300)
- [collaboration-plan.ts:200-300](file://apps/api/src/collaboration-plan.ts#L200-L300)
- [lane-events.ts:140-220](file://apps/api/src/lane-events.ts#L140-L220)
- [engine.ts:200-280](file://packages/collaboration-domain/src/engine.ts#L200-L280)

## Dependency Analysis
The mission control subsystem has clear package boundaries:

```mermaid
graph LR
  Api["apps/api"] --> Contracts["@codehaven/contracts"]
  Api --> CollaborationDomain["@codehaven/collaboration-domain"]
  Api --> MemoryCore["@codehaven/memory-core"]
  Api --> AgentCore["@codehaven/agent-core"]
  CollaborationDomain --> Contracts
  MemoryCore --> Contracts
  AgentCore --> Contracts
```

Coupling observations:
- The API composes multiple services and depends heavily on contracts for wire types and validation.
- The collaboration domain depends only on contracts and implements pure state logic.
- Memory core exports conflict detection, projection, and freshness utilities used by higher layers.
- Agent core exports adapter contracts and real adapters without starting processes itself.

Potential risks:
- Tight coupling between route messages and service rejection codes requires coordinated updates.
- Realtime stream membership recheck introduces a timing boundary between ticket validity and live membership.
- Lane events and activity logs must remain distinct to avoid conflating provider output with coordination facts.

**Diagram sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [memory-core index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

**Section sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [memory-core index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Performance Considerations
- Event payload size and key count are bounded to prevent oversized durable events.
- Realtime streaming polls activity in batches and throttles membership rechecks.
- Lane event replay uses page limits and exclusive cursors.
- Plan dependency cycle detection is iterative and appropriate for small-to-medium plans.
- Resource key uniqueness and canonicalization prevent expensive ambiguous lookups.
- SSE connections should be treated as long-lived; producers must avoid blocking timers.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common operational scenarios:

| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| New session creation fails | Missing or blank required environment variable | Ensure `DATABASE_URL` is present and non-blank |
| Session mutation returns conflict | Session closed or stale state | Re-read session state; do not blindly retry |
| Plan dependency update returns version conflict | Caller wrote with an outdated version | Read current plan, merge changes, retry with expected version |
| Plan dependency update returns cycle | Proposed edge would close a dependency cycle | Remove or reorder dependencies |
| Lane event append returns conflict | Duplicate envelope or lane moved | Verify event identity and lane lifecycle |
| Realtime stream disconnects unexpectedly | Member removed while connected | Treat as authorized closure; reopen if still a member |
| Agent launch fails | Disallowed environment variable or approval mismatch | Check allowlisted variables and approval payload |

Operational safeguards worth checking:
- Configuration refusal order prevents leaking credentials.
- Loopback binding reduces exposure when no explicit host is configured.
- Fixed rejection messages avoid leaking internal state.
- Durable events carry machine-readable codes suitable for automated handling.

**Section sources**
- [main.ts:60-120](file://apps/api/src/main.ts#L60-L120)
- [server.ts:200-300](file://apps/api/src/server.ts#L200-L300)
- [collaboration-plan.ts:200-300](file://apps/api/src/collaboration-plan.ts#L200-L300)
- [lane-events.ts:140-220](file://apps/api/src/lane-events.ts#L140-L220)
- [realtime-stream.ts:120-200](file://apps/api/src/realtime-stream.ts#L120-L200)
- [bridge.ts:120-200](file://packages/contracts/src/bridge.ts#L120-L200)

## Conclusion
Mission control in this repository is a disciplined event-driven orchestration layer. It separates agent output, coordination state, plan structure, and realtime delivery into focused components. Parallelism is managed through lanes and coordination claims; handoffs and checkpoints provide explicit transition points; and durable events plus typed protocols enable recovery, replay, and safe distributed collaboration. When building complex workflows, prefer explicit dependencies, canonical resource keys, approval-mode claims for sensitive operations, and cursor-based replay for resilience.

[No sources needed since this section summarizes without analyzing specific files]