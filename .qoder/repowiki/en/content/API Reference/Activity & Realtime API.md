# Activity & Realtime API

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [collaboration-activity.ts](file://apps/api/src/collaboration-activity.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [errors.ts](file://apps/api/src/errors.ts)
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
This document describes CodeHaven’s activity logging and real-time communication endpoints. It covers:

- Paginated activity streams for a workspace.
- Lane-specific event ingestion and replay.
- Plan step creation and querying within a session.
- Ticket minting for server-sent events (SSE).
- SSE event formats, ticket signing, reconnection behavior, and performance guidance.

The endpoints are implemented in the API server and delegate to domain services that enforce authorization, validation, persistence, and retry semantics.

## Project Structure
The relevant code is concentrated under `apps/api/src`:

- Route handlers and DTOs live in the main server file.
- Realtime ticket signing and verification live in a dedicated module.
- The SSE transport lives in its own stream module.
- Domain services implement activity, lane events, and plan logic.
- Ports define persistence contracts.
- Errors map domain codes to HTTP status codes and envelopes.

```mermaid
graph TB
  Client["Client"] --> Server["API Server<br/>Route Handlers"]
  Server --> ActivityService["Collaboration Activity Service"]
  Server --> LaneEventService["Lane Event Service"]
  Server --> PlanService["Plan Service"]
  Server --> TicketMinter["Realtime Ticket Minter"]
  Server --> SSEStream["SSE Stream"]
  ActivityService --> Ports["Persistence Ports"]
  LaneEventService --> Ports
  PlanService --> Ports
  SSEStream --> ActivityPort["Activity Port"]
  SSEStream --> MembershipPort["Membership Port"]
  SSEStream --> LaneTail["Lane Tail Port"]
```

**Diagram sources**
- [server.ts:4280-4350](file://apps/api/src/server.ts#L4280-L4350)
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [server.ts:3587-3660](file://apps/api/src/server.ts#L3587-L3660)
- [server.ts:3815-3890](file://apps/api/src/server.ts#L3815-L3890)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [ports.ts:1-260](file://apps/api/src/ports.ts#L1-L260)

**Section sources**
- [server.ts:1210-2203](file://apps/api/src/server.ts#L1210-L2203)
- [server.ts:3290-4350](file://apps/api/src/server.ts#L3290-L4350)

## Core Components

### Activity Logging
- **Endpoint:** `GET /v1/workspaces/:id/activity`
- **Authentication:** Bearer token bound to the workspace; validated through the session caller helper.
- **Query parameters:**
  - `after`: numeric cursor identifying the last event seen.
  - `limit`: page size; defaults to the configured default and is clamped by the service.
- **Response:** JSON object containing:
  - `events`: array of serialized activity events.
  - `nextCursor`: cursor for the next page.
  - `latest`: highest known workspace sequence number.
  - `caughtUp`: boolean indicating whether the client has reached the current head.
- **Errors:**
  - Invalid or missing pagination parameters return an invalid request error.
  - Authorization failures return forbidden.
  - Persistence or lookup failures map to domain error responses.

**Section sources**
- [server.ts:4280-4314](file://apps/api/src/server.ts#L4280-L4314)
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [collaboration-activity.ts:200-230](file://apps/api/src/collaboration-activity.ts#L200-L230)

### Lane Events
- **Write endpoint:** `POST /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events`
  - Requires session-scoped authorization and lane ownership.
  - Accepts a strictly shaped lane event envelope.
  - Returns `201` with the stored record for both first writes and idempotent retries.
  - Conflicts return `409` with a machine-readable reason.
- **Read endpoint:** `GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events`
  - Requires session read authorization.
  - Supports `after` and `limit` cursor-based pagination.
  - Returns events, `nextCursor`, `latest`, and `caughtUp`.

**Section sources**
- [server.ts:3587-3660](file://apps/api/src/server.ts#L3587-L3660)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

### Plan Steps
- **Create endpoint:** `POST /v1/workspaces/:id/sessions/:sessionId/plan/steps`
  - Requires session authorization.
  - Body includes at least `stepId` and `title`, plus optional `ordinal` and `laneId`.
  - Returns `201` with the created step.
- **Read endpoint:** `GET /v1/workspaces/:id/sessions/:sessionId/plan`
  - Returns the full plan view: steps and dependencies.
- **Update endpoint:** `POST /v1/workspaces/:id/sessions/:sessionId/plan/steps/:stepId/update`
  - Requires optimistic concurrency via `expectedVersion`.
  - Returns `409` with current state on version conflict.

The user-facing query requested as `/v1/workspaces/:id/plan/steps` is not present in the route table. The active surface is session-scoped under `/v1/workspaces/:id/sessions/:sessionId/plan/steps`.

**Section sources**
- [server.ts:3815-3890](file://apps/api/src/server.ts#L3815-L3890)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)

### Real-Time Tickets
- **Endpoint:** `POST /v1/realtime/ticket`
- **Authentication:** Bearer token required.
- **Authorization:**
  - The device must be bound to a workspace.
  - The member must still be live and not removed at mint time.
- **Response:**
  - `ticket`: signed bearer string.
  - `expiresAt`: authoritative expiry derived from the server clock and TTL.
- **Error conditions:**
  - Missing realtime secret returns unsupported.
  - User-scoped device without workspace returns forbidden.
  - Removed or absent membership returns forbidden.

**Section sources**
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)

### SSE Transport
- **Transport:** Server-sent events over HTTP.
- **Content type:** `text/event-stream; charset=utf-8`.
- **Headers:** No cache, no transform, keep-alive, and proxy buffering disabled.
- **Events:**
  - `retry`: reconnect hint sent before other frames.
  - `ready`: capability frame indicating whether lane notifications are available.
  - `activity`: durable activity events with `id:` based on `workspaceSequence`.
  - `lane`: lane movement notification without `id:`; durability is inside the payload.
  - `revoked`: membership removal during the connection.
- **Heartbeat:** Comment frames keep idle connections alive.

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Server as "API Server"
    participant Auth as "Session Caller"
    participant Activity as "Activity Service"
    participant Lane as "Lane Event Service"
    participant Plan as "Plan Service"
    participant RT as "Realtime Ticket Module"
    participant Stream as "SSE Stream"

    Client->>Server: "GET /v1/workspaces/:id/activity?after=&limit="
    Server->>Auth: "Validate session and workspace"
    Auth-->>Server: "Caller context"
    Server->>Activity: "Read after + limit"
    Activity-->>Server: "Page with cursors"
    Server-->>Client: "JSON {events, nextCursor, latest, caughtUp}"

    Client->>Server: "POST /v1/realtime/ticket"
    Server->>Auth: "Authenticate and select workspace"
    Server->>RT: "Mint HMAC-SHA256 ticket"
    RT-->>Server: "{ticket, expiresAt}"
    Server-->>Client: "Ticket response"

    Client->>Server: "GET /v1/workspaces/:id/events?ticket="
    Server->>RT: "Verify ticket signature and claims"
    RT-->>Server: "Claims or rejected"
    Server->>Stream: "Attach SSE stream"
    Stream-->>Client: "SSE: retry, ready, activity, lane"
```

**Diagram sources**
- [server.ts:4280-4350](file://apps/api/src/server.ts#L4280-L4350)
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

## Detailed Component Analysis

### GET /v1/workspaces/:id/activity

| Aspect | Specification |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/activity` |
| Authentication | Bearer token bound to the workspace |
| Query parameters | `after` (numeric cursor), `limit` (page size) |
| Success response | `{ events, nextCursor, latest, caughtUp }` |
| Error responses | Invalid request when pagination is malformed; forbidden when not authorized; domain errors mapped to standard HTTP codes |

#### Request flow

```mermaid
flowchart TD
  Start(["Request"]) --> ParseParams["Parse 'after' and 'limit'"]
  ParseParams --> Valid{"Both parameters valid?"}
  Valid -->|No| Invalid["Return invalid_request"]
  Valid -->|Yes| Authorize["Resolve session caller"]
  Authorize --> CallService["Call activity.read()"]
  CallService --> Result{"Result ok?"}
  Result -->|No| MapError["Map domain error to HTTP response"]
  Result -->|Yes| Serialize["Serialize events"]
  Serialize --> Respond["Send 200 with events, nextCursor, latest, caughtUp"]
  MapError --> End(["End"])
  Invalid --> End
  Respond --> End
```

**Diagram sources**
- [server.ts:4280-4314](file://apps/api/src/server.ts#L4280-L4314)
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)

#### Response fields

| Field | Type | Meaning |
|---|---|---|
| `eventId` | string | Producer-supplied event identifier |
| `actorId` | string | Actor who produced the coordination event |
| `type` | string | Coordination event type |
| `schemaVersion` | string | Event schema version |
| `workspaceSequence` | number | Server-assigned global ordering number |
| `payload` | object | Coordination event payload |
| `occurredAt` | string | Producer timestamp |
| `recordedAt` | string | Server-side recording timestamp |
| `sessionId` | string, optional | Session associated with the event |
| `sessionSequence` | number, optional | Producer session sequence |
| `laneId` | string, optional | Lane associated with the event |

**Section sources**
- [server.ts:1768-1820](file://apps/api/src/server.ts#L1768-L1820)
- [server.ts:4280-4314](file://apps/api/src/server.ts#L4280-L4314)
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)

### GET /v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events

| Aspect | Specification |
|---|---|
| Method | `GET` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/lanes/:laneId/events` |
| Authentication | Bearer token with session read permission |
| Query parameters | `after` (exclusive lane cursor), `limit` (page size) |
| Success response | `{ events, nextCursor, latest, caughtUp }` |
| Error responses | Invalid request when pagination is malformed; forbidden or not found when scope is invalid; domain error otherwise |

#### Lane event serialization

| Field | Type | Meaning |
|---|---|---|
| `eventId` | string | Provider event identifier |
| `runId` | string | Agent run identifier |
| `runSequence` | number | Provider-provided run sequence |
| `laneSequence` | number | Durable lane cursor |
| `type` | string | Lane event type |
| `agentState` | string | Normalized agent state |
| `occurredAt` | string | Provider timestamp |
| `recordedAt` | string | Server recording timestamp |
| `detail` | string, optional | Optional bounded detail |
| `changedPaths` | string[], optional | Optional repository-relative paths |

**Section sources**
- [server.ts:3619-3660](file://apps/api/src/server.ts#L3619-L3660)
- [server.ts:1460-1489](file://apps/api/src/server.ts#L1460-L1489)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

### POST /v1/workspaces/:id/sessions/:sessionId/plan/steps

| Aspect | Specification |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/workspaces/:id/sessions/:sessionId/plan/steps` |
| Authentication | Bearer token with session write permission |
| Request body | `{ stepId, title, ordinal?, laneId? }` |
| Success response | `201` with the created step |
| Error responses | Invalid request for malformed body; forbidden or not found for invalid scope; version or cycle conflicts map to `409` where applicable |

#### Plan step serialization

| Field | Type | Meaning |
|---|---|---|
| `stepId` | string | Step identifier |
| `sessionId` | string | Owning session |
| `ordinal` | number | Ordering key |
| `title` | string | Human-readable title |
| `state` | string | Step lifecycle state |
| `version` | number | Optimistic concurrency version |
| `createdBy` | string | Creator identifier |
| `createdAt` | string | Creation timestamp |
| `updatedAt` | string | Update timestamp |
| `laneId` | string, optional | Associated lane |

**Section sources**
- [server.ts:3815-3890](file://apps/api/src/server.ts#L3815-L3890)
- [server.ts:1622-1768](file://apps/api/src/server.ts#L1622-L1768)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)

### POST /v1/realtime/ticket

| Aspect | Specification |
|---|---|
| Method | `POST` |
| URL pattern | `/v1/realtime/ticket` |
| Authentication | Bearer token |
| Request body | None; any provided body is ignored |
| Success response | `{ ticket, expiresAt }` |
| Error responses | Unsupported when realtime is not configured; forbidden when the device has no workspace or membership was removed |

#### Ticket format

A ticket is a dot-separated value:

- Base64url-encoded JSON payload.
- Dot separator.
- Base64url HMAC-SHA256 signature computed over the exact payload text.

The payload contains:

| Field | Type | Meaning |
|---|---|---|
| `ticketId` | string | Unique ticket identifier |
| `workspaceId` | string | Workspace scope |
| `userId` | string | User identity |
| `deviceId` | string | Device identity |
| `expiresAt` | string | Server-derived expiry |

The server derives `expiresAt` from its own clock and a fixed TTL; callers cannot extend it.

```mermaid
flowchart TD
  Start(["Mint Ticket"]) --> CheckSecret["Check realtime secret exists"]
  CheckSecret --> SecretOk{"Secret present?"}
  SecretOk -->|No| Unsupported["Return unsupported"]
  SecretOk -->|Yes| Authenticate["Authenticate bearer token"]
  Authenticate --> HasWorkspace{"Actor has workspaceId?"}
  HasWorkspace -->|No| Forbidden1["Return forbidden"]
  HasWorkspace -->|Yes| CheckMembership["Re-read live membership"]
  CheckMembership --> MemberOk{"Member exists and not removed?"}
  MemberOk -->|No| Forbidden2["Return forbidden"]
  MemberOk --> Sign["Build claims and sign HMAC-SHA256(payload, secret)"]
  Sign --> Response["Return ticket and expiresAt"]
  Unsupported --> End(["End"])
  Forbidden1 --> End
  Forbidden2 --> End
  Response --> End
```

**Diagram sources**
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)

**Section sources**
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)

### SSE Event Stream

| Aspect | Specification |
|---|---|
| Protocol | Server-sent events |
| URL pattern | `/v1/workspaces/:id/events` |
| Authentication | Short-lived ticket passed as `Authorization: Bearer <ticket>` or query parameter `ticket`; header takes precedence |
| Initial frames | `retry`, then `ready` |
| Activity events | Named `activity`, with `id: <workspaceSequence>` |
| Lane events | Named `lane`, without `id:`; durability uses `event.laneSequence` |
| Revocation | Named `revoked` with reason `membership-removed` |
| Heartbeats | SSE comment frames |

#### Reconnection semantics

- Activity events use `id:` so browsers send `Last-Event-ID` on reconnect.
- Lane events intentionally omit `id:` so their internal `laneSequence` is not confused with the activity cursor.
- If a membership is removed while connected, the server closes the stream after sending `event: revoked`.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Server as "API Server"
    participant Verifier as "Ticket Verifier"
    participant Stream as "SSE Stream"

    Client->>Server: "GET /v1/workspaces/:id/events?ticket=..."
    Server->>Verifier: "Verify ticket"
    Verifier-->>Server: "Valid or rejected"
    Server->>Stream: "Attach with workspaceId, userId, after"
    Stream-->>Client: "retry"
    Stream-->>Client: "ready { lanes: bool }"
    loop Poll
      Stream-->>Client: "id: N\\nevent: activity\\ndata: {...}"
      Stream-->>Client: "event: lane\\ndata: { laneSequence, ... }"
    end
    Note over Stream: Close with 'revoked' if membership is removed
```

**Diagram sources**
- [server.ts:4314-4350](file://apps/api/src/server.ts#L4314-L4350)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)

**Section sources**
- [server.ts:4314-4350](file://apps/api/src/server.ts#L4314-L4350)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)

## Dependency Analysis

```mermaid
classDiagram
  class Server {
    +routeHandlers
    +sendJson()
    +sendError()
  }

  class CollaborationActivityService {
    +append(input)
    +read(input)
  }

  class LaneEventService {
    +append(input)
    +read(input)
  }

  class CollaborationPlanService {
    +readPlan(ref)
    +createStep(input)
    +updateStep(input)
  }

  class RealtimeModule {
    +mintRealtimeTicket()
    +verifyRealtimeTicket()
  }

  class RealtimeStream {
    +attach(input)
  }

  class Ports {
    <<interface>>
  }

  Server --> CollaborationActivityService : "uses"
  Server --> LaneEventService : "uses"
  Server --> CollaborationPlanService : "uses"
  Server --> RealtimeModule : "uses"
  Server --> RealtimeStream : "uses"
  CollaborationActivityService --> Ports : "persists"
  LaneEventService --> Ports : "persists"
  CollaborationPlanService --> Ports : "persists"
  RealtimeStream --> Ports : "reads activity and membership"
```

**Diagram sources**
- [server.ts:3290-4350](file://apps/api/src/server.ts#L3290-L4350)
- [collaboration-activity.ts:1-230](file://apps/api/src/collaboration-activity.ts#L1-L230)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [collaboration-plan.ts:1-428](file://apps/api/src/collaboration-plan.ts#L1-L428)
- [realtime.ts:1-208](file://apps/api/src/realtime.ts#L1-L208)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [ports.ts:1-260](file://apps/api/src/ports.ts#L1-L260)

**Section sources**
- [ports.ts:1-260](file://apps/api/src/ports.ts#L1-L260)

## Performance Considerations

### Large Event Streams
- Activity pages are limited by a configurable default and clamped by the service. Clients should paginate using `nextCursor`.
- The SSE stream polls activity in batches rather than emitting one event per poll burst, reducing large-frame pressure.
- Lane changes are polled separately and deduplicated by `laneSequence`; duplicates are expected and should be ignored by the client.
- SSE disables caching and compression-friendly headers to avoid proxy buffering delays.

### Client Reconnection Strategy
- Honor the initial `retry` frame when reconnecting.
- For activity gaps, rely on `id:` and let the browser send `Last-Event-ID`.
- For lane events, do not treat the activity cursor as lane authority; persist and resume using `event.laneSequence`.
- Treat `event: revoked` as terminal; do not retry automatically because the membership is gone.
- Implement exponential backoff for transient network failures but reset on successful receipt of `ready`.

### Idempotency and Conflicts
- Lane event writes return `201` for both first writes and retries, so clients can safely retry dropped responses.
- Conflict responses include a machine-readable reason; clients should not blindly retry without changing identifiers or sequences.
- Plan updates require `expectedVersion`; clients must merge the returned current state instead of blind retry.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Error Responses

| Condition | HTTP Status | Error Code | Guidance |
|---|---:|---|---|
| Missing or malformed authentication | 401 | `unauthorized` | Obtain a fresh bearer token or ticket |
| Insufficient permissions | 403 | `forbidden` | Verify workspace membership and session role |
| Missing or invalid resource | 404 | `not_found` | Check workspace, session, lane, or step identifiers |
| Malformed request | 400 | `invalid_request` | Validate query parameters or JSON body |
| Optimistic write conflict | 409 | `conflict` | Merge the returned current state and retry with the new version |
| Rate-limited | 429 | `rate_limited` | Back off and retry |
| Feature not configured | 501 | `unsupported` | Realtime tickets require a configured realtime secret |
| Unexpected server error | 500 | `internal` | Retry with backoff after investigating logs |

**Section sources**
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

### Debugging Realtime Connections
- If `POST /v1/realtime/ticket` returns unsupported, the server lacks a realtime secret.
- If the ticket endpoint returns forbidden, confirm the device is bound to a workspace and the membership is live.
- If the SSE stream never sends `ready`, check that the ticket verified successfully and that the route has access to the realtime stream implementation.
- If lane events stop arriving, distinguish between “no lane log” (`ready { lanes: false }`) and “nothing moved yet.”

**Section sources**
- [server.ts:3290-3360](file://apps/api/src/server.ts#L3290-L3360)
- [server.ts:4314-4350](file://apps/api/src/server.ts#L4314-L4350)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

## Conclusion
CodeHaven separates durable coordination history, lane-specific provider events, and plan state into focused services. Activity and lane events are consumed either through paginated REST endpoints or through an SSE stream authenticated by short-lived HMAC-signed tickets. Clients should paginate activity and lane reads, reconcile lane events by `laneSequence`, honor SSE `id:` and `retry` frames, and handle revocations explicitly. Plan operations are session-scoped and optimistic-concurrency-safe. Together, these surfaces support reliable, auditable, and real-time collaboration workflows.