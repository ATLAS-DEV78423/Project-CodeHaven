# Session & Lane API

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [snapshots.ts](file://apps/api/src/snapshots.ts)
</cite>

## Update Summary
**Changes Made**
- Added new Snapshot Lifecycle Endpoints section documenting publish, list, review, and apply operations
- Updated Error Mappers section to include snapshotError function and SNAPSHOT_* messages
- Enhanced Authorization Helper section with snapshotCaller implementation details
- Added practical examples for snapshot publishing, review workflows, and application result recording
- Updated architecture diagrams to reflect snapshot service integration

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
This document specifies the CodeHaven session and lane orchestration endpoints exposed by the API server. It covers:

- Collaborative session lifecycle: creation, listing, inspection, and termination.
- Lane lifecycle: joining a lane as an isolated agent execution context, reading lanes, updating lane state, leaving a lane, appending and reading lane events, and attaching worktree metadata.
- **New**: Snapshot lifecycle: publishing lane work, reviewing proposed changes, listing snapshots, and recording application results with specific conflict reasons and authorization requirements.
- Authorization through the `sessionCaller` and `snapshotCaller` middleware.
- Request/response schemas, including `parseCreateSessionBody`.
- Error response conventions.
- Practical usage patterns for plan steps, lane handoffs, checkpointing, agent coordination, and snapshot workflows.
- The relationship between sessions, lanes, plans, activity events, lane events, and snapshots.

The implementation is centralized in the API server route table, with DTOs, body parsers, error mappers, authorization helpers, and the snapshot service defined alongside the handlers.

## Project Structure
The session, lane, and snapshot endpoints are implemented as HTTP routes inside the API server. They share common infrastructure:

- Route matching against `/v1/workspaces/:id/sessions...` paths.
- JSON body parsing with a maximum request body size.
- Authentication via token-based authentication.
- Authorization via domain services resolved through `sessionCaller` and `snapshotCaller`.
- DTO functions that map stored domain objects to wire-safe responses.
- Error mapper functions that convert service rejections into stable HTTP errors.
- Optional snapshot service support that gates snapshot endpoints behind feature readiness.

```mermaid
graph TB
  Client["Client"] --> Router["API Server Router<br/>apps/api/src/server.ts"]
  Router --> Auth["Authentication<br/>authenticate()"]
  Router --> SessionCaller["Session Authorization<br/>sessionCaller()"]
  Router --> SnapshotCaller["Snapshot Authorization<br/>snapshotCaller()"]
  SessionCaller --> SessionSvc["Collaboration Session Service"]
  SessionCaller --> PlanSvc["Collaboration Plan Service"]
  SessionCaller --> ActivitySvc["Collaboration Activity Service"]
  SnapshotCaller --> SnapshotSvc["Snapshot Service<br/>apps/api/src/snapshots.ts"]
  Router --> LaneEventSvc["Lane Event Service<br/>apps/api/src/lane-events.ts"]
  SessionSvc --> Response["JSON Response"]
  PlanSvc --> Response
  ActivitySvc --> Response
  SnapshotSvc --> Response
  LaneEventSvc --> Response
```

**Diagram sources**
- [server.ts:1540-1620](file://apps/api/src/server.ts#L1540-L1620)
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)
- [server.ts:2630-2680](file://apps/api/src/server.ts#L2630-L2680)
- [server.ts:3426-3785](file://apps/api/src/server.ts#L3426-L3785)
- [server.ts:3785-3950](file://apps/api/src/server.ts#L3785-L3950)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

**Section sources**
- [server.ts:1-100](file://apps/api/src/server.ts#L1-L100)
- [server.ts:407-417](file://apps/api/src/server.ts#L407-L417)
- [server.ts:800-806](file://apps/api/src/server.ts#L800-L806)
- [server.ts:1414-1520](file://apps/api/src/server.ts#L1414-L1520)
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)
- [server.ts:2400-2415](file://apps/api/src/server.ts#L2400-L2415)

## Core Components
This section summarizes the main building blocks used by every endpoint documented below.

### Body Parsers
| Parser | Used By | Purpose |
|---|---|---|
| `parseCreateSessionBody` | `POST /v1/workspaces/:id/sessions` | Validates `{ sessionId, goal, baseCommit }`. |
| `parseParticipantBody` | Participant management routes | Validates `{ userId }`. |
| `parseJoinLaneBody` | `POST /v1/workspaces/:id/sessions/:sessionId/lanes` | Validates `{ laneId, providerId, capabilities }`, passing `capabilities` through unchanged. |
| `parseAgentStatusBody` | `PATCH /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/status` | Validates `{ status }`. |
| `parseLaneWorktreeBody` | `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree` | Strictly validates lane worktree metadata. |

Key rules from the implementation:

- `parseCreateSessionBody` requires exactly the fields `sessionId`, `goal`, and `baseCommit`, with `sessionId` validated as a UUID-like identifier.
- `parseJoinLaneBody` does not validate `capabilities`; it delegates that validation to the service so the API surface stays consistent with the domain contract.
- Status values are accepted as strings; their semantic validity is delegated to the registry or service layer.

**Section sources**
- [server.ts:1540-1620](file://apps/api/src/server.ts#L1540-L1620)

### DTOs
| DTO | Output Fields | Notes |
|---|---|---|
| `sessionDto` | `sessionId`, `workspaceId`, `goal`, `baseCommit`, `state`, `createdBy`, `createdAt`, optional `closedAt` | Base serialization for a stored session. |
| `participantDto` | `userId`, `role`, `joinedAt`, optional `removedAt` | Serialized participant view. |
| `sessionViewDto` | `session`, `participants` | Wraps a session with its participants. |
| `laneDto` | `laneId`, `sessionId`, `actorId`, `providerId`, `capabilities`, `agentStatus`, `coordinationState`, `joinedAt`, optional `worktree`, optional `leftAt` | Two separate states are preserved: agent process status and coordination permission. |
| `laneEventDto` | `eventId`, `runId`, `runSequence`, `laneSequence`, `type`, `agentState`, `occurredAt`, `recordedAt`, optional `detail`, optional `changedPaths` | Wire representation of a normalized lane event. |
| `planStepDto` | `stepId`, `sessionId`, `ordinal`, `title`, `state`, `version`, `createdBy`, `createdAt`, `updatedAt`, optional `laneId` | A step includes `version` so clients can update without ambiguity. |
| `planViewDto` | `steps`, `dependencies` | Returns the full agreed plan for a session. |

**Section sources**
- [server.ts:1414-1520](file://apps/api/src/server.ts#L1414-L1520)
- [server.ts:1622-1660](file://apps/api/src/server.ts#L1622-L1660)

### Authorization Helpers

#### Session Authorization
`sessionCaller(request, matched)` performs:

1. Feature readiness check for session, plan, and activity services.
2. Token authentication.
3. Workspace ID extraction from the matched route.
4. Return of caller identity (`actorUserId`) and workspace-scoped service access.

It is intentionally scoped to session-level resources. Comment-related routes use a different helper because they resolve both workspace and session IDs before delegating authorization.

```mermaid
flowchart TD
  Start["Request enters sessionCaller()"] --> CheckServices["Check session, plan, activity services available"]
  CheckServices -->|Unavailable| Unsupported["Return unsupported"]
  CheckServices --> Authenticate["Authenticate request"]
  Authenticate --> AuthOk{"Auth successful?"}
  AuthOk -->|No| AuthError["Return auth error"]
  AuthOk --> ExtractWorkspace["Extract workspace id from route"]
  ExtractWorkspace --> WorkspaceValid{"Workspace id valid?"}
  WorkspaceValid -->|No| InvalidWorkspace["Return invalid_request"]
  WorkspaceValid --> Ok["Return caller, services, actorUserId, workspaceId"]
```

**Diagram sources**
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)

#### Snapshot Authorization
`snapshotCaller(request, matched)` performs:

1. Feature readiness check for snapshot services.
2. Token authentication.
3. Extraction of workspace, session, and lane IDs from the matched route.
4. Validation that all three path parameters are present.
5. Return of caller identity, device ID, workspace scope, and snapshot service access.

Unlike `sessionCaller`, snapshot endpoints require all three identifiers (workspace, session, lane) to be present in the route, reflecting their deeper nesting within the resource hierarchy.

```mermaid
flowchart TD
  Start["Request enters snapshotCaller()"] --> CheckSnapshotSvc["Check snapshot services available"]
  CheckSnapshotSvc -->|Unavailable| Unsupported["Return unsupported"]
  CheckSnapshotSvc --> Authenticate["Authenticate request"]
  Authenticate --> AuthOk{"Auth successful?"}
  AuthOk -->|No| AuthError["Return auth error"]
  AuthOk --> ExtractIds["Extract workspace, session, lane ids from route"]
  ExtractIds --> AllPresent{"All three ids present?"}
  AllPresent -->|No| InvalidRoute["Return invalid_request"]
  AllPresent --> Ok["Return caller, service, actorUserId, deviceId, workspaceId, sessionId, laneId"]
```

**Diagram sources**
- [server.ts:2630-2680](file://apps/api/src/server.ts#L2630-L2680)

**Section sources**
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)
- [server.ts:2630-2680](file://apps/api/src/server.ts#L2630-L2680)

### Error Mappers
| Mapper | Domain Rejection Types | HTTP Behavior |
|---|---|---|
| `sessionError` | `forbidden`, `not_a_participant`, `not_found`, `conflict`, `already_exists`, `session_closed`, `invalid` | Maps to `forbidden`, `not_found`, `conflict`, or `invalid_request`. |
| `laneEventError` | `forbidden`, `not_found`, `invalid`, `session_closed`, explicit `conflict` | Adds conflict reason details when present. |
| `planError` | `forbidden`, `not_found`, `invalid`, `session_closed`, `already_exists`, `cycle`, `version_conflict` | Includes current step data on version conflicts for client reconciliation. |
| `snapshotError` | `forbidden`, `not_found`, `invalid`, explicit `conflict` | Maps to `forbidden`, `not_found`, `invalid_request`, or `conflict` with machine-readable reason. |

Stable message constants include:

- `FORBIDDEN_MESSAGE`: generic authorization denial.
- `NOT_FOUND_MESSAGE`: absent resource.
- `SESSION_CONFLICT_MESSAGE`: state change rejected.
- `SESSION_CLOSED_MESSAGE`: actionable guidance to pick another session.
- `SESSION_INVALID_MESSAGE`: malformed session request.
- `PLAN_INVALID_MESSAGE`, `PLAN_ALREADY_EXISTS_MESSAGE`, `PLAN_CYCLE_MESSAGE`, `PLAN_VERSION_CONFLICT_MESSAGE`.
- `SNAPSHOT_UNSUPPORTED_MESSAGE`: snapshot service unavailable.
- `SNAPSHOT_INVALID_MESSAGE`: malformed snapshot request.
- `SNAPSHOT_CONFLICT_MESSAGE`: snapshot state conflict with recorded state.

**Section sources**
- [server.ts:407-417](file://apps/api/src/server.ts#L407-L417)
- [server.ts:1486-1680](file://apps/api/src/server.ts#L1486-L1680)
- [server.ts:239-245](file://apps/api/src/server.ts#L239-L245)
- [server.ts:1557-1580](file://apps/api/src/server.ts#L1557-L1580)

## Architecture Overview
Sessions are collaborative contexts owned by a workspace. Lanes are isolated agent execution contexts within a session. Plans describe the steps agents may perform, and lane events record normalized agent activity. Activity events form the per-session coordination log, while lane events provide durable, lane-scoped history. Snapshots represent published lane work that can be reviewed and applied across lanes, providing a structured workflow for proposing, reviewing, and applying changes.

```mermaid
erDiagram
  WORKSPACE {
    uuid id PK
  }

  SESSION {
    uuid sessionId PK
    uuid workspaceId FK
    string goal
    string baseCommit
    enum state
    datetime createdAt
    datetime closedAt
  }

  PLAN_STEP {
    uuid stepId PK
    uuid sessionId FK
    int ordinal
    string title
    enum state
    int version
    datetime createdAt
    datetime updatedAt
  }

  STEP_DEPENDENCY {
    uuid stepId FK
    uuid dependsOnStepId FK
    datetime createdAt
  }

  LANE {
    uuid laneId PK
    uuid sessionId FK
    uuid actorId
    string providerId
    json capabilities
    enum agentStatus
    enum coordinationState
    datetime joinedAt
    datetime leftAt
  }

  LANE_EVENT {
    uuid eventId PK
    uuid runId
    int runSequence
    int laneSequence
    string type
    enum agentState
    datetime occurredAt
    datetime recordedAt
  }

  ACTIVITY_EVENT {
    bigint sequence PK
    uuid sessionId FK
    json payload
    datetime createdAt
  }

  SNAPSHOT {
    uuid snapshotId PK
    uuid workspaceId FK
    uuid sessionId FK
    uuid laneId FK
    uuid authorId
    string baseCommit
    string commit
    string tree
    string ref
    enum state
    datetime createdAt
  }

  WORKSPACE ||--o{ SESSION : "owns"
  SESSION ||--o{ PLAN_STEP : "contains"
  SESSION ||--o{ STEP_DEPENDENCY : "references"
  SESSION ||--o{ LANE : "contains"
  LANE ||--o{ LANE_EVENT : "records"
  LANE ||--o{ SNAPSHOT : "publishes"
  SESSION ||--o{ ACTIVITY_EVENT : "coordinates"
```

**Diagram sources**
- [server.ts:1414-1520](file://apps/api/src/server.ts#L1414-L1520)
- [server.ts:1622-1660](file://apps/api/src/server.ts#L1622-L1660)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

## Detailed Component Analysis

### Session Lifecycle Endpoints

#### POST `/v1/workspaces/:id/sessions`
Creates a collaborative session.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions` |
| Path parameters | `id` — workspace ID |
| Authorization | `sessionCaller` authenticates and resolves workspace membership |
| Request body | Must pass `parseCreateSessionBody`: `sessionId`, `goal`, `baseCommit` |
| Success response | `201 Created`, `sessionViewDto` |
| Error responses | `401/403` from authentication/authorization, `422`-style `invalid_request` if body fails parsing, `409 Conflict` for duplicate session IDs, `404 Not Found` for missing workspace/session scope, `409 Conflict` for state conflicts, `409 Conflict` for closed sessions |

Behavior notes:

- The client supplies `sessionId`, making create requests retryable at the application level: a dropped response results in a duplicate-key conflict rather than a second session.
- Authorization is delegated to the session service using live membership, not a stale device role snapshot.
- Initial plan steps are not created here; they are added through the plan endpoints under the same session path.

Example request shape:

```json
{
  "sessionId": "uuid-string",
  "goal": "Refactor checkout flow",
  "baseCommit": "sha-or-commit-reference"
}
```

Practical example: creating a session and immediately adding initial plan steps.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Server as "API Server"
  participant SessionSvc as "Session Service"
  participant PlanSvc as "Plan Service"

  Client->>Server: POST /v1/workspaces/:id/sessions
  Server->>SessionSvc: createSession({sessionId, goal, baseCommit})
  SessionSvc-->>Server: sessionView
  Server-->>Client: 201 sessionView

  Client->>Server: POST /v1/workspaces/:id/sessions/:sessionId/plan/steps
  Server->>PlanSvc: createStep({title, ...})
  PlanSvc-->>Server: planStep
  Server-->>Client: 201 planStep
```

**Diagram sources**
- [server.ts:3426-3458](file://apps/api/src/server.ts#L3426-L3458)
- [server.ts:3839-3873](file://apps/api/src/server.ts#L3839-L3873)

**Section sources**
- [server.ts:1540-1620](file://apps/api/src/server.ts#L1540-L1620)
- [server.ts:3426-3458](file://apps/api/src/server.ts#L3426-L3458)
- [server.ts:1513-1520](file://apps/api/src/server.ts#L1513-L1520)

#### GET `/v1/workspaces/:id/sessions`
Lists sessions visible to the authenticated caller in the given workspace.

| Field | Value |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/sessions` |
| Path parameters | `id` — workspace ID |
| Authorization | `sessionCaller` |
| Query parameters | None defined for this list endpoint |
| Success response | `200 OK`, `{ sessions: sessionDto[] }` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions |

Use this endpoint to discover active or historical sessions before inspecting or terminating one.

**Section sources**
- [server.ts:3459-3476](file://apps/api/src/server.ts#L3459-L3476)

#### GET `/v1/workspaces/:id/sessions/:sessionId`
Returns a session and its participants.

| Field | Value |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID |
| Authorization | `sessionCaller` |
| Success response | `200 OK`, `sessionViewDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions |

The response includes the session record and participants, where each participant carries its joined role and timestamps.

**Section sources**
- [server.ts:3477-3500](file://apps/api/src/server.ts#L3477-L3500)
- [server.ts:1414-1439](file://apps/api/src/server.ts#L1414-L1439)

#### DELETE `/v1/workspaces/:id/sessions/:sessionId`
Termination is implemented as `POST /v1/workspaces/:id/sessions/:sessionId/end`.

| Field | Value |
|---|---|
| Method | `POST` (semantic end) |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/end` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID |
| Authorization | `sessionCaller` |
| Request body | None |
| Success response | `200 OK`, `sessionViewDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions |

Important semantics:

- The route comment states that ending a session is idempotent at the service layer: a retried end returns success rather than a conflict.
- Closing a session changes its state so subsequent mutations can be rejected as closed.

Although the user-facing operation is session termination, the actual HTTP verb is `POST` with an `end` suffix. Clients should treat it as the canonical termination endpoint.

**Section sources**
- [server.ts:3501-3525](file://apps/api/src/server.ts#L3501-L3525)
- [server.ts:1513-1520](file://apps/api/src/server.ts#L1513-L1520)

### Lane Management Endpoints

#### POST `/v1/workspaces/:id/sessions/:sessionId/lanes`
Joins or creates an isolated lane for agent execution.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID |
| Authorization | `sessionCaller` |
| Request body | Must pass `parseJoinLaneBody`: `laneId`, `providerId`, `capabilities` |
| Success response | `201 Created`, `laneDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions, `invalid_request` for malformed body |

Design note:

- `capabilities` is passed through unchanged. Its schema and private-key validation belong to the service layer, keeping the API from silently accepting shapes the domain later rejects.

Example request shape:

```json
{
  "laneId": "uuid-string",
  "providerId": "agent-provider-id",
  "capabilities": {}
}
```

**Section sources**
- [server.ts:1540-1620](file://apps/api/src/server.ts#L1540-L1620)
- [server.ts:3680-3714](file://apps/api/src/server.ts#L3680-L3714)

#### GET `/v1/workspaces/:id/sessions/:sessionId/lanes`
Lists lanes belonging to a session.

| Field | Value |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID |
| Authorization | `sessionCaller` |
| Success response | `200 OK`, `{ lanes: laneDto[] }` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions |

Each lane exposes both `agentStatus` and `coordinationState`. A client should not merge them into a single "busy" indicator because they represent different concerns: the running agent's reported status versus the coordination record's permitted state.

**Section sources**
- [server.ts:3656-3679](file://apps/api/src/server.ts#L3656-L3679)
- [server.ts:1440-1466](file://apps/api/src/server.ts#L1440-L1466)

#### GET `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId`
The repository contains a lane detail getter in the route table but does not expose a dedicated handler case in the analyzed lines. The general lane list and lane event endpoints are present; callers should use the lane list and lane event stream to observe lane state until a dedicated lane detail route is wired.

| Field | Value |
|---|---|
| Method | Conceptual lane detail read |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId` |
| Current implementation status | No dedicated handler shown in the analyzed range |
| Recommended approach | Use the lane list and lane event stream to reconstruct lane state |

**Section sources**
- [server.ts:3656-3714](file://apps/api/src/server.ts#L3656-L3714)

#### PATCH `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId`
There is no generic PATCH lane endpoint. Lane state updates are performed through specific operations:

| Operation | HTTP Method | URL | Purpose |
|---|---|---|---|
| Set agent status | `POST` | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/status` | Updates the agent's reported status. |
| Leave lane | `POST` | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/leave` | Removes the caller from the lane. |
| Attach worktree metadata | `POST` | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree` | Attaches strict worktree metadata. |

##### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/status`
Updates the lane's agent status.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/status` |
| Path parameters | `id`, `sessionId`, `laneId` |
| Authorization | `sessionCaller` |
| Request body | `{ status }`, validated by `parseAgentStatusBody` |
| Success response | `200 OK`, `laneDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions, `invalid_request` for malformed body |

##### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/leave`
Removes the caller from a lane.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/leave` |
| Path parameters | `id`, `sessionId`, `laneId` |
| Authorization | `sessionCaller` |
| Request body | None |
| Success response | `200 OK`, `laneDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions |

##### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree`
Attaches worktree metadata to a lane.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/worktree` |
| Path parameters | `id`, `sessionId`, `laneId` |
| Authorization | `sessionCaller` |
| Request body | Strictly validated worktree metadata |
| Success response | `200 OK`, `laneDto` |
| Error responses | Authentication/authorization errors, `404 Not Found`, `409 Conflict`, `409 Conflict` for closed sessions, `invalid_request` for malformed body |

**Section sources**
- [server.ts:3715-3814](file://apps/api/src/server.ts#L3715-L3814)
- [server.ts:1440-1466](file://apps/api/src/server.ts#L1440-L1466)

#### DELETE `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId`
There is no dedicated delete lane endpoint. Lane termination is represented by `leftAt` after the leave operation.

| Field | Value |
|---|---|
| Method | Conceptual deletion |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId` |
| Actual operation | `POST /.../lanes/:laneId/leave` |
| Result | Lane object with `leftAt` populated |

Clients should treat lane lifetime as join → operate → leave, not as a resource-delete model.

**Section sources**
- [server.ts:3752-3777](file://apps/api/src/server.ts#L3752-L3777)
- [server.ts:1440-1466](file://apps/api/src/server.ts#L1440-L1466)

### Snapshot Lifecycle Endpoints

Snapshots provide a structured workflow for publishing lane work, reviewing proposed changes, and recording application results. They are gated behind feature readiness: if snapshot services are unavailable, all snapshot endpoints return `unsupported`.

#### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots`
Publishes lane work as a snapshot.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID, `laneId` — lane ID |
| Authorization | `snapshotCaller` with `snapshot.publish` permission, caller must be lane's `actorId`, body's `authorId`/`deviceId` must match caller |
| Request body | Validated by `snapshotPublishPayloadSchema`: metadata minus source/diff/prompt/path, plus `authorId` and `deviceId` |
| Success response | `201 Created`, snapshot metadata with `state: "published"` |
| Error responses | `401/403` from authentication/authorization, `404 Not Found` for missing scope, `409 Conflict` with machine-readable reason for state conflicts, `invalid_request` for malformed body, `unsupported` if snapshot service unavailable |

Authorization rules:

- Requires `snapshot.publish` permission.
- Caller must be the lane's `actorId`.
- Body's `authorId` and `deviceId` must match the authenticated caller (prevents forging attribution).
- Idempotent: same lane + idempotency key + identical metadata returns the stored row.

Example request shape:

```json
{
  "authorId": "user-uuid",
  "deviceId": "device-uuid",
  "baseCommit": "original-base",
  "commit": "proposed-commit",
  "tree": "proposed-tree",
  "ref": "proposed-ref",
  "idempotencyKey": "unique-key-for-retry-safety"
}
```

**Section sources**
- [server.ts:3816-3847](file://apps/api/src/server.ts#L3816-L3847)
- [snapshots.ts:140-200](file://apps/api/src/snapshots.ts#L140-L200)

#### GET `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots`
Lists snapshots for a lane.

| Field | Value |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID, `laneId` — lane ID |
| Authorization | `snapshotCaller` with `snapshot.read` permission, any session member may read |
| Query parameters | `limit` — page size (default 50, clamped to `SNAPSHOT_PAGE_LIMIT`) |
| Success response | `200 OK`, `{ snapshots: SnapshotMetadata[] }` |
| Error responses | `401/403` from authentication/authorization, `404 Not Found` for missing scope, `invalid_request` for malformed query or invalid limit, `unsupported` if snapshot service unavailable |

Service behavior:

- Clamps limit to `SNAPSHOT_PAGE_LIMIT` at the service layer.
- Validates that both session and lane exist within the workspace.
- Returns stored snapshot metadata rows.

**Section sources**
- [server.ts:3848-3877](file://apps/api/src/server.ts#L3848-L3877)
- [snapshots.ts:200-230](file://apps/api/src/snapshots.ts#L200-L230)

#### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/review`
Reviews a published snapshot.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/review` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID, `laneId` — lane ID, `snapshotId` — snapshot ID |
| Authorization | `snapshotCaller` with `snapshot.review` permission, reviewer cannot be the snapshot author |
| Request body | None |
| Success response | `200 OK`, updated snapshot metadata |
| Error responses | `401/403` from authentication/authorization, `404 Not Found` for missing scope or snapshot, `invalid_request` for malformed snapshotId, `unsupported` if snapshot service unavailable |

Security design:

- Prevents self-acceptance: an agent cannot review its own incomplete work.
- Refusal returns `forbidden` with no detail, consistent with other authorization denials.
- Duplicate reviews are idempotent: the audit log records the review once, but the operation succeeds on retry.

```mermaid
sequenceDiagram
  participant Author as "Lane Actor"
  participant Reviewer as "Reviewer"
  participant Server as "API Server"
  participant SnapshotSvc as "Snapshot Service"

  Author->>Server: POST /.../snapshots (publish)
  Server->>SnapshotSvc: publish(metadata)
  SnapshotSvc-->>Server: published snapshot
  Server-->>Author: 201 snapshot

  Reviewer->>Server: POST /.../snapshots/:snapshotId/review
  Server->>SnapshotSvc: review(snapshotId)
  SnapshotSvc-->>Server: reviewed snapshot
  Server-->>Reviewer: 200 snapshot
```

**Diagram sources**
- [server.ts:3878-3906](file://apps/api/src/server.ts#L3878-L3906)
- [snapshots.ts:230-300](file://apps/api/src/snapshots.ts#L230-L300)

**Section sources**
- [server.ts:3878-3906](file://apps/api/src/server.ts#L3878-L3906)
- [snapshots.ts:230-300](file://apps/api/src/snapshots.ts#L230-L300)

#### POST `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/apply`
Records application results for a reviewed snapshot.

| Field | Value |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/snapshots/:snapshotId/apply` |
| Path parameters | `id` — workspace ID, `sessionId` — session ID, `laneId` — lane ID (source), `snapshotId` — snapshot ID |
| Authorization | `snapshotCaller` with `snapshot.apply` permission, caller must own the target lane, target lane must differ from source lane |
| Request body | Validated by `snapshotApplyRecordPayloadSchema`: `targetLaneId`, `resultCode`, `conflictedPaths` |
| Success response | `200 OK`, updated snapshot metadata |
| Error responses | `401/403` from authentication/authorization, `404 Not Found` for missing scope or target lane, `invalid_request` for malformed body or target equals source, `unsupported` if snapshot service unavailable |

Authorization rules:

- Requires `snapshot.apply` permission.
- Caller must be the owner of the target lane (the lane applying the work).
- Target lane must differ from the source lane (prevents applying work back into the same lane).
- Only the lane that owns the worktree may record what happened to it.

Example request shape:

```json
{
  "targetLaneId": "target-lane-uuid",
  "resultCode": "success",
  "conflictedPaths": ["path/to/conflicted/file.txt"]
}
```

**Section sources**
- [server.ts:3907-3940](file://apps/api/src/server.ts#L3907-L3940)
- [snapshots.ts:300-361](file://apps/api/src/snapshots.ts#L300-L361)

### Lane Events and Agent Coordination

Lane events are distinct from the session's activity log. The lane-event service documents that activity events are the engine's coordination log, whereas lane events are normalized provider events with lane-local ordering.

| Endpoint | Method | Purpose |
|---|---|---|
| Append lane event | `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events` | Ingest a normalized agent event. |
| Read lane events | `GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events` | Replay lane events with cursor pagination. |

Append behavior:

- Both first writes and idempotent retries return `201 Created`.
- The response includes `laneSequence`, which tells the producer whether its delivery was the one that allocated the cursor.
- Conflicts include a machine-readable reason so clients can branch without hardcoding prose.

Read behavior:

- Uses `after` and `limit` cursors.
- Returns `events`, `nextCursor`, `latest`, and `caughtUp`.

```mermaid
sequenceDiagram
  participant Agent as "Agent Provider"
  participant Server as "API Server"
  participant LaneEventSvc as "Lane Event Service"

  Agent->>Server: POST /.../lanes/:laneId/events
  Server->>LaneEventSvc: append({actorUserId, sessionId, laneId, event})
  LaneEventSvc-->>Server: LaneEventRecord
  Server-->>Agent: 201 LaneEventDto

  Agent->>Server: GET /.../lanes/:laneId/events?after=&limit=
  Server->>LaneEventSvc: read({after, limit})
  LaneEventSvc-->>Server: paginated result
  Server-->>Agent: 200 {events, nextCursor, latest, caughtUp}
```

**Diagram sources**
- [server.ts:3587-3655](file://apps/api/src/server.ts#L3587-L3655)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)

**Section sources**
- [server.ts:3587-3655](file://apps/api/src/server.ts#L3587-L3655)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)

### Relationship Between Sessions, Lanes, Plans, Activity Events, Lane Events, and Snapshots

| Entity | Role | Persistence Surface | Ordering |
|---|---|---|---|
| Session | Collaborative context scoped to a workspace | Session store | Creation timestamp, closed timestamp |
| Lane | Isolated agent execution context within a session | Lane store | Join time, left time |
| Plan | Agreed steps for the session | Plan store | Ordinal, version, dependency graph |
| Activity event | Per-session coordination log produced by the engine | Activity log | Single session-wide sequence |
| Lane event | Normalized agent activity for a lane | Lane event store | Per-lane `laneSequence` and per-run `runSequence` |
| Snapshot | Published lane work for review and application | Snapshot store | Publication timestamp, state transitions |

Key relationships:

- A session owns lanes, plans, and snapshots.
- A plan step may optionally reference a lane.
- A lane publishes snapshots representing its work.
- Activity events coordinate the session; lane events record agent behavior.
- Snapshots enable structured workflows: publish → review → apply.
- Lane events are not appended to the activity log because the two have different producers, ordering models, and authorization rules.

```mermaid
flowchart LR
  Session["Session"] --> Plan["Plan Steps"]
  Session --> Lanes["Lanes"]
  Session --> Snapshots["Snapshots"]
  Plan --> StepDep["Step Dependencies"]
  Lanes --> LaneEvents["Lane Events"]
  Lanes --> Snapshots
  Snapshots --> Review["Review"]
  Snapshots --> Apply["Apply"]
  Session --> Activity["Activity Events"]
  Lanes -. "optional" .-> Plan
```

**Diagram sources**
- [server.ts:1414-1520](file://apps/api/src/server.ts#L1414-L1520)
- [server.ts:1622-1660](file://apps/api/src/server.ts#L1622-L1660)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

## Dependency Analysis
The session, lane, and snapshot endpoints depend on layered services rather than direct database access:

- Routes parse and validate input.
- `sessionCaller` authenticates and scopes authorization for session-level resources.
- `snapshotCaller` authenticates and scopes authorization for snapshot resources, requiring workspace, session, and lane IDs.
- Collaboration services handle session, plan, and activity logic.
- Snapshot service handles publish, list, review, and apply operations with strict authorization rules.
- Lane-event handling goes through the lane-event service, which enforces lane-specific authorization and ordering.

```mermaid
graph LR
  Route["Route Handler"] --> Parser["Body Parser"]
  Route --> SessionCaller["sessionCaller"]
  Route --> SnapshotCaller["snapshotCaller"]
  SessionCaller --> SessionService["Session Service"]
  SessionCaller --> PlanService["Plan Service"]
  SessionCaller --> ActivityService["Activity Service"]
  SnapshotCaller --> SnapshotService["Snapshot Service"]
  Route --> LaneEventHandler["Lane Event Handler"]
  LaneEventHandler --> LaneEventService["Lane Event Service"]
  SessionService --> Output["DTO + HTTP Response"]
  PlanService --> Output
  ActivityService --> Output
  SnapshotService --> Output
  LaneEventService --> Output
```

**Diagram sources**
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)
- [server.ts:2630-2680](file://apps/api/src/server.ts#L2630-L2680)
- [server.ts:3426-3785](file://apps/api/src/server.ts#L3426-L3785)
- [server.ts:3785-3950](file://apps/api/src/server.ts#L3785-L3950)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

**Section sources**
- [server.ts:2336-2420](file://apps/api/src/server.ts#L2336-L2420)
- [server.ts:2630-2680](file://apps/api/src/server.ts#L2630-L2680)
- [server.ts:3426-3785](file://apps/api/src/server.ts#L3426-L3785)
- [server.ts:3785-3950](file://apps/api/src/server.ts#L3785-L3950)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

## Performance Considerations
- Request bodies are limited to a small fixed size, protecting the router from oversized payloads.
- Lane event reads use cursor pagination with a configured page limit, reducing large-list overhead.
- Snapshot lists clamp limits to `SNAPSHOT_PAGE_LIMIT` at the service layer, preventing excessive page sizes.
- Idempotent operations such as session end, lane event appends, snapshot publications, and snapshot reviews reduce retry storms by returning success instead of conflict when appropriate.
- DTOs deliberately serialize only wire-visible fields, avoiding accidental exposure of internal storage fields.

## Troubleshooting Guide

### Common Error Patterns
| Symptom | Likely Cause | Resolution |
|---|---|---|
| `invalid_request` on session creation | Missing or invalid `sessionId`, `goal`, or `baseCommit` | Validate the request against `parseCreateSessionBody`. |
| `conflict` with already-exists meaning | Duplicate `sessionId` | Retry with a new client-generated ID. |
| `conflict` with session-closed meaning | Attempting to mutate a closed session | Stop retrying; start a new session. |
| `forbidden` or `not_a_participant` | Caller lacks sufficient session membership | Verify authentication token and workspace membership. |
| `not_found` | Missing workspace, session, or lane scope | Confirm path parameters and resource ownership. |
| Lane event conflict | Stale `runSequence`, wrong event id, or lane left | Inspect `details.reason` and regenerate the event. |
| Version conflict on plan steps | Concurrent plan mutation | Merge the returned current step and retry with updated version. |
| `unsupported` on snapshot endpoints | Snapshot service unavailable | Check feature readiness configuration. |
| `forbidden` on snapshot publish | Not lane actor or attribution mismatch | Verify caller is lane's `actorId` and body's `authorId`/`deviceId` match. |
| `forbidden` on snapshot review | Self-review attempt | Ensure reviewer differs from snapshot author. |
| `invalid_request` on snapshot apply | Target equals source lane | Use a different target lane. |

### Practical Coordination Patterns

#### Session Creation with Initial Plan Steps
1. Create the session with a client-chosen `sessionId`.
2. Add initial plan steps describing the intended work.
3. Optionally add dependencies between steps.
4. Create lanes for agents to execute steps.

#### Lane Handoffs
1. Join a lane as the lane actor.
2. Append lane events to signal progress, checkpoints, or tool results.
3. Update agent status to reflect idle, working, blocked, or completed states.
4. Leave the lane when finished.

#### Checkpoint Management
Use lane events to record durable checkpoints:

```mermaid
flowchart TD
  Start["Start lane"] --> Work["Agent works"]
  Work --> Checkpoint["Append checkpoint event"]
  Checkpoint --> Observe["Other agents or clients read events"]
  Observe --> Resume["Resume from checkpoint"]
  Resume --> Complete["Complete lane"]
  Complete --> Leave["Leave lane"]
```

#### Snapshot Workflow
1. Publish lane work as a snapshot with attribution metadata.
2. List snapshots to review proposed changes.
3. Have a reviewer (not the author) review the snapshot.
4. Record application results, specifying target lane and outcome.

```mermaid
flowchart TD
  Publish["Publish snapshot"] --> List["List snapshots"]
  List --> Review["Review snapshot"]
  Review --> Apply["Record application result"]
  Apply --> Track["Track snapshot state"]
```

**Diagram sources**
- [server.ts:3587-3655](file://apps/api/src/server.ts#L3587-L3655)
- [server.ts:3816-3940](file://apps/api/src/server.ts#L3816-L3940)

#### Agent Coordination Across Lanes
- Each lane has its own `laneSequence` and `runSequence`, allowing multiple agent runs to coexist safely.
- The `latest` field and `caughtUp` flag help consumers detect whether they have consumed all known events.
- Because lane events are not part of the activity log, coordination decisions and agent observations remain cleanly separated.
- Snapshots provide a structured mechanism for sharing work across lanes with proper authorization and audit trails.

**Section sources**
- [server.ts:3587-3655](file://apps/api/src/server.ts#L3587-L3655)
- [server.ts:3816-3940](file://apps/api/src/server.ts#L3816-L3940)
- [lane-events.ts:1-80](file://apps/api/src/lane-events.ts#L1-L80)
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)

## Conclusion
CodeHaven's session, lane, and snapshot API centers on workspace-scoped sessions, lane-scoped agent execution, plan-driven collaboration, and structured change workflows. The router uses consistent validation, authentication, and authorization helpers, while DTOs and error mappers provide stable wire contracts. Sessions hold lanes, plans, and snapshots; activity events coordinate the session, lane events record agent behavior, and snapshots enable publish-review-apply workflows with strict authorization controls. For reliable agent workflows, clients should generate deterministic IDs, respect idempotency semantics, paginate lane events and snapshots, distinguish between agent-reported status and coordination permissions, and follow the structured snapshot lifecycle for cross-lane collaboration.