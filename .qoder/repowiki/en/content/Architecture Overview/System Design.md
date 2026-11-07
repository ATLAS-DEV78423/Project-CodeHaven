# System Design

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [product-boundary.md](file://docs/architecture/product-boundary.md)
- [extension.ts](file://apps/desktop-extension/src/extension.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)
- [main.ts](file://apps/api/src/main.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [index.ts](file://packages/context-core/src/index.ts)
- [index.ts](file://packages/index-core/src/index.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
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
CodeHaven is a VS Code-derived desktop IDE where people and their locally run coding agents collaborate in shared, Git-backed sessions. The platform coordinates identity, workspaces, sessions, lanes, plans, comments, memory coordination, presence, activity, and snapshot metadata through a PostgreSQL-backed API. Repository source, prompts, transcripts, shell output, and provider credentials never cross to the collaboration backend by default; they stay local or travel directly between the desktop and the user’s selected Git host. Coordination moves through durable events, while code moves through Git.

The repository is organized as a monorepo: four application packages at the perimeter (`apps/desktop-extension`, `apps/local-agent-bridge`, `apps/api`) and six pure domain and infrastructure packages at the center (`packages/collaboration-domain`, `packages/memory-core`, `packages/context-core`, `packages/index-core`, `packages/agent-core`, `packages/contracts`), with migrations and SQL helpers in `packages/db`.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [product-boundary.md:1-130](file://docs/architecture/product-boundary.md#L1-L130)

## Project Structure
The system is split across four runtime layers and two architectural concerns:

| Layer | Package / Path | Responsibility |
|---|---|---|
| User interface layer | `apps/desktop-extension` | First-party VS Code extension shell, bridge client, session control, lane lifecycle, context preview, and optional API client |
| Local integration layer | `apps/local-agent-bridge` | Secure local IPC process that launches agent processes, inspects and manages Git worktrees, creates snapshots, and writes recovery journals |
| Collaboration service layer | `apps/api` | Node HTTP server with typed routes, authentication, authorization, persistence ports, realtime fan-out, and database migrations |
| Persistence layer | `packages/db/migrations` | PostgreSQL schema for identity, membership, sessions, lanes, activity, presence, memory, lane events, and snapshots |
| Pure domain core | `packages/collaboration-domain`, `packages/memory-core`, `packages/context-core`, `packages/index-core` | Domain logic without network, filesystem, or database coupling |
| Cross-process contracts | `packages/contracts` | Zod schemas and TypeScript types used by every boundary |

```mermaid
graph TB
    subgraph "Desktop"
        EXT["VS Code Extension<br/>apps/desktop-extension"]
        BRIDGE["Local Agent Bridge<br/>apps/local-agent-bridge"]
        AGENT["Agent Process<br/>OS child process"]
        GIT["Local Git Worktree<br/>and Index"]
    end

    subgraph "Cloud Platform"
        API["REST API Server<br/>apps/api"]
        DB["PostgreSQL Database<br/>packages/db/migrations"]
    end

    EXT -- "Local authenticated IPC" --> BRIDGE
    BRIDGE -- "Process launch and Git commands" --> AGENT
    BRIDGE -- "Git operations" --> GIT
    EXT -- "HTTPS + authenticated realtime" --> API
    API -- "SQL" --> DB
    EXT -- "Direct Git protocol" --> GIT
```

**Diagram sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [product-boundary.md:1-130](file://docs/architecture/product-boundary.md#L1-L130)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Core Components
The system follows a hexagonal architecture: pure domain packages live at the center and are isolated from infrastructure, while adapters at the perimeter translate between external systems (IPC, HTTP, Git, PostgreSQL) and the domain model.

### Hexagonal Architecture Map
```mermaid
graph TB
    subgraph "Perimeter Adapters"
        EXT_ADAPT["Extension UI Adapter<br/>apps/desktop-extension"]
        BRIDGE_ADAPT["Bridge IPC Adapter<br/>apps/local-agent-bridge"]
        API_ADAPT["HTTP Routes & Ports<br/>apps/api"]
        DB_ADAPT["Migrations & SQL<br/>packages/db"]
    end

    subgraph "Domain Core"
        COLLADOM["Collaboration Domain<br/>packages/collaboration-domain"]
        MEMCORE["Memory Core<br/>packages/memory-core"]
        CTXCORE["Context Core<br/>packages/context-core"]
        IDXCORE["Index Core<br/>packages/index-core"]
    end

    CONTRACTS["Shared Contracts<br/>Zod Schemas<br/>packages/contracts"]

    EXT_ADAPT --> COLLADOM
    BRIDGE_ADAPT --> IDXCORE
    API_ADAPT --> COLLADOM
    API_ADAPT --> MEMCORE
    DB_ADAPT --> API_ADAPT

    COLLADOM --- CONTRACTS
    MEMCORE --- CONTRACTS
    CTXCORE --- CONTRACTS
    IDXCORE --- CONTRACTS
    EXT_ADAPT --- CONTRACTS
    BRIDGE_ADAPT --- CONTRACTS
    API_ADAPT --- CONTRACTS
```

**Diagram sources**
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [index.ts](file://packages/context-core/src/index.ts)
- [index.ts](file://packages/index-core/src/index.ts)
- [index.ts](file://packages/contracts/src/index.ts)

### Contracts as Wire Boundaries
All cross-process payloads are validated against Zod schemas exported from `@codehaven/contracts`. The contracts package exposes:
- Bridge IPC frames, handshake, workspace list, agent launch/stop events, Git status/diff/identity results, snapshot commands, and worktree commands.
- Collaboration event shapes: intents, claims, handoffs, checkpoints, resources, lane state, and decision records.
- Durable event envelopes, cursors, memory anchors, lane events, snapshot metadata, and error envelopes.
- Identity, workspace, session, comment, plan, presence, and credential types.

This means a change to a wire shape requires updating both the schema and its consumers, which is why the README explicitly calls contracts “the wire-shape authority.”

**Section sources**
- [index.ts](file://packages/contracts/src/index.ts)
- [README.md:1-121](file://README.md#L1-L121)

## Architecture Overview
The runtime topology has two independent data paths:

1. **Local-first path:** Editor → extension → bridge → OS agent process ↔ local Git worktree and index.
2. **Cloud-backed collaboration path:** Extension → HTTPS REST API → PostgreSQL (+ realtime channels).

The design document draws this explicitly: source history and snapshot contents stay on the desktop and Git host; only minimal metadata crosses to the platform. Presence, transient agent state, and ephemeral frames use authenticated realtime channels with TTLs.

```mermaid
sequenceDiagram
    participant Editor as "VS Code Editor"
    participant Extension as "Desktop Extension"
    participant Bridge as "Local Agent Bridge"
    participant Agent as "Agent Process"
    participant Git as "Local Git Host"
    participant API as "API Server"
    participant DB as "PostgreSQL"

    Editor->>Extension: "User command"
    Extension->>Bridge: "Handshake + authenticated IPC frame"
    Bridge-->>Extension: "Workspace list and bridge version"
    Extension->>Bridge: "Launch approved agent"
    Bridge->>Agent: "Spawn with allowlisted environment"
    Agent->>Git: "Edit files in worktree"
    Extension->>API: "Publish snapshot metadata"
    API->>DB: "Insert snapshot row"
    DB-->>API: "Persisted record"
    API-->>Extension: "Realtime notification"
```

**Diagram sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [main.ts](file://apps/api/src/main.ts)

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [product-boundary.md:1-130](file://docs/architecture/product-boundary.md#L1-L130)

## Detailed Component Analysis

### VS Code Desktop Extension
The extension is the user-facing entry point. Its activation reads configuration for the bridge session file, provider ID, API base URL, and account settings. It does not eagerly connect everything; instead, it starts the shell, creates a VS Code host, wires an optional API client, and provides a `connectBridge` callback so the bridge is connected when the user asks for it.

Key responsibilities:
- Resolve the per-user bridge session file path under the OS temp directory.
- Parse and validate the optional API base URL before constructing an API client.
- Activate the shell and expose bridge connection and account capabilities to the rest of the extension.

```mermaid
flowchart TD
    Start(["Extension Activation"]) --> ReadConfig["Read VS Code Configuration"]
    ReadConfig --> SessionPath{"Session File Configured?"}
    SessionPath -->|No| DefaultPath["Compute Per-User Bridge Session File Path"]
    SessionPath -->|Yes| UseConfig["Use Configured Path"]
    DefaultPath --> Provider["Resolve Provider ID"]
    UseConfig --> Provider
    Provider --> ApiUrl{"API Base URL Set?"}
    ApiUrl -->|No| ShellOnly["Create Shell Without Account Client"]
    ApiUrl -->|Yes| TryApi["Try Create API Client"]
    TryApi --> ApiOk{"Client Created?"}
    ApiOk -->|No| Warning["Show Warning Message"]
    Warning --> ShellOnly
    ApiOk -->|Yes| WithAccount["Create Shell With Account Client"]
    ShellOnly --> ConnectBridge["Expose connectBridge Callback"]
    WithAccount --> ConnectBridge
    ConnectBridge --> End(["Ready"])
```

**Diagram sources**
- [extension.ts](file://apps/desktop-extension/src/extension.ts)

**Section sources**
- [extension.ts](file://apps/desktop-extension/src/extension.ts)

### Local Agent Bridge
The bridge is a separate Node process started by the extension and bound to a Unix socket inside a private, per-user session directory. It validates its startup environment carefully: the session directory must be real, owned by the current user, not a symlink, and the socket must resolve into that same directory. It also detects whether another bridge already owns the socket.

At runtime, the bridge:
- Accepts authenticated NDJSON frames over the Unix socket.
- Validates every request and response against contract schemas.
- Launches agent processes with an explicit allowlisted environment and approved executable/arguments.
- Delegates Git operations to dedicated command managers for status, diff, identity, worktrees, snapshots, and apply.
- Maintains a process registry for interactive agent processes.
- Writes a session file containing a per-run token for secure IPC.

```mermaid
sequenceDiagram
    participant Ext as "Extension"
    participant Bridge as "Bridge Server"
    participant FS as "Filesystem"
    participant Proc as "Process Registry"
    participant Git as "Git Commands"

    Ext->>Bridge: "handshake"
    Bridge->>FS: "Validate session directory and socket"
    Bridge-->>Ext: "Bridge version, workspace list"
    Ext->>Bridge: "process.launch"
    Bridge->>Proc: "Register interactive process"
    Bridge->>Git: "Worktree/snapshot/git operation"
    Git-->>Bridge: "Result or failure envelope"
    Proc-->>Bridge: "Agent stdout/exit event"
    Bridge-->>Ext: "Typed result or error"
```

**Diagram sources**
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)

**Section sources**
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)

### API Server
The API composition root refuses to start without a database URL. It binds loopback by default and treats blank values for required variables as startup failures rather than degraded modes. It applies database migrations before creating ports and listening, then closes the HTTP server and database pool together.

Routes are composed from typed ports, each backed by either a memory adapter for tests or a PostgreSQL adapter for production. The server groups related services such as sessions, plans, activity, comments, presence, memory, invitations, credentials, and lane events behind middleware and authorization.

```mermaid
classDiagram
    class StartedApi {
        +string url
        +close() void
    }

    class MissingConfigurationError {
        +string variable
    }

    class ApiPorts {
        +devices
        +memberships
    }

    class InvitationPorts {
        +invitations
        +membershipWrites
        +audit
        +repositoryLinks
    }

    class WorkspacePorts {
        +workspaces
        +membershipWrites
        +audit
        +repositoryLinks
    }

    StartedApi --> ApiPorts : "depends on"
    MainMain --> StartedApi : "startApi"
    MainMain --> MissingConfigurationError : "throws"
```

**Diagram sources**
- [main.ts](file://apps/api/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)

**Section sources**
- [main.ts](file://apps/api/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)

### Pure Domain: Collaboration Engine, Sessions, and Lanes
The collaboration domain is intentionally pure. It defines the coordination engine, session records, lane registry, resource overlap rules, and authorization seams. It imports IDs and schemas from `@codehaven/contracts` but does not import databases, networks, or filesystems.

Important boundaries:
- `CoordinationEngine` produces ordered `CoordinationEvent[]` and can replay them through `applyEvents`. Every mutation returns either a successful value with emitted events or a rejection/conflict/waiting result.
- `SessionRecord` holds the bounded goal, shared base commit, principals, state, and creation time. Validation rejects invalid IDs, duplicate principals, empty goals, and invalid base commits.
- `LaneRegistry` tracks one lane per agent process, prevents private payloads from leaking into lane records, enforces session state, and supports join/leave/status transitions.
- Resource overlap and canonical keys support conflict detection across intents, claims, handoffs, and checkpoints.

```mermaid
classDiagram
    class CoordinationEngine {
        +publishIntent(input) CoordinationResult
        +requestResources(input) CoordinationResult
        +releaseClaim(claimId, laneId) CoordinationResult
        +approveClaim(claimId, laneId, approverId) CoordinationResult
        +publishHandoff(input) CoordinationResult
        +pauseLane(input) CoordinationResult
        +decideCheckpoint(input) CoordinationResult
        +applyEvents(events) CoordinationResult
        +snapshot() CoordinationSnapshot
        +eventsAfter(sequence) CoordinationEvent[]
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

    class LaneRegistry {
        +join(input) LaneResult
        +leave(laneId) LaneResult
        +setAgentStatus(laneId, status) LaneResult
        +lane(laneId) LaneRecord
        +lanes() LaneRecord[]
    }

    CoordinationEngine --> SessionRecord : "uses"
    CoordinationEngine --> LaneRegistry : "coordinates"
```

**Diagram sources**
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)

**Section sources**
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [session.ts](file://packages/collaboration-domain/src/session.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [index.ts](file://packages/collaboration-domain/src/index.ts)

### Memory Core and Context Core
The memory core exports a replayable projection of memory events, claim conflicts, entity graphs, deterministic IDs, MemPalace import/export, anchor freshness resolution, and local workspace state collection. It deliberately exposes no default policy because role-aware authorization belongs to the collaboration domain and contracts.

The context core builds manifests, selects and ranks memory for prompts, constructs agent-start memory packages, and attaches local context. These are pure functions that operate in memory and do not persist data themselves.

```mermaid
flowchart TD
    Events["Validated Memory Events"] --> Replay["Replay Projection"]
    Replay --> Claims["Claims and Conflicts"]
    Replay --> AppliedLog["Applied Log"]
    Replay --> Graph["Entity Graph Projection"]
    Freshness["Local Workspace State"] --> AnchorResolver["Anchor Resolution"]
    AnchorResolver --> Replay
    Replay --> Select["Select and Rank Memory"]
    Select --> Manifest["Build Agent Start Package"]
```

**Diagram sources**
- [index.ts](file://packages/memory-core/src/index.ts)
- [index.ts](file://packages/context-core/src/index.ts)

**Section sources**
- [index.ts](file://packages/memory-core/src/index.ts)
- [index.ts](file://packages/context-core/src/index.ts)

### Index Core
The index core handles ignore rules, absolute and repository-relative paths, scanning, chunking, reconciliation, SQLite-backed store access, search, and Git port abstraction. It is designed as a local cache derived from the worktree, not as the authoritative source of truth.

**Section sources**
- [index.ts](file://packages/index-core/src/index.ts)

### Event-Sourced Model
The event-sourced model appears in three complementary layers:

1. **Domain events:** The collaboration engine emits `CoordinationEvent[]` for intents, claims, handoffs, checkpoints, and decisions. Callers persist and replay these events to reconstruct engine state.
2. **Durable lane events:** A separate append-only table stores lane-specific agent events such as session start, status changes, progress summaries, approval waits, file changes, finish, and errors. It has strict uniqueness constraints on lane sequence, event ID, and run sequence.
3. **Snapshot events:** Published snapshots move through a structural state machine: published → reviewed → applied or conflicted → merged. The checks enforce that evidence columns exist only in appropriate states.

```mermaid
stateDiagram-v2
    [*] --> Published
    Published --> Reviewed : "reviewed_at set"
    Reviewed --> Applied : "applied_at + lane + ok"
    Reviewed --> Conflicted : "applied_at + lane + conflicted"
    Applied --> Merged : "applied_result ok"
    Conflicted --> [*]
```

**Diagram sources**
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)

**Section sources**
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)

### Deployment Topology
The deployment is local-first with cloud-backed collaboration:

| Environment | Where it runs | Data location |
|---|---|---|
| VS Code extension | User’s desktop | VS Code extension host |
| Local agent bridge | User’s desktop as a separate process | Private session directory, Unix socket, worktrees |
| Agent processes | User’s desktop, launched by the bridge | Local filesystem and Git host |
| API server | Cloud or managed platform | PostgreSQL + optional realtime channel |
| PostgreSQL | Cloud or managed service | All durable team metadata |

The product boundary documents make this explicit: the MVP uses a single TypeScript/Node API and a single PostgreSQL database, with Git refs and blobs moving directly between desktop and the user-selected Git host.

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [product-boundary.md:1-130](file://docs/architecture/product-boundary.md#L1-L130)

## Dependency Analysis
The dependency direction is intentional:

- `apps/*` depends on `packages/*`.
- Infrastructure packages (`api`, `local-agent-bridge`, `desktop-extension`) depend on domain packages and contracts.
- Domain packages depend only on contracts and built-in modules.
- Migrations define the schema consumed by the API’s PostgreSQL adapters.
- Tests and integration suites sit alongside or under the packages they exercise.

```mermaid
graph LR
    EXT["apps/desktop-extension"] --> CONTR["packages/contracts"]
    EXT --> DOMAIN["packages/collaboration-domain"]
    EXT --> MEMORY["packages/memory-core"]
    EXT --> CONTEXT["packages/context-core"]
    EXT --> INDEX["packages/index-core"]

    BRIDGE["apps/local-agent-bridge"] --> CONTR
    BRIDGE --> INDEX

    API["apps/api"] --> CONTR
    API --> DOMAIN
    API --> MEMORY
    API --> MIGRATIONS["packages/db/migrations"]

    DOMAIN --> CONTR
    MEMORY --> CONTR
    CONTEXT --> CONTR
    INDEX --> CONTR
```

**Diagram sources**
- [index.ts](file://packages/collaboration-domain/src/index.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [index.ts](file://packages/context-core/src/index.ts)
- [index.ts](file://packages/index-core/src/index.ts)
- [index.ts](file://packages/contracts/src/index.ts)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)

## Performance Considerations
Several implementation choices indicate performance and correctness priorities:

- **Bounded IPC messages:** The bridge enforces maximum line length and message size, preventing unbounded payloads from blocking local IPC.
- **Append-only lane events:** Lane events use unique constraints and monotonic sequences rather than updates, making replay deterministic and reducing corruption risk.
- **Row-level security:** Most tables enable and force RLS, keeping tenant scoping structural rather than purely application-enforced.
- **Indexed read patterns:** Snapshot queries are scoped by `(lane_id, created_at desc, id desc)` to support newest-first paging without repeating rows.
- **Pure domain isolation:** Collaboration, memory, context, and index logic avoid I/O, enabling fast unit tests and predictable replay.
- **Loopback-only API binding by default:** Reduces accidental exposure of development endpoints while still allowing explicit LAN binding through configuration.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common operational issues map clearly to the startup and validation logic in each layer:

| Symptom | Likely Cause | Evidence Location |
|---|---|---|
| API refuses to start | Missing `DATABASE_URL` or other required environment variables | `apps/api/src/main.ts` |
| API binds unexpectedly | Wildcard host configured explicitly | `apps/api/src/main.ts` |
| Bridge cannot bind socket | Another bridge owns the socket or session directory is unsafe | `apps/local-agent-bridge/src/main.ts` |
| Bridge refuses session directory | Directory is missing, symlinked, world-writable, or not owned by the current user | `apps/local-agent-bridge/src/main.ts` |
| Git operation fails with dirty or stale state | Worktree has uncommitted changes or the base moved past expected commit | `apps/local-agent-bridge/src/server.ts` |
| Lane event insertion rejected | Duplicate event ID, gap in lane sequence, or malformed payload | `packages/db/migrations/0015_lane_events.sql` |
| Snapshot transition rejected | Structural CHECK constraint violated; evidence columns missing for the target state | `packages/db/migrations/0016_snapshots.sql` |
| Extension shows offline or sign-in unavailable | API base URL is missing or malformed | `apps/desktop-extension/src/extension.ts` |

**Section sources**
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [main.ts](file://apps/api/src/main.ts)
- [extension.ts](file://apps/desktop-extension/src/extension.ts)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)

## Conclusion
CodeHaven’s system design separates trust and responsibility cleanly:

- The **user interface layer** lives in the VS Code extension and remains useful offline.
- The **local agent bridge** isolates dangerous OS and Git operations behind typed, validated IPC.
- The **API server** coordinates team-wide metadata through a typed route surface and PostgreSQL.
- The **database** encodes structural invariants for lane events and snapshot state machines.
- The **hexagonal core** keeps collaboration, memory, context, and indexing logic free of infrastructure coupling.
- The **contracts package** is the single source of truth for all cross-process shapes.
- The **event-sourced model** makes sessions, lanes, memory projections, and snapshots replayable and recoverable.
- The **deployment topology** preserves privacy by default: code moves through Git, coordination moves through durable events, and only minimal metadata reaches the cloud.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [product-boundary.md:1-130](file://docs/architecture/product-boundary.md#L1-L130)