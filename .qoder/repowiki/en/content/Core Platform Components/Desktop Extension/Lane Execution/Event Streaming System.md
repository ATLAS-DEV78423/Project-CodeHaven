# Event Streaming System

<cite>
**Referenced Files in This Document**
- [lane-events-producer.ts](file://apps/desktop-extension/src/session/lane-events-producer.ts)
- [lane-stream.ts](file://apps/desktop-extension/src/session/lane-stream.ts)
- [mission-control-wire.ts](file://apps/desktop-extension/src/session/mission-control-wire.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [realtime-stream.test.ts](file://apps/api/test/realtime-stream.test.ts)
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
This document explains the event streaming system that delivers real-time lane events to clients while keeping durable lane-event records as the authoritative source. The system has two complementary paths:

- **Durable producer path:** normalized agent events are mapped into `LaneEventEnvelope` objects with stable idempotency keys and per-run sequencing before being appended through the lane-event port.
- **Realtime stream path:** an SSE connection fans out activity events and optional lane-change hints, with membership reauthorization, a heartbeat watchdog, and reconnect support.

The design deliberately separates durable storage from delivery: activity events use a workspace-scoped sequence for resuming streams, while lane changes carry their own durable cursor inside the payload so they can be announced without confusing the client’s activity replay position.

## Project Structure
The event streaming system spans four main layers:

| Layer | Responsibility | Key file(s) |
|---|---|---|
| Producer contract | Defines durable envelope types, replay shape, and conflict values | [lane-events.ts](file://packages/contracts/src/lane-events.ts) |
| Producer implementation | Maps normalized agent events into durable envelopes | [lane-events-producer.ts](file://apps/desktop-extension/src/session/lane-events-producer.ts) |
| Server-side realtime stream | SSE transport, polling, membership recheck, and lane tail announcements | [realtime-stream.ts](file://apps/api/src/realtime-stream.ts) |
| Client-side realtime stream | Fetch-based SSE parser, retry loop, idle watchdog, and AbortSignal integration | [lane-stream.ts](file://apps/desktop-extension/src/session/lane-stream.ts) |
| Lane change model | Defines how a live lane frame adapts to the Mission Control snapshot | [mission-control-wire.ts](file://apps/desktop-extension/src/session/mission-control-wire.ts) |

```mermaid
graph TB
    Agent["Normalized Agent Events"] --> Producer["toLaneEventEnvelopes"]
    Producer --> Contracts["LaneEventEnvelope<br/>LaneEventRecord"]
    Contracts --> Port["Lane Event Port"]
    Port --> StreamServer["Realtime Stream Server"]
    StreamClient["SSE Client Loop"] --> Parser["parseFrame / parseFrames"]
    StreamClient --> Handler["MissionControlLaneChange"]
    StreamServer --> StreamClient
    StreamServer --> Activity["Activity Log"]
    StreamServer --> Membership["Membership Recheck"]
```

**Diagram sources**
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)
- [mission-control-wire.ts:705-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L705-L742)

**Section sources**
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)
- [mission-control-wire.ts:705-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L705-L742)

## Core Components

### Durable Lane-Event Envelope Contract
The durable lane-event contract defines three core concepts:

1. **`LaneEventEnvelope`:** one normalized event wrapped with `eventId`, `runId`, and `runSequence`. It spreads the adapter’s `agentEventSchema`, so new event fields arrive without duplicating schema declarations.
2. **`LaneEventRecord`:** the server-stored row, which adds `laneSequence` (the lane cursor) and `recordedAt` (server timestamp).
3. **`LaneEventReplay`:** a page of records plus `nextCursor`, `latest`, and `caughtUp`, used by the client catch-up protocol.

The idempotency key is `eventId`, not `runSequence`. A retry must reuse the same `eventId`; otherwise it becomes a reused-id conflict rather than a safe replay.

```mermaid
erDiagram
  LANE_EVENT_ENVELOPE {
    string eventId PK
    string runId
    number runSequence
    string type
    string occurredAt
    object eventShape
  }

  LANE_EVENT_RECORD {
    string eventId PK
    string runId
    number runSequence
    string type
    string occurredAt
    object eventShape
    number laneSequence
    string recordedAt
  }

  LANE_EVENT_REPLAY {
    array events
    number nextCursor
    number latest
    boolean caughtUp
  }

  LANE_EVENT_ENVELOPE ||--o{ LANE_EVENT_RECORD : "stored as"
  LANE_EVENT_RECORD ||--o{ LANE_EVENT_REPLAY : "paged by"
```

**Diagram sources**
- [lane-events.ts:18-114](file://packages/contracts/src/lane-events.ts#L18-L114)

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Event Production Pipeline: `toLaneEventEnvelopes`
`toLaneEventEnvelopes` is intentionally pure: it does not read a clock or generate identifiers itself. Instead, it receives:

- `runId`: a fresh CodeHaven UUID minted per execution.
- `events`: readonly normalized `AgentEvent[]`.
- `eventId`: a function returning a stable idempotency key; every retry for the same event must return the same value.
- `startSequence`: the previous batch’s last sequence minus one, allowing a single-event producer to compute `runSequence = startSequence + index + 1`.

Each output envelope contains:

| Field | Meaning | Stability |
|---|---|---|
| `eventId` | Idempotency key for append deduplication | Stable across retries |
| `runId` | Opaque run identity | Stable per run |
| `runSequence` | Producer’s per-run counter starting at 1 | Monotonically increasing per run |
| Spread event fields | Normalized agent event data | Deterministic per event |

This design means the producer cannot accidentally derive the provider’s time or assign a transient identifier that would break retry semantics.

```mermaid
flowchart TD
    Start(["Input: runId, events, eventId, startSequence"]) --> Map["Map each event by index"]
    Map --> ComputeSeq["Compute runSequence<br/>= startSequence + index + 1"]
    ComputeSeq --> AssignId["Assign eventId from injected function"]
    AssignId --> SpreadFields["Spread normalized agent event fields"]
    SpreadFields --> Output(["Output: LaneEventEnvelope[]"])
```

**Diagram sources**
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)

**Section sources**
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [lane-events.ts:18-114](file://packages/contracts/src/lane-events.ts#L18-L114)

### Dual-Path Architecture
Events have two distinct delivery responsibilities:

| Path | Purpose | Cursor | Delivery Guarantee |
|---|---|---|---|
| Direct posting | Make normalized events durable and replayable | `laneSequence` | One durable row per idempotent append |
| Realtime stream | Provide near-real-time hints and activity updates | Activity: `workspaceSequence`; Lane: `event.laneSequence` | Transport delivery, not transactional fan-out |

The server-side stream reads `activity_events` directly because it represents durable ordering. It also optionally polls lane changes through `laneTail.changedAfter` when the deployment supports it. This is not a replacement for replaying the lane log; it is a notification channel.

```mermaid
sequenceDiagram
    participant Producer as "Producer"
    participant Port as "Lane Event Port"
    participant Server as "Realtime Stream Server"
    participant Client as "SSE Client"

    Producer->>Port: Append LaneEventEnvelope
    Port-->>Producer: Appended or conflict
    Server->>Port: changedAfter(workspaceId, after, limit)
    Port-->>Server: Changed lane rows
    Server->>Client: event: lane
    Client->>Client: Apply by laneSequence
```

**Diagram sources**
- [realtime-stream.ts:201-305](file://apps/api/src/realtime-stream.ts#L201-L305)
- [lane-events.ts:18-114](file://packages/contracts/src/lane-events.ts#L18-L114)

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-events.ts:18-114](file://packages/contracts/src/lane-events.ts#L18-L114)

## Architecture Overview
The SSE architecture consists of a server-side stream manager and a client-side pump-and-loop implementation.

```mermaid
graph TB
    subgraph "Server"
        Attach["attach(input)"]
        Poll["poll()"]
        PollLanes["pollLanes()"]
        Recheck["recheck()"]
        Heartbeat["heartbeat()"]
        Write["write(chunk)"]
        Close["close(finalFrame?)"]
    end

    subgraph "Client"
        Mint["Mint realtime ticket"]
        Connect["openEventStream"]
        Pump["pump(response)"]
        Parse["parseFrames(buffer)"]
        Dispatch["dispatch(frame)"]
        Retry["wait(delay)"]
        Watchdog["idle watchdog"]
    end

    Attach --> Poll
    Attach --> PollLanes
    Attach --> Recheck
    Attach --> Heartbeat
    Poll --> Write
    PollLanes --> Write
    Recheck --> Close
    Heartbeat --> Write

    Mint --> Connect
    Connect --> Pump
    Pump --> Parse
    Parse --> Dispatch
    Dispatch --> Watchdog
    Pump --> Retry
```

**Diagram sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)

## Detailed Component Analysis

### Server-Side Realtime Stream
The server-side stream owns the HTTP response and manages four timers:

| Timer | Role | Default behavior |
|---|---|---|
| Poll timer | Reads activity events and lane changes | Every `pollMs` |
| Recheck timer | Re-reads membership for authorization | Every `recheckMs` |
| Heartbeat timer | Writes a comment frame | Every `heartbeatMs` |
| Lane watermark | Tracks `recordedAt` boundary | Starts behind current time |

Key behaviors:

- Activity frames include an `id:` line derived from `workspaceSequence`, enabling `Last-Event-ID` resume.
- Lane frames do **not** include an `id:` line. Their durable cursor travels inside `event.laneSequence`.
- If a full batch of lane changes is returned, the watermark steps back one millisecond to handle ties in `recordedAt`; duplicates are dropped by the client using `laneSequence`.
- Membership removal sends `event: revoked` and closes the socket immediately.
- The initial capability frame `event: ready` tells the client whether this deployment supports lane events (`lanes: true/false`).

```mermaid
flowchart TD
    Attach["attach(input)"] --> Init["Initialize cursor, watermark, timers"]
    Init --> Headers["Write SSE headers"]
    Headers --> RetryHint["Write retry hint"]
    RetryHint --> Ready["Write event: ready"]
    Ready --> Timers["Start poll, recheck, heartbeat timers"]
    Timers --> Poll["Poll activity events"]
    Poll --> Activity["Write activity frames with id:"]
    Activity --> UpdateCursor["Update workspaceSequence"]
    Timers --> PollLanes["Poll lane changes"]
    PollLanes --> LaneFrame["Write event: lane"]
    LaneFrame --> UpdateWatermark["Update lane watermark"]
    Timers --> Recheck["Recheck membership"]
    Recheck --> Removed{"Removed?"}
    Removed -->|Yes| Revoked["Write event: revoked"]
    Revoked --> Close["Close response"]
    Removed -->|No| Continue["Continue"]
```

**Diagram sources**
- [realtime-stream.ts:100-305](file://apps/api/src/realtime-stream.ts#L100-L305)

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [realtime-stream.test.ts:1-200](file://apps/api/test/realtime-stream.test.ts#L1-L200)

### Client-Side SSE Frame Format: `SseFrame`
The client parses standard SSE fields but uses a custom parser rather than browser `EventSource`, because the extension host is Node.

| Field | Type | Meaning |
|---|---|---|
| `event` | Optional string | Frame name: `ready`, `activity`, `lane`, `revoked` |
| `id` | Optional string | Last event ID for activity resume |
| `data` | Optional string | JSON payload |
| `retry` | Optional number | Server hint for minimum retry delay in milliseconds |

Important parsing rules:

- Comments starting with `:` are ignored.
- Multiple `data:` lines are joined with newline characters.
- A leading space after the colon is framing, not part of the value.
- Frames containing none of the recognized fields are treated as keep-alive comments and return `undefined`.
- Frames are split on double newlines; incomplete trailing bytes remain buffered until the next read.

```mermaid
flowchart TD
    Buffer["Incoming text buffer"] --> Split["Split on '\\n\\n'"]
    Split --> Complete["Complete parts"]
    Split --> Partial["Incomplete tail"]
    Complete --> ParseLine["Parse each line"]
    ParseLine --> Comment{"Comment or empty?"}
    Comment -->|Yes| Skip["Skip"]
    Comment -->|No| Field["Split on first ':'"]
    Field --> Event{"Field type"}
    Event -->|event| SetEvent["Set event field"]
    Event -->|id| SetId["Set id field"]
    Event -->|data| JoinData["Join data lines"]
    Event -->|retry| ParseRetry["Parse integer ms"]
    SetEvent --> Result["Return SseFrame"]
    SetId --> Result
    JoinData --> Result
    ParseRetry --> Result
```

**Diagram sources**
- [lane-stream.ts:33-115](file://apps/desktop-extension/src/session/lane-stream.ts#L33-L115)

**Section sources**
- [lane-stream.ts:1-115](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L115)

### Frame Parsing: `parseFrame` and `parseFrames`
`parseFrame` converts one raw SSE fragment into an `SseFrame`. `parseFrames` splits a larger buffer into complete frames and returns the remaining partial buffer.

Complexity:

- `parseFrame`: O(n) over the lines in one frame.
- `parseFrames`: O(b) over all bytes in the buffer, plus O(f) where f is the number of complete frames parsed.
- Memory usage grows with the accumulated buffer and any partial frame retained between reads.

Because TCP segmentation, proxies, and buffering can split frames arbitrarily, the parser never assumes one `fetch` read equals one frame. Only a blank-line boundary is authoritative.

```mermaid
flowchart TD
    Input["Buffer string"] --> SplitDouble["Split on '\\n\\n'"]
    SplitDouble --> Parts["Array of parts"]
    Parts --> Last["Pop last element as rest"]
    Last --> Rest["Return as incomplete tail"]
    Parts --> ForEach["Iterate complete parts"]
    ForEach --> TryParse["Call parseFrame"]
    TryParse --> Valid{"Valid frame?"}
    Valid -->|Yes| Push["Push to frames array"]
    Valid -->|No| Ignore["Ignore keep-alive"]
    Push --> Done["Return {frames, rest}"]
    Ignore --> Done
```

**Diagram sources**
- [lane-stream.ts:88-115](file://apps/desktop-extension/src/session/lane-stream.ts#L88-L115)

**Section sources**
- [lane-stream.ts:33-115](file://apps/desktop-extension/src/session/lane-stream.ts#L33-L115)

### Connection Management and Retry Logic
The client loop implements a resilient lifecycle:

1. Mint a realtime ticket.
2. Open the event stream with the ticket and optional `lastEventId`.
3. Pump the response body frame by frame.
4. On failure or timeout, wait with exponential-style delay bounded by floor and ceiling values.
5. Re-mint the ticket on each reconnect attempt.

Retry behavior:

- Default retry interval starts at 1,000 ms.
- The server’s `retry:` hint is accepted only if it falls between 100 ms and 30,000 ms.
- A `forbidden` ticket route maps to unsupported or revoked depending on context.
- An `unauthorized` failure is retried once to tolerate credential rotation; a second refusal stops the stream.
- A revoked frame stops the loop permanently; reconnecting after revocation would hammer a refusal.

```mermaid
flowchart TD
    Start(["startLaneStream"]) --> Mint["Mint ticket"]
    Mint --> MintOk{"Ticket ok?"}
    MintOk -->|Unsupported| Unsupported["Return 'unsupported'"]
    MintOk -->|Forbidden| Revoked["onRevoked and return 'revoked'"]
    MintOk -->|Unauthorized| StopAuth["Return 'stopped'"]
    MintOk -->|Delay| WaitMint["Wait delay"]
    WaitMint --> Mint
    MintOk -->|Success| Connect["Open event stream"]
    Connect --> ConnectOk{"Opened ok?"}
    ConnectOk -->|Unsupported| Unsupported
    ConnectOk -->|Forbidden| Revoked
    ConnectOk -->|Unauthorized| Retried{"Already retried?"}
    Retried -->|Yes| StopAuth
    Retried -->|No| MarkRetried["Mark retried401"]
    MarkRetried --> WaitConnect["Wait delay"]
    WaitConnect --> Connect
    ConnectOk -->|Success| Pump["Pump frames"]
    Pump --> Outcome{"Outcome"}
    Outcome -->|Revoked| ReturnRevoked["Return 'revoked'"]
    Outcome -->|Aborted| ReturnStopped["Return 'stopped'"]
    Outcome -->|Ended| WaitDelay["Wait delay"]
    WaitDelay --> Mint
```

**Diagram sources**
- [lane-stream.ts:201-443](file://apps/desktop-extension/src/session/lane-stream.ts#L201-L443)

**Section sources**
- [lane-stream.ts:201-443](file://apps/desktop-extension/src/session/lane-stream.ts#L201-L443)

### Idle Watchdog and AbortSignal Integration
The client maintains an idle watchdog that aborts the connection if no data arrives within `DEFAULT_IDLE_MS`, which is 31 seconds by default. Every chunk resets the watchdog. If the watchdog fires, the pump loop ends, and the outer retry loop decides whether to reconnect.

AbortSignal integration has two levels:

| Signal | Purpose | Effect |
|---|---|---|
| `connection.signal` | Per-connection reader | Cancels the current SSE body |
| `outer` signal | Stream lifecycle | Stops the entire retry loop |

When the caller invokes `close()`, it aborts the controller, which removes its listener and propagates the abort to the active connection. The pump’s `finally` block cancels the reader even on exceptions, preventing resource leaks.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Connecting : "mint ticket"
    Connecting --> Connected : "stream opened"
    Connected --> Watching : "frame received"
    Watching --> Watching : "more frames"
    Watching --> Reconnect : "watchdog timeout"
    Watching --> Revoked : "event: revoked"
    Watching --> Ended : "reader done"
    Reconnecting --> Connecting : "retry delay"
    Reconnected --> Connected : "new stream"
    Revoked --> [*]
    Ended --> Reconnecting
    Stopped --> [*]
```

**Diagram sources**
- [lane-stream.ts:201-443](file://apps/desktop-extension/src/session/lane-stream.ts#L201-L443)

**Section sources**
- [lane-stream.ts:201-443](file://apps/desktop-extension/src/session/lane-stream.ts#L201-L443)

### Handling Connection Revocation
There are two revocation points:

| Source | Behavior |
|---|---|
| Server membership recheck | Sends `event: revoked` and closes the response |
| Client-side forbidden/unauthorized flow | Calls `onRevoked` and returns status `"revoked"` |

A revoked stream must not reconnect automatically. The client distinguishes revocation from network errors because reconnecting after a membership removal would repeatedly hammer an authorization refusal.

Best practice for consumers:

- Treat `revoked` as terminal for that stream instance.
- Do not silently retry indefinitely.
- Notify the user or higher-level controller that authorization has ended.
- Preserve the last known state rather than blanking the surface.

**Section sources**
- [realtime-stream.ts:238-305](file://apps/api/src/realtime-stream.ts#L238-L305)
- [lane-stream.ts:201-443](file://apps/desktop-extension/src/session/lane-stream.ts#L201-L443)

### MissionControlLaneChange
`MissionControlLaneChange` is the client-side model for one lane update received through the realtime stream. It contains:

| Field | Type | Meaning |
|---|---|---|
| `laneId` | Lane identifier | Identifies the affected lane |
| `agentStatus` | Registry status label | Current projected agent status |
| `event` | `LaneEventRecord` | Stored durable record validated by the contract schema |

The lane frame validator checks:

1. The payload is a JSON object.
2. `laneId` is a non-empty string.
3. `agentStatus` is one of the allowed statuses.
4. `event` validates against `laneEventRecordSchema`.

If validation fails, the frame is dropped and the stream continues. Malformed frames are considered transient transport noise rather than snapshot failures.

```mermaid
classDiagram
    class MissionControlLaneChange {
        +string laneId
        +string agentStatus
        +LaneEventRecord event
    }

    class LaneEventRecord {
        +string eventId
        +string runId
        +number runSequence
        +string type
        +string occurredAt
        +object eventShape
        +number laneSequence
        +string recordedAt
    }

    MissionControlLaneChange --> LaneEventRecord : "contains"
```

**Diagram sources**
- [mission-control-wire.ts:705-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L705-L742)
- [lane-events.ts:64-114](file://packages/contracts/src/lane-events.ts#L64-L114)

**Section sources**
- [mission-control-wire.ts:705-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L705-L742)
- [lane-events.ts:64-114](file://packages/contracts/src/lane-events.ts#L64-L114)
- [lane-stream.ts:116-200](file://apps/desktop-extension/src/session/lane-stream.ts#L116-L200)

### Applying Lane Changes to the Snapshot
The wire layer provides `applyLaneChange`, which updates a Mission Control snapshot without re-fetching all routes. It:

- Finds the matching lane.
- Ignores lanes not present in the snapshot.
- Drops duplicate or older `laneSequence` values.
- Updates `agentState`, `agentStatus`, and `lastEvent` using the same projection logic used by the normal lane read.

This ensures that live frames produce the same derived presentation as replayed events.

**Section sources**
- [mission-control-wire.ts:705-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L705-L742)

## Dependency Analysis
The system’s dependencies are layered to avoid tight coupling between transport, persistence, and presentation.

```mermaid
graph LR
    Contracts["@codehaven/contracts"] --> Producer["toLaneEventEnvelopes"]
    Contracts --> StreamClient["lane-stream.ts"]
    Contracts --> Wire["mission-control-wire.ts"]
    Producer --> Ports["Lane event ports"]
    Ports --> Server["realtime-stream.ts"]
    Server --> Activity["ActivityPort"]
    Server --> Membership["MembershipPort"]
    Server --> LaneTail["LaneEventPort.changedAfter"]
    StreamClient --> ApiClient["ApiClient"]
    StreamClient --> Wire
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)
- [mission-control-wire.ts:1-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L742)

Coupling notes:

- The producer depends only on the contracts, making it testable without network or database access.
- The server stream depends on ports, not concrete adapters, enabling memory and Postgres implementations.
- The client stream depends on a minimal API client interface, which allows tests to inject fake responses.
- The wire adapter keeps presentation shape separate from transport frame shape.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-stream.ts:1-443](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L443)
- [mission-control-wire.ts:1-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L742)

## Performance Considerations

### Batch Size and Backpressure
The server uses a batch size of 100 events per poll. This avoids emitting one large burst per event while still draining backlog quickly. The trade-off is that late subscribers may see small bursts when catching up.

### Watermark Tie Handling
Lane changes are read by `recorded_at`, which the server controls indirectly through the adapter. When a full batch is returned, the watermark moves back one millisecond so tied rows are re-read. Clients drop duplicates by `laneSequence`, which is safer than trying to guess order from timestamps.

### Memory Usage
The client buffers all unread SSE bytes until a double-newline boundary is found. Large payloads or slow consumers can increase memory pressure. Consumers should process frames promptly and avoid holding long-lived references to frame data.

### Timer Lifecycle
Both server and client timers are cleared when connections close. The server explicitly clears poll, recheck, and heartbeat timers; the client clears idle timeouts and cancels the reader in a `finally` block.

### Reconnect Backoff
The client clamps server retry hints to a floor of 100 ms and a ceiling of 30 seconds. This prevents busy loops while honoring reasonable server guidance.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: No Lane Frames Appear
Check these conditions:

1. The server responded with `event: ready` and `lanes: false`. This means the deployment lacks lane-event support.
2. The lane-event port was not configured on the server.
3. No lane exists for the workspace.
4. The client is waiting for activity events instead of lane frames.

**Section sources**
- [realtime-stream.ts:150-305](file://apps/api/src/realtime-stream.ts#L150-L305)
- [realtime-stream.test.ts:336-420](file://apps/api/test/realtime-stream.test.ts#L336-L420)

### Symptom: Duplicate Lane Frames
Expected behavior:

- The server may send duplicate lane frames when `recorded_at` ties occur.
- The client drops duplicates by comparing `laneSequence`.
- If the consumer sees duplicates, check whether it applies frames before the deduplication layer.

**Section sources**
- [realtime-stream.ts:218-245](file://apps/api/src/realtime-stream.ts#L218-L245)
- [mission-control-wire.ts:725-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L725-L742)

### Symptom: Stream Closes After Membership Change
This is intentional. The membership recheck runs every `recheckMs`, and a removed member receives `event: revoked`. The client should stop reconnecting and treat the session as terminated.

**Section sources**
- [realtime-stream.ts:247-265](file://apps/api/src/realtime-stream.ts#L247-L265)
- [realtime-stream.test.ts:420-520](file://apps/api/test/realtime-stream.test.ts#L420-L520)

### Symptom: Retry Loop Hangs
Likely causes:

- The server sent a `retry:` hint below 100 ms or above 30,000 ms.
- The client is waiting for activity frames while only lane events are produced.
- The stream is open but idle, and the consumer expects immediate frames.

Mitigations:

- Verify the capability frame indicates supported lanes.
- Inspect the last activity cursor.
- Ensure the consumer handles both `activity` and `lane` frames.

**Section sources**
- [lane-stream.ts:33-87](file://apps/desktop-extension/src/session/lane-stream.ts#L33-L87)
- [lane-stream.ts:360-443](file://apps/desktop-extension/src/session/lane-stream.ts#L360-L443)

### Symptom: Idempotent Append Fails With Reused Event ID
If `eventId` differs between retries, the server treats it as a collision, not a replay. Always reuse the same `eventId` for the same logical event.

**Section sources**
- [lane-events.ts:18-63](file://packages/contracts/src/lane-events.ts#L18-L63)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)

## Conclusion
The event streaming system cleanly separates durable lane-event persistence from near-real-time delivery. The producer pipeline guarantees stable idempotency keys and monotonic per-run sequences. The server-side SSE stream provides secure, membership-aware fan-out with activity resume and lane-change hints. The client-side implementation provides robust parsing, retry backoff, idle watchdog protection, and AbortSignal-driven lifecycle control. Together, these components support both durable replay and responsive real-time UI updates without conflating their responsibilities.

[No sources needed since this section summarizes without analyzing specific files]