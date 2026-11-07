# Account Handling

<cite>
**Referenced Files in This Document**
- [account.ts](file://apps/desktop-extension/src/shell/account.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [identity.ts](file://apps/api/src/identity.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0003_device_tokens.sql](file://packages/db/migrations/0003_device_tokens.sql)
- [0004_credentials_and_challenges.sql](file://packages/db/migrations/0004_credentials_and_challenges.sql)
- [0006_account_and_session_shape.sql](file://packages/db/migrations/0006_account_and_session_shape.sql)
- [account.test.ts](file://apps/desktop-extension/test/account.test.ts)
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
This document explains the account management functionality that supports multiple users, multiple workspaces, and session-scoped collaboration. It focuses on how a device discovers accounts, authenticates, binds itself to one workspace at a time, switches contexts, and participates in collaborative sessions with role-based access control.

At a high level:
- A **user** is a platform identity.
- A **workspace** is a tenant boundary for membership, sessions, lanes, and shared resources.
- A **device** is an authenticated session tied to a user and optionally bound to a workspace.
- An **account** in the desktop extension represents the signed-in state, stored credentials, selected workspace, and current access.
- A **session** is a collaborative context inside a workspace, with participants whose permissions are derived from their workspace membership.

The design keeps authentication separate from authorization: signing in proves who the caller is, while authorization checks what they can do in a particular workspace.

## Project Structure
Account handling spans two main layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Desktop extension client | Stores credentials, drives sign-in, refresh, workspace selection, and UI state transitions | `apps/desktop-extension/src/shell/account.ts`, `apps/desktop-extension/src/session/api-client.ts` |
| API server | Validates configuration, stores devices and memberships, issues scoped tokens, and authorizes session operations | `apps/api/src/identity.ts`, `apps/api/src/ports.ts`, `apps/api/src/collaboration-sessions.ts` |
| Shared contracts | Defines roles, IDs, schemas, and cross-process types | `packages/contracts/src/schemas.ts`, `packages/contracts/src/index.ts` |
| Database migrations | Defines persistent entities: users, devices, workspaces, memberships, credentials | `packages/db/migrations/0001_identity_workspace.sql`, `0003_device_tokens.sql`, `0004_credentials_and_challenges.sql`, `0006_account_and_session_shape.sql` |

```mermaid
graph TB
    Client["Desktop Extension<br/>Account + API Client"] --> Server["API Server<br/>Identity + Authorization"]
    Server --> DB["Database<br/>Users / Devices / Workspaces / Memberships"]
    Client --> WorkspaceUI["Workspace Switcher<br/>and Session Context"]
    Client --> ControlPlane["Control Plane Reader"]
```

**Diagram sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)

**Section sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Core Components

### Account State Machine
The desktop extension account manages four meaningful surface states:

| State | Meaning | Next actions |
|---|---|---|
| `signed-out` | No usable local credential or credential was cleared | Sign in |
| `signed-in` | Valid device session exists; may or may not be bound to a workspace | Select workspace, load control plane, continue working |
| `loaded` | Signed-in and control-plane snapshot successfully read | Render workspace-scoped UI |
| `unreachable` | Credential is valid but the control plane did not respond | Retry later without clearing credentials |

A failed refresh is treated as a sign-out because a dead token should not keep the editor pretending it has a working session. A network failure after successful sign-in does not clear credentials; it only marks the connection as not live.

```mermaid
stateDiagram-v2
    [*] --> SignedOut
    SignedOut --> SignedIn : "signIn succeeds"
    SignedIn --> Loaded : "control plane responds"
    SignedIn --> Unreachable : "control plane unavailable"
    SignedIn --> SignedOut : "refresh fails"
    Loaded --> Unreachable : "control plane becomes unavailable"
    Unreachable --> SignedIn : "retry succeeds"
    SignedIn --> SignedOut : "signOut"
```

**Diagram sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)

**Section sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)

### Device Sessions and Tokens
A device session carries:
- `deviceId`: the device identity.
- `userId`: the platform user.
- `workspaceId` and `role`: initially `null` for a user-scoped device; populated when the user selects a workspace.
- `accessToken` and `refreshToken`: hashed and stored by the server; sent over the wire as opaque bearer values.
- Expiration timestamps for both tokens.

The database enforces uniqueness on access and refresh token hashes so that a refresh token cannot mint more than one valid pair concurrently. Rotation uses compare-and-swap semantics: if another process already rotated the refresh hash, the operation fails.

```mermaid
classDiagram
    class StoredDevice {
        +string deviceId
        +string userId
        +string workspaceId
        +string role
        +string tokenHash
        +string refreshHash
        +string accessExpiresAt
        +string refreshExpiresAt
        +string revokedAt
        +string removedAt
    }

    class StoredMembership {
        +string userId
        +string workspaceId
        +string role
        +string removedAt
    }

    class StoredUser {
        +string userId
        +string displayName
        +string createdAt
    }

    StoredDevice --> StoredUser : "belongs to"
    StoredMembership --> StoredUser : "links"
    StoredMembership --> StoredDevice : "authorizes scope"
```

**Diagram sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

### Workspace Roles
Roles are validated centrally and used both in the client contract and the database:

| Role | Intended meaning | Typical capability |
|---|---|---|
| `owner` | Workspace owner | Full control |
| `editor` | Collaborator with write-like capabilities | Create sessions, edit lanes |
| `commenter` | Can review and comment | Limited mutation |
| `viewer` | Read-only observer | Inspect shared resources |

The schema is an enum, and the API rejects unknown roles. The same enum appears in device rows and membership rows, keeping the binding consistent across authentication and authorization.

**Section sources**
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)

## Architecture Overview
The system separates three concerns:

1. **Authentication**: proving identity through email/password or OTP, issuing a device session, and refreshing short-lived tokens.
2. **Workspace binding**: associating a device with exactly one workspace and role for subsequent calls.
3. **Authorization**: checking live membership before mutating sessions, lanes, memory, or other workspace-scoped resources.

```mermaid
sequenceDiagram
    participant User as "User"
    participant Account as "Account (desktop)"
    participant Client as "ApiClient"
    participant Server as "API Server"
    participant DB as "Database"

    User->>Account: "Sign in"
    Account->>Client: "signIn(email, password)"
    Client->>Server: "POST /v1/auth/signIn"
    Server->>DB: "Verify credentials and create device"
    DB-->>Server: "Device token pair"
    Server-->>Client: "ApiSession"
    Client-->>Account: "ApiResult<ApiSession>"
    Account->>Client: "me(accessToken)"
    Client->>Server: "GET /v1/me"
    Server->>DB: "Read memberships"
    DB-->>Server: "Workspaces"
    Server-->>Client: "ApiMe"
    Client-->>Account: "Workspaces"
    Account->>Client: "selectWorkspace(accessToken, workspaceId)"
    Client->>Server: "Bind device to workspace"
    Server->>DB: "Update device binding"
    DB-->>Server: "Binding complete"
    Server-->>Client: "WorkspaceRole"
    Client-->>Account: "Bound session"
```

**Diagram sources**
- [account.ts:150-330](file://apps/desktop-extension/src/shell/account.ts#L150-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Detailed Component Analysis

### Account Discovery and Authentication Flow
The account discovery flow starts locally with stored credentials, then validates them against the server:

1. On restore, the account reads the secret store.
2. If no credential exists, the state is `signed-out`.
3. If a credential exists, it checks expiration and refresh needs.
4. If refresh is needed, it calls the server once.
5. If refresh fails, it clears the stored credential and reports `signed-out`.
6. It calls `/v1/me` to prove the server still recognizes the token and learn memberships.
7. If `/v1/me` is unauthorized or forbidden, the credential is cleared.
8. If the server is unreachable, the credential remains, but the connection is marked not live.

```mermaid
flowchart TD
    Start(["Restore account"]) --> ReadStore["Read stored credential"]
    ReadStore --> HasCredential{"Credential present?"}
    HasCredential -->|No| SignedOut["Return signed-out"]
    HasCredential -->|Yes| CheckExpiry["Check expiration and refresh need"]
    CheckExpiry --> NeedsRefresh{"Needs refresh?"}
    NeedsRefresh -->|Yes| Refresh["Call refresh(token)"]
    Refresh --> RefreshOk{"Refresh succeeded?"}
    RefreshOk -->|No| ClearAndOut["Clear credential<br/>Return signed-out"]
    RefreshOk -->|Yes| WriteBack["Write refreshed session"]
    NeedsRefresh -->|No| MeCall["Call me(accessToken)"]
    WriteBack --> MeCall
    MeCall --> MeOk{"me() succeeded?"}
    MeOk -->|Yes| SignedIn["Return signed-in"]
    MeOk -->|Unauthorized or Forbidden| ClearAuth["Clear credential<br/>Return signed-out"]
    MeOk -->|Unavailable| SignedInUnreachable["Return signed-in<br/>reachable=false"]
```

**Diagram sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)

**Section sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)

### Account Switching and Workspace Association
After sign-in, the account determines whether a workspace must be selected:

- If the user has no workspaces, the account is signed in with no workspace.
- If there is exactly one workspace, it is selected automatically.
- If there are multiple workspaces, the host presents a picker.
- The selected workspace is bound to the device through the API, updating `workspaceId` and `role`.
- The bound session is persisted so future launches start in the chosen workspace.

This means each editor instance works in one workspace at a time. Multiple editor instances could represent different workspaces for the same user, but within one instance, workspace context is isolated.

```mermaid
flowchart TD
    AfterSignIn["After signIn"] --> Me["GET /v1/me"]
    Me --> Count{"Number of workspaces"}
    Count -->|Zero| NoWorkspace["Signed in, no workspace"]
    Count -->|One| AutoSelect["Auto-select single workspace"]
    Count -->|More| Picker["Show workspace picker"]
    Picker --> Selected{"User picks workspace?"}
    Selected -->|No| NoWorkspace
    Selected -->|Yes| Bind["Bind device to workspace"]
    AutoSelect --> Bind
    Bind --> Persist["Persist bound session"]
    Persist --> Ready["Ready with workspace context"]
```

**Diagram sources**
- [account.ts:150-330](file://apps/desktop-extension/src/shell/account.ts#L150-L330)

**Section sources**
- [account.ts:150-330](file://apps/desktop-extension/src/shell/account.ts#L150-L330)

### Session Management Across Multiple Accounts
A session is a workspace-scoped collaborative context. The collaboration session service is the only place where sessions are created, joined, updated, or ended. It enforces authorization on every call rather than trusting the token alone.

Important rules:
- A session actor carries `userId` and `workspaceId`.
- The actual permission is resolved from the live membership, not from the token’s cached role.
- Operations return structured outcomes such as `forbidden`, `not_found`, `already_exists`, `conflict`, `invalid`, `session_closed`, or `not_a_participant`.
- Adding or removing participants derives the target’s role from their membership, preventing callers from granting themselves higher privileges.

```mermaid
classDiagram
    class CollaborationSessionService {
        +createSession(input) SessionOutcome
        +listSessions(input) SessionOutcome
        +readSession(input) SessionOutcome
        +endSession(input) SessionOutcome
        +addParticipant(input) SessionOutcome
        +removeParticipant(input) SessionOutcome
        +joinLane(input) SessionOutcome
        +leaveLane(input) SessionOutcome
        +setAgentStatus(input) SessionOutcome
        +attachLaneWorktree(input) SessionOutcome
        +readLanes(input) SessionOutcome
    }

    class SessionActor {
        +string actorUserId
        +string workspaceId
    }

    class MembershipPort {
        +findMembership(userId, workspaceId) StoredMembership
    }

    CollaborationSessionService --> MembershipPort : "resolves live role"
```

**Diagram sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

### Identity Configuration and Graceful Degradation
The identity subsystem is intentionally opt-in and defensive:

- If the HMAC key environment variable is missing or empty, the identity group is undefined.
- If the HMAC key is shorter than 32 bytes, initialization refuses to start.
- In production, wiring the recording email port without a real provider throws a configuration refusal.
- When the identity surface is absent, routes answer `unsupported`, matching existing behavior.

This ensures authentication never silently degrades into a half-enabled state.

```mermaid
flowchart TD
    Start(["Initialize identity ports"]) --> CheckKey["Check CODEHAVEN_AUTH_HMAC_KEY"]
    CheckKey --> Missing{"Missing or blank?"}
    Missing -->|Yes| Undefined["Return undefined<br/>routes unsupported"]
    Missing -->|No| Short{"Shorter than 32 characters?"}
    Short -->|Yes| RefuseShort["Throw IdentityConfigurationRefused"]
    Short -->|No| ProductionCheck{"Production with recording email?"}
    ProductionCheck -->|Yes| RefuseEmail["Throw IdentityConfigurationRefused"]
    ProductionCheck -->|No| ReturnPorts["Return AccountPorts"]
```

**Diagram sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)

**Section sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)

### Data Model Relationships
The database defines the core relationships between accounts, devices, workspaces, and memberships.

```mermaid
erDiagram
  USER {
    uuid id PK
    text email UK
    text display_name
    text avatar_url
    timestamptz created_at
    timestamptz updated_at
    timestamptz email_verified_at
  }

  DEVICE {
    uuid id PK
    uuid user_id FK
    text label
    text platform
    uuid workspace_id FK
    text role
    text access_token_hash UK
    text refresh_hash UK
    timestamptz last_seen_at
    timestamptz revoked_at
    timestamptz created_at
    timestamptz updated_at
  }

  WORKSPACE {
    uuid id PK
    text name
    uuid owner_user_id FK
    timestamptz archived_at
    timestamptz created_at
    timestamptz updated_at
  }

  MEMBERSHIP {
    uuid id PK
    uuid workspace_id FK
    uuid user_id FK
    text role
    timestamptz removed_at
    timestamptz created_at
    timestamptz updated_at
  }

  USER ||--o{ DEVICE : "has"
  USER ||--o{ MEMBERSHIP : "belongs to"
  WORKSPACE ||--o{ MEMBERSHIP : "contains"
  USER ||--o{ WORKSPACE : "owns"
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0003_device_tokens.sql:1-35](file://packages/db/migrations/0003_device_tokens.sql#L1-L35)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

## Dependency Analysis

### Client-Side Dependencies
The desktop extension account depends on:
- `ShellHost` for prompts, secrets storage, status updates, and workspace integration.
- `ApiClient` for network requests.
- `credential.ts` helpers for token freshness, expiration, and persistence.
- `mission-control.ts` for snapshot representation.
- `@codehaven/contracts` for `WorkspaceRole`.

```mermaid
graph LR
    Account["shell/account.ts"] --> ApiClient["session/api-client.ts"]
    Account --> Credentials["session/credential.ts"]
    Account --> MissionControl["session/mission-control.ts"]
    Account --> Host["shell/host.ts"]
    Account --> Contracts["@codehaven/contracts"]
```

**Diagram sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)

### Server-Side Dependencies
The API identity and session services depend on:
- Ports for devices, memberships, sessions, lanes, and audit.
- Contract types for IDs, roles, and session lifecycle.
- Database migrations for persistent state.

```mermaid
graph LR
    Identity["api/identity.ts"] --> Ports["api/ports.ts"]
    Sessions["api/collaboration-sessions.ts"] --> Ports
    Sessions --> Contracts["@codehaven/contracts"]
    Ports --> Migrations["db/migrations/*.sql"]
```

**Diagram sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)

**Section sources**
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [api-client.ts:1-450](file://apps/desktop-extension/src/session/api-client.ts#L1-L450)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)

## Performance Considerations
- **Single refresh per transition**: The account refreshes once when the access token is close to expiring. It does not retry indefinitely; a failed refresh signs the user out.
- **Live membership lookup**: Session authorization reads live membership instead of trusting the token’s role. This costs one indexed lookup per call but ensures immediate effect of revocations and demotions.
- **No polling**: The API client does not implement polling loops. Long-lived connections use tickets for the realtime stream.
- **Strict parsing**: Network responses are parsed field-by-field; malformed bodies become typed failures rather than partially constructed objects.
- **Token rotation safety**: Compare-and-swap on refresh hashes prevents concurrent rotations from producing two valid token pairs.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Account States and Causes

| Symptom | Likely cause | Recommended action |
|---|---|---|
| Always shows `signed-out` | No stored credential, expired credential, or refresh failure | Sign in again |
| Shows `signed-in` but not live | Credential is valid but `/v1/me` or control plane request failed | Retry later; do not clear credential unless response is unauthorized or forbidden |
| Cannot select a workspace | No membership exists | Ask for an invitation |
| Workspace picker shows many workspaces | User belongs to multiple workspaces | Let the user pick; auto-selection only happens with exactly one workspace |
| Session creation returns `forbidden` | Current actor lacks `session.create` in the workspace | Verify workspace membership and role |
| Participant addition fails | Target user is not a member or membership is removed | Confirm membership before adding |
| Realtime ticket endpoint returns `unsupported` | Deployment has no signing key configured | Configure the ticket signing secret |

### Authentication Service Unavailable
When the identity surface is disabled or misconfigured:
- The identity ports return `undefined`.
- Routes answer `unsupported`.
- Clients should treat this as a feature-not-available condition, not as a transient network error.

### Conflict Resolution for Conflicting Configurations
- A short HMAC key is rejected during initialization.
- Using the recording email port in production is rejected.
- These refusals prevent partial deployment of authentication.

### Implementing Account Selection UI
Recommended implementation approach:
- Display `signed-out` when no credential exists.
- Prompt for email and password using the shell host input interface.
- Store the returned session only after success.
- Show the workspace picker only when multiple memberships exist.
- After binding, update the status bar, mission control, and context preview.
- Treat cancellation as a normal user choice, not an error.

**Section sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [account.ts:1-330](file://apps/desktop-extension/src/shell/account.ts#L1-L330)
- [account.test.ts:1-200](file://apps/desktop-extension/test/account.test.ts#L1-L200)

## Conclusion
The account handling design cleanly separates identity, workspace binding, and authorization. A device starts as a user-scoped session, becomes workspace-bound after selection, and participates in collaborative sessions under live membership checks. The desktop extension maintains a small, testable state machine for sign-in, refresh, workspace selection, and control-plane loading. The API refuses incomplete or unsafe configurations and resolves permissions from the membership layer rather than trusting client-supplied roles.

For new implementations:
- Keep token handling in the API client.
- Keep account state transitions in the account module.
- Derive workspace roles from live membership.
- Treat network unavailability differently from credential invalidation.
- Use the contracts package for shared roles, IDs, and validation.

[No sources needed since this section summarizes without analyzing specific files]