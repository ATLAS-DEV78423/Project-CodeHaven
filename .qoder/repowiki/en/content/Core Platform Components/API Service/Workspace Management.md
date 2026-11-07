# Workspace Management

<cite>
**Referenced Files in This Document**
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0002_repository_invitations_audit.sql](file://packages/db/migrations/0002_repository_invitations_audit.sql)
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql)
- [ADR-0002-pre-membership-lookup-under-rls.md](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md)
- [ports.ts](file://apps/api/src/ports.ts)
- [postgres-context.ts](file://apps/api/src/adapters/postgres-context.ts)
- [postgres-workspaces.ts](file://apps/api/src/adapters/postgres-workspaces.ts)
- [memory-workspaces.ts](file://apps/api/src/adapters/memory-workspaces.ts)
- [postgres-invitations.ts](file://apps/api/src/adapters/postgres-invitations.ts)
- [memory-invitations.ts](file://apps/api/src/adapters/memory-invitations.ts)
- [invitations.ts](file://apps/api/src/invitations.ts)
- [authorize.ts](file://packages/collaboration-domain/src/identity/authorize.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)
- [audit.ts](file://apps/api/src/audit.ts)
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
This document explains the workspace management subsystem: how workspaces are created, who may access them, how membership and invitations work, and how the system persists and audits these operations. The design is split into three layers:

- **Database schema**: defines workspaces, users, memberships, invitations, audit events, and row-level security boundaries.
- **Port interfaces**: define what persistence must do without prescribing PostgreSQL or in-memory storage.
- **Adapters and services**: implement persistence for both PostgreSQL and memory stores, and orchestrate invitation lifecycle, authorization checks, and audit logging.

The result is a multi-tenant workspace model where every workspace-scoped operation is isolated by `workspace_id`, with explicit roles (`owner`, `editor`, `commenter`, `viewer`) controlling actions through a closed role/action matrix.

## Project Structure
Workspace-related code lives primarily in two places:

| Area | Responsibility |
|---|---|
| `packages/db/migrations` | PostgreSQL schema, indexes, and row-level security policies |
| `apps/api/src` | Port contracts, adapters, invitation service, audit recorder, and authorization helpers |
| `packages/collaboration-domain/src/identity` | Authorization decision logic and action definitions |

```mermaid
graph TB
  subgraph "Schema"
    M1["0001_identity_workspace.sql"]
    M2["0002_repository_invitations_audit.sql"]
    M5["0005_row_level_security.sql"]
    M7["0007_pre_membership_lookup.sql"]
  end

  subgraph "API Layer"
    Ports["ports.ts"]
    InvService["invitations.ts"]
    Audit["audit.ts"]
    Authorize["authorize.ts"]
    Actions["actions.ts"]
  end

  subgraph "Persistence Adapters"
    PGWorkspaces["postgres-workspaces.ts"]
    MemWorkspaces["memory-workspaces.ts"]
    PGInvitations["postgres-invitations.ts"]
    MemInvitations["memory-invitations.ts"]
    Context["postgres-context.ts"]
  end

  M1 --> Ports
  M2 --> Ports
  M5 --> Context
  M7 --> Context

  Ports --> PGWorkspaces
  Ports --> MemWorkspaces
  Ports --> PGInvitations
  Ports --> MemInvitations

  InvService --> Ports
  InvService --> Audit
  InvService --> Authorize
  Authorize --> Actions
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [memory-invitations.ts:1-161](file://apps/api/src/adapters/memory-invitations.ts#L1-L161)
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)

## Core Components
The workspace subsystem has five core concerns:

1. **Workspace identity and ownership** — defined by the `workspaces` table and the `StoredWorkspace` port type.
2. **Membership and roles** — defined by the `memberships` table and the `StoredMembership` port type.
3. **Authorization** — enforced by `authorize()` against `WORKSPACE_ACTION_MATRIX`.
4. **Invitations** — minted as random tokens, stored only as SHA-256 hashes, and accepted atomically.
5. **Audit logging** — append-only events recorded through `createAuditRecorder`.

### Data Model Summary

```mermaid
erDiagram
  USERS {
    uuid id PK
    text email
    text display_name
    text avatar_url
    timestamptz created_at
    timestamptz updated_at
  }

  WORKSPACES {
    uuid id PK
    text name
    uuid owner_user_id FK
    timestamptz archived_at
    timestamptz created_at
    timestamptz updated_at
  }

  MEMBERSHIPS {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text role
    timestamptz removed_at
    timestamptz created_at
    timestamptz updated_at
  }

  INVITATIONS {
    uuid id PK
    uuid workspace_id FK
    uuid created_by FK
    text token_hash UK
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
    uuid workspace_id FK
    uuid actor_user_id FK
    text action
    text target_type
    uuid target_id
    jsonb metadata
    timestamptz created_at
  }

  REPOSITORY_LINKS {
    uuid id PK
    uuid workspace_id FK
    text remote_url
    text default_branch
    timestamptz created_at
    timestamptz updated_at
  }

  USERS ||--o{ WORKSPACES : "owns"
  USERS ||--o{ MEMBERSHIPS : "member_of"
  USERS ||--o{ INVITATIONS : "creates"
  USERS ||--o{ AUDIT_EVENTS : "actor"
  WORKSPACES ||--o{ MEMBERSHIPS : "has"
  WORKSPACES ||--o{ INVITATIONS : "has"
  WORKSPACES ||--o{ AUDIT_EVENTS : "scoped_to"
  WORKSPACES ||--o{ REPOSITORY_LINKS : "links"
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)

### Roles and Permissions
Roles are declared at the database level as a check constraint on `memberships.role` and `invitations.role`:

- `owner`
- `editor`
- `commenter`
- `viewer`

The runtime permission matrix is centralized in `actions.ts`. It maps each `WorkspaceAction` to the roles allowed to perform it. Key workspace-scoped permissions include:

| Action | Allowed roles | Meaning |
|---|---|---|
| `workspace.read` | All roles | Inspect workspace metadata |
| `workspace.update` | Owner | Change workspace settings |
| `workspace.delete` | Owner | Delete the workspace |
| `invite.create` | Owner | Create an invitation |
| `invite.revoke` | Owner | Revoke an invitation |
| `member.read` | All roles | List members |
| `member.remove` | Owner | Remove a member |
| `member.role.update` | Owner | Change a member's role |

**Section sources**
- [0001_identity_workspace.sql:31-54](file://packages/db/migrations/0001_identity_workspace.sql#L31-L54)
- [0002_repository_invitations_audit.sql:17-32](file://packages/db/migrations/0002_repository_invitations_audit.sql#L17-L32)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

### Authorization Flow
The authorization decision is pure domain logic: it takes an actor (user, role, workspace, optional removal time), an action, and a resource, then returns either allow or a denial code.

```mermaid
flowchart TD
  Start(["Authorize(actor, action, resource)"]) --> Removed{"Actor removed?"}
  Removed -->|Yes| DenyRemoved["Deny: removed"]
  Removed -->|No| KnownResource{"Known resource kind?"}
  KnownResource -->|No| DenyUnknownResource["Deny: unknown_resource"]
  KnownResource -->|Yes| CrossWorkspace{"Same workspace?"}
  CrossWorkspace -->|No| DenyCrossWorkspace["Deny: cross_workspace"]
  CrossWorkspace -->|Yes| KnownAction{"Known action?"}
  KnownAction -->|No| DenyUnknownAction["Deny: unknown_action"]
  KnownAction -->|Yes| RoleAllowed{"Role allowed?"}
  RoleAllowed -->|Yes| Allow["Allow"]
  RoleAllowed -->|No| DenyInsufficient["Deny: insufficient_role"]
```

**Diagram sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

## Architecture Overview
The architecture follows a port-and-adapter pattern:

- **Ports** declare the contract for workspace, membership, device, invitation, repository link, and audit persistence.
- **PostgreSQL adapters** implement the contract using SQL statements inside transaction-local session settings that enforce row-level security.
- **Memory adapters** implement the same contract using in-memory maps and arrays for tests and development.
- **Services** such as the invitation service coordinate multiple ports while keeping business rules out of the database.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Service as "InvitationService"
  participant InvitePort as "InvitationPort"
  participant MemberPort as "MembershipWritePort"
  participant RepoLinkPort as "RepositoryLinkPort"
  participant Audit as "AuditRecorder"

  Client->>Service: create(workspaceId, createdBy, role, expiresAt, maxUses)
  Service->>Service: validate inputs
  Service->>Service: mint random token
  Service->>Service: hash token
  Service->>InvitePort: saveInvitation(stored invitation)
  Service-->>Client: CreatedInvitation(token returned once)

  Client->>Service: preview(token)
  Service->>Service: hash token
  Service->>InvitePort: findByTokenHash(hash)
  InvitePort-->>Service: StoredInvitation
  Service->>RepoLinkPort: findRepositoryLink(workspaceId)
  Service-->>Client: InvitationPreview

  Client->>Service: accept(token, userId)
  Service->>InvitePort: acceptInvitation(hash, now)
  InvitePort-->>Service: StoredInvitation or undefined
  Service->>MemberPort: addMembership(userId, workspaceId, role)
  Service->>Audit: record invite.accept
  Service-->>Client: ok or failure
```

**Diagram sources**
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [memory-invitations.ts:1-161](file://apps/api/src/adapters/memory-invitations.ts#L1-L161)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)

## Detailed Component Analysis

### Workspace Creation and Lifecycle
A workspace is identified by a UUID supplied by the caller. The Postgres adapter inserts directly into `workspaces`; the memory adapter stores it in a map keyed by workspace ID. There is no generated server-side identifier for the workspace itself, so duplicate IDs raise rather than silently overwrite existing rows.

Key lifecycle facts:

| State | Field | Meaning |
|---|---|---|
| Active workspace | `archived_at` is null | Normal workspace |
| Archived workspace | `archived_at` is set | Soft-delete marker |
| Owner | `owner_user_id` | Exactly one owner per workspace |
| Membership | `memberships.workspace_id + user_id` | One live membership per user per workspace |

The Postgres adapter exposes:

- `createWorkspace(workspace)`
- `findWorkspace(workspaceId)`
- `listWorkspacesForUser(userId)`

The memory adapter mirrors this contract with synchronous map operations.

```mermaid
classDiagram
  class WorkspacePort {
    +createWorkspace(workspace)
    +findWorkspace(workspaceId)
    +listWorkspacesForUser(userId)
  }

  class MemoryWorkspacePort {
    +workspaces Map
    +createWorkspace(workspace)
    +findWorkspace(workspaceId)
    +listWorkspacesForUser(userId)
  }

  class PostgresWorkspaceAdapter {
    +createWorkspace(workspace)
    +findWorkspace(workspaceId)
    +listWorkspacesForUser(userId)
  }

  WorkspacePort <|.. MemoryWorkspacePort
  WorkspacePort <|.. PostgresWorkspaceAdapter
```

**Diagram sources**
- [ports.ts:140-200](file://apps/api/src/ports.ts#L140-L200)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)

**Section sources**
- [0001_identity_workspace.sql:23-54](file://packages/db/migrations/0001_identity_workspace.sql#L23-L54)
- [ports.ts:140-200](file://apps/api/src/ports.ts#L140-L200)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)

### Membership Management
Membership is the bridge between a user and a workspace. A membership carries:

- `userId`
- `workspaceId`
- `role`
- Optional `removedAt`

A removed membership is not considered active: listing workspaces for a user excludes memberships where `removed_at` is set. Removal is soft; the row remains, but its effective state changes.

#### Membership Persistence Abstraction
The read side uses `MembershipPort.findMembership(userId, workspaceId)`. The write side uses `MembershipWritePort.addMembership(...)` and `removeMembership(userId, workspaceId, at)`.

| Operation | Database behavior | In-memory behavior |
|---|---|---|
| Add membership | Upsert on `(workspace_id, user_id)`; clears `removed_at` when reactivating | Sets map entry keyed by user/workspace |
| Remove membership | Updates `removed_at` only if currently active | Copies membership and sets `removedAt` |

```mermaid
flowchart TD
  Start(["addMembership/removeMembership"]) --> Tenant["Run under workspace context"]
  Tenant --> UpsertOrUpdate{"Add or remove?"}
  UpsertOrUpdate -->|Add| Upsert["Upsert on (workspace_id, user_id)"]
  UpsertOrUpdate -->|Remove| MarkRemoved["Set removed_at if not already removed"]
  Upsert --> Visible["Next read sees live membership"]
  MarkRemoved --> Invisible["Next list excludes this membership"]
```

**Diagram sources**
- [postgres-invitations.ts:180-240](file://apps/api/src/adapters/postgres-invitations.ts#L180-L240)
- [memory-invitations.ts:120-161](file://apps/api/src/adapters/memory-invitations.ts#L120-L161)

**Section sources**
- [0001_identity_workspace.sql:39-54](file://packages/db/migrations/0001_identity_workspace.sql#L39-L54)
- [ports.ts:100-140](file://apps/api/src/ports.ts#L100-L140)
- [postgres-invitations.ts:180-240](file://apps/api/src/adapters/postgres-invitations.ts#L180-L240)
- [memory-invitations.ts:120-161](file://apps/api/src/adapters/memory-invitations.ts#L120-L161)

### Invitation System

#### Token Generation and Storage
Invitations never store raw tokens:

1. Generate 32 bytes of randomness.
2. Encode as base64url.
3. Store only the SHA-256 hex digest.
4. Return the raw token once in the response.

This prevents accidental logging, auditing, or replay of invite material.

#### Invitation States
An invitation can be:

| State | Indicator |
|---|---|
| Active | No `revoked_at`, `use_count < max_uses`, not expired |
| Revoked | `revoked_at` is set |
| Accepted | `accepted_at` is set and `use_count > 0` |
| Expired | `expires_at` is at or before the current time |
| Exhausted | `use_count >= max_uses` |

#### Invitation Operations
| Operation | Behavior |
|---|---|
| Create | Validates expiry and `maxUses`, mints token, hashes it, saves stored invitation |
| Preview | Hashes presented token, looks up by hash, hides unusable invitations |
| Accept | Atomically increments `use_count`, sets `accepted_at`, creates membership |
| Revoke | Marks invitation revoked within its workspace |
| Regenerate | Revokes old invitation, creates replacement with same role and limits |

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Revoked : "revoke"
  Active --> Accepted : "accept"
  Active --> Expired : "time passes"
  Active --> Exhausted : "uses reached"
  Revoked --> [*]
  Accepted --> [*]
  Expired --> [*]
  Exhausted --> [*]
```

**Diagram sources**
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)

#### Invitation Acceptance Sequence
Acceptance is intentionally atomic. The adapter performs the decision and increment in one statement, collapsing four failure cases into one opaque result: unknown, revoked, expired, or exhausted.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Service as "InvitationService"
  participant InvitePort as "InvitationPort"
  participant MemberPort as "MembershipWritePort"

  Client->>Service: accept(token, userId)
  Service->>Service: hash(token)
  Service->>InvitePort: acceptInvitation(hash, now)
  InvitePort->>InvitePort: update invitations<br/>where token matches,<br/>not revoked,<br/>not expired,<br/>uses remaining
  InvitePort-->>Service: StoredInvitation or undefined
  alt Success
    Service->>MemberPort: addMembership(userId, workspaceId, role)
    Service-->>Client: ok
  else Failure
    Service-->>Client: { ok: false }
  end
```

**Diagram sources**
- [invitations.ts:140-190](file://apps/api/src/invitations.ts#L140-L190)
- [postgres-invitations.ts:120-180](file://apps/api/src/adapters/postgres-invitations.ts#L120-L180)
- [memory-invitations.ts:40-100](file://apps/api/src/adapters/memory-invitations.ts#L40-L100)

**Section sources**
- [0002_repository_invitations_audit.sql:17-32](file://packages/db/migrations/0002_repository_invitations_audit.sql#L17-L32)
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [memory-invitations.ts:1-161](file://apps/api/src/adapters/memory-invitations.ts#L1-L161)

### PostgreSQL Persistence Abstraction
The PostgreSQL adapter enforces tenant isolation through transaction-local session settings:

| Setting | Purpose | Policy |
|---|---|---|
| `codehaven.workspace_id` | Tenant boundary | Policies on `memberships`, `invitations`, `repository_links`, `audit_events`, and many other tables |
| `codehaven.user_id` | Pre-membership self-read | Allows listing workspaces across tenants |
| `codehaven.invitation_token_hash` | Narrow invitation access | Allows preview and atomic accept before membership exists |

```mermaid
flowchart TD
  Call["Adapter method"] --> NeedsContext{"Needs RLS context?"}
  NeedsContext -->|No| Tx["inTransaction()"]
  NeedsContext -->|Yes| SetSetting["withSetting(setting, value)"]
  SetSetting --> Begin["begin"]
  Begin --> Config["set_config(setting, value, true)"]
  Config --> Run["run(client)"]
  Run --> Commit{"Success?"}
  Commit -->|Yes| CommitTx["commit"]
  Commit -->|No| Rollback["rollback"]
  Tx --> Begin
```

**Diagram sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)

**Section sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)

### Memory Adapter Implementation
The memory adapters mirror the PostgreSQL behavior using JavaScript maps and arrays:

| Adapter | Primary structure | Concurrency model |
|---|---|---|
| Workspace port | `Map<string, StoredWorkspace>` | Synchronous single-threaded |
| Invitation port | `Map<string, StoredInvitation>` | Synchronous single-threaded |
| Membership write port | Shared `Map<string, StoredMembership>` | Synchronous single-threaded |
| Audit port | `StoredAuditEvent[]` | Append-only array |
| Repository link port | `Map<string, StoredRepositoryLink>` | One entry per workspace |

The memory acceptance path deliberately performs all checks and mutation synchronously without `await`, making it the exact concurrency twin of the PostgreSQL single-statement guard.

**Section sources**
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [memory-invitations.ts:1-161](file://apps/api/src/adapters/memory-invitations.ts#L1-L161)

### Audit Logging
Audit events are append-only records describing access-affecting decisions. They include:

- `eventId`
- `workspaceId`
- `actorUserId`
- `action`
- `targetType`
- Optional `targetId`
- `metadata`
- `createdAt`

Audited actions relevant to workspace management include:

- `workspace.create`
- `invite.create`
- `invite.accept`
- `invite.revoke`
- `member.add`
- `member.remove`

The audit recorder normalizes input, stamps timestamps and event IDs, and delegates to `AuditPort.recordAuditEvent`. Metadata intentionally avoids tokens, token hashes, and credential-bearing URLs.

**Section sources**
- [0002_repository_invitations_audit.sql:33-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L33-L49)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [postgres-invitations.ts:240-333](file://apps/api/src/adapters/postgres-invitations.ts#L240-L333)
- [memory-invitations.ts:140-161](file://apps/api/src/adapters/memory-invitations.ts#L140-L161)

## Dependency Analysis
The main dependency relationships are:

```mermaid
graph LR
  Actions["actions.ts"] --> Authorize["authorize.ts"]
  Authorize --> Ports["ports.ts"]
  Invitations["invitations.ts"] --> Ports
  Invitations --> Audit["audit.ts"]
  PGInvitations["postgres-invitations.ts"] --> Context["postgres-context.ts"]
  PGWorkspaces["postgres-workspaces.ts"] --> Context
  PGWorkspaces --> Ports
  MemWorkspaces["memory-workspaces.ts"] --> Ports
  MemInvitations["memory-invitations.ts"] --> Ports
```

**Diagram sources**
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [memory-invitations.ts:1-161](file://apps/api/src/adapters/memory-invitations.ts#L1-L161)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

### Coupling and Cohesion
- **High cohesion**: Each adapter file owns one logical area — workspaces, invitations, or shared PostgreSQL context.
- **Low coupling to storage**: Services depend on ports, not directly on PostgreSQL.
- **Centralized authorization**: The action matrix and decision function live in `collaboration-domain`, keeping permissions out of adapter SQL.
- **Clear separation of concerns**: Schema migrations own database constraints; adapters own queries; services own business rules.

### External Dependencies
- PostgreSQL connection pool for the production adapter.
- Node.js `crypto` module for token generation, hashing, and audit event IDs.
- TypeScript types from `@codehaven/contracts` for identifiers and roles.

**Section sources**
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)

## Performance Considerations
Several design choices improve performance and correctness for large workspaces:

1. **Indexes**
   - `users_email_lower_key` supports normalized email lookups.
   - `devices_user_id_idx` supports device queries.
   - `workspaces_owner_user_id_idx` supports owner-based queries.
   - `memberships_user_id_idx` supports user-centric membership queries.
   - `invitations_workspace_id_idx` supports workspace-scoped invitation lists.
   - `invitations_created_by_idx` supports creator-based queries.
   - `audit_events_workspace_created_at_idx` supports workspace-scoped audit scans.

2. **Tenant isolation via RLS**
   - Row-level security prevents accidental cross-tenant reads even if application logic forgets to filter by `workspace_id`.
   - Fail-closed behavior means missing context denies access rather than leaking data.

3. **Atomic invitation acceptance**
   - A single guarded `update` avoids race conditions where two concurrent accepts burn more than one use.

4. **Deterministic ordering**
   - Workspace lists are sorted by workspace ID in both PostgreSQL and memory adapters, reducing client diff churn and test nondeterminism.

5. **Soft deletes instead of hard deletes**
   - `removed_at` and `revoked_at` preserve history and enable idempotent operations without complex conflict resolution.

6. **Append-only audit events**
   - No `updated_at`, no UPDATE or DELETE policy, and JSONB metadata bound safely reduce audit trail rewrite risk.

7. **Pre-membership lookup optimization**
   - Narrow policies for `codehaven.user_id` and `codehaven.invitation_token_hash` avoid expensive broad exemptions while still supporting bootstrap flows.

**Section sources**
- [0001_identity_workspace.sql:10-54](file://packages/db/migrations/0001_identity_workspace.sql#L10-L54)
- [0002_repository_invitations_audit.sql:1-49](file://packages/db/migrations/0002_repository_invitations_audit.sql#L1-L49)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [postgres-workspaces.ts:40-97](file://apps/api/src/adapters/postgres-workspaces.ts#L40-L97)
- [memory-workspaces.ts:20-69](file://apps/api/src/adapters/memory-workspaces.ts#L20-L69)
- [postgres-invitations.ts:120-180](file://apps/api/src/adapters/postgres-invitations.ts#L120-L180)

## Troubleshooting Guide

### Common Issues

| Symptom | Likely cause | Resolution |
|---|---|---|
| A workspace list returns empty for an authenticated user | Missing `codehaven.user_id` context for the workspace list query | Ensure `listWorkspacesForUser` runs through `asUser(pool, userId, ...)` |
| An invitation preview returns nothing | Token hash does not match, or invitation is revoked/expired/exhausted | Verify token, expiration, revocation, and usage count |
| An invitation accept succeeds twice | Acceptance was split into separate read and write steps | Use the adapter’s atomic `acceptInvitation`, which guards in one statement |
| A removed member can still act | Membership removal did not clear the effective role or the device binding was not refreshed | Check `removeMembership`, device binding, and sign-in membership lookup |
| Cross-tenant data appears | Adapter forgot to run under `inWorkspace(pool, workspaceId, ...)` | Every workspace-scoped write should go through `inWorkspace` |
| Audit events cannot be rewritten | Expected behavior under forced RLS | Confirm INSERT-only usage; do not add UPDATE/DELETE policies |
| Invitation revoke appears successful but changes nothing | Invitation belongs to another workspace or is already revoked | Confirm workspace ownership and `revoked_at` state |

### Multi-Tenant Isolation Checklist
- Every workspace-scoped query includes `workspace_id`.
- Every workspace-scoped write runs through `inWorkspace`.
- The workspace list query runs through `asUser` with `memberships_self_read`.
- Invitation preview and accept run through `withInvitationToken`.
- Authentication-path tables (`users`, `devices`, credentials) remain unpoliced because they are accessed before a workspace is known.
- No new bypass-RLS roles were introduced unless explicitly reviewed.

### Workspace Lifecycle Events
| Event | When it occurs | What happens |
|---|---|---|
| Workspace created | Bootstrap or creation route | Insert into `workspaces`; audit `workspace.create` |
| Membership added | Invitation accepted or admin adds member | Upsert membership; audit `member.add` |
| Membership removed | Admin removes member | Set `removed_at`; audit `member.remove` |
| Invitation created | Owner generates invite | Save hashed invitation; audit `invite.create` |
| Invitation previewed | Invitee views invite metadata | Read invitation by token hash; no audit required |
| Invitation accepted | Invitee accepts token | Atomic accept; add membership; audit `invite.accept` |
| Invitation revoked | Owner revokes invite | Set `revoked_at`; audit `invite.revoke` |
| Workspace archived | Owner updates workspace | Set `archived_at`; handled by workspace update layer |

**Section sources**
- [postgres-context.ts:30-115](file://apps/api/src/adapters/postgres-context.ts#L30-L115)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [postgres-invitations.ts:1-333](file://apps/api/src/adapters/postgres-invitations.ts#L1-L333)
- [invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)

## Conclusion
The workspace management subsystem combines a strict relational schema, a clean port-and-adapter abstraction, and explicit authorization logic. Its strongest properties are:

- **Multi-tenant isolation** through PostgreSQL row-level security and transaction-local session settings.
- **Explicit roles and actions** defined centrally, so permissions are auditable and testable.
- **Safe invitation handling** where raw tokens are never persisted and acceptance is atomic.
- **Append-only audit trails** recording access-affecting decisions without exposing secrets.
- **Consistent persistence abstractions** allowing PostgreSQL and memory implementations to be tested against the same contracts.

For future work, the most important boundary to watch is authorization enforcement beyond tenant isolation: the database currently isolates tenants, while the API enforces the role/action matrix. New workspace operations should extend both the action matrix and the corresponding persistence adapters consistently.