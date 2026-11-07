# Control Plane

<cite>
**Referenced Files in This Document**   
- [control-plane.ts](file://apps/desktop-extension/src/session/control-plane.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [mission-control-wire.ts](file://apps/desktop-extension/src/session/mission-control-wire.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [index.ts](file://apps/api/src/index.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [events.ts](file://packages/contracts/src/events.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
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
This document explains the session control plane that coordinates three layers:

- The VS Code desktop extension, which owns the user interface and the local bridge connection.
- The backend API, which persists sessions, lanes, plan steps, activity, comments, presence, and lane events.
- The local agent bridge process, which runs on the user’s machine and launches agents while enforcing workspace boundaries.

The control plane is primarily a **read surface**: it assembles the current state of the selected open session from several backend endpoints, normalizes it into a pure model, and renders what the user should do next. Mutations such as creating a session, joining a lane, or ending a session go through the backend’s session service, where authorization is enforced against live membership rather than against a token snapshot. Local operations such as launching an agent, reading git status, or applying snapshots go through the bridge protocol over a local Unix socket.

## Project Structure
The relevant code is split by responsibility:

| Layer | Responsibility | Key files |
|---|---|---|
| Desktop extension UI layer | Assembles a read-only session snapshot and decides the next action | `control-plane.ts`, `mission-control.ts`, `mission-control-wire.ts` |
| Desktop extension HTTP client | Sends authenticated requests to the backend API | `api-client.ts` |
| Backend session service | Creates, reads, updates, ends sessions and lanes | `collaboration-sessions.ts` |
| Backend contracts | Typed wire formats for errors, events, bridge frames, and lane replay | `errors.ts`, `events.ts`, `bridge.ts`, `lane-events.ts` |
| Local agent bridge | Authenticates IPC clients, launches agents, and manages Git worktrees | `main.ts`, `server.ts` |

```mermaid
graph TB
    Extension["VS Code Extension<br/>Control Plane Reader"] --> ApiClient["HTTP Client"]
    ApiClient --> ApiServer["Backend API<br/>Session Service"]
    Extension --> Bridge["Local Agent Bridge"]
    Bridge --> GitOps["Git Worktree / Snapshot / Apply"]
    Bridge --> Agent["Agent Process"]
    ApiServer --> Persistence["Database Ports"]
```

**Diagram sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)

**Section sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Core Components

### Control Plane Reader
The reader turns credentials and workspace context into a single `MissionControlSnapshot`. It does not mutate state; mutation belongs to the backend service. Its job is to choose the most recently created open session, fetch its view, lanes, plan, activity, comments, and presence, then assemble them into one surface.

Key behaviors:

- Chooses the newest open session by creation time and session id.
- Treats a missing workspace as “no session” rather than a hard error.
- Treats a missing section as absent data, not as a broken connection.
- Treats malformed server responses as a failure, preserving last-known state elsewhere.
- Marks a participant as revoked when their row includes a removal timestamp.
- Uses the caller’s clock instead of reading its own time, so snapshots are deterministic.

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)

### Mission Control Model
The model defines the immutable shape of the session surface and derives actionable UI output from it. It deliberately excludes private agent content such as prompts, transcripts, diffs, shell output, completions, source excerpts, or environment values.

Important concepts:

- `MissionControlAccess` can be a workspace role, `revoked`, or `unknown`.
- `MissionControlConnection` describes offline, connecting, live, reconnecting, or unavailable states.
- `MissionControlEnding` distinguishes completed, failed, cancelled, and terminated runs.
- `nextAction` chooses exactly one recommended action per priority rule set.
- Presence leases are filtered by expiry at snapshot time.
- Activity and comments are bounded to avoid unbounded UI payloads.

**Section sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control.ts:201-400](file://apps/desktop-extension/src/session/mission-control.ts#L201-L400)
- [mission-control.ts:401-600](file://apps/desktop-extension/src/session/mission-control.ts#L401-L600)

### Wire Adapter
The wire adapter converts raw route JSON into the typed snapshot. It validates every field by name, rejects unknown enum values, drops sensitive payload fields, and returns a malformed result rather than silently hiding unreadable data.

Key design points:

- Session, lanes, plan, activity, comments, and presence each have explicit parsing.
- Unknown roles, session states, plan states, agent statuses, coordination states, anchor states, agent states, termination reasons, worktree states, and snapshot states are rejected.
- Activity payloads are intentionally dropped before they reach the presentation model.
- A malformed response never becomes an empty or partially valid snapshot.

**Section sources**
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)

### HTTP API Client
The HTTP client owns authentication transport rules. It sends bearer tokens only in the `Authorization` header, resolves paths against a configured origin, refuses cross-origin paths, and returns typed failures with a kind and message.

Design guarantees:

- Tokens are never placed in query strings, paths, error messages, or thrown exceptions.
- Path validation prevents redirect-based token exfiltration.
- Failures include kinds such as `unauthorized`, `forbidden`, `not_found`, `rate_limited`, `invalid`, `unavailable`, `malformed`, and `unsupported`.
- There is no built-in retry, queue, or cache; callers decide retry behavior.
- Realtime tickets are short-lived, workspace-scoped credentials minted immediately before streaming.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

### Backend Session Service
The backend session service is the single place where sessions are created, joined, updated, and ended. Authorization uses live membership, not the device token snapshot.

Lifecycle operations:

- `createSession`: validates input, creates a domain record, stores the session and initial participant, audits creation, and returns the session view.
- `listSessions`: requires read permission and returns stored sessions.
- `readSession`: requires read permission and returns the session with participants.
- `endSession`: requires end permission, closes the session idempotently, audits the end, and leaves existing lanes under coordination-engine ownership.
- `addParticipant` / `removeParticipant`: require update permission, enforce open-session state, validate membership, and audit changes.
- `joinLane` / `leaveLane` / `setAgentStatus` / `attachLaneWorktree` / `readLanes`: enforce session membership, lane ownership, closed-session guards, and stale-heartbeat conflicts.

Rejection reasons include `forbidden`, `not_found`, `already_exists`, `conflict`, `invalid`, `session_closed`, and `not_a_participant`.

**Section sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [collaboration-sessions.ts:201-400](file://apps/api/src/collaboration-sessions.ts#L201-L400)
- [collaboration-sessions.ts:401-595](file://apps/api/src/collaboration-sessions.ts#L401-L595)
- [index.ts:1-200](file://apps/api/src/index.ts#L1-L200)

### Local Agent Bridge
The bridge is a local NDJSON server over a Unix socket. It authenticates clients via a handshake token, exposes workspace roots, launches processes and interactive agents, and performs Git operations inside approved workspaces.

Security properties:

- Handshake must succeed before any command handler runs.
- Launch commands carry an approval object containing executable, arguments, and working directory.
- The working directory is resolved through the filesystem and checked to stay inside the approved workspace root.
- Environment variables are allowlisted and capped.
- Agent output lines longer than the maximum length terminate the run instead of being silently truncated.
- A session file contains the bridge token and is written into a private per-user directory.
- Startup rejects symbolic links, non-directories, foreign-owned directories, sockets outside the session directory, and already-bound sockets.

**Section sources**
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [server.ts:201-400](file://apps/local-agent-bridge/src/server.ts#L201-L400)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [bridge.ts:201-400](file://packages/contracts/src/bridge.ts#L201-L400)
- [bridge.ts:401-494](file://packages/contracts/src/bridge.ts#L401-L494)

## Architecture Overview

```mermaid
sequenceDiagram
    participant User as "User"
    participant Extension as "Desktop Extension"
    participant ControlPlane as "Control Plane Reader"
    participant ApiClient as "HTTP Client"
    participant ApiServer as "Backend API"
    participant SessionService as "Session Service"
    participant Bridge as "Local Agent Bridge"
    participant Agent as "Agent Process"

    User->>Extension: "Open session"
    Extension->>ControlPlane: "Read(session request)"
    ControlPlane->>ApiClient: "GET workspace sessions"
    ApiClient->>ApiServer: "Authenticated request"
    ApiServer->>SessionService: "List sessions"
    SessionService-->>ApiServer: "Sessions"
    ApiServer-->>ApiClient: "Response"
    ControlPlane->>ApiClient: "GET session view, lanes, plan, activity, comments, presence"
    ApiClient->>ApiServer: "Authenticated requests"
    ApiServer-->>ApiClient: "Responses"
    ControlPlane-->>Extension: "MissionControlSnapshot"
    Extension->>Bridge: "Launch agent (approved command)"
    Bridge->>Agent: "Spawn process"
    Agent-->>Bridge: "Stdout / exit"
    Bridge-->>Extension: "Agent events"
```

**Diagram sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:201-400](file://packages/contracts/src/bridge.ts#L201-L400)
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)

## Detailed Component Analysis

### Session Lifecycle Management

#### Creation
Creation flows through the backend session service:

1. The caller supplies a workspace id, session id, goal, base commit, and actor identity.
2. The service checks live workspace permissions.
3. The domain validates the session record.
4. The service stores the session and the creator as the first participant.
5. An audit record is written.
6. The service returns the session with its participants.

```mermaid
flowchart TD
    Start["Create session request"] --> CheckPermission["Check live workspace permission"]
    CheckPermission --> Valid{"Permission allowed?"}
    Valid -->|No| Forbidden["Return forbidden"]
    Valid -->|Yes| ValidateRecord["Validate domain record"]
    ValidateRecord --> RecordValid{"Record valid?"}
    RecordValid -->|No| Invalid["Return invalid"]
    RecordValid -->|Yes| StoreSession["Store session and participant"]
    StoreSession --> AlreadyExists{"Already exists?"}
    AlreadyExists -->|Yes| Conflict["Return already_exists"]
    AlreadyExists -->|No| Audit["Audit creation"]
    Audit --> View["Return session view"]
```

**Diagram sources**
- [collaboration-sessions.ts:201-400](file://apps/api/src/collaboration-sessions.ts#L201-L400)

**Section sources**
- [collaboration-sessions.ts:201-400](file://apps/api/src/collaboration-sessions.ts#L201-L400)

#### Joining
Joining has two related meanings:

- Adding a participant to a session: requires update permission, an open session, and a live workspace membership.
- Attaching a lane to a session: requires update permission, session membership, an open session, and lane claim ownership rules.

For lane joining, the service rejects duplicate lane claims unless the same actor re-joins the same lane in the same session. This allows the client to join the lane it already sees without treating it as a conflict.

**Section sources**
- [collaboration-sessions.ts:401-595](file://apps/api/src/collaboration-sessions.ts#L401-L595)

#### Pausing and Resuming
Pausing and resuming are expressed through lane coordination state. The stored lane’s `coordinationState` can be `active`, `waiting`, `paused`, `released`, or `completed`. The control-plane reader maps this into `MissionControlCoordinationState`, and the model treats paused lanes as part of the interrupted-lane path.

Important distinction:

- Ending a session stops new lanes and plan work but does not rewrite lane coordination state.
- Lane-level pause/resume is owned by the coordination engine, not the session service.

**Section sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [collaboration-sessions.ts:401-595](file://apps/api/src/collaboration-sessions.ts#L401-L595)

#### Termination
Termination is more precise than a simple “stopped” flag. The model distinguishes four endings:

| Ending | Meaning | Next-action implication |
|---|---|---|
| Completed | Provider reported completion | Review produced changes before advancing the plan. |
| Failed | Provider reported failure | Read the failure and decide whether to rerun. |
| Cancelled | Provider cancellation | Only rerun if the work is still needed. |
| Terminated | Bridge terminated the run | Reconnect the bridge before trusting the outcome. |

A provider cancellation and a bridge termination can both look like a cancelled-looking run, but the explicit `termination` field determines the correct surface.

**Section sources**
- [mission-control.ts:201-400](file://apps/desktop-extension/src/session/mission-control.ts#L201-L400)
- [mission-control.ts:401-600](file://apps/desktop-extension/src/session/mission-control.ts#L401-L600)

### State Synchronization Mechanisms

The control plane synchronizes client state with server state through layered reads:

1. **Session list:** Choose the most recent open session.
2. **Session view:** Confirm the session still exists.
3. **Lanes:** Discover active lanes and their identifiers.
4. **Plan:** Get plan steps and their ordering.
5. **Activity:** Get recent durable activity events.
6. **Comments:** Get comments with anchor state.
7. **Presence:** Get live leases using the caller’s clock.
8. **Lane event replays:** For each discovered lane, fetch its latest page and optionally a tail page so the surface is caught up.

```mermaid
flowchart TD
    List["List sessions"] --> Choose["Choose newest open session"]
    Choose --> View["Read session view"]
    View --> MissingView{"Session gone?"}
    MissingView -->|Yes| NoSession["Return no-session snapshot"]
    MissingView -->|No| FetchSections["Fetch lanes, plan, activity, comments, presence"]
    FetchSections --> ParseSections["Parse and drop sensitive fields"]
    ParseSections --> DiscoverLanes["Discover lane ids"]
    DiscoverLanes --> ReplayFirst["Read first replay page per lane"]
    ReplayFirst --> CaughtUp{"Caught up?"}
    CaughtUp -->|No| ReplayTail["Read tail page from latest - 1"]
    CaughtUp -->|Yes| Assemble["Assemble snapshot"]
    ReplayTail --> Assemble
    Assemble --> RevokedCheck{"Own participant removed?"}
    RevokedCheck -->|Yes| MarkRevoked["Mark access revoked"]
    RevokedCheck -->|No| ReturnSnapshot["Return signed-in snapshot"]
```

**Diagram sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)

**Section sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)

### Authentication, Workspace Context, and Permissions

#### Authentication Tokens
The HTTP client enforces strict token handling:

- Tokens travel only in the `Authorization` header.
- Failure objects contain a fixed message and a kind, never the request or token.
- Refresh flow returns a device session including access and refresh tokens and their expiration timestamps.
- Realtime tickets are separate short-lived credentials minted immediately before streaming.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

#### Workspace Context
Workspace selection binds a device session to a workspace and provides the user’s workspace role. The control-plane reader receives:

- Access token.
- Workspace id.
- User id.
- Resolved workspace role.
- Caller’s current timestamp.

This separation keeps the network client focused on transport and lets the control-plane reader focus on assembling one consistent surface.

**Section sources**
- [control-plane.ts:1-100](file://apps/desktop-extension/src/session/control-plane.ts#L1-L100)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

#### Permissions
Permissions are enforced differently depending on the layer:

- The HTTP client ensures tokens are sent safely and validates origins.
- The backend session service checks live membership for every mutation.
- The bridge enforces workspace-root containment for local Git and process operations.
- The control-plane model treats `access === "revoked"` as higher priority than all other actions.

```mermaid
flowchart TD
    Token["Access token"] --> HttpLayer["HTTP client<br/>Header-only token"]
    Token --> ApiAuth["Backend middleware"]
    ApiAuth --> Membership["Live membership lookup"]
    Membership --> Decision{"Operation allowed?"}
    Decision -->|No| Deny["Return forbidden"]
    Decision -->|Yes| Allow["Perform mutation"]
    BridgeToken["Bridge handshake token"] --> BridgeLayer["Local bridge"]
    BridgeLayer --> WorkspaceRoot["Approved workspace root"]
    WorkspaceRoot --> Inside{"CWD inside root?"}
    Inside -->|No| BridgeDeny["Return invalid_request"]
    Inside -->|Yes| RunCommand["Run approved command"]
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [server.ts:201-400](file://apps/local-agent-bridge/src/server.ts#L201-L400)

**Section sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [server.ts:201-400](file://apps/local-agent-bridge/src/server.ts#L201-L400)

### Communication Protocols

| Operation Type | Protocol | Direction | Purpose |
|---|---|---|---|
| Session CRUD and read surfaces | HTTP with bearer token | Extension → Backend | Create, list, read, end sessions; add/remove participants; join/leave lanes |
| Lane event append and replay | HTTP with bearer token | Extension ↔ Backend | Append durable lane events and replay pages |
| Presence and activity | HTTP with bearer token | Extension ↔ Backend | Publish presence and read recent activity |
| Agent launch, write, stop | Local NDJSON bridge | Extension ↔ Bridge | Launch agents, send input, receive stdout, handle exit |
| Git operations | Local NDJSON bridge | Extension ↔ Bridge | Status, identity, diff, worktrees, snapshots, apply |
| Durable event envelope | Typed contract | Producer → Backend | Idempotent lane event delivery with run identity and sequence |

#### Bridge Command Set
The bridge supports commands including handshake, workspace listing, process management, git operations, and agent lifecycle. Responses are either successful or error envelopes.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [bridge.ts:201-400](file://packages/contracts/src/bridge.ts#L201-L400)
- [bridge.ts:401-494](file://packages/contracts/src/bridge.ts#L401-L494)

#### Lane Event Contract
Lane events use a typed envelope that separates producer identity from server-assigned cursors:

- `eventId`: immutable idempotency key.
- `runId`: opaque producer-run identifier.
- `runSequence`: producer sequence starting at one per run.
- `laneSequence`: server-assigned durable cursor.
- `recordedAt`: server timestamp.
- Payload fields come from the normalized agent event schema; sensitive fields are excluded by construction.

Page limits and conflicts are explicitly modeled so clients can distinguish retries, gaps, and terminal lane states.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Error Handling Patterns

#### HTTP Layer
The API client returns typed failures with a stable kind. The control-plane reader treats these kinds differently:

- `unauthorized` or `forbidden`: credential problem; propagate failure and let the caller sign out.
- `not_found` on session list or view: no readable session.
- `not_found` on optional sections: absent section, not a broken connection.
- Other failures: malformed or unreachable; preserve last-known state.

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

#### Backend Layer
The session service returns structured outcomes with rejection reasons rather than generic errors. Routes map these to HTTP semantics, but the service itself stays protocol-neutral.

Common rejection reasons:

| Reason | Meaning | Recovery |
|---|---|---|
| `forbidden` | Live membership denies the operation | Do not retry with the same actor. |
| `not_found` | Session, lane, or participant missing | Re-read or inform the user. |
| `already_exists` | Duplicate session id or lane claim | Pick another id or recognize existing lane. |
| `conflict` | Stale heartbeat or incompatible state | Refresh state and retry carefully. |
| `invalid` | Schema or domain validation failed | Fix request input. |
| `session_closed` | Mutation attempted on a closed session | Do not retry; start a new session. |
| `not_a_participant` | Lane operation without session membership | Add the user to the session first. |

**Section sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [collaboration-sessions.ts:401-595](file://apps/api/src/collaboration-sessions.ts#L401-L595)

#### Bridge Layer
Bridge errors are returned as error envelopes with a code, human-readable message, optional correlation id, and bounded details. Git-specific errors include a `gitCode` detail so the client can distinguish dirty repositories, missing objects, stale bases, unsafe paths, and recovery-required states.

**Section sources**
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Examples

#### Session Initialization
Initialization is a read-only assembly:

1. Authenticate and bind the device to a workspace.
2. Read the workspace sessions.
3. Choose the newest open session.
4. Read the session view and related sections.
5. Read lane event replays for each discovered lane.
6. Assemble the snapshot and determine whether the current user is revoked.

If the workspace is missing, the reader returns a no-session snapshot rather than surfacing the missing workspace as a hard failure.

**Section sources**
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)

#### Event Handling
Event handling occurs at multiple layers:

- Lane producers append durable events through the backend.
- The control-plane reader replays the latest page per lane and catches up by fetching the tail when necessary.
- The mission-control model extracts only type, normalized agent state, occurrence time, and sequence number for display.
- The bridge relays agent stdout and exit events from local agent processes.

**Section sources**
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)
- [mission-control.ts:201-400](file://apps/desktop-extension/src/session/mission-control.ts#L201-L400)
- [server.ts:201-400](file://apps/local-agent-bridge/src/server.ts#L201-L400)

#### Error Recovery
Recovery patterns depend on the failure kind:

- Unauthorized or forbidden: sign out and reauthenticate.
- Not found: refresh the session list or session view.
- Malformed: show last-known state and mark the control plane as unreachable.
- Rate limited: defer retries according to caller policy.
- Bridge disconnected: reconnect the bridge; treat terminated runs as requiring bridge reconnection.
- Lane left: refuse new events; allow terminal events to finish in-flight runs.

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [bridge.ts:401-494](file://packages/contracts/src/bridge.ts#L401-L494)

## Dependency Analysis

```mermaid
graph LR
    Contracts["Contracts<br/>Errors, Events, Bridge"] --> ApiClient["API Client"]
    Contracts --> ControlPlane["Control Plane Reader"]
    Contracts --> BridgeServer["Bridge Server"]
    ApiClient --> CollaborationSessions["Session Service"]
    ControlPlane --> MissionModel["Mission Control Model"]
    MissionModel --> MissionWire["Wire Adapter"]
    BridgeServer --> Commands["Git / Snapshot / Apply / Processes"]
```

**Diagram sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [events.ts:1-66](file://packages/contracts/src/events.ts#L1-L66)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [control-plane.ts:1-337](file://apps/desktop-extension/src/session/control-plane.ts#L1-L337)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

### Coupling and Cohesion

- The control-plane reader depends on the HTTP client and the wire adapter, keeping request orchestration separate from shape normalization.
- The mission-control model is pure and does not call network code, making it easy to test next-action logic.
- The backend session service depends on ports for sessions, lanes, memberships, and auditing, keeping business logic decoupled from database implementations.
- The bridge server depends on contracts for wire shapes and on local command managers for Git and process operations.

### External Dependencies and Integration Points

- Database adapters are provided through memory and Postgres port factories exported from the API package.
- Domain logic for session creation and private-payload detection comes from the collaboration domain package.
- Agent providers are identified by provider ids and capabilities, validated through the contracts.
- The bridge communicates with local Git tooling and arbitrary approved executables.

**Section sources**
- [index.ts:1-200](file://apps/api/src/index.ts#L1-L200)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Performance Considerations

- The control-plane reader batches independent section reads with parallel calls, but intentionally does not keep a cursor across paints. Each paint is a fresh set of reads.
- Lane event replays use two reads only when the first page is not caught up: one page plus one tail page from `latest - 1`.
- Page size for lane events is clamped by the server, and the client avoids introducing a second clamp.
- Presence filtering happens at snapshot time using the caller’s clock, avoiding repeated expiry calculations during rendering.
- Activity and comment lists are bounded to prevent unbounded UI payloads.
- The bridge caps frame size, workspace count, workspace root length, environment variable count, total environment length, agent output line length, and error envelope details.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| Control plane shows “sign in” repeatedly | Credential expired or token transport issue | Refresh or sign out and sign in again. |
| Control plane shows “no session” | Workspace exists but has no open session | Create a session or join one. |
| Control plane shows “control plane unreachable” | Network error or malformed response | Keep last-known state; inspect logs. |
| Participant sees “access revoked” | Their membership was removed mid-session | Ask a workspace owner to restore access. |
| Lane cannot join | User is not a session participant or lane already claimed | Add participant first; verify lane ownership. |
| Agent run terminates unexpectedly | Bridge disconnected or agent exceeded output limit | Reconnect bridge; do not assume provider cancellation. |
| Git operation fails with `git_dirty` | Uncommitted changes in workspace | Commit, discard, or stage changes. |
| Git operation fails with `git_stale` | Base or branch state changed | Refresh workspace metadata and retry. |
| Git operation requires recovery | Repository state needs manual repair | Follow recovery instructions before retrying. |

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [mission-control.ts:401-600](file://apps/desktop-extension/src/session/mission-control.ts#L401-L600)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## Conclusion
The session control plane is a layered system:

- The desktop extension owns the user-facing surface and the local bridge connection.
- The backend session service is the authoritative writer for sessions, lanes, and membership-related mutations, enforcing live permissions.
- The local bridge isolates privileged local operations behind workspace-root enforcement and approved-command validation.
- The control-plane reader produces a deterministic, privacy-preserving snapshot from multiple backend sources.
- Errors are classified by kind so callers can choose between signing out, refreshing state, reconnecting the bridge, or asking a user to take a concrete action.

The strongest architectural property is clear authority: the control plane reads and presents state, the backend service mutates it after live authorization, and the bridge executes local commands only within approved boundaries.

[No sources needed since this section summarizes without analyzing specific files]