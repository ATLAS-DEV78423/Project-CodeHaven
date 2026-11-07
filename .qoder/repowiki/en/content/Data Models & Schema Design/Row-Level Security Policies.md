# Row-Level Security Policies

<cite>
**Referenced Files in This Document**   
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0007_pre_membership_lookup.sql](file://packages/db/migrations/0007_pre_membership_lookup.sql)
- [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [ADR-0002-pre-membership-lookup-under-rls.md](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md)
- [postgres-context.ts](file://apps/api/src/adapters/postgres-context.ts)
- [postgres.ts](file://apps/api/src/adapters/postgres.ts)
- [policies.test.ts](file://packages/db/test/policies.test.ts)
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
This document explains CodeHaven’s tenant isolation model through PostgreSQL row-level security (RLS). The system separates tenants by workspace: every request that accesses workspace-scoped data must carry a transaction-local `codehaven.workspace_id` setting, and the database policies enforce that rows from other workspaces are neither visible nor writable. Authentication-path tables are deliberately excluded because sign-in occurs before any workspace is known. Two bootstrap exemptions allow pre-membership flows to read only the exact rows they need without exposing an entire workspace.

The security boundary lives at two layers:
- Application-layer authorization decides whether a user may perform a role-specific action inside a workspace.
- Database-layer RLS enforces the hard tenant boundary: even if application logic fails, a connection with one workspace context cannot see or mutate another workspace’s rows.

## Project Structure
RLS policy definitions live in database migrations under `packages/db/migrations`. The API adapter layer sets the required session settings so those policies can evaluate them. Tests assert both the effective schema state and runtime behavior against a real Postgres instance.

```mermaid
graph TB
  subgraph "API Layer"
    Context["postgres-context.ts<br/>Sets codehaven.* GUCs"]
    Ports["postgres.ts<br/>Composes ports"]
  end

  subgraph "Database Schema"
    PolicyMigration["0005_row_level_security.sql<br/>Initial RLS policies"]
    BootstrapPolicy["0007_pre_membership_lookup.sql<br/>Pre-membership exemptions"]
    NullSafety["0008_context_setting_null_safety.sql<br/>Null-safe casts"]
    ControlPlane["0010_durable_control_plane.sql<br/>Control-plane tables + RLS"]
    Comments["0011_comments.sql<br/>Comments table + RLS"]
    Presence["0012_presence.sql<br/>Presence leases + RLS"]
  end

  subgraph "Tests"
    PolicyTest["policies.test.ts<br/>Effective-policy assertions"]
  end

  Context --> PolicyMigration
  Context --> BootstrapPolicy
  Context --> NullSafety
  Ports --> Context
  PolicyMigration --> PolicyTest
  BootstrapPolicy --> PolicyTest
  NullSafety --> PolicyTest
  ControlPlane --> PolicyTest
  Comments --> PolicyTest
  Presence --> PolicyTest
```

**Diagram sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [postgres.ts:1-60](file://apps/api/src/adapters/postgres.ts#L1-L60)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [0010_durable_control_plane.sql:265-322](file://packages/db/migrations/0010_durable_control_plane.sql#L265-L322)
- [0011_comments.sql:109-119](file://packages/db/migrations/0011_comments.sql#L109-L119)
- [0012_presence.sql:65-74](file://packages/db/migrations/0012_presence.sql#L65-L74)
- [policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)

**Section sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [postgres.ts:1-60](file://apps/api/src/adapters/postgres.ts#L1-L60)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)

## Core Components
The tenant isolation model has four core pieces:

| Component | Responsibility | Key files |
|---|---|---|
| Workspace context setting | Carries the authenticated user and target workspace as transaction-local Postgres settings | [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115) |
| Tenant-boundary policies | Enforce that workspace-scoped data is only visible to the matching workspace | [0005_row_level_security.sql:62-102](file://packages/db/migrations/0005_row_level_security.sql#L62-L102), [0010_durable_control_plane.sql:265-322](file://packages/db/migrations/0010_durable_control_plane.sql#L265-L322), [0011_comments.sql:109-119](file://packages/db/migrations/0011_comments.sql#L109-L119), [0012_presence.sql:65-74](file://packages/db/migrations/0012_presence.sql#L65-L74) |
| Pre-membership exemptions | Allow authentication and invitation flows to run before a workspace is known | [0007_pre_membership_lookup.sql:57-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L57-L79) |
| Null-safe policy predicates | Prevent empty-string GUC placeholders from raising instead of failing closed | [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87) |

The fail-closed property is central: a connection that forgets its workspace context matches zero rows rather than accidentally granting access. The same applies to a pooled connection whose previous transaction left an empty-string placeholder; migration 0008 ensures that condition also results in denial.

**Section sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)

## Architecture Overview
The following sequence shows how an authenticated API request becomes a workspace-scoped database operation under RLS.

```mermaid
sequenceDiagram
  participant Client as "API Client"
  participant Server as "API Route Handler"
  participant Port as "Postgres Port Adapter"
  participant Context as "postgres-context.ts"
  participant DB as "PostgreSQL with RLS"

  Client->>Server: "Authenticated HTTP request"
  Server->>Port: "Call workspace-scoped port method"
  Port->>Context: "inWorkspace(workspaceId, run)"
  Context->>DB: "BEGIN"
  Context->>DB: "SET LOCAL codehaven.workspace_id = ?"
  Context->>DB: "Execute tenant-scoped query"
  DB-->>Context: "Rows filtered by workspace_id policy"
  Context->>DB: "COMMIT"
  Context-->>Port: "Result"
  Port-->>Server: "Typed domain result"
  Server-->>Client: "Response"

  Note over DB: "Policies compare workspace_id<br/>with nullif(current_setting('codehaven.workspace_id'), '')::uuid"
```

**Diagram sources**
- [postgres-context.ts:30-115](file://apps/api/src/adapters/postgres-context.ts#L30-L115)
- [0008_context_setting_null_safety.sql:43-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L43-L87)

For pre-membership operations such as listing a user’s workspaces or accepting an invitation, the flow uses different narrow contexts instead of `codehaven.workspace_id`:

```mermaid
sequenceDiagram
  participant Client as "API Client"
  participant Server as "API Route Handler"
  participant Context as "postgres-context.ts"
  participant DB as "PostgreSQL with RLS"

  Client->>Server: "GET /workspaces"
  Server->>Context: "asUser(userId, run)"
  Context->>DB: "BEGIN"
  Context->>DB: "SET LOCAL codehaven.user_id = ?"
  Context->>DB: "Query memberships under self-read exemption"
  DB-->>Context: "Caller's own membership rows"
  Context->>DB: "COMMIT"

  Client->>Server: "POST invitations/:tokenHash/accept"
  Server->>Context: "withInvitationToken(tokenHash, run)"
  Context->>DB: "BEGIN"
  Context->>DB: "SET LOCAL codehaven.invitation_token_hash = ?"
  Context->>DB: "Preview or accept one invitation row"
  DB-->>Context: "Allowed token-keyed result"
  Context->>DB: "COMMIT"
```

**Diagram sources**
- [postgres-context.ts:70-115](file://apps/api/src/adapters/postgres-context.ts#L70-L115)
- [0007_pre_membership_lookup.sql:57-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L57-L79)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

## Detailed Component Analysis

### Authentication Context Propagation
The adapter defines three explicit context-setting helpers:

| Helper | Setting | Purpose | When used |
|---|---|---|---|
| `inWorkspace` | `codehaven.workspace_id` | Enforces the tenant boundary for normal workspace-scoped operations | Every workspace-scoped port call |
| `asUser` | `codehaven.user_id` | Allows a caller to read only their own membership rows | Listing workspaces, device lookups joined with memberships |
| `withInvitationToken` | `codehaven.invitation_token_hash` | Allows previewing or atomically accepting one invitation | Invitation flows before membership exists |

The helper wraps each statement in a single transaction on one pooled client, preventing setting leakage across connections. If the wrapped function throws, the transaction rolls back and the connection is released.

```mermaid
flowchart TD
  Start(["withSetting(pool, setting, value, run)"]) --> Connect["pool.connect()"]
  Connect --> Begin["BEGIN"]
  Begin --> SetConfig["set_config(setting, value, true)"]
  SetConfig --> Run["run(client)"]
  Run --> Commit{"Success?"}
  Commit -->|Yes| CommitTx["COMMIT"]
  Commit -->|No| Rollback["ROLLBACK"]
  CommitTx --> Release["release()"]
  Rollback --> Release
  Release --> End(["Return or rethrow"])
```

**Diagram sources**
- [postgres-context.ts:30-115](file://apps/api/src/adapters/postgres-context.ts#L30-L115)

**Section sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [postgres.ts:1-60](file://apps/api/src/adapters/postgres.ts#L1-L60)

### Tenant-Boundary Policies
Every workspace-scoped table enables and forces RLS. `enable row level security` applies policies to ordinary roles; `force row level security` extends them to the table owner, which is the role the API uses. Without `force`, these policies would be inert in production.

The standard tenant policy shape is:

| Table | Policy name | Command set | Access rule |
|---|---|---|---|
| `memberships` | `memberships_workspace_isolation` | All | Read and write only rows whose `workspace_id` equals the current workspace context |
| `invitations` | `invitations_workspace_isolation` | All | Same tenant boundary |
| `repository_links` | `repository_links_workspace_isolation` | All | Same tenant boundary |
| `sessions` | `sessions_workspace_isolation` | All | Durable control plane |
| `session_participants` | `session_participants_workspace_isolation` | All | Durable control plane |
| `lanes` | `lanes_workspace_isolation` | All | Durable control plane |
| `plan_steps` | `plan_steps_workspace_isolation` | All | Durable control plane |
| `step_dependencies` | `step_dependencies_workspace_isolation` | All | Durable control plane |
| `outbox_events` | `outbox_events_workspace_isolation` | All | Durable control plane |
| `comments` | `comments_workspace_isolation` | All | Comments are mutable but not deletable through routes |
| `presence` | `presence_workspace_isolation` | All | Presence leases |
| `memory_items` | `memory_items_workspace_isolation` | All | Memory fabric items |
| `memory_anchors` | `memory_anchors_workspace_isolation` | All | Memory anchors |
| `snapshots` | `snapshots_workspace_read` / `_append` / `_transition` | Select, insert, update | Published snapshots |

These policies use both `using` and `with check` clauses, so they filter reads and refuse writes that would place a row into another workspace.

**Section sources**
- [0005_row_level_security.sql:62-102](file://packages/db/migrations/0005_row_level_security.sql#L62-L102)
- [0010_durable_control_plane.sql:265-322](file://packages/db/migrations/0010_durable_control_plane.sql#L265-L322)
- [0011_comments.sql:109-119](file://packages/db/migrations/0011_comments.sql#L109-L119)
- [0012_presence.sql:65-74](file://packages/db/migrations/0012_presence.sql#L65-L74)
- [policies.test.ts:300-420](file://packages/db/test/policies.test.ts#L300-L420)

### Append-Only Audit and Event Tables
Some tables are append-only by design and receive one policy per permitted command rather than a broad `for all` policy:

| Table | Allowed commands | Rationale |
|---|---:|---|
| `audit_events` | Select, Insert | An audit trail must not be rewritable or erasable through the application connection |
| `activity_events` | Select, Insert | Reconnecting clients replay this log; rewriting it changes what peers have been told |
| `memory_events` | Select, Insert | A rewritten memory log is not a log |
| `lane_events` | Select, Insert | Durable lane log follows the same append-only shape |
| `snapshots` | Select, Insert, Update | Update is restricted to a documented state transition policy rather than general mutation |

A missing update or delete policy means those commands affect zero rows through the application’s connection.

**Section sources**
- [0005_row_level_security.sql:88-102](file://packages/db/migrations/0005_row_level_security.sql#L88-L102)
- [0010_durable_control_plane.sql:305-322](file://packages/db/migrations/0010_durable_control_plane.sql#L305-L322)
- [policies.test.ts:420-500](file://packages/db/test/policies.test.ts#L420-L500)

### Pre-Membership Exemptions
Three narrow policies bypass the workspace context requirement for bootstrap flows:

| Policy | Table | Command | Predicate | Security meaning |
|---|---|---|---|---|
| `memberships_self_read` | `memberships` | Select | `user_id = nullif(current_setting('codehaven.user_id', true), '')::uuid` | A caller can discover which workspaces they belong to |
| `invitations_token_read` | `invitations` | Select | `token_hash = current_setting('codehaven.invitation_token_hash', true)` | Invite preview identifies exactly one invitation |
| `invitations_token_accept` | `invitations` | Update | Same predicate in `using` and `with check` | Atomic acceptance cannot move or rename the invitation |

These exemptions are intentionally small. They do not grant access to an entire workspace, and no new deployment privilege is introduced.

```mermaid
flowchart TD
  NoContext["Connection has no codehaven.workspace_id"] --> DenyTenant["Tenant-boundary policies match zero rows"]
  HasUserId["codehaven.user_id set"] --> SelfMembership["Can select own membership rows"]
  HasToken["codehaven.invitation_token_hash set"] --> TokenRead["Can preview one invitation"]
  HasToken --> TokenAccept["Can accept one invitation"]
  SelfMembership --> WorkspaceList["Build list of workspaces"]
  TokenRead --> WorkspaceKnown["Learn target workspace"]
  WorkspaceKnown --> NormalFlow["Switch to workspace context for later steps"]
  TokenAccept --> MembershipCreated["Invitee becomes member"]
```

**Diagram sources**
- [0007_pre_membership_lookup.sql:57-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L57-L79)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

**Section sources**
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

### Tables Deliberately Without RLS Policies
The following tables must never carry a workspace-scoped RLS policy:

| Table | Reason |
|---|---|
| `users` | Authentication path: sign-in resolves accounts before any workspace exists |
| `devices` | Authentication path: lookup by access-token hash occurs before workspace selection |
| `account_credentials` | Authentication path: credential verification runs before a workspace is known |
| `email_challenges` | Authentication path: challenge creation and validation occur before workspace context |
| `workspaces` | Correctly gating it requires checking membership, which itself is policed; that creates infinite recursion unless a separate `BYPASSRLS` identity is introduced |

The exclusion is actively enforced by tests. Adding a policy to any of these tables would be a silent outage risk.

**Section sources**
- [0005_row_level_security.sql:24-60](file://packages/db/migrations/0005_row_level_security.sql#L24-L60)
- [ADR-0002-pre-membership-lookup-under-rls.md:20-44](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L20-L44)
- [policies.test.ts:130-200](file://packages/db/test/policies.test.ts#L130-L200)

### Null-Safe Context Casts
A subtle Postgres behavior motivated migration 0008: transaction-local custom GUCs reset to an empty string after commit on a reused backend. A bare cast of an empty string to UUID raises error `22P02`, which is an exception rather than a denial. Migration 0008 replaces every UUID-context cast with `nullif(current_setting(...), '')::uuid`, restoring the intended fail-closed behavior.

```mermaid
flowchart TD
  FirstTx["First transaction sets codehaven.workspace_id"] --> CommitTx["Commit"]
  CommitTx --> Reset["Placeholder resets to ''"]
  Reset --> SecondTx["Second transaction does NOT set workspace_id"]
  SecondTx --> OldCast{"Bare ::uuid cast?"}
  OldCast -->|Yes| Error["ERROR 22P02 — query errors instead of denying"]
  OldCast -->|No| NullCheck["nullif('', '') = NULL"]
  NullCheck --> Filter["NULL comparison filters zero rows"]
  Filter --> FailClosed["Fail-closed: denied access"]
```

**Diagram sources**
- [0008_context_setting_null_safety.sql:1-42](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L42)
- [0008_context_setting_null_safety.sql:43-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L43-L87)

**Section sources**
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)

### Integration With Application Authorization
RLS is not a replacement for application-level authorization. It is the hard boundary between tenants. Role-based permissions—such as whether a viewer may edit a plan step—are still decided in the API. For example, the durable control plane records `joined_as_role` as historical context, while active authorization is resolved against current membership.

```mermaid
flowchart TD
  Request["API request"] --> Auth["Authenticate user"]
  Auth --> AppAuth["Application authorization:<br/>role/action matrix"]
  AppAuth -->|Denied| Reject["Reject request before database"]
  AppAuth -->|Allowed| DbOp["Execute workspace-scoped database operation"]
  DbOp --> RLS["RLS evaluates workspace context"]
  RLS -->|Wrong workspace| Deny["insufficient_privilege"]
  RLS -->|Correct workspace| Result["Return data"]
```

**Diagram sources**
- [0010_durable_control_plane.sql:120-160](file://packages/db/migrations/0010_durable_control_plane.sql#L120-L160)
- [postgres-context.ts:1-29](file://apps/api/src/adapters/postgres-context.ts#L1-L29)

**Section sources**
- [0010_durable_control_plane.sql:120-160](file://packages/db/migrations/0010_durable_control_plane.sql#L120-L160)
- [postgres-context.ts:1-29](file://apps/api/src/adapters/postgres-context.ts#L1-L29)

## Dependency Analysis
RLS depends on a strict contract between the API adapter and the database schema:

```mermaid
graph LR
  Adapter["postgres-context.ts"] --> Settings["Transaction-local GUCs"]
  Settings --> PolicyEval["PostgreSQL policy evaluation"]
  PolicyEval --> Rows["Filtered rows"]

  Subgraph "Schema evolution"
    M0005["0005_row_level_security.sql"]
    M0007["0007_pre_membership_lookup.sql"]
    M0008["0008_context_setting_null_safety.sql"]
    M0010["0010_durable_control_plane.sql"]
    M0011["0011_comments.sql"]
    M0012["0012_presence.sql"]
  end

  M0005 --> PolicyEval
  M0007 --> PolicyEval
  M0008 --> PolicyEval
  M0010 --> PolicyEval
  M0011 --> PolicyEval
  M0012 --> PolicyEval

  Tests["policies.test.ts"] --> EffectiveSchema["Effective policy state"]
  EffectiveSchema --> PolicyEval
```

**Diagram sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0007_pre_membership_lookup.sql:1-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L1-L79)
- [0008_context_setting_null_safety.sql:1-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L87)
- [0010_durable_control_plane.sql:265-322](file://packages/db/migrations/0010_durable_control_plane.sql#L265-L322)
- [0011_comments.sql:109-119](file://packages/db/migrations/0011_comments.sql#L109-L119)
- [0012_presence.sql:65-74](file://packages/db/migrations/0012_presence.sql#L65-L74)
- [policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)

Key dependency relationships:
- The adapter is the only place where context settings are constructed, keeping the names out of caller input.
- Migrations define the effective policy surface; tests replay them to assert the final schema state.
- Bootstrap exemptions depend on the narrowest possible predicate; widening them increases the trust surface.
- Append-only policies depend on missing update/delete policies, not just comments.

**Section sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)

## Performance Considerations
- **Policy predicate cost**: Each row access evaluates the workspace predicate. Because the predicate compares `workspace_id` with a constant derived from the current setting, index usage remains straightforward.
- **Pre-membership exemptions**: The self-read and token-hash exemptions add extra predicates but are scoped to single-row or single-user lookups.
- **Append-only tables**: Using one policy per command avoids granting unintended update or delete paths without adding expensive conditional logic.
- **Connection pooling**: The null-safe cast prevents every pooled connection from throwing after its first workspace-scoped transaction.
- **Join boundaries**: Some adapters intentionally split joins across statements when RLS makes a single join unsafe, trading one round trip for correctness.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: Queries raise `22P02 invalid input syntax for type uuid`
**Cause**: A policy casts `current_setting('codehaven.workspace_id', true)` directly to UUID. On a pooled connection, the placeholder is reset to an empty string after commit, and casting `''` to UUID raises an error.

**Resolution**: Use `nullif(current_setting('codehaven.workspace_id', true), '')::uuid`. Migration 0008 recreates the affected policies with this form.

**Section sources**
- [0008_context_setting_null_safety.sql:1-42](file://packages/db/migrations/0008_context_setting_null_safety.sql#L1-L42)
- [0008_context_setting_null_safety.sql:43-87](file://packages/db/migrations/0008_context_setting_null_safety.sql#L43-L87)

### Symptom: Sign-in returns no users or devices
**Cause**: A workspace-scoped RLS policy was added to an authentication-path table. Before sign-in completes, `codehaven.workspace_id` is unset, so the policy matches zero rows.

**Resolution**: Do not enable RLS or create policies on `users`, `devices`, `account_credentials`, `email_challenges`, or `workspaces`.

**Section sources**
- [0005_row_level_security.sql:24-60](file://packages/db/migrations/0005_row_level_security.sql#L24-L60)
- [policies.test.ts:130-200](file://packages/db/test/policies.test.ts#L130-L200)

### Symptom: Listing workspaces returns empty
**Cause**: The workspace list spans multiple workspaces, so it cannot use `codehaven.workspace_id`. It must run under `codehaven.user_id` and rely on `memberships_self_read`.

**Resolution**: Wrap the query with `asUser(userId, ...)`, not `inWorkspace(...)`.

**Section sources**
- [0007_pre_membership_lookup.sql:57-64](file://packages/db/migrations/0007_pre_membership_lookup.sql#L57-L64)
- [postgres-context.ts:80-90](file://apps/api/src/adapters/postgres-context.ts#L80-L90)

### Symptom: Invitation accept works in one transaction but fails afterward
**Cause**: Accepting an invitation requires `codehaven.invitation_token_hash`. If the preview and accept steps run in separate transactions or on different connections, the setting does not propagate.

**Resolution**: Ensure the invitation flow executes the preview and atomic accept through `withInvitationToken`, within a single transactional boundary where needed.

**Section sources**
- [0007_pre_membership_lookup.sql:66-79](file://packages/db/migrations/0007_pre_membership_lookup.sql#L66-L79)
- [postgres-context.ts:92-115](file://apps/api/src/adapters/postgres-context.ts#L92-L115)

### Symptom: Audit or activity events appear rewritable
**Cause**: A policy grants update or delete implicitly, usually through `for all`.

**Resolution**: Replace broad policies with explicit per-command policies allowing only select and insert for append-only logs.

**Section sources**
- [0005_row_level_security.sql:88-102](file://packages/db/migrations/0005_row_level_security.sql#L88-L102)
- [policies.test.ts:420-500](file://packages/db/test/policies.test.ts#L420-L500)

### Symptom: CI passes but production leaks rows
**Cause**: CI may run as a superuser or with `BYPASSRLS`, which ignores RLS even when `force row level security` is enabled.

**Resolution**: Run policy integration tests with a non-superuser role that owns nothing. The live policy test constructs such a role and verifies cross-workspace isolation.

**Section sources**
- [ADR-0002-pre-membership-lookup-under-rls.md:90-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L90-L114)
- [policies.test.ts:500-594](file://packages/db/test/policies.test.ts#L500-L594)

## Conclusion
CodeHaven’s tenant isolation model places the strongest guarantee at the database layer: workspace-scoped queries executed through the API adapter can only see and mutate rows belonging to the requested workspace. Authentication-path tables remain outside RLS so sign-in can run before a workspace is known. Pre-membership exemptions are narrowly scoped to either the caller’s own membership rows or exactly one invitation identified by a cryptographic token. Migration 0008 ensures pooled connections fail closed even when a previously used setting placeholder resets to an empty string.

The model is most secure when:
- Every workspace-scoped database call goes through `inWorkspace`.
- Bootstrap flows use `asUser` or `withInvitationToken` instead of introducing a workspace context prematurely.
- New tables are explicitly classified as policy-bearing or excluded.
- Append-only tables deny update and delete by omitting those policies.
- CI tests run under a non-superuser role that actually exercises RLS.

[No sources needed since this section summarizes without analyzing specific files]