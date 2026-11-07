# Realtime & Presence

<cite>
**Referenced Files in This Document**
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [realtime.ts](file://apps/api/src/realtime.ts)
- [server.ts](file://apps/api/src/server.ts)
- [lane-stream.ts](file://apps/desktop-extension/src/session/lane-stream.ts)
- [collaboration-presence.ts](file://apps/api/src/collaboration-presence.ts)
- [memory-presence.ts](file://apps/api/src/adapters/memory-presence.ts)
- [postgres-presence.ts](file://apps/api/src/adapters/postgres-presence.ts)
- [presence.ts](file://packages/contracts/src/presence.ts)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [cp7-realtime-stream.md](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md)
- [cp7-evidence.md](file://docs/evidence/2026-10-30-cp7-realtime-stream.md)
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
This document explains the repository’s realtime communication and presence tracking system. It covers:

- The ticket-based realtime protocol for establishing authenticated Server-Sent Events connections.
- The lane-event stream that carries durable lane updates alongside activity events.
- The presence subsystem for tracking active users, their locations, and lease expiration.
- Message framing, reconnection handling, idle detection, and revocation behavior.
- Persistence for presence state through Postgres and a memory adapter.
- How presence enables collaborative features such as live cursors, concurrent editing awareness, and lock management.
- Ticket minting and verification for secure realtime access.
- Client implementation guidance, connection drop handling, coordination patterns, and scalability considerations.

The realtime stream is intentionally separate from durable activity history and from presence heartbeats. Activity is event-driven and cursor-replayable; presence is a short-lived lease that expires by predicate; lanes are notified on top of the same SSE transport without sharing its replay cursor.

**Section sources**
- [cp7-realtime-stream.md:1-1113](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L1-L1113)
- [cp7-evidence.md:1-295](file://docs/evidence/2026-10-30-cp7-realtime-stream.md#L1-L295)

## Project Structure
The realtime and presence features span the API server, the desktop extension client, shared contracts, and database migrations:

```mermaid
graph TB
  Client["Desktop Extension<br/>Lane Stream Client"] --> API["API Server<br/>HTTP + SSE"]
  API --> Ticket["Ticket Service<br/>Mint + Verify"]
  API --> Membership["Membership Port"]
  API --> Activity["Activity Port"]
  API --> LaneTail["Lane Event Tail"]
  API --> Presence["Presence Service"]
  Presence --> PresencePort["Presence Port"]
  PresencePort --> Memory["Memory Adapter"]
  PresencePort --> Postgres["Postgres Adapter"]
  Postgres --> DB["Presence Table"]
```

**Diagram sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [collaboration-presence.ts:1-200](file://apps/api/src/collaboration-presence.ts#L1-L200)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)

Key responsibilities:

| Component | Responsibility |
|---|---|
| `apps/api/src/realtime.ts` | Mint and verify HMAC-signed realtime tickets with a two-minute lifetime and no role claims. |
| `apps/api/src/server.ts` | Register HTTP routes for ticket minting and the workspace SSE stream. |
| `apps/api/src/realtime-stream.ts` | Own an SSE response, poll activity events, announce lane changes, heartbeat, and close on membership removal. |
| `apps/desktop-extension/src/session/lane-stream.ts` | Implement the Node-side SSE client using `fetch`, frame parsing, retry logic, and watchdog. |
| `apps/api/src/collaboration-presence.ts` | Provide publish/list presence operations with authorization, session scoping, TTL clamping, and validation. |
| `apps/api/src/adapters/*-presence.ts` | Persist presence leases to memory or Postgres with expiry-by-predicate semantics. |
| `packages/contracts/src/presence.ts` | Define lease shapes, TTL constants, and schemas. |
| `packages/db/migrations/0012_presence.sql` | Define the presence table, unique indexes, and RLS policy. |

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [server.ts:3290-3342](file://apps/api/src/server.ts#L3290-L3342)
- [server.ts:4314-4383](file://apps/api/src/server.ts#L4314-L4383)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [collaboration-presence.ts:1-209](file://apps/api/src/collaboration-presence.ts#L1-L209)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)

## Core Components

### Realtime Tickets
Realtime tickets are short-lived bearer credentials used only to open a private workspace channel. They are not roles and do not authorize database reads directly.

- A ticket contains a ticket ID, workspace ID, user ID, device ID, and expiry.
- It is signed with HMAC-SHA256 over the base64url-encoded payload.
- The minter derives the expiry from its own clock; callers cannot inflate the lifetime.
- Verification rejects malformed, tampered, expired, and wrong-secret tickets uniformly.
- The default lifetime is two minutes, limiting exposure after theft or capture.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Server as "API Server"
  participant Ticket as "Ticket Service"

  Client->>Server: POST /v1/realtime/ticket
  Server->>Ticket: mintRealtimeTicket(claims, secret, now)
  Ticket-->>Server: { ticket, expiresAt }
  Server-->>Client: { ticket, expiresAt }

  Client->>Server: GET /v1/workspaces/:id/events<br/>Authorization: Bearer <ticket>
  Server->>Ticket: verifyRealtimeTicket(ticket, secret, now)
  alt valid
    Ticket-->>Server: { status: "valid", claims }
    Server-->>Client: text/event-stream
  else rejected
    Ticket-->>Server: { status: "rejected" }
    Server-->>Client: 401
  end
```

**Diagram sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [server.ts:3290-3342](file://apps/api/src/server.ts#L3290-L3342)
- [server.ts:4314-4383](file://apps/api/src/server.ts#L4314-L4383)

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [cp7-realtime-stream.md:1-200](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L1-L200)

### SSE Realtime Stream
The workspace SSE stream provides one persistent connection per client. It owns the HTTP response and is responsible for lifecycle, retries, heartbeats, and authorization checks.

Important behaviors:

- **Event stream**: Returns `text/event-stream` with cache-control and proxy-friendly headers.
- **Activity cursor**: Each activity event has an `id` based on `workspaceSequence`; clients resume via `Last-Event-ID`.
- **Lane hint**: Lane changes use a different event name and carry their own cursor inside the payload. Lane frames deliberately omit `id:` so they cannot interfere with activity replay.
- **Membership recheck**: On a timer, the server re-reads membership and closes the socket with a `revoked` event if the user was removed.
- **Heartbeat**: Sends periodic comments to keep proxies alive and allow the client to detect silent failures.
- **Poll batching**: Reads bounded batches rather than bursting all backlog at once.

```mermaid
flowchart TD
  Start(["attach()"]) --> Headers["Write SSE headers"]
  Headers --> Retry["Write retry hint"]
  Retry --> Ready["Write ready capability"]
  Ready --> PollActivity["Poll activity events"]
  PollActivity --> WriteActivity{"Events available?"}
  WriteActivity -->|Yes| EmitActivity["Emit event: activity with id and data"]
  EmitActivity --> UpdateCursor["Update workspaceSequence cursor"]
  UpdateCursor --> PollLanes["Poll lane watermark"]
  WriteActivity -->|No| PollLanes
  PollLanes --> HasLaneTail{"Lane tail available?"}
  HasLaneTail -->|No| Heartbeat["Wait for timers"]
  HasLaneTail -->|Yes| EmitLane["Emit event: lane without id"]
  EmitLane --> UpdateWatermark["Update recorded_at watermark"]
  UpdateWatermark --> Heartbeat
  Heartbeat --> Recheck{"Recheck membership"}
  Recheck --> Removed{"Removed?"}
  Removed -->|Yes| CloseRevoked["Close with revoked event"]
  Removed -->|No| Schedule["Schedule next poll/recheck/heartbeat"]
  Schedule --> PollActivity
```

**Diagram sources**
- [realtime-stream.ts:141-305](file://apps/api/src/realtime-stream.ts#L141-L305)

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)

### Lane Event Frames
The existing stream polls `activity_events`, but lane events live in a separate durable log. To keep the stream durable-first while notifying about lane movement, the server announces lane changes on the same SSE transport under a separate event name.

Key design points:

- Lane frames carry the normalized lane record plus projected agent status.
- Lane frames have no `id:` because the activity cursor is the authoritative replay position.
- The lane cursor travels inside the payload, and reconnect catch-up uses the activity cursor, not the lane sequence.
- If the deployment does not expose lane notifications, the stream sends `ready` with `lanes: false`, and clients fall back to their own reads.

**Section sources**
- [realtime-stream.ts:1-140](file://apps/api/src/realtime-stream.ts#L1-L140)
- [cp7-realtime-stream.md:200-700](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L200-L700)

### Client Realtime Stream
The desktop extension implements the SSE client without `EventSource`. It uses `fetch`, a `ReadableStream` reader, a text decoder, and a buffer that splits on blank lines.

Client responsibilities:

- Resolve the URL against the configured origin.
- Attach the realtime ticket only in the `Authorization` header.
- Send `Last-Event-ID` on reconnect to resume activity replay.
- Parse `retry`, `event: ready`, `event: activity`, `event: lane`, and `event: revoked`.
- Apply lane frames only when the frame is fully parsed and validated.
- Maintain an idle watchdog: abort and reconnect if no chunks arrive within the expected interval.
- Stop reconnecting on revocation.

```mermaid
sequenceDiagram
  participant Loop as "Lane Stream Loop"
  participant Fetch as "Fetch"
  participant Parser as "Frame Parser"
  participant Apply as "Lane Change Handler"

  Loop->>Loop: Mint fresh ticket
  Loop->>Fetch: GET /v1/workspaces/:id/events<br/>Authorization: Bearer <ticket><br/>Last-Event-ID (optional)
  Fetch-->>Loop: Response body reader
  Loop->>Parser: Decode chunk
  Parser-->>Loop: Complete frame
  alt event: ready
    Loop->>Loop: Record lanes capability
  else event: activity
    Loop->>Loop: Remember id as last-event-id
  else event: lane
    Loop->>Apply: Apply lane change
  else event: revoked
    Loop->>Loop: Stop without reconnect
  else dropped connection
    Loop->>Loop: Wait retry hint
    Loop->>Loop: Mint new ticket
    Loop->>Fetch: Reconnect with Last-Event-ID
  end
```

**Diagram sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [cp7-realtime-stream.md:200-700](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L200-L700)

**Section sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [cp7-evidence.md:1-200](file://docs/evidence/2026-10-30-cp7-realtime-stream.md#L1-L200)

### Presence System
Presence tracks who is currently active in a workspace or session. It is modeled as a lease with an expiry, not as immutable history.

Properties:

- A presence lease includes user ID, optional session ID, optional repository-relative path, `seenAt`, and `expiresAt`.
- Publishing a presence claim requires workspace read permission.
- Session-scoped presence additionally requires the caller to be a live participant of that session.
- TTL values are clamped to a minimum, default, and maximum; clients cannot request arbitrarily long durability.
- Reading presence lists up to a bounded number of leases.
- Expiry is a predicate at read time, not a background sweeper.

```mermaid
classDiagram
  class CollaborationPresenceService {
    +publish(input) Promise~PresenceOutcome~
    +list(input) Promise~PresenceOutcome~
  }

  class PresenceLease {
    +userId
    +sessionId
    +path
    +seenAt
    +expiresAt
  }

  class PresencePort {
    <<interface>>
    +touch(lease)
    +list(workspaceId, options)
  }

  class MemoryPresencePort
  class PostgresPresencePort

  CollaborationPresenceService --> PresencePort : "uses"
  PresencePort <|-- MemoryPresencePort
  PresencePort <|-- PostgresPresencePort
  CollaborationPresenceService --> PresenceLease : "produces"
```

**Diagram sources**
- [collaboration-presence.ts:1-209](file://apps/api/src/collaboration-presence.ts#L1-L209)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

**Section sources**
- [collaboration-presence.ts:1-209](file://apps/api/src/collaboration-presence.ts#L1-L209)
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)

### Persistence Layer for Presence
Presence is persisted through a port abstraction. Two adapters exist:

| Adapter | Behavior |
|---|---|
| Memory adapter | Maps keyed by workspace, user, and optional session. Expiry is a filter; no deletions. |
| Postgres adapter | Upserts into the `presence` table with partial unique indexes for session-scoped and workspace-wide leases. Reads filter by `expires_at > now`. |

Database rules:

- One row per `(workspace_id, user_id, session_id_or_null)`.
- Partial unique indexes ensure a user cannot accumulate multiple workspace-wide or multiple session-scoped leases.
- Expiry is enforced by check constraints and read predicates.
- Row-level security isolates rows by workspace.
- No delete operation exists; presence ends by expiration.

```mermaid
erDiagram
  PRESENCE {
    uuid id PK
    uuid workspace_id FK
    uuid session_id FK
    uuid user_id FK
    text path
    timestamptz seen_at
    timestamptz expires_at
  }

  WORKSPACES ||--o{ PRESENCE : "workspace_id"
  SESSIONS ||--o{ PRESENCE : "session_id"
  USERS ||--o{ PRESENCE : "user_id"
```

**Diagram sources**
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)

**Section sources**
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)

## Architecture Overview

```mermaid
graph TB
  subgraph "Client"
    LSC["Lane Stream Client<br/>lane-stream.ts"]
  end

  subgraph "API"
    SRV["HTTP Routes<br/>server.ts"]
    RTS["Realtime Stream<br/>realtime-stream.ts"]
    TICK["Ticket Service<br/>realtime.ts"]
    PRES["Presence Service<br/>collaboration-presence.ts"]
  end

  subgraph "Ports"
    ACT["Activity Port"]
    MEM["Membership Port"]
    LANE["Lane Event Tail"]
    PPORT["Presence Port"]
  end

  subgraph "Persistence"
    MEMA["Memory Presence Adapter"]
    PGAD["Postgres Presence Adapter"]
    DB["Presence Table"]
  end

  LSC --> SRV
  SRV --> TICK
  SRV --> RTS
  RTS --> ACT
  RTS --> MEM
  RTS --> LANE
  PRES --> PPORT
  PPORT --> MEMA
  PPORT --> PGAD
  PGAD --> DB
```

**Diagram sources**
- [server.ts:3290-3342](file://apps/api/src/server.ts#L3290-L3342)
- [server.ts:4314-4383](file://apps/api/src/server.ts#L4314-L4383)
- [realtime-stream.ts:141-305](file://apps/api/src/realtime-stream.ts#L141-L305)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [collaboration-presence.ts:105-209](file://apps/api/src/collaboration-presence.ts#L105-L209)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)

## Detailed Component Analysis

### Ticket Minting and Verification
The ticket service is the security boundary for realtime access.

Design decisions:

- **HMAC signature**: The entire base64url-encoded payload is signed. Re-encoding differences cannot bypass verification.
- **No role smuggling**: The verifier parses only the defined fields and drops extras.
- **Uniform rejection**: Malformed, expired, tampered, and wrong-secret tickets produce the same result.
- **Short lifetime**: Default two minutes reduces attacker window.
- **Clock authority**: The minter computes expiry from its own clock; verification checks it against its own clock.

Security implications:

- A leaked ticket can be used until expiry.
- Membership removal remains effective because the stream periodically rechecks membership even if the ticket is still valid.
- The ticket does not replace authorization for mutations; it only selects the topic and user for the realtime channel.

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)

### SSE Connection Establishment
Connection establishment separates authentication from subscription:

1. The client mints a realtime ticket using its ordinary access token.
2. The client opens `GET /v1/workspaces/:id/events` with `Authorization: Bearer <ticket>`.
3. The server verifies the ticket and membership.
4. The server writes headers, retry hint, and capability frame.
5. The server starts polling activity events and lane events.
6. The server periodically rechecks membership and closes the connection on removal.

Failure modes:

- Unsupported deployment returns `501` at the ticket route.
- Invalid or expired ticket returns `401`.
- Revoked membership sends `event: revoked` and closes the socket.
- Network failure triggers retry with exponential-style backoff controlled by the server’s `retry` hint.

**Section sources**
- [server.ts:3290-3342](file://apps/api/src/server.ts#L3290-L3342)
- [server.ts:4314-4383](file://apps/api/src/server.ts#L4314-L4383)
- [realtime-stream.ts:141-305](file://apps/api/src/realtime-stream.ts#L141-L305)
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [cp7-realtime-stream.md:200-700](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L200-L700)

### Realtime Stream Protocol
The protocol is a lightweight subset of Server-Sent Events:

| Frame | Purpose | Cursor |
|---|---|---|
| `retry` | Reconnect delay hint | None |
| `event: ready` | Capability announcement | None |
| `event: activity` | Durable activity event | `id` = `workspaceSequence` |
| `event: lane` | Lane projection hint | Cursor inside payload |
| `event: revoked` | Membership removal | None |
| `: comment` | Heartbeat | None |

Rules:

- Only activity frames use `id:`.
- Lane frames never use `id:`.
- The client remembers the last activity `id` for reconnect.
- The client ignores unknown events but applies lane frames only when fully validated.
- Heartbeats prevent proxy buffering and idle detection.

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)

### Presence Lease Lifecycle
Presence follows a publish-list-expire lifecycle:

```mermaid
flowchart TD
  Start(["Publish Presence"]) --> Auth["Check workspace.read"]
  Auth --> ValidAuth{"Authorized?"}
  ValidAuth -->|No| Forbidden["Return forbidden"]
  ValidAuth -->|Yes| Validate["Validate sessionId, path, ttlMs"]
  Validate --> ValidInput{"Valid input?"}
  ValidInput -->|No| Invalid["Return invalid"]
  ValidInput -->|Yes| ScopeCheck{"Session-scoped?"}
  ScopeCheck -->|Yes| Participant["Check session participant"]
  ScopeCheck -->|No| Touch["Touch lease"]
  Participant --> IsParticipant{"Participant?"}
  IsParticipant -->|No| NotParticipant["Return not_a_participant"]
  IsParticipant -->|Yes| Touch
  Touch --> Store["Upsert lease"]
  Store --> ReturnLease["Return lease"]
  ReturnLease --> List["List leases at time T"]
  List --> FilterExpired["Filter expires_at > T"]
  FilterExpired --> Limit["Limit to max leases"]
  Limit --> End(["Active Presence"])
  Forbidden --> End
  Invalid --> End
  NotParticipant --> End
```

**Diagram sources**
- [collaboration-presence.ts:105-209](file://apps/api/src/collaboration-presence.ts#L105-L209)

**Section sources**
- [collaboration-presence.ts:1-209](file://apps/api/src/collaboration-presence.ts#L1-L209)

### Collaborative Features Enabled by Presence
Presence is intentionally minimal: identifiers and timestamps. It is not a transcript, task description, diff, or commit. This keeps it suitable for lightweight collaboration:

- **Live cursors**: Clients publish their repository-relative path; other clients list presence and render a cursor indicator.
- **Concurrent editing awareness**: Users see which peers are present and optionally which file they are viewing.
- **Lock management**: Exclusive edits can use presence as a liveness signal combined with a stronger coordination primitive. Presence alone is not sufficient for correctness; locks should also rely on durable coordination records.
- **User avatars and status indicators**: Presence gives a low-cost way to show who is online without flooding the activity log.

Best practice:

- Treat presence as optimistic UX, not as the sole source of truth for authorization or conflict resolution.
- Use presence to enrich UI, not to gate critical mutations.
- Combine presence with durable coordination primitives when exclusive access matters.

**Section sources**
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)
- [collaboration-presence.ts:1-100](file://apps/api/src/collaboration-presence.ts#L1-L100)

### Examples of Realtime Client Implementation
While this document avoids copying source code, the following implementation pattern is supported by the repository:

- Use `fetch` with a readable body instead of browser-only `EventSource`.
- Attach the realtime ticket only in the `Authorization` header.
- Buffer raw bytes and split on double newlines.
- Parse `retry`, `event`, `id`, and `data` fields.
- Handle `event: ready` before applying lane frames.
- Track `last-event-id` from activity frames.
- On disconnect, wait the server’s `retry` hint, mint a fresh ticket, and reconnect.
- Abort and stop on `event: revoked`.
- Arm an idle watchdog that aborts the connection if no data arrives.

Connection drop handling:

- Do not treat every drop as revocation.
- Retry transient failures with backoff.
- Stop after repeated authentication failures.
- Distinguish unsupported deployments (`501`) from network errors.

**Section sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [cp7-realtime-stream.md:200-700](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L200-L700)
- [cp7-evidence.md:1-200](file://docs/evidence/2026-10-30-cp7-realtime-stream.md#L1-L200)

### Coordinating Concurrent Operations
Presence helps users understand concurrency, but exclusive operations require durable coordination:

- Use presence to show who is looking at a resource.
- Use durable claims or locks to decide who may edit.
- Publish presence heartbeats frequently enough to reflect user activity but not so frequently that they become expensive history.
- Expire presence automatically rather than relying on cleanup jobs.
- Treat stale presence as absence after expiry.

**Section sources**
- [presence.ts:1-92](file://packages/contracts/src/presence.ts#L1-L92)
- [collaboration-presence.ts:1-100](file://apps/api/src/collaboration-presence.ts#L1-L100)

## Dependency Analysis

```mermaid
graph LR
  RT["realtime.ts"] --> SRV["server.ts"]
  RTS["realtime-stream.ts"] --> SRV
  CS["collaboration-presence.ts"] --> SRV
  SRV --> MEMBERSHIP["Membership Port"]
  SRV --> ACTIVITY["Activity Port"]
  SRV --> LANE["Lane Event Tail"]
  CS --> PP["Presence Port"]
  PP --> MP["memory-presence.ts"]
  PP --> PPg["postgres-presence.ts"]
  PPg --> DB["0012_presence.sql"]
```

**Diagram sources**
- [server.ts:3290-3342](file://apps/api/src/server.ts#L3290-L3342)
- [server.ts:4314-4383](file://apps/api/src/server.ts#L4314-L4383)
- [realtime-stream.ts:141-305](file://apps/api/src/realtime-stream.ts#L141-L305)
- [collaboration-presence.ts:105-209](file://apps/api/src/collaboration-presence.ts#L105-L209)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)
- [0012_presence.sql:1-74](file://packages/db/migrations/0012_presence.sql#L1-L74)

Coupling observations:

- The realtime stream depends on activity, membership, and optionally lane-tail ports.
- Presence is decoupled from activity and does not write to the activity log.
- Both realtime and presence depend on membership indirectly or explicitly for authorization.
- Persistence adapters implement a common presence interface, making swapping implementations straightforward.

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [collaboration-presence.ts:1-209](file://apps/api/src/collaboration-presence.ts#L1-L209)
- [memory-presence.ts:1-59](file://apps/api/src/adapters/memory-presence.ts#L1-L59)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)

## Performance Considerations

### Realtime Stream
- Poll intervals should balance freshness and load. The defaults use a one-second poll, five-second membership recheck, and fifteen-second heartbeat.
- Batch activity events to avoid large single-frame bursts.
- Avoid sending lane events through the activity cursor; use a separate watermark.
- Keep SSE responses unbuffered by setting appropriate headers.
- Heartbeats prevent reverse proxies from closing idle streams.

### Presence
- Presence is polled rather than pushed because a presence list can be refetched by an existing SSE client.
- Lease count is bounded by configuration.
- Expiry-by-predicate avoids background sweepers and ghost members.
- One row per logical lease prevents unbounded growth over time.
- Prefer frequent short heartbeats over long TTLs to keep presence responsive.

### Scalability
- Scale readers horizontally: each SSE connection is independent.
- Use database row-level security and workspace-scoped queries to isolate tenants.
- Shard presence by workspace if workspaces grow very large.
- Rate-limit ticket minting to prevent credential exhaustion.
- Cache membership only where safe; the stream rechecks membership on a timer rather than trusting the ticket.
- Separate high-frequency signals (presence, lane hints) from durable decision history (activity).

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

Common issues and resolutions:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Client never receives events | Missing `retry` or `ready` frames, or blocked proxy | Check headers, heartbeat, and proxy buffering settings. |
| Repeated reconnects | Membership removed or ticket rejected | Inspect `event: revoked` and ticket verification outcomes. |
| Activity repeats after reconnect | Missing or incorrect `Last-Event-ID` | Ensure the client remembers the last activity `id`. |
| Lane frames skipped | Lane watermark race or duplicate handling | Accept duplicates by lane sequence; advance watermark carefully. |
| Presence shows ghost users | Stale lease or missing expiry filter | Verify `expires_at > now` filtering and TTL clamping. |
| Presence grows without bound | Incorrect upsert key or append behavior | Confirm one-row-per-(workspace, user, session-or-null) semantics. |
| Stream hangs silently | Proxy closed idle connection or client watchdog not armed | Enable heartbeat and client idle watchdog. |
| 501 unsupported | Deployment lacks realtime secret | Fall back to non-realtime lane reads. |

**Section sources**
- [realtime-stream.ts:141-305](file://apps/api/src/realtime-stream.ts#L141-L305)
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [collaboration-presence.ts:105-209](file://apps/api/src/collaboration-presence.ts#L105-L209)
- [postgres-presence.ts:1-125](file://apps/api/src/adapters/postgres-presence.ts#L1-L125)
- [cp7-evidence.md:1-200](file://docs/evidence/2026-10-30-cp7-realtime-stream.md#L1-L200)

## Conclusion
The realtime and presence systems are designed around three clear boundaries:

1. Realtime tickets are short-lived, signed, role-free credentials for opening a private workspace channel.
2. The SSE stream delivers durable activity events with replayable cursals and lane-change hints without mixing their cursors.
3. Presence is a cheap, expiring lease for live collaboration awareness, not durable history and not a replacement for strong coordination.

Together, they enable collaborative features like live cursors and concurrent editing awareness while keeping the durable event log clean, the realtime transport simple, and the presence store bounded and resilient to crashes. For exclusive operations, combine presence with durable coordination primitives. For scale, keep heartbeats and lane hints lightweight, reuse existing SSE connections, and let presence expire by predicate.

[No sources needed since this section summarizes without analyzing specific files]