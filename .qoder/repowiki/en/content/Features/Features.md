# Features

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [shared-memory-fabric.md](file://docs/architecture/shared-memory-fabric.md)
- [memory-coordination-integration.md](file://docs/architecture/memory-coordination-integration.md)
- [handoffs-readme.md](file://docs/handoffs/README.md)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [realtime.ts](file://apps/api/src/realtime.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [lane-events-contract.ts](file://packages/contracts/src/lane-events.ts)
- [2026-11-01-lane-merge.md](file://docs/evidence/2026-11-01-lane-merge.md)
- [2026-11-01-lane-landing.md](file://docs/superpowers/plans/2026-11-01-lane-landing.md)
</cite>

## Update Summary
**Changes Made**   
- Updated the "Lane-Based Agent Execution" section to reflect that the previously divergent UI surface lane has been merged into the main development branch
- Added evidence-based context about the merge of `ui/surface` into `cp5.7-lane-manifest`
- Clarified that the UI surface is now part of one unified branch rather than separate lanes
- Updated the conclusion to reflect the current state of feature consolidation

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core User-Facing Features](#core-user-facing-features)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Feature Analysis](#detailed-feature-analysis)
6. [Dependency and Integration Analysis](#dependency-and-integration-analysis)
7. [Performance and Reliability Characteristics](#performance-and-reliability-characteristics)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
CodeHaven is a collaborative IDE platform where people and locally run coding agents work together inside Git-backed sessions. The backend coordinates people, plans, memory, and review state but does not receive repository source code, prompts, transcripts, or provider credentials. Source changes move through the user's local Git client and host; coordination moves through durable events and authenticated realtime channels.

At this stage, most product capabilities are implemented as pure domain logic, contracts, and service boundaries, while the full end-to-end loop — including live database persistence, two-user synchronization, and the complete UI — is still under construction. **The UI surface lane has been consolidated onto the main development branch**, creating a single unified branch (`cp5.7-lane-manifest`) that contains both the core collaboration features and the UI surface components.

**Section sources**
- [README.md:1-10](file://README.md#L1-L10)
- [README.md:11-22](file://README.md#L11-L22)
- [2026-11-01-lane-merge.md:1-20](file://docs/evidence/2026-11-01-lane-merge.md#L1-L20)

## Project Structure
The repository is organized by feature layer rather than by application boundary:

| Area | Responsibility |
|---|---|
| `apps/api` | Backend routes, services, authorization, session/lane management, lane-event ingestion, realtime SSE transport |
| `apps/local-agent-bridge` | Local IPC server that authenticates the extension, launches agent processes, manages worktrees, snapshots, and Git apply operations |
| `apps/desktop-extension` | First-party VS Code extension providing shell, Mission Control, context preview, and bridge integration |
| `apps/web` | Web application frontend (merged from UI surface lane) |
| `design/studio` | Studio design system and React components (merged from UI surface lane) |
| `packages/contracts` | Typed wire contracts used across process and package boundaries |
| `packages/collaboration-domain` | Pure event-sourced engine for intents, claims, handoffs, checkpoints, and lane state |
| `packages/memory-core` | Memory event replay, projection, freshness evaluation, conflict sets, deterministic snapshot export |
| `packages/context-core` | Context selection, ranking, prompt rendering, manifest handling, and session-start composition |
| `packages/index-core` | Local scanning, chunking, full-text search, and retrieval (described in architecture documents) |
| `packages/db` | Migrations and SQL helpers |
| `tests/integration` | Cross-package suites exercising seams such as memory ↔ collaboration |

```mermaid
graph TB
  Extension["Desktop Extension"]
  Bridge["Local Agent Bridge"]
  API["Backend API"]
  Engine["Collaboration Domain Engine"]
  Memory["Memory Core"]
  Context["Context Core"]
  Contracts["Contracts"]
  DB["PostgreSQL"]
  GitHost["User Git Host"]
  WebUI["Web Application (Merged)"]

  Extension --> Bridge
  Extension --> API
  Bridge --> GitHost
  Bridge --> Engine
  API --> Engine
  API --> DB
  Engine --> Contracts
  Memory --> Contracts
  Context --> Contracts
  Context --> Memory
  WebUI --> API
```

**Diagram sources**
- [README.md:54-75](file://README.md#L54-L75)
- [data-flow.md:12-28](file://docs/architecture/data-flow.md#L12-L28)
- [2026-11-01-lane-merge.md:30-50](file://docs/evidence/2026-11-01-lane-merge.md#L30-L50)

**Section sources**
- [README.md:54-75](file://README.md#L54-L75)
- [2026-11-01-lane-merge.md:30-50](file://docs/evidence/2026-11-01-lane-merge.md#L30-L50)

## Core User-Facing Features
This section describes the user-visible capabilities exposed by the current codebase and design.

| Feature | What it enables | Current status |
|---|---|---|
| Multi-user sessions | Teams create shared development sessions, invite participants, and inspect active lanes | Session lifecycle and participant management are implemented as backend services with membership-based authorization |
| Lane-based agent execution | Agents run in isolated lanes with human-readable statuses, handoffs, pauses, and checkpoints | Domain model and lane/event surface exist; adapter-driven runs and worktree creation are largely design at this checkpoint |
| Persistent memory fabric | Agents and reviewers share evidence-shaped knowledge anchors with conflict detection, freshness checks, and deterministic projections | Pure domain implementation exists; backend persistence and cross-user sync are deferred |
| Context selection | Relevant memory items and local index results are assembled into a bounded prompt package | Ranking, scope filtering, freshness gating, and prompt rendering are implemented |
| Git-backed collaboration | Reviews and approvals happen without sending source code to the platform | Local Git commands and error mappings exist; full publish/apply workflow is design |
| Realtime coordination | Team members observe activity, presence, lane status, and ticket-like messages through SSE | Transport, tickets, membership recheck, and lane notifications are implemented |
| Ticket-based messaging | Lane providers emit structured events that are stored and replayed per lane | Envelope contract and lane-event service are implemented |
| Web UI surface | Full-stack web application with authentication, workspace management, and session interfaces | **Consolidated into main branch** - UI surface lane merged with core collaboration features |

**Section sources**
- [README.md:1-10](file://README.md#L1-L10)
- [data-flow.md:12-28](file://docs/architecture/data-flow.md#L12-L28)
- [2026-11-01-lane-merge.md:1-20](file://docs/evidence/2026-11-01-lane-merge.md#L1-L20)

## Architecture Overview
The system separates what the user owns from what the platform observes:

```mermaid
sequenceDiagram
  participant Human as "Human Reviewer"
  participant Extension as "Desktop Extension"
  participant Bridge as "Local Agent Bridge"
  participant Agent as "Agent Process"
  participant API as "Backend API"
  participant Stream as "SSE Stream"
  participant Peer as "Peer Desktop"

  Human->>Extension: Start session or lane
  Extension->>Bridge: Launch approved command
  Bridge->>Agent: Execute with allowlisted environment
  Agent->>Bridge: Emit normalized lane events
  Bridge->>API: Append lane event envelope
  API->>Stream: Publish durable activity event
  Stream-->>Peer: Replay + live frames
  Peer->>API: Review decision or checkpoint
  Note over Bridge,Agent: Source files change locally
  Note over API,Peer: Only metadata crosses the network
```

**Diagram sources**
- [data-flow.md:12-28](file://docs/architecture/data-flow.md#L12-L28)
- [data-flow.md:31-60](file://docs/architecture/data-flow.md#L31-L60)

Key design properties:
- Repository source never reaches the platform by default.
- Coordination and review metadata do.
- Realtime subscriptions are workspace-scoped, ticket-verified, and membership-checked on a timer.
- Lane events are separate from the coordination activity log.
- **The UI surface is now part of the same branch as core features**, eliminating previous divergence concerns.

**Section sources**
- [data-flow.md:12-28](file://docs/architecture/data-flow.md#L12-L28)
- [data-flow.md:31-60](file://docs/architecture/data-flow.md#L31-L60)
- [2026-11-01-lane-merge.md:1-20](file://docs/evidence/2026-11-01-lane-merge.md#L1-L20)

## Detailed Feature Analysis

### Multi-User Session Management
Sessions represent shared development tasks. A session has a workspace, goal, base commit, open state, creator, and participants. Participants are added and removed against live workspace membership, and their session role cannot exceed their workspace role.

#### User Workflow
1. An authorized user creates a session with an identifier, goal, and base commit.
2. The backend validates the input through the collaboration domain and persists both the session and the creator's participation.
3. Other users can be added only if they are live members of the same workspace.
4. Lanes are joined only by session participants who have update permission.
5. Ending a session stops new lane joins and plan work but does not automatically release existing lane claims.

```mermaid
flowchart TD
  Start["Create Session"] --> Validate["Validate Input and Authorization"]
  Validate --> CreateDomain["Create Domain Record"]
  CreateDomain --> Persist["Persist Session and Creator Participation"]
  Persist --> Invite["Invite Participant"]
  Invite --> CheckMembership["Check Live Workspace Membership"]
  CheckMembership --> AddParticipant["Add Participant Without Role Override"]
  AddParticipant --> JoinLane["Join Lane as Session Participant"]
  JoinLane --> Monitor["Monitor Lane Status"]
  Monitor --> EndSession["End Session"]
  EndSession --> StopNewWork["Stop New Lane Joins and Plan Work"]
```

**Diagram sources**
- [collaboration-sessions.ts:201-260](file://apps/api/src/collaboration-sessions.ts#L201-L260)
- [collaboration-sessions.ts:260-430](file://apps/api/src/collaboration-sessions.ts#L260-L430)
- [collaboration-sessions.ts:430-595](file://apps/api/src/collaboration-sessions.ts#L430-L595)

#### Configuration and Security Notes
- Session roles come from live membership, not from request payloads.
- Removing a participant is idempotent.
- Lane joining requires both workspace permission and session membership.
- Lane ownership matters: leaving or changing agent status must be performed by the lane actor.

**Section sources**
- [collaboration-sessions.ts:201-260](file://apps/api/src/collaboration-sessions.ts#L201-L260)
- [collaboration-sessions.ts:260-430](file://apps/api/src/collaboration-sessions.ts#L260-L430)
- [collaboration-sessions.ts:430-595](file://apps/api/src/collaboration-sessions.ts#L430-L595)

### Lane-Based Agent Execution with Handoffs and Checkpoints
A lane is an isolated workstream attached to a session. It records its lane actor, provider, declared capabilities, agent status, and coordination state. The collaboration engine models intents, claims, handoffs, pauses, and checkpoints so multiple lanes can coordinate safely.

#### Lane Lifecycle
- **Join:** The lane actor registers the lane, provider, and capabilities.
- **Run:** The bridge launches the agent process and forwards normalized lane events.
- **Handoff:** One lane can publish a handoff describing resources and decisions for another.
- **Pause:** A lane can pause itself with reason codes and resource keys.
- **Checkpoint:** A reviewer decides a paused checkpoint, recording inspected resources and decision codes.
- **Leave:** The lane actor leaves; leaving is idempotent.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Working : "session_started / running"
  Working --> Waiting : "approval_waiting / blocked"
  Waiting --> Working : "approved"
  Working --> Paused : "pause"
  Paused --> Decided : "checkpoint decided"
  Decided --> Working : "resume"
  Working --> Idle : "completed / failed / cancelled"
  Idle --> [*]
```

**Diagram sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [lane-events.ts:90-150](file://apps/api/src/lane-events.ts#L90-L150)

#### Lane Event Processing
Lane events are not part of the coordination activity log. They carry provider-normalized state such as session start, finish, approval waiting, status changes, progress summaries, and file changes. The service maps them to a small set of lane agent statuses: working, waiting, idle, or no projection for diagnostic errors.

```mermaid
flowchart TD
  Receive["Receive Lane Event Envelope"] --> Validate["Validate Strict Envelope"]
  Validate --> Authorize["Authorize Lane Actor and Session Membership"]
  Authorize --> Idempotent{"Same Event ID?"}
  Idempotent -->|Yes| ReturnOriginal["Return Original Stored Event"]
  Idempotent -->|No| CheckLane{"Lane Left?"}
  CheckLane -->|Yes| RejectLeft["Reject as Lane Left"]
  CheckLane -->|No| Store["Store with Lane Sequence"]
  Store --> Project["Project Lane Agent Status"]
  Project --> Notify["Emit Activity Event"]
```

**Diagram sources**
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [lane-events.ts:80-150](file://apps/api/src/lane-events.ts#L80-L150)
- [lane-events-contract.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

#### Configuration Options
- Lane status values are restricted to `idle`, `working`, `waiting`, and `interrupted`.
- Lane event envelopes contain bounded fields and reject sensitive data shapes.
- Replays include next cursor, latest sequence, and caught-up status.

**Section sources**
- [collaboration-sessions.ts:430-595](file://apps/api/src/collaboration-sessions.ts#L430-L595)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [lane-events.ts:1-150](file://apps/api/src/lane-events.ts#L1-L150)
- [lane-events-contract.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Memory Fabric: Persistent Knowledge Anchors
The memory fabric is an event-sourced projection of memory items, claims, conflicts, entities, and edges. Items carry scopes, kinds, statements, confidence, anchors, and provenance. Claims express relationships between subjects, predicates, and objects. Conflicts are detected when competing active claims disagree.

#### Key Concepts
| Concept | Meaning |
|---|---|
| Item | A memory record with scope, kind, statement, anchors, and status |
| Claim | A typed relationship between subject, predicate, and object |
| Anchor | A pointer to file, symbol, commit, test, or session context |
| Freshness | Whether an anchored item matches the current workspace state |
| Conflict set | A stable grouping of competing active claims |
| Projection | Deterministic snapshot built from events |

```mermaid
classDiagram
  class MemoryItem {
    +string id
    +string scope
    +string kind
    +string statement
    +number confidence
    +anchors
    +status
  }
  class Claim {
    +string subject
    +string predicate
    +string object
    +status
  }
  class ConflictSet {
    +string id
    +readonly string[] memoryIds
  }
  class FreshnessResult {
    +string state
    +string[] reasons
  }

  MemoryItem --> Claim : "has"
  ConflictSet --> MemoryItem : "names"
  FreshnessResult --> MemoryItem : "evaluates"
```

**Diagram sources**
- [shared-memory-fabric.md:1-60](file://docs/architecture/shared-memory-fabric.md#L1-L60)
- [shared-memory-fabric.md:60-120](file://docs/architecture/shared-memory-fabric.md#L60-L120)

#### User Workflow
1. An agent proposes memory shaped like a bounded statement with typed claims and anchors.
2. Authorized humans or policy approve proposals.
3. Anchors are evaluated against the local workspace state.
4. Competing claims form conflict sets.
5. Resolution records which memory is accepted without deleting the other side.
6. The selected memory is included in the agent's prompt package.

```mermaid
flowchart TD
  Propose["Propose Memory"] --> Validate["Validate Scope, Kind, Statement, Anchors"]
  Validate --> Approve["Approve Through Policy or Human Decision"]
  Approve --> EvaluateFreshness["Evaluate Anchors Against Local State"]
  EvaluateFreshness --> DetectConflicts["Detect Competing Claims"]
  DetectConflicts --> Resolve["Resolve Conflict by Accepting One Side"]
  Resolve --> Select["Select Approved Non-Stale Items"]
  Select --> RenderPrompt["Render Bounded Prompt Package"]
```

**Diagram sources**
- [shared-memory-fabric.md:60-120](file://docs/architecture/shared-memory-fabric.md#L60-L120)
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

#### Important Limitations
- Backend persistence, authorization, and two-user synchronization are deferred.
- The graph projection is computed, not persisted.
- There is a known integration defect where the permissive default policy was wired instead of the role-aware rule until the seam is fully connected.

**Section sources**
- [shared-memory-fabric.md:1-60](file://docs/architecture/shared-memory-fabric.md#L1-L60)
- [shared-memory-fabric.md:60-120](file://docs/architecture/shared-memory-fabric.md#L60-L120)
- [shared-memory-fabric.md:120-184](file://docs/architecture/shared-memory-fabric.md#L120-L184)
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

### Context Selection System
The context selection system builds a bounded prompt package by combining:
- Approved, non-stale memory items.
- Freshness verdicts.
- Local index hits.
- Session goal, plan summary, and recovery instructions.
- Scope-based inclusion flags.
- Budget limits for item count and approximate byte size.

#### Ranking and Filtering Rules
- Scope precedence favors workspace-shared memory, then session-shared, user-private, agent-private, and portable-user.
- Kind precedence favors constraints, decisions, facts, handoffs, lessons, preferences, and episodes.
- Relevance score comes from anchor overlap with words in the user prompt.
- Ties are broken deterministically by confidence, creation time, and id.
- Anchored items without a freshness result are treated as stale.
- Unanchored items without a freshness result are treated as fresh.

```mermaid
flowchart TD
  Inputs["Memory Items, Freshness, Index Hits, Prompt"] --> Filter["Filter by Status, Identity, and Scope"]
  Filter --> Rank["Rank by Scope, Kind, Anchor Overlap, Confidence, Time, Id"]
  Rank --> Budget["Apply Item Count and Byte Budget"]
  Budget --> Manifest["Build Manifest and Exclusions"]
  Manifest --> Render["Render Prompt Package"]
```

**Diagram sources**
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

#### Configuration Options
| Option | Default | Purpose |
|---|---:|---|
| `includeUserPrivate` | Not required; runtime fallback denies | Whether private user memory may enter the prompt |
| `includeAgentPrivate` | Not required; runtime fallback denies | Whether lane-private agent memory may enter the prompt |
| `includeSessionShared` | Not required; runtime fallback denies | Whether session-shared memory may enter the prompt |
| `maxItems` | 50 | Maximum memory entries included |
| `maxBytes` | 32,000 | Approximate memory budget |
| `scopePolicy` | Required interface | Determines read, propose, approve, and archive permissions |

**Section sources**
- [memory-context.ts:1-120](file://packages/context-core/src/memory-context.ts#L1-L120)
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)

### Git-Backed Collaboration Without Transmitting Source
CodeHaven's collaboration model keeps source movement local and direct:

- The desktop extension and bridge manage Git worktrees, snapshots, diffs, identity, and apply operations.
- The platform receives only metadata about snapshots and reviews.
- Peers fetch refs directly from the Git host and merge locally.
- Errors such as dirty worktrees, stale bases, missing objects, unsafe references, and recovery-required states are mapped to machine-readable codes.

```mermaid
sequenceDiagram
  participant Lane as "Lane Worktree"
  participant Bridge as "Local Bridge"
  participant GitHost as "Git Host"
  participant Platform as "Platform Metadata"

  Lane->>Bridge: Create snapshot
  Bridge->>GitHost: Commit and push ref
  Bridge->>Platform: Publish metadata only
  Platform-->>Peer: Notification
  Peer->>GitHost: Fetch ref
  Peer->>Peer: Merge locally
```

**Diagram sources**
- [data-flow.md:12-28](file://docs/architecture/data-flow.md#L12-L28)
- [data-flow.md:31-60](file://docs/architecture/data-flow.md#L31-L60)
- [server.ts:1-120](file://apps/local-agent-bridge/src/server.ts#L1-L120)

#### Configuration and Safety Controls
- Approved launch payloads name exact executables, argument arrays, and working directories.
- Environment variables are explicit, not inherited.
- Git operation failures map to explicit codes such as `dirty`, `stale_base`, `missing_object`, `unsafe_ref`, and `recovery_required`.
- The invariant that repository source does not travel to the platform is documented as a boundary crossing.

**Section sources**
- [data-flow.md:31-60](file://docs/architecture/data-flow.md#L31-L60)
- [server.ts:1-120](file://apps/local-agent-bridge/src/server.ts#L1-L120)

### Real-Time Coordination Through SSE Events and Tickets
Realtime delivery uses Server-Sent Events with workspace-scoped streams. Clients authenticate with short-lived HMAC-signed tickets. Each connection periodically rechecks live membership so revocation or removal takes effect quickly.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant API as "Backend API"
  participant Stream as "SSE Stream"
  participant Activity as "Activity Log"

  Client->>API: Request realtime ticket
  API-->>Client: Signed ticket + expiry
  Client->>Stream: Connect with Last-Event-ID
  Stream->>Stream: Verify ticket and workspace
  Stream->>Activity: Poll durable events
  Activity-->>Stream: Events after cursor
  Stream-->>Client: Events, heartbeat, lane hints
  Stream->>Stream: Recheck membership on timer
  Stream-->>Client: Close when removed
```

**Diagram sources**
- [realtime.ts:1-120](file://apps/api/src/realtime.ts#L1-L120)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

#### Ticket Properties
| Property | Detail |
|---|---|
| Lifetime | Two minutes by default |
| Signature | HMAC-SHA256 over base64url-encoded payload |
| Claims | Ticket ID, workspace ID, user ID, device ID, expiry |
| Authority | Topic routing only; real authorization is live membership |
| Failure response | Generic rejected value to avoid oracle leaks |

#### SSE Transport Properties
| Property | Detail |
|---|---|
| Connection | Keep-alive stream per workspace |
| Cursor | `Last-Event-ID` for durable catch-up |
| Poll interval | 1 second default |
| Membership recheck | 5 seconds default |
| Heartbeat | 15 seconds default |
| Batch size | 100 events per poll |
| Lane hints | Separate event name so lane cursors do not become activity cursors |

**Section sources**
- [realtime.ts:1-120](file://apps/api/src/realtime.ts#L1-L120)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

### Handoffs and Checkpoints Between Humans and Agents
A handoff is a snapshot of one session used to document how a decision was reached. In the collaboration domain, handoffs connect claims and resources, while checkpoints pause lanes and require human decisions before resuming.

```mermaid
flowchart TD
  LaneStart["Lane Starts Work"] --> ClaimResources["Request Resources"]
  ClaimResources --> Approval{"Approval Needed?"}
  Approval -->|No| Continue["Continue Working"]
  Approval -->|Yes| Wait["Wait for Approval"]
  Continue --> Pause["Pause Lane with Reason and Resources"]
  Pause --> Review["Reviewer Inspects and Decides"]
  Review --> Resume["Resume Eligible Requests"]
```

**Diagram sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [handoffs-readme.md:1-33](file://docs/handoffs/README.md#L1-L33)

**Section sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [handoffs-readme.md:1-33](file://docs/handoffs/README.md#L1-L33)

## Dependency and Integration Analysis

### Memory Fabric and Safe Parallel Change Seam
The only actual integration point between memory and collaboration is narrow: a memory item is claimable as a coordination resource with kind `memory`, keyed by memory id, overlapping only on identical keys. The caller composes the systems; neither side automatically publishes the other's events.

```mermaid
graph LR
  MemoryFabric["Memory Fabric<br/>items, claims, conflicts"]
  Seam["Coordination Resource<br/>kind: memory"]
  Engine["Collaboration Engine<br/>claims, handoffs, checkpoints"]

  MemoryFabric --> Seam
  Seam --> Engine
```

**Diagram sources**
- [memory-coordination-integration.md:1-40](file://docs/architecture/memory-coordination-integration.md#L1-L40)
- [memory-coordination-integration.md:40-107](file://docs/architecture/memory-coordination-integration.md#L40-L107)

#### Known Integration Defect
The memory selection path originally fell back to a permissive policy rather than the role-aware policy. The fix moved the policy interface into contracts and made `selectMemoryForContext` require a scope policy. Until the seam is wired into production, the permissive default remains the documented risk.

**Section sources**
- [memory-coordination-integration.md:1-40](file://docs/architecture/memory-coordination-integration.md#L1-L40)
- [memory-coordination-integration.md:40-107](file://docs/architecture/memory-coordination-integration.md#L40-L107)
- [shared-memory-fabric.md:120-184](file://docs/architecture/shared-memory-fabric.md#L120-L184)

### Component Relationships
```mermaid
graph TB
  Contracts["@codehaven/contracts"]
  CollaborationDomain["@codehaven/collaboration-domain"]
  MemoryCore["@codehaven/memory-core"]
  ContextCore["@codehaven/context-core"]
  Api["@codehaven/api"]
  Bridge["Local Agent Bridge"]
  WebUI["Web App (Merged)"]

  Api --> Contracts
  Api --> CollaborationDomain
  Api --> MemoryCore
  Bridge --> Contracts
  ContextCore --> Contracts
  ContextCore --> MemoryCore
  CollaborationDomain --> Contracts
  WebUI --> Api
```

**Diagram sources**
- [README.md:54-75](file://README.md#L54-L75)
- [memory-context.ts:1-60](file://packages/context-core/src/memory-context.ts#L1-L60)
- [2026-11-01-lane-merge.md:30-50](file://docs/evidence/2026-11-01-lane-merge.md#L30-L50)

**Section sources**
- [README.md:54-75](file://README.md#L54-L75)
- [2026-11-01-lane-merge.md:30-50](file://docs/evidence/2026-11-01-lane-merge.md#L30-L50)

## Performance and Reliability Characteristics
- **Determinism:** Memory IDs, entity IDs, edge lists, conflict IDs, and rankings are deterministic so replays rebuild identical snapshots.
- **Idempotency:** Duplicate lane event IDs with identical content return the original stored event; duplicate IDs with different content are conflicts.
- **Sequencing:** Lane events use producer-level `runSequence`; the server assigns a durable `laneSequence`.
- **Boundary safety:** Lane event envelopes reject absolute paths, prompts, transcripts, tool output, and credentials.
- **Recovery:** Durable activity replay resumes from a cursor; SSE reconnects drop duplicates and keep lane cursors inside lane payloads.
- **Resource isolation:** Lane events are separate from coordination activity events, preventing provider status from being mistaken for coordination decisions.
- **Branch consolidation:** With the UI surface merged into the main branch, there is no longer a need to maintain separate lane branches for UI vs. core features.

**Section sources**
- [shared-memory-fabric.md:60-120](file://docs/architecture/shared-memory-fabric.md#L60-L120)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [lane-events-contract.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [2026-11-01-lane-merge.md:1-20](file://docs/evidence/2026-11-01-lane-merge.md#L1-L20)

## Troubleshooting Guide

### Lane Events Fail With Conflict
| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| `event_id_reused` | Same event ID sent with different content | Generate a fresh event ID; do not retry blindly |
| `run_sequence_conflict` | Producer skipped or duplicated a run sequence | Reset the run sequence to the expected next value |
| `lane_left` | Lane has already left | Treat as terminal; do not append new events |

**Section sources**
- [lane-events-contract.ts:80-114](file://packages/contracts/src/lane-events.ts#L80-L114)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)

### SSE Subscription Closes Unexpectedly
| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| Connection drops after membership removal | Membership recheck closes unauthorized streams | Reconnect and obtain a new ticket |
| Events arrive late | Proxy buffering or compression | Ensure `no-cache` and `no-transform` headers are honored |
| Missed events after reconnect | Missing or wrong `Last-Event-ID` | Resume from the last received activity cursor |

**Section sources**
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

### Memory Is Stale or Excluded
| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| Anchored memory excluded as stale | File, symbol, or commit hash changed | Refresh anchors or supersede outdated memory |
| Memory excluded as scope denied | Caller lacks permission or wrong workspace/session/lane | Adjust scope or authorization policy |
| Memory excluded as over budget | Too many items or too much manifest text | Reduce prompt width, exclude lower-priority items |
| Private memory unexpectedly included | Permissive default policy wired before seam completion | Audit production wiring of `scopePolicy` |

**Section sources**
- [memory-context.ts:201-380](file://packages/context-core/src/memory-context.ts#L201-L380)
- [shared-memory-fabric.md:120-184](file://docs/architecture/shared-memory-fabric.md#L120-L184)

### Git Operations Report Stale Base or Dirty Worktree
| Symptom | Error Mapping | Recommended Action |
|---|---|---|
| Uncommitted changes | `dirty` → `conflict` | Commit, stash, or reset according to workflow |
| HEAD not on a usable branch | `detached` → `invalid_request` | Checkout a branch or valid base |
| Reference moved past snapshot base | `stale_base` → `conflict` | Fetch latest ref and retry against current base |
| Unsafe path or branch | `unsafe_path` / `unsafe_branch` → `invalid_request` | Use managed worktree rules |
| Recovery required | `recovery_required` → `internal` | Run repair flow before retrying |

**Section sources**
- [server.ts:1-120](file://apps/local-agent-bridge/src/server.ts#L1-L120)

## Conclusion
CodeHaven's current feature surface provides strong foundations for team collaboration around Git-backed development:

- Sessions and lanes separate human oversight from agent workstreams.
- Lane events provide durable, idempotent, and narrowly scoped agent telemetry.
- The memory fabric defines a strict, deterministic, evidence-oriented knowledge model.
- Context selection enforces scope, freshness, relevance, and budget constraints.
- Realtime coordination delivers durable catch-up with fast membership revocation.
- Git-backed workflows intentionally keep source local and metadata remote.
- **The UI surface has been successfully consolidated into the main development branch**, eliminating previous divergence between UI and core features.

What remains is the production wiring of memory persistence, authorization, two-user synchronization, adapter-driven agent execution, worktree lifecycle, snapshot publishing, and review application. Until those pieces are connected, the strongest evidence of correctness is the pure domain behavior, typed contracts, tests, and the documented trust boundaries. **The consolidation of the UI surface lane into the main branch represents a significant step forward in unifying the CodeHaven codebase, making it easier to develop and maintain both the collaboration features and the user interface as a cohesive product.**

**Section sources**
- [2026-11-01-lane-merge.md:1-20](file://docs/evidence/2026-11-01-lane-merge.md#L1-L20)
- [2026-11-01-lane-landing.md:1-30](file://docs/superpowers/plans/2026-11-01-lane-landing.md#L1-L30)