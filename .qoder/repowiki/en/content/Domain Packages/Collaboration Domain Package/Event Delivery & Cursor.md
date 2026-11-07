# Event Delivery & Cursor

<cite>
**Referenced Files in This Document**
- [delivery.ts](file://packages/collaboration-domain/src/delivery.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [delivery.test.ts](file://packages/collaboration-domain/test/delivery.test.ts)
- [acceptance-run.test.ts](file://tests/integration/coordination/acceptance-run.test.ts)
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
10. [Appendices](#appendices)

## Introduction
This document describes the durable-first event delivery layer used by the coordination engine. It explains how `CoordinationBus`, `CoordinationSubscriber`, `EventCursor`, and `retryDelayMs` cooperate to deliver only committed events, rebuild client-side projections safely, and recover resiliently from network failures. The central contract is simple: publish a `CoordinationResult` after the engine has appended its events; the bus fans out exactly those events, so rolled-back mutations never escape the engine boundary.

## Project Structure
The durable delivery primitives live in the collaboration domain package, while their types and validation are defined in the contracts package. Tests in both the domain package and the integration suite exercise fan-out, cursor semantics, re-delivery, and exponential backoff.

```mermaid
graph TB
  subgraph "Contracts"
    Events["events.ts"]
  end

  subgraph "Collaboration Domain"
    Engine["engine.ts"]
    Delivery["delivery.ts"]
  end

  subgraph "Tests"
    DeliveryTest["delivery.test.ts"]
    Acceptance["acceptance-run.test.ts"]
  end

  Events --> Engine
  Events --> Delivery
  Engine --> Delivery
  DeliveryTest --> Delivery
  DeliveryTest --> Engine
  Acceptance --> Delivery
  Acceptance --> Engine
```

**Diagram sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [delivery.test.ts:1-120](file://packages/collaboration-domain/test/delivery.test.ts#L1-L120)
- [acceptance-run.test.ts:1-120](file://tests/integration/coordination/acceptance-run.test.ts#L1-L120)

**Section sources**
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [delivery.test.ts:1-120](file://packages/collaboration-domain/test/delivery.test.ts#L1-L120)
- [acceptance-run.test.ts:1-120](file://tests/integration/coordination/acceptance-run.test.ts#L1-L120)

## Core Components
The delivery layer exposes four responsibilities:

| Component | Responsibility | Key Contract |
|---|---|---|
| `CoordinationBus` | Publishes committed results and fans them out to subscribers | `publishResult` delivers exactly `result.events`; `subscribe` returns an unsubscribe function; `subscriberCount` reports current listeners |
| `CoordinationSubscriber` | Receives arrays of already-committed events | Invoked with `readonly CoordinationEvent[]`; must be idempotent because re-delivery can occur |
| `EventCursor` | Replays the ordered log on the client side | Tracks `sequence` and `applied`, deduplicates by `eventId`, and returns a discriminated `CursorDecision` |
| `retryDelayMs` | Computes bounded exponential backoff | Starts at 100ms, doubles per attempt, clamped at 5000ms |

**Section sources**
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)

## Architecture Overview
The durable-first contract is enforced by composition:

1. A caller invokes a mutation on `CoordinationEngine`.
2. The engine appends durable events only when the mutation succeeds.
3. The engine returns a `CoordinationResult` carrying exactly those appended events.
4. The caller calls `bus.publishResult(result)`.
5. The bus broadcasts `result.events` to every active subscriber.

Because the bus receives no raw event stream and cannot invent events, a rolled-back mutation whose result carries an empty `events` array is delivered as nothing.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Engine as "CoordinationEngine"
  participant Bus as "CoordinationBus"
  participant Subscriber as "CoordinationSubscriber"

  Caller->>Engine: "Mutation(input)"
  Engine-->>Caller: "CoordinationResult{events}"
  Caller->>Bus: "publishResult(result)"
  alt "result.events is non-empty"
    loop "for each subscriber"
      Bus->>Subscriber: "events"
    end
  else "result.events is empty"
    Note over Bus: "No delivery occurs"
  end
```

**Diagram sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)

**Section sources**
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)
- [delivery.test.ts:160-200](file://packages/collaboration-domain/test/delivery.test.ts#L160-L200)

## Detailed Component Analysis

### CoordinationBus and CoordinationSubscriber
`createCoordinationBus` creates an in-memory bus backed by a `Set` of subscribers. Its design emphasizes safety and simplicity:

- `publishResult<T>(result)` iterates subscribers and passes `result.events`. If the array is empty, it returns immediately without calling any subscriber.
- `subscribe(subscriber)` adds the listener and returns a cleanup function that removes it.
- `subscriberCount` reflects `subscribers.size`.

Fan-out semantics:
- Every active subscriber receives the same event array.
- Subscribers receive events in insertion order.
- Unsubscribed subscribers stop receiving future deliveries.
- There is no acknowledgment mechanism; subscribers must be idempotent.

```mermaid
classDiagram
  class CoordinationBus {
    +publishResult(result) void
    +subscribe(subscriber) () => void
    +subscriberCount number
  }

  class CoordinationSubscriber {
    <<function>>
    +(events) void
  }

  CoordinationBus --> CoordinationSubscriber : "fans out"
```

**Diagram sources**
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)

Key behavioral guarantees verified by tests:
- Multiple subscribers receive the same batch.
- Unsubscribing stops delivery and updates `subscriberCount`.
- Rejected or conflict results with zero events produce no delivery.
- An `ok` result delivers exactly the engine’s returned event count.
- The bus stream equals the engine’s persisted event snapshot after the scenario completes.

**Section sources**
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)
- [delivery.test.ts:201-280](file://packages/collaboration-domain/test/delivery.test.ts#L201-L280)

### CoordinationResult and the Broadcast-After-Commit Contract
`CoordinationResult` is a discriminated union representing success and failure outcomes:

| Result state | Meaning for delivery |
|---|---|
| `status: "ok"` | Contains `value` and the committed `events`; these events should be published |
| `status: "rejected"` | Validation or precondition failure; may carry zero events |
| `status: "conflict"` | Concurrency or invariant violation; may carry zero events |
| `status: "waiting"` | Work cannot proceed yet but may still have appended events |

The critical rule is not that only `"ok"` results are published. Instead, callers should publish whatever the engine returns. The bus then delivers exactly `result.events`. In practice:
- A successful mutation publishes its events.
- A waiting mutation may also publish events already appended before the wait.
- A rejected or conflicted mutation often publishes an empty event array, which the bus ignores.

```mermaid
flowchart TD
  Start(["Call engine mutation"]) --> Result["Receive CoordinationResult"]
  Result --> HasEvents{"Has events?"}
  HasEvents -->|"Yes"| Publish["bus.publishResult(result)"]
  HasEvents -->|"No"| Skip["Skip delivery"]
  Publish --> FanOut["Fan out result.events to subscribers"]
  Skip --> End(["Done"])
  FanOut --> End
```

**Diagram sources**
- [engine.ts:80-120](file://packages/collaboration-domain/src/engine.ts#L80-L120)
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)
- [delivery.test.ts:160-200](file://packages/collaboration-domain/test/delivery.test.ts#L160-L200)

Why this prevents leaked rolled-back mutations:
- If the engine detects duplicate event IDs during append, it rejects the mutation and returns an empty event array.
- Because the bus only forwards what the engine returned, those uncommitted events never reach subscribers.
- Integration tests assert that after a conflict, the engine’s event log length does not grow and the bus stream remains unchanged.

**Section sources**
- [engine.ts:80-120](file://packages/collaboration-domain/src/engine.ts#L80-L120)
- [delivery.test.ts:281-320](file://packages/collaboration-domain/test/delivery.test.ts#L281-L320)

### EventCursor and CursorDecision
`createEventCursor` maintains a client-side projection of the engine’s ordered log. It tracks:

| Property | Meaning |
|---|---|
| `sequence` | Last applied sequence number; starts at `0` |
| `applied` | Count of unique events applied; duplicates are excluded |
| `appliedIds` | Internal set of `eventId`s seen and applied |

Its `apply(event)` method returns one of four `CursorDecision` states:

| Discriminator | When it occurs | Effect |
|---|---|---|
| `applied` | The event has a new `eventId` and matches the next expected sequence | Advances `sequence` and increments `applied` |
| `duplicate` | The `eventId` was already applied | Leaves `sequence` and `applied` unchanged |
| `gap` | The event’s `sequence` is ahead of the expected value | Leaves `sequence` and `applied` unchanged |
| `delayed` | The event’s `sequence` is behind the expected value but has a new `eventId` | Leaves `sequence` and `applied` unchanged |

```mermaid
flowchart TD
  Enter(["apply(event)"]) --> Seen{"eventId already applied?"}
  Seen -->|"Yes"| Duplicate["Return { status: 'duplicate' }"]
  Seen -->|"No"| Expected{"event.sequence === sequence + 1?"}
  Expected -->|"Yes"| Apply["Add eventId<br/>Advance sequence<br/>Increment applied<br/>Return { status: 'applied' }"]
  Expected -->|"No"| Ahead{"event.sequence > expected?"}
  Ahead -->|"Yes"| Gap["Return { status: 'gap', expected, received }"]
  Ahead -->|"No"| Delayed["Return { status: 'delayed', expected, received }"]
```

**Diagram sources**
- [delivery.ts:42-85](file://packages/collaboration-domain/src/delivery.ts#L42-L85)

Important properties:
- Deduplication is by `eventId`, not by `sequence`. This protects ownership transitions from being applied twice even if sequences are reordered.
- Gaps and delayed events are refused without mutating state, making re-delivery safe.
- Replaying the same applied log produces only `duplicate` decisions.
- The cursor itself contains no private payload data; decisions carry only structural metadata.

**Section sources**
- [delivery.ts:42-85](file://packages/collaboration-domain/src/delivery.ts#L42-L85)
- [delivery.test.ts:321-454](file://packages/collaboration-domain/test/delivery.test.ts#L321-L454)

### retryDelayMs
`retryDelayMs(attempt)` computes a bounded exponential backoff:

- Base delay: 100ms.
- Growth: doubles each integer attempt.
- Cap: 5000ms.
- Negative attempts behave like attempt `0`.
- The function is monotonic non-decreasing across all integer attempts.

Examples:
- Attempt 0 → 100ms
- Attempt 1 → 200ms
- Attempt 2 → 400ms
- Attempt 5 → 3200ms
- Attempt 6+ → 5000ms

This helper is intended for client-side retry loops around SSE/WebSocket reconnection or cursor recovery.

**Section sources**
- [delivery.ts:85-85](file://packages/collaboration-domain/src/delivery.ts#L85-L85)
- [delivery.test.ts:430-454](file://packages/collaboration-domain/test/delivery.test.ts#L430-L454)

## Dependency Analysis
The delivery layer depends on two external contracts:

1. **Event shape**: `CoordinationEvent` comes from the contracts package. Its schema enforces a fixed version, typed identifiers, workspace/session/lane scoping, actor identity, timestamp, and payload limits (maximum 64 KiB and maximum 64 keys).
2. **Engine contract**: `CoordinationResult<T>` defines the success/failure discriminators and guarantees that callers can inspect `events.length` to decide whether to publish.

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>events.ts"] --> Engine["engine.ts"]
  Contracts --> Delivery["delivery.ts"]
  Engine --> Delivery
```

**Diagram sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)

Coupling characteristics:
- `delivery.ts` imports only event and result types; it contains no persistence logic.
- `engine.ts` owns mutation state and event generation; `delivery.ts` consumes its result contract.
- Tests compose both components to validate end-to-end durability and delivery behavior.

**Section sources**
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)

## Performance Considerations
- The bus uses a `Set` of subscribers and iterates synchronously. This makes fan-out fast for typical UI subscribers but means long-running subscriber handlers can block other subscribers.
- `EventCursor` uses a `Set` of `eventId`s for deduplication. Lookup is constant time on average; memory grows with the number of unique applied events.
- The cursor avoids copying payloads and only stores identifiers and counters.
- `retryDelayMs` is pure and cheap, suitable for frequent use in retry loops.

Practical recommendations:
- Keep subscriber handlers short and asynchronous where possible.
- Store cursor state persistently (e.g., last `sequence`) so reconnection replays only missing events.
- Avoid attaching large payloads to cursor decisions; they should contain only structural metadata.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### No events arrive after a mutation
Check whether the engine result carries events:
- If `result.status` is `"rejected"` or `"conflict"` and `result.events.length` is `0`, the bus intentionally delivers nothing.
- Verify that the caller always calls `bus.publishResult(result)` rather than filtering out non-`"ok"` results.
- Confirm that the bus has active subscribers.

**Section sources**
- [delivery.ts:1-40](file://packages/collaboration-domain/src/delivery.ts#L1-L40)
- [delivery.test.ts:240-280](file://packages/collaboration-domain/test/delivery.test.ts#L240-L280)

### Subscriber receives events but does not update state
Use `EventCursor.apply` instead of blindly appending:
- If the decision is `duplicate`, skip updating state.
- If the decision is `gap`, request the missing range from the transport.
- If the decision is `delayed`, buffer the event until earlier sequences arrive.

**Section sources**
- [delivery.ts:42-85](file://packages/collaboration-domain/src/delivery.ts#L42-L85)
- [delivery.test.ts:321-430](file://packages/collaboration-domain/test/delivery.test.ts#L321-L430)

### Rolled-back events appear to leak
This indicates the caller is publishing something other than `result.events`:
- Do not reconstruct events from local state.
- Do not publish events from a failed transaction.
- Rely on the engine returning an empty event array for conflicts such as duplicate event IDs.

**Section sources**
- [delivery.test.ts:281-320](file://packages/collaboration-domain/test/delivery.test.ts#L281-L320)

### Backoff is too aggressive or too slow
Inspect the attempt counter passed to `retryDelayMs`:
- Attempt 0 should be the first real retry after initial failure.
- Attempts must increase monotonically.
- Values above attempt 6 will remain at 5000ms.

**Section sources**
- [delivery.ts:85-85](file://packages/collaboration-domain/src/delivery.ts#L85-L85)
- [delivery.test.ts:430-454](file://packages/collaboration-domain/test/delivery.test.ts#L430-L454)

## Conclusion
The durable-first delivery layer separates three concerns cleanly:
- The engine owns mutation logic and durable event creation.
- The bus owns fan-out and subscriber lifecycle management.
- The cursor owns safe client-side replay and deduplication.

Together with `retryDelayMs`, they form a resilient pipeline: persistence is authoritative, broadcast follows commit, and clients can recover from network interruptions without applying ownership transitions twice.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### Client-Side Projection Construction Example
A typical client builds a projection using `EventCursor`:

1. Load previously stored `lastSequence` and `applied` count.
2. Open an SSE or WebSocket connection to the event transport.
3. For each incoming event:
   - Call `cursor.apply(event)`.
   - If `applied`, update the projection.
   - If `duplicate`, ignore.
   - If `gap`, request the missing sequence range.
   - If `delayed`, buffer until the gap closes.
4. Persist `cursor.sequence` and `cursor.applied` periodically.

This pattern ensures that re-delivered logs are harmless and that ownership transitions are never applied twice.

[No sources needed since this section provides conceptual usage guidance]

### Resilient Re-Delivery Under Network Failures
Recommended flow:
1. On connect failure, schedule a reconnect using `retryDelayMs(attempt)`.
2. On reconnect, fetch the event stream starting after the last persisted `sequence`.
3. Replay through `cursor.apply`.
4. Commit durable checkpoints between batches to avoid full replay after repeated crashes.
5. Treat `gap` as a signal to fetch earlier events; treat `delayed` as a signal to wait for ordering to stabilize.

[No sources needed since this section provides conceptual guidance]

### Composing With Persistence Adapters and Transports
- **Persistence adapters**: Append events atomically inside the transaction that commits the mutation. After the transaction succeeds, call `bus.publishResult(result)`.
- **SSE/WebSocket transports**: Subscribe to the bus or a derived stream. Each message should contain the same `CoordinationEvent` shape validated by the contracts schema.
- **Recovery endpoints**: Expose `eventsAfter(lastSequence)` so clients can resume without losing or duplicating events.

The acceptance test composes the engine, bus, lanes, and session context to show that multiple lanes receive consistent events produced by the coordination engine.

**Section sources**
- [acceptance-run.test.ts:1-120](file://tests/integration/coordination/acceptance-run.test.ts#L1-L120)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)