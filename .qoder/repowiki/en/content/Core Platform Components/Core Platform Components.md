# Core Platform Components

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [package.json](file://package.json)
- [apps/api/src/main.ts](file://apps/api/src/main.ts)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
- [packages/contracts/src/index.ts](file://packages/contracts/src/index.ts)
- [packages/contracts/src/bridge.ts](file://packages/contracts/src/bridge.ts)
- [apps/local-agent-bridge/src/main.ts](file://apps/local-agent-bridge/src/main.ts)
- [apps/local-agent-bridge/src/server.ts](file://apps/local-agent-bridge/src/server.ts)
- [apps/desktop-extension/src/extension.ts](file://apps/desktop-extension/src/extension.ts)
- [apps/desktop-extension/src/bridge-client/client.ts](file://apps/desktop-extension/src/bridge-client/client.ts)
- [apps/desktop-extension/src/shell/activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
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
CodeHaven is a VS Code-derived desktop IDE where people and locally run coding agents collaborate in shared, Git-backed sessions. The backend coordinates people, plans, memory, and review state but does not receive repository source, prompts, transcripts, or provider credentials; code moves through Git and coordination moves through durable events.

This document explains the three runtime applications that form the core platform:

| Runtime | Responsibility | Primary boundary |
|---|---|---|
| API server | REST endpoints for accounts, invitations, workspaces, collaboration, lanes, memory, presence, audit, and realtime features | HTTP over loopback by default; PostgreSQL as durable store |
| Local agent bridge | Unix socket IPC service managing local process lifecycle, Git operations, snapshots, and worktrees | Per-user session directory and private socket file |
| VS Code desktop extension | User-facing shell, Mission Control, context preview, lane launch controls, and bridge/API clients | VS Code extension host with configuration-driven behavior |

The repository’s README describes the API server as having 52 routes; the current request states it exposes 55+ REST endpoints. The exact endpoint count depends on the active branch and checkpoint gates.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)

## Project Structure
The platform is organized as a pnpm workspace with three top-level applications under `apps/` and shared packages under `packages/`.

```mermaid
graph TB
    subgraph "Runtime Applications"
        API["API Server<br/>HTTP REST + PostgreSQL"]
        Bridge["Local Agent Bridge<br/>Unix Socket IPC"]
        Extension["VS Code Desktop Extension<br/>Shell, UI, Clients"]
    end

    subgraph "Shared Packages"
        Contracts["@codehaven/contracts<br/>Zod schemas + TypeScript types"]
        DB["@codehaven/db<br/>Migrations + helpers"]
        Collaboration["@codehaven/collaboration-domain"]
        Memory["@codehaven/memory-core"]
        Context["@codehaven/context-core"]
        Index["@codehaven/index-core"]
        Agent["@codehaven/agent-core"]
    end

    Extension --> API
    Extension --> Bridge
    API --> DB
    API --> Collaboration
    API --> Memory
    Extension --> Contracts
    Bridge --> Contracts
    API --> Contracts
```

**Diagram sources**
- [README.md:72-96](file://README.md#L72-L96)
- [package.json:1-30](file://package.json#L1-L30)

The workspace root configures ESM modules, Biome linting/formatting, TypeScript build, unit tests, integration tests, and e2e smoke tests. The vendored `vscode/` tree is reference material and must not be imported from this monorepo.

**Section sources**
- [README.md:31-71](file://README.md#L31-L71)
- [package.json:1-30](file://package.json#L1-L30)

## Core Components

### API Server
The API server is the long-running backend process. Its composition root validates environment configuration, creates a PostgreSQL connection pool, runs schema migrations, wires domain ports, optionally seeds development data, and starts the HTTP listener.

Key responsibilities:
- Environment validation for `DATABASE_URL`, `PORT`, `HOST`, and optional realtime signing secret.
- Database migration before listening.
- Port-based wiring of invitation, workspace, session, lane event, comment, presence, and memory surfaces.
- Graceful shutdown closing both the HTTP server and the database pool.
- Loopback-only default binding to avoid exposing credential-handling routes across the network.

Startup order is explicit:
1. Validate required environment variables.
2. Create the PostgreSQL pool.
3. Apply database migrations.
4. Build Postgres-backed ports.
5. Optionally build account ports and seed development data.
6. Compose the API server with its port groups.
7. Start the HTTP listener.
8. Return a stopped URL and an idempotent close function.

Error handling deliberately avoids echoing secrets: missing configuration errors name the variable but not its value, and startup failures log error names rather than connection strings.

```mermaid
flowchart TD
    Start(["Process start"]) --> Validate["Validate DATABASE_URL, PORT, HOST, realtime secret"]
    Validate --> Pool["Create PostgreSQL connection pool"]
    Pool --> Migrate["Apply database migrations"]
    Migrate --> Ports["Create Postgres-backed ports"]
    Ports --> AccountPorts{"Account ports available?"}
    AccountPorts -->|Yes| Seed["Optional development seed"]
    AccountPorts -->|No| Seed
    Seed --> Compose["Compose API server with port groups"]
    Compose --> Listen["Start HTTP listener on bound host/port"]
    Listen --> Ready(["StartedApi with url and close"])
    Seed --> Error{"Startup failed?"}
    Migrate --> Error
    Compose --> Error
    Listen --> Error
    Error --> ClosePool["Close database pool"]
    ClosePool --> Throw(["Throw startup error"])
```

**Diagram sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

### Local Agent Bridge
The local agent bridge is a short-lived Node.js process that exposes a Unix socket interface for workspace listing, Git status/identity/diff, worktree management, snapshot creation/apply, and interactive agent process lifecycle. It is designed for process isolation: the editor extension and API server do not execute arbitrary commands directly on the user’s machine — they send validated requests to the bridge, which owns the process tree and filesystem access.

Startup responsibilities:
- Parse command-line arguments for socket path, session directory, and workspace roots.
- Assert that the session directory is real, owned by the current user, and not a symlink.
- Ensure the socket lives inside the private session directory after resolving real paths.
- Detect whether another bridge is already listening on the socket path.
- Create the bridge server with a random per-session token.
- Write the session file only after the socket is bound.
- Clean up the session file and socket on shutdown signals.

Security properties:
- Session directory defaults to a per-user temporary directory with mode `0700`.
- The socket is confined to that directory.
- A live bridge cannot be taken over by another process starting at the same path.
- Startup errors are printed without leaking filesystem paths.

```mermaid
sequenceDiagram
    participant Caller as "Extension or external caller"
    participant BridgeMain as "Bridge main"
    participant FS as "Filesystem"
    participant Socket as "Unix socket server"
    participant Registry as "Workspace registry"
    participant Server as "Bridge server"

    Caller->>BridgeMain: "--socket <path> --workspace <root>"
    BridgeMain->>FS: Validate and create session directory
    BridgeMain->>Registry: Create workspace registry
    BridgeMain->>Server: Create bridge server with token
    BridgeMain->>Socket: Bind socket path
    Socket-->>BridgeMain: Listening
    BridgeMain->>FS: Write session file
    BridgeMain-->>Caller: Print session file path
```

**Diagram sources**
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)

**Section sources**
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)

### VS Code Desktop Extension
The desktop extension is the first-party VS Code extension providing the CodeHaven view container, shell, Mission Control panel, context preview, and lane controls. It does not activate eagerly; activation sets up configuration, optional API client wiring, a VS Code host, and the shell controller.

It communicates through two channels:
- HTTP REST to the API server for authentication, workspace/session/lane control, and collaborative state.
- Unix socket IPC to the local agent bridge for process and Git operations.

Configuration options exposed by the extension manifest include:
- `codehaven.bridge.sessionFilePath`: path to the local bridge session file.
- `codehaven.api.baseUrl`: base URL for the API server; empty means no server connection.
- `codehaven.provider`: selected agent provider (`opencode`, `codex`, `claude-code`).

The extension also declares capabilities for untrusted workspaces and restricts the bridge session file setting so unsafe values cannot be used in restricted contexts.

```mermaid
sequenceDiagram
    participant VSCode as "VS Code Extension Host"
    participant Extension as "Extension entry point"
    participant Shell as "Shell controller"
    participant API as "API client"
    participant BridgeClient as "Bridge client"
    participant Bridge as "Local agent bridge"

    VSCode->>Extension: activate(context)
    Extension->>Extension: Read configuration
    Extension->>API: Create client when baseUrl is set
    Extension->>Shell: Activate shell with connect callback
    Shell->>BridgeClient: connectBridge(sessionFilePath)
    BridgeClient->>Bridge: Connect via Unix socket
    Bridge-->>BridgeClient: Handshake + session info
    BridgeClient-->>Shell: Connected transport
```

**Diagram sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

**Section sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

## Architecture Overview
The system uses three separate processes with clear security boundaries:

| Boundary | Direction | Protocol | Purpose |
|---|---|---|---|
| Client → API server | Inbound HTTP | REST JSON | Accounts, invitations, workspaces, collaboration, lanes, memory, presence, audit, realtime tickets |
| Extension → Bridge | Outbound IPC | Unix socket frame protocol | Workspace list, Git operations, process lifecycle, agent interaction |
| Extension ↔ API server | Outbound HTTP | REST JSON | Sign-in, session/lane control, mission control state |
| Extension → Bridge | Outbound IPC | Unix socket frame protocol | Snapshot creation/apply, worktree provisioning, agent launch/write/stop |

```mermaid
graph TB
    User["User"]
    VSCode["VS Code Editor"]
    Extension["Desktop Extension"]
    API["API Server"]
    DB["PostgreSQL"]
    Bridge["Local Agent Bridge"]
    Git["Git Worktrees & Snapshots"]
    Provider["Agent Provider Process"]

    User --> VSCode
    VSCode --> Extension
    Extension --> API
    API --> DB
    Extension --> Bridge
    Bridge --> Git
    Bridge --> Provider
```

**Diagram sources**
- [README.md:72-96](file://README.md#L72-L96)
- [apps/api/src/server.ts:1-200](file://apps/api/src/server.ts#L1-L200)
- [packages/contracts/src/bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [apps/local-agent-bridge/src/server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

The architecture intentionally keeps repository source, prompts, transcripts, and provider credentials out of the backend. The API server coordinates durable state; Git carries code changes; the bridge isolates local execution.

**Section sources**
- [README.md:1-20](file://README.md#L1-L20)
- [apps/api/src/server.ts:1-200](file://apps/api/src/server.ts#L1-L200)

## Detailed Component Analysis

### Composition Root Pattern in the API Server
The API server’s `main.ts` implements a composition root: it decides which services exist, wires them together, and owns their lifecycle. It is not a route table. Routes import domain services built from ports; the composition root chooses whether those ports are backed by Postgres, identity stores, email delivery, audit logs, and membership writes.

Important design rules visible in the composition root:
- Required configuration fails fast before any service is started.
- The database pool is created centrally and closed on every failure path.
- Development seeding is opt-in and refused in production.
- Optional features such as account ports and realtime signing are omitted when unavailable, causing corresponding routes to answer `unsupported` rather than half-work.
- The returned URL reflects the actual bound host and port, not the configured one.

```mermaid
classDiagram
    class CompositionRoot {
        +startApi(env) StartedApi
        +required(env, name) string
        +portOf(env) number
        +hostOf(env) string
        +realtimeSecretOf(env) object
        +seedIfAsked(env, ports) void
        -main() void
    }

    class StartedApi {
        +url string
        +close() Promise~void~
    }

    class MissingConfigurationError {
        +variable string
    }

    CompositionRoot --> StartedApi : "returns"
    CompositionRoot --> MissingConfigurationError : "throws"
```

**Diagram sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

### Contract-First Cross-Process Communication
All cross-process payloads use Zod schemas in `@codehaven/contracts` as the single source of truth. Both sides validate incoming messages against the same schema definitions, so type safety extends beyond compile time into runtime wire validation.

The contracts package exports:
- Shared TypeScript types for bridges, Git, coordination, memory, events, errors, capabilities, comments, IDs, logging, and more.
- Zod validators for every payload and result shape.
- Constants such as protocol version, maximum message size, workspace limits, and environment allowlists.

For the bridge protocol specifically:
- Commands are enumerated rather than free-form strings.
- Frame sizes are bounded by `BRIDGE_MAX_MESSAGE_BYTES`.
- Launch environments are explicitly allowlisted and capped.
- Protocol versions are negotiated during handshake.
- Errors are wrapped in a contract-defined envelope.

```mermaid
flowchart TD
    Request["Request payload"] --> Validate["Validate against Zod schema"]
    Validate --> Valid{"Valid?"}
    Valid -->|No| Reject["Return invalid_request / unsupported / internal error"]
    Valid -->|Yes| Dispatch["Dispatch to handler"]
    Dispatch --> Result["Build response"]
    Result --> Serialize["Serialize response"]
    Serialize --> ValidateResponse["Validate response shape"]
    ValidateResponse --> Response["Send frame"]
```

**Diagram sources**
- [packages/contracts/src/index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)
- [packages/contracts/src/bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [apps/local-agent-bridge/src/server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

**Section sources**
- [packages/contracts/src/index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)
- [packages/contracts/src/bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

### Bridge Server Command Routing
The bridge server receives framed requests, authenticates the session token, dispatches commands, and returns typed results. Commands include workspace listing, process launch/stop, Git status/identity/diff, worktree create/list/remove, snapshot create/apply, and agent lifecycle operations.

Errors from Git and snapshot operations are mapped into contract-compatible envelopes with stable codes and human-readable messages.

```mermaid
sequenceDiagram
    participant Client as "Extension bridge client"
    participant BridgeServer as "Bridge server"
    participant Auth as "Token auth"
    participant Handlers as "Command handlers"
    participant GitOps as "Git/worktree/snapshot managers"
    participant Processes as "Process registry"

    Client->>BridgeServer: Framed request
    BridgeServer->>Auth: Verify session token
    Auth-->>BridgeServer: Authorized
    BridgeServer->>Handlers: Dispatch command
    alt Git operation
        Handlers->>GitOps: Execute git/worktree/snapshot
        GitOps-->>Handlers: Result or domain error
    else Process operation
        Handlers->>Processes: Spawn/stop process
        Processes-->>Handlers: PID or status
    end
    Handlers-->>BridgeServer: Typed result
    BridgeServer-->>Client: Framed response
```

**Diagram sources**
- [apps/local-agent-bridge/src/server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [packages/contracts/src/bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

**Section sources**
- [apps/local-agent-bridge/src/server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

### Extension Bridge Client
The extension’s bridge client reads the session file, checks protocol compatibility, connects to the Unix socket, performs a handshake, and exposes methods for workspace listing, Git operations, snapshot operations, worktree management, and agent lifecycle.

It converts contract validation failures into structured `BridgeError` values, separating client input problems from internal protocol violations.

```mermaid
flowchart TD
    Start(["Connect bridge"]) --> ReadSession["Read session file"]
    ReadSession --> CheckVersion{"Protocol version supported?"}
    CheckVersion -->|No| Unsupported["Return unsupported error"]
    CheckVersion -->|Yes| ParseSession["Parse session with Zod"]
    ParseSession --> Connect["Open Unix socket"]
    Connect --> Timeout{"Connected within timeout?"}
    Timeout -->|No| TimeoutError["Return internal timeout error"]
    Timeout -->|Yes| Handshake["Perform handshake"]
    Handshake --> Ready(["BridgeClient instance"])
```

**Diagram sources**
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

**Section sources**
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

### Configuration Options

| Component | Option | Default | Behavior |
|---|---|---:|---|
| API server | `DATABASE_URL` | None | Required; startup fails if absent or blank |
| API server | `PORT` | `8080` | Acceptable integer between `0` and `65535`; `0` selects a free port |
| API server | `HOST` | `127.0.0.1` | Defaults to loopback; wildcard binding is intentional and requires explicit configuration |
| API server | `CODEHAVEN_REALTIME_SECRET` | Absent | Enables realtime ticket signing; absent disables the feature safely |
| API server | `CODEHAVEN_DEV_SEED` | Off | Opt-in development seeding; refused in production |
| API server | `CODEHAVEN_DEV_SEED_PASSWORD` | None | Required when dev seed is enabled |
| API server | `CODEHAVEN_DEV_SEED_BASE_COMMIT` | Optional | Placeholder commit allowed; may refuse at first lane |
| Bridge | `--socket` | Required | Absolute or relative Unix socket path |
| Bridge | `--session-dir` | Per-user temp directory | Private directory for session file and socket |
| Bridge | `--workspace` | Required (one or more) | Workspace roots managed by the bridge |
| Extension | `codehaven.bridge.sessionFilePath` | Empty | Uses default per-user session file path when empty |
| Extension | `codehaven.api.baseUrl` | Empty | Disables sign-in when empty |
| Extension | `codehaven.provider` | `opencode` | Selected agent provider; must match installed adapter surface |

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Startup Sequences

#### API Server Startup Sequence
1. Parse environment.
2. Require `DATABASE_URL`.
3. Resolve `PORT` and `HOST`.
4. Create PostgreSQL pool.
5. Run migrations.
6. Build Postgres-backed ports.
7. Optionally build account ports and seed development data.
8. Compose API server with all port groups.
9. Start HTTP listener.
10. Return started API handle.
11. On signal, close HTTP connections and database pool.

#### Bridge Startup Sequence
1. Parse CLI arguments.
2. Resolve session directory and socket path.
3. Assert session directory ownership and safety.
4. Confirm socket is inside the resolved session directory.
5. Create workspace registry.
6. Generate random session token.
7. Create bridge server.
8. Bind Unix socket.
9. Write session file.
10. Exit cleanly on `SIGINT`/`SIGTERM`.

#### Extension Activation Sequence
1. Load VS Code configuration.
2. Determine session file path.
3. Select provider ID.
4. Optionally create API client from `baseUrl`.
5. Create VS Code host.
6. Activate shell with connect callback.
7. Subscribe shell and host to extension context disposal.

```mermaid
stateDiagram-v2
    [*] --> Starting
    Starting --> Configured : "Environment valid"
    Starting --> Failed : "Missing configuration"
    Configured --> Migrating : "Database ready"
    Migrating --> Listening : "Schema applied"
    Migrating --> Failed : "Migration error"
    Listening --> Running : "Socket or HTTP bound"
    Running --> ShuttingDown : "Signal received"
    ShuttingDown --> Closed : "Resources released"
    Failed --> [*]
    Closed --> [*]
```

**Diagram sources**
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [apps/local-agent-bridge/src/main.ts:1-276](file://apps/local-agent-bridge/src/main.ts#L1-L276)
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

**Section sources**
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [apps/local-agent-bridge/src/main.ts:1-276](file://apps/local-agent-bridge/src/main.ts#L1-L276)
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Security Boundaries and Process Isolation
The platform separates trust and capability across three layers:

| Boundary | Protected Resource | Defense |
|---|---|---|
| API server | Database, credentials, collaboration state | HTTP authorization, loopback default, explicit host configuration, route-level authorization |
| Bridge | Local filesystem, Git worktrees, child processes | Unix socket confinement, session directory ownership, allowlisted launch environment, command enumeration |
| Extension | User interface and local discovery | VS Code extension host, configuration validation, session file parsing, protocol version check |

Critical security decisions:
- The API server binds to loopback by default because some routes skip authorization next to credential endpoints.
- The bridge rejects symbolic-link session directories and verifies ownership.
- The bridge refuses sockets outside the private session directory even after resolving real paths.
- The bridge prevents takeover by probing whether another process is already listening.
- Launch environments are explicitly allowlisted; sensitive variables like `GIT_*` are excluded.
- The bridge protocol caps message size, workspace count, workspace root length, environment variable count, and total environment size.
- Contract validation treats malformed responses as internal failures, protecting callers from unexpected bridge output.

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [packages/contracts/src/bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

### Inter-Component Dependencies
The dependency direction is deliberate:

- `apps/api` depends on shared domain packages and `@codehaven/contracts` for cross-process types.
- `apps/local-agent-bridge` depends only on `@codehaven/contracts` and local command implementations.
- `apps/desktop-extension` depends on multiple shared packages plus both the API and bridge clients.
- No application imports from the vendored `vscode/` tree.
- The bridge does not depend on the API server, preserving its role as a local executor.
- The API server does not depend on the bridge, keeping backend state separate from local process execution.

```mermaid
graph LR
    Contracts["contracts"]
    API["api"]
    Bridge["local-agent-bridge"]
    Extension["desktop-extension"]

    API --> Contracts
    Bridge --> Contracts
    Extension --> Contracts
    Extension --> API
    Extension --> Bridge
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/local-agent-bridge/package.json:1-9](file://apps/local-agent-bridge/package.json#L1-L9)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/local-agent-bridge/package.json:1-9](file://apps/local-agent-bridge/package.json#L1-L9)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)

## Dependency Analysis
The runtime dependencies map closely to the architectural roles:

| Dependency | Used By | Role |
|---|---|---|
| `@codehaven/contracts` | API server, bridge, extension | Schema and type authority |
| `pg` | API server | PostgreSQL driver |
| `@codehaven/collaboration-domain` | API server | Authorization and coordination logic |
| `@codehaven/memory-core` | Extension | Workspace state collection for context preview |
| `@codehaven/context-core` | Extension | Context preview and session-start models |
| `@codehaven/index-core` | Extension | Local search index |
| `@codehaven/agent-core` | Extension | Adapter contract and provider integration |
| `@codehaven/db` | API server | Migrations and SQL helpers |

The contracts package centralizes protocol evolution. Adding a new bridge command or API payload should begin with a schema change in `@codehaven/contracts`, followed by consumers updating their validation and routing.

**Section sources**
- [packages/contracts/src/index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)
- [apps/api/src/server.ts:1-200](file://apps/api/src/server.ts#L1-L200)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

## Performance Considerations
- The API server reuses a single PostgreSQL connection pool across all ports to avoid duplicate handles and inconsistent reads.
- The bridge serializes per-frame payloads through bounded schemas and message-size limits, preventing oversized IPC frames.
- The extension bridge client uses a configurable timeout for connection, handshake, and requests to avoid indefinite hangs.
- The API server closes all open HTTP connections during shutdown to prevent keep-alive sockets from delaying process exit.
- The bridge writes the session file only after the socket is bound, ensuring clients do not discover a path without a live server.
- The API server reads back the bound address instead of restating it, avoiding false claims about who can reach the server.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### API Server Fails to Start
Likely causes:
- Missing `DATABASE_URL`.
- Unparseable `PORT`.
- Migration failure.
- Identity or seed configuration refusal.
- Listener bind failure.

What to inspect:
- Startup error message names the missing variable rather than printing credentials.
- Database pool is closed on early failure paths.
- Production refuses development seeding regardless of flags.
- The final error handler prints error name and message, never the full connection string.

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

### Bridge Cannot Start
Likely causes:
- Missing or invalid CLI arguments.
- Session directory is a symlink, not owned by the current user, or not a directory.
- Socket path is not inside the resolved session directory.
- Another bridge is already listening.
- Workspace roots are unusable.

What to inspect:
- The bridge prints a user-friendly startup message and logs the error class separately.
- It cleans up the session file and socket only when appropriate, avoiding removal of a live bridge’s socket.

**Section sources**
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)

### Extension Cannot Connect to Bridge
Likely causes:
- Session file not found.
- Invalid JSON in session file.
- Unsupported bridge protocol version.
- Socket connection timeout.
- Bridge sent a response that does not match the contract.

What to inspect:
- The client distinguishes `not_found`, `internal`, `unsupported`, and contract validation failures.
- Protocol version is checked before contract parsing so older session files are treated as unsupported rather than malformed.

**Section sources**
- [apps/desktop-extension/src/bridge-client/client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

### Windows-Specific Test Failures
The README documents that 39 tests fail on Windows because the bridge binds a Unix domain socket and asserts POSIX file modes. These failures are expected and should not be masked by weakening tests.

**Section sources**
- [README.md:47-69](file://README.md#L47-L69)

## Conclusion
CodeHaven’s core platform is composed of three isolated runtime applications sharing a single contract layer. The API server owns durable state and collaborator coordination; the bridge owns local process and Git execution; the extension owns the user experience and orchestrates both. The composition root pattern ensures that required configuration, database readiness, and service wiring are decided in one place, while Zod schemas provide a strict, testable contract for cross-process communication.

The design favors safety over convenience: loopback-only defaults, explicit opt-in features, allowlisted launch environments, bounded IPC frames, and contract validation protect users and repositories even when components disagree about versions or payloads.

[No sources needed since this section summarizes without analyzing specific files]