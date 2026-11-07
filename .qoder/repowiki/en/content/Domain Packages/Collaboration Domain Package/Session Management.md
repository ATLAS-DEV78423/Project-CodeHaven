# Session Management

<cite>
**Referenced Files in This Document**
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [session.test.ts](file://packages/collaboration-domain/test/session.test.ts)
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
This document describes the session management slice that owns one logical session shared by multiple lanes. A session captures who participates, what bounded goal they are pursuing, and which base commit all lanes use as their starting point. It exposes immutable data types, an ordered validation pipeline for creating sessions, an idempotent close operation, and principal lookup helpers.

The module intentionally stops at shape and invariant validation. Workspace membership, roles, revocation, and human authorization remain responsibilities of later checkpoints; this layer only ensures records are well-formed before downstream components consume them.

## Project Structure
The session slice lives under `packages/collaboration-domain/src` and is re-exported through the package index so callers can import it alongside the lane registry and coordination engine.

```mermaid
graph TB
  subgraph "Collaboration Domain"
    Session["session.ts<br/>SessionRecord / SessionPrincipal / SessionInput"]
    Lanes["lanes.ts<br/>LaneRegistry and lane join flow"]
    Index["index.ts<br/>Package exports"]
  end

  Index --> Session
  Index --> Lanes
  Lanes --> Session
```

**Diagram sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)

**Section sources**
- [session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [index.ts:1-80](file://packages/collaboration-domain/src/index.ts#L1-L80)

## Core Components

### Data Types

| Type | Meaning | Key Invariants |
|---|---|---|
| `SessionPrincipal` | One participant in the shared session | Contains a valid `userId` and a valid `WorkspaceRole`. |
| `SessionRecord` | The durable snapshot of one shared session | Immutable fields: workspace, session id, goal, base commit, principals, state, creation time. State is either `open` or `closed`. |
| `SessionInput` | Constructible input without internal timestamps or state | Omits `state` and `createdAt`; callers supply identity, participants, goal, base commit, and role. |
| `SessionResult<T>` | Discriminated union result type | Either `{ status: "ok", value }` or `{ status: "rejected", code }`. |

`SessionRecord.goal` is a bounded shared summary. `SessionRecord.baseCommit` is the single commit from which every lane starts. Together with `principals`, these form the shared context that lanes compose against.

**Section sources**
- [session.ts:12-31](file://packages/collaboration-domain/src/session.ts#L12-L31)
- [session.ts:33-39](file://packages/collaboration-domain/src/session.ts#L33-L39)

### Bounded Goal and Base Commit Invariants

- **Goal bounds**: The goal must be a non-empty string whose length is at least 1 and at most `GOAL_MAX_LENGTH`, currently 500 characters.
- **Base commit format**: The base commit must be exactly 40 or 64 lowercase hexadecimal characters. Mixed case, whitespace, truncated values, or extra hex digits are rejected.

These constraints prevent unbounded goals from leaking into shared context and ensure the base commit matches Git object identifiers rather than arbitrary text.

**Section sources**
- [session.ts:41-43](file://packages/collaboration-domain/src/session.ts#L41-L43)
- [session.ts:57-59](file://packages/collaboration-domain/src/session.ts#L57-L59)
- [session.test.ts:165-182](file://packages/collaboration-domain/test/session.test.ts#L165-L182)

### CP1 Scope Boundary

The session module validates:

- Identity shape (`workspaceId`, `sessionId`).
- Principal shape (`userId`, `role`).
- Principal list properties (non-empty, no duplicate `userId`).
- Goal length bounds.
- Base commit hex pattern.

It does **not** validate:

- Whether the caller belongs to the workspace.
- Whether the caller has the required workspace role.
- Whether a principal has been revoked.
- Whether a human operator authorized the operation.

Those checks belong to later checkpoints. This boundary keeps session construction cheap, deterministic, and independent of authorization infrastructure while still enforcing record integrity.

**Section sources**
- [session.ts:14-20](file://packages/collaboration-domain/src/session.ts#L14-L20)

## Architecture Overview

Sessions compose with two other domain components:

1. **Lane registry**: Holds one lane per agent process and verifies that joining actors are session principals and that the session is still open.
2. **Coordination engine**: Owns lane coordination state such as active, waiting, paused, released, and completed. The lane registry writes no engine state and emits no events.

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Session as "createSession()"
    participant Registry as "createLaneRegistry(session)"
    participant Engine as "CoordinationEngine"

    Caller->>Session: "Submit SessionInput + clock"
    Session-->>Caller: "SessionResult<SessionRecord>"
    Caller->>Registry: "Create registry with open session"
    Caller->>Registry: "Join lane with actorId"
    Registry->>Session: "isSessionPrincipal(session, actorId)"
    Session-->>Registry: "true or false"
    Registry-->>Caller: "LaneResult<LaneRecord>"
    Note over Registry,Engine: "Registry owns lane membership.<br/>Engine owns coordination state."
```

**Diagram sources**
- [session.ts:61-104](file://packages/collaboration-domain/src/session.ts#L61-L104)
- [lanes.ts:29-33](file://packages/collaboration-domain/src/lanes.ts#L29-L33)
- [lanes.ts:68-97](file://packages/collaboration-domain/src/lanes.ts#L68-L97)

## Detailed Component Analysis

### createSession: Ordered Validation Pipeline

`createSession(input, now)` returns a `SessionResult<SessionRecord>` and validates in a fixed order. If several rules fail, only the earliest rejection is reported. This makes failures predictable and easier to fix incrementally.

```mermaid
flowchart TD
  Start(["createSession"]) --> ValidateShape["Validate input shape:<br/>object, workspaceId, sessionId,<br/>principals array"]
  ValidateShape --> ShapeOk{"Valid shape?"}
  ShapeOk -->|No| InvalidSession["Reject: invalid-session"]
  ShapeOk -->|Yes| CheckEmpty["Check principals is not empty"]
  CheckEmpty --> Empty{"Non-empty?"}
  Empty -->|No| EmptyPrincipals["Reject: empty-principals"]
  Empty -->|Yes| CheckDuplicates["Check principal userId uniqueness"]
  CheckDuplicates --> Duplicates{"Unique?"}
  Duplicates -->|No| DuplicatePrincipal["Reject: duplicate-principal"]
  Duplicates -->|Yes| CheckGoal["Validate goal is a non-empty string<br/>within GOAL_MAX_LENGTH"]
  CheckGoal --> GoalOk{"Goal valid?"}
  GoalOk -->|No| InvalidGoal["Reject: invalid-goal"]
  GoalOk -->|Yes| CheckBase["Validate baseCommit is 40 or 64 lowercase hex"]
  CheckBase --> BaseOk{"Base commit valid?"}
  BaseOk -->|No| InvalidBase["Reject: invalid-base-commit"]
  BaseOk -->|Yes| Build["Build immutable SessionRecord:<br/>state=open, createdAt=now()"]
  Build --> Ok["Return { status: 'ok', value }"]
  InvalidSession --> End(["Exit"])
  EmptyPrincipals --> End
  DuplicatePrincipal --> End
  InvalidGoal --> End
  InvalidBase --> End
  Ok --> End
```

**Diagram sources**
- [session.ts:61-104](file://packages/collaboration-domain/src/session.ts#L61-L104)

#### Validation Order Summary

| Step | Rule | Rejection Code | Reason |
|---|---|---|---|
| 1 | Input is an object with valid `workspaceId`, `sessionId`, and an array of valid `SessionPrincipal` entries. | `invalid-session` | Fails early on malformed identity or principal structure. |
| 2 | Principal list is non-empty. | `empty-principals` | A shared session must have at least one participant. |
| 3 | No duplicate `userId` among principals. | `duplicate-principal` | Membership is a fixture table; repeated users are ambiguous. |
| 4 | Goal is a non-empty string within `GOAL_MAX_LENGTH`. | `invalid-goal` | Keeps the shared summary bounded. |
| 5 | Base commit matches exactly 40 or 64 lowercase hex characters. | `invalid-base-commit` | Ensures the base commit is a valid Git identifier. |
| 6 | Success | — | Returns an immutable `SessionRecord` with `state: "open"` and `createdAt` from the injected clock. |

**Section sources**
- [session.ts:61-104](file://packages/collaboration-domain/src/session.ts#L61-L104)
- [session.test.ts:58-104](file://packages/collaboration-domain/test/session.test.ts#L58-L104)
- [session.test.ts:106-182](file://packages/collaboration-domain/test/session.test.ts#L106-L182)

### closeSession: Idempotent State Transition

`closeSession(record, _now)` transitions an open session to closed. It is idempotent:

- If the record is already closed, it returns the same record unchanged.
- If the record is open, it returns a new record with `state: "closed"`.
- It never mutates its argument.
- It preserves `createdAt`, because there is no closing timestamp field.

```mermaid
flowchart TD
  Entry(["closeSession"]) --> CheckState["Read record.state"]
  CheckState --> Closed{"Already closed?"}
  Closed -->|Yes| ReturnOriginal["Return original record unchanged"]
  Closed -->|No| CopyAndClose["Copy record and set state='closed'"]
  CopyAndClose --> Exit(["Return { status: 'ok', value }"])
  ReturnOriginal --> Exit
```

**Diagram sources**
- [session.ts:106-122](file://packages/collaboration-domain/src/session.ts#L106-L122)

**Section sources**
- [session.ts:106-122](file://packages/collaboration-domain/src/session.ts#L106-L122)
- [session.test.ts:214-240](file://packages/collaboration-domain/test/session.test.ts#L214-L240)

### Principal Membership Helpers

| Function | Purpose | Return Value | Mutates Record? |
|---|---|---|---|
| `isSessionPrincipal(record, userId)` | Boolean membership check | `true` if any principal’s `userId` matches, otherwise `false`. | No |
| `sessionPrincipal(record, userId)` | Principal lookup | Matching `SessionPrincipal` or `undefined`. | No |

These helpers are read-only and should be used when lanes or higher layers need to inspect whether a user is part of the shared session. They do not perform workspace authorization.

```mermaid
flowchart TD
  Lookup["Lookup userId in principals[]"] --> Found{"Found?"}
  Found -->|Yes| ReturnPrincipal["Return principal object"]
  Found -->|No| Undefined["Return undefined"]
```

**Diagram sources**
- [session.ts:124-137](file://packages/collaboration-domain/src/session.ts#L124-L137)

**Section sources**
- [session.ts:124-137](file://packages/collaboration-domain/src/session.ts#L124-L137)
- [session.test.ts:242-259](file://packages/collaboration-domain/test/session.test.ts#L242-L259)

### Usage Examples

#### Workspace-Scoped Session Creation

A caller constructs a `SessionInput` scoped to a workspace, supplies a bounded goal, a valid base commit, and a list of principals. The call passes through `createSession` with a deterministic clock.

Recommended call flow:

1. Prepare `SessionInput` with `workspaceId`, `sessionId`, `goal`, `baseCommit`, and `principals`.
2. Call `createSession(input, clock)`.
3. Handle `status: "rejected"` using the rejection code.
4. On success, use the returned `SessionRecord` to construct the lane registry and pass it to the coordination engine.

Example references:

- Valid input fixture: [session.test.ts:48-56](file://packages/collaboration-domain/test/session.test.ts#L48-L56)
- Successful open session: [session.test.ts:184-193](file://packages/collaboration-domain/test/session.test.ts#L184-L193)
- Deterministic output with fixed clock: [session.test.ts:195-201](file://packages/collaboration-domain/test/session.test.ts#L195-L201)

#### Principal Membership Verification

Use `isSessionPrincipal` for fast boolean checks and `sessionPrincipal` when the caller needs the principal’s role.

Recommended patterns:

- Use `isSessionPrincipal` before authorizing lane operations.
- Use `sessionPrincipal` when you need the exact `WorkspaceRole`.
- Treat `undefined` as “not a member.”

Example references:

- Boolean membership: [session.test.ts:242-249](file://packages/collaboration-domain/test/session.test.ts#L242-L249)
- Principal lookup returning a role: [session.test.ts:251-256](file://packages/collaboration-domain/test/session.test.ts#L251-L256)
- Read-only behavior: [session.test.ts:258-259](file://packages/collaboration-domain/test/session.test.ts#L258-L259)

#### Safe Session Closure

Call `closeSession` after all lanes have finished. Because it is idempotent, callers can safely invoke it multiple times without changing the resulting record.

Recommended pattern:

1. Keep the latest `SessionRecord`.
2. Call `closeSession(record, clock)`.
3. Persist or publish the returned record.
4. Reject further lane joins using the lane registry’s `session-closed` rule.

Example references:

- Open then close: [session.test.ts:214-223](file://packages/collaboration-domain/test/session.test.ts#L214-L223)
- Idempotent close: [session.test.ts:225-238](file://packages/collaboration-domain/test/session.test.ts#L225-L238)
- No mutation guarantee: [session.test.ts:240-240](file://packages/collaboration-domain/test/session.test.ts#L240-L240)

## Dependency Analysis

The session module depends on external contract schemas but is otherwise self-contained. The lane registry depends on the session module for principal checks and session state, forming a one-directional dependency.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Session["session.ts"]
  Session --> Lanes["lanes.ts"]
  Session --> Index["index.ts"]
  Lanes --> Index
```

**Diagram sources**
- [session.ts:1-10](file://packages/collaboration-domain/src/session.ts#L1-L10)
- [lanes.ts:1-6](file://packages/collaboration-domain/src/lanes.ts#L1-L6)
- [lanes.ts:29-33](file://packages/collaboration-domain/src/lanes.ts#L29-L33)
- [index.ts:56-80](file://packages/collaboration-domain/src/index.ts#L56-L80)

### Coupling and Cohesion

- **High cohesion**: All session record types, validation logic, and principal helpers live in one file.
- **Low coupling**: Session validation does not import lane or engine state.
- **Clear composition boundary**: Lane registration uses `isSessionPrincipal` and rejects closed sessions, but does not mutate session records.
- **External contracts**: Identity and workspace shapes come from `@codehaven/contracts`, keeping schema validation centralized.

**Section sources**
- [session.ts:1-10](file://packages/collaboration-domain/src/session.ts#L1-L10)
- [lanes.ts:1-6](file://packages/collaboration-domain/src/lanes.ts#L1-L6)
- [lanes.ts:68-97](file://packages/collaboration-domain/src/lanes.ts#L68-L97)

## Performance Considerations

- **Validation complexity**: Creating a session performs linear scans over the principal list once for validity, once for duplicate detection via a `Set`, and again when copying principals. With typical small principal lists, this is effectively constant-time overhead relative to session setup.
- **Base commit check**: Uses a regular expression over a short fixed-length string, making it inexpensive.
- **Immutability**: Both `createSession` and `closeSession` return new objects rather than mutating inputs, improving safety across concurrent lane registrations but requiring callers to replace records instead of editing them in place.
- **Clock injection**: The `now` parameter avoids global time dependencies and enables deterministic testing without affecting runtime performance.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `createSession` rejects with `invalid-session` | `workspaceId`, `sessionId`, or `principals` failed schema validation. | Verify UUID-shaped identifiers and that each principal contains a valid `userId` and `WorkspaceRole`. |
| `createSession` rejects with `empty-principals` | The principal list was empty. | Add at least one participant. |
| `createSession` rejects with `duplicate-principal` | The same `userId` appears more than once. | Deduplicate principals by `userId`. |
| `createSession` rejects with `invalid-goal` | Goal is missing, not a string, empty, or longer than 500 characters. | Supply a bounded, non-empty string. |
| `createSession` rejects with `invalid-base-commit` | Base commit is not exactly 40 or 64 lowercase hex characters. | Use a valid Git SHA-1 or SHA-256 identifier without whitespace or uppercase letters. |
| Lane join fails with `session-closed` | The session was closed before the lane joined. | Close the session only after all lanes have left or completed. |
| Lane join fails with `actor-not-authorized` | The joining actor is not listed as a session principal. | Add the actor to the session’s principals during creation. |
| Closing a session seems to change nothing | The session was already closed or the caller inspected the wrong reference. | Use the record returned by `closeSession`; it may be a new copy. |
| Principal helpers return unexpected results | The wrong `userId` was passed or the principal was added incorrectly. | Compare against the exact `userId` stored in `SessionPrincipal`. |

**Section sources**
- [session.test.ts:58-104](file://packages/collaboration-domain/test/session.test.ts#L58-L104)
- [session.test.ts:106-182](file://packages/collaboration-domain/test/session.test.ts#L106-L182)
- [lanes.ts:68-97](file://packages/collaboration-domain/src/lanes.ts#L68-L97)

## Conclusion

The session management slice defines the minimal, invariant-enforcing surface for a shared logical session. Its primary job is to keep session records honest about shape, principals, goal bounds, and base commit format, and to provide safe, idempotent lifecycle operations. It deliberately delegates workspace membership, roles, revocation, and human authorization to later checkpoints.

When composing the system, treat the session as the shared context supplied to both the lane registry and the coordination engine. The lane registry enforces that only session principals can join and that closed sessions reject new lanes, while the engine retains sole authority over lane coordination state. This separation keeps session validation simple, testable, and independent of authorization and persistence concerns.