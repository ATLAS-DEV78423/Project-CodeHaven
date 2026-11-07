# Workspace API

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [workspaces.test.ts](file://apps/api/test/workspaces.test.ts)
- [postgres-workspaces.ts](file://apps/api/src/adapters/postgres-workspaces.ts)
- [memory-workspaces.ts](file://apps/api/src/adapters/memory-workspaces.ts)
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
This document specifies the workspace management surface exposed by CodeHaven's API. It covers:

- POST `/v1/workspaces` — creating a workspace and automatically making the caller its owner.
- GET `/v1/workspaces/:id/repository` — reading the repository link attached to a workspace.
- POST `/v1/workspaces/:id/repository` — linking or replacing a Git repository, including head-commit tracking and conflict protection.
- POST `/v1/workspaces/:id/select` — binding a device session to a workspace and resolving its effective role from membership.

It also documents authorization via the action matrix, error responses, audit logging, row-level security implications, and the relationships among workspaces, memberships, and repository links.

## Project Structure
The workspace endpoints are implemented as HTTP handlers inside the API server. Their persistence and policy logic are delegated through ports:

- `WorkspacePort` — create, find, and list workspaces.
- `MembershipPort` / `MembershipWritePort` — read and write workspace memberships.
- `RepositoryLinkPort` — read and persist repository-link records.
- `AuditPort` — record mutation events.
- Device port — bind a device to a workspace with a resolved role.

```mermaid
graph TB
  Client["Client"]
  Server["API Server<br/>workspace routes"]
  Auth["authenticate()"]
  Policy["authorize()"]
  Ws["WorkspacePort"]
  Mem["MembershipPort / MembershipWritePort"]
  Repo["RepositoryLinkPort"]
  Audit["AuditPort"]
  Dev["Device Port"]

  Client --> Server
  Server --> Auth
  Server --> Policy
  Server --> Ws
  Server --> Mem
  Server --> Repo
  Server --> Audit
  Server --> Dev
```

**Diagram sources**
- [server.ts:3039-3406](file://apps/api/src/server.ts#L3039-L3406)

**Section sources**
- [server.ts:3039-3406](file://apps/api/src/server.ts#L3039-L3406)

## Core Components

### Authorization Model
| Action | Endpoint | Required Capability | Notes |
|---|---|---:|---|
| List my workspaces | GET `/v1/workspaces` | Authentication only | Returns the caller's live memberships; no action-matrix check. |
| Create a workspace | POST `/v1/workspaces` | Authentication only | The creator becomes owner in the same step. No action-matrix check is possible because the target does not yet exist. |
| Read repository link | GET `/v1/workspaces/:id/repository` | `workspace.read` | Members can see which repository is linked. |
| Link or replace repository | POST `/v1/workspaces/:id/repository` | `workspace.update` | Owner-only change. |
| Bind device to workspace | POST `/v1/workspaces/:id/select` | Active membership (no matrix entry) | Membership lookup is the gate. |
| Add or reactivate member | POST `/v1/workspaces/:id/members` | `member.role.update` | Owner-only. |

**Section sources**
- [server.ts:3039-3406](file://apps/api/src/server.ts#L3039-L3406)

### Data Relationships
```mermaid
erDiagram
  WORKSPACES {
    uuid id PK
    string name
    uuid owner_user_id FK
    timestamp archived_at
  }

  MEMBERSHIPS {
    uuid user_id PK,FK
    uuid workspace_id PK,FK
    enum role
    timestamp removed_at
  }

  REPOSITORY_LINKS {
    uuid workspace_id PK,FK
    string remote_url
    string default_branch
    uuid confirmed_by
    timestamp confirmed_at
    string confirmed_head
  }

  WORKSPACES ||--o{ MEMBERSHIPS : "has members"
  WORKSPACES ||--o| REPOSITORY_LINKS : "links at most one"
```

**Diagram sources**
- [postgres-workspaces.ts:22-41](file://apps/api/src/adapters/postgres-workspaces.ts#L22-L41)
- [server.ts:3123-3243](file://apps/api/src/server.ts#L3123-L3243)

**Section sources**
- [postgres-workspaces.ts:22-41](file://apps/api/src/adapters/postgres-workspaces.ts#L22-L41)
- [server.ts:3123-3243](file://apps/api/src/server.ts#L3123-L3243)

## Architecture Overview
Each workspace endpoint follows a consistent flow:

1. Parse the request body when present.
2. Authenticate the caller through the session/device layer.
3. Validate the workspace identifier.
4. Apply authorization:
   - Some routes require an explicit capability such as `workspace.read`, `workspace.update`, or `member.role.update`.
   - Some routes gate on active membership directly because no existing resource exists for the action matrix.
5. Call the relevant port(s).
6. Record audit events for mutations.
7. Return success or a typed error response.

```mermaid
sequenceDiagram
  participant C as "Client"
  participant S as "API Server"
  participant A as "authenticate()"
  participant P as "authorize()"
  participant M as "MembershipPort"
  participant W as "WorkspacePort"
  participant R as "RepositoryLinkPort"
  participant D as "Device Port"
  participant AU as "AuditPort"

  C->>S: "POST /v1/workspaces/:id/repository"
  S->>A: "Authenticate request"
  A-->>S: "Actor + device"
  S->>P: "Check workspace.update"
  P-->>S: "Allowed or forbidden"
  S->>R: "findRepositoryLink(workspaceId)"
  R-->>S: "Existing link or null"
  S->>R: "saveRepositoryLink(...)"
  R-->>S: "Saved link"
  S->>AU: "Record repository.link"
  AU-->>S: "Logged"
  S-->>C: "200 { repository }"
```

**Diagram sources**
- [server.ts:3158-3243](file://apps/api/src/server.ts#L3158-L3243)

## Detailed Component Analysis

### POST `/v1/workspaces` — Create Workspace

**Purpose**  
Create a new workspace. The authenticated caller becomes its owner immediately.

**Authorization**  
Authentication only. There is no action-matrix check because the workspace does not yet exist and there is nothing for the matrix to authorize against.

**Request Schema**  
| Field | Type | Required | Validation |
|---|---:|---:|---|
| `name` | string | Yes | Non-empty and within allowed length. |

**Response Schema**  
| Field | Type | Description |
|---|---:|---|
| `workspaceId` | UUID | Newly created workspace identifier. |
| `name` | string | Echoed workspace name. |
| `role` | `"owner"` | Always owner for the creator. |

**Behavior**
- Generates a fresh workspace ID.
- Persists the workspace row with the caller as `owner_user_id`.
- Inserts an owner membership for the caller in the same transactional step.
- Records an audit event named `workspace.create`.
- Does not rebind the calling device to the new workspace; the caller must sign in again using the returned workspace ID.

**Error Responses**
| Status | Error code | Meaning |
|---:|---|---|
| 400 | `invalid_request` | Body is not valid JSON, or workspace name is invalid. |
| 501 | `unsupported` | Workspace ports are not configured. |

**Practical Example**
```text
POST /v1/workspaces
Authorization: Bearer <access-token>
Content-Type: application/json

{ "name": "Harbor" }

Response 201
{
  "workspaceId": "<uuid>",
  "name": "Harbor",
  "role": "owner"
}
```

**Audit Logging**  
Action: `workspace.create`  
Target type: `workspace`  
Target ID: new workspace ID  
Metadata includes the workspace name but never access tokens.

**Section sources**
- [server.ts:3061-3122](file://apps/api/src/server.ts#L3061-L3122)
- [workspaces.test.ts:201-236](file://apps/api/test/workspaces.test.ts#L201-L236)

### GET `/v1/workspaces/:id/repository` — Read Repository Link

**Purpose**  
Return the Git repository currently linked to a workspace, if any.

**Authorization**  
`workspace.read` on the target workspace.

**URL Pattern**  
`GET /v1/workspaces/{workspaceId}/repository`

**Path Parameters**  
| Parameter | Type | Validation |
|---|---|---|
| `workspaceId` | UUID | Must be a valid workspace identifier. |

**Response Schema**  
| Field | Type | Description |
|---|---:|---|
| `repository` | object or null | Linked repository data, or `null` when none is linked. |

The repository object carries canonical repository identity fields plus confirmation metadata such as who confirmed the link, when, and the tracked commit reference.

**Error Responses**
| Status | Error code | Meaning |
|---:|---|---|
| 400 | `invalid_request` | Workspace ID is missing or malformed. |
| 401 | `unauthorized` | Authentication required. |
| 403 | `forbidden` | Caller lacks `workspace.read`. |
| 501 | `unsupported` | Workspace ports are not configured. |

**Practical Example**
```text
GET /v1/workspaces/22222222-2222-4222-8222-222222222222/repository
Authorization: Bearer <access-token>

Response 200
{
  "repository": {
    "remoteUrl": "https://example.com/org/project.git",
    "defaultBranch": "main",
    "confirmedBy": "<actor-user-id>",
    "confirmedAt": "2026-01-01T00:00:00.000Z",
    "headCommit": "<commit-sha>"
  }
}
```

**Section sources**
- [server.ts:3123-3157](file://apps/api/src/server.ts#L3123-L3157)

### POST `/v1/workspaces/:id/repository` — Link or Replace Repository

**Purpose**  
Attach a Git repository to a workspace. If another repository is already linked, the caller must explicitly confirm replacement.

**Authorization**  
`workspace.update` on the target workspace.

**Request Schema (`parseRepositoryLink`)**  
| Field | Type | Required | Validation |
|---|---:|---:|---|
| `remoteUrl` | string | Yes | Canonical remote URL. |
| `defaultBranch` | string | Yes | Default branch name. |
| `headCommit` | string | Optional | Tracked commit reference. |
| `replace` | boolean | Conditional | Required when changing from an existing different repository. |

**Response Schema**  
| Field | Type | Description |
|---|---:|---|
| `repository` | object | Persisted repository link, including confirmation metadata. |

**Conflict Resolution Rule**  
If the workspace already has a repository link whose `remoteUrl` or `defaultBranch` differs from the requested values, the endpoint returns `409 conflict` unless `replace: true` is included.

**Head Commit Tracking**  
Every successful save records:
- `confirmedBy`: actor who confirmed the link.
- `confirmedAt`: timestamp from the server clock.
- `confirmedHead`: optional head commit supplied by the client.

**Audit Logging**  
Action: `repository.link`  
Target type: `repository`  
Metadata includes `remoteUrl`, `defaultBranch`, and whether the link replaced an existing repository.

**Error Responses**
| Status | Error code | Meaning |
|---:|---|---|
| 400 | `invalid_request` | Body is not valid JSON, repository identity is invalid, or workspace ID is invalid. |
| 403 | `forbidden` | Caller lacks `workspace.update`. |
| 409 | `conflict` | Existing repository link differs and `replace` was not provided. |
| 501 | `unsupported` | Workspace or audit ports are not configured. |

**Sequence Diagram**
```mermaid
flowchart TD
  Start(["Receive POST /v1/workspaces/:id/repository"]) --> Auth["Authenticate and authorize workspace.update"]
  Auth --> Parse["Parse repository link"]
  Parse --> Valid{"Valid?"}
  Valid -->|No| Invalid["400 invalid_request"]
  Valid -->|Yes| Find["Read existing repository link"]
  Find --> Changed{"Different from request?"}
  Changed -->|No| Save["Save link with confirmation metadata"]
  Changed -->|Yes & replace=false| Conflict["409 conflict"]
  Changed -->|Yes & replace=true| Save
  Save --> Audit["Record repository.link audit event"]
  Audit --> Success["200 { repository }"]
  Invalid --> End(["End"])
  Conflict --> End
  Success --> End
```

**Diagram sources**
- [server.ts:3158-3243](file://apps/api/src/server.ts#L3158-L3243)

**Practical Example — First Link**
```text
POST /v1/workspaces/22222222-2222-4222-8222-222222222222/repository
Authorization: Bearer <access-token>
Content-Type: application/json

{
  "remoteUrl": "https://example.com/org/project.git",
  "defaultBranch": "main",
  "headCommit": "abc123def456"
}

Response 200
{
  "repository": {
    "remoteUrl": "https://example.com/org/project.git",
    "defaultBranch": "main",
    "confirmedBy": "<actor-user-id>",
    "confirmedAt": "2026-01-01T00:00:00.000Z",
    "headCommit": "abc123def456"
  }
}
```

**Practical Example — Change Without Confirmation**
```text
POST /v1/workspaces/22222222-2222-4222-8222-222222222222/repository
Authorization: Bearer <access-token>
Content-Type: application/json

{
  "remoteUrl": "https://example.com/org/new-project.git",
  "defaultBranch": "develop"
}

Response 409
{
  "code": "conflict",
  "message": "the workspace is linked to a different repository; re-confirm with replace to change it"
}
```

**Section sources**
- [server.ts:3158-3243](file://apps/api/src/server.ts#L3158-L3243)

### POST `/v1/workspaces/:id/select` — Bind Device Session to Workspace

**Purpose**  
Bind a device session to a workspace and return the role derived from the caller's active membership.

**Authorization**  
Active membership in the target workspace. There is no separate action-matrix entry for selecting a workspace; possession of a live, non-removed membership is the entire gate.

**Request Schema**  
No request body is consumed by this endpoint.

**Response Schema**  
| Field | Type | Description |
|---|---:|---|
| `workspaceId` | UUID | Target workspace. |
| `role` | string | Resolved role from the caller's membership. |

**Behavior**
1. Validates the workspace ID.
2. Looks up the caller's membership for that workspace.
3. Rejects absent or removed memberships with `forbidden`.
4. Confirms the workspace row exists; otherwise returns `not_found`.
5. Binds the device to the workspace with the resolved role.
6. Returns the workspace ID and role.

**Error Responses**
| Status | Error code | Meaning |
|---:|---|---|
| 400 | `invalid_request` | Workspace ID is invalid. |
| 401 | `unauthorized` | Authentication required. |
| 403 | `forbidden` | Not a member, or membership is removed. |
| 404 | `not_found` | Workspace row is missing after membership validation. |
| 501 | `unsupported` | Workspace ports are not configured. |

**Practical Example**
```text
POST /v1/workspaces/22222222-2222-4222-8222-222222222222/select
Authorization: Bearer <access-token>

Response 200
{
  "workspaceId": "22222222-2222-4222-8222-222222222222",
  "role": "editor"
}
```

**Section sources**
- [server.ts:3244-3347](file://apps/api/src/server.ts#L3244-L3347)

### POST `/v1/workspaces/:id/members` — Add or Reactivate Member

Although outside the narrow set of four endpoints requested, this endpoint is part of the workspace ownership model referenced in the objective.

**Purpose**  
Add a new member or reactivate a previously removed member.

**Authorization**  
`member.role.update` on the target workspace.

**Request Schema (`parseAddMember`)**  
| Field | Type | Required | Validation |
|---|---:|---:|---|
| `userId` | UUID | Yes | Target user identifier. |
| `role` | string | Yes | One of the supported roles. |

**Response Schema**  
| Field | Type | Description |
|---|---:|---|
| `workspaceId` | UUID | Target workspace. |
| `userId` | UUID | Added or reactivated member. |
| `role` | string | Applied role. |

**Rules**
- Adding a live member again produces `409 conflict`.
- Re-adding a removed member clears `removedAt` and applies the requested role.
- The role `owner` is rejected at schema validation.
- Only an owner of this workspace may add members.

**Error Responses**
| Status | Error code | Meaning |
|---:|---|---|
| 400 | `invalid_request` | Body is invalid JSON, member request shape is invalid, workspace ID is invalid, or requested role is unsupported. |
| 403 | `forbidden` | Caller lacks `member.role.update`. |
| 404 | `not_found` | Workspace row is missing after authorization. |
| 409 | `conflict` | User is already a live member. |
| 501 | `unsupported` | Workspace or audit ports are not configured. |

**Audit Logging**  
Action: `member.add`  
Target type: `member`  
Metadata includes the applied role.

**Section sources**
- [server.ts:3348-3406](file://apps/api/src/server.ts#L3348-L3406)
- [workspaces.test.ts:238-360](file://apps/api/test/workspaces.test.ts#L238-L360)

## Dependency Analysis

```mermaid
graph LR
  Server["server.ts<br/>workspace routes"]
  PostgresWs["postgres-workspaces.ts<br/>WorkspacePort"]
  MemoryWs["memory-workspaces.ts<br/>WorkspacePort"]
  TestSuite["workspaces.test.ts<br/>integration tests"]

  Server --> PostgresWs
  Server --> MemoryWs
  TestSuite --> MemoryWs
  TestSuite --> Server
```

**Diagram sources**
- [server.ts:3039-3406](file://apps/api/src/server.ts#L3039-L3406)
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [workspaces.test.ts:1-546](file://apps/api/test/workspaces.test.ts#L1-L546)

**Section sources**
- [postgres-workspaces.ts:1-97](file://apps/api/src/adapters/postgres-workspaces.ts#L1-L97)
- [memory-workspaces.ts:1-69](file://apps/api/src/adapters/memory-workspaces.ts#L1-L69)
- [workspaces.test.ts:1-546](file://apps/api/test/workspaces.test.ts#L1-L546)

## Performance Considerations
- Each workspace handler performs a small number of synchronous validations before delegating to ports, keeping request processing lightweight.
- Repository-link reads and writes are single-port operations per workspace.
- The workspace list query joins workspaces and memberships and sorts deterministically by workspace ID, so clients and tests observe stable ordering.
- Audit recording occurs after persistence for mutations, ensuring the primary state change is durable before the audit event is written.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| 400 `invalid_request` on POST `/v1/workspaces` | Missing or invalid workspace name. | Provide a non-empty, allowed-length name. |
| 400 `invalid_request` on repository link | Malformed remote URL, branch, or request body. | Use a canonical remote URL and valid branch name. |
| 409 `conflict` when changing repository link | Existing link differs and `replace` was omitted. | Include `replace: true` after confirming the intended change. |
| 403 `forbidden` on repository update | Caller lacks `workspace.update`. | Act as a workspace owner. |
| 403 `forbidden` on select | Not a member or membership is removed. | Sign in to a workspace where you have an active membership first. |
| 404 `not_found` on select | Workspace row missing after membership check. | This indicates inconsistent state between membership and workspace rows. |
| Audit event missing | Mutation did not complete successfully. | Check the status code and retry only idempotent operations. |
| Tokens appear in logs | Bug in audit recording. | Ensure audit payloads exclude access and refresh tokens. |

**Section sources**
- [server.ts:3039-3406](file://apps/api/src/server.ts#L3039-L3406)
- [workspaces.test.ts:362-546](file://apps/api/test/workspaces.test.ts#L362-L546)

## Conclusion
CodeHaven's workspace API centers on three ideas:

1. Ownership starts with creation: the caller of POST `/v1/workspaces` becomes the workspace owner automatically.
2. Repository links are protected by explicit conflict resolution: changing a linked repository requires confirmation through `replace`, and every change is audited with head-commit tracking.
3. Device selection is membership-driven: POST `/v1/workspaces/:id/select` binds a session to a workspace and resolves its role without relying on a dedicated action-matrix permission.

Together with `workspace.read`, `workspace.update`, and `member.role.update`, these endpoints form a workspace surface that is easy to reason about, safe against accidental repository changes, and fully observable through audit events.