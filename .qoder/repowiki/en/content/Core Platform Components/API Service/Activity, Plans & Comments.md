# Activity, Plans & Comments

<cite>
**Referenced Files in This Document**   
- [collaboration-activity.ts](file://apps/api/src/collaboration-activity.ts)
- [postgres-activity.ts](file://apps/api/src/adapters/postgres-activity.ts)
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [postgres-plan.ts](file://apps/api/src/adapters/postgres-plan.ts)
- [collaboration-comments.ts](file://apps/api/src/collaboration-comments.ts)
- [postgres-comments.ts](file://apps/api/src/adapters/postgres-comments.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [server.ts](file://apps/api/src/server.ts)
</cite>

## Update Summary
**Changes Made**   
- Updated Memory Replay Engine section to document the new `memory_id_reuse` rejection code
- Enhanced activity system documentation to cover memory event handling and replay safety
- Added coverage of how memory rejections affect activity logging and outbox behavior
- Updated troubleshooting guide with memory-specific rejection scenarios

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
This document explains three related collaboration surfaces:

- **Activity logging**: an append-only audit log for workspace events, with cursor-based pagination and strict sequencing guarantees.
- **Plan management**: a session-scoped ordered list of plan steps with optimistic concurrency control, lane association, and cycle-safe dependency edges.
- **Comments**: remarks anchored to plan steps, activity events, or file paths, with derived resolution state and no deletions.

These components form part of the platform's durable coordination surface. Activities provide the audit trail that makes changes observable; plans structure collaborative work inside lanes; comments let reviewers discuss both planned work and concrete evidence such as events or code paths.

The repository's data-flow documentation states that workspace, session, plan, comment, snapshot metadata, and activity logs are persisted by PostgreSQL on the platform side. The implementation here is the API service layer plus Postgres adapters; the design documents describe how these pieces fit into the broader editor-to-Ghost-host flow.

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Project Structure
At a high level, each domain follows the same layered shape:

| Layer | Responsibility | Example files |
|---|---|---|
| Service | Business rules, authorization, validation, outcome modeling | `collaboration-activity.ts`, `collaboration-plan.ts`, `collaboration-comments.ts` |
| Port interface | Abstract persistence contract used by services | `ports.ts` |
| Postgres adapter | SQL statements, row mapping, transaction and locking decisions | `postgres-activity.ts`, `postgres-plan.ts`, `postgres-comments.ts` |
| Schema migration | Database tables, constraints, indexes, RLS policies | `0010_durable_control_plane.sql`, `0011_comments.sql` |

```mermaid
graph TB
    Client["Client or bridge"] --> ActivityService["CollaborationActivityService"]
    Client --> PlanService["CollaborationPlanService"]
    Client --> CommentService["CollaborationCommentService"]

    ActivityService --> ActivityPort["ActivityPort"]
    PlanService --> PlanPort["PlanPort"]
    CommentService --> CommentPort["CommentPort"]

    ActivityPort --> ActivityDB["Postgres: activity_events<br/>outbox_events"]
    PlanPort --> PlanDB["Postgres: plan_steps<br/>step_dependencies"]
    CommentPort --> CommentDB["Postgres: comments"]

    ActivityDB --> Workspace["Workspace boundary"]
    PlanDB --> Workspace
    CommentDB --> Workspace
```

**Diagram sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)
- [postgres-activity.ts:1-343](file://apps/api/src/adapters/postgres-activity.ts#L1-L343)
- [postgres-plan.ts:1-270](file://apps/api/src/adapters/postgres-plan.ts#L1-L270)
- [postgres-comments.ts:1-183](file://apps/api/src/adapters/postgres-comments.ts#L1-L183)

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)

## Core Components

### Activity System
The activity system is an append-only log, not a general-purpose write endpoint. Services append events after performing mutations; clients read events using a numeric cursor.

Key properties:

| Property | Behavior |
|---|---|
| Append authority | No public `POST /activity`. Events are appended by trusted services after re-validating authorization. |
| Idempotency | Duplicate event IDs with identical content succeed silently. Different content for the same ID is rejected. |
| Sequencing | Two sequences exist: `workspace_sequence` (gapless per workspace) and `session_sequence` (gapless per session). |
| Cursor pagination | Read uses `after` and `limit`; response includes `nextCursor`, `latest`, and `caughtUp`. |
| Filtering | Reads are scoped to the caller's workspace through tenant context. |
| Outbox | Each appended event creates a queue row so downstream consumers can deliver fan-out safely. |
| Audit value | The log records server-side facts, including actor, session, optional lane, type, schema version, payload, occurrence time, and recorded time. |

The service maps event types to workspace actions before checking authorization. Approval and checkpoint events use `memory.approve`; intent and claim-request events use `memory.propose`; other coordination events use `session.update`.

Memory-related activities integrate with the memory replay engine, which enforces strict semantics around memory proposal reuse. When a `memory.proposed` event attempts to reuse an existing memory ID already present in the snapshot, the replay engine rejects it with `memory_id_reuse` rather than silently overwriting the original proposal. This prevents data loss when the memory outbox retries events or when duplicate proposals arrive through concurrent channels.

**Updated** Added coverage of memory replay engine integration and the new `memory_id_reuse` rejection code that prevents silent data loss from duplicate memory proposals.

**Section sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)

### Plan Step Model
A plan belongs to a session and contains ordered steps with optional lane associations. Steps have lifecycle states and optimistic concurrency versions. Dependencies define execution ordering: a step cannot start until its dependencies are done.

Key properties:

| Property | Behavior |
|---|---|
| Ordering | Steps order by `(ordinal, id)`; duplicate ordinals are allowed but deterministic. |
| States | `pending`, `in_progress`, `done`, `blocked`, `abandoned`. |
| Concurrency | Updates require `expectedVersion`; failures return `version_conflict` with the winning row. |
| Deletion policy | Steps are retired by setting state to `abandoned`, never deleted. |
| Lane association | Optional `laneId` links a step to an agent lane. |
| Dependency rule | Self-dependencies and cycles are refused. |
| Session scope | All operations require an open session and belong to one session. |
| Audit separation | Plan edits are content and belong in the activity log, not duplicated into a separate audit table. |

The dependency resolver performs an iterative graph walk from the proposed dependency target back toward the new edge's source. It avoids recursive CTEs because the database trigger would need to read policed tables from within another write.

**Section sources**
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)

### Comment System
Comments attach a body and author to an anchor. Anchors can be:

| Anchor kind | Target | Validation |
|---|---|---|
| `plan_step` | A step ID and step version | Must exist in the same session. |
| `activity` | An event ID | Must exist; workspace-level events are commentable from any session, session events only from their own session. |
| `path` | A path and commit hash | No existence check at creation; drift is reported as derived state. |

Derived anchor states:

| State | Meaning |
|---|---|
| `anchored` | Target still matches the saved version or commit. |
| `outdated` | Target moved since the comment was written. |
| `orphaned` | Target no longer exists. |

Resolution is a write operation that sets `resolved_at` and `resolved_by`. It is idempotent: a second resolution does not overwrite the first person or timestamp. Comments are never deleted.

Threading is represented by anchoring multiple comments to the same entity—most commonly the same plan step. Resolution is intentionally broad: anyone who may update the session may resolve a remark, because settling a discussion is a write but there is no separate `comment.resolve` action.

**Section sources**
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant ActivityService as "ActivityService"
    participant ActivityPort as "ActivityPort"
    participant Postgres as "Postgres"

    Client->>ActivityService: "append(event)"
    ActivityService->>ActivityService: "validate schema + authorization"
    ActivityService->>ActivityPort: "append(outboxId, eventId, ...)"
    ActivityPort->>Postgres: "advisory lock + insert activity_events"
    Postgres-->>ActivityPort: "stored event"
    ActivityPort->>Postgres: "insert outbox_events"
    Postgres-->>ActivityPort: "ok"
    ActivityPort-->>ActivityService: "appended or duplicate"
    ActivityService-->>Client: "{ ok, value }"
```

**Diagram sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [postgres-activity.ts:1-343](file://apps/api/src/adapters/postgres-activity.ts#L1-L343)

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant PlanService as "PlanService"
    participant PlanPort as "PlanPort"
    participant Postgres as "Postgres"

    Client->>PlanService: "addDependency(stepId, dependsOnStepId)"
    PlanService->>PlanService: "validate + wouldCreateCycle()"
    PlanService->>PlanPort: "addDependency(edge, createsCycle)"
    PlanPort->>Postgres: "for update on session steps"
    PlanPort->>Postgres: "read all edges"
    PlanPort->>PlanPort: "createsCycle(edges)"
    PlanPort->>Postgres: "insert step_dependencies"
    Postgres-->>PlanPort: "added or exists"
    PlanPort-->>PlanService: "added | exists | cycle"
    PlanService-->>Client: "{ ok, value }"
```

**Diagram sources**
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [postgres-plan.ts:1-270](file://apps/api/src/adapters/postgres-plan.ts#L1-L270)

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant CommentService as "CommentService"
    participant CommentPort as "CommentPort"
    participant PlanPort as "PlanPort"
    participant ActivityPort as "ActivityPort"
    participant Postgres as "Postgres"

    Client->>CommentService: "createComment(anchor, body)"
    CommentService->>CommentService: "validate anchor"
    alt plan_step anchor
        CommentService->>PlanPort: "findStep(sessionId)"
        PlanPort-->>CommentService: "step or undefined"
    else activity anchor
        CommentService->>ActivityPort: "findEvent(eventId)"
        ActivityPort-->>CommentService: "event or undefined"
    end
    CommentService->>CommentPort: "create(comment)"
    CommentPort->>Postgres: "insert comments"
    Postgres-->>CommentPort: "id"
    CommentPort-->>CommentService: "StoredComment"
    CommentService-->>Client: "CommentView with anchorState"
```

**Diagram sources**
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)
- [postgres-comments.ts:1-183](file://apps/api/src/adapters/postgres-comments.ts#L1-L183)

## Detailed Component Analysis

### Activity Persistence and Audit Trail

#### Database Schema
The durable control plane migration defines `activity_events` and `outbox_events`:

| Table | Purpose | Important columns |
|---|---|---|
| `activity_events` | Durable ordered log | `id`, `workspace_id`, `session_id`, `lane_id`, `actor_id`, `type`, `schema_version`, `workspace_sequence`, `session_sequence`, `payload`, `occurred_at`, `recorded_at` |
| `outbox_events` | Fan-out queue | `id`, `workspace_id`, `event_id`, `status`, `attempts`, `available_at`, `delivered_at`, `last_error_code`, `created_at` |

The migration enforces two sequences:

- `workspace_sequence` is gapless per workspace and powers cursor pagination.
- `session_sequence` is gapless per session and must be preserved exactly when replaying into the engine.

Row-level security scopes every table to the active workspace.

#### Append Semantics
The Postgres adapter serializes appends per workspace using an advisory transaction lock. This prevents concurrent writers from reading the same maximum sequence and assigning it twice. Inside the same transaction:

1. Check whether the event ID already exists.
2. Compare payload equality using JSONB semantics rather than stringified object comparison.
3. Validate `session_sequence` against the session's highest stored sequence.
4. Compute `workspace_sequence` as `max + 1`.
5. Insert the event.
6. Insert the corresponding outbox row.

This design ensures that retries are safe, forged attribution is rejected, and cross-workspace events cannot be appended.

#### Memory Replay Integration
Memory events flow through the activity system into the memory replay engine, which maintains projection state and enforces consistency rules. The replay engine now includes a critical safeguard: when a `memory.proposed` event attempts to reuse a memory ID already present in the snapshot, it returns `memory_id_reuse` instead of silently overwriting the original proposal.

This protection addresses a data-loss path exposed by the memory outbox, where duplicate proposals could otherwise corrupt the memory state. The rejection is treated as a conflict error at the API layer, allowing producers to handle it appropriately without retrying the same invalid proposal.

The memory store rejection codes include:

| Code | Meaning | Handling |
|---|---|---|
| `duplicate_event` | Event ID and content already applied | Success - treat as idempotent |
| `event_id_reuse` | Same ID with different content | Conflict - generate new event ID |
| `sequence_gap` | Expected next sequence number | Conflict - handle gap gracefully |
| `out_of_order` | Sequence too far behind | Conflict - catch up properly |
| `private_scope` | Private scope in shared projection | Invalid request - scope violation |
| `memory_id_reuse` | Duplicate memory proposal | Conflict - preserve original proposal |

#### Read Semantics
Read queries select events after a given `workspace_sequence`, ordered by that sequence, limited to a bounded page size. The default page size is small, and large requests are clamped rather than rejected. The response tells the client whether it has caught up to the latest workspace sequence.

```mermaid
flowchart TD
    Start(["Append request"]) --> Parse["Parse and validate event schema"]
    Parse --> Tenancy{"Actor and workspace match?"}
    Tenancy -->|No| Forbidden["Return 'forbidden'"]
    Tenancy -->|Yes| Authorization["Check workspace action"]
    Authorization --> Authorized{"Authorized?"}
    Authorized -->|No| Forbidden
    Authorized --> SessionCheck["Find session"]
    SessionCheck --> Found{"Session exists?"}
    Found -->|No| NotFound["Return 'not_found'"]
    Found --> Lock["Advisory lock on workspace"]
    Lock --> Dedupe["Check existing event ID"]
    Dedupe --> SameEvent{"Same payload?"}
    SameEvent -->|Yes| Duplicate["Return 'duplicate'"]
    SameEvent -->|No| Reused["Return 'event_id_reused'"]
    Dedupe --> Sequence["Validate session_sequence"]
    Sequence --> ValidSequence{"Monotonic?"}
    ValidSequence -->|No| NotMonotonic["Return 'not_monotonic'"]
    ValidSequence --> Allocate["Allocate workspace_sequence"]
    Allocate --> Insert["Insert activity_events"]
    Insert --> Queue["Insert outbox_events"]
    Queue --> Success["Return stored event"]
```

**Diagram sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [postgres-activity.ts:1-343](file://apps/api/src/adapters/postgres-activity.ts#L1-L343)

#### Compliance and Debugging Use Cases
Activities should be used for:

- Auditing who performed which coordination mutation.
- Reconstructing what happened in a workspace after a failure or dispute.
- Debugging why a lane reached a particular state.
- Verifying that approvals, intents, claims, handoffs, checkpoints, and memory-related events were accepted under correct authorization.
- Replaying events into a fresh projection when reconnecting clients lose synchronization.

The design deliberately keeps activities append-only. A mutable audit log is not evidence.

**Section sources**
- [postgres-activity.ts:1-343](file://apps/api/src/adapters/postgres-activity.ts#L1-L343)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)
- [replay.ts:1-510](file://packages/memory-core/src/replay.ts#L1-L510)

### Memory Replay Engine

#### Projection Rejection Codes
The memory replay engine enforces strict consistency rules through well-defined rejection codes. These codes distinguish between recoverable conditions (like gaps in sequencing) and protocol violations (like private scope in shared projections).

The most recent addition, `memory_id_reuse`, closes a critical data-loss path. Before this change, duplicate `memory.proposed` events against the same memory ID would silently overwrite the original proposal. Now, the replay engine rejects such duplicates, preserving the original proposal and forcing producers to handle the conflict appropriately.

#### Replay Safety Guarantees
The replay engine provides several important guarantees:

- **Deterministic projection**: Given the same event stream, the replay produces identical snapshots.
- **Sequence validation**: Events must arrive in monotonically increasing sequence order (with initial flexibility for sequence 0 or 1).
- **Scope enforcement**: Private and portable-user scopes are rejected in shared projections.
- **Idempotent deduplication**: Events with the same ID and canonicalized content are safely ignored.
- **Memory proposal integrity**: Each memory ID can only be proposed once; subsequent proposals are rejected.

#### Error Classification
The API layer classifies replay errors into appropriate HTTP responses:

- **Conflict errors** (`event_id_reuse`, `memory_id_reuse`, `sequence_gap`, `out_of_order`): Indicate protocol violations that require producer intervention.
- **Invalid request errors** (`invalid_event`, `private_scope`): Indicate malformed input or scope violations.

This classification allows clients to distinguish between retryable conflicts and non-retryable invalid inputs.

**Section sources**
- [replay.ts:1-510](file://packages/memory-core/src/replay.ts#L1-L510)
- [server.ts:2205-2220](file://apps/api/src/server.ts#L2205-L2220)
- [ports.ts:1700-1720](file://apps/api/src/ports.ts#L1700-L1720)

### Plan Orchestration Lifecycle

#### Step Creation
Creating a step validates:

- Plan step ID format.
- Title length between 1 and 500 characters.
- Optional ordinal as a non-negative integer.
- Optional lane ID format.
- Session existence and openness.

If no ordinal is supplied, the service computes the next ordinal based on the current highest ordinal. The initial state is always `pending`.

#### Step Update
Updating a step requires:

- `expectedVersion` greater than zero.
- Optional title, state, and ordinal updates.
- At least one meaningful field change.
- Session existence and openness.
- Step ownership by the session.

The adapter performs a compare-and-set update: `where id = ? and version = ?`, then increments the version. If zero rows are affected, the service returns `version_conflict` and re-reads the current row so callers can preserve both sides in UI responses.

#### Dependency Resolution
Adding a dependency involves two checks:

1. Fast in-memory check using `wouldCreateCycle`.
2. Transactional check inside the Postgres adapter under a session-row lock.

The iterative cycle detector builds a map from step to its dependencies and walks backward from the proposed dependency target. If it reaches the source step, the edge would close a cycle.

Completion tracking is implicit: a dependent step becomes executable when all its dependencies reach `done`. The model stores states and edges; execution orchestration decides when to move a step from `pending` to `in_progress` and finally to `done`.

```mermaid
stateDiagram-v2
    [*] --> Pending : "createStep"
    Pending --> InProgress : "mark started"
    InProgress --> Done : "all dependencies satisfied and work complete"
    InProgress --> Blocked : "missing dependency or prerequisite"
    Pending --> Abandoned : "retired without executing"
    InProgress --> Abandoned : "retired during work"
    Blocked --> Abandoned : "retired while blocked"
    Done --> Abandoned : "retired after completion"
```

**Diagram sources**
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

#### Plan Data Model

```mermaid
erDiagram
  PLAN_STEPS {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid lane_id FK
    int ordinal
    text title
    enum state
    int version
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }

  STEP_DEPENDENCIES {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid step_id FK
    uuid depends_on_step_id FK
    timestamptz created_at
  }

  PLAN_STEPS ||--o{ STEP_DEPENDENCIES : "depends_on_step_id"
  PLAN_STEPS ||--o{ STEP_DEPENDENCIES : "step_id"
```

**Diagram sources**
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

**Section sources**
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [postgres-plan.ts:1-270](file://apps/api/src/adapters/postgres-plan.ts#L1-L270)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

### Comment Threading and Review Workflows

#### Anchor Validation and Derived State
When creating a comment, the service validates the anchor against the session:

- A `plan_step` anchor must belong to the same session.
- An `activity` anchor must exist; workspace-level events are commentable across sessions, session events only from their owning session.
- A `path` anchor is accepted as-is because the author's commit reference is a record, not a live pointer.

The stored comment carries the anchor's version or commit, not its computed state. On read, the service derives:

- `anchored` if the target still matches.
- `outdated` if the target changed.
- `orphaned` if the target disappeared.

#### Listing and Filtering
Comments are listed by session. Filters include:

- Optional step filter.
- Optional inclusion of resolved comments.

The Postgres adapter combines filters into a single query using nullable parameter checks instead of duplicating SQL branches.

#### Resolution Workflow
Resolution is modeled as an update with `coalesce(resolved_at, $3)` and `coalesce(resolved_by, $4)`. This means:

- A retry is a success.
- The first person and timestamp are preserved.
- A comment without a resolution remains unresolved.
- A comment with a partial resolution column pair is prevented by a paired-column constraint.

```mermaid
flowchart TD
    Create["Create comment"] --> ValidateAnchor["Validate anchor against session"]
    ValidateAnchor --> Persist["Persist anchor columns and body"]
    Persist --> List["List comments"]
    List --> ResolveContext["Load plan versions and head commit"]
    ResolveContext --> DeriveState{"Derive anchor state"}
    DeriveState --> Anchored["Anchored"]
    DeriveState --> Outdated["Outdated"]
    DeriveState --> Orphaned["Orphaned"]
    Anchored --> Return["Return CommentView"]
    Outdated --> Return
    Orphaned --> Return
```

**Diagram sources**
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)
- [postgres-comments.ts:1-183](file://apps/api/src/adapters/postgres-comments.ts#L1-L183)

#### Threaded Review Example
A collaborative review might proceed as follows:

1. Author creates a plan step and assigns it to a lane.
2. Editor adds a dependency so the step runs after preparation.
3. Reviewer attaches a comment to the step, noting a concern about the intended change.
4. Editor updates the step state to `in_progress`.
5. Reviewer comments again, linking to the relevant activity event showing the published change.
6. After agreement, someone resolves the original thread.
7. When the step finishes, the reviewer closes the review and the activity log captures the outcome.

**Section sources**
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)
- [postgres-comments.ts:1-183](file://apps/api/src/adapters/postgres-comments.ts#L1-L183)
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)

## Dependency Analysis

```mermaid
graph LR
    ActivityService["ActivityService"] --> Membership["MembershipPort"]
    ActivityService --> Sessions["SessionPort"]
    ActivityService --> Lanes["LanePort"]
    ActivityService --> ActivityPort["ActivityPort"]

    PlanService["PlanService"] --> Membership
    PlanService --> Sessions
    PlanService --> PlanPort["PlanPort"]

    CommentService["CommentService"] --> Membership
    CommentService --> Sessions
    CommentService --> PlanPort
    CommentService --> ActivityPort
    CommentService --> RepositoryLinks["RepositoryLinkPort"]
```

**Diagram sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)

### Coupling and Cohesion
- Each service owns one domain concept and delegates persistence to a port.
- Authorization is centralized through the membership port and shared `allowedFor` helper.
- Plan and comment services share session and membership concerns but remain cohesive around their respective entities.
- The activity system is intentionally decoupled from plan logic: plan edits are audited through activities, not duplicated into plan storage.

### External Dependencies
- PostgreSQL via a connection pool.
- Contracts and schemas from `@codehaven/contracts`.
- Row-level security policies defined in migrations.
- Lane, session, and membership ports provide cross-domain context.

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Performance Considerations

### High-Volume Activity Logs
The activity log is optimized for append-heavy workloads:

- Advisory locks serialize appends per workspace, avoiding repeated conflict retries.
- `workspace_sequence` enables simple range scans after a cursor.
- Payload comparisons use JSONB equality, avoiding JavaScript serialization inconsistencies.
- Page sizes are bounded by `MAX_ACTIVITY_LIMIT`.
- The outbox separates append from delivery, allowing independent scaling of producers and consumers.

Recommended operational practices:

- Keep `after` cursors monotonic; do not rewind unless you accept duplicates.
- Use bounded limits; avoid unbounded reads.
- Monitor `outbox_events` for stuck deliveries.
- Partition or archive old activity rows when retention grows beyond practical scan ranges.
- Do not expose direct writes to clients; always route through trusted services.

### Complex Plan Dependency Graphs
Plan graphs are expected to be small per session, but the cycle detection algorithm is iterative with visited-node tracking to prevent stack overflows on malformed input.

Optimization notes:

- Cycle detection runs in O(V + E) where V is the number of reachable dependency nodes and E is the number of dependency edges.
- Edge writes lock all rows for a session to serialize concurrent opposite edges.
- The fast in-memory cycle check avoids locking for common invalid inputs.
- Avoid adding unnecessary dependencies; each edge increases traversal cost.

### Comment Queries
Comment queries are indexed by session and optionally by step. Derived state is computed in memory after loading the plan and activity context, minimizing repeated lookups during list rendering.

Recommended practices:

- Filter by step when displaying per-step threads.
- Include resolved comments only when reviewing completed work.
- Cache plan versions and workspace head commit when listing many comments.
- Treat `outdated` and `orphaned` anchors as historical evidence, not current assertions.

### Memory Replay Performance
The memory replay engine processes events sequentially, maintaining projection state in memory. Key performance considerations:

- Event canonicalization uses sorted key ordering for consistent hashing.
- Memory item lookups use efficient Map structures keyed by memory ID.
- Claim computation is deferred until snapshot generation.
- Batch replay operations clone state to ensure atomicity and rollback capability.
- The new `memory_id_reuse` check is O(1) lookup against the items Map.

**Section sources**
- [replay.ts:1-510](file://packages/memory-core/src/replay.ts#L1-L510)

## Troubleshooting Guide

### Activity Issues

| Symptom | Likely cause | Resolution |
|---|---|---|
| Append returns `invalid` | Event failed schema validation. | Validate against `coordinationEventSchema`. |
| Append returns `forbidden` | Wrong workspace, wrong actor, or missing action. | Check service actor, workspace, and mapped workspace action. |
| Append returns `not_found` | Session or lane does not exist or does not match. | Verify session and lane ownership. |
| Append returns `not_monotonic` | `session_sequence` is not exactly one greater than the last event. | Use the returned `expected` sequence and resend. |
| Append returns `event_id_reused` | Same ID with different content. | Generate a new unique event ID. |
| Client never catches up | Cursor lag or gaps. | Use `latest` and `caughtUp`; handle gaps by requesting more pages. |

### Memory Replay Issues

| Symptom | Likely cause | Resolution |
|---|---|---|
| Replay returns `memory_id_reuse` | Duplicate `memory.proposed` event for existing memory ID. | Preserve original proposal; do not retry with same memory ID. |
| Replay returns `event_id_reuse` | Same event ID with different content. | Generate new event ID; investigate duplicate event generation. |
| Replay returns `sequence_gap` | Missing events in the stream. | Handle gap gracefully; don't assume sequential delivery. |
| Replay returns `out_of_order` | Events arrived out of sequence. | Buffer and reorder events; implement proper sequencing. |
| Replay returns `private_scope` | Private scope in shared projection. | Fix event scope; use shared scope for cross-workspace events. |

### Plan Issues

| Symptom | Likely cause | Resolution |
|---|---|---|
| Create step returns `already_exists` | Idempotent insert found an existing row. | Treat as success or pick a new step ID. |
| Update returns `version_conflict` | Another writer updated the step. | Refresh from `current` and retry with the new version. |
| Add dependency returns `cycle` | Proposed edge closes a dependency loop. | Remove or reorder edges. |
| Add dependency returns `already_exists` | Edge is already present. | Treat as idempotent success. |
| Operation returns `session_closed` | Session is no longer open. | Only create or modify plan work in open sessions. |

### Comment Issues

| Symptom | Likely cause | Resolution |
|---|---|---|
| Anchor resolves as `orphaned` | Target step or event was removed. | Show historical context; do not assume the comment is meaningless. |
| Anchor resolves as `outdated` | Target changed after comment creation. | Preserve the comment and display the drift clearly. |
| Resolution appears lost | Retry overwrote resolution. | Resolution is idempotent; first timestamp and resolver are preserved. |
| Comment not visible | Scoped to a different session or filtered out. | Check session scope and resolved-comment filter. |

**Section sources**
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [collaboration-comments.ts:1-339](file://apps/api/src/collaboration-comments.ts#L1-L339)
- [replay.ts:1-510](file://packages/memory-core/src/replay.ts#L1-L510)

## Conclusion
The activity, plan, and comment systems together provide a durable foundation for collaborative development:

- Activities give every important mutation an immutable, sequenced, and authorized record suitable for compliance audits and postmortems.
- Plans structure work with clear ordering, lane linkage, optimistic concurrency, and safe dependency graphs.
- Comments capture human judgment anchored to concrete evidence—steps, events, or code paths—while remaining resilient to later changes.
- The memory replay engine ensures that memory proposals maintain integrity through strict validation, preventing data loss from duplicate proposals.

The most important design principles are consistency over convenience: append-only logs, explicit sequencing, optimistic concurrency, derived state instead of stale stored state, no deletions for audit-sensitive records, and strict replay validation that protects against silent data corruption. When extending these systems, preserve those boundaries rather than introducing hidden mutations or duplicate truths.

[No sources needed since this section summarizes without analyzing specific files]