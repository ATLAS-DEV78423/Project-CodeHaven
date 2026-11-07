# Notification System and Outbox Drain

<cite>
**Referenced Files in This Document**   
- [notifications.ts](file://apps/api/src/notifications.ts)
- [postgres-notifications.ts](file://apps/api/src/adapters/postgres-notifications.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [notification-routes.test.ts](file://apps/api/test/notification-routes.test.ts)
- [notifications.test.ts](file://apps/api/test/notifications.test.ts)
- [notifications.ts](file://packages/collaboration-domain/src/notifications.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [notifications.ts](file://packages/contracts/src/notifications.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [0018_notifications.sql](file://packages/db/migrations/0018_notifications.sql)
</cite>

## Update Summary
**Changes Made**   
- Updated the configurable retry limits section with specific values (DRAIN_LIMIT=20, MAX_ATTEMPTS=5, DRAIN_LEASE_MS=30_000)
- Enhanced crash recovery documentation with idempotent delivery guarantees through unique constraints
- Improved error handling documentation for robust duplicate prevention
- Added detailed explanation of the lease-based outbox claim mechanism
- Updated troubleshooting guide with new failure scenarios and recovery procedures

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
This subsystem introduces a durable notification pipeline around existing activity events:

- A `notifications` table stores one row per recipient-event pair, with a unique constraint that makes retries idempotent.
- An outbox drain is triggered by reads rather than a background loop, because Row Level Security prevents an unauthenticated tenant enumeration.
- Per-recipient RLS policies ensure recipients can only see and acknowledge their own notifications, while inserts are scoped to the workspace being drained.
- Event projection is isolated in a pure function that maps durable events into notification recipients.
- HTTP routes expose listing and reading notifications for authenticated users.

The design deliberately separates durable event derivation from durable delivery state: a derived view of the event log is not sufficient when delivery must survive downstream changes and be exactly-once through retries.

## Project Structure
The notification feature spans four layers:

| Layer | Responsibility | Primary files |
|---|---|---|
| Contracts | Wire schema, page limits, types | `packages/contracts/src/notifications.ts` |
| Domain logic | Pure event-to-notification projection | `packages/collaboration-domain/src/notifications.ts` |
| API service | Outbox drain, list, mark-read orchestration | `apps/api/src/notifications.ts` |
| Persistence adapter | Postgres implementation of the notification port | `apps/api/src/adapters/postgres-notifications.ts` |
| Database migration | Schema, indexes, RLS policies, outbox lease column | `packages/db/migrations/0018_notifications.sql` |
| Tests | Service behavior and HTTP route integration | `apps/api/test/notifications.test.ts`, `apps/api/test/notification-routes.test.ts` |

```mermaid
graph TB
  Client["HTTP client"] --> Routes["Notification routes"]
  Routes --> Service["createNotificationService"]
  Service --> Activity["ActivityPort<br/>claimPending / findEvent / mark*"]
  Service --> Memberships["MembershipPort<br/>listOwners"]
  Service --> Projection["projectEvent"]
  Service --> Port["NotificationPort"]
  Port --> DB["Postgres notifications table"]
  DB --> Policy["RLS policies"]
```

**Diagram sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

**Section sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)
- [notifications.ts:1-53](file://packages/contracts/src/notifications.ts#L1-L53)
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

## Core Components

### Notification persistence contract
The `NotificationPort` is defined in the API layer and implemented by Postgres and memory adapters. It exposes:

| Method | Purpose |
|---|---|
| `append` | Insert a notification; returns `"written"` or `"duplicate"` |
| `listForRecipient` | Return newest-first rows for one recipient in one workspace |
| `findForRecipient` | Lookup one notification by id |
| `markRead` | Mark unread as read without changing an earlier timestamp |

The port's `StoredNotification` type carries identifiers, kind, event reference, subject, creation time, and optional read time.

**Section sources**
- [ports.ts:1128-1148](file://apps/api/src/ports.ts#L1128-L1148)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)

### Database schema and RLS policy
Migration 0018 creates:

- `notifications` with `id`, `workspace_id`, `recipient_id`, `kind`, `event_id`, `subject_id`, `created_at`, and nullable `read_at`.
- A unique constraint on `(recipient_id, event_id)` for idempotent delivery.
- An index for recipient-scoped lists ordered by newest first.
- A partial index over unread rows for fast acknowledgement.
- Three RLS policies:
  - Recipient-only select.
  - Workspace-only insert.
  - Recipient-only update.
- The `outbox_events.claimed_until` column and claimable index used by the drain.

```mermaid
erDiagram
  NOTIFICATIONS {
    uuid id PK
    uuid workspace_id FK
    uuid recipient_id FK
    text kind
    uuid event_id FK
    text subject_id
    timestamptz created_at
    timestamptz read_at
    unique recipient_id_event_id
  }

  WORKSPACES {
    uuid id PK
  }

  USERS {
    uuid id PK
  }

  ACTIVITY_EVENTS {
    uuid id PK
  }

  OUTBOX_EVENTS {
    uuid id PK
    timestamptz claimed_until
  }

  NOTIFICATIONS }o--|| WORKSPACES : "workspace_id"
  NOTIFICATIONS }o--|| USERS : "recipient_id"
  NOTIFICATIONS }o--|| ACTIVITY_EVENTS : "event_id"
```

**Diagram sources**
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

**Section sources**
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

### Contract schemas
The contracts package defines:

- `NOTIFICATION_PAGE_LIMIT = 50`.
- A closed enum `notificationKindSchema` currently containing only `"memory.review"`.
- A strict notification schema including all persisted fields plus `subjectId`, `eventId`, and nullable `readAt`.
- Result schemas for list and single-read responses.

This means unknown kinds fail validation rather than rendering silently, protecting UI branching on kind.

**Section sources**
- [notifications.ts:1-53](file://packages/contracts/src/notifications.ts#L1-L53)

### Event projection
The collaboration domain exports `projectEvent`, which:

- Accepts an event type, payload, actor id, and workspace owner ids.
- Returns no recipients for any event other than `"memory.proposed"`.
- Validates the payload against `memoryContentPayloadSchema`; invalid payloads return no recipients.
- For a valid proposed memory, addresses every workspace owner except the proposer.
- Produces `"memory.review"` notifications whose `subjectId` is the memory id.

The function is intentionally total and pure so that unknown event types do not block the queue.

```mermaid
flowchart TD
  Start(["projectEvent"]) --> CheckType{"type === 'memory.proposed'?"}
  CheckType -->|No| Empty["Return []"]
  CheckType -->|Yes| Validate["Validate payload"]
  Validate --> Valid{"Valid?"}
  Valid -->|No| Empty
  Valid -->|Yes| Owners["Get owners"]
  Owners --> Filter["Filter out proposer"]
  Filter --> Map["Map to 'memory.review' recipients"]
  Map --> End(["Return recipients"])
```

**Diagram sources**
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)

**Section sources**
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)
- [index.ts:1-85](file://packages/collaboration-domain/src/index.ts#L1-L85)

## Architecture Overview
The system uses an outbox pattern where activity producers enqueue durable events and a consumer drains them into per-recipient notifications.

```mermaid
sequenceDiagram
  participant Producer as "Event producer"
  participant Activity as "ActivityPort"
  participant Read as "Notification list/read route"
  participant Service as "NotificationService.drain"
  participant Projection as "projectEvent"
  participant Memberships as "MembershipPort"
  participant Notifications as "NotificationPort"
  participant DB as "Postgres"

  Producer->>Activity: "enqueue event"
  Read->>Activity: "claimPending(workspaceId, limit, lease)"
  Activity-->>Read: "pending rows"
  Read->>Service: "drain(workspaceId, limit)"
  Service->>Memberships: "listOwners(workspaceId)"
  Memberships-->>Service: "owner user ids"
  Service->>Activity: "findEvent(eventId)"
  Activity-->>Service: "event or undefined"
  Service->>Projection: "projectEvent(event, owners)"
  Projection-->>Service: "recipients"
  Service->>Notifications: "append(recipient, event)"
  Notifications->>DB: "insert with RLS"
  DB-->>Notifications: "written or duplicate"
  Service->>Activity: "markDelivered(outboxId, at)"
```

**Diagram sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)

The critical architectural choice is that the drain is triggered by a read from a member of the workspace. Background polling cannot enumerate workspaces under force RLS, so latency is bounded by the next read rather than a poll interval.

## Detailed Component Analysis

### Configurable Retry Limits and Crash Recovery

**Updated** The notification outbox drain mechanism now features comprehensive configurable retry limits and enhanced crash recovery capabilities:

#### Key Configuration Constants

| Constant | Value | Purpose |
|---|---|---|
| `DRAIN_LIMIT` | 20 | Rows processed per drain pass - intentionally small since reads trigger drains |
| `MAX_ATTEMPTS` | 5 | Failed attempts after which a row is abandoned rather than retried indefinitely |
| `DRAIN_LEASE_MS` | 30,000 | Lease duration for claimed outbox rows (30 seconds) |

#### Crash Recovery Mechanism

The system implements robust crash recovery through several mechanisms:

1. **Lease-based Claiming**: Each claimed outbox row has a `claimed_until` timestamp. If a consumer crashes while processing, the lease expires automatically, allowing another consumer to pick up the work.

2. **Idempotent Delivery**: The unique constraint on `(recipient_id, event_id)` ensures that even if a consumer crashes between writing a notification and marking it delivered, reprocessing will not create duplicate notifications.

3. **Attempt Tracking**: Each failed attempt increments the attempt counter, and rows exceeding `MAX_ATTEMPTS` are abandoned with a `consumer_threw` code.

4. **Backoff Strategy**: Failed rows use exponential backoff through `retryDelayMs(row.attempts)` before becoming available again.

#### Error Handling Flow

```mermaid
flowchart TD
  Enter(["drain"]) --> Claim["claimPending(workspaceId, limit, lease)"]
  Claim --> HasRows{"claimed.length > 0?"}
  HasRows -->|No| Zero["Return zero result"]
  HasRows -->|Yes| LoadOwners["listOwners(workspaceId)"]
  LoadOwners --> Iterate["For each claimed row"]
  Iterate --> FindEvent["findEvent(eventId)"]
  FindEvent --> Exists{"Event exists?"}
  Exists -->|No| Abandon["markAbandoned('event_missing')"]
  Exists -->|Yes| Project["projectEvent(event, owners)"]
  Project --> Append["append notification per recipient"]
  Append --> Delivered["markDelivered(outboxId, at)"]
  Delivered --> More{"More rows?"}
  More -->|Yes| Iterate
  More -->|No| Count["Return counts"]
  
  Append -.->|Exception| CheckAttempts{"attempts + 1 >= MAX_ATTEMPTS?"}
  CheckAttempts -->|Yes| FinalAbandon["markAbandoned('consumer_threw')"]
  CheckAttempts -->|No| Backoff["markFailed('consumer_threw', backoff)"]
```

**Diagram sources**
- [notifications.ts:150-258](file://apps/api/src/notifications.ts#L150-L258)

**Section sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)

### Notification service
The service implements three operations:

| Operation | Input | Behavior |
|---|---|---|
| `drain` | `workspaceId`, `limit` | Claims pending outbox rows, projects recipients, appends notifications, marks delivered |
| `list` | `recipientId`, `workspaceId`, `limit` | Returns stored notifications for the caller |
| `markRead` | `recipientId`, `notificationId`, `workspaceId` | Acknowledges one unread notification |

Key constants:

| Constant | Meaning |
|---|---|
| `DRAIN_LIMIT` | Rows processed per drain pass |
| `MAX_ATTEMPTS` | Failed attempts after which a row is abandoned |
| `DRAIN_LEASE_MS` | Lease duration for a claimed outbox row |

The drain does not throw failures back to the caller. Instead, it records per-row failure codes, increments retry counts, abandons missing events, and lets the original list request succeed.

```mermaid
flowchart TD
  Enter(["drain"]) --> Claim["claimPending(workspaceId, limit, lease)"]
  Claim --> HasRows{"claimed.length > 0?"}
  HasRows -->|No| Zero["Return zero result"]
  HasRows -->|Yes| LoadOwners["listOwners(workspaceId)"]
  LoadOwners --> Iterate["For each claimed row"]
  Iterate --> FindEvent["findEvent(eventId)"]
  FindEvent --> Exists{"Event exists?"}
  Exists -->|No| Abandon["markAbandoned('event_missing')"]
  Exists -->|Yes| Project["projectEvent(event, owners)"]
  Project --> Append["append notification per recipient"]
  Append --> Delivered["markDelivered(outboxId, at)"]
  Delivered --> More{"More rows?"}
  More -->|Yes| Iterate
  More -->|No| Count["Return counts"]
```

**Diagram sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)

**Section sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)

### Postgres notification adapter
The adapter implements `NotificationPort` against migration 0018. Its most important detail is context handling:

- Reads run under `asUser`, applying `codehaven.user_id`.
- Inserts run under `asConsumer`, applying both `codehaven.workspace_id` and `codehaven.user_id`.
- `ON CONFLICT (recipient_id, event_id) DO NOTHING` turns duplicate writes into `"duplicate"` instead of throwing.
- `COALESCE(read_at, $4)` keeps the first acknowledgement as a no-op.
- Select and lookup queries include `workspace_id` even though the recipient RLS predicate would otherwise suffice; this prevents returning a recipient's row from another workspace through URL guessing.

```mermaid
classDiagram
  class PostgresNotificationAdapter {
    +append(input) Promise<string>
    +listForRecipient(workspaceId, recipientId, limit) Promise<StoredNotification[]>
    +findForRecipient(workspaceId, recipientId, notificationId) Promise<StoredNotification|undefined>
    +markRead(workspaceId, recipientId, notificationId, at) Promise<boolean>
  }

  class StoredNotification {
    +notificationId
    +workspaceId
    +recipientId
    +kind
    +eventId
    +subjectId
    +createdAt
    +readAt
  }

  PostgresNotificationAdapter --> StoredNotification : "returns"
```

**Diagram sources**
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)

**Section sources**
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)

### Notification routes
The test suite wires the notification service into the API server and proves:

- Posting a memory proposal enqueues an activity event.
- Listing notifications triggers the drain.
- The drain produces one notification per owner excluding the proposer.
- List results contain only the authenticated recipient's rows.
- Reading a notification acknowledges it.
- A row outside the named workspace is indistinguishable from a nonexistent row.

The tests explicitly seed data through the real producer rather than hand-writing the outbox, so they cover the full chain from event publication through drain and notification list.

**Section sources**
- [notification-routes.test.ts:1-200](file://apps/api/test/notification-routes.test.ts#L1-L200)

### Service tests
The service test suite verifies:

- Unknown event types produce no recipients.
- Invalid payloads produce no recipients.
- Only non-proposer owners receive `"memory.review"`.
- Missing events are abandoned.
- Retry and abandon semantics respect attempt limits.
- Requeueing simulates crash recovery between write and mark-delivered.
- Ownership changes are reflected correctly across drains.

It wraps the real memory activity port to observe whether rows were marked delivered, failed, or abandoned, keeping the queue behavior identical to production.

**Section sources**
- [notifications.test.ts:1-418](file://apps/api/test/notifications.test.ts#L1-L418)

## Dependency Analysis
The notification subsystem depends on several existing layers:

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Service["NotificationService"]
  Domain["@codehaven/collaboration-domain"] --> Service
  Ports["API ports"] --> Service
  Ports --> Adapter["PostgresNotificationPort"]
  Migration["Migration 0018"] --> Adapter
  Service --> Activity["ActivityPort"]
  Service --> Memberships["MembershipPort"]
  Service --> Notifications["NotificationPort"]
```

| Dependency | Role |
|---|---|
| `@codehaven/contracts` | Closed notification kind, wire schemas, ID types |
| `@codehaven/collaboration-domain` | Pure `projectEvent` projection |
| API ports | Abstract boundaries between service and persistence |
| Activity port | Outbox claim, event lookup, terminal state mutation |
| Membership port | Workspace owner list for notification targeting |
| Migration 0018 | Table, indexes, RLS, outbox lease column |

There is no circular dependency between the notification service and its adapters; adapters depend on ports, and the service depends on ports and domain functions.

**Diagram sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)
- [notifications.ts:1-53](file://packages/contracts/src/notifications.ts#L1-L53)
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

**Section sources**
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-65](file://packages/collaboration-domain/src/notifications.ts#L1-L65)
- [notifications.ts:1-53](file://packages/contracts/src/notifications.ts#L1-L53)
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

## Performance Considerations

- **Drain batch size**: `DRAIN_LIMIT` is intentionally small because a read triggers the drain. A large batch would make ordinary list reads expensive.
- **Owner cache per drain**: Owner lookup happens once per drain pass, not once per claimed row, reducing repeated membership queries.
- **Idempotent append**: `ON CONFLICT DO NOTHING` avoids pre-checks and concurrent-drain races; duplicates are reported rather than thrown.
- **Unread index**: The partial index on unread rows optimizes acknowledgement queries.
- **Recipient-only list index**: The `(recipient_id, created_at desc, id desc)` index supports newest-first pagination.
- **Lease expiry**: `claimed_until` avoids a reaper process; expired rows become claimable automatically.
- **Latency model**: Delivery latency is driven by the next read from a workspace member, not a background poll.
- **Crash recovery**: The 30-second lease window balances quick recovery with preventing excessive retries during transient failures.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Notifications never appear
Check whether anyone has read the workspace's notification list. Because reads trigger the drain, a workspace with no active members will accumulate pending outbox rows until someone lists notifications.

Verify:

1. An activity event was published.
2. The outbox row is still pending or failed.
3. A list or read route was invoked for the workspace.
4. The project function recognizes the event type.

### Duplicate notifications
A duplicate notification should not occur because `(recipient_id, event_id)` is unique. If duplicates appear, inspect whether the notification insert runs under the correct RLS context: the adapter applies both `codehaven.workspace_id` and `codehaven.user_id` for inserts.

### Read receipt does not move
This is expected. `COALESCE(read_at, $4)` preserves the first acknowledgement, so repeated refreshes are no-ops.

### 42501 new row violates row-level security policy during insert
The adapter requires both tenant and user context for `append`. Dropping the user context makes PostgreSQL evaluate the `ON CONFLICT` clause through the recipient SELECT policy and reject the statement even if there is no conflict.

### Silent empty notification list
Reading under the wrong user context leaves `codehaven.user_id` unset, so the recipient policy matches nothing. Positive tests may still pass if the negative case expects "sees nothing"; the positive owner case is what reveals the missing context.

### Event missing from outbox
If the referenced event has been removed, the drain abandons the outbox row with code `"event_missing"` rather than retrying indefinitely.

### Consumer crashes during processing
The lease mechanism (`DRAIN_LEASE_MS = 30_000`) ensures that crashed consumers release their claims within 30 seconds. The idempotent delivery via unique constraints prevents duplicate notifications on recovery.

### Excessive retry attempts
Rows exceeding `MAX_ATTEMPTS = 5` are abandoned with `consumer_threw` code. Investigate persistent errors in event projection or notification insertion logic.

**Section sources**
- [postgres-notifications.ts:1-180](file://apps/api/src/adapters/postgres-notifications.ts#L1-L180)
- [notifications.ts:1-258](file://apps/api/src/notifications.ts#L1-L258)
- [0018_notifications.sql:1-83](file://packages/db/migrations/0018_notifications.sql#L1-L83)

## Conclusion
The notification subsystem provides a durable, idempotent delivery channel from activity events to per-recipient notification rows. Its main design trade-offs are:

- Read-triggered draining instead of background polling, chosen to satisfy force RLS without tenant enumeration.
- Separate durable delivery state from durable event derivation.
- Strict recipient scoping enforced by RLS and explicit workspace parameters.
- Total, pure projection so unknown events cost nothing and do not stall the queue.
- Closed notification kinds validated at the contract boundary.
- Configurable retry limits with robust crash recovery through lease-based claiming and idempotent delivery.

The current implementation targets workspace owners reviewing shared memories. Extending it involves adding event branches in `projectEvent`, updating the contract kind enum, and ensuring the corresponding routes and UI handle the new notification shape.