# Lane Registry

<cite>
**Referenced Files in This Document**
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.test.ts](file://packages/collaboration-domain/test/lanes.test.ts)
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
The Lane Registry is a domain-level service that tracks which agent process joined which lane, what provider and capabilities each agent exposes, and the per-lane agent status. It deliberately owns only shared metadata about lanes: it does not own coordination state such as active, waiting, paused, released, or completed. Those states belong to the coordination engine, which is the sole authority for lane lifecycle orchestration.

This separation has two important consequences:
- The registry is safe to publish. A `LaneRecord` contains only fields meant to be visible across lanes.
- The registry never writes engine state or emits engine events. Its contract is membership, identity, capability exposure, and agent status.

## Project Structure
The Lane Registry lives in the collaboration domain package alongside session and engine modules. The most relevant files are:

| File | Responsibility |
| --- | --- |
| `packages/collaboration-domain/src/lanes.ts` | Lane types, rejection codes, and the `LaneRegistry` implementation. |
| `packages/collaboration-domain/src/engine.ts` | Coordination engine; defines the private-payload security guard used by the registry. |
| `packages/collaboration-domain/src/session.ts` | Session model, principal validation, and open/closed state. |
| `packages/collaboration-domain/test/lanes.test.ts` | Tests covering join validation, rejections, idempotent leave, and record safety. |

```mermaid
graph TB
  subgraph "Collaboration Domain"
    Lanes["lanes.ts<br/>LaneRegistry"]
    Engine["engine.ts<br/>CoordinationEngine + private payload guard"]
    Session["session.ts<br/>SessionRecord + principals"]
  end

  Lanes --> Engine
  Lanes --> Session
```

**Diagram sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [engine.ts:170-179](file://packages/collaboration-domain/src/engine.ts#L170-L179)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

**Section sources**
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [engine.ts:170-179](file://packages/collaboration-domain/src/engine.ts#L170-L179)
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

## Core Components

### LaneAgentStatus
`LaneAgentStatus` describes the current operational phase of an agent process attached to a lane:

| Status | Meaning |
| --- | --- |
| `idle` | The agent has joined but has not started meaningful work on the lane yet. |
| `working` | The agent is actively executing tasks. |
| `waiting` | The agent is blocked on external input, approval, or another synchronization point. |
| `interrupted` | Execution was interrupted before normal completion. |

The default status after a successful join is `idle`. Changing this status does not change whether the engine considers the lane active, waiting, paused, released, or completed.

**Section sources**
- [lanes.ts:12-18](file://packages/collaboration-domain/src/lanes.ts#L12-L18)
- [lanes.ts:87-106](file://packages/collaboration-domain/src/lanes.ts#L87-L106)

### LaneJoinInput
`LaneJoinInput` is the trusted input shape for an agent process joining a lane. It intentionally carries only four fields:

| Field | Type | Purpose |
| --- | --- | --- |
| `laneId` | `LaneId` | Unique identifier for the lane being joined. |
| `actorId` | `UserId` | Identity of the user who authorized the agent to act. |
| `providerId` | `ProviderId` | Identifier for the agent provider, such as an editor integration. |
| `capabilities` | `AgentCapabilities` | Boolean flags describing what the agent can do. |

No prompt, transcript, stdout, credential, secret, or source data may flow through this input.

**Section sources**
- [lanes.ts:20-26](file://packages/collaboration-domain/src/lanes.ts#L20-L26)
- [lanes.test.ts:44-66](file://packages/collaboration-domain/test/lanes.test.ts#L44-L66)

### LaneRecord
A `LaneRecord` is the immutable snapshot stored by the registry after validation. It represents shared metadata about one lane:

| Field | Type | Meaning |
| --- | --- | --- |
| `laneId` | `LaneId` | The lane identifier. |
| `actorId` | `UserId` | The authorized actor. |
| `providerId` | `ProviderId` | The agent provider. |
| `capabilities` | `AgentCapabilities` | Validated capability flags. |
| `agentStatus` | `LaneAgentStatus` | Current agent status. |
| `joinedAt` | `string` | Timestamp when the lane was joined. |
| `leftAt` | `string \| undefined` | Timestamp when the lane was left; absent while still joined. |

The comment in the implementation explains that the whole record is publishable because no private context survives construction.

**Section sources**
- [lanes.ts:28-37](file://packages/collaboration-domain/src/lanes.ts#L28-L37)
- [lanes.ts:65-77](file://packages/collaboration-domain/src/lanes.ts#L65-L77)

### LaneRejectionCode
All registry operations return either success with a value or rejection with a code. The full set of rejection codes is:

| Code | When it occurs |
| --- | --- |
| `private-payload` | Input contains a sensitive field before schema parsing. |
| `invalid-lane` | Input is not a plain object or its `laneId` fails schema validation. |
| `invalid-actor` | `actorId` fails schema validation. |
| `invalid-provider` | `providerId` fails schema validation. |
| `invalid-capabilities` | `capabilities` fails the contracts capability schema. |
| `session-closed` | The session is closed at join time. |
| `actor-not-authorized` | The actor is not listed as a session principal. |
| `lane-already-joined` | Another record already uses the same `laneId`. |
| `lane-not-found` | No record exists for the requested lane. |
| `lane-left` | An operation is attempted after the lane has been left. |

These codes are stable enough to drive caller behavior: reject malformed inputs early, enforce authorization, prevent duplicate lanes, and distinguish “never joined” from “already left.”

**Section sources**
- [lanes.ts:39-46](file://packages/collaboration-domain/src/lanes.ts#L39-L46)
- [lanes.test.ts:103-145](file://packages/collaboration-domain/test/lanes.test.ts#L103-L145)

### LaneRegistry Interface
The registry exposes five operations:

| Method | Parameters | Return Behavior |
| --- | --- | --- |
| `join` | `LaneJoinInput` | Validates input, authorizes the actor, checks the session, prevents duplicate lanes, and stores a new record. |
| `leave` | `laneId` | Marks a lane as left; idempotent if called multiple times. |
| `setAgentStatus` | `laneId`, `status` | Updates `agentStatus`; rejects if the lane is missing or already left. |
| `lane` | `laneId` | Reads one record by ID. |
| `lanes` | none | Returns all records. |

There is no `delete`, `remove`, or mutation method other than these controlled transitions.

**Section sources**
- [lanes.ts:48-57](file://packages/collaboration-domain/src/lanes.ts#L48-L57)
- [lanes.ts:117-139](file://packages/collaboration-domain/src/lanes.ts#L117-L139)

## Architecture Overview
The registry is constructed with a session record and a clock function. It maintains an in-memory map of lanes. It reads session state and principal membership but does not mutate them.

```mermaid
classDiagram
  class LaneRegistry {
    +join(input)
    +leave(laneId)
    +setAgentStatus(laneId, status)
    +lane(laneId)
    +lanes()
  }

  class SessionRecord {
    +workspaceId
    +sessionId
    +goal
    +baseCommit
    +principals
    +state
    +createdAt
  }

  class CoordinationEngine {
    +publishIntent(input)
    +requestResources(input)
    +releaseClaim(claimId, laneId)
    +approveClaim(...)
    +publishHandoff(input)
    +pauseLane(input)
    +decideCheckpoint(input)
    +applyEvents(events)
    +snapshot()
    +eventsAfter(sequence)
  }

  LaneRegistry --> SessionRecord : "reads state and principals"
  LaneRegistry <.. CoordinationEngine : "coordination state stays here"
```

**Diagram sources**
- [lanes.ts:12-57](file://packages/collaboration-domain/src/lanes.ts#L12-L57)
- [session.ts:12-38](file://packages/collaboration-domain/src/session.ts#L12-L38)
- [engine.ts:61-108](file://packages/collaboration-domain/src/engine.ts#L61-L108)

The design boundary is explicit: the registry answers “who is in which lane, what they expose, and what their agent status is.” The engine answers “what the lane is doing now.”

**Section sources**
- [lanes.ts:12-24](file://packages/collaboration-domain/src/lanes.ts#L12-L24)
- [engine.ts:61-108](file://packages/collaboration-domain/src/engine.ts#L61-L108)

## Detailed Component Analysis

### Join Lifecycle
Join performs ordered validation and state checks:

1. Reject `private-payload` if the input object contains a sensitive key.
2. Reject `invalid-lane` if the input is not a plain object.
3. Validate `laneId` against the contracts schema.
4. Validate `actorId` against the contracts schema.
5. Validate `providerId` against the contracts schema.
6. Validate `capabilities` against the contracts capability schema.
7. Reject `session-closed` if the session is not open.
8. Reject `actor-not-authorized` if the actor is not a session principal.
9. Reject `lane-already-joined` if the `laneId` already exists.
10. Construct a new `LaneRecord` with `agentStatus` set to `idle`.
11. Store the record and return success.

```mermaid
flowchart TD
  Start(["join"]) --> PrivateCheck["Reject private-payload if sensitive keys present"]
  PrivateCheck --> IsObject{"Is input a plain object?"}
  IsObject -->|No| InvalidLane["Return invalid-lane"]
  IsObject -->|Yes| ValidateLaneId["Validate laneId"]
  ValidateLaneId --> ValidLaneId{"Valid?"}
  ValidLaneId -->|No| InvalidLane
  ValidLaneId --> ValidateActor["Validate actorId"]
  ValidateActor --> ValidActor{"Valid?"}
  ValidActor -->|No| InvalidActor["Return invalid-actor"]
  ValidActor --> ValidateProvider["Validate providerId"]
  ValidateProvider --> ValidProvider{"Valid?"}
  ValidProvider -->|No| InvalidProvider["Return invalid-provider"]
  ValidProvider --> ValidateCapabilities["Validate capabilities"]
  ValidateCapabilities --> ValidCaps{"Valid?"}
  ValidCaps -->|No| InvalidCaps["Return invalid-capabilities"]
  ValidCaps --> CheckSession{"Session open?"}
  CheckSession -->|No| Closed["Return session-closed"]
  CheckSession --> CheckPrincipal{"Actor is session principal?"}
  CheckPrincipal -->|No| Unauthorized["Return actor-not-authorized"]
  CheckPrincipal --> Duplicate{"Lane already joined?"}
  Duplicate -->|Yes| AlreadyJoined["Return lane-already-joined"]
  Duplicate -->|No| CreateRecord["Create LaneRecord with idle status"]
  CreateRecord --> Store["Store record"]
  Store --> Ok(["Return ok"])
```

**Diagram sources**
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)
- [engine.ts:170-179](file://packages/collaboration-domain/src/engine.ts#L170-L179)
- [session.ts:120-137](file://packages/collaboration-domain/src/session.ts#L120-L137)

**Section sources**
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)

### Leave Lifecycle and Idempotency
Leave finds the record by `laneId`:
- If no record exists, it returns `lane-not-found`.
- If `leftAt` is already set, it returns the existing record unchanged.
- Otherwise, it creates a copy with `leftAt` stamped and stores it.

Idempotency means callers can safely call leave during cleanup, retry handlers, or teardown without worrying about double-marking.

```mermaid
flowchart TD
  Start(["leave"]) --> Lookup["Lookup laneId"]
  Lookup --> Found{"Found?"}
  Found -->|No| NotFound["Return lane-not-found"]
  Found --> LeftAlready{"leftAt already set?"}
  LeftAlready -->|Yes| ReturnSame["Return existing record unchanged"]
  LeftAlready -->|No| StampLeft["Stamp leftAt"]
  StampLeft --> Store["Store updated record"]
  Store --> Ok(["Return ok"])
```

**Diagram sources**
- [lanes.ts:79-86](file://packages/collaboration-domain/src/lanes.ts#L79-L86)

**Section sources**
- [lanes.ts:79-86](file://packages/collaboration-domain/src/lanes.ts#L79-L86)

### Set Agent Status Lifecycle
`setAgentStatus` looks up the lane:
- Missing lane → `lane-not-found`.
- Already left → `lane-left`.
- Otherwise → update `agentStatus` and return the new record.

This method updates metadata only. It does not start, pause, release, or complete the lane from the engine’s perspective.

```mermaid
flowchart TD
  Start(["setAgentStatus"]) --> Lookup["Lookup laneId"]
  Lookup --> Found{"Found?"}
  Found -->|No| NotFound["Return lane-not-found"]
  Found --> Left{"leftAt set?"}
  Left -->|Yes| LeftState["Return lane-left"]
  Left -->|No| Update["Update agentStatus"]
  Update --> Store["Store updated record"]
  Store --> Ok(["Return ok"])
```

**Diagram sources**
- [lanes.ts:88-96](file://packages/collaboration-domain/src/lanes.ts#L88-L96)

**Section sources**
- [lanes.ts:88-96](file://packages/collaboration-domain/src/lanes.ts#L88-L96)

### Security Guard Against Private Payloads
Before any schema parsing, the registry calls a helper that checks whether the input object contains any of the following keys:
- `prompt`
- `transcript`
- `stdout`
- `credential`
- `source`

If any of these keys exist, the request is rejected as `private-payload`. This check happens before the type cast and before `laneIdSchema.safeParse`, so sensitive fields cannot reach downstream validators or records.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Registry as "LaneRegistry.join"
  participant Guard as "hasPrivateKey"
  participant Schemas as "Contracts schemas"

  Caller->>Registry: join(input)
  Registry->>Guard: hasPrivateKey(input)
  Guard-->>Registry: true/false
  alt Contains sensitive key
    Registry-->>Caller: rejected(private-payload)
  else Safe
    Registry->>Schemas: validate laneId, actorId, providerId, capabilities
    Schemas-->>Registry: validated or error
    Registry-->>Caller: ok(record) or rejected(code)
  end
```

**Diagram sources**
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)
- [engine.ts:170-179](file://packages/collaboration-domain/src/engine.ts#L170-L179)

**Section sources**
- [lanes.ts:61-66](file://packages/collaboration-domain/src/lanes.ts#L61-L66)
- [engine.ts:170-179](file://packages/collaboration-domain/src/engine.ts#L170-L179)

### Why the Registry Owns Only Shared Metadata
The registry’s comment explicitly separates responsibilities:
- Registry: membership, per-lane agent status, provider, capabilities, timestamps.
- Engine: coordination state (`active`, `waiting`, `paused`, `released`, `completed`) and event production.

This avoids race conditions where both components could write overlapping state and ensures that publishing a `LaneRecord` never leaks coordination internals or private context.

**Section sources**
- [lanes.ts:12-24](file://packages/collaboration-domain/src/lanes.ts#L12-L24)

### Realistic Examples

#### Example 1: Agent Process Joins a Session
An editor-backed agent process calls `join` with:
- A unique `laneId`.
- The user’s `actorId`.
- A valid `providerId`.
- Capability flags such as structured events, approvals, cancellation, resume, hooks, model selection, transcript export, local-only, memory context, and structured memory proposals.

Expected result:
- Success with a `LaneRecord` whose `agentStatus` is `idle`.
- If the input accidentally includes a sensitive field, the result is `rejected("private-payload")`.

**Section sources**
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)
- [lanes.test.ts:44-66](file://packages/collaboration-domain/test/lanes.test.ts#L44-L66)

#### Example 2: Agent Changes Status During Execution
After starting work, the agent calls `setAgentStatus` with `working`. Later, if it blocks on approval or I/O, it may switch to `waiting`. If interrupted, it may switch to `interrupted`.

Expected behavior:
- Each call returns the updated record.
- Calls fail with `lane-not-found` if the lane was never joined.
- Calls fail with `lane-left` if the lane was already left.

**Section sources**
- [lanes.ts:88-96](file://packages/collaboration-domain/src/lanes.ts#L88-L96)

#### Example 3: Agent Leaves Cleanly
When the agent finishes or is shutting down, it calls `leave`.

Expected behavior:
- First call marks `leftAt` and succeeds.
- Second call returns the same record unchanged.
- Subsequent `setAgentStatus` calls fail with `lane-left`.

**Section sources**
- [lanes.ts:79-86](file://packages/collaboration-domain/src/lanes.ts#L79-L86)

## Dependency Analysis
The registry depends on three things:

1. Contracts types and schemas for `LaneId`, `UserId`, `ProviderId`, and `AgentCapabilities`.
2. The session module for session state and principal membership.
3. The engine module only for the private-payload guard.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Lanes["lanes.ts"]
  Session["session.ts"] --> Lanes["lanes.ts"]
  Engine["engine.ts"] --> Lanes["lanes.ts"]
```

**Diagram sources**
- [lanes.ts:1-10](file://packages/collaboration-domain/src/lanes.ts#L1-L10)
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)

There is no circular dependency shown between the registry and the engine beyond the single guard function. The registry does not import coordination state, claims, handoffs, or checkpoints.

**Section sources**
- [lanes.ts:1-10](file://packages/collaboration-domain/src/lanes.ts#L1-L10)
- [lanes.ts:61-77](file://packages/collaboration-domain/src/lanes.ts#L61-L77)

## Performance Considerations
- Membership lookup is O(1) average time using a JavaScript `Map`.
- `lanes()` returns a shallow copy of stored records, which is O(n).
- Validation is linear in the number of fields checked and runs once per join.
- The registry holds only lightweight metadata per lane, making it suitable for short-lived test fixtures and in-process coordination boundaries.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Rejection Codes and Fixes

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| `private-payload` | Input carries `prompt`, `transcript`, `stdout`, `credential`, or `source`. | Remove sensitive fields before calling `join`. |
| `invalid-lane` | Input is not a plain object or `laneId` is malformed. | Pass a plain object and a valid UUID-style `laneId`. |
| `invalid-actor` | `actorId` is missing or invalid. | Use a validated `UserId`. |
| `invalid-provider` | `providerId` is empty or unrecognized. | Use a valid provider identifier. |
| `invalid-capabilities` | Capability flags do not match the contracts schema. | Send only allowed boolean capability fields. |
| `session-closed` | The session is no longer open. | Open the session first or wait for a fresh session. |
| `actor-not-authorized` | The actor is not a session principal. | Add the user to session principals. |
| `lane-already-joined` | Duplicate `laneId` reuse. | Generate a new `laneId` per agent process. |
| `lane-not-found` | Operation targets a lane that was never joined. | Verify the lane was successfully joined. |
| `lane-left` | Operation attempted after leave. | Do not update status after leaving; treat leave as terminal for metadata. |

### Debugging Tips
- Inspect the rejection code before inspecting the record.
- For join failures, check the earliest failing rule: private payload, then schema validation, then session rules.
- For status changes, confirm the lane exists and has not been left.
- Use `registry.lane(laneId)` to inspect a specific record and `registry.lanes()` to audit all lanes.

**Section sources**
- [lanes.ts:39-46](file://packages/collaboration-domain/src/lanes.ts#L39-L46)
- [lanes.ts:61-96](file://packages/collaboration-domain/src/lanes.ts#L61-L96)
- [lanes.test.ts:103-145](file://packages/collaboration-domain/test/lanes.test.ts#L103-L145)

## Conclusion
The Lane Registry is a focused, safe layer for lane membership and agent metadata. It validates inputs strictly, guards against sensitive payloads before parsing, enforces session authorization, prevents duplicate lanes, and supports idempotent leave. By owning only shared metadata and delegating coordination state to the engine, it keeps lane records publishable and reduces the risk of inconsistent lifecycle state.

Callers should treat the join → setAgentStatus → leave sequence as the canonical lifecycle for an agent process, while letting the coordination engine manage whether the lane itself is active, waiting, paused, released, or completed.

[No sources needed since this section summarizes without analyzing specific files]