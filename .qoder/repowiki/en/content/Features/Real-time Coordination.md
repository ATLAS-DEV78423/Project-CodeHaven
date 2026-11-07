# Real-time Coordination

<cite>
**Referenced Files in This Document**
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [server.ts](file://apps/api/src/server.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [delivery.ts](file://packages/collaboration-domain/src/delivery.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [lane-stream.ts](file://apps/desktop-extension/src/session/lane-stream.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [control-plane.ts](file://apps/desktop-extension/src/session/control-plane.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [client.ts](file://apps/desktop-extension/src/bridge-client/client.ts)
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
CodeHaven’s real-time coordination system enables multiple users and agents to collaborate inside shared sessions by combining three layers:

- A ticket-based authorization model for workspace-scoped private channels.
- An SSE event stream that delivers durable activity events and lane change notifications.
- A client-side coordination engine and cursor model that orders, deduplicates, and replays events into a live UI snapshot.

The server owns the authoritative event log; clients do not guess ordering or ownership. The extension’s Mission Control surface derives its view from server-confirmed state and updates it incrementally through the realtime stream. Offline or unavailable states are represented explicitly so the editor can show last-known information while reconnecting.

## Project Structure
The realtime subsystem spans the API server, shared contracts, collaboration domain logic, and the VS Code desktop extension.

```mermaid
graph TB
  subgraph "API Server"
    RTS["realtime-stream.ts"]
    RTT["realtime.ts"]
    SRV["server.ts"]
  end

  subgraph "Shared Contracts"
    LEC["lane-events.ts"]
    COORD["coordination.ts"]
  end

  subgraph "Collaboration Domain"
    ENG["engine.ts"]
    DEL["delivery.ts"]
    LANES["lanes.ts"]
  end

  subgraph "Desktop Extension"
    LS["lane-stream.ts"]
    MC["mission-control.ts"]
    CP["control-plane.ts"]
    AT["agent-transport.ts"]
    BC["bridge-client/client.ts"]
  end

  SRV --> RTS
  SRV --> RTT
  RTS --> LEC
  RTS --> COORD
  ENG --> COORD
  DEL --> COORD
  LANES --> ENG
  CP --> LS
  LS --> MC
  AT --> BC
```

**Diagram sources**
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [realtime.ts:1-120](file://apps/api/src/realtime.ts#L1-L120)
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [coordination.ts:1-80](file://packages/contracts/src/coordination.ts#L1-L80)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-stream.ts:1-80](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L80)
- [mission-control.ts:1-60](file://apps/desktop-extension/src/session/mission-control.ts#L1-L60)
- [control-plane.ts:1-60](file://apps/desktop-extension/src/session/control-plane.ts#L1-L60)
- [agent-transport.ts:1-60](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L60)
- [client.ts:1-80](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L80)

**Section sources**
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [lane-stream.ts:1-80](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L80)

## Core Components
This section identifies the components responsible for authentication, streaming, routing, and client state.

| Component | Responsibility | Key Contract or Implementation |
|---|---|---|
| Ticket minting and verification | Issues short-lived, HMAC-signed tokens scoped to workspace, user, device, and expiry. | `mintRealtimeTicket`, `verifyRealtimeTicket` |
| SSE stream attachment | Opens one workspace-scoped connection per client, writes activity events and lane hints, checks membership periodically. | `createRealtimeStream.attach` |
| Lane event contract | Defines durable envelope, stored record, replay page, and append conflicts. | `LaneEventEnvelope`, `LaneEventRecord`, `LaneEventReplay` |
| Coordination engine | Applies intents, claims, handoffs, checkpoints, and lane state changes as an ordered event log. | `CoordinationEngine` |
| Delivery bus and cursor | Fan-outs committed events and enforces strict sequence application on the client side. | `createCoordinationBus`, `createEventCursor` |
| Lane registry | Tracks agent lanes, capabilities, status, and lifecycle without owning coordination state. | `createLaneRegistry` |
| Extension lane stream | Parses SSE frames, detects revocation, implements retry with server-provided hints, and pushes lane changes to the UI model. | `parseFrame`, `parseFrames`, pump loop |
| Mission Control model | Derives read-only surface data from server snapshots and streams without exposing private agent content. | `MissionControlSnapshot`, `MissionControlLane` |
| Control plane reader | Selects the active session and composes reads before streaming updates. | `createControlPlaneReader.read` |
| Agent transport | Wraps bridge process communication and exposes an `AgentProcessPort`. | `createBridgeAgentProcessPort` |
| Bridge client | Connects to the local bridge socket, validates protocol version, and routes request/response frames. | `BridgeClient` |

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

## Architecture Overview
The realtime system separates concerns across four boundaries:

1. **Authorization boundary:** Tickets authorize transport topics but never encode roles or database permissions. Membership is re-checked at runtime.
2. **Streaming boundary:** SSE carries two related but distinct signals: durable activity events with `id:` cursors and lane hint frames without `id:`.
3. **Coordination boundary:** The collaboration domain produces durable events representing intents, claims, approvals, checkpoints, and lane transitions.
4. **Presentation boundary:** The extension reads initial state through REST and then updates the Mission Control surface through the stream.

```mermaid
sequenceDiagram
  participant Client as "Desktop Extension"
  participant API as "API Server"
  participant Stream as "SSE Stream"
  participant Activity as "Activity Port"
  participant Memberships as "Membership Port"
  participant LaneTail as "Lane Tail"
  participant Model as "Mission Control Model"

  Client->>API: "Request realtime ticket"
  API-->>Client: "Signed ticket + expiresAt"
  Client->>API: "GET /realtime?ticket=...&after=..."
  API->>Stream: "attach(request, workspaceId, userId, after)"
  Stream->>Memberships: "Check current membership"
  alt Member removed
    Stream-->>Client: "event: revoked"
    Stream->>Stream: "close()"
  else Authorized
    Stream->>Activity: "eventsAfter(workspaceId, cursor, BATCH)"
    Activity-->>Stream: "activity events"
    Stream-->>Client: "id:<cursor> event:activity data:<event>"
    Stream->>LaneTail: "changedAfter(workspaceId, watermark)"
    LaneTail-->>Stream: "lane changes"
    Stream-->>Client: "event:lane data:<change>"
    Stream-->>Client: ": keep-alive"
  end
  Client->>Model: "Apply validated lane change"
```

**Diagram sources**
- [realtime.ts:120-200](file://apps/api/src/realtime.ts#L120-L200)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)
- [lane-stream.ts:120-200](file://apps/desktop-extension/src/session/lane-stream.ts#L120-L200)
- [mission-control.ts:1-120](file://apps/desktop-extension/src/session/mission-control.ts#L1-L120)

## Detailed Component Analysis

### Ticket System for Workspace-Scoped Authorization
Tickets are bearer credentials for a single workspace channel. They carry `ticketId`, `workspaceId`, `userId`, `deviceId`, and `expiresAt`. There is no role field because roles must be checked against live membership, not cached inside a long-lived token.

A ticket is `base64url(payload).HMAC-SHA256(payload, secret)`. The minter always computes `expiresAt` from the current time plus TTL, so callers cannot smuggle an extended lifetime. Verification collapses all failure modes into a single rejected outcome to avoid leaking structural or expiration details.

```mermaid
flowchart TD
  Start(["Mint ticket"]) --> ComputeExpiry["Derive expiresAt from now() + TTL"]
  ComputeExpiry --> BuildClaims["Build exact claims object"]
  BuildClaims --> EncodePayload["Encode payload as base64url"]
  EncodePayload --> Sign["Compute HMAC-SHA256 over encoded payload"]
  Sign --> Return(["Return ticket and expiresAt"])

  VerifyStart(["Verify ticket"]) --> LengthGuard{"Length valid?"}
  LengthGuard -->|No| Rejected["Rejected"]
  LengthGuard --> Split["Split at exactly one dot"]
  Split --> SigCompare{"Timing-safe signature match?"}
  SigCompare -->|No| Rejected
  SigCompare --> ParseClaims["Parse and validate claims"]
  ParseClaims --> Expired{"Not expired?"}
  Expired -->|No| Rejected
  Expired --> Valid(["Valid claims"])
```

**Diagram sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)

### SSE Event Streaming and Connection Management
The SSE stream provides one workspace-scoped connection per client. It writes:

- `retry:` to tell the client how long to wait after a drop.
- `event: ready` with `lanes: true/false` to distinguish “no lane events” from “no lane capability”.
- `id:<workspaceSequence> event:activity data:<event>` for durable, resumable activity.
- `event:lane data:<change>` for lane projections without `id:`.
- `event: revoked` when membership has been removed while connected.
- `: keep-alive` comments to detect idle sockets.

```mermaid
stateDiagram-v2
  [*] --> Attached
  Attached --> Polling : "write headers"
  Polling --> ActivityEvents : "read activity events"
  ActivityEvents --> LanePoll : "advance cursor"
  LanePoll --> Heartbeat : "send keep-alive"
  Heartbeat --> Polling
  Polling --> Revoked : "membership removed"
  Revoked --> Closed
  Polling --> Closed : "socket closed or error"
```

**Diagram sources**
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

Important behaviors:

- The stream owns the response until it closes itself.
- Activity events use `workspaceSequence` as the `id:` so `Last-Event-ID` can resume without skipping activity history.
- Lane events deliberately omit `id:` so their `laneSequence` remains inside the payload and does not become the activity cursor.
- Membership removal closes the stream immediately after sending a revocation frame.
- Demotion does not close the stream because viewers may still read the activity log; write authorization is enforced elsewhere.

**Section sources**
- [realtime-stream.ts:1-305](file://apps/api/src/realtime-stream.ts#L1-L305)

### Event Types and Message Routing
There are two primary event families:

| Event family | Purpose | Ordering mechanism | Replay behavior |
|---|---|---|---|
| Activity events | Durable session activity, including lane changes and agent state | `workspaceSequence` | Resumed via `Last-Event-ID` |
| Lane events | Projection of lane movement and agent status | `laneSequence` inside payload | Full replay uses `nextCursor` and `caughtUp` |

Lane events also define append-time conflicts:

| Conflict code | Meaning | Client action |
|---|---|---|
| `event_id_reused` | Idempotency id reused with different content | Do not retry blindly |
| `run_sequence_conflict` | Producer run sequence is not next | Resume producer sequencing |
| `lane_left` | Lane has reached terminal state | Stop appending new events |

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

### Ticket-Based Messaging Between Components
Tickets provide topic-level access only. They do not grant database roles, which prevents stale role claims from surviving mid-connection membership changes. The flow is:

1. The API server mints a ticket using a secret and a bounded TTL.
2. The client includes the ticket when opening the SSE stream.
3. The server verifies signature, structure, and expiry.
4. The stream independently checks live membership for ongoing authorization.

```mermaid
sequenceDiagram
  participant Service as "Auth service"
  participant Realtime as "Ticket module"
  participant Transport as "SSE stream"
  participant Store as "Membership store"

  Service->>Realtime: "mintRealtimeTicket(claims, secret)"
  Realtime-->>Service: "ticket, expiresAt"
  Service-->>Client: "ticket"
  Client->>Transport: "Open stream with ticket"
  Transport->>Realtime: "verifyRealtimeTicket(ticket, secret)"
  Realtime-->>Transport: "valid or rejected"
  Transport->>Store: "findMembership(userId, workspaceId)"
  Store-->>Transport: "membership or removed"
```

**Diagram sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

**Section sources**
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)

### Coordination State Management on the Client Side
The collaboration domain defines a coordination event log covering intents, claims, handoffs, checkpoints, lane state, and memory-related coordination. On the client side, `createEventCursor` enforces:

- Deduplication by `eventId`.
- Strict sequence application: the next expected sequence must arrive next.
- Gap detection: a future sequence stops mutation until earlier events are delivered.
- Delayed-event handling: older-than-expected events are queued rather than applied.

```mermaid
flowchart TD
  Receive["Receive CoordinationEvent"] --> Duplicate{"Already applied by eventId?"}
  Duplicate -->|Yes| Skip["Return duplicate"]
  Duplicate -->|No| Expected{"sequence == expected + 1?"}
  Expected -->|Yes| Apply["Mark applied, advance sequence"]
  Apply --> Applied["Return applied"]
  Expected -->|No| Future{"sequence > expected?"}
  Future -->|Yes| Gap["Return gap(expected, received)"]
  Future -->|No| Delayed["Return delayed(expected, received)"]
```

**Diagram sources**
- [delivery.ts:40-85](file://packages/collaboration-domain/src/delivery.ts#L40-L85)

The `CoordinationEngine` is the sole authority over coordination mutations such as publishing intents, requesting resources, approving claims, pausing lanes, and deciding checkpoints. It returns either a successful value with emitted events or a rejection/conflict/waiting result together with any durable events already appended.

**Section sources**
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [coordination.ts:1-80](file://packages/contracts/src/coordination.ts#L1-L80)

### Lane Registry and Agent Lifecycle
The lane registry tracks one lane per agent process inside a session. It records actor identity, provider identity, capabilities, agent status, join time, and optional leave time. It rejects invalid inputs early and prevents private payloads from being published as lane metadata.

```mermaid
classDiagram
  class LaneRegistry {
    +join(input)
    +leave(laneId)
    +setAgentStatus(laneId, status)
    +lane(laneId)
    +lanes()
  }

  class LaneRecord {
    +laneId
    +actorId
    +providerId
    +capabilities
    +agentStatus
    +joinedAt
    +leftAt
  }

  LaneRegistry --> LaneRecord : "creates and stores"
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

### VS Code Extension Real-Time UI Updates
The extension’s lane stream parses SSE frames using `fetch` and `response.body.getReader()` because the Node extension host does not expose `EventSource`. It buffers incomplete frames, splits on blank lines, and ignores comment lines.

Key behaviors:

- `event: revoked` stops the stream and is not retried.
- Network drops, read errors, and idle watchdog timeouts trigger retries using the server’s `retry:` hint.
- The idle watchdog aborts after missing heartbeats so frozen rows are detected and recovered.
- Lane changes are validated against the lane event schema before reaching the UI model.
- Unknown agent statuses are dropped rather than guessed.

```mermaid
sequenceDiagram
  participant Stream as "lane-stream.ts"
  participant Fetch as "Node fetch"
  participant Reader as "ReadableStream reader"
  participant Parser as "parseFrames"
  participant Model as "Mission Control"

  Stream->>Fetch: "GET realtime URL with ticket and after"
  Fetch-->>Stream: "Response"
  Stream->>Reader: "getReader()"
  loop Read chunks
    Reader-->>Stream: "chunk"
    Stream->>Parser: "append buffer and split frames"
    Parser-->>Stream: "complete frames"
    alt Ready frame
      Stream->>Model: "onReady(lanes)"
    else Lane frame
      Stream->>Model: "onFrame(change)"
    else Revoked
      Stream-->>Stream: "stop"
    else Keep-alive
      Stream->>Stream: "reset idle timer"
    end
  end
```

**Diagram sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [mission-control.ts:1-120](file://apps/desktop-extension/src/session/mission-control.ts#L1-L120)

**Section sources**
- [lane-stream.ts:1-200](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

### REST API for Realtime Operations
The API server wires ticket creation, verification, and SSE streaming alongside other collaboration services. Relevant responsibilities include:

- Importing `mintRealtimeTicket` and `verifyRealtimeTicket`.
- Importing `createRealtimeStream`.
- Managing rate limits, authentication middleware, and error responses.
- Exposing endpoints for sessions, plans, presence, activity, comments, and lane events.

Although the full route table is large, the realtime integration points are clear: tickets are issued through authenticated routes, and the SSE stream is attached with workspace context, user identity, and resume cursor.

**Section sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)

### WebSocket/SSE Protocols for Live Updates
The repository implements SSE for server-to-client realtime updates. The bridge between the extension and the local agent uses a separate line-oriented protocol over a Unix-domain-style TCP socket managed by the bridge client.

| Protocol | Direction | Use case |
|---|---|---|
| SSE | Server to extension | Activity events, lane hints, readiness, revocation, keep-alive |
| Bridge protocol | Extension to local bridge | Process launch, stdin/stdout, Git operations, worktree/snapshot commands |

The bridge client validates the session file protocol version before connecting and wraps contract validation errors in a typed `BridgeError`.

**Section sources**
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

### Offline Fallback Strategies
The extension distinguishes several connection states:

- `offline`: no usable control plane.
- `connecting`: attempting to load the active session.
- `live`: receiving realtime updates.
- `reconnecting`: recovering after a drop or timeout.
- `unavailable`: server responded but the build could not interpret the response.

The control plane reader treats missing sections as empty rather than fatal, keeps last known state on screen during failures, and routes credential failures to sign-out behavior.

**Section sources**
- [mission-control.ts:1-120](file://apps/desktop-extension/src/session/mission-control.ts#L1-L120)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)

## Dependency Analysis
The realtime subsystem has low coupling between transport and business logic:

- The SSE stream depends on ports for activity, memberships, and optionally lane tail events.
- Lane events and coordination events are defined in shared contracts.
- The collaboration domain owns state machines and event semantics.
- The extension depends on contracts and the lane stream implementation but not directly on server internals.

```mermaid
graph LR
  Contracts["Contracts"] --> API["API Server"]
  Contracts --> Domain["Collaboration Domain"]
  Contracts --> Extension["Desktop Extension"]
  API --> SSE["SSE Stream"]
  Domain --> Engine["Coordination Engine"]
  Domain --> Bus["Delivery Bus"]
  Extension --> Stream["Lane Stream"]
  Extension --> Model["Mission Control"]
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [coordination.ts:1-80](file://packages/contracts/src/coordination.ts#L1-L80)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [lane-stream.ts:1-80](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L80)

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [coordination.ts:1-80](file://packages/contracts/src/coordination.ts#L1-L80)
- [engine.ts:1-120](file://packages/collaboration-domain/src/engine.ts#L1-L120)
- [delivery.ts:1-85](file://packages/collaboration-domain/src/delivery.ts#L1-L85)
- [realtime-stream.ts:1-120](file://apps/api/src/realtime-stream.ts#L1-L120)
- [lane-stream.ts:1-80](file://apps/desktop-extension/src/session/lane-stream.ts#L1-L80)

## Performance Considerations
- **Batching:** Activity and lane polls read up to a batch size per tick, avoiding large bursts and reducing frame pressure.
- **Poll interval:** Activity polling defaults to one second; lane watermarks step back slightly to handle ties in recorded timestamps.
- **Heartbeat interval:** Idle detection avoids proxy buffering and silent dead connections.
- **Connection limits:** One SSE connection per workspace avoids fan-out duplication and simplifies cursor management.
- **Memory safety:** Tickets have a maximum length guard; signatures are compared with constant-time comparison; payloads are parsed and strictly validated before use.
- **Projection separation:** Lane projections are separate from durable activity events, allowing a deployment without lane logs to still serve activity subscribers.
- **Client-side deduplication:** The event cursor rejects duplicates and gaps, preventing double application of ownership transitions.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common symptoms and their likely causes:

| Symptom | Likely cause | Recommended check |
|---|---|---|
| Client reconnects repeatedly | Network drop, proxy timeout, or idle watchdog triggered | Inspect `retry:` hint and heartbeat timing |
| Events repeat after reconnect | Missing or wrong `Last-Event-ID` | Confirm activity `id:` matches `workspaceSequence` |
| Lane events skip | Using lane payload cursor as activity cursor | Remember lane events have no `id:` |
| Stream ends with revocation | Membership removed while connected | Treat as permanent denial; do not retry |
| Lane stream stalls silently | Proxy buffering or dead socket | Ensure `no-cache`, `no-transform`, and idle watchdog |
| Lane append fails with conflict | Reused event id, wrong run sequence, or terminal lane | Inspect `LaneEventConflict` and stop blind retries |
| UI shows unknown agent status | Server sent a newer or malformed status | Drop unknown status; verify contracts |
| Bridge launch fails | Unsupported protocol version or session file missing | Check bridge client session file and version |

**Section sources**
- [realtime-stream.ts:120-305](file://apps/api/src/realtime-stream.ts#L120-L305)
- [lane-stream.ts:120-200](file://apps/desktop-extension/src/session/lane-stream.ts#L120-L200)
- [lane-events.ts:60-114](file://packages/contracts/src/lane-events.ts#L60-L114)
- [client.ts:120-200](file://apps/desktop-extension/src/bridge-client/client.ts#L120-L200)

## Conclusion
CodeHaven’s real-time coordination system is built around durable ordering and explicit failure states. Tickets authorize transport channels without embedding roles. SSE delivers a stable activity cursor alongside lane projection hints. The collaboration domain owns the event semantics, and the extension reconstructs a safe, testable UI snapshot from server-confirmed state. Retry, gap, delay, and revocation paths are modeled explicitly so operators and clients can recover predictably under network failure, membership changes, and high-concurrency scenarios.

[No sources needed since this section summarizes without analyzing specific files]