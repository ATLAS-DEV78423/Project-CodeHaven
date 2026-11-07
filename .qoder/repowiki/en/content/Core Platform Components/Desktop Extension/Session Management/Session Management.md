# Session Management

<cite>
**Referenced Files in This Document**   
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [providers.ts](file://apps/desktop-extension/src/session/providers.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [mission-control-wire.ts](file://apps/desktop-extension/src/session/mission-control-wire.ts)
- [control-plane.ts](file://apps/desktop-extension/src/session/control-plane.ts)
- [agent-start.ts](file://apps/desktop-extension/src/session/agent-start.ts)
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
This document explains the session management subsystem that coordinates three layers:

- The desktop extension, which owns user interaction, local state, and agent orchestration.
- The backend API, which owns sessions, lanes, plans, memory, presence, activity, and real-time events.
- Local processes managed by the bridge, which execute agents such as OpenCode, Codex, or Claude Code.

The subsystem is intentionally layered:

| Layer | Responsibility | Boundary |
|---|---|---|
| Extension session layer | Session lifecycle, provider selection, mission control presentation, lane orchestration | User-facing process |
| API client | REST authentication, request signing, error classification, response validation | Network boundary |
| Provider registry | Maps a selected provider identifier to an adapter factory | Local executable boundary |
| Mission control | Pure model and presentation derivation from server-confirmed data | UI rendering boundary |
| Control plane reader | Orchestrates the read sequence that builds one snapshot | Server communication boundary |
| Agent start flow | Merges server-owned memory with local index freshness into an agent prompt package | Memory and checkout boundary |

## Project Structure
The session management code lives under the desktop extension’s session module. Its most important files are:

- `api-client.ts`: REST client for authentication, workspace binding, lane operations, event replay, and real-time ticket streaming.
- `providers.ts`: Registry that maps provider identifiers to adapter factories for launching local agent processes.
- `mission-control.ts`: Pure model types and presentation logic (sections, rows, next action).
- `mission-control-wire.ts`: Strict wire-to-model decoder for every control-plane section.
- `control-plane.ts`: Multi-request orchestrator that chooses the active session and composes the snapshot.
- `agent-start.ts`: Context-preview and agent-start flow that combines server memory and local index hits.

```mermaid
graph TB
  Extension["Desktop Extension"]
  ApiClient["API Client<br/>REST + SSE"]
  Backend["Backend API"]
  Providers["Provider Registry"]
  LocalAgents["Local Agent Processes"]
  MissionControl["Mission Control Model"]
  ControlPlane["Control Plane Reader"]
  AgentStart["Agent Start Flow"]

  Extension --> ApiClient
  ApiClient --> Backend
  Extension --> Providers
  Providers --> LocalAgents
  Extension --> MissionControl
  Extension --> ControlPlane
  Extension --> AgentStart
  ControlPlane --> ApiClient
  AgentStart --> ApiClient
  MissionControl --> Backend
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

## Core Components

### API Client
The API client is the only place that sends bearer tokens over the network. It enforces three security rules:

1. The token travels only in the `Authorization` header.
2. Every path is resolved against the configured base URL and must stay on the same origin.
3. Failures are typed kinds, not generic exception strings.

It supports:

| Operation | Purpose | Authentication | Notes |
|---|---|---:|---|
| Sign in | Obtain a device session | None | Returns access and refresh tokens |
| Me | Read caller identity and workspaces | Access token | Used before workspace selection |
| Select workspace | Bind device to a workspace | Access token | Workspace role becomes part of later reads |
| Refresh | Renew tokens | Refresh token | Separate credential from access token |
| Sign out | Invalidate session | Access token | Returns a signed-out confirmation |
| GET workspace resources | List sessions, lanes, plan, activity, comments, presence | Access token | Path cannot escape base origin |
| Agent start | Build agent prompt package | Access token | Includes freshness and removed-memory list |
| Attach worktree metadata | Add bridge-verified worktree info | Access token | Rejects absolute paths crossing the API |
| Join lane | Start a lane with capabilities | Access token | Capability set is closed and validated |
| Append lane event | Store durable event idempotently | Access token | Idempotent by event ID |
| Read lane events | Replay events after cursor | Access token | Contract schema validates the page |
| Mint realtime ticket | Get short-lived SSE credential | Access token | Unsupported when server lacks signing key |
| Open event stream | Subscribe to workspace events | Ticket in header | Caller controls lifetime via abort signal |

Error handling is explicit:

| HTTP Status | Failure Kind | Meaning |
|---:|---|---|
| 400 | `invalid` | Request shape or path problem |
| 401 | `unauthorized` | Credential refused |
| 403 | `forbidden` | Authenticated but denied |
| 404 | `not_found` | Resource missing |
| 429 | `rate_limited` | Rate limit hit |
| 501 | `unsupported` | Feature not available on this server |
| 5xx | `unavailable` | Server unreachable or failed |
| Other non-OK | `malformed` | Unexpected status |

Network failures, DNS errors, timeouts, and JSON parse failures all become `unavailable` or `malformed`; they do not leak tokens or request bodies.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)

### Provider System
The provider system does not create adapters directly. Instead, it exposes factories because an adapter needs a process port at construction time, and only the component that owns the port may build the adapter.

Key concepts:

| Concept | Description |
|---|---|
| Adapter factory | Function that takes a process port and returns an agent adapter |
| Provider registry | Mapping from provider identifiers to factories |
| Default provider | `opencode`, preserved for backward compatibility |
| Unknown provider fallback | Resolves to the default factory instead of failing early |
| Platform/environment resolution | Executable discovery happens once at registry creation |

Supported providers in this build:

- `opencode`
- `codex`
- `claude-code`

The registry deliberately excludes the generic provider identifier because it represents an unconfigured lane before a real adapter is wired in.

```mermaid
flowchart TD
  SelectedId["Selected Provider Identifier"] --> Registry["Provider Registry"]
  Registry --> Known{"Factory Known?"}
  Known -->|Yes| Factory["Adapter Factory"]
  Known -->|No| DefaultFactory["Default OpenCode Factory"]
  Factory --> Port["Agent Process Port"]
  DefaultFactory --> Port
  Port --> Adapter["Agent Adapter"]
```

**Diagram sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

### Mission Control Model
Mission Control is a pure model and presentation layer. It does not mutate server state, does not own its own clock, and does not decide permissions. It only derives what the editor should show from confirmed data.

Its main outputs are:

- A `MissionControlSnapshot`, containing session, participants, lanes, plan, activity, comments, and presence.
- A `MissionControlPresentation`, including title, subtitle, next action, and sections.
- One deterministic next action chosen from a fixed priority order.

Priority order for the next action:

1. Access revoked.
2. Not signed in.
3. Signed in with no workspace.
4. Control plane offline.
5. Control plane connecting or reconnecting.
6. Control plane unavailable.
7. No session.
8. Closed session.
9. Blocked plan step.
10. Stale comment anchor.
11. Interrupted lane.
12. Ended lane.
13. In-progress lane.
14. Pending plan step.
15. Nothing.

Private agent content is excluded by design: prompts, transcripts, diffs, shell output, completions, source excerpts, and environment values are never part of the snapshot. Free text is limited to session goals, plan titles, and bounded comment excerpts.

**Section sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control.ts:201-609](file://apps/desktop-extension/src/session/mission-control.ts#L201-L609)

### Wire Adapter
The wire adapter converts raw route responses into the mission control snapshot. It is separate from the model so that:

- The model can be tested with human-written snapshots.
- The wire adapter can be tested with exact DTO shapes.
- Refusal behavior is consistent: malformed input becomes a malformed surface rather than silently dropping fields.

Important validation rules:

- Every field is read by name; nothing is spread.
- Unknown enum values cause refusal.
- Activity payloads are deliberately dropped.
- Lane replays are attached by lane ID.
- Absolute worktree paths are rejected because they are bridge-local.
- Presence paths must be repository-relative.
- An absent route is treated as an empty section, except where the route is required.

**Section sources**
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)
- [mission-control-wire.ts:666-742](file://apps/desktop-extension/src/session/mission-control-wire.ts#L666-L742)

### Control Plane Reader
The control plane reader builds one snapshot by coordinating multiple API calls. Its responsibilities are:

1. List sessions in the selected workspace.
2. Choose the most recently created open session.
3. Read the session view alone first.
4. If present, read lanes, plan, activity, comments, and presence concurrently.
5. For each lane, fetch its latest event replay.
6. Decode everything through the wire adapter.
7. Override access to `revoked` if the current user appears as removed.

Failure semantics:

- `not_found` on the session list means no session.
- `not_found` on a section means an absent section.
- Any other failure becomes an unreachable surface while preserving last-known state.
- Malformed assembly becomes a malformed failure.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Reader as "Control Plane Reader"
  participant Client as "API Client"
  participant Server as "Backend API"

  Caller->>Reader: read(request)
  Reader->>Client: GET /workspaces/{id}/sessions
  Client->>Server: HTTP GET
  Server-->>Client: Sessions
  Client-->>Reader: Sessions
  Reader->>Reader: choose most recent open session
  Reader->>Client: GET session view
  Client->>Server: HTTP GET
  Server-->>Client: Session view
  Client-->>Reader: Session view
  Reader->>Client: GET lanes, plan, activity, comments, presence
  Client->>Server: Parallel HTTP GET
  Server-->>Client: Sections
  Client-->>Reader: Sections
  Reader->>Client: GET lane replay per lane
  Client->>Server: HTTP GET
  Server-->>Client: Replay pages
  Client-->>Reader: Replays
  Reader->>Reader: Assemble snapshot
  Reader-->>Caller: Snapshot or failure
```

**Diagram sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)

### Agent Start Flow
The agent start flow merges two ownership domains:

- The backend owns memory, policy, approved items, and prompt generation.
- The local machine owns the checkout and index, so it can compute anchor freshness and search hits.

Flow:

1. Fetch the memory list for the session.
2. Parse memories using contract schemas.
3. Compute anchor freshness against the local workspace state.
4. Call the backend agent-start endpoint with the prompt, freshness, and removed-memory list.
5. Merge server-provided memories with local index hits into the agent package.
6. Return both the preview shown to the user and the package sent to the agent.

Failure mapping:

| API failure kind | Agent start failure kind |
|---|---|
| `unauthorized`, `forbidden`, `not_found` | `refused` |
| `unavailable`, `rate_limited` | `unavailable` |
| Other API failures | `malformed` |

```mermaid
flowchart TD
  Start(["Agent Start Entry"]) --> FetchMemory["Fetch Memory List"]
  FetchMemory --> ParseMemories["Parse Memories"]
  ParseMemories --> Freshness["Compute Anchor Freshness Locally"]
  Freshness --> AgentStart["Call Backend Agent Start"]
  AgentStart --> Merge["Merge Server Package and Local Hits"]
  Merge --> Preview["Return Preview and Package"]
  FetchMemory -->|Failure| MapFailure["Map API Failure Kind"]
  ParseMemories -->|Malformed| MapFailure
  AgentStart -->|Failure| MapFailure
  MapFailure --> End(["Failure Result"])
  Preview --> End
```

**Diagram sources**
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

**Section sources**
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

## Architecture Overview
The session management subsystem separates concerns across four boundaries:

```mermaid
graph TB
  subgraph "Extension Process"
    Extension["Extension Host"]
    ApiClientNode["API Client"]
    ProvidersNode["Provider Registry"]
    MissionControlNode["Mission Control Model"]
    ControlPlaneNode["Control Plane Reader"]
    AgentStartNode["Agent Start Flow"]
  end

  subgraph "Network Boundary"
    Rest["REST API"]
    Sse["Event Stream"]
  end

  subgraph "Backend"
    Sessions["Sessions"]
    Lanes["Lanes"]
    Plan["Plan"]
    Memory["Memory"]
    Activity["Activity"]
    Presence["Presence"]
    Realtime["Realtime Ticket & Stream"]
  end

  subgraph "Local Machine"
    Bridge["Bridge"]
    Agents["Agent Processes"]
  end

  Extension --> ApiClientNode
  Extension --> ProvidersNode
  Extension --> MissionControlNode
  Extension --> ControlPlaneNode
  Extension --> AgentStartNode

  ApiClientNode --> Rest
  ApiClientNode --> Sse

  Rest --> Sessions
  Rest --> Lanes
  Rest --> Plan
  Rest --> Memory
  Rest --> Activity
  Rest --> Presence
  Sse --> Realtime

  ProvidersNode --> Bridge
  Bridge --> Agents
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

## Detailed Component Analysis

### Session Lifecycle Management
A typical session lifecycle proceeds through these stages:

1. **Sign in**: Obtain a device session with access and refresh tokens.
2. **Identity check**: Read the current user and workspace bindings.
3. **Workspace selection**: Bind the device to a workspace so the access token carries the workspace context.
4. **Session selection**: The control plane reader chooses the most recent open session.
5. **Snapshot assembly**: Read session, lanes, plan, activity, comments, presence, and lane replays.
6. **Lane joining**: Join a lane with provider and capability information.
7. **Agent start**: Build the agent prompt package with refreshed memory and local index hits.
8. **Lane event persistence**: Append durable lane events with idempotency keys.
9. **Real-time updates**: Connect to the event stream using a short-lived ticket.
10. **Sign out**: Invalidate the session when credentials expire or the user signs out.

```mermaid
stateDiagram-v2
  [*] --> SignedOut
  SignedOut --> SignedIn : "sign-in"
  SignedIn --> WorkspaceBound : "select-workspace"
  WorkspaceBound --> SessionLoaded : "load-control-plane"
  SessionLoaded --> LaneJoined : "join-lane"
  LaneJoined --> AgentRunning : "agent-start"
  AgentRunning --> EventPersisted : "append-lane-event"
  EventPersisted --> Streaming : "open-event-stream"
  Streaming --> LaneJoined : "event-driven update"
  LaneJoined --> SessionLoaded : "refresh-control-plane"
  SessionLoaded --> WorkspaceBound : "no-session"
  WorkspaceBound --> SignedOut : "sign-out"
  SignedIn --> SignedOut : "sign-out"
```

**Diagram sources**
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

**Section sources**
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

### Provider Configuration and Capabilities
Provider configuration follows a strict separation between selection and execution:

- The user or workflow selects a provider identifier.
- The registry resolves a factory for that identifier.
- The factory receives a process port and produces an adapter.
- The adapter launches the local agent process with allowlisted executables.
- Lane joins carry a closed capability set, preventing arbitrary data from being encoded into provider selection.

Best practices:

- Always resolve the provider through the registry.
- Never hardcode process launch details in callers.
- Treat unknown provider identifiers as the default provider rather than failing in the caller.
- Keep capabilities minimal and closed.

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)

### Workflow Orchestration Patterns
Orchestration is centered around lanes and plan steps:

- A **session** holds the goal, base commit, and lifecycle state.
- A **lane** represents one agent run with provider identity, agent status, coordination state, and optional termination reason.
- A **plan step** has ordinal ordering, dependencies, and lifecycle states such as pending, in progress, blocked, done, or abandoned.
- **Mission control** derives the next action from the combined state of lanes and plan steps.

Recommended patterns:

- Use lanes for parallel agent tasks within a session.
- Use plan steps to express ordered dependencies between lanes.
- Let the control plane choose the most recent open session rather than guessing.
- Persist durable lane events with stable IDs so retries are safe.
- Treat ended lanes according to their ending type: completed, failed, cancelled, or terminated.

```mermaid
classDiagram
  class Session {
    +string sessionId
    +string goal
    +string state
    +string baseCommit
  }

  class Lane {
    +string laneId
    +string actorId
    +string providerId
    +string agentStatus
    +string coordinationState
    +string termination
    +object worktree
    +object capabilities
  }

  class PlanStep {
    +string stepId
    +number ordinal
    +string title
    +string state
    +number version
    +string[] dependsOn
  }

  class Activity {
    +number sequence
    +string type
    +string actorId
    +string at
  }

  Session "1" --> "*" Lane : "contains"
  Session "1" --> "*" PlanStep : "plans"
  Session "1" --> "*" Activity : "records"
```

**Diagram sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)

**Section sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)

### Real-Time Updates and State Synchronization
Real-time updates use a two-step credential model:

1. The ordinary access token authenticates the device.
2. A short-lived realtime ticket authenticates the event stream.

The client opens the stream with:

- A workspace-scoped ticket in the `Authorization` header.
- An optional `Last-Event-ID` header to resume from the last known activity event.
- An `AbortSignal` owned by the caller to end the connection.

State synchronization strategy:

- The control plane reader builds a full snapshot from REST endpoints.
- Lane event replays provide durable history.
- The event stream provides live updates without polling.
- Presence leases are filtered by expiry time.
- The model treats absence as empty state, not as failure.
- Malformed server responses refuse the entire snapshot rather than showing partial trust.

```mermaid
sequenceDiagram
  participant Client as "API Client"
  participant Server as "Backend API"
  participant Stream as "Event Stream"
  participant Model as "Mission Control Model"

  Client->>Server: POST /realtime/ticket
  Server-->>Client: Ticket and expiration
  Client->>Stream: GET /events with ticket
  Stream-->>Client: Live events
  Client->>Model: Apply lane change or activity event
  Model-->>Client: Updated snapshot
```

**Diagram sources**
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)

**Section sources**
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)

### Conflict Resolution Strategies
The subsystem handles conflicts through clear ownership and validation boundaries:

| Conflict Type | Strategy |
|---|---|
| Duplicate lane event | Idempotent by event ID; retry returns the same stored row |
| Missing lane event replay | `not_found` is treated as absent, not malformed |
| Malformed server response | Entire snapshot or payload is refused |
| Unknown enum value | Refused rather than guessed |
| Removed session participant | Surface shows `revoked` access |
| Expired realtime lease | Filtered from presence list |
| Stale comment anchor | Highlighted as outdated or orphaned |
| Absolute path on API wire | Refused because it is bridge-local |
| Private agent content reaching UI | Structurally dropped by wire adapter and model |

**Section sources**
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [mission-control-wire.ts:201-665](file://apps/desktop-extension/src/session/mission-control-wire.ts#L201-L665)
- [mission-control.ts:201-609](file://apps/desktop-extension/src/session/mission-control.ts#L201-L609)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)

## Dependency Analysis
The session subsystem has a clean dependency direction:

```mermaid
graph LR
  ApiClient["api-client.ts"] --> Contracts["@codehaven/contracts"]
  Providers["providers.ts"] --> AgentCore["@codehaven/agent-core"]
  Providers["providers.ts"] --> Contracts["@codehaven/contracts"]
  ControlPlane["control-plane.ts"] --> ApiClient["api-client.ts"]
  ControlPlane["control-plane.ts"] --> MissionWire["mission-control-wire.ts"]
  MissionWire["mission-control-wire.ts"] --> MissionModel["mission-control.ts"]
  AgentStart["agent-start.ts"] --> ApiClient["api-client.ts"]
  MissionModel["mission-control.ts"] --> Contracts["@codehaven/contracts"]
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

Coupling characteristics:

- The API client is the only network-bound component.
- The mission control model is pure and testable.
- The wire adapter isolates DTO changes from presentation logic.
- The control plane reader composes requests without leaking secrets.
- The provider registry isolates platform-specific agent launch logic.
- The agent start flow separates server-owned memory from local index ownership.

Potential risks:

- Adding new DTO fields requires updating the wire adapter to avoid accidental exposure.
- Changing enum values requires updating every allowed-list parser.
- Extending the API client with retries or caching must respect credential ownership and rate limiting.
- New provider integrations must go through the factory pattern to preserve process-port ownership.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

## Performance Considerations
The implementation avoids several performance anti-patterns:

- No automatic retry queue in the API client; retries belong to credential or command owners.
- No background cache; refresh is caller-controlled.
- No polling loop; real-time updates come from the event stream.
- Concurrent section reads in the control plane reader.
- Bounded second replay read for long lanes.
- Fixed timeout for normal requests.
- Caller-controlled abort signal for the event stream.

Recommendations:

- Keep retry policies near credential refresh and user-initiated actions.
- Avoid adding global caches to the API client unless they are scoped to a specific operation and aware of invalidation.
- Prefer event-driven updates over periodic polling.
- Limit UI-derived text to bounded excerpts.
- Keep large payloads off the mission control snapshot.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Authentication Problems
Symptoms and likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `unauthorized` | Device token expired or invalidated | Refresh token or sign in again |
| `forbidden` | Account lacks workspace membership | Ask owner for invite |
| `unsupported` | Server lacks realtime signing key | Do not surface as transient failure; fall back gracefully |
| Token leaked in logs | Wrong transport or debug logging | Verify token only travels in headers |

**Section sources**
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)

### Session Not Loading
Symptoms and likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| No session shown | Workspace has no open session | Create or join a session |
| Closed session shown | Session exists but cannot accept plan work | Start a new session |
| Last known state remains | Control plane unreadable | Show connection-unavailable message |
| Malformed snapshot | Server returned unexpected DTO | Report malformed, do not render partial state |

**Section sources**
- [control-plane.ts:1-200](file://apps/desktop-extension/src/session/control-plane.ts#L1-L200)
- [control-plane.ts:201-337](file://apps/desktop-extension/src/session/control-plane.ts#L201-L337)
- [mission-control-wire.ts:1-200](file://apps/desktop-extension/src/session/mission-control-wire.ts#L1-L200)

### Lane and Agent Issues
Symptoms and likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Lane never starts | No adapter factory for provider | Check provider registry and default fallback |
| Agent prompt differs from preview | Freshness or removed-memory mismatch | Ensure preview and start request share the same lists |
| Lane event not persisted | Duplicate or malformed envelope | Use stable event ID and contract schema |
| Bridge termination reported | Local process died unexpectedly | Reconnect bridge before trusting results |

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

### Real-Time Stream Problems
Symptoms and likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Stream fails immediately | Invalid ticket or unsupported server | Check realtime feature support |
| Stream hangs | Missing caller abort signal | Own the signal and close the stream |
| Events not appearing | Cursor or replay not synchronized | Use event-driven updates and refresh control plane when needed |
| Presence disappears | Lease expired | Update presence list using current reader time |

**Section sources**
- [api-client.ts:201-637](file://apps/desktop-extension/src/session/api-client.ts#L201-L637)
- [api-client.ts:638-852](file://apps/desktop-extension/src/session/api-client.ts#L638-L852)
- [mission-control.ts:201-609](file://apps/desktop-extension/src/session/mission-control.ts#L201-L609)

## Conclusion
The session management subsystem is designed around strict boundaries:

- Secrets never cross unsafe channels.
- Network requests are centralized in a single client.
- Server DTOs are strictly validated before becoming model state.
- Presentation logic is pure and independent from transport.
- Provider selection is decoupled from agent execution.
- Real-time updates supplement, not replace, durable state.
- Conflicts are handled by refusing ambiguity rather than guessing.

For maintainers, the safest extension points are:

- Add new providers through the factory registry.
- Extend the wire adapter when DTO shapes change.
- Add new orchestration logic in the control plane reader or mission control model.
- Wrap new API endpoints behind the typed API client.
- Keep private agent data out of mission control snapshots.
- Treat malformed server responses as failures, not partial surfaces.

[No sources needed since this section summarizes without analyzing specific files]