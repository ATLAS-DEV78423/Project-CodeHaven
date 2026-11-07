# Collaboration Domain Package

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [delivery.ts](file://packages/collaboration-domain/src/delivery.ts)
- [resource-overlap.ts](file://packages/collaboration-domain/src/resource-overlap.ts)
- [context-package.ts](file://packages/collaboration-domain/src/context-package.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)
- [authorize.ts](file://packages/collaboration-domain/src/identity/authorize.ts)
- [memory-policy.ts](file://packages/collaboration-domain/src/identity/memory-policy.ts)
- [memory-scope.ts](file://packages/collaboration-domain/src/identity/memory-scope.ts)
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
The collaboration domain package is the pure coordination engine for multi-agent workflows. It defines immutable session, lane, intent, claim, handoff, checkpoint, and event records, and exposes deterministic functions that transform state without I/O. Its responsibilities are:

- Track agent intents and resource claims.
- Detect overlapping or conflicting resource access.
- Transfer task ownership between lanes through handoffs.
- Pause work with checkpoints and resume, reject, or transfer it through decisions.
- Replay an ordered event log to reconstruct state deterministically.
- Expose a durable-first fan-out bus and client-side cursor for safe delivery.
- Provide a bounded identity and authorization surface used by lane membership and policy fixtures.

The package deliberately keeps persistence, transport, workspace membership, role revocation, and human authorization out of its core mutation logic. Those concerns live in adapters and higher layers; this package returns immutable snapshots and events so callers can persist, broadcast, and replay them safely.

## Project Structure
The package exports a single barrel from `src/index.ts`, which re-exports:

- Session creation, closure, and principal helpers.
- Lane registry operations for agent membership and status.
- The coordination engine for intents, claims, handoffs, checkpoints, and replay.
- Resource overlap and conflict detection utilities.
- Delivery primitives: a coordination bus and an event cursor.
- A shared session context builder for lanes.
- Identity action types, authorization entry points, memory scope helpers, and a fixture memory policy.

```mermaid
graph TB
  Index["Index Barrel<br/>src/index.ts"] --> Engine["Coordination Engine<br/>src/engine.ts"]
  Index --> Session["Session Model<br/>src/session.ts"]
  Index --> Lanes["Lane Registry<br/>src/lanes.ts"]
  Index --> Delivery["Delivery Bus & Cursor<br/>src/delivery.ts"]
  Index --> Overlap["Resource Overlap<br/>src/resource-overlap.ts"]
  Index --> Context["Session Context Builder<br/>src/context-package.ts"]
  Index --> IdentityActions["Identity Action Types<br/>src/identity/actions.ts"]
  Index --> Authorize["Authorization Entry Point<br/>src/identity/authorize.ts"]
  Index --> MemoryPolicy["Memory Policy Fixture<br/>src/identity/memory-policy.ts"]
  Index --> MemoryScope["Memory Scope Authorization<br/>src/identity/memory-scope.ts"]
```

**Diagram sources**
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)

**Section sources**
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)

## Core Components
The domain model centers on six ideas:

| Concept | Purpose | Immutability / State Behavior |
|---|---|---|
| Session | Bounded collaboration context shared by multiple lanes, including principals, goal, base commit, lifecycle state, and creation time. | Pure functions return new records; closing is idempotent. |
| Lane | One agent process boundary inside a session, carrying actor, provider, capabilities, agent status, join/left timestamps. | Registry creates new records; leave and status updates replace entries immutably. |
| Intent | An agent’s declared plan over resources under a session-scoped goal. | Engine stores intents and maps current lane intent per lane. |
| Claim | Ownership-like lease over one resource, derived from an intent. | Claims transition through requested, waiting, granted, paused, released, and transferred states. |
| Handoff | Evidence that a lane has prepared to release its active claims to another lane. | Immutable record emitted as an event; required before releasing a lease. |
| Checkpoint | Human or system decision point when a lane pauses its work. | Incomplete checkpoints accept accepted, rejected, unresolved, or transferred decisions. |
| Event | Durable, ordered record of every state change. | Monotonic sequence, schema validation, deterministic replay, and idempotency checks. |

All mutations return a result envelope rather than throwing normal control flow, except for invalid input and replay integrity violations. Successful results include emitted events; failed results include rejection or conflict codes and may still emit partial events produced before rollback.

**Section sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

## Architecture Overview
At runtime, the collaboration domain package sits below transport and persistence and above agent processes.

```mermaid
graph TB
  Agent["Agent Process"] --> LaneRegistry["Lane Registry<br/>Membership & Status"]
  Agent --> Engine["Coordination Engine<br/>Claims, Handoffs, Checkpoints"]
  Engine --> Events["Ordered Event Log"]
  Engine --> Snapshot["Immutable Snapshot"]
  Engine --> DeliveryBus["Coordination Bus<br/>Durable Fan-Out"]
  DeliveryBus --> Subscribers["External Consumers"]
  Engine --> Replayer["Event Replay<br/>applyEvents()"]
  Replayer --> Snapshot
  Snapshot --> Persistence["Adapter Layer<br/>Not in this package"]
  Persistence --> Events
```

Key architectural rules:

- The engine is the sole producer of coordination events.
- The lane registry owns membership and agent status but does not write engine state.
- All transformations are pure with respect to their inputs; internal state is captured and restored around mutations.
- Events carry monotonic sequence numbers, workspace/session scoping, and schema validation.
- Clients receive only events attached to committed results via the coordination bus.
- Replay enforces strict event ordering, idempotency, claim transitions, handoff binding, and checkpoint evidence.

**Diagram sources**
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)
- [engine.ts:1660-1797](file://packages/collaboration-domain/src/engine.ts#L1660-L1797)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)

## Detailed Component Analysis

### Session Model
The session represents one logical collaboration bounded by a workspace, session identifier, goal, base commit, principals, lifecycle state, and creation timestamp.

Validation order matters:

1. Workspace and session identifiers must be valid.
2. Principals must be valid and non-empty.
3. Principal user identifiers must be unique.
4. Goal length must be within the package-defined bound.
5. Base commit must match the allowed hex pattern.

Closing a session is idempotent: calling it on an already closed session returns the same record unchanged. There is no closing timestamp because the record carries only the open-time creation timestamp.

Principal helpers let callers check whether a user belongs to the session and retrieve that principal’s record.

```mermaid
flowchart TD
  Start(["createSession(input, now)"]) --> ValidateInput["Validate workspaceId, sessionId, principals"]
  ValidateInput --> NonEmpty{"Principals non-empty?"}
  NonEmpty -->|No| RejectEmpty["Reject: empty-principals"]
  NonEmpty --> Unique{"Unique userIds?"}
  Unique -->|No| RejectDuplicate["Reject: duplicate-principal"]
  Unique --> Goal["Validate goal length"]
  Goal --> GoalValid{"Goal valid?"}
  GoalValid -->|No| RejectGoal["Reject: invalid-goal"]
  GoalValid --> Commit["Validate baseCommit"]
  Commit --> CommitValid{"Base commit valid?"}
  CommitValid -->|No| RejectCommit["Reject: invalid-base-commit"]
  CommitValid --> Ok["Return open SessionRecord"]
  Close(["closeSession(record, now)"]) --> Closed{"Already closed?"}
  Closed -->|Yes| ReturnSame["Return unchanged record"]
  Closed -->|No| ReturnClosed["Return new record with closed state"]
```

**Diagram sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

**Section sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

### Lane Registry
Each lane corresponds to an agent process. The registry tracks:

- Lane identifier.
- Actor identifier.
- Provider identifier.
- Capabilities.
- Agent status: idle, working, waiting, interrupted.
- Join and optional left timestamps.

Join validates the payload first, then contracts, then session rules. Leave is idempotent. Setting agent status fails if the lane is missing or has already left.

The private-payload guard prevents sensitive data such as prompts, transcripts, stdout, credentials, or source from leaking into lane membership payloads.

```mermaid
classDiagram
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

  LaneRegistry --> LaneRecord : "creates and reads"
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

### Coordination Engine: Claims, Conflicts, and Transactions
The coordination engine is the central mutable projection for intents, claims, handoffs, checkpoints, approvals, lane states, and the event log. Every public mutation is wrapped in a transactional boundary:

1. Capture a deep snapshot of all internal maps and arrays.
2. Execute the operation.
3. On exception, restore the snapshot.
4. Convert known mutation errors into result envelopes.

This makes the engine safe against partial writes even if an inner function throws unexpectedly.

#### Claims and Conflict Detection
A claim represents an attempt to access one resource declared by an intent. The engine supports these claim states:

- `requested`: created but not yet resolved.
- `waiting`: blocked by approval requirements, conflicts, or earlier requests.
- `granted`: current lease holder.
- `paused`: held while a checkpoint is incomplete.
- `released`: lease returned.
- `transferred`: ownership moved during checkpoint transfer.

Conflict detection uses two helpers:

- `resourcesOverlap` determines whether two resources refer to the same memory, file, directory ancestor, or matching kind/key pair.
- `operationsConflict` denies most combinations except shared read on shared mode.
- `resourcesConflict` combines both.

```mermaid
flowchart TD
  Start(["requestResources(input)"]) --> ValidateIntent["Validate intent, lane, actor, resources"]
  ValidateIntent --> Deduplicate["Deduplicate and validate resource tuples"]
  Deduplicate --> InternalConflict{"Internal resource conflict?"}
  InternalConflict -->|Yes| RejectInternal["Reject: internal-resource-conflict"]
  InternalConflict --> Group["Group by intent and sorted resources"]
  Group --> ExistingGroup{"Existing group processed?"}
  ExistingGroup -->|Already granted| ReturnGranted["Return existing claims"]
  ExistingGroup -->|Already waiting| WaitAlready["Reject: already-waiting"]
  ExistingGroup -->|Corrupt| ConflictCorrupt["Reject: claim-request-corrupt"]
  ExistingGroup --> CreateClaims["Create claim records"]
  CreateClaims --> ActiveConflicts{"Active conflicts?"}
  ActiveConflicts -->|Yes| MarkWaiting["Mark claims waiting"]
  ActiveConflicts --> EarlierWaiting{"Earlier waiting overlaps?"}
  EarlierWaiting -->|Yes| MarkWaiting
  EarlierWaiting -->|No| GrantClaims["Grant claims immediately"]
  MarkWaiting --> EmitRequested["Emit claim.requested"]
  EmitRequested --> EmitWaiting["Emit claim.waiting"]
  EmitWaiting --> EnqueueWaiting["Enqueue request group"]
  GrantClaims --> EmitGranted["Emit claim.granted"]
  EmitGranted --> UpdateLane["Update lane state"]
  MarkWaiting --> UpdateLane
  UpdateLane --> End(["Return result with events"])
```

**Diagram sources**
- [engine.ts:501-851](file://packages/collaboration-domain/src/engine.ts#L501-L851)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

#### Approval Mode
When a resource has approval mode, the claim enters waiting until another lane calls `approveClaim`. Approvals are scoped by lane and approver, and duplicate approvals by the same approver are idempotent. Once approved, the wake mechanism evaluates FIFO request groups and grants eligible claims.

#### Handoff Mechanism
A handoff is a declarative record that a lane has prepared to release its current claims. It includes:

- Lane and actor identity.
- Claim identifiers being handed off.
- Canonical resource keys.
- Optional decision codes, checks, and unresolved reasons.

Publishing a handoff does not automatically grant or release claims. Instead:

- `releaseClaim` requires a matching handoff when releasing a lease.
- The engine finds the latest compatible handoff for the lane and actor.
- If a queued request shares the same claim set, releasing the lease also releases those waiting claims and wakes other requesters.

```mermaid
sequenceDiagram
  participant Lane as "Lane A"
  participant Engine as "Coordination Engine"
  participant OtherLane as "Lane B"

  Lane->>Engine: publishHandoff(claimIds, resourceKeys)
  Engine-->>Lane: HandoffRecord + handoff.published event

  Lane->>Engine: releaseClaim(claimId, laneId)
  Engine->>Engine: find compatible handoff
  Engine-->>Lane: claim.released event(s)
  Engine->>OtherLane: wakeWaiting()
  OtherLane-->>Engine: next eligible request
```

**Diagram sources**
- [engine.ts:852-1195](file://packages/collaboration-domain/src/engine.ts#L852-L1195)

#### Checkpoints and Decision Flow
Checkpoints allow a lane to pause work and require human or external review.

- `pauseLane` requires the lane to hold at least one granted claim.
- It verifies that the paused resource keys match the lane’s current claims.
- Queued claims are released; current claims become paused.
- The lane moves to `paused`, and an incomplete checkpoint is created.

Decisions include:

- `accepted`: mark the lane completed.
- `rejected` or `unresolved`: resume paused claims to granted and move the lane back to active.
- `transferred`: move the lane to released and optionally activate a replacement lane.

During transfer, the engine ensures:

- The replacement lane has an active intent covering the exact resource keys.
- The replacement lane has no current claims.
- No foreign lane holds a conflicting lease.
- A repair handoff may be auto-emitted when needed.

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Waiting : "claims blocked"
  Active --> Paused : "checkpoint.incomplete"
  Waiting --> Active : "eligible request granted"
  Waiting --> Paused : "checkpoint.incomplete"
  Paused --> Completed : "decision.accepted"
  Paused --> Active : "decision.rejected or unresolved"
  Paused --> Released : "decision.transferred"
  Active --> Released : "handoff + release"
  Released --> Active : "replacement lane activated"
```

**Diagram sources**
- [engine.ts:1195-1300](file://packages/collaboration-domain/src/engine.ts#L1195-L1300)
- [engine.ts:1301-1659](file://packages/collaboration-domain/src/engine.ts#L1301-L1659)

#### Event Replay and Deterministic Reconstruction
Replay is implemented by `applyEvents`, which iterates incoming events, validates each against the coordination event schema, enforces monotonic sequence numbers, rejects wrong workspace/session, and applies a typed reducer.

Important replay guarantees:

- Duplicate event IDs are ignored if identical.
- Different events sharing an ID are rejected as conflicts.
- Claim transitions are validated against previous state.
- Request groups are reconstructed from batches of `claim.requested` events.
- Waiting groups are rebuilt from pending request sequences.
- Release events require a bound handoff unless they originate from checkpoint logic.
- Transferred claims require a checkpoint and source claim state.
- A paused lane cannot hold live granted or waiting claims after replay.

```mermaid
flowchart TD
  Start(["applyEvents(events)"]) --> ParseBatch["Parse and validate batch"]
  ParseBatch --> ForEach["For each event"]
  ForEach --> IdCheck{"Duplicate event ID?"}
  IdCheck -->|Identical| Skip["Skip duplicate"]
  IdCheck -->|Different| RejectId["Reject: event-id-already-used"]
  IdCheck --> SeqCheck{"Monotonic sequence?"}
  SeqCheck -->|No| RejectSeq["Reject: event-sequence-not-monotonic"]
  SeqCheck --> Dispatch["Dispatch by event type"]
  Dispatch --> ApplyState["Apply state transitions"]
  ApplyState --> Append["Append cloned event"]
  Append --> Next{"More events?"}
  Next -->|Yes| ForEach
  Next -->|No| AssertPause["Assert paused lane consistency"]
  AssertPause --> Snapshot["Return snapshot + applied events"]
```

**Diagram sources**
- [engine.ts:1660-1797](file://packages/collaboration-domain/src/engine.ts#L1660-L1797)

**Section sources**
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)
- [engine.ts:501-851](file://packages/collaboration-domain/src/engine.ts#L501-L851)
- [engine.ts:852-1195](file://packages/collaboration-domain/src/engine.ts#L852-L1195)
- [engine.ts:1195-1300](file://packages/collaboration-domain/src/engine.ts#L1195-L1300)
- [engine.ts:1301-1659](file://packages/collaboration-domain/src/engine.ts#L1301-L1659)
- [engine.ts:1660-1797](file://packages/collaboration-domain/src/engine.ts#L1660-L1797)

### Delivery: Bus and Cursor
The delivery layer separates event emission from application state:

- `createCoordinationBus` provides a durable-first fan-out. It publishes only the events already attached to a committed `CoordinationResult`.
- `createEventCursor` implements a client-side projection that deduplicates by event ID, accepts strictly increasing sequences, and refuses gaps or delayed events without mutating state.
- `retryDelayMs` provides bounded exponential backoff capped at 5000 milliseconds.

This design ensures that a rolled-back mutation never broadcasts events and that re-delivery cannot apply ownership transitions twice.

```mermaid
flowchart TD
  Result["CoordinationResult with events"] --> Bus["CoordinationBus.publishResult()"]
  Bus --> Subscribers["Subscribers receive events"]
  Cursor["EventCursor.apply(event)"] --> Duplicate{"Already applied?"}
  Duplicate -->|Yes| DuplicateDecision["Return duplicate"]
  Duplicate -->|No| Expected{"Expected sequence?"}
  Expected -->|Yes| Applied["Return applied"]
  Expected -->|No| GapOrDelayed{"Future gap or past delay?"}
  GapOrDelayed --> Gap["Return gap"]
  GapOrDelayed --> Delayed["Return delayed"]
```

**Diagram sources**
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)

**Section sources**
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)

### Resource Overlap Utilities
Resource overlap logic distinguishes three cases:

1. Memory resources overlap only when both have the same kind and key.
2. File and directory resources treat directories as ancestors of children sharing a prefix.
3. Other resource kinds overlap only when both kind and key match.

Operation conflict logic treats any involvement of approval mode as conflicting, allows shared read on shared mode, and treats everything else as conflicting.

These utilities are pure and reusable by both the engine and consumers inspecting resource contention.

```mermaid
flowchart TD
  Start(["resourcesConflict(left, right)"]) --> Overlap["resourcesOverlap(left, right)"]
  Overlap --> Operations["operationsConflict(left, right)"]
  Operations --> Result{"Both true?"}
  Result -->|Yes| Conflict["Conflict"]
  Result -->|No| NoConflict["No conflict"]
```

**Diagram sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

**Section sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

### Shared Session Context
The session context builder derives what a lane receives as shared plan data. It contains:

- Workspace and session identifiers.
- Lane identifier.
- Bounded goal.
- Base commit.
- Resource kinds derived from the contracts enum.
- Memory manifest containing opaque references: memory identifier, scope, and content hash.

Validation rejects unknown extra fields in manifest items, duplicate memory identifiers, invalid scopes, and malformed hashes. The resource kinds list is derived from the contracts schema rather than hard-coded, so adding a new resource kind does not require manual synchronization here.

```mermaid
flowchart TD
  Start(["buildSessionContext({ session, laneId, memoryManifest })"]) --> Lane["Validate laneId"]
  Lane --> Goal["Validate goal length against session goal bound"]
  Goal --> Manifest["Validate memory manifest items"]
  Manifest --> Duplicates{"Duplicate memoryId?"}
  Duplicates -->|Yes| RejectManifest["Reject: invalid-manifest"]
  Duplicates -->|No| Build["Build SessionContext"]
  Build --> Ok["Return ok(SessionContext)"]
```

**Diagram sources**
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)

**Section sources**
- [context-package.ts:1-123](file://packages/collaboration-domain/src/context-package.ts#L1-L123)

### Identity and Authorization Surface
The identity slice provides:

- A closed vocabulary of workspace actions.
- Authorizable resource kinds aligned with the action matrix.
- A role/action matrix where each action lists allowed roles explicitly.
- An authorization entry point.
- A memory scope authorization helper.
- A fixture memory policy factory.

This package documents the boundaries clearly: CP1 authorizes fixed shape and fixture policies; workspace membership, roles, revocation, and human authorization remain CP2 responsibilities.

```mermaid
classDiagram
  class WorkspaceAction {
    <<enum>>
  }

  class AuthorizableResourceKind {
    <<enum>>
  }

  class WORKSPACE_ACTION_MATRIX {
    +action -> roles[]
  }

  class Authorize {
    +authorize(actor, action, resource)
  }

  class MemoryScopeAuthorization {
    +authorizeMemoryScope(...)
  }

  class MemoryPolicyFixture {
    +createRoleMemoryPolicy(...)
  }

  Authorize --> WORKSPACE_ACTION_MATRIX : "uses"
  MemoryPolicyFixture --> Authorize : "returns policy using"
  MemoryScopeAuthorization --> Authorize : "uses"
```

**Diagram sources**
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

**Section sources**
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [authorize.ts](file://packages/collaboration-domain/src/identity/authorize.ts)
- [memory-policy.ts](file://packages/collaboration-domain/src/identity/memory-policy.ts)
- [memory-scope.ts](file://packages/collaboration-domain/src/identity/memory-scope.ts)

## Dependency Analysis
The package has a small, layered dependency graph:

- `engine.ts` depends on `@codehaven/contracts` for shared coordination schemas and identifiers, and on `resource-overlap.ts` for conflict logic.
- `lanes.ts` depends on `@codehaven/contracts`, `engine.ts` (only the private-payload detector), and `session.ts`.
- `context-package.ts` depends on `@codehaven/contracts` and `session.ts`.
- `delivery.ts` depends on `@codehaven/contracts` and imports `CoordinationResult` from `engine.ts` purely for type compatibility.
- `index.ts` re-exports all public surfaces.

There is no circular dependency among the main modules. The only cross-import from engine to lanes is the lightweight `hasPrivateKey` helper, keeping the engine’s business logic independent of lane membership.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Engine["engine.ts"]
  Contracts --> Lanes["lanes.ts"]
  Contracts --> Context["context-package.ts"]
  Contracts --> Delivery["delivery.ts"]
  Overlap["resource-overlap.ts"] --> Engine
  Session["session.ts"] --> Lanes
  Session --> Context
  Engine --> Lanes
  Engine --> Delivery
  Index["index.ts"] --> Engine
  Index --> Session
  Index --> Lanes
  Index --> Delivery
  Index --> Overlap
  Index --> Context
  Index --> Identity["identity/*"]
```

**Diagram sources**
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)
- [engine.ts:1-40](file://packages/collaboration-domain/src/engine.ts#L1-L40)
- [lanes.ts:1-20](file://packages/collaboration-domain/src/lanes.ts#L1-L20)
- [context-package.ts:1-20](file://packages/collaboration-domain/src/context-package.ts#L1-L20)
- [delivery.ts:1-10](file://packages/collaboration-domain/src/delivery.ts#L1-L10)

**Section sources**
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)
- [engine.ts:1-40](file://packages/collaboration-domain/src/engine.ts#L1-L40)
- [lanes.ts:1-20](file://packages/collaboration-domain/src/lanes.ts#L1-L20)
- [context-package.ts:1-20](file://packages/collaboration-domain/src/context-package.ts#L1-L20)
- [delivery.ts:1-10](file://packages/collaboration-domain/src/delivery.ts#L1-L10)

## Performance Considerations
The engine is optimized for deterministic correctness rather than raw throughput:

- Deep cloning protects snapshots and emitted events from accidental mutation.
- Map-based lookups provide average constant-time access by identifier.
- Claim grouping uses JSON-stringified canonical tuples, which is simple but not optimal for very large batches.
- Resource conflict checking compares pairs of resources in `requestResources`, giving quadratic behavior in the number of requested resources.
- Wake logic sorts waiting requests repeatedly until no further grants occur.
- Event replay parses and clones events, validates schemas, and maintains monotonic sequence state.

Recommendations for future optimization:

- Replace repeated JSON stringification with stable canonical representations for resource tuples and group keys.
- Avoid nested pairwise conflict checks by indexing resources by canonical key.
- Cache normalized canonical resource keys where repeated use occurs in hot paths.
- Keep snapshot cloning only around mutations; avoid cloning entire snapshots for read-only operations.
- Use stable iteration order for waiting groups instead of repeated sorting when possible.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Intent publication fails with `private-payload` | Input contains a secret field such as prompt, transcript, stdout, credential, or source. | Remove sensitive fields before publishing intents. |
| Request fails with `internal-resource-conflict` | Two requested resources conflict according to overlap and operation rules. | Split the request or remove conflicting resources. |
| Request returns `already-waiting` | The same grouped request is already pending. | Do not resend; wait for the existing group to resolve. |
| Claim release requires a handoff | The engine requires evidence that the lane intends to release its lease. | Publish a handoff with matching claim IDs and resource keys. |
| Checkpoint evidence mismatch | Inspected keys do not cover every resource named by the checkpoint. | Include all checkpoint resource keys in inspected evidence for accepted decisions. |
| Replay reports `event-sequence-not-monotonic` | Events were delivered out of order or a gap was skipped. | Deliver events in monotonic sequence order; handle gap or delayed cursor decisions. |
| Replay reports `replay-release-handoff-missing` | A released claim lacks a bound handoff. | Ensure the event stream includes the required handoff published before release. |
| Replay reports `replay-lane-claim-state-inconsistent` | A paused lane still holds a live claim after replay. | Verify the event log is complete and unmodified. |
| Lane join reports `actor-not-authorized` | The actor is not a session principal. | Add the actor to session principals before joining. |
| Lane join reports `private-payload` | Lane join input contains a secret field. | Strip sensitive fields from lane join payloads. |

**Section sources**
- [engine.ts:120-200](file://packages/collaboration-domain/src/engine.ts#L120-L200)
- [engine.ts:501-851](file://packages/collaboration-domain/src/engine.ts#L501-L851)
- [engine.ts:1195-1300](file://packages/collaboration-domain/src/engine.ts#L1195-L1300)
- [engine.ts:1660-1797](file://packages/collaboration-domain/src/engine.ts#L1660-L1797)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)

## Conclusion
The collaboration domain package defines a precise, deterministic coordination layer for multi-agent workflows. Its core value is separating immutable state transformation from I/O:

- Sessions and lanes define who collaborates and how agents identify themselves.
- Intents declare planned resource access.
- Claims enforce ownership-like leases with explicit conflict and approval semantics.
- Handoffs provide auditable evidence for transferring responsibility.
- Checkpoints enable safe pause-and-review workflows with clear decision outcomes.
- Events form a durable, ordered log suitable for persistence, broadcasting, and replay.
- The delivery bus and cursor protect clients from duplicate, out-of-order, or inconsistent event streams.

Persistence adapters should store events, compute snapshots when useful, and call `applyEvents` to reconstruct state. Transport layers should subscribe to the coordination bus and forward committed events. Authorization and membership layers should compose with the identity fixtures while leaving workspace-level permissions to later checkpoints.