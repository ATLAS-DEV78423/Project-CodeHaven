# API Reference

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [main.ts](file://apps/api/src/main.ts)
- [index.ts](file://apps/api/src/index.ts)
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [tokens.ts](file://apps/api/src/auth/tokens.ts)
- [sessions.ts](file://apps/api/src/auth/sessions.ts)
- [errors.ts](file://apps/api/src/errors.ts)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [identity.ts](file://apps/api/src/identity.ts)
- [invitations.ts](file://apps/api/src/invitations.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [collaboration-activity.ts](file://apps/api/src/collaboration-activity.ts)
- [collaboration-comments.ts](file://apps/api/src/collaboration-comments.ts)
- [collaboration-presence.ts](file://apps/api/src/collaboration-presence.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [ports.ts](file://apps/api/src/ports.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Authentication and Authorization](#authentication-and-authorization)
4. [API Surface Overview](#api-surface-overview)
5. [Identity and Authentication Endpoints](#identity-and-authentication-endpoints)
6. [Workspace Management Endpoints](#workspace-management-endpoints)
7. [Session Orchestration Endpoints](#session-orchestration-endpoints)
8. [Lane Lifecycle Endpoints](#lane-lifecycle-endpoints)
9. [Memory Operations Endpoints](#memory-operations-endpoints)
10. [Activity Logging Endpoints](#activity-logging-endpoints)
11. [Collaboration Features Endpoints](#collaboration-features-endpoints)
12. [Real-Time Features](#real-time-features)
13. [Error Model](#error-model)
14. [Rate Limiting](#rate-limiting)
15. [Pagination, Filtering, and Sorting](#pagination-filtering-and-sorting)
16. [Versioning and Migration Guidance](#versioning-and-migration-guidance)
17. [Client Integration Patterns](#client-integration-patterns)
18. [Troubleshooting Guide](#troubleshooting-guide)
19. [Conclusion](#conclusion)

## Introduction
CodeHaven’s backend exposes a REST API that coordinates people, plans, memory, lanes, activity, and collaboration around Git-backed sessions. The server composes HTTP routes from typed services and ports; it does not expose the editor tree or raw repository source. Every request is parsed against Zod schemas defined in `@codehaven/contracts`, then authorized against live membership state before touching storage.

The package README describes the backend as containing 52 routes backed by PostgreSQL with row-level security on tenant tables. The API surface is organized into functional areas: identity, workspace management, session orchestration, lane lifecycle, memory operations, activity logging, collaboration features, and real-time streaming.

**Section sources**
- [README.md:1-40](file://README.md#L1-L40)
- [README.md:60-90](file://README.md#L60-L90)
- [main.ts:20-70](file://apps/api/src/main.ts#L20-L70)
- [server.ts:2200-2250](file://apps/api/src/server.ts#L2200-L2250)

## Project Structure
The API implementation lives under `apps/api`. Its composition root reads environment configuration, migrates the database, creates shared ports, and starts an HTTP server. Route definitions are centralized in one switch-based router rather than a framework router, making the endpoint surface explicit. Services encapsulate business logic for sessions, plans, activity, comments, presence, invitations, lanes, and memory. Ports abstract persistence (PostgreSQL or in-memory).

```mermaid
graph TB
    Main["Composition Root<br/>main.ts"] --> Server["HTTP Router<br/>server.ts"]
    Server --> AuthMiddleware["Authentication Middleware<br/>authenticate.ts"]
    Server --> IdentityService["Account & Session Service<br/>auth/sessions.ts"]
    Server --> TokenService["Token Service<br/>auth/tokens.ts"]
    Server --> CollaborationServices["Collaboration Services<br/>sessions/plan/activity/comments/presence/memory"]
    Server --> LaneEventService["Lane Event Service<br/>lane-events.ts"]
    Server --> InvitationService["Invitation Service<br/>invitations.ts"]
    CollaborationServices --> Ports["Persistence Ports<br/>postgres/* adapters"]
    LaneEventService --> Ports
    InvitationService --> Ports
```

**Diagram sources**
- [main.ts:20-70](file://apps/api/src/main.ts#L20-L70)
- [server.ts:2200-2637](file://apps/api/src/server.ts#L2200-L2637)
- [index.ts:1-80](file://apps/api/src/index.ts#L1-L80)

**Section sources**
- [main.ts:20-70](file://apps/api/src/main.ts#L20-L70)
- [server.ts:2200-2637](file://apps/api/src/server.ts#L2200-L2637)
- [index.ts:1-80](file://apps/api/src/index.ts#L1-L80)

## Authentication and Authorization
All protected endpoints require a bearer token issued by the server. The middleware extracts the token, validates it through the token service, and resolves the actor to a user identifier. Tokens carry device-scoped session state; workspace access is resolved at request time from live membership rows rather than from the token itself.

| Aspect | Behavior |
|---|---|
| Transport | Bearer token in the `Authorization` header |
| Issuance | `POST /v1/auth/sign-in`, `POST /v1/auth/email/verify`, OTP flows, and the fixture seam |
| Refresh | `POST /v1/auth/refresh` returns new tokens using a refresh token |
| Actor resolution | Device token → user ID; workspace role → live membership lookup |
| Authorization model | Role-based policy evaluated by the collaboration domain against the caller’s current membership |
| Row-level security | Tenant tables use PostgreSQL RLS so persistence layers enforce per-workspace isolation |
| Fixture seam | `/v1/auth/fixture-session` requires `CODEHAVEN_ALLOW_IDENTITY_HEADERS`; disabled in production |

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Router as "HTTP Router"
    participant Auth as "authenticate()"
    participant Tokens as "Token Service"
    participant Membership as "Live Membership Store"
    participant Service as "Business Service"

    Client->>Router: "Authenticated HTTP request"
    Router->>Auth: "Extract bearer token"
    Auth->>Tokens: "Validate token"
    Tokens-->>Auth: "Device/user context"
    Auth-->>Router: "Actor user ID"
    Router->>Membership: "Resolve workspace role"
    Membership-->>Router: "Role decision"
    Router->>Service: "Authorized call"
    Service-->>Client: "Response"
```

**Diagram sources**
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [tokens.ts](file://apps/api/src/auth/tokens.ts)
- [server.ts:2400-2500](file://apps/api/src/server.ts#L2400-L2500)

**Section sources**
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [tokens.ts](file://apps/api/src/auth/tokens.ts)
- [server.ts:2400-2500](file://apps/api/src/server.ts#L2400-L2500)
- [main.ts:20-70](file://apps/api/src/main.ts#L20-L70)

## API Surface Overview
The server implements a closed set of routes grouped by feature. Optional port groups make each feature area return `unsupported` when its persistence layer is not provisioned.

| Functional Area | Primary Base Path | Required Port Group | Default Availability |
|---|---|---|---|
| Identity | `/v1/auth/*` | Account ports | Available when account ports are wired |
| Workspace bootstrap | `/v1/workspaces*` | Workspace ports | Available when workspace ports are wired |
| Sessions | `/v1/workspaces/:id/sessions*` | Session ports | Available when session ports are wired |
| Plans | `/v1/workspaces/:id/plans*` | Session ports | Available when session ports are wired |
| Activity | `/v1/workspaces/:id/activity*` | Session ports | Available when session ports are wired |
| Comments | `/v1/workspaces/:id/sessions/:sessionId/comments*` | Comment ports | Available after migration 0011 |
| Presence | `/v1/workspaces/:id/presence*` | Presence ports | Available after migration 0012 |
| Lane events | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events*` | Lane event ports | Available after migration 0015 |
| Memory | `/v1/workspaces/:id/memory*` | Memory ports | Available after migration 0013 |
| Real-time tickets | `/v1/realtime/ticket` | Realtime secret | Available when realtime secret is configured |
| Real-time stream | `/v1/realtime/stream` | Session + realtime secret | Available when both are configured |

**Section sources**
- [server.ts:2200-2637](file://apps/api/src/server.ts#L2200-L2637)
- [server.ts:2637-2985](file://apps/api/src/server.ts#L2637-L2985)

## Identity and Authentication Endpoints
These endpoints manage accounts, email verification, OTP challenges, password resets, device sessions, and the test-only fixture seam.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Error Responses |
|---|---:|---:|---|---|---|---|
| Register | `POST /v1/auth/register` | None | Create an unverified account | `{ email, password, displayName?, deviceLabel? }` | `{ registered: true }` | `invalid_request`, `rate_limited`, `unsupported` |
| Verify email code | `POST /v1/auth/email/verify` | None | Verify an email address and issue a user-scoped session | `{ email, code }` | `{ accessToken, refreshToken, expiresAt }` | `unauthorized`, `invalid_request`, `unsupported` |
| Sign in | `POST /v1/auth/sign-in` | None | Authenticate with email and password | `{ email, password }` | `{ accessToken, refreshToken, expiresAt }` | `unauthorized`, `invalid_request`, `unsupported` |
| Request OTP | `POST /v1/auth/otp/request` | None | Send a challenge code | `{ email, purpose }` | `{ requested: true }` | `rate_limited`, `invalid_request`, `unsupported` |
| Verify OTP | `POST /v1/auth/otp/verify` | None | Consume a challenge code | `{ email, purpose, code }` | `{ verified: true }` or session | `unauthorized`, `invalid_request`, `unsupported` |
| Reset request | `POST /v1/auth/password/reset/request` | None | Ask for a password reset | `{ email }` | `{ requested: true }` | `rate_limited`, `invalid_request`, `unsupported` |
| Reset complete | `POST /v1/auth/password/reset/complete` | None | Apply a reset code and new password | `{ email, code, newPassword }` | `{ reset: true }` | `unauthorized`, `invalid_request`, `unsupported` |
| Fixture session | `POST /v1/auth/fixture-session` | Disabled by default | Test-only direct session issuance | `{ userId, workspaceId, role }` | `{ accessToken, refreshToken, expiresAt }` | `unsupported`, `forbidden`, `not_found`, `invalid_request` |
| Refresh token | `POST /v1/auth/refresh` | None | Exchange a refresh token | `{ refreshToken }` | New access/refresh tokens | `unauthorized`, `invalid_request` |

### Validation Rules
- Email is normalized before rate limiting and lookup.
- Registration is limited per normalized email plus client address.
- OTP requests and reset requests are limited per email plus client address.
- Password strength is enforced at the route boundary for registration and reset completion.
- Verification failures collapse unknown accounts, wrong codes, expired codes, reused codes, exhausted attempts, locked accounts, and unverified accounts into the same unauthorized response.

```mermaid
flowchart TD
    Start(["Request"]) --> Parse["Parse JSON body"]
    Parse --> Valid{"Schema valid?"}
    Valid -->|No| Invalid["Return invalid_request"]
    Valid --> RateCheck["Check identity rate limit"]
    RateCheck --> Throttled{"Throttled?"}
    Throttled -->|Yes| Limited["Return rate_limited"]
    Throttled -->|No| ServiceCall["Call account service"]
    ServiceCall --> Outcome{"Success?"}
    Outcome -->|No| Unauthorized["Return unauthorized"]
    Outcome -->|Yes| IssueSession["Issue user-scoped session"]
    IssueSession --> Tokens["Return access + refresh tokens"]
```

**Diagram sources**
- [server.ts:2637-2985](file://apps/api/src/server.ts#L2637-L2985)
- [server.ts:3000-3150](file://apps/api/src/server.ts#L3000-L3150)

**Section sources**
- [server.ts:2637-2985](file://apps/api/src/server.ts#L2637-L2985)
- [server.ts:3000-3150](file://apps/api/src/server.ts#L3000-L3150)
- [errors.ts](file://apps/api/src/errors.ts)

## Workspace Management Endpoints
Workspace routes bootstrap workspaces, manage members, link repositories, and bind devices to workspaces. They require the workspace port group; without it, they return `unsupported`.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Create workspace | `POST /v1/workspaces` | Required | Bootstrap a workspace | Workspace creation schema | Workspace metadata | Requires workspace ports |
| List memberships | `GET /v1/workspaces/:id/memberships` | Required | Read workspace membership list | No body | Membership records | Authorizes against live membership |
| Add member | `POST /v1/workspaces/:id/memberships` | Required | Invite or add a member | Member input | Membership result | Requires membership write port |
| Remove member | `DELETE /v1/workspaces/:id/memberships/:userId` | Required | Remove a workspace member | No body | Deletion confirmation | Requires membership write port |
| Link repository | `POST /v1/workspaces/:id/repository` | Required | Record repository identity | Canonical remote URL schema | Repository link record | Requires repository link port |
| Select workspace | `POST /v1/workspaces/:id/select` | Required | Bind device session to workspace role | No body | Updated session context | Requires workspace port |

### Authorization Policies
- Workspace creation requires the calling device to have permission to create a workspace.
- Membership changes require a write role on the workspace.
- Repository linking requires repository-related permissions.
- Device selection binds the current device’s session to a workspace where the caller has a live role.

**Section sources**
- [server.ts:2200-2250](file://apps/api/src/server.ts#L2200-L2250)
- [server.ts:2600-2700](file://apps/api/src/server.ts#L2600-L2700)
- [ports.ts](file://apps/api/src/ports.ts)

## Session Orchestration Endpoints
Session endpoints coordinate participants, lanes, handoffs, status, and lifecycle transitions. They require session ports and authenticate every request.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Error Codes |
|---|---:|---:|---|---|---|---|
| Create session | `POST /v1/workspaces/:id/sessions` | Required | Start a collaboration session | `{ sessionId?, actorId?, metadata? }` | Session reference | `invalid_request`, `conflict`, `forbidden` |
| Join session | `POST /v1/workspaces/:id/sessions/:sessionId/join` | Required | Join an existing session | Participant input | Session view | `conflict`, `not_found`, `forbidden` |
| Leave session | `POST /v1/workspaces/:id/sessions/:sessionId/leave` | Required | Leave a session | No body | Session update | `closed`, `conflict` |
| Close session | `POST /v1/workspaces/:id/sessions/:sessionId/close` | Required | Terminate a session | No body | Closed session view | `closed`, `forbidden` |
| Update session status | `PATCH /v1/workspaces/:id/sessions/:sessionId/status` | Required | Change session status | Status input | Updated session | `invalid_request`, `conflict` |
| Get session | `GET /v1/workspaces/:id/sessions/:sessionId` | Required | Read session state | No body | Session view | `not_found` |
| List sessions | `GET /v1/workspaces/:id/sessions` | Required | List sessions visible to actor | Pagination query params | Paginated sessions | `not_found` |

### Session State Transitions
```mermaid
stateDiagram-v2
    [*] --> Creating : "create"
    Creating --> Active : "join"
    Creating --> Closed : "close"
    Active --> Closing : "leave close"
    Active --> Closed : "close"
    Closing --> Closed : "confirm"
    Closed --> [*]
```

**Diagram sources**
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [server.ts:2400-2500](file://apps/api/src/server.ts#L2400-L2500)

**Section sources**
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [server.ts:2400-2500](file://apps/api/src/server.ts#L2400-L2500)

## Lane Lifecycle Endpoints
Lane endpoints manage lane creation, joining, detachment, and durable lane-event ingestion and replay. Lane events are intentionally separate from the coordination activity log.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Create lane | `POST /v1/workspaces/:id/sessions/:sessionId/lanes` | Required | Create a lane in a session | Lane input | Lane reference | Requires lane port |
| Join lane | `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/join` | Required | Join a lane | Participant input | Lane view | Requires lane port |
| Detach lane worktree | `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/detach-worktree` | Required | Detach a lane’s worktree | Worktree metadata input | Lane update | Requires lane port |
| Append lane event | `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events` | Required | Ingest a durable lane event | `{ id, kind, payload }` | Accepted event | Requires lane event port |
| Read lane events | `GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events` | Required | Replay lane events | `after`, `limit` | Paginated events | Requires lane event port |

### Lane Event Processing Flow
```mermaid
flowchart TD
    Start(["Append event"]) --> Validate["Validate envelope"]
    Validate --> Owned{"Caller owns lane?"}
    Owned -->|No| Forbidden["Return forbidden"]
    Owned -->|Yes| Live{"Caller is live participant?"}
    Live -->|No| Forbidden
    Live -->|Yes| Deduplicate{"Event ID unique?"}
    Deduplicate -->|No| Conflict["Return conflict"]
    Deduplicate -->|Yes| Append["Append to lane event log"]
    Append --> Success["Return accepted"]
```

**Diagram sources**
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

**Section sources**
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

## Memory Operations Endpoints
Memory endpoints persist structured memory items scoped to a workspace. They require memory ports and evaluate access against a role-based memory policy derived from the caller’s live membership.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Create memory | `POST /v1/workspaces/:id/memory` | Required | Persist a memory item | Memory claim input | Memory reference | Requires memory port |
| Read memory | `GET /v1/workspaces/:id/memory/:memoryId` | Required | Read a memory item | No body | Memory view | Requires memory port |
| Update memory | `PATCH /v1/workspaces/:id/memory/:memoryId` | Required | Update a memory item | Partial memory input | Updated memory view | Requires memory port |
| Delete memory | `DELETE /v1/workspaces/:id/memory/:memoryId` | Required | Remove a memory item | No body | Deletion confirmation | Requires memory port |
| List memory | `GET /v1/workspaces/:id/memory` | Required | List memory items | Query filters | Paginated memory list | Requires memory port |

### Memory Policy
Access decisions are delegated to the collaboration memory service, which applies `createRoleMemoryPolicy`. Requests carrying credentials in memory payloads are rejected by the store contract.

**Section sources**
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

## Activity Logging Endpoints
Activity endpoints record and replay a session’s coordination activity log. The log uses sequence numbers and cursors for bounded progressive replay.

| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Append activity | `POST /v1/workspaces/:id/activity` | Required | Append a coordination event | Activity event input | Accepted event | Requires activity port |
| Replay activity | `GET /v1/workspaces/:id/activity` | Required | Replay activity from cursor | `after`, `limit` | Pagated activity records | Requires activity port |

### Sequence Validation
```mermaid
flowchart TD
    Start(["Append activity"]) --> Validate["Validate event shape"]
    Validate --> NextSeq{"Expected next sequence?"}
    NextSeq -->|No| SequenceError["Return sequence error"]
    NextSeq -->|Yes| Store["Store activity event"]
    Store --> Tail["Update tail position"]
    Tail --> Success["Return accepted"]
```

**Diagram sources**
- [collaboration-activity.ts](file://apps/api/src/collaboration-activity.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

**Section sources**
- [collaboration-activity.ts](file://apps/api/src/collaboration-activity.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

## Collaboration Features Endpoints
Collaboration includes plan steps, comments, and presence.

### Plan Steps
| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Create plan step | `POST /v1/workspaces/:id/plans` | Required | Add a plan step | Plan step input | Step reference | Requires plan port |
| Add dependency | `POST /v1/workspaces/:id/plans/dependencies` | Required | Link plan steps | Dependency input | Dependency reference | Cycle detection required |
| Resolve step | `PATCH /v1/workspaces/:id/plans/steps/:stepId/resolved` | Required | Mark a step resolved | Resolution input | Updated step | Requires plan port |
| List plan steps | `GET /v1/workspaces/:id/plans` | Required | Read plan steps | `stepId?`, `includeResolved?` | Plan step collection | Requires plan port |

### Comments
| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Create comment | `POST /v1/workspaces/:id/sessions/:sessionId/comments` | Required | Add a comment | `{ body, anchor }` | Comment view | Requires comment port |
| List comments | `GET /v1/workspaces/:id/sessions/:sessionId/comments` | Required | List comments | Query filters | Paginated comments | Requires comment port |
| Resolve comment | `PATCH /v1/workspaces/:id/sessions/:sessionId/comments/:commentId` | Required | Mark comment resolved | Resolution input | Updated comment | Requires comment port |

### Presence
| Endpoint | Method | Authentication | Description | Request Schema | Response Schema | Notes |
|---|---:|---:|---|---|---|---|
| Publish presence | `POST /v1/workspaces/:id/presence` | Required | Announce presence | Presence input | Acknowledgement | Requires presence port |
| List presence | `GET /v1/workspaces/:id/presence` | Required | Read active presence | Query filters | Presence list | Requires presence port |

**Section sources**
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [collaboration-comments.ts](file://apps/api/src/collaboration-comments.ts)
- [collaboration-presence.ts](file://apps/api/src/collaboration-presence.ts)
- [server.ts:2500-2600](file://apps/api/src/server.ts#L2500-L2600)

## Real-Time Features
CodeHaven provides two real-time capabilities: ticket minting and an SSE stream.

| Feature | Endpoint | Authentication | Description | Response |
|---|---|---|---|---|
| Ticket minting | `POST /v1/realtime/ticket` | Required | Mint a signed ticket for a workspace | Signed ticket payload |
| Stream | `GET /v1/realtime/stream` | Required via ticket | Subscribe to activity and optional lane events | SSE events |

### Ticket-Based Authentication Flow
```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Server as "Realtime Server"
    participant Signer as "Ticket Signer"
    participant Stream as "SSE Stream"

    Client->>Server: "POST /v1/realtime/ticket { workspaceId }"
    Server->>Signer: "Mint signed ticket"
    Signer-->>Server: "Signed ticket"
    Server-->>Client: "{ ticket }"

    Client->>Server: "GET /v1/realtime/stream?ticket=..."
    Server->>Signer: "Verify ticket signature"
    Signer-->>Server: "Valid workspace"
    Server->>Stream: "Open SSE channel"
    Stream-->>Client: "activity: ..."
    Stream-->>Client: "lanes: ... (optional)"
```

**Diagram sources**
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [server.ts:2600-2637](file://apps/api/src/server.ts#L2600-L2637)

**Section sources**
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [server.ts:2600-2637](file://apps/api/src/server.ts#L2600-L2637)

## Error Model
Every failure is returned as a JSON envelope produced by the error helper. The envelope contains a machine-readable error code and a human-readable message. Some responses also include `details` for actionable information such as expected sequence numbers or conflicting row data.

| Error Code | Meaning | Typical HTTP Status | Example Context |
|---|---|---:|---|
| `invalid_request` | Request body or path parameter failed validation | 400 | Malformed JSON, missing fields, invalid UUID |
| `unauthorized` | Authentication failed or credentials were rejected | 401 | Wrong password, expired code, revoked device |
| `forbidden` | Caller lacks permission for the action | 403 | Claimed role mismatch, insufficient workspace role |
| `not_found` | Resource does not exist | 404 | Missing workspace, session, lane, or memory item |
| `conflict` | Optimistic concurrency or duplicate resource | 409 | Stale session state, duplicate event ID, duplicate plan dependency |
| `rate_limited` | Too many attempts within a window | 429 | Registration, OTP, reset, or accept throttling |
| `unsupported` | Feature not provisioned | 501 | Missing port group or migration |
| `internal_error` | Unexpected server-side failure | 500 | Unhandled exception |

```mermaid
classDiagram
    class ApiError {
        +string code
        +string message
        +object details?
        +number status
    }
```

**Diagram sources**
- [errors.ts](file://apps/api/src/errors.ts)
- [server.ts:200-250](file://apps/api/src/server.ts#L200-L250)

**Section sources**
- [errors.ts](file://apps/api/src/errors.ts)
- [server.ts:200-250](file://apps/api/src/server.ts#L200-L250)

## Rate Limiting
Rate limits protect sensitive surfaces: registration, invitation acceptance, OTP requests, and password reset requests. Limits are keyed by route, normalized email, and client TCP peer address. A constant fallback key is used when no peer address is available.

| Surface | Default Window | Default Limit | Key |
|---|---:|---:|---|
| Workspace creation | 1 hour | 10 | Per authenticated actor |
| Invitation acceptance | 1 minute | 5 | Per authenticated actor |
| Registration | 1 hour | 5 | Per normalized email + client address |
| OTP request | 1 hour | 5 | Per normalized email + client address |
| Reset request | 1 hour | 5 | Per normalized email + client address |

Clients should respect retry-after semantics implied by the rate limit response and avoid probing different emails to enumerate accounts.

**Section sources**
- [server.ts:3150-3350](file://apps/api/src/server.ts#L3150-L3350)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)

## Pagination, Filtering, and Sorting
Most collection endpoints support cursor pagination through `after` and `limit`. Lane events and activity logs use cursors because clients may poll them during replay.

| Parameter | Type | Description | Default |
|---|---|---|---:|
| `after` | string or number | Cursor indicating the last seen record | `0` |
| `limit` | number | Maximum records to return | Defined per feature (`LANE_EVENT_PAGE_LIMIT`, `DEFAULT_ACTIVITY_LIMIT`) |
| `stepId` | string | Filter plan steps by step identifier | None |
| `includeResolved` | boolean string | Include resolved plan steps | `false` |
| `sessionId` | string | Filter activity or presence by session | None |

Sorting is not explicitly exposed as a query parameter across the documented routes; ordering is determined by the underlying service or store. Clients should rely on cursor semantics rather than assuming stable sort order beyond what the service guarantees.

**Section sources**
- [server.ts:3600-3650](file://apps/api/src/server.ts#L3600-L3650)
- [server.ts:4000-4050](file://apps/api/src/server.ts#L4000-L4050)
- [server.ts:4250-4300](file://apps/api/src/server.ts#L4250-L4300)

## Versioning and Migration Guidance
The API version prefix is `/v1`. Features gated by database migrations return `unsupported` until the deployment applies the corresponding migration.

| Migration | Feature | Behavior Without Migration |
|---|---|---|
| 0011 | Comments | Returns `unsupported` |
| 0012 | Presence | Returns `unsupported` |
| 0013 | Memory | Returns `unsupported` |
| 0015 | Lane events | Returns `unsupported` |

### Migration Strategy
- Deploy migrations before starting the API.
- Treat `unsupported` as a missing feature, not a transient error.
- Upgrade clients incrementally if future versions introduce breaking changes.
- Use feature detection by inspecting `unsupported` responses rather than parsing version fragments.

**Section sources**
- [server.ts:220-280](file://apps/api/src/server.ts#L220-L280)
- [server.ts:2200-2637](file://apps/api/src/server.ts#L2200-L2637)

## Client Integration Patterns

### Curl Examples
```bash
# Register
curl -X POST https://localhost:8080/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"secure-passphrase"}'

# Sign in
curl -X POST https://localhost:8080/v1/auth/sign-in \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"secure-passphrase"}'

# Create workspace
curl -X POST https://localhost:8080/v1/workspaces \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'

# Create session
curl -X POST https://localhost:8080/v1/workspaces/WORKSPACE_ID/sessions \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"actorId":"ACTOR_ID"}'

# Append lane event
curl -X POST https://localhost:8080/v1/workspaces/WORKSPACE_ID/sessions/SESSION_ID/lanes/LANE_ID/events \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"id":"event-id","kind":"commit","payload":{}}'

# Request realtime ticket
curl -X POST https://localhost:8080/v1/realtime/ticket \
  -H "Authorization: Bearer ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"workspaceId":"WORKSPACE_ID"}'

# Open SSE stream
curl -N "https://localhost:8080/v1/realtime/stream?ticket=TICKET"
```

### TypeScript Client Usage Patterns
- Import the public API surface from `@codehaven/api`.
- Validate all request bodies against the exported Zod schemas from `@codehaven/contracts`.
- Handle `unsupported` responses by disabling optional features.
- Retry only safe read operations with backoff; treat conflicts as optimistic concurrency failures requiring re-read.
- Store refresh tokens securely and refresh before access-token expiration.
- For real-time features, obtain a ticket first, verify it locally if needed, then open the SSE stream.

```typescript
import { createApiServer } from "@codehaven/api";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const server = createApiServer({
  ports: {
    devices: /* token port */,
    memberships: /* membership port */,
  },
  invitationPorts: /* optional */,
  workspacePorts: /* optional */,
  sessionPorts: /* optional */,
  commentPorts: /* optional */,
  presencePorts: /* optional */,
  laneEventPorts: /* optional */,
  memoryPorts: /* optional */,
  realtimeSecret: process.env.CODEHAVEN_REALTIME_SECRET,
});
```

**Section sources**
- [index.ts:1-200](file://apps/api/src/index.ts#L1-L200)
- [main.ts:120-200](file://apps/api/src/main.ts#L120-L200)

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| All routes return `unsupported` | Database URL missing or ports not wired | Set `DATABASE_URL`; ensure port groups are provided |
| Authentication always fails | Invalid bearer token or expired refresh token | Re-sign in or refresh token |
| Registration returns `rate_limited` | Too many registration attempts | Wait for the window to expire |
| OTP verification returns `unauthorized` | Wrong, expired, reused, exhausted, or wrong-purpose code | Request a fresh code |
| Lane event append returns `conflict` | Duplicate event ID or stale lane state | Use a unique event ID and retry with updated lane state |
| Activity replay returns `sequence error` | Producer fell behind expected sequence | Resync from the known tail or start from the latest cursor |
| Realtime ticket returns `unsupported` | Realtime secret not configured | Configure `CODEHAVEN_REALTIME_SECRET` |
| SSE stream closes unexpectedly | Membership changed or stream refresh boundary reached | Reopen the stream with a fresh ticket |

**Section sources**
- [server.ts:200-280](file://apps/api/src/server.ts#L200-L280)
- [server.ts:2600-2637](file://apps/api/src/server.ts#L2600-L2637)
- [errors.ts](file://apps/api/src/errors.ts)

## Conclusion
CodeHaven’s REST API is a tightly controlled surface where every mutation authenticates the caller, authorizes against live membership, validates inputs with Zod, and persists through typed ports. Optional feature groups provide graceful degradation: deployments without a migration or port group answer `unsupported` rather than silently accepting requests. Security-sensitive paths are rate-limited, enumeration-safe, and designed so errors do not reveal private account state. Real-time communication extends the REST surface with ticket-signed SSE streams for activity and optional lane events.