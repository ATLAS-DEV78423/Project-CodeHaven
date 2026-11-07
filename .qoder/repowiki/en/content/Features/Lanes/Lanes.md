# Lanes

<cite>
**Referenced Files in This Document**
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [lane-events.ts (contracts)](file://packages/contracts/src/lane-events.ts)
- [lane-events.ts (API service)](file://apps/api/src/lane-events.ts)
- [server.ts](file://apps/api/src/server.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [snapshots.ts](file://apps/api/src/snapshots.ts)
- [main.ts](file://apps/api/src/main.ts)
- [lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [lane-events-producer.ts](file://apps/desktop-extension/src/session/lane-events-producer.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [memory-events.ts](file://packages/contracts/src/memory-events.ts)
- [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [0017_snapshot_resolution.sql](file://packages/db/migrations/0017_snapshot_resolution.sql)
- [snapshot-routes.test.ts](file://apps/api/test/snapshot-routes.test.ts)
- [2026-10-26-cp5.7-lane-surface.md](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md)
- [2026-10-28-e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
- [2026-10-28-e8.2e-surface.md](file://docs/evidence/2026-10-28-e8.2e-surface.md)
- [2026-10-31-cp6.7-6.9-snapshot-publish.md](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md)
</cite>

## Update Summary
**Changes Made**
- Updated snapshot authorization documentation to reflect strengthened ownership verification for publishing, member-scoped reading, self-review prevention, and target lane ownership validation
- Enhanced publish → event → fetch → review → apply workflow documentation with comprehensive schema validation details
- Added stricter policy enforcement descriptions for snapshot operations including attribution validation and lane ownership checks
- Updated troubleshooting section with new authorization error scenarios and resolution tracking guidance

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
This document explains CodeHaven's lane-based agent execution system. A lane is an isolated workstream inside a session where one AI agent runs independently while the rest of the collaboration surface stays coordinated through handoffs, approvals, durable event checkpoints, snapshot-based recovery workflows, and integrated memory coordination.

Key ideas:
- **Isolation:** Each lane carries its own actor, provider, capabilities, agent status, timestamps, optional worktree metadata, and replayable event log.
- **Coordination:** The engine owns coordination state; lanes are membership records and event producers that integrate with the broader memory fabric.
- **Handoff:** Control passes between human reviewers and AI agents through approval gates, lane join/leave operations, and `waiting-approval` events.
- **Checkpoints:** Durable lane events provide append-only, retry-safe history that clients can replay to reconstruct intermediate states.
- **Snapshots:** Published snapshots provide structured change proposals with review and apply workflows, including local recovery from interrupted merges and conflict resolution tracking.
- **Memory Integration:** Lane execution publishes session-less `memory.proposed` activity events that integrate with the notification system through the bridge's transport layer.
- **REST API:** Lane lifecycle, event ingestion/replay, snapshot operations, and memory coordination are exposed through well-scoped workspace/session routes.
- **VS Code extension:** The desktop extension provides lane creation, approval, real-time status updates via event replays, snapshot management, memory coordination, and user interactions such as launching or leaving lanes.

## Project Structure
The lane system spans domain logic, contracts, the API server, database migrations, snapshot publishing, memory coordination, evidence documents, and the VS Code extension.

```mermaid
graph TB
  subgraph "Domain"
    DomainLanes["Lane registry<br/>packages/collaboration-domain/src/lanes.ts"]
  end

  subgraph "Contracts"
    Contracts["Lane-event wire contract<br/>packages/contracts/src/lane-events.ts"]
    MemoryEvents["Memory event schema<br/>packages/contracts/src/memory-events.ts"]
  end

  subgraph "API"
    Server["HTTP router and DTOs<br/>apps/api/src/server.ts"]
    Ports["Lane port interfaces<br/>apps/api/src/ports.ts"]
    Service["Lane-event service<br/>apps/api/src/lane-events.ts"]
    Snapshots["Snapshot service<br/>apps/api/src/snapshots.ts"]
    MemoryService["Memory coordination service<br/>apps/api/src/collaboration-memory.ts"]
    Composition["Composition root<br/>apps/api/src/main.ts"]
  end

  subgraph "Extension"
    LaneRun["Lane execution runner<br/>apps/desktop-extension/src/session/lane-run.ts"]
    AgentTransport["Agent transport bridge<br/>apps/desktop-extension/src/session/agent-transport.ts"]
    EventProducer["Event envelope producer<br/>apps/desktop-extension/src/session/lane-events-producer.ts"]
  end

  subgraph "Persistence"
    WorktreeMigration["Lane worktree columns<br/>packages/db/migrations/0014_lane_worktree.sql"]
    EventsMigration["Durable lane events table<br/>packages/db/migrations/0015_lane_events.sql"]
    SnapshotMigration["Snapshot storage and RLS policies<br/>packages/db/migrations/0016_snapshots.sql"]
    ResolutionMigration["Snapshot resolution tracking<br/>packages/db/migrations/0017_snapshot_resolution.sql"]
  end

  subgraph "Evidence"
    CP5_7["CP5.7 lane surface<br/>docs/evidence/2026-10-26-cp5.7-lane-surface.md"]
    Approval["E8.2 approval gate<br/>docs/evidence/2026-10-28-e8.2a-approval.md"]
    Surface["E8.2 product surface<br/>docs/evidence/2026-10-28-e8.2e-surface.md"]
    SnapshotPublish["CP6.7-6.9 snapshot publish<br/>docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md"]
  end

  DomainLanes --> Ports
  Contracts --> Service
  MemoryEvents --> MemoryService
  Ports --> Server
  Service --> EventsMigration
  Server --> WorktreeMigration
  Server --> EventsMigration
  Server --> SnapshotMigration
  Server --> ResolutionMigration
  Snapshots --> Server
  MemoryService --> Server
  LaneRun --> AgentTransport
  LaneRun --> EventProducer
  LaneRun --> Server
  CP5_7 --> Server
  Approval --> Server
  Surface --> Server
  SnapshotPublish --> Server
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [server.ts:3815-3939](file://apps/api/src/server.ts#L3815-L3939)
- [ports.ts:730-780](file://apps/api/src/ports.ts#L730-L780)
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [main.ts:267-276](file://apps/api/src/main.ts#L267-L276)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [server.ts:3815-3939](file://apps/api/src/server.ts#L3815-L3939)
- [ports.ts:730-780](file://apps/api/src/ports.ts#L730-L780)
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [main.ts:267-276](file://apps/api/src/main.ts#L267-L276)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)

## Core Components

### Lane Registry and Agent Status
The domain lane registry tracks who joined a lane, which provider is running, what capabilities were approved, whether the agent is idle/working/waiting/interrupted, and when it joined or left. It intentionally does not manage engine coordination state such as active/waiting/paused/released/completed; that belongs to the engine.

Important behaviors:
- Join validates ownership, session openness, authorization, uniqueness, and privacy before recording a lane record.
- Leave stamps a timestamp once and is idempotent.
- Agent status updates require the lane to still be present and not already left.

```mermaid
classDiagram
  class LaneRegistry {
    +join(input)
    +leave(laneId)
    +setAgentStatus(laneId, status)
    +lane(laneId)
    +lanes()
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

  class SessionRecord {
    +state
  }

  LaneRegistry --> LaneRecord : "creates and stores"
  LaneRegistry --> SessionRecord : "reads for authorization"
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

### Lane-Event Wire Contract
The lane-event contract defines the durable transport envelope used by providers to report normalized agent events. It separates:
- The producer's immutable idempotency key (`eventId`).
- The producer's opaque run identity (`runId`).
- The producer's per-run sequence number (`runSequence`).
- The normalized event shape from the adapter contract.
- The server-assigned `laneSequence` and `recordedAt`.

Security properties:
- The envelope is strict and closed.
- No prompt, transcript, native frame, credential, absolute path, free-form payload, or metadata field exists.
- Rejected values are never echoed back; callers receive machine-readable reasons.

```mermaid
flowchart TD
  Start(["Provider emits normalized event"]) --> Envelope["Wrap in laneEventEnvelopeSchema"]
  Envelope --> Validate["Validate eventId, runId, runSequence, type, agentState, detail, changedPaths"]
  Validate --> Valid{"Valid?"}
  Valid -->|No| Reject["Return refusal reason without echoing input"]
  Valid --> Send["Send to CodeHaven API lane-event route"]
  Send --> Store["Server stores append-only row with laneSequence and recordedAt"]
  Store --> Replay["Client replays page using after cursor"]
```

**Diagram sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Lane-Event Service
The API lane-event service is the ingestion and replay boundary for agent events. It enforces:
- Authorization against live session membership.
- Read access for any session member.
- Write access only for the lane's actor.
- Closed-session handling: new `session_started` events are refused, but terminal events for in-flight runs may still land.
- Event projection into lane agent status.
- Idempotent delivery through event-id and envelope comparison.
- Conflict reporting for retries versus gaps or lane-left conditions.

```mermaid
sequenceDiagram
  participant Client as "Provider client"
  participant Route as "Lane-event HTTP route"
  participant Service as "Lane-event service"
  participant Store as "Lane-event store"

  Client->>Route: POST /events
  Route->>Service: append(input)
  Service->>Service: authorize(session.update)
  Service->>Service: validate sessionId, laneId, envelope
  Service->>Store: append(workspaceId, sessionId, laneId, envelope)
  Store-->>Service: stored row or conflict
  Service-->>Route: ok or rejection or conflict
  Route-->>Client: 201 or error

  Client->>Route: GET /events?after&limit
  Route->>Service: read(input)
  Service->>Service: authorize(session.read)
  Service->>Store: replay(laneId, after, limit)
  Store-->>Service: page
  Service-->>Route: replay with nextCursor and caughtUp
  Route-->>Client: 200 events
```

**Diagram sources**
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [server.ts:3587-3656](file://apps/api/src/server.ts#L3587-L3656)

**Section sources**
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)

### Memory Coordination Integration
**Updated** Lanes now integrate with the notification system through memory proposal events. The lane execution path publishes session-less `memory.proposed` activity events that flow through the bridge's transport layer for snapshot push/fetch operations.

The memory coordination service handles:
- Proposing memories with workspace and session scoping.
- Approving, rejecting, editing, and archiving shared memories.
- Publishing activity events that trigger notifications through the outbox system.
- Building agent start packages from approved memories with freshness validation.
- Maintaining audit trails for all memory operations.

```mermaid
flowchart TD
  LaneExecution["Lane execution starts"] --> MemoryProposal["Publish memory.proposed activity event"]
  MemoryProposal --> ActivityLog["Write to activity event log"]
  ActivityLog --> NotificationQueue["Enqueue notification through outbox"]
  NotificationQueue --> BridgeTransport["Bridge transport layer"]
  BridgeTransport --> SnapshotOps["Snapshot push/fetch operations"]
  
  ProposalReview["Human reviews memory proposal"] --> Decision["Approve/Reject decision"]
  Decision --> ActivityUpdate["Update activity with settlement"]
  ActivityUpdate --> NotificationUpdate["Send notification update"]
```

**Diagram sources**
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

**Section sources**
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)

### Snapshot Service
**Updated** The snapshot service now implements strengthened authorization policies with comprehensive ownership verification throughout the publish → event → fetch → review → apply workflow.

**Authorization Policy Updates:**
- **Publish Authorization:** Requires `snapshot.publish` capability AND caller must be the lane's `actorId` AND body's `authorId`/`deviceId` must match the caller's own identity. Attribution validation prevents forged records.
- **Member-Scoped Reading:** `snapshot.read` permission allows any session member to read snapshots within their scope, enforced through workspace-level Row-Level Security policies.
- **Self-Review Prevention:** Review operations explicitly prevent authors from reviewing their own snapshots to avoid self-acceptance of incomplete work.
- **Target Lane Ownership Validation:** Apply operations require the caller to own the TARGET lane, ensuring only the lane that owns the worktree can apply incoming changes.

**Comprehensive Schema Validation:**
- All snapshot operations validate input schemas before processing
- Publish operations validate attribution fields against caller identity
- Apply operations validate target lane ownership and prevent same-lane application
- Resolve operations use the same authorization as apply operations
- All rejected values are never echoed back to callers

```mermaid
flowchart TD
  Publish["POST /snapshots - publish"] --> ValidateAttribution["Validate author/device match with caller"]
  ValidateAttribution --> LaneOwnership["Verify caller owns source lane"]
  LaneOwnership --> StorePublished["Store as 'published' state"]
  
  List["GET /snapshots - list"] --> MemberScope["Verify member scope via RLS"]
  MemberScope --> ReturnList["Return lane-scoped snapshots"]
  
  Review["POST /snapshots/:id/review"] --> SelfCheck["Prevent self-review"]
  SelfCheck --> RecordAudit["Audit review action"]
  RecordAudit --> UpdateState["Update snapshot state"]
  
  Apply["POST /snapshots/:id/apply"] --> TargetValidation["Validate target lane ownership"]
  TargetValidation --> RecordResult["Record apply result"]
  RecordResult --> AuditApply["Audit apply action"]
  
  Resolve["POST /snapshots/:id/resolve"] --> SameAuthAsApply["Same authorization as apply"]
  SameAuthAsApply --> SetResolvedAt["Set resolvedAt timestamp"]
  SetResolvedAt --> TrackResolution["Track resolution for audit trail"]
```

**Diagram sources**
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)

**Section sources**
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)

### REST Server Routes and DTOs
The server registers lane routes under workspace and session paths, including:
- Listing lanes.
- Joining a lane.
- Leaving a lane.
- Updating lane agent status.
- Attaching worktree metadata.
- Ingesting and replaying lane events.
- Publishing, listing, reviewing, and applying snapshots.
- Memory coordination operations through the collaboration-memory service.

It also converts stored lane objects and lane-event rows into JSON responses, excluding private fields and adding computed status indicators.

**Section sources**
- [server.ts:1231-1252](file://apps/api/src/server.ts#L1231-L1252)
- [server.ts:1440-1486](file://apps/api/src/server.ts#L1440-L1486)
- [server.ts:3587-3811](file://apps/api/src/server.ts#L3587-L3811)
- [server.ts:3815-3939](file://apps/api/src/server.ts#L3815-L3939)

### Lane Port Interface
The lane port defines how services interact with lane persistence and status operations:
- Saving a lane.
- Attaching worktree metadata.
- Finding and listing lanes.
- Setting agent status.
- Marking a lane left.

These ports are consumed by session-related services and the lane-event service scope resolution.

**Section sources**
- [ports.ts:730-780](file://apps/api/src/ports.ts#L730-L780)

### Lane Execution Runner
**Updated** The lane execution runner now integrates with the bridge's transport layer for enhanced snapshot operations and memory coordination.

The runner orchestrates:
- Provider detection and capability discovery.
- Lane joining with proper authorization.
- Worktree provisioning through the bridge connection.
- Agent launch with approval gates.
- Event streaming with session-less memory.proposed activity publication.
- First-post acknowledgment for UI updates.
- Error handling with phase-specific failure reporting.

```mermaid
sequenceDiagram
  participant Caller as "Lane caller"
  participant Runner as "Lane runner"
  participant Transport as "Bridge transport"
  participant Provider as "Agent provider"
  participant API as "CodeHaven API"

  Caller->>Runner: runLane(input)
  Runner->>Transport: createLaneAgentPort()
  Runner->>Provider: detect()
  Provider-->>Runner: detection result
  Runner->>API: startLane()
  API-->>Runner: lane handoff
  Runner->>Transport: launchLaneAgent()
  Transport->>Provider: start child process
  Provider-->>Runner: event stream
  Runner->>API: appendLaneEvent()
  Runner->>API: publish memory.proposed activity
  API-->>Runner: event acknowledged
  Runner-->>Caller: lane result with handoff
```

**Diagram sources**
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

**Section sources**
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

### Event Envelope Producer
The event envelope producer maps normalized agent events onto durable lane-event envelopes. It ensures:
- Stable idempotency keys across retries.
- Correct run sequence numbering starting from 1.
- Preservation of provider timestamps over producer timestamps.
- Pure transformation without side effects.

**Section sources**
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)

## Architecture Overview
The lane system separates four concerns:
1. **Lane membership and agent status:** managed by the domain registry and persisted through lane ports.
2. **Agent-event history:** managed by the lane-event service and stored in a dedicated append-only table.
3. **Snapshot coordination:** managed by the snapshot service with publish/review/apply workflows and local recovery state, now with strengthened authorization policies.
4. **Memory coordination:** integrated through activity events and notification system integration.
5. **User-facing workflows:** handled by the VS Code extension and the REST API, including approvals, launch control, snapshot management, memory coordination, and status observation.

```mermaid
graph TB
  User["Human reviewer"]
  Extension["VS Code extension"]
  API["CodeHaven API server"]
  Engine["Engine (coordination state)"]
  Domain["Lane registry"]
  LaneStore["Lane persistence"]
  EventStore["Durable lane events"]
  SnapshotStore["Snapshot store with RLS policies"]
  MemoryStore["Memory coordination store"]
  Provider["AI agent provider"]
  Bridge["Bridge transport layer"]

  User --> Extension
  Extension --> API
  Extension --> Provider
  Provider --> API
  API --> Domain
  Domain --> LaneStore
  API --> EventStore
  API --> SnapshotStore
  API --> MemoryStore
  Engine --> Extension
  Engine --> API
  Extension --> Bridge
  Bridge --> Provider
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [server.ts:3815-3939](file://apps/api/src/server.ts#L3815-L3939)
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:86-106](file://packages/db/migrations/0016_snapshots.sql#L86-L106)

## Detailed Component Analysis

### Lane Lifecycle
A lane lifecycle moves through creation, joining, agent assignment, execution monitoring, handoff points, completion, and optional departure. The snapshot workflow integrates with this lifecycle for structured change coordination, and memory coordination events flow throughout the execution path.

```mermaid
flowchart TD
  Create["Create plan step and lane"] --> Join["POST join lane"]
  Join --> Provision["Provision worktree and context"]
  Provision --> Approve["Human reviews launch presentation"]
  Approve -->|Approved| Launch["Start agent process"]
  Approve -->|Rejected| Cancel["Cancel or modify request"]
  Launch --> Running["Agent reports working"]
  Running --> WaitingApproval["Agent requests approval"]
  Running --> MemoryProposal["Publish memory.proposed activity"]
  MemoryProposal --> NotificationSystem["Notification system integration"]
  WaitingApproval --> Review["Human approves or rejects"]
  Review -->|Approve| Continue["Agent continues"]
  Review -->|Reject| Finish["Agent finishes with failure or cancellation"]
  Running --> Finished["Agent finishes successfully"]
  Finished --> Observe["Client replays events and shows ending"]
  Observe --> Leave["Optional: mark lane left"]
  
  Running --> Publish["Publish snapshot with attribution validation"]
  Publish --> ReviewSnapshot["Review snapshot (self-review prevented)"]
  ReviewSnapshot -->|Approved| Apply["Apply to target lane (ownership validated)"]
  ReviewSnapshot -->|Rejected| Modify["Modify or discard"]
  Apply --> RecoveryCheck["Check for recovery required"]
  RecoveryCheck --> CleanApply["Clean apply or handle conflicts"]
  RecoveryCheck --> ManualResolve["Manual conflict resolution"]
  ManualResolve --> SetResolvedAt["Set resolvedAt timestamp"]
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [server.ts:3656-3811](file://apps/api/src/server.ts#L3656-L3811)
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [server.ts:3656-3811](file://apps/api/src/server.ts#L3656-L3811)

### Handoff Mechanism
Handoffs move control between humans and agents:
- The VS Code extension presents a structured launch approval containing executable, arguments, and current working directory, deliberately excluding environment variables, prompts, transcripts, and source leakage.
- Denial starts no process and returns a constant refusal without echoing the rejected command.
- Acceptance rebuilds the launch from the frozen presentation so the caller cannot mutate what was shown.
- Agents can emit `approval_waiting`, causing the lane to project to `waiting` until the human responds.
- The extension's Mission Control surface displays lane owner, task, provider, states, worktree metadata, snapshot, and capabilities, with denied capabilities visible as unavailable.

```mermaid
sequenceDiagram
  participant User as "Human reviewer"
  participant Extension as "VS Code extension"
  participant Transport as "Launch transport"
  participant Bridge as "Local bridge"
  participant Provider as "Agent provider"

  Extension->>Extension: Build launch presentation
  Extension->>User: Show approval dialog
  User->>Extension: Choose Run or Cancel
  Extension->>Transport: confirm(presentation)
  alt Approved
    Transport->>Bridge: launchAgent(frozen executable, args, cwd)
    Bridge->>Provider: start child process
    Provider-->>Extension: session_started
  else Denied
    Transport-->>Extension: approval_denied
    Note over Extension: No process started
  end
```

**Diagram sources**
- [2026-10-28-e8.2a-approval.md:1-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L1-L187)

**Section sources**
- [2026-10-28-e8.2a-approval.md:1-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L1-L187)
- [2026-10-26-cp5.7-lane-surface.md:1-60](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md#L1-L60)

### Checkpoint System
The checkpoint system combines durable lane events with snapshot-based recovery and memory coordination:
- Every lane event has an immutable `eventId` and server-assigned `laneSequence`.
- Retries carry the same `eventId`; identical envelopes are treated as duplicates.
- Gaps or out-of-order sequences produce `run_sequence_conflict`.
- Events for a lane that has left produce `lane_left`.
- Clients poll replays using `after` and `limit`, receiving `nextCursor`, `latest`, and `caughtUp`.
- Event types include session lifecycle, status changes, progress summaries, approval waiting, file changes, errors, completions, and memory coordination events.
- Snapshots provide structured change proposals with publish/review/apply workflows and strengthened authorization.
- Local recovery state handles interrupted merge operations with `recovery_required` vs `dirty_target` distinction.
- **Conflict resolution tracking** through `resolvedAt` timestamps for manually resolved conflicts.

```mermaid
flowchart TD
  Emit["Provider emits normalized event"] --> Append["POST lane events"]
  Append --> Duplicate{"Same eventId and content?"}
  Duplicate -->|Yes| ReturnOriginal["Return original stored row"]
  Duplicate -->|No| Order{"Next runSequence?"}
  Order -->|No| Conflict["Return run_sequence_conflict"]
  Order -->|Yes| Insert["Insert lane event"]
  Insert --> Project["Project agentStatus"]
  Project --> Replay["GET events?after=lastSeen"]
  Replay --> UpdateUI["Update UI with new events"]
  
  Publish["Publish snapshot with attribution validation"] --> Review["Review snapshot (self-review prevented)"]
  Review --> Apply["Apply snapshot (target ownership validated)"]
  Apply --> RecoveryCheck["Check merge state"]
  RecoveryCheck -->|Recovery Required| HandleRecovery["Handle recovery workflow"]
  RecoveryCheck -->|Clean Apply| CompleteApply["Complete application"]
  RecoveryCheck -->|Conflict| ManualResolve["Manual conflict resolution"]
  ManualResolve --> SetResolvedAt["Set resolvedAt timestamp"]
  
  MemoryEvent["memory.proposed activity"] --> ActivityLog["Activity event log"]
  ActivityLog --> Notification["Notification system"]
```

**Diagram sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)

### Data Model Relationships
**Updated** The data model now includes strengthened snapshot authorization policies, member-scoped reading through Row-Level Security, and memory coordination relationships.

```mermaid
erDiagram
  WORKSPACES {
    uuid id PK
  }

  SESSIONS {
    uuid id PK
    uuid workspace_id FK
    text state
  }

  LANES {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid actor_id
    uuid provider_id
    jsonb capabilities
    text agent_status
    text coordination_state
    timestamptz joined_at
    timestamptz left_at
    text worktree_label
    text worktree_branch
    text worktree_base_commit
    text worktree_state
  }

  LANE_EVENTS {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid lane_id FK
    uuid event_id
    uuid run_id
    int run_sequence
    int lane_sequence
    text type
    text agent_state
    text detail
    jsonb changed_paths
    timestamptz occurred_at
    timestamptz recorded_at
  }

  SNAPSHOT_STORE {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid lane_id FK
    uuid snapshot_id
    uuid author_id
    uuid device_id
    text base_commit
    text commit
    text tree
    text ref
    text idempotency_key
    text state
    timestamptz created_at
    timestamptz resolved_at
  }

  ACTIVITY_EVENTS {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid event_id
    text type
    jsonb payload
    timestamptz occurred_at
    timestamptz recorded_at
  }

  WORKSPACES ||--o{ SESSIONS : "owns"
  WORKSPACES ||--o{ LANES : "owns"
  SESSIONS ||--o{ LANES : "contains"
  LANES ||--o{ LANE_EVENTS : "produces"
  LANES ||--o{ SNAPSHOT_STORE : "publishes"
  LANES ||--o{ ACTIVITY_EVENTS : "generates"
```

**Diagram sources**
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)

## Dependency Analysis

```mermaid
graph LR
  Contracts["Lane-event contracts"] --> APIService["Lane-event service"]
  MemoryContracts["Memory event contracts"] --> MemoryService["Memory coordination service"]
  Ports["Lane port interface"] --> APIServer["API server"]
  APIService --> APIServer
  MemoryService --> APIServer
  Migrations["Lane migrations"] --> APIService
  Migrations --> APIServer
  Evidence["Lane evidence docs"] --> APIServer
  SnapshotService["Snapshot service with strengthened auth"] --> APIServer
  Main["Composition root"] --> APIServer
  LaneRun["Lane runner"] --> AgentTransport["Agent transport"]
  LaneRun --> APIServer
```

**Diagram sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [ports.ts:730-780](file://apps/api/src/ports.ts#L730-L780)
- [server.ts:1231-1252](file://apps/api/src/server.ts#L1231-L1252)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [main.ts:267-276](file://apps/api/src/main.ts#L267-L276)
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-events.ts:1-200](file://packages/contracts/src/memory-events.ts#L1-L200)
- [lane-events.ts (API service):1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [ports.ts:730-780](file://apps/api/src/ports.ts#L730-L780)
- [server.ts:1231-1252](file://apps/api/src/server.ts#L1231-L1252)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [0017_snapshot_resolution.sql:1-38](file://packages/db/migrations/0017_snapshot_resolution.sql#L1-L38)

## Performance Considerations
- **Append-only event log:** The lane event table has no update or delete policy. Corrections become new events, preserving history at the cost of growth.
- **Page limits:** Replays clamp to a maximum page size, preventing unbounded payloads.
- **Cursor-based pagination:** Clients use `laneSequence` cursors instead of offset scans, reducing repeated full reads.
- **Projection avoids extra queries:** Agent status projection happens during event processing, keeping simple reads fast.
- **Row-level security:** Policies enforce workspace scoping at the database layer, reducing unsafe data exposure.
- **Long-running tasks:** For long-lived agent tasks, prefer incremental polling with small pages and caching the latest cursor. Avoid re-requesting old events unless catching up.
- **Concurrency:** Retries should reuse `eventId`; do not guess new IDs. Conflicts indicate deliberate action rather than transient failure.
- **Snapshot operations:** Snapshot operations now include comprehensive authorization checks but maintain efficient scoping and pagination. Review and apply operations maintain audit trails without blocking other operations.
- **Memory coordination:** Activity event publication is asynchronous and doesn't block lane execution. Notification system integration uses queue-based processing for scalability.
- **Bridge transport:** Snapshot push/fetch operations leverage the bridge connection for efficient local-to-remote synchronization.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Error Scenarios

#### Lane not found
- Cause: The session, lane, or workspace scope does not match.
- Behavior: Reads and writes return `not_found` without distinguishing absent sessions, absent lanes, or cross-session lanes.
- Action: Verify workspace, session, and lane identifiers and ensure the lane belongs to the requested session.

**Section sources**
- [lane-events.ts (API service):201-309](file://apps/api/src/lane-events.ts#L201-L309)

#### Forbidden
- Cause: Missing live session membership, wrong role, or non-owner trying to write.
- Behavior: Both read and write refuse unauthorized callers.
- Action: Sign in, refresh membership, and verify the caller is the lane's actor for writes.

**Section sources**
- [lane-events.ts (API service):1-100](file://apps/api/src/lane-events.ts#L1-L100)
- [lane-events.ts (API service):201-309](file://apps/api/src/lane-events.ts#L201-L309)

#### Invalid request
- Cause: Malformed sessionId, laneId, envelope, cursor, or limit.
- Behavior: Returns a fixed invalid reason without echoing the bad input.
- Action: Validate identifiers against the contract and keep cursors non-negative integers.

**Section sources**
- [lane-events.ts (API service):201-309](file://apps/api/src/lane-events.ts#L201-L309)

#### Session closed
- Cause: A new `session_started` event arrives after session closure.
- Behavior: Refused; terminal events for in-flight runs may still land.
- Action: Treat session closure as terminal for new runs; inspect existing event history for diagnostics.

**Section sources**
- [lane-events.ts (API service):201-309](file://apps/api/src/lane-events.ts#L201-L309)

#### Conflict
- Causes:
  - `event_id_reused`: Same event ID with different content.
  - `run_sequence_conflict`: Gap, duplicate, or interrupted run sequence.
  - `lane_left`: New event for a lane that has left.
- Behavior: Returned as a separate conflict response so clients can decide deliberately.
- Action:
  - For reused IDs with different content, generate a fresh event ID.
  - For sequence conflicts, check whether the run resumed or ended.
  - For lane-left, stop producing new events.

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-100](file://apps/api/src/lane-events.ts#L1-L100)

### Memory Coordination Issues
**Updated** New troubleshooting scenarios for memory coordination integration:

#### Activity event publication failures
- Cause: Network issues or permission problems when publishing `memory.proposed` events.
- Behavior: Lane execution continues but activity events may not appear in the notification system.
- Action: Check bridge connectivity and verify activity event permissions. Monitor outbox queue for pending notifications.

#### Memory proposal conflicts
- Cause: Multiple agents proposing conflicting memories simultaneously.
- Behavior: Last-writer-wins semantics with audit trail preservation.
- Action: Review memory revision history and resolve conflicts through approval workflow.

#### Bridge transport failures
- Cause: Bridge connection drops during snapshot push/fetch operations.
- Behavior: Operations fail gracefully with retry logic.
- Action: Verify bridge service availability and network connectivity. Check for timeout errors in transport logs.

**Section sources**
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

### Snapshot-Specific Issues
**Updated** New troubleshooting scenarios for strengthened snapshot authorization policies:

#### Snapshot not found
- Cause: Invalid snapshot ID, lane scope mismatch, or deleted snapshot.
- Behavior: Returns `not_found` without revealing whether the snapshot existed.
- Action: Verify snapshot ID validity and ensure the calling lane has proper scope access.

#### Self-review forbidden
- Cause: Author attempting to review their own snapshot.
- Behavior: Returns `forbidden` to prevent self-acceptance of incomplete work.
- Action: Ensure a different reviewer performs the review.

#### Apply conflicts
- Causes:
  - `already_applied`: Same target/result applied twice.
  - `already_applied`: Different target or result attempted.
  - `not_reviewed`: Apply attempted before review.
  - `recovery_required`: Mid-merge state detected.
- Behavior: Returns specific conflict reasons for client handling.
- Action: Handle each conflict type appropriately, especially recovery scenarios.

#### Resolution tracking issues
- Cause: Manually resolved conflicts not properly tracked.
- Behavior: Snapshot remains in conflicted state despite manual resolution.
- Action: Use resolution endpoint to set `resolvedAt` timestamp and update audit trail.

#### Attribution validation failures
- Cause: Body's `authorId`/`deviceId` don't match the caller's identity.
- Behavior: Returns `forbidden` to prevent forged snapshot records.
- Action: Ensure the snapshot body contains the caller's own identity information.

#### Target lane ownership validation failures
- Cause: Caller doesn't own the target lane specified in apply operation.
- Behavior: Returns `forbidden` to prevent unauthorized application to other lanes' worktrees.
- Action: Verify the caller owns the target lane before attempting apply operations.

**Section sources**
- [snapshots.ts:1-447](file://apps/api/src/snapshots.ts#L1-L447)
- [snapshot-routes.test.ts:300-420](file://apps/api/test/snapshot-routes.test.ts#L300-L420)
- [0016_snapshots.sql:86-106](file://packages/db/migrations/0016_snapshots.sql#L86-L106)

### VS Code Extension Issues
- **Mission Control visibility:** Ensure lanes show owner, task, provider, states, worktree metadata, snapshot, and capabilities.
- **Denied capabilities:** They should remain visible as unavailable.
- **Approval dialog:** Should display exact executable, arguments, and current working directory without leaking environment values.
- **Real-time updates:** If lane rows do not move automatically, verify the extension is fetching lane replays and updating status on `session_started` and settling events.
- **Snapshot management:** Ensure snapshot publish/review/apply workflows integrate properly with lane coordination and strengthened authorization policies.
- **Memory coordination:** Verify that `memory.proposed` activity events are being published and notifications are flowing through the bridge transport layer.
- **Bridge connectivity:** Check bridge service availability when experiencing transport failures during snapshot operations.

**Section sources**
- [2026-10-26-cp5.7-lane-surface.md:1-60](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md#L1-L60)
- [2026-10-28-e8.2e-surface.md:1-179](file://docs/evidence/2026-10-28-e8.2e-surface.md#L1-L179)
- [lane-run.ts:1-301](file://apps/desktop-extension/src/session/lane-run.ts#L1-L301)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

## Conclusion
CodeHaven's lane system isolates AI agent execution while keeping collaboration coherent through explicit handoffs, durable checkpoints, structured snapshot coordination with strengthened authorization policies, and integrated memory coordination. Lanes carry bounded, validated membership information and agent status. The lane-event log provides retry-safe, append-only history that clients can replay to observe intermediate states. The snapshot system adds structured change proposals with review and apply workflows, including local recovery from interrupted operations and conflict resolution tracking through `resolvedAt` timestamps. The strengthened authorization policies ensure robust security through attribution validation, member-scoped reading, self-review prevention, and target lane ownership validation. The memory coordination integration publishes session-less `memory.proposed` activity events that flow through the bridge's transport layer, enabling notification system integration and snapshot push/fetch operations. The REST API enforces workspace/session/actor scoping across all operations with comprehensive schema validation, and the VS Code extension surfaces approval, launch control, snapshot management, memory coordination, and status updates. For long-running tasks, rely on cursored replays, handle conflicts explicitly, treat lane departure and session closure as terminal boundaries, use snapshot recovery workflows for complex merge scenarios, and leverage the bridge transport layer for efficient local-to-remote synchronization.

[No sources needed since this section summarizes without analyzing specific files]