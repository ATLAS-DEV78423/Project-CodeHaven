# PostgreSQL Schema

<cite>
**Referenced Files in This Document **
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0002_repository_invitations_audit.sql](file://packages/db/migrations/0002_repository_invitations_audit.sql)
- [0003_device_tokens.sql](file://packages/db/migrations/0003_device_tokens.sql)
- [0004_credentials_and_challenges.sql](file://packages/db/migrations/0004_credentials_and_challenges.sql)
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0006_account_and_session_shape.sql](file://packages/db/migrations/0006_account_and_session_shape.sql)
- [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql)
- [0009_repository_confirmation.sql](file://packages/db/migrations/0009_repository_confirmation.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Schema Scope and Conventions](#schema-scope-and-conventions)
3. [Entity Relationship Overview](#entity-relationship-overview)
4. [Identity, Membership, and Devices](#identity-membership-and-devices)
5. [Repository Links, Invitations, and Audit Events](#repository-links-invitations-and-audit-events)
6. [Credentials and Email Challenges](#credentials-and-email-challenges)
7. [Sessions, Participants, Lanes, Plans, and Dependencies](#sessions-participants-lanes-plans-and-dependencies)
8. [Activity and Lane Event Logs](#activity-and-lane-event-logs)
9. [Comments and Presence](#comments-and-presence)
10. [Memory Fabric: Events, Items, and Anchors](#memory-fabric-events-items-and-anchors)
11. [Published Snapshots](#published-snapshots)
12. [Row-Level Security and Tenant Isolation](#row-level-security-and-tenant-isolation)
13. [Soft-Delete vs Hard-Delete Policy](#soft-delete-vs-hard-delete-policy)
14. [Sample Data Access Patterns](#sample-data-access-patterns)
15. [Performance and Indexing Summary](#performance-and-indexing-summary)
16. [Troubleshooting Guide](#troubleshooting-guide)
17. [Conclusion](#conclusion)

## Introduction
This document describes CodeHaven's PostgreSQL schema as defined by its migration files under `packages/db/migrations`. The database models a collaboration platform where authenticated users belong to workspaces, participate in sessions, coordinate through lanes and plans, record durable activity and lane events, maintain memory facts anchored to repository artifacts, publish snapshots of committed work, and expose presence information.

The migrations are cumulative. Later migrations alter earlier tables rather than replace them, so the final state for each table is the union of every migration that touches it.

## Schema Scope and Conventions
- Primary keys are application-generated UUIDs; no Postgres UUID extension is required.
- Timestamp columns use `timestamptz` with `default now()` for creation time.
- Many rows carry `created_at` and `updated_at`; audit and event logs intentionally omit `updated_at`.
- Textual enumerations are enforced either by `CHECK (column IN (...))` constraints or by application-side validation against contract schemas.
- Workspace-scoped data is isolated through Row-Level Security policies using the session settings `codehaven.workspace_id` and `codehaven.user_id`.
- Foreign keys generally cascade deletes from parent workspace/session/lanes boundaries, but some references deliberately do not cascade because they must preserve evidence after the referenced row disappears.

```mermaid
graph TB
  Users["users"] --> Workspaces["workspaces"]
  Users --> Memberships["memberships"]
  Users --> Devices["devices"]
  Users --> AccountCredentials["account_credentials"]
  Users --> EmailChallenges["email_challenges"]
  Workspaces --> Memberships
  Workspaces --> Invitations["invitations"]
  Workspaces --> RepositoryLinks["repository_links"]
  Workspaces --> AuditEvents["audit_events"]
  Workspaces --> Sessions["sessions"]
  Sessions --> SessionParticipants["session_participants"]
  Sessions --> PlanSteps["plan_steps"]
  Sessions --> ActivityEvents["activity_events"]
  Sessions --> MemoryEvents["memory_events"]
  Sessions --> Comments["comments"]
  Sessions --> Presence["presence"]
  Workspaces --> Lanes["lanes"]
  Lanes --> PlanSteps
  Lanes --> LaneEvents["lane_events"]
  PlanSteps --> StepDependencies["step_dependencies"]
  PlanSteps --> Comments
  MemoryEvents --> MemoryItems["memory_items"]
  MemoryItems --> MemoryAnchors["memory_anchors"]
  Workspaces --> Snapshots["snapshots"]
  Lanes --> Snapshots
  Users --> Snapshots
  Devices --> Snapshots
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0010_durable_control_plane.sql:1-322](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L322)
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Entity Relationship Overview
At a high level, the schema separates identity and authentication from workspace collaboration:

| Domain | Tables | Purpose |
|---|---|---|
| Identity | `users`, `account_credentials`, `email_challenges` | Authenticated account and credential lifecycle. |
| Device sessions | `devices` | Per-workspace device token pairs and revocation state. |
| Workspace membership | `workspaces`, `memberships` | Tenants and role-based membership. |
| Repository governance | `repository_links`, `invitations`, `audit_events` | Remote repository identity, invitations, and append-only audit trail. |
| Coordination | `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies` | Bounded collaboration goals, lanes, ordered plans, and dependencies. |
| Durable logs | `activity_events`, `outbox_events`, `lane_events` | Ordered event streams replayed by engine and lane processors. |
| Review and presence | `comments`, `presence` | Human review records and live lease-based presence. |
| Memory fabric | `memory_events`, `memory_items`, `memory_anchors` | Event-sourced workspace memory with materialized projection and anchors. |
| Published work | `snapshots` | Metadata about committed lane work reviewed and applied to another lane. |

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0010_durable_control_plane.sql:1-80](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L80)
- [0013_memory.sql:1-40](file://packages/db/migrations/0013_memory.sql#L1-L40)
- [0016_snapshots.sql:1-20](file://packages/db/migrations/0016_snapshots.sql#L1-L20)

## Identity, Membership, and Devices

### `users`
Stores the authenticated account.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Application-generated identifier. |
| `email` | `text` | `NOT NULL` | Normalized email used for lookups and uniqueness. |
| `display_name` | `text` | Nullable after migration 0006 | Optional human-readable name. |
| `avatar_url` | `text` | Nullable | Optional profile image reference. |
| `email_verified_at` | `timestamptz` | Nullable | Added by migration 0006; load-bearing for sign-in policy. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Last update time. |

Indexes:
- `users_email_lower_key`: unique index on `lower(email)` for case-insensitive lookup and uniqueness.

Hard delete: deleting a user cascades to devices, memberships, audit events, sessions, plan steps, comments, and presence rows. There is no soft-delete column on `users`.

### `devices`
A per-workspace device session, not merely a device registry. Migration 0003 added workspace scope, role, hashed tokens, and expiration; migration 0006 relaxed `workspace_id` and `role` to nullable to support user-scoped bootstrap sessions.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Device session identifier. |
| `user_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Owner account. |
| `label` | `text` | Nullable after 0003 | Optional device label. |
| `platform` | `text` | Nullable after 0003 | Optional platform metadata. |
| `workspace_id` | `uuid` | Nullable after 0006; otherwise foreign key to `workspaces(id)` CASCADE | Workspace-bound session; absent for user-scoped bootstrap. |
| `role` | `text` | Nullable after 0006; otherwise constrained to `owner`, `editor`, `commenter`, `viewer` | Workspace role for this session. |
| `access_token_hash` | `text` | `NOT NULL`, unique index | Hashed access token. |
| `refresh_hash` | `text` | `NOT NULL`, unique index | Hashed refresh token used for compare-and-swap rotation. |
| `access_expires_at` | `timestamptz` | `NOT NULL` | Access token expiry. |
| `refresh_expires_at` | `timestamptz` | `NOT NULL` | Refresh token expiry. |
| `last_seen_at` | `timestamptz` | Nullable | Last heartbeat. |
| `revoked_at` | `timestamptz` | Nullable | Soft revocation marker. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Indexes:
- `devices_user_id_idx`
- `devices_refresh_hash_key` (unique)
- `devices_access_token_hash_key` (unique)
- `devices_workspace_id_idx`

Soft delete: `revoked_at` marks a revoked session without removing the row.

### `workspaces`
Tenant boundary.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Workspace identifier. |
| `name` | `text` | `NOT NULL` | Display name. |
| `owner_user_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` RESTRICT | Single owner; cannot be deleted while referenced. |
| `archived_at` | `timestamptz` | Nullable | Soft archive marker. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Indexes:
- `workspaces_owner_user_id_idx`

Soft delete: `archived_at`.

### `memberships`
Role assignment between a user and a workspace.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Membership identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `user_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Member. |
| `role` | `text` | `NOT NULL`, checked values `owner`, `editor`, `commenter`, `viewer` | Role. |
| `removed_at` | `timestamptz` | Nullable | Soft removal marker. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Constraints:
- Unique `(workspace_id, user_id)`.

Indexes:
- Leading index implied by unique constraint on `(workspace_id, user_id)`.
- `memberships_user_id_idx`.

Soft delete: `removed_at`.

```mermaid
classDiagram
  class users {
    +uuid id
    +text email
    +text display_name
    +text avatar_url
    +timestamptz email_verified_at
    +timestamptz created_at
    +timestamptz updated_at
  }

  class devices {
    +uuid id
    +uuid user_id
    +text label
    +text platform
    +uuid workspace_id
    +text role
    +text access_token_hash
    +text refresh_hash
    +timestamptz access_expires_at
    +timestamptz refresh_expires_at
    +timestamptz last_seen_at
    +timestamptz revoked_at
    +timestamptz created_at
    +timestamptz updated_at
  }

  class workspaces {
    +uuid id
    +text name
    +uuid owner_user_id
    +timestamptz archived_at
    +timestamptz created_at
    +timestamptz updated_at
  }

  class memberships {
    +uuid id
    +uuid workspace_id
    +uuid user_id
    +text role
    +timestamptz removed_at
    +timestamptz created_at
    +timestamptz updated_at
  }

  users "1" --> "many" devices : "owns"
  users "1" --> "many" memberships : "belongs to"
  workspaces "1" --> "many" memberships : "has"
  workspaces "1" --> "many" devices : "scopes"
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

## Repository Links, Invitations, and Audit Events

### `repository_links`
Workspace-owned remote repository identity. No source code or credentials are stored here.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Link identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `remote_url` | `text` | `NOT NULL` | Remote URL. |
| `default_branch` | `text` | `NOT NULL` | Default branch. |
| `confirmed_by` | `uuid` | Nullable, foreign key to `users(id)` SET NULL | Person who confirmed identity. |
| `confirmed_at` | `timestamptz` | Nullable | Confirmation timestamp. |
| `confirmed_head` | `text` | Nullable | Commit seen at confirmation time. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Constraints:
- Unique `(workspace_id, remote_url, default_branch)`.

No RLS policy is defined directly on this table; tenant isolation relies on the general workspace policy from migration 0005.

### `invitations`
One-time or limited-use invitation to join a workspace. Only a token hash is stored.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Invitation identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Target workspace. |
| `created_by` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Creator. |
| `token_hash` | `text` | `NOT NULL`, unique | Hashed invite token. |
| `role` | `text` | `NOT NULL`, checked values `owner`, `editor`, `commenter`, `viewer` | Granted role. |
| `expires_at` | `timestamptz` | `NOT NULL` | Expiry. |
| `max_uses` | `integer` | `NOT NULL`, default 1, checked > 0 | Maximum uses. |
| `use_count` | `integer` | `NOT NULL`, default 0, checked ≥ 0 | Uses consumed. |
| `revoked_at` | `timestamptz` | Nullable | Revocation marker. |
| `accepted_at` | `timestamptz` | Nullable | Acceptance marker. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Constraints:
- `use_count <= max_uses`.

Indexes:
- `invitations_workspace_id_idx`
- `invitations_created_by_idx`

Soft delete: `revoked_at`.

### `audit_events`
Append-only audit trail scoped to a workspace.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Event identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `actor_user_id` | `uuid` | Nullable, foreign key to `users(id)` SET NULL | Actor if known. |
| `action` | `text` | `NOT NULL` | Action type. |
| `target_type` | `text` | `NOT NULL` | Target entity type. |
| `target_id` | `uuid` | Nullable | Target identifier. |
| `metadata` | `jsonb` | `NOT NULL`, default `{}` | Structured metadata. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |

Indexes:
- `audit_events_workspace_created_at_idx`
- `audit_events_actor_user_id_idx`

**Section sources**
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0009_repository_confirmation.sql:1-37](file://packages/db/migrations/0009_repository_confirmation.sql#L1-L37)

## Credentials and Email Challenges

### `account_credentials`
Account-scoped password credential storage.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Credential record identifier. |
| `user_id` | `uuid` | `NOT NULL`, unique, foreign key to `users(id)` CASCADE | One credential per user. |
| `password_hash` | `text` | `NOT NULL` | Argon2id digest. |
| `password_changed_at` | `timestamptz` | `NOT NULL`, default `now()` | Last password change. |
| `failed_attempts` | `integer` | `NOT NULL`, default 0, checked ≥ 0 | Login failure counter. |
| `locked_until` | `timestamptz` | Nullable | Temporary lock end. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

### `email_challenges`
Temporary verification challenges for email operations.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Challenge identifier. |
| `user_id` | `uuid` | Nullable, foreign key to `users(id)` CASCADE | Associated account. |
| `normalized_email` | `text` | `NOT NULL` | Lowercased, trimmed address. |
| `purpose` | `text` | `NOT NULL`, checked values `email_verification`, `password_reset`, `step_up`, `login` | Why the challenge exists. |
| `code_hash` | `text` | `NOT NULL` | HMAC over the short code. |
| `expires_at` | `timestamptz` | `NOT NULL` | Expiry. |
| `consumed_at` | `timestamptz` | Nullable | Consumption marker. |
| `attempt_count` | `integer` | `NOT NULL`, default 0, checked ≥ 0 | Verification attempts. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |

Indexes:
- `email_challenges_email_purpose_idx` on `(normalized_email, purpose)`
- `email_challenges_expires_at_idx`

**Section sources**
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)

## Sessions, Participants, Lanes, Plans, and Dependencies

### `sessions`
A bounded collaboration goal with an initial base commit.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Session identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `goal` | `text` | `NOT NULL`, length 1–500 | Human goal description. |
| `base_commit` | `text` | `NOT NULL`, validated as 40- or 64-hex SHA | Initial commit snapshot. |
| `state` | `text` | `NOT NULL`, default `open`, checked `open` or `closed` | Lifecycle state. |
| `created_by` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Creator. |
| `closed_at` | `timestamptz` | Nullable | Closure timestamp. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Constraint:
- `(state = 'closed') = (closed_at is not null)` keeps state and timestamp synchronized.

Indexes:
- `sessions_workspace_id_idx`

### `session_participants`
Record of who joined a session and their role at join time.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Participant identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `user_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Participant. |
| `joined_as_role` | `text` | `NOT NULL`, checked `owner`, `editor`, `commenter`, `viewer` | Role at join time. |
| `joined_at` | `timestamptz` | `NOT NULL`, default `now()` | Join time. |
| `removed_at` | `timestamptz` | Nullable | Removal marker. |

Constraints:
- Unique `(session_id, user_id)`.

Indexes:
- Leading index implied by unique constraint on `(session_id, user_id)`.
- `session_participants_user_id_idx`.

### `lanes`
An agent-managed coordination lane within a session.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Lane identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `actor_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Lane owner. |
| `provider_id` | `text` | `NOT NULL` | Agent provider identifier. |
| `capabilities` | `jsonb` | `NOT NULL` | Provider capabilities. |
| `agent_status` | `text` | `NOT NULL`, default `idle`, checked `idle`, `working`, `waiting`, `interrupted` | Agent process status. |
| `coordination_state` | `text` | `NOT NULL`, default `active`, checked `active`, `waiting`, `paused`, `released`, `completed` | Coordination engine state. |
| `joined_at` | `timestamptz` | `NOT NULL`, default `now()` | Join time. |
| `left_at` | `timestamptz` | Nullable | Soft departure. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Additional columns added by migration 0014:
- `worktree_label`, `worktree_branch`, `worktree_base_commit`, `worktree_state`.
- Constraints enforce all-or-nothing presence of worktree metadata and validate label, branch, commit shape, and state.

Indexes:
- `lanes_session_id_idx`
- `lanes_actor_id_idx`

Soft delete: `left_at`.

### `plan_steps`
Ordered plan items belonging to a session, optionally attached to a lane.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Step identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `lane_id` | `uuid` | Nullable, foreign key to `lanes(id)` SET NULL | Assigned lane. |
| `ordinal` | `integer` | `NOT NULL`, checked ≥ 0 | Ordering position. |
| `title` | `text` | `NOT NULL`, length 1–500 | Human title. |
| `state` | `text` | `NOT NULL`, default `pending`, checked `pending`, `in_progress`, `done`, `blocked`, `abandoned` | Lifecycle state. |
| `version` | `integer` | `NOT NULL`, default 1, checked > 0 | Optimistic concurrency token. |
| `created_by` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Creator. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `updated_at` | `timestamptz` | `NOT NULL`, default `now()` | Update time. |

Indexes:
- `plan_steps_session_order_idx` on `(session_id, ordinal, id)`

### `step_dependencies`
Directed edges between plan steps.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Dependency identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `step_id` | `uuid` | `NOT NULL`, foreign key to `plan_steps(id)` CASCADE | Dependent step. |
| `depends_on_step_id` | `uuid` | `NOT NULL`, foreign key to `plan_steps(id)` CASCADE | Required step. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |

Constraints:
- Unique `(step_id, depends_on_id)` prevents duplicate edges.
- Self-dependency `step_id <> depends_on_step_id` is forbidden.

Indexes:
- `step_dependencies_depends_on_idx`

```mermaid
flowchart TD
  Start(["Insert plan step"]) --> CheckOrdinal["Check ordinal >= 0"]
  CheckOrdinal --> CheckTitle["Check title length 1–500"]
  CheckTitle --> CheckVersion["Check version > 0"]
  CheckVersion --> SetDefaults["Set version default 1<br/>Set created_at and updated_at"]
  SetDefaults --> End(["Step inserted"])
```

**Diagram sources**
- [0010_durable_control_plane.sql:100-160](file://packages/db/migrations/0010_durable_control_plane.sql#L100-L160)

**Section sources**
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)
- [0014_lane_worktree.sql:1-30](file://packages/db/migrations/0014_lane_worktree.sql#L1-L30)

## Activity and Lane Event Logs

### `activity_events`
Durable coordination log replayed by the control-plane engine.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Contract-defined event identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | Nullable, foreign key to `sessions(id)` CASCADE | Session context; absent for workspace-level events. |
| `lane_id` | `uuid` | Nullable, foreign key to `lanes(id)` SET NULL | Lane context. |
| `actor_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Actor. |
| `type` | `text` | `NOT NULL` | Event kind; validated by contract, not SQL check. |
| `schema_version` | `integer` | `NOT NULL`, checked ≥ 1 | Payload schema version. |
| `workspace_sequence` | `bigint` | `NOT NULL`, checked > 0 | Gapless workspace-wide sequence. |
| `session_sequence` | `bigint` | Nullable, checked > 0 when present | Gapless per-session sequence. |
| `payload` | `jsonb` | `NOT NULL`, default `{}` | Verbatim event payload. |
| `occurred_at` | `timestamptz` | `NOT NULL` | Producer timestamp. |
| `recorded_at` | `timestamptz` | `NOT NULL`, default `now()` | Database insertion time. |

Constraints:
- Unique `(workspace_id, workspace_sequence)`.
- `(session_id is null) = (session_sequence is null)` ties session context to session sequence.

Indexes:
- `activity_events_session_sequence_key` on `(session_id, session_sequence)` where `session_sequence is not null`.
- `activity_events_workspace_recorded_idx`.

### `outbox_events`
Durable fan-out queue for activity events.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Outbox row identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `event_id` | `uuid` | `NOT NULL`, unique, foreign key to `activity_events(id)` CASCADE | Back-reference to the event. |
| `status` | `text` | `NOT NULL`, default `pending`, checked `pending`, `delivered`, `failed`, `abandoned` | Delivery status. |
| `attempts` | `integer` | `NOT NULL`, default 0, checked ≥ 0 | Retry count. |
| `available_at` | `timestamptz` | `NOT NULL`, default `now()` | Next retry time. |
| `delivered_at` | `timestamptz` | Nullable | Delivery timestamp. |
| `last_error_code` | `text` | Nullable | Error classification. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |

Constraints:
- Unique `event_id`.
- `(status = 'delivered') = (delivered_at is not null)`.

Indexes:
- `outbox_events_pending_idx` on `(workspace_id, available_at)` where `status = 'pending'`.

### `lane_events`
Append-only agent-event log per lane.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Log row identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `lane_id` | `uuid` | `NOT NULL`, foreign key to `lanes(id)` CASCADE | Lane. |
| `event_id` | `uuid` | `NOT NULL` | Logical event identifier. |
| `run_id` | `uuid` | `NOT NULL` | Run grouping. |
| `run_sequence` | `integer` | `NOT NULL`, checked ≥ 1 | Contiguous run order. |
| `lane_sequence` | `integer` | `NOT NULL`, checked ≥ 1 | Lane cursor order. |
| `type` | `text` | `NOT NULL`, checked closed set | Agent event kind. |
| `agent_state` | `text` | `NOT NULL`, checked closed set | Agent state. |
| `detail` | `text` | Nullable, max 500 characters | Shared status line. |
| `changed_paths` | `jsonb` | `NOT NULL`, default `[]`, max 200 elements | Changed file paths. |
| `occurred_at` | `timestamptz` | `NOT NULL` | Producer timestamp. |
| `recorded_at` | `timestamptz` | `NOT NULL`, default `now()` | Insertion timestamp. |

Constraints:
- Unique `(lane_id, lane_sequence)`.
- Unique `(lane_id, event_id)`.
- Unique `(run_id, run_sequence)`.

**Section sources**
- [0010_durable_control_plane.sql:201-322](file://packages/db/migrations/0010_durable_control_plane.sql#L201-L322)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

## Comments and Presence

### `comments`
Human review records anchored to a plan step, activity event, or repository path.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Comment identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session scope. |
| `anchor_kind` | `text` | `NOT NULL`, checked `plan_step`, `activity`, `path` | Anchor target kind. |
| `anchor_step_id` | `uuid` | Nullable | Plan step anchor. |
| `anchor_step_version` | `integer` | Nullable | Version author saw. |
| `anchor_event_id` | `uuid` | Nullable | Activity event anchor. |
| `anchor_path` | `text` | Nullable | File or path anchor. |
| `anchor_commit` | `text` | Nullable | Commit anchor. |
| `body` | `text` | `NOT NULL`, length 1–4000 | Comment text. |
| `created_by` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Author. |
| `created_at` | `timestamptz` | `NOT NULL`, default `now()` | Creation time. |
| `resolved_at` | `timestamptz` | Nullable | Resolution timestamp. |
| `resolved_by` | `uuid` | Nullable, foreign key to `users(id)` SET NULL | Resolver. |

Constraints:
- Exactly one anchor kind and its matching anchor columns.
- `(resolved_at is null) = (resolved_by is null)`.

Indexes:
- `comments_session_idx` on `(session_id, created_at, id)`.
- `comments_step_idx` on `(session_id, anchor_step_id)` where `anchor_step_id is not null`.

### `presence`
Lease-based presence indicator.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Lease identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | Nullable, foreign key to `sessions(id)` CASCADE | Optional session scope. |
| `user_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Presence owner. |
| `path` | `text` | Nullable, length 1–1024 when present | Repository-relative path. |
| `seen_at` | `timestamptz` | `NOT NULL` | Last heartbeat. |
| `expires_at` | `timestamptz` | `NOT NULL` | Lease expiry. |

Constraints:
- `expires_at > seen_at`.
- Two partial unique indexes:
  - `presence_session_key` on `(workspace_id, user_id, session_id)` where `session_id is not null`.
  - `presence_workspace_key` on `(workspace_id, user_id)` where `session_id is null`.

Indexes:
- `presence_live_idx` on `(workspace_id, expires_at)`.

**Section sources**
- [0011_comments.sql:1-119](file://packages/db/migrations/0011_comments.sql#L1-L119)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)

## Memory Fabric: Events, Items, and Anchors

### `memory_events`
Durable, ordered, per-workspace event log for the memory fabric.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Event identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | Nullable, foreign key to `sessions(id)` CASCADE | Optional session scope. |
| `sequence` | `integer` | `NOT NULL`, checked ≥ 1 | Per-workspace gapless sequence. |
| `type` | `text` | `NOT NULL` | Event kind from contract. |
| `schema_version` | `integer` | `NOT NULL` | Payload schema version. |
| `actor_id` | `uuid` | `NOT NULL` | Actor; may be user, agent, instance, or platform. |
| `idempotency_key` | `text` | `NOT NULL`, length 1–128 | Deduplication key. |
| `occurred_at` | `timestamptz` | `NOT NULL` | Producer timestamp. |
| `recorded_at` | `timestamptz` | `NOT NULL`, default `now()` | Insertion timestamp. |
| `payload` | `jsonb` | `NOT NULL` | Full event payload. |

Constraints:
- Unique `(workspace_id, sequence)`.

Indexes:
- `memory_events_workspace_recorded_idx`.

### `memory_items`
Materialized projection of `memory_events`.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Item identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | Nullable, foreign key to `sessions(id)` CASCADE | Session scope. |
| `scope` | `text` | `NOT NULL`, checked `workspace_shared`, `session_shared` | Visibility scope. |
| `kind` | `text` | `NOT NULL`, checked closed set | Fact, decision, constraint, preference, handoff, lesson, episode. |
| `statement` | `text` | `NOT NULL`, length 1–2000 | Human-readable statement. |
| `status` | `text` | `NOT NULL`, checked closed set | Lifecycle status. |
| `confidence` | `double precision` | `NOT NULL`, checked 0–1 | Confidence score. |
| `author` | `jsonb` | `NOT NULL` | Full actor object. |
| `proposed_by` | `jsonb` | Nullable | Approval origin. |
| `source_refs` | `jsonb` | `NOT NULL`, default `[]` | Source references. |
| `supersedes_memory_id` | `uuid` | Nullable | Reference to supersedable item. |
| `conflict_set_id` | `uuid` | Nullable | Conflict grouping. |
| `created_at` | `timestamptz` | `NOT NULL` | Projection creation time. |
| `updated_at` | `timestamptz` | `NOT NULL` | Projection update time. |

Constraints:
- `updated_at >= created_at`.

Indexes:
- `memory_items_workspace_status_idx`.
- `memory_items_session_idx`.

### `memory_anchors`
Queryable half of an item’s evidence.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Anchor identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `memory_id` | `uuid` | `NOT NULL`, foreign key to `memory_items(id)` CASCADE | Owning item. |
| `ordinal` | `integer` | `NOT NULL`, checked ≥ 0 | Order among anchors. |
| `kind` | `text` | `NOT NULL`, checked `file`, `symbol`, `commit`, `test`, `session` | Anchor kind. |
| `path` | `text` | Nullable | Repository path. |
| `content_hash` | `text` | Nullable | Content fingerprint. |
| `anchor` | `jsonb` | `NOT NULL` | Full anchor record. |

Constraints:
- Unique `(memory_id, ordinal)`.
- `(kind in ('file', 'symbol')) = (path is not null)` and same for `content_hash`.

Indexes:
- `memory_anchors_path_idx` on `(workspace_id, path)`.
- `memory_anchors_hash_idx` on `(workspace_id, content_hash)`.

**Section sources**
- [0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)

## Published Snapshots

### `snapshots`
Metadata about a lane’s committed work that has been published for review and application.

| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `id` | `uuid` | Primary key | Snapshot identifier. |
| `workspace_id` | `uuid` | `NOT NULL`, foreign key to `workspaces(id)` CASCADE | Tenant. |
| `session_id` | `uuid` | `NOT NULL`, foreign key to `sessions(id)` CASCADE | Session. |
| `lane_id` | `uuid` | `NOT NULL`, foreign key to `lanes(id)` CASCADE | Publishing lane. |
| `base_commit` | `text` | `NOT NULL`, 40-hex SHA | Base commit. |
| `commit_sha` | `text` | `NOT NULL`, 40-hex SHA | Committed tree’s commit. |
| `tree_sha` | `text` | `NOT NULL`, 40-hex SHA | Tree identifier. |
| `ref` | `text` | `NOT NULL`, length 1–255 | Git ref. |
| `author_id` | `uuid` | `NOT NULL`, foreign key to `users(id)` CASCADE | Author. |
| `device_id` | `uuid` | `NOT NULL`, foreign key to `devices(id)` CASCADE | Publishing device. |
| `idempotency_key` | `text` | `NOT NULL`, length 1–128 | Retry-safe publish key. |
| `state` | `text` | `NOT NULL`, checked `published`, `reviewed`, `applied`, `merged`, `conflicted` | Lifecycle state. |
| `created_at` | `timestamptz` | `NOT NULL` | Creation time. |
| `published_at` | `timestamptz` | `NOT NULL`, default `now()` | Publish time. |
| `reviewed_at` | `timestamptz` | Nullable | Review timestamp. |
| `reviewed_by` | `uuid` | Nullable, foreign key to `users(id)` SET NULL | Reviewer. |
| `applied_at` | `timestamptz` | Nullable | Apply timestamp. |
| `applied_lane_id` | `uuid` | Nullable, foreign key to `lanes(id)` NO ACTION | Target lane. |
| `applied_result` | `text` | Nullable, checked `ok`, `conflicted` | Apply result. |

Constraints:
- Unique `(lane_id, idempotency_key)`.
- State-machine checks tie timestamps, target lane, and result to `state`.

Indexes:
- `snapshots_lane_created_idx` on `(lane_id, created_at desc, id desc)`.

Foreign key behavior:
- Most references cascade.
- `applied_lane_id` uses `NO ACTION` so evidence of a target lane survives even if the lane is later removed.

**Section sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Row-Level Security and Tenant Isolation
CodeHaven isolates workspace-scoped data using PostgreSQL Row-Level Security. Every operation sets two session settings:

| Setting | Purpose |
|---|---|
| `codehaven.workspace_id` | Active workspace tenant. |
| `codehaven.user_id` | Authenticated account. |

Some tables are fully workspace-scoped and use a generic `for all` policy. Others are append-only and receive separate read and append policies so UPDATE and DELETE affect zero rows. A few tables have special pre-membership exemptions.

| Table | Policy Behavior | Notes |
|---|---|---|
| `memberships` | Generic workspace policy plus `select` exemption for own `user_id`. | Needed before workspace context exists. |
| `invitations` | Generic workspace policy plus token-based select and accept exemptions. | Preview and atomic accept run before membership. |
| `repository_links` | Generic workspace policy. | Tenant boundary only. |
| `audit_events` | Read and append policies. | Append-only. |
| `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies` | Generic workspace policies. | Control plane. |
| `activity_events` | Read and append policies. | Append-only. |
| `outbox_events` | Generic workspace policy. | Mutated by outbox processor. |
| `comments` | Generic workspace policy. | Mutable via resolution; no delete route. |
| `presence` | Generic workspace policy. | Lease-based; no delete route. |
| `memory_events` | Read and append policies. | Append-only log. |
| `memory_items`, `memory_anchors` | Generic workspace policies. | Projection rebuilt in transactions. |
| `lane_events` | Read and append policies. | Append-only lane log. |
| `snapshots` | Read, append, and update policies. | State transitions are adapter-enforced. |

Tables intentionally without policies:
- `users`, `devices`, `account_credentials`, `email_challenges`: authentication path runs before workspace selection.
- `workspaces`: gating membership requires a query into policed `memberships`, which would recurse unless wrapped in a security-definer function; the API handles that boundary outside RLS for now.

**Section sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0010_durable_control_plane.sql:260-322](file://packages/db/migrations/0010_durable_control_plane.sql#L260-L322)
- [0011_comments.sql:90-119](file://packages/db/migrations/0011_comments.sql#L90-L119)
- [0012_presence.sql:50-74](file://packages/db/migrations/0012_presence.sql#L50-L74)
- [0013_memory.sql:160-190](file://packages/db/migrations/0013_memory.sql#L160-L190)
- [0015_lane_events.sql:40-68](file://packages/db/migrations/0015_lane_events.sql#L40-L68)
- [0016_snapshots.sql:70-106](file://packages/db/migrations/0016_snapshots.sql#L70-L106)

## Soft-Delete vs Hard-Delete Policy
| Entity | Soft-deleted field | Hard-deleted field | Notes |
|---|---|---|---|
| `workspaces` | `archived_at` | None | Archive is the soft marker. |
| `memberships` | `removed_at` | None | Deletion removes the row; soft removal is preferred. |
| `devices` | `revoked_at` | None | Revocation does not erase the session row. |
| `invitations` | `revoked_at` | None | Accepted or expired invites remain as evidence. |
| `lanes` | `left_at` | None | Releasing a lane does not erase its history. |
| `session_participants` | `removed_at` | None | Historical participant record remains. |
| `comments` | `resolved_at` | None | Resolution replaces deletion. |
| `presence` | None | None | Expired leases become invisible; no explicit delete route. |
| `users` | None | None | Deleting a user hard-cascades dependent rows. |
| `sessions` | None | None | Closing uses `state` and `closed_at`; no soft-delete column. |
| `plan_steps` | `state = 'abandoned'` | None | Abandonment is domain state, not a delete column. |
| `memory_items` | `status` includes archival states | None | Status models lifecycle, not deletion. |
| `snapshots` | None | None | State machine drives lifecycle; no soft-delete column. |

The repository explicitly treats most collaboration entities as immutable or soft-marked rather than hard-deleted. Only core identity and infrastructure rows such as `users` participate in hard cascading deletes.

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0010_durable_control_plane.sql:1-120](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L120)
- [0011_comments.sql:1-40](file://packages/db/migrations/0011_comments.sql#L1-L40)
- [0012_presence.sql:1-40](file://packages/db/migrations/0012_presence.sql#L1-L40)
- [0013_memory.sql:40-120](file://packages/db/migrations/0013_memory.sql#L40-L120)
- [0016_snapshots.sql:1-60](file://packages/db/migrations/0016_snapshots.sql#L1-L60)

## Sample Data Access Patterns
These examples demonstrate typical insert and select patterns described by the schema. They are illustrative templates, not production-ready scripts.

### Create a user and workspace
```sql
INSERT INTO users (id, email, display_name, created_at, updated_at)
VALUES (gen_random_uuid(), 'alice@example.com', 'Alice', now(), now());

INSERT INTO workspaces (id, name, owner_user_id, created_at, updated_at)
VALUES (gen_random_uuid(), 'Project Alpha', '<user-id>', now(), now());
```

### Invite someone to a workspace
```sql
INSERT INTO invitations (
  id,
  workspace_id,
  created_by,
  token_hash,
  role,
  expires_at,
  max_uses,
  use_count,
  created_at,
  updated_at
) VALUES (
  gen_random_uuid(),
  '<workspace-id>',
  '<creator-user-id>',
  sha256('<invite-token>'::text),
  'editor',
  now() + interval '7 days',
  1,
  0,
  now(),
  now()
);
```

### List active workspace members
```sql
SELECT u.id, u.email, m.role, m.created_at
FROM memberships m
JOIN users u ON u.id = m.user_id
WHERE m.workspace_id = '<workspace-id>'
  AND m.removed_at IS NULL;
```

### Read a session’s plan steps in order
```sql
SELECT id, lane_id, ordinal, title, state, version, updated_at
FROM plan_steps
WHERE session_id = '<session-id>'
ORDER BY ordinal, id;
```

### Replay lane events after a cursor
```sql
SELECT id, event_id, run_id, run_sequence, lane_sequence,
       type, agent_state, detail, changed_paths, occurred_at
FROM lane_events
WHERE lane_id = '<lane-id>'
  AND lane_sequence > <cursor>
ORDER BY lane_sequence;
```

### Find memories anchored to a repository path
```sql
SELECT mi.id, mi.kind, mi.statement, mi.status, mi.confidence
FROM memory_items mi
JOIN memory_anchors ma ON ma.memory_id = mi.id
WHERE ma.workspace_id = '<workspace-id>'
  AND ma.path = '<repo-relative-path>';
```

### List published snapshots for a lane, newest first
```sql
SELECT id, state, ref, author_id, device_id,
       reviewed_at, reviewed_by,
       applied_lane_id, applied_result
FROM snapshots
WHERE lane_id = '<lane-id>'
ORDER BY created_at DESC, id DESC;
```

### Get live presence in a workspace
```sql
SELECT user_id, session_id, path, seen_at, expires_at
FROM presence
WHERE workspace_id = '<workspace-id>'
  AND expires_at > now();
```

[No sources needed since these queries illustrate schema usage without quoting specific implementation code]

## Performance and Indexing Summary
Key indexing strategy:

| Table | Important Indexes | Reason |
|---|---|---|
| `users` | `users_email_lower_key` | Case-insensitive unique email lookup. |
| `devices` | `devices_user_id_idx`, `devices_workspace_id_idx`, unique token hashes | Authentication, revocation, and workspace scoping. |
| `workspaces` | `workspaces_owner_user_id_idx` | Owner lookup. |
| `memberships` | Composite unique on `(workspace_id, user_id)`, `memberships_user_id_idx` | Membership lookup and reverse lookup. |
| `invitations` | `invitations_workspace_id_idx`, `invitations_created_by_idx` | Workspace and creator queries. |
| `audit_events` | `audit_events_workspace_created_at_idx`, `audit_events_actor_user_id_idx` | Tenant audit timeline and actor filtering. |
| `sessions` | `sessions_workspace_id_idx` | Workspace session listing. |
| `plan_steps` | `plan_steps_session_order_idx` | Ordered plan reads. |
| `step_dependencies` | `step_dependencies_depends_on_idx` | Reverse dependency queries. |
| `activity_events` | `activity_events_workspace_recorded_idx`, partial session-sequence index | Tenant timeline and per-session sequence enforcement. |
| `outbox_events` | `outbox_events_pending_idx` with predicate | Efficient pending delivery poll. |
| `lane_events` | `(lane_id, lane_sequence)` unique index | Cursor replay and append ordering. |
| `comments` | `comments_session_idx`, partial `comments_step_idx` | Session timeline and step comment lookup. |
| `presence` | Partial unique keys and `presence_live_idx` | Upsert lease and live scan. |
| `memory_events` | `memory_events_workspace_recorded_idx` | Tenant recording timeline. |
| `memory_items` | `memory_items_workspace_status_idx`, `memory_items_session_idx` | Status and session scans. |
| `memory_anchors` | `memory_anchors_path_idx`, `memory_anchors_hash_idx` | Freshness resolver lookups. |
| `snapshots` | `snapshots_lane_created_idx` | Lane snapshot pagination. |

[No sources needed since this section summarizes previously documented indexes]

## Troubleshooting Guide

### RLS denies all rows unexpectedly
If a connection has never set `codehaven.workspace_id`, policies return zero rows. If it has set the setting once, Postgres resets the placeholder to an empty string; the effective predicates use `nullif(current_setting(...), '')::uuid` to keep this fail-closed. Verify that the adapter sets both `codehaven.workspace_id` and `codehaven.user_id` before executing workspace-scoped statements.

### Pre-membership lookup returns nothing
Operations that list workspaces or preview/accept invitations run before workspace context exists. Migration 0007 adds:
- `memberships_self_read`: allows reading own memberships by `codehaven.user_id`.
- `invitations_token_read`: allows preview by `codehaven.invitation_token_hash`.
- `invitations_token_accept`: allows atomic accept update by the same token setting.

Ensure those transaction-local settings are present only for the intended narrow lookup.

### Duplicate invitation token fails
`token_hash` is unique. Reusing a token hash causes a unique violation. Use a new random token or handle the duplicate-key error as already-present.

### Duplicate memory event fails
`memory_events` enforces unique `(workspace_id, sequence)`. Producers must not compute their own sequence; the adapter assigns it under an advisory lock.

### Lane event cursor skips or repeats
Lane cursors depend on three unique constraints:
- `(lane_id, lane_sequence)`
- `(lane_id, event_id)`
- `(run_id, run_sequence)`

A retry must reuse the same `event_id` and `run_sequence`, not create a new row.

### Snapshot retry duplicates
`unique (lane_id, idempotency_key)` makes retry-safe publishing an upsert-like operation. A second publish with the same key hits the unique constraint instead of creating a duplicate snapshot.

### Deleted user breaks unexpected rows
Deleting a user cascades to many child tables. This is intentional for identity cleanup, but operators should be aware that it is hard deletion, not soft removal.

**Section sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0013_memory.sql:80-120](file://packages/db/migrations/0013_memory.sql#L80-L120)
- [0015_lane_events.sql:1-40](file://packages/db/migrations/0015_lane_events.sql#L1-L40)
- [0016_snapshots.sql:20-60](file://packages/db/migrations/0016_snapshots.sql#L20-L60)

## Conclusion
CodeHaven’s PostgreSQL schema is organized around clear domain boundaries: identity and authentication, workspace tenants, collaboration sessions, agent-driven lanes, durable event logs, human review, memory facts, and published snapshots. The strongest guarantees come from structural SQL constraints—primary keys, foreign keys, unique indexes, length checks, enum checks, and state-machine conditions—rather than conventions alone. Row-Level Security provides tenant isolation, while soft markers such as `archived_at`, `removed_at`, `revoked_at`, `left_at`, `resolved_at`, and domain state fields avoid destructive deletion for most collaboration data.

For new development, prefer adding migrations that alter existing tables incrementally, keep application-side contract validation alongside SQL checks, and treat append-only logs as immutable. When designing new relationships, decide early whether a foreign key should cascade, restrict, or intentionally preserve evidence after the referenced row disappears.