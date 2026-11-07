# Data Models & Schema Design

<cite>
**Referenced Files in This Document**
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0002_repository_invitations_audit.sql](file://packages/db/migrations/0002_repository_invitations_audit.sql)
- [0003_device_tokens.sql](file://packages/db/migrations/0003_device_tokens.sql)
- [0004_credentials_and_challenges.sql](file://packages/db/migrations/0004_credentials_and_challenges.sql)
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0006_account_and_session_shape.sql](file://packages/db/migrations/0006_account_and_session_shape.sql)
- [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql)
- [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)
- [0009_repository_confirmation.sql](file://packages/db/migrations/0009_repository_confirmation.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [ADR-0002-pre-membership-lookup-under-rls.md](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md)
- [ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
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
10. [Appendices](#appendices)

## Introduction
This document describes CodeHaven’s PostgreSQL persistence layer as implemented by the migration files under `packages/db/migrations`. It covers the full schema for users, workspaces, sessions, lanes, plans, activities, memory anchors, snapshots, and checkpoints (the durable control plane), including primary keys, foreign keys, indexes, constraints, Row-Level Security policies, event-sourced design, data access patterns, migration strategy, versioning, backward compatibility, lifecycle considerations, and how domain entities map to tables and validation rules.

The database is organized around three concerns:

- **Identity and tenancy:** users, devices, workspaces, memberships, repository links, invitations, audit events.
- **Durable coordination:** sessions, session participants, lanes, plan steps, step dependencies, activity events, outbox events.
- **Memory and agent execution history:** memory events, memory items, memory anchors, lane events, snapshots, comments, presence.

All workspace-scoped tables are isolated through PostgreSQL Row-Level Security using a transaction-local `codehaven.workspace_id` setting. Authentication-path tables (`users`, `devices`, `account_credentials`, `email_challenges`) remain unpoliced because they must be accessible before a workspace context exists.

## Project Structure
The persistence layer is expressed as ordered SQL migrations rather than an ORM model file. Each migration declares its intended schema version in a comment header and builds incrementally on earlier migrations.

```mermaid
flowchart TD
    M01["Migration 0001<br/>Identity and workspaces"] --> M02["Migration 0002<br/>Repository links, invitations, audit events"]
    M02 --> M03["Migration 0003<br/>Device tokens"]
    M03 --> M04["Migration 0004<br/>Account credentials and email challenges"]
    M04 --> M05["Migration 0005<br/>Row-level security"]
    M05 --> M06["Migration 0006<br/>Account and device shape fixes"]
    M06 --> M07["Migration 0007<br/>Pre-membership lookup policies"]
    M07 --> M08["Migration 0008<br/>Null-safe context settings"]
    M08 --> M09["Migration 0009<br/>Repository confirmation"]
    M09 --> M10["Migration 0010<br/>Durable control plane"]
    M10 --> M11["Migration 0011<br/>Comments"]
    M11 --> M12["Migration 0012<br/>Presence leases"]
    M12 --> M13["Migration 0013<br/>Memory events, items, anchors"]
    M13 --> M14["Migration 0014<br/>Lane worktree metadata"]
    M14 --> M15["Migration 0015<br/>Lane events"]
    M15 --> M16["Migration 0016<br/>Published snapshots"]
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [0009_repository_confirmation.sql:1-37](file://packages/db/migrations/0009_repository_confirmation.sql#L1-L37)
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)

## Core Components
CodeHaven’s schema groups into five logical domains:

| Domain | Tables | Purpose |
|---|---|---|
| Identity and tenancy | `users`, `devices`, `workspaces`, `memberships`, `repository_links`, `invitations`, `audit_events` | Account identity, device sessions, workspace ownership and membership, remote repository linkage, invitation lifecycle, and audit trail. |
| Credentials and authentication | `account_credentials`, `email_challenges` | Password hashes, lockout state, and HMAC-based email verification/reset codes. |
| Durable control plane | `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies`, `activity_events`, `outbox_events` | Shared session state, lane execution boundaries, ordered plan graph, coordination event log, and fan-out queue. |
| Memory fabric | `memory_events`, `memory_items`, `memory_anchors` | Event-sourced memory with a durable per-workspace log and a materialized projection plus queryable evidence anchors. |
| Agent execution and published work | `lane_events`, `snapshots`, `comments`, `presence` | Durable lane event replay, committed Git snapshot metadata, review comments, and live presence leases. |

Key design properties:

- Primary keys are UUIDs supplied by the application; no UUID extension is required.
- Workspace-scoped rows cascade-delete when their owning workspace is deleted.
- Many tables use soft deletion or terminal timestamps (`archived_at`, `removed_at`, `accepted_at`, `revoked_at`, `left_at`, `resolved_at`, `closed_at`) instead of hard deletes.
- Closed sets used by domain projections get `CHECK` constraints; growing event-type unions deliberately avoid SQL checks and stay enforced by application schemas.
- Tenant isolation is enforced at the database level through RLS, not only in API handlers.

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Architecture Overview
At runtime, the API connects as the role that owns the tables. Every operation sets two transaction-local GUCs:

- `codehaven.workspace_id`: the tenant boundary.
- `codehaven.user_id`: the authenticated account.

Workspace-scoped tables then enforce RLS predicates against those settings. A missing or empty workspace setting matches zero rows, giving fail-closed tenant isolation. Two bootstrap operations—listing the caller’s workspaces and previewing/accepting an invitation—run before a workspace is known, so they use narrow exemption policies keyed on `codehaven.user_id` or `codehaven.invitation_token_hash`.

```mermaid
graph TB
    Client["Client or API Handler"] --> Adapter["Postgres Context Adapter"]
    Adapter --> PG["PostgreSQL Server"]
    PG --> Users["users"]
    PG --> Devices["devices"]
    PG --> Workspaces["workspaces"]
    PG --> Memberships["memberships"]
    PG --> RepositoryLinks["repository_links"]
    PG --> Invitations["invitations"]
    PG --> AuditEvents["audit_events"]
    PG --> Sessions["sessions"]
    PG --> SessionParticipants["session_participants"]
    PG --> Lanes["lanes"]
    PG --> PlanSteps["plan_steps"]
    PG --> StepDependencies["step_dependencies"]
    PG --> ActivityEvents["activity_events"]
    PG --> OutboxEvents["outbox_events"]
    PG --> MemoryEvents["memory_events"]
    PG --> MemoryItems["memory_items"]
    PG --> MemoryAnchors["memory_anchors"]
    PG --> LaneEvents["lane_events"]
    PG --> Snapshots["snapshots"]
    PG --> Comments["comments"]
    PG --> Presence["presence"]

    subgraph "RLS Policies"
        Policy["workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid"]
    end

    Policy -.-> Memberships
    Policy -.-> Invitations
    Policy -.-> RepositoryLinks
    Policy -.-> AuditEvents
    Policy -.-> Sessions
    Policy -.-> SessionParticipants
    Policy -.-> Lanes
    Policy -.-> PlanSteps
    Policy -.-> StepDependencies
    Policy -.-> ActivityEvents
    Policy -.-> OutboxEvents
    Policy -.-> MemoryEvents
    Policy -.-> MemoryItems
    Policy -.-> MemoryAnchors
    Policy -.-> LaneEvents
    Policy -.-> Snapshots
    Policy -.-> Comments
    Policy -.-> Presence
```

**Diagram sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [0010_durable_control_plane.sql:280-322](file://packages/db/migrations/0010_durable_control_plane.sql#L280-L322)
- [0011_comments.sql:104-119](file://packages/db/migrations/0011_comments.sql#L104-L119)
- [0012_presence.sql:60-74](file://packages/db/migrations/0012_presence.sql#L60-L74)
- [0013_memory.sql:170-190](file://packages/db/migrations/0013_memory.sql#L170-L190)
- [0015_lane_events.sql:53-68](file://packages/db/migrations/0015_lane_events.sql#L53-L68)
- [0016_snapshots.sql:91-106](file://packages/db/migrations/0016_snapshots.sql#L91-L106)

## Detailed Component Analysis

### Identity, Tenancy, and Authentication Model
The foundational tables define who can access CodeHaven and which workspace they belong to.

#### Entity Relationship Diagram
```mermaid
erDiagram
  USERS {
    uuid id PK
    text email
    text display_name
    text avatar_url
    timestamptz created_at
    timestamptz updated_at
    timestamptz email_verified_at
  }

  ACCOUNT_CREDENTIALS {
    uuid id PK
    uuid user_id UK
    text password_hash
    timestamptz password_changed_at
    integer failed_attempts
    timestamptz locked_until
    timestamptz created_at
    timestamptz updated_at
  }

  EMAIL_CHALLENGES {
    uuid id PK
    uuid user_id
    text normalized_email
    text purpose
    text code_hash
    timestamptz expires_at
    timestamptz consumed_at
    integer attempt_count
    timestamptz created_at
  }

  DEVICES {
    uuid id PK
    uuid user_id
    text label
    text platform
    uuid workspace_id
    text role
    text access_token_hash
    text refresh_hash
    timestamptz last_seen_at
    timestamptz revoked_at
    timestamptz access_expires_at
    timestamptz refresh_expires_at
    timestamptz created_at
    timestamptz updated_at
  }

  WORKSPACES {
    uuid id PK
    text name
    uuid owner_user_id
    timestamptz archived_at
    timestamptz created_at
    timestamptz updated_at
  }

  MEMBERSHIPS {
    uuid id PK
    uuid workspace_id
    uuid user_id
    text role
    timestamptz removed_at
    timestamptz created_at
    timestamptz updated_at
  }

  REPOSITORY_LINKS {
    uuid id PK
    uuid workspace_id
    text remote_url
    text default_branch
    uuid confirmed_by
    timestamptz confirmed_at
    text confirmed_head
    timestamptz created_at
    timestamptz updated_at
  }

  INVITATIONS {
    uuid id PK
    uuid workspace_id
    uuid created_by
    text token_hash
    text role
    timestamptz expires_at
    integer max_uses
    integer use_count
    timestamptz revoked_at
    timestamptz accepted_at
    timestamptz created_at
    timestamptz updated_at
  }

  AUDIT_EVENTS {
    uuid id PK
    uuid workspace_id
    uuid actor_user_id
    text action
    text target_type
    uuid target_id
    jsonb metadata
    timestamptz created_at
  }

  USERS ||--o{ ACCOUNT_CREDENTIALS : "one-to-one"
  USERS ||--o{ EMAIL_CHALLENGES : "many"
  USERS ||--o{ DEVICES : "owns"
  USERS ||--o{ WORKSPACES : "owns"
  USERS ||--o{ MEMBERSHIPS : "member"
  USERS ||--o{ INVITATIONS : "created_by"
  USERS ||--o{ AUDIT_EVENTS : "actor"
  WORKSPACES ||--o{ MEMBERSHIPS : "contains"
  WORKSPACES ||--o{ REPOSITORY_LINKS : "links"
  WORKSPACES ||--o{ INVITATIONS : "receives"
  WORKSPACES ||--o{ AUDIT_EVENTS : "records"
```

**Diagram sources**
- [0001_identity_workspace.sql:7-54](file://packages/db/migrations/0001_identity_workspace.sql#L7-L54)
- [0002_repository_invitations_audit.sql:8-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L8-L49)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:17-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L17-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)
- [0009_repository_confirmation.sql:1-37](file://packages/db/migrations/0009_repository_confirmation.sql#L1-L37)

#### Key Constraints and Indexes
| Table | Primary Key | Important Unique/Index | Notable Constraint |
|---|---|---|---|
| `users` | `id` | `users_email_lower_key` on `lower(email)` | Optional `display_name`; optional `email_verified_at`. |
| `devices` | `id` | `devices_refresh_hash_key`, `devices_access_token_hash_key`, `devices_user_id_idx`, `devices_workspace_id_idx` | Refresh/access token hashes are unique to support compare-and-swap rotation. |
| `workspaces` | `id` | `workspaces_owner_user_id_idx` | Owner cannot be cascade-deleted by membership deletion. |
| `memberships` | `id` | `(workspace_id, user_id)`, `memberships_user_id_idx` | Role restricted to `owner`, `editor`, `commenter`, `viewer`. |
| `repository_links` | `id` | `(workspace_id, remote_url, default_branch)` | Confirmation fields added later and nullable. |
| `invitations` | `id` | `token_hash`, `invitations_workspace_id_idx`, `invitations_created_by_idx` | `use_count <= max_uses`, `max_uses > 0`, `use_count >= 0`. |
| `audit_events` | `id` | `audit_events_workspace_created_at_idx`, `audit_events_actor_user_id_idx` | Append-only intent; no `updated_at`. |
| `account_credentials` | `id` | `user_id` unique | Password hash is Argon2id; lockout counters supported. |
| `email_challenges` | `id` | `email_challenges_email_purpose_idx`, `email_challenges_expires_at_idx` | Purpose restricted to verification, reset, step-up, login. |

#### Row-Level Security Scope
Authentication-path tables are intentionally outside RLS:

- `users`
- `devices`
- `account_credentials`
- `email_challenges`

This allows sign-in flows to resolve accounts and device sessions before `codehaven.workspace_id` is set.

**Section sources**
- [0001_identity_workspace.sql:7-54](file://packages/db/migrations/0001_identity_workspace.sql#L7-L54)
- [0002_repository_invitations_audit.sql:8-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L8-L49)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:17-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L17-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)
- [0009_repository_confirmation.sql:1-37](file://packages/db/migrations/0009_repository_confirmation.sql#L1-L37)
- [0005_row_level_security.sql:36-102](file://packages/db/migrations/0005_row_level_security.sql#L36-L102)

### Durable Control Plane: Sessions, Lanes, Plans, Activities, and Outbox
The durable control plane turns an in-process coordination engine into shareable, reconnectable state.

#### Entity Relationship Diagram
```mermaid
erDiagram
  SESSIONS {
    uuid id PK
    uuid workspace_id
    text goal
    text base_commit
    text state
    uuid created_by
    timestamptz closed_at
    timestamptz created_at
    timestamptz updated_at
  }

  SESSION_PARTICIPANTS {
    uuid id PK
    uuid workspace_id
    uuid session_id
    uuid user_id
    text joined_as_role
    timestamptz joined_at
    timestamptz removed_at
  }

  LANES {
    uuid id PK
    uuid workspace_id
    uuid session_id
    uuid actor_id
    text provider_id
    jsonb capabilities
    text agent_status
    text coordination_state
    timestamptz joined_at
    timestamptz left_at
    timestamptz updated_at
    text worktree_label
    text worktree_branch
    text worktree_base_commit
    text worktree_state
  }

  PLAN_STEPS {
    uuid id PK
    uuid workspace_id
    uuid session_id
    uuid lane_id
    integer ordinal
    text title
    text state
    integer version
    uuid created_by
    timestamptz created_at
    timestamptz updated_at
  }

  STEP_DEPENDENCIES {
    uuid id PK
    uuid workspace_id
    uuid session_id
    uuid step_id
    uuid depends_on_step_id
    timestamptz created_at
  }

  ACTIVITY_EVENTS {
    uuid id PK
    uuid workspace_id
    uuid session_id
    uuid lane_id
    uuid actor_id
    text type
    integer schema_version
    bigint workspace_sequence
    bigint session_sequence
    jsonb payload
    timestamptz occurred_at
    timestamptz recorded_at
  }

  OUTBOX_EVENTS {
    uuid id PK
    uuid workspace_id
    uuid event_id
    text status
    integer attempts
    timestamptz available_at
    timestamptz delivered_at
    text last_error_code
    timestamptz created_at
  }

  SESSIONS ||--o{ SESSION_PARTICIPANTS : "participants"
  SESSIONS ||--o{ LANES : "runs lanes"
  SESSIONS ||--o{ PLAN_STEPS : "owns plan"
  SESSIONS ||--o{ ACTIVITY_EVENTS : "coordination log"
  SESSIONS ||--o{ OUTBOX_EVENTS : "fan-out"
  LANES ||--o{ PLAN_STEPS : "may own steps"
  PLAN_STEPS ||--o{ STEP_DEPENDENCIES : "has edges"
  STEP_DEPENDENCIES ||--o{ PLAN_STEPS : "depends on"
  ACTIVITY_EVENTS ||--|| OUTBOX_EVENTS : "one-to-one"
```

**Diagram sources**
- [0010_durable_control_plane.sql:80-238](file://packages/db/migrations/0010_durable_control_plane.sql#L80-L238)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)

#### Two Sequences in the Activity Log
The activity log carries both:

- `workspace_sequence`: gapless per workspace, used by reconnecting clients to cursor over everything that happened in the workspace.
- `session_sequence`: gapless per session, used by the coordination engine replay.

A row without a session has a null `session_sequence`; a session-scoped event has a positive sequence. The partial unique index enforces uniqueness only for session-scoped events.

#### Lane State Separation
`lanes` separates two authorities:

- `agent_status`: current registry view of what the agent process is doing.
- `coordination_state`: owned exclusively by the coordination engine.

This prevents agent heartbeats from moving a lane out of a coordinated state such as `paused`.

#### Lane Worktree Metadata
Lane worktree columns are bounded metadata stored by the bridge:

- `worktree_label` must match lowercase alphanumeric hyphenated names.
- `worktree_branch` must match a constrained prefix and path pattern.
- `worktree_base_commit` must be a 40-hex SHA.
- `worktree_state` must be `ready`, `missing`, or `cleanup_pending`.
- All four columns are either all present or all absent.

#### Activity Events and Outbox
`activity_events` is append-only in intent: it gets separate read and insert policies, so UPDATE and DELETE affect zero rows under forced RLS. `outbox_events` is mutable because rows are claimed, retried, and marked delivered, but each event still has exactly one outbox row due to `unique(event_id)`.

**Section sources**
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)

### Memory Fabric: Event-Sourced Projection and Anchors
The memory layer follows a strict event-sourcing pattern:

1. `memory_events` is the immutable, ordered, per-workspace source of truth.
2. `memory_items` is a materialized projection rebuilt from the event log inside the same transaction that appends new events.
3. `memory_anchors` is the queryable half of an item’s evidence, enabling path and content-hash lookups.

#### Entity Relationship Diagram
```mermaid
erDiagram
  MEMORY_EVENTS {
    uuid id PK
    uuid workspace_id
    uuid session_id
    integer sequence
    text type
    integer schema_version
    uuid actor_id
    text idempotency_key
    timestamptz occurred_at
    timestamptz recorded_at
    jsonb payload
  }

  MEMORY_ITEMS {
    uuid id PK
    uuid workspace_id
    uuid session_id
    text scope
    text kind
    text statement
    text status
    double precision confidence
    jsonb author
    jsonb proposed_by
    jsonb source_refs
    uuid supersedes_memory_id
    uuid conflict_set_id
    timestamptz created_at
    timestamptz updated_at
  }

  MEMORY_ANCHORS {
    uuid id PK
    uuid workspace_id
    uuid memory_id
    integer ordinal
    text kind
    text path
    text content_hash
    jsonb anchor
  }

  MEMORY_EVENTS ||--o{ MEMORY_ITEMS : "projects"
  MEMORY_ITEMS ||--o{ MEMORY_ANCHORS : "has evidence"
```

**Diagram sources**
- [0013_memory.sql:71-169](file://packages/db/migrations/0013_memory.sql#L71-L169)

#### Invariants
- `sequence` is per workspace and assigned by the adapter under an advisory lock; gaps and repeats are rejected by the projection.
- Only `workspace_shared` and `session_shared` scopes may appear in a workspace log; private scope is rejected.
- `kind` and `status` are closed sets enforced by `CHECK` constraints.
- `memory_anchors` requires file/symbol anchors to carry both `path` and `content_hash`, and other kinds must not.
- The adapter rebuilds items and anchors from the log in one transaction, so the projection and anchors cannot diverge from the log.

#### Sample Query Patterns
- Replay a workspace’s memory log up to a sequence: select from `memory_events` where `workspace_id` and `sequence <= N`, ordered by `sequence`.
- Find memories anchored to a path: scan `memory_anchors` filtered by `workspace_id`, `path`, and `kind = 'file'`.
- List proposed memories in a workspace: select `memory_items` filtered by `workspace_id` and `status = 'proposed'`.

These queries rely on the indexes defined in the memory migration.

**Section sources**
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)

### Lane Events: Durable Agent Run History
Lane events are separate from coordination activity events because they have different producers, cursors, and authorization semantics. They represent normalized agent-provider events for a single lane.

#### Key Invariants
| Invariant | Enforcement |
|---|---|
| One event per lane cursor position | `unique(lane_id, lane_sequence)` |
| Idempotent retries | `unique(lane_id, event_id)` |
| Ordered runs | `unique(run_id, run_sequence)` |
| Positive sequences | `CHECK(run_sequence >= 1)`, `CHECK(lane_sequence >= 1)` |
| Bounded detail | `CHECK(detail is null or char_length(detail) <= 500)` |
| Bounded changed paths | `CHECK(jsonb_array_length(changed_paths) <= 200)` |
| Allowed event types | `CHECK(type IN ...)` |
| Allowed agent states | `CHECK(agent_state IN ...)` |

#### Lifecycle
Normalized events form a run lifecycle:

- `queued` → `running` → `waiting-approval` | `blocked` → `running`
- Terminal outcomes: `completed`, `failed`, `cancelled`, `interrupted`.

The lane projection maps these to `working`, `waiting`, `interrupted`, or `idle`, while the durable event history remains the authoritative record of terminal outcomes.

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Running : "session_started"
    Running --> WaitingApproval : "approval_waiting"
    Running --> Blocked : "status_changed"
    WaitingApproval --> Running : "approved"
    Blocked --> Running : "unblocked"
    Running --> Completed : "session_finished(completed)"
    Running --> Failed : "session_finished(failed)"
    Running --> Cancelled : "session_finished(cancelled)"
    Running --> Interrupted : "disconnect or crash"
    Interrupted --> Running : "resumed with new runId"
```

**Diagram sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

**Section sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Published Snapshots
Snapshots store metadata about committed work, not the source itself. Publishing creates a row starting at `published`, and transitions proceed through `reviewed`, `applied`, `merged`, or `conflicted`.

#### Snapshot State Machine
```mermaid
stateDiagram-v2
    [*] --> Published
    Published --> Reviewed : "reviewed_at set"
    Reviewed --> Applied : "applied to target lane"
    Reviewed --> Conflicted : "applied with conflict"
    Applied --> Merged : "applied_result = ok"
    Applied --> Conflicted : "applied_result = conflicted"
```

**Diagram sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

#### Important Rules
- Base commit, commit SHA, and tree SHA must be 40-hex values.
- Ref length is bounded to 255 characters.
- `idempotency_key` makes retry-safe publishing unique per lane.
- `applied_lane_id` uses `no action` delete behavior so evidence of where a snapshot was applied survives the referenced lane.
- State transitions are enforced structurally by multiple `CHECK` predicates; conditional `UPDATE` statements in the adapter enforce allowed transitions.

**Section sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Comments and Presence
Comments are records attached to a target without destroying them when the target disappears. Presence is a lease table, not a record table.

#### Comments
- Anchor kinds: `plan_step`, `activity`, `path`.
- No foreign key on the anchor row itself, so the comment survives deletion of the target.
- Resolution requires both `resolved_at` and `resolved_by`, or neither.
- Indexed for session listing and per-step review queries.

#### Presence
- One row per `(workspace_id, user_id, session_id)` or `(workspace_id, user_id)` when session-scoped.
- Expiry is checked at read time, not swept by a background job.
- Heartbeat is an UPSERT that advances `seen_at` and `expires_at`.
- Path is repository-relative and bounded to 1024 characters.

**Section sources**
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)

## Dependency Analysis
The most important dependency relationships are hierarchical and cascade toward the workspace root.

```mermaid
graph TB
    W["workspaces"] --> M["memberships"]
    W --> RL["repository_links"]
    W --> I["invitations"]
    W --> AE["audit_events"]
    W --> S["sessions"]
    W --> SESSP["session_participants"]
    W --> L["lanes"]
    W --> PS["plan_steps"]
    W --> SD["step_dependencies"]
    W --> ACT["activity_events"]
    W --> OB["outbox_events"]
    W --> ME["memory_events"]
    W --> MI["memory_items"]
    W --> MA["memory_anchors"]
    W --> LE["lane_events"]
    W --> SP["snapshots"]
    W --> C["comments"]
    W --> P["presence"]

    U["users"] --> AC["account_credentials"]
    U --> EC["email_challenges"]
    U --> D["devices"]
    U --> W
    U --> M
    U --> I
    U --> AE
    U --> S
    U --> L
    U --> PS
    U --> SP

    S --> SESSP
    S --> L
    S --> PS
    S --> ACT
    S --> OB
    S --> ME
    S --> MI
    S --> LE
    S --> SP
    S --> C
    S --> P

    L --> PS
    L --> LE
    L --> SP

    PS --> SD
    PS --> C

    ACT --> OB

    MI --> MA

    SP --> L
```

**Diagram sources**
- [0001_identity_workspace.sql:7-54](file://packages/db/migrations/0001_identity_workspace.sql#L7-L54)
- [0002_repository_invitations_audit.sql:8-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L8-L49)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:17-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L17-L45)
- [0010_durable_control_plane.sql:80-238](file://packages/db/migrations/0010_durable_control_plane.sql#L80-L238)
- [0013_memory.sql:71-169](file://packages/db/migrations/0013_memory.sql#L71-L169)
- [0015_lane_events.sql:30-52](file://packages/db/migrations/0015_lane_events.sql#L30-L52)
- [0016_snapshots.sql:52-90](file://packages/db/migrations/0016_snapshots.sql#L52-L90)

### Coupling and Cohesion
- High cohesion within domain groups: identity, coordination, memory, agent execution.
- Low coupling between event streams: coordination events, memory events, and lane events are separate logs with separate ordering and consumers.
- Strong hierarchical ownership: most child rows cascade-delete with their workspace or parent entity.
- Deliberate decoupling where historical evidence must survive: comments do not cascade-delete their anchors; snapshots preserve `applied_lane_id` even if the lane is removed.

**Section sources**
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Performance Considerations
- **Event logs:** `activity_events`, `memory_events`, and `lane_events` are append-only and indexed primarily by workspace and recorded time. Replays use ascending sequence or cursor scans.
- **Projection tables:** `memory_items` and `memory_anchors` are rebuilt from their event log in the same transaction that appends the event, avoiding expensive on-read replay.
- **Presence:** bounded by active people and sessions, not heartbeat volume, because heartbeats update existing rows.
- **Snapshots:** indexed by lane and descending creation time to support “newest first” lane history reads.
- **Indexes:** Most queries are scoped by `workspace_id`; many tables include workspace-scoped secondary indexes for common filters such as `recorded_at`, `status`, `session_id`, or `path`.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Missing Rows Under Row-Level Security
Symptoms:

- A connection returns zero rows even though the row exists.
- A workspace list query fails when the caller has no workspace context.
- An operation raises a UUID cast error after the first successful transaction on a pooled connection.

Likely causes:

- `codehaven.workspace_id` was not set.
- `codehaven.workspace_id` is empty string after a previous transaction reused the backend connection.
- The operation is one of the pre-membership lookups and needs the narrow exemption policy instead of the normal workspace policy.

Resolution:

- Ensure the adapter sets `codehaven.workspace_id` and `codehaven.user_id` for every operation.
- For workspace listing and invitation preview/accept, ensure the adapter sets `codehaven.user_id` or `codehaven.invitation_token_hash` as required by the exemption policies.
- Migration 0008 wraps the workspace setting in `nullif(..., '')` before casting to UUID, restoring fail-closed behavior for pooled connections.

**Section sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

### Duplicate Lane Events
Symptoms:

- A retry of a lane event appears twice.
- A retry with different content is rejected.
- A run emits events out of order.

Likely causes:

- The client did not persist the cursor correctly.
- The producer sent a duplicate `event_id` with changed content.
- The producer reused `run_sequence` across runs or skipped a sequence number.

Resolution:

- Treat identical `event_id` with identical envelope as idempotent success.
- Treat mismatched content as a conflict.
- Treat reused `run_sequence` or gaps as conflicts.
- Persist the last processed `lane_sequence` only after successfully applying the response.

**Section sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Memory Projection Drift
Symptoms:

- A memory item does not reflect the latest event.
- An anchor points to a memory that cannot be found.
- A workspace query returns stale proposals.

Likely cause:

- The append did not rebuild the projection and anchors in the same transaction as the event insert.

Resolution:

- Use the adapter’s append path, which assigns sequence under an advisory lock and replays the event through the domain projection to rebuild `memory_items` and `memory_anchors`.
- Do not write directly to `memory_items` or `memory_anchors`.

**Section sources**
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)

### Snapshot Transition Failures
Symptoms:

- An UPDATE to move a snapshot to `applied` or `merged` affects zero rows.
- Evidence columns are partially set.

Likely cause:

- The conditional UPDATE did not match the current `state`, or required evidence columns were omitted.

Resolution:

- Check the current `state` and set only the columns required by the transition.
- Verify that `applied_lane_id`, `applied_at`, and `applied_result` are set together for `applied`, `conflicted`, and `merged` states.

**Section sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Conclusion
CodeHaven’s persistence layer is a carefully layered PostgreSQL schema. Identity and authentication tables are kept outside RLS to allow bootstrapping, while every workspace-scoped table is protected by Row-Level Security. The durable control plane, memory fabric, lane-event stream, and snapshot pipeline are separate append-oriented histories that project or consume state rather than mutate shared mutable records. Migrations are versioned, incremental, and designed for backward compatibility: new event variants avoid SQL check constraints, soft deletions replace hard deletes where historical evidence matters, and constraints encode invariants that protect replay correctness.

For developers extending the schema:

- Add new event types through application-schema validation, not SQL enums, when the set grows.
- Keep event logs append-only.
- Keep projections rebuilt from the log in the same transaction.
- Preserve tenant isolation with RLS and explicit exemption policies.
- Prefer constraints and indexes that serve real queries.
- Record decisions and evidence rather than replacing mutable state.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### Migration Version Index
| Version | File | Summary |
|---|---|---|
| 1 | [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql) | Users, devices, workspaces, memberships. |
| 2 | [0002_repository_invitations_audit.sql](file://packages/db/migrations/0002_repository_invitations_audit.sql) | Repository links, invitations, audit events. |
| 3 | [0003_device_tokens.sql](file://packages/db/migrations/0003_device_tokens.sql) | Device session tokens, workspace binding, uniqueness guarantees. |
| 4 | [0004_credentials_and_challenges.sql](file://packages/db/migrations/0004_credentials_and_challenges.sql) | Account credentials and email challenges. |
| 5 | [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql) | Workspace-scoped RLS for early tables. |
| 6 | [0006_account_and_session_shape.sql](file://packages/db/migrations/0006_account_and_session_shape.sql) | Email verification timestamp, optional display name, optional device workspace. |
| 7 | [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql) | Narrow exemptions for self-read and invitation token operations. |
| 8 | [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql) | Null-safe workspace setting for pooled connections. |
| 9 | [0009_repository_confirmation.sql](file://packages/db/migrations/0009_repository_confirmation.sql) | Decision evidence on repository links. |
| 10 | [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql) | Sessions, lanes, plans, activity events, outbox. |
| 11 | [0011_comments.sql](file://packages/db/migrations/0011_comments.sql) | Review comments with anchor semantics. |
| 12 | [0012_presence.sql](file://packages/db/migrations/0012_presence.sql) | Live presence leases. |
| 13 | [0013_memory.sql](file://packages/db/migrations/0013_memory.sql) | Memory event log, projection, and anchors. |
| 14 | [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql) | Lane worktree metadata constraints. |
| 15 | [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql) | Durable lane-agent event stream. |
| 16 | [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql) | Published snapshot metadata and lifecycle. |

### Row-Level Security Policy Summary
| Table | Policy Type | Notes |
|---|---|---|
| `memberships` | Workspace isolation + self-read exemption | Self-read permits listing the caller’s memberships across workspaces. |
| `invitations` | Workspace isolation + token read/accept exemptions | Token policies are text comparisons and already fail closed. |
| `repository_links` | Workspace isolation | Read/write gated by workspace. |
| `audit_events` | Separate read and append policies | No UPDATE/DELETE policy keeps it append-only under RLS. |
| `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies`, `activity_events`, `outbox_events` | Workspace isolation | Coordination tables follow the same tenant rule. |
| `comments` | Workspace isolation | Updates permitted; deletes are product-retired via resolution. |
| `presence` | Workspace isolation | Upsert and expiry model; no delete route. |
| `memory_events` | Separate read and append policies | Append-only log. |
| `memory_items`, `memory_anchors` | Workspace isolation | Mutable projection rebuilt from the log. |
| `lane_events` | Separate read and append policies | Append-only lane event history. |
| `snapshots` | Separate read, append, and update policies | Update policy is broad; transition discipline is in adapter logic and CHECK constraints. |

**Section sources**
- [0005_row_level_security.sql:36-102](file://packages/db/migrations/0005_row_level_security.sql#L36-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [0010_durable_control_plane.sql:280-322](file://packages/db/migrations/0010_durable_control_plane.sql#L280-L322)
- [0011_comments.sql:104-119](file://packages/db/migrations/0011_comments.sql#L104-L119)
- [0012_presence.sql:60-74](file://packages/db/migrations/0012_presence.sql#L60-L74)
- [0013_memory.sql:170-190](file://packages/db/migrations/0013_memory.sql#L170-L190)
- [0015_lane_events.sql:53-68](file://packages/db/migrations/0015_lane_events.sql#L53-L68)
- [0016_snapshots.sql:91-106](file://packages/db/migrations/0016_snapshots.sql#L91-L106)