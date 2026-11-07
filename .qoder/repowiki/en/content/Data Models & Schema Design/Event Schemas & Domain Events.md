# Event Schemas & Domain Events

<cite>
**Referenced Files in This Document**
- [ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [lane-events.ts (contracts)](file://packages/contracts/src/lane-events.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [ids.ts](file://packages/contracts/src/ids.ts)
- [lane-events.ts (API service)](file://apps/api/src/lane-events.ts)
- [memory-lane-events.ts](file://apps/api/src/adapters/memory-lane-events.ts)
- [postgres-lane-events.ts](file://apps/api/src/adapters/postgres-lane-events.ts)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [lane-event-routes.test.ts](file://apps/api/test/lane-event-routes.test.ts)
- [lane-events.test.ts (contracts)](file://packages/contracts/test/lane-events.test.ts)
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
This document describes CodeHaven’s event-sourced domain events used by lanes and their durable persistence, replay, versioning, and conflict-resolution behavior. It focuses on the normalized agent events that drive a lane’s run lifecycle: `session_started`, `status_changed`, `progress_summary`, `approval_waiting`, `files_changed`, `session_finished`, and `session_error`.

The implementation uses an append-only `lane_events` table per lane, with two cursors:
- `runSequence`: producer-assigned sequence for one run.
- `laneSequence`: server-assigned cursor for all events in a lane.

Events are validated with Zod schemas, persisted through a port abstraction, and replayed from the durable log. A separate coordination activity log (`activity_events`) is intentionally distinct; it must not be confused with lane agent events.

## Project Structure
The event schema and transport envelope live in the contracts package. The API layer adds authorization, scope checks, projection derivation, and HTTP routing. Persistence is implemented by memory and PostgreSQL adapters. Database invariants live in migration 0015.

```mermaid
graph TB
  subgraph "Contracts"
    Cap["Agent event schema<br/>capabilities.ts"]
    Env["Lane event envelope<br/>lane-events.ts"]
    Ids["ID and timestamp schemas<br/>ids.ts / schemas.ts"]
  end

  subgraph "API Layer"
    Service["Lane event service<br/>apps/api/src/lane-events.ts"]
    Routes["HTTP routes and tests<br/>lane-event-routes.test.ts"]
  end

  subgraph "Persistence Adapters"
    Mem["Memory adapter<br/>memory-lane-events.ts"]
    Pg["PostgreSQL adapter<br/>postgres-lane-events.ts"]
  end

  subgraph "Database"
    LanesTable["lanes"]
    LaneEvents["lane_events"]
    ActivityEvents["activity_events"]
  end

  Cap --> Env
  Ids --> Env
  Env --> Service
  Service --> Mem
  Service --> Pg
  Mem --> LaneEvents
  Pg --> LaneEvents
  Service -. "updates current status only" .-> LanesTable
  Routes --> Service
  LanesTable -. "foreign key" .-> LaneEvents
  ActivityEvents -. "separate coordination log" .-> Service
```

**Diagram sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

**Section sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

## Core Components
CodeHaven’s lane event system has five main layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Contract types | Normalized event shape, state values, transport envelope, record, replay response, and conflict codes | [capabilities.ts](file://packages/contracts/src/capabilities.ts), [lane-events.ts (contracts)](file://packages/contracts/src/lane-events.ts) |
| Validation | Zod schemas for IDs, timestamps, paths, envelopes, records, replay pages, and conflicts | [ids.ts](file://packages/contracts/src/ids.ts), [schemas.ts](file://packages/contracts/src/schemas.ts), [lane-events.ts (contracts)](file://packages/contracts/src/lane-events.ts), [capabilities.ts](file://packages/contracts/src/capabilities.ts) |
| Service | Authorization, session/lane scoping, envelope comparison, projection derivation, and outcome typing | [lane-events.ts (API service)](file://apps/api/src/lane-events.ts) |
| Adapters | Append, replay, and changed-after behavior matching the database contract | [memory-lane-events.ts](file://apps/api/src/adapters/memory-lane-events.ts), [postgres-lane-events.ts](file://apps/api/src/adapters/postgres-lane-events.ts) |
| Storage | Append-only invariant, constraints, row-level security, and foreign-key ownership | [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql) |

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

## Architecture Overview
The lane-event architecture separates three concerns:

1. **Normalized agent events** describe what a provider run reported. They are typed, bounded, and privacy-checked before persistence.
2. **Durable lane history** stores every accepted event as an immutable row with a server-assigned `laneSequence`.
3. **Current projection** keeps `lanes.agent_status` updated only when an event implies a new status.

```mermaid
sequenceDiagram
  participant Producer as "Provider adapter"
  participant Route as "Lane event route"
  participant Service as "Lane event service"
  participant Port as "LaneEventPort"
  participant Store as "lane_events"
  participant Projection as "lanes.agent_status"

  Producer->>Route: "POST envelope"
  Route->>Service: "append(event)"
  Service->>Service: "authorize workspace/session/lane"
  Service->>Service: "validate envelope"
  Service->>Port: "append(input)"
  Port->>Store: "insert append-only row"
  Store-->>Port: "lane_sequence, recorded_at"
  Port->>Projection: "update status if derived"
  Projection-->>Port: "success"
  Port-->>Service: "appended or conflict"
  Service-->>Route: "outcome"
  Route-->>Producer: "200 or error code"
```

**Diagram sources**
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

## Detailed Component Analysis

### Event Schema Model
The normalized agent event is defined once in the contracts package. The lane transport envelope spreads the same fields rather than redefining them, so adding a field to the base event automatically reaches the transport contract.

| Field | Type | Required | Meaning |
|---|---|---:|---|
| `type` | string enum | Yes | One of the seven normalized event types. |
| `agentState` | string enum | Yes | Provider-neutral state on the event. |
| `occurredAt` | ISO timestamp | Yes | Provider time; never used for ordering. |
| `detail` | string, optional | No | Short shared status line, max 500 characters. |
| `changedPaths` | array of repository-relative paths, optional | No | Validated path list, max 200 entries. |

Transport envelope fields added by the lane layer:

| Field | Type | Required | Meaning |
|---|---|---:|---|
| `eventId` | UUID | Yes | Immutable idempotency key for retries. |
| `runId` | UUID brand | Yes | Opaque CodeHaven run identity, fresh per execution. |
| `runSequence` | positive integer | Yes | Producer sequence starting at 1 for each run. |

Server-side record fields added after persistence:

| Field | Type | Required | Meaning |
|---|---|---:|---|
| `laneSequence` | positive integer | Yes | Server-assigned ordered cursor for the lane. |
| `recordedAt` | ISO timestamp | Yes | Server insertion time. |

```mermaid
classDiagram
  class AgentEvent {
    +string type
    +string agentState
    +string occurredAt
    +string? detail
    +string[]? changedPaths
  }

  class LaneEventEnvelope {
    +string eventId
    +string runId
    +number runSequence
    +string type
    +string agentState
    +string occurredAt
    +string? detail
    +string[]? changedPaths
  }

  class LaneEventRecord {
    +string eventId
    +string runId
    +number runSequence
    +number laneSequence
    +string type
    +string agentState
    +string occurredAt
    +string recordedAt
    +string? detail
    +string[]? changedPaths
  }

  class LaneEventReplay {
    +LaneEventRecord[] events
    +number nextCursor
    +number latest
    +boolean caughtUp
  }

  class LaneEventConflict {
    <<enum>>
    "event_id_reused"
    "run_sequence_conflict"
    "lane_left"
  }

  LaneEventEnvelope --|> AgentEvent : "spreads fields"
  LaneEventRecord --|> LaneEventEnvelope : "adds laneSequence, recordedAt"
  LaneEventReplay --> LaneEventRecord : "contains"
```

**Diagram sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.test.ts (contracts):1-195](file://packages/contracts/test/lane-events.test.ts#L1-L195)

### Domain Event Definitions

#### `session_started`
- Purpose: Creates a run and moves the lane toward working.
- Expected `agentState`: Usually `running`; the projection forces `working` regardless of the stamped state.
- Payload requirements:
  - Must include `eventId`, `runId`, and `runSequence = 1`.
  - May include bounded `detail` and `changedPaths`.
- Ordering: First event for a run; later events use increasing `runSequence`.
- Conflict rules:
  - Reusing `eventId` with identical content returns the original stored row.
  - Reusing `eventId` with different content is `event_id_reused`.
  - A non-one `runSequence` is `run_sequence_conflict`.
  - A closed lane rejects new events with `lane_left`.
- Projection effect: Sets `lanes.agent_status` to `working`.

Example payload structure:
- `eventId`: UUID.
- `runId`: UUID.
- `runSequence`: 1.
- `type`: `"session_started"`.
- `agentState`: `"running"`.
- `occurredAt`: ISO timestamp.
- Optional `detail`: short status line.
- Optional `changedPaths`: repository-relative paths.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### `status_changed`
- Purpose: Reports a non-terminal state change without implying completion.
- Expected `agentState`: Any non-terminal state such as `queued`, `running`, `waiting-approval`, or `blocked`.
- Payload requirements: Same normalized envelope rules apply.
- Ordering: Follows `session_started` within the same run.
- Projection effect:
  - `queued` or `running` → `working`.
  - `waiting-approval` or `blocked` → `waiting`.
  - Terminal states → `idle`.

Example payload structure:
- `type`: `"status_changed"`.
- `agentState`: `"waiting-approval"` or another non-terminal state.
- Optional `detail`: short status explanation.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### `progress_summary`
- Purpose: Carries progress information without changing terminal status.
- Expected `agentState`: Non-terminal state carried by the event.
- Payload requirements: Same normalized envelope rules apply.
- Ordering: Can appear multiple times during a run.
- Projection effect: Preserves the status implied by its `agentState`.

Example payload structure:
- `type`: `"progress_summary"`.
- `agentState`: `"running"`.
- Optional `detail`: progress description.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### `approval_waiting`
- Purpose: Indicates the provider is waiting for user approval.
- Expected `agentState`: `"waiting-approval"`.
- Payload requirements: Same normalized envelope rules apply.
- Ordering: Occurs while the run is active.
- Projection effect: Sets `lanes.agent_status` to `waiting`.

Example payload structure:
- `type`: `"approval_waiting"`.
- `agentState`: `"waiting-approval"`.
- Optional `detail`: reason the action needs approval.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### `files_changed`
- Purpose: Records repository-relative paths affected by a provider operation.
- Expected `agentState`: Non-terminal state carried by the event.
- Payload requirements:
  - `changedPaths` must contain repository-relative paths.
  - Absolute paths, Windows drive letters, escape segments, more than 200 paths, or overly long `detail` are rejected.
- Ordering: Non-terminal; can repeat across a run.
- Projection effect: Preserves the status implied by its `agentState`.

Example payload structure:
- `type`: `"files_changed"`.
- `agentState`: `"running"`.
- `changedPaths`: e.g., `["src/index.ts", "lib/util.ts"]`.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.test.ts (contracts):1-195](file://packages/contracts/test/lane-events.test.ts#L1-L195)

#### `session_finished`
- Purpose: Terminates a run with a terminal outcome.
- Expected `agentState`: `completed`, `failed`, or `cancelled`.
- Payload requirements: Same normalized envelope rules apply.
- Ordering: Final event for the run.
- Projection effect: Sets `lanes.agent_status` to `idle`.
- Recovery meaning:
  - `completed` means successful termination.
  - `failed` means a known failure.
  - `cancelled` means intentional cancellation.
  - Absence of this event after a disconnect is treated as `interrupted` in the higher-level lifecycle.

Example payload structure:
- `type`: `"session_finished"`.
- `agentState`: `"completed"`, `"failed"`, or `"cancelled"`.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### `session_error`
- Purpose: Durable diagnostic evidence of a provider failure.
- Expected `agentState`: Diagnostic state attached to the event.
- Payload requirements: Same normalized envelope rules apply.
- Ordering: May appear alongside other events but does not itself terminate the run.
- Projection effect: Changes nothing; this avoids confusing a diagnostic with a clean finish.
- Recovery meaning: If no subsequent terminal event arrives, the run may be considered interrupted.

Example payload structure:
- `type`: `"session_error"`.
- `agentState`: diagnostic state.
- Optional `detail`: error summary.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)

### Persistence in the Activities and Lane Tables
Lane agent events are **not** written into the coordination activity log. The two logs have different producers, sequences, and authorizations:

| Log | Table | Owner | Sequence | Purpose |
|---|---|---|---|---|
| Lane agent events | `lane_events` | Lane actor via provider adapter | `runSequence` per run, `laneSequence` per lane | Provider-run history and lane status projection |
| Coordination events | `activity_events` | Coordination engine | Workspace sequence and session sequence | Engine replay and workspace-wide activity stream |

The `lane_events` table enforces four structural invariants:

| Invariant | Constraint | Effect |
|---|---|---|
| Ordered lane cursor | `unique(lane_id, lane_sequence)` | Cursor is never renumbered or reused. |
| Idempotent delivery | `unique(lane_id, event_id)` | Retry with the same ID is duplicate, not a second row. |
| Contiguous run | `unique(run_id, run_sequence)` | Run events are ordered and gap-free. |
| Positive cursors | `check(... >= 1)` | Neither sequence starts at zero. |

Row-level security scopes reads and inserts by workspace. The table is append-only: there is no update or delete policy under forced RLS.

```mermaid
flowchart TD
  Start(["Append request"]) --> CheckLane["Check lane exists,<br/>workspace-scoped,<br/>session-scoped"]
  CheckLane -->|Not found| NotFound["Return not_found"]
  CheckLane --> CheckId["Check event_id uniqueness"]
  CheckId -->|Duplicate identical| Duplicate["Return original row"]
  CheckId -->|Different content| ConflictReuse["Return event_id_reused"]
  CheckId --> CheckLive{"Lane left?"}
  CheckLive -->|Yes| ConflictLeft["Return lane_left"]
  CheckLive -->|No| CheckRun["Check run_sequence is next"]
  CheckRun -->|Gap or repeat| ConflictSeq["Return run_sequence_conflict"]
  CheckRun --> Allocate["Allocate lane_sequence"]
  Allocate --> Insert["Insert lane_events row"]
  Insert --> UpdateStatus{"Derived status?"}
  UpdateStatus -->|Yes| UpdateLane["Update lanes.agent_status"]
  UpdateStatus -->|No| Done(["Return appended"])
  UpdateLane --> Done
```

**Diagram sources**
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

**Section sources**
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Replay and State Reconstruction
Replay uses the durable `laneSequence` cursor. A client persists the last processed cursor after applying the page, reconnects with `after=N`, and receives rows where `laneSequence > N`. The replay response includes:

| Field | Meaning |
|---|---|
| `events` | Ordered events since the cursor, clamped to the page limit. |
| `nextCursor` | Last `laneSequence` returned, or the requested cursor when empty. |
| `latest` | Highest `laneSequence` for the lane. |
| `caughtUp` | Whether the client has seen up to the latest server cursor. |

Reconstruction steps:

```mermaid
flowchart TD
  Start(["Client reconnects"]) --> Fetch["GET events with after=cursor"]
  Fetch --> HasMore{"Has more events?"}
  HasMore -->|Yes| Apply["Apply events in laneSequence order"]
  Apply --> Persist["Persist last laneSequence"]
  Persist --> Fetch
  HasMore -->|No| End(["State reconstructed"])
```

**Diagram sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Event Ordering Guarantees
- `recordedAt` is server time and is **not** the ordering key.
- `occurredAt` is provider time and is preserved but not sorted by.
- Per-lane ordering is by `laneSequence`.
- Per-run ordering is by `runSequence`.
- A retry with the same `eventId` and identical envelope is idempotent and does not allocate a new `laneSequence`.
- Two deliveries for the same lane serialize through the lane lock in the PostgreSQL adapter; the unique constraint is a safety declaration, not the serialization mechanism.

**Section sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)

### Conflict Resolution
When multiple events target the same aggregate, the system distinguishes normal retries from incompatible mutations:

| Conflict | Cause | Client action |
|---|---|---|
| `event_id_reused` | Same `eventId` with different immutable envelope content. | Generate a new `eventId`; do not retry blindly. |
| `run_sequence_conflict` | `runSequence` is not exactly `max(previous runSequence) + 1` for that run. | Re-read the run boundary or restart the run with a new `runId`. |
| `lane_left` | The lane has been released or closed. | Stop appending; the lane accepts no new events. |

The memory adapter and PostgreSQL adapter follow the same check order:
1. Scope lane lookup.
2. Idempotency check.
3. Liveness check.
4. Run-sequence check.
5. Lane-cursor allocation and insert.
6. Status projection update.

```mermaid
flowchart TD
  A["Append event"] --> B{"Same eventId already stored?"}
  B -->|Yes and identical| C["Return duplicate with original row"]
  B -->|Yes and different| D["Return event_id_reused"]
  B -->|No| E{"Lane left?"}
  E -->|Yes| F["Return lane_left"]
  E -->|No| G{"runSequence == previous + 1?"}
  G -->|No| H["Return run_sequence_conflict"]
  G -->|Yes| I["Append and return laneSequence"]
```

**Diagram sources**
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)

### Serialization and Deserialization
Serialization format:
- HTTP payloads are JSON.
- `changedPaths` is serialized as a JSON array.
- Timestamps are ISO strings.
- `occurredAt` is compared as an instant, not as raw text, so fractional-second precision differences do not break idempotency.

Deserialization logic:
- Zod schemas validate wire input before storage.
- The envelope spreads the base `agentEventSchema`, so fields cannot silently drift between contracts.
- Unknown envelope keys are rejected.
- Path validation rejects absolute paths, Windows drive letters, escape segments, too many paths, and oversized `detail`.
- The server record schema additionally validates `laneSequence` and `recordedAt`.

Error handling for malformed events:
- Invalid request bodies produce an invalid-request response.
- Conflicts produce machine-readable reasons instead of generic errors.
- Rejected values are not echoed back to clients or logs.

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.test.ts (contracts):1-195](file://packages/contracts/test/lane-events.test.ts#L1-L195)
- [lane-event-routes.test.ts:1-200](file://apps/api/test/lane-event-routes.test.ts#L1-L200)

### Versioning Strategy and Backward Compatibility
Versioning is conservative and additive:

| Area | Current strategy | Compatibility guarantee |
|---|---|---|
| Event types | Closed set in `agentEventSchema` | New types require explicit schema and migration changes. |
| Agent states | Additive enum including `cancelled` | Consumers that do not know a value treat it as “not running.” |
| Envelope fields | Strict object spreading the base event | Adding a base field automatically appears in the envelope; adding an envelope-only field requires a schema change. |
| Transport vs. domain | Transport envelope wraps normalized event | The domain payload is not redefined, reducing duplication risk. |
| Database enums | Checked constraints for values consumed by projections | Unknown values would break projection switches, so they are constrained. |
| Replay cursors | Numeric `laneSequence` | Existing clients continue reading by number; new fields are backward-compatible additions. |

Backward compatibility rules:
- New event types should not be introduced without updating both the contract schema and any projection switch.
- New optional fields should default safely so older clients remain valid.
- Removing or renaming required fields is breaking and must be coordinated with consumers.
- The `cancelled` agent state was added additively so existing consumers still work.
- The envelope deliberately forbids free-form fields such as prompts, transcripts, tool output, stderr, or provider session identifiers.

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.test.ts (contracts):1-195](file://packages/contracts/test/lane-events.test.ts#L1-L195)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

### Example Payloads

#### Session started
```json
{
  "eventId": "uuid-of-idempotency-key",
  "runId": "uuid-of-codehaven-run",
  "runSequence": 1,
  "type": "session_started",
  "agentState": "running",
  "occurredAt": "2026-10-27T10:00:00.000Z",
  "detail": "Agent session started",
  "changedPaths": ["src/main.ts"]
}
```

#### Approval waiting
```json
{
  "eventId": "uuid-of-idempotency-key",
  "runId": "uuid-of-codehaven-run",
  "runSequence": 2,
  "type": "approval_waiting",
  "agentState": "waiting-approval",
  "occurredAt": "2026-10-27T10:00:01.000Z",
  "detail": "Waiting for user approval"
}
```

#### Files changed
```json
{
  "eventId": "uuid-of-idempotency-key",
  "runId": "uuid-of-codehaven-run",
  "runSequence": 3,
  "type": "files_changed",
  "agentState": "running",
  "occurredAt": "2026-10-27T10:00:02.000Z",
  "changedPaths": ["src/index.ts", "lib/util.ts"]
}
```

#### Session finished
```json
{
  "eventId": "uuid-of-idempotency-key",
  "runId": "uuid-of-codehaven-run",
  "runSequence": 4,
  "type": "session_finished",
  "agentState": "completed",
  "occurredAt": "2026-10-27T10:00:03.000Z"
}
```

**Section sources**
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-event-routes.test.ts:1-200](file://apps/api/test/lane-event-routes.test.ts#L1-L200)

## Dependency Analysis
The dependency graph shows how contracts flow into the API service and adapters, and how persistence enforces domain invariants.

```mermaid
graph LR
  Ids["ids.ts"] --> ContractsEnv["lane-event envelope"]
  Schemas["schemas.ts"] --> ContractsEnv
  Cap["capabilities.ts"] --> ContractsEnv
  ContractsEnv --> Service["lane-event service"]
  Service --> Memory["memory-lane-events.ts"]
  Service --> Postgres["postgres-lane-events.ts"]
  Postgres --> Migration["0015_lane_events.sql"]
  Memory --> Migration
  Service --> ControlPlane["0010_durable_control_plane.sql"]
```

**Diagram sources**
- [ids.ts](file://packages/contracts/src/ids.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
- [capabilities.ts:31-69](file://packages/contracts/src/capabilities.ts#L31-L69)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [0010_durable_control_plane.sql:1-200](file://packages/db/migrations/0010_durable_control_plane.sql#L1-L200)

**Section sources**
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts (API service):1-200](file://apps/api/src/lane-events.ts#L1-L200)
- [postgres-lane-events.ts:1-200](file://apps/api/src/adapters/postgres-lane-events.ts#L1-L200)
- [memory-lane-events.ts:1-191](file://apps/api/src/adapters/memory-lane-events.ts#L1-L191)

## Performance Considerations
- Each append runs in one transaction. The PostgreSQL adapter locks the lane row first, making `laneSequence` allocation deterministic and serializing concurrent deliveries to the same lane.
- The replay query filters by `laneSequence > after` and orders by ascending `laneSequence`, relying on the `(lane_id, lane_sequence)` unique index.
- Page size is clamped to 500 events; larger requests are not rejected but are capped.
- `changedPaths` is stored as JSONB and bounded at 200 entries to prevent unbounded payload growth.
- `detail` is bounded at 500 characters to avoid large transcript-like payloads.
- Because `lane_events` is append-only, durability comes from sequential writes and constraints rather than updates.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely cause | Resolution |
|---|---|---|
| `event_id_reused` | The same `eventId` was sent with different content. | Generate a fresh `eventId`; do not reuse immutable keys across different payloads. |
| `run_sequence_conflict` | `runSequence` skipped a number or repeated a value. | Reset to the next expected sequence for the run, or start a new run with a new `runId`. |
| `lane_left` | The lane has been released or closed. | Stop appending to that lane; open a new lane if appropriate. |
| Invalid request | Missing or malformed envelope fields. | Validate against the Zod envelope schema before sending. |
| Replay misses events | Client persisted the cursor before processing. | Persist `nextCursor` only after successfully applying the response. |
| Status looks stale | Event did not imply a new projection. | Inspect the event’s `agentState`; some events, such as `session_error`, do not update status. |
| Server reports unsupported | The deployment lacks migration 0015. | Upgrade the database schema before enabling lane-event ingestion. |

**Section sources**
- [lane-event-routes.test.ts:1-200](file://apps/api/test/lane-event-routes.test.ts#L1-L200)
- [lane-events.ts (contracts):1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.test.ts (contracts):1-195](file://packages/contracts/test/lane-events.test.ts#L1-L195)

## Conclusion
CodeHaven’s lane event system treats provider-run facts as append-only, strongly typed, and replayable. The normalized event schema is defined once in the contracts package and wrapped by a strict transport envelope. Persistence guarantees come from both application checks and database constraints. Conflicts are machine-readable, retries are idempotent, and replay is cursor-driven. New event versions must be introduced carefully, preferring additive changes and explicit schema updates so existing clients remain compatible.