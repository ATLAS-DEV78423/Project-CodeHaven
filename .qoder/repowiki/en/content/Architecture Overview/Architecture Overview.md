# Architecture Overview

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [apps/api/package.json](file://apps/api/package.json)
- [apps/local-agent-bridge/package.json](file://apps/local-agent-bridge/package.json)
- [apps/desktop-extension/package.json](file://apps/desktop-extension/package.json)
- [apps/api/src/main.ts](file://apps/api/src/main.ts)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
- [apps/local-agent-bridge/src/server.ts](file://apps/local-agent-bridge/src/server.ts)
- [apps/local-agent-bridge/src/session-file.ts](file://apps/local-agent-bridge/src/session-file.ts)
- [apps/desktop-extension/src/extension.ts](file://apps/desktop-extension/src/extension.ts)
- [packages/contracts/package.json](file://packages/contracts/package.json)
- [packages/contracts/src/index.ts](file://packages/contracts/src/index.ts)
- [packages/collaboration-domain/package.json](file://packages/collaboration-domain/package.json)
- [packages/collaboration-domain/src/engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [docs/architecture/data-flow.md](file://docs/architecture/data-flow.md)
- [docs/architecture/product-boundary.md](file://docs/architecture/product-boundary.md)
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md)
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
CodeHaven is a VS Code-derived desktop IDE where people and their locally run coding agents collaborate in shared, Git-backed sessions. The system’s most important design property is privacy: repository source code, prompts, transcripts, shell output, and provider credentials stay on the user’s machine. The backend coordinates workspace membership, sessions, plans, comments, activity, snapshots, memory coordination metadata, presence, and durable events — but it does not receive the sensitive data itself. Source moves through Git between the desktop and the user-selected Git host; coordination moves through durable events.

The repository is a TypeScript monorepo organized as apps plus pure domain packages. At the time of this snapshot, CP1 (workspace toolchain, bridge handshake, extension shell, and local IPC) is implemented, while identity, workspaces, collaboration state, persistence, agent adapters, and Git transport are largely designed and represented by pure packages and architecture documents rather than a fully integrated product loop.

**Section sources**
- [README.md:1-20](file://README.md#L1-L20)
- [docs/architecture/product-boundary.md:1-30](file://docs/architecture/product-boundary.md#L1-L30)
- [docs/architecture/data-flow.md:1-20](file://docs/architecture/data-flow.md#L1-L20)

## Project Structure
The repository separates runtime applications from reusable domain packages:

| Area | Responsibility |
|---|---|
| `apps/api` | Backend HTTP server, authentication, authorization, rate limiting, audit logging, lane events, collaboration routes, PostgreSQL adapter wiring, and development seeding. |
| `apps/local-agent-bridge` | Local Unix socket process that launches agent processes, manages Git worktrees, creates snapshots, applies changes, and exposes workspace-scoped commands to the extension. |
| `apps/desktop-extension` | First-party VS Code extension providing shell views, Mission Control, context preview, bridge connection, API client, and lane orchestration. |
| `packages/contracts` | Zod schemas and shared types for every cross-process wire contract. |
| `packages/collaboration-domain` | Pure coordination engine for intents, claims, handoffs, checkpoints, approvals, and deterministic event replay. |
| `packages/memory-core` | Memory event projection, replay, anchor freshness, conflict sets, and graph projection. |
| `packages/context-core` | Context selection, preview model, memory context, and agent-start prompt package construction. |
| `packages/index-core` | Local scanning, chunking, FTS5 indexing, and retrieval. |
| `packages/agent-core` | Adapter contract and deterministic fake provider for OpenCode, Codex, and Claude Code. |
| `packages/db` | Migrations and SQL helpers for PostgreSQL. |

```mermaid
graph TB
    subgraph "Desktop"
        Extension["VS Code Desktop Extension"]
        Bridge["Local Agent Bridge"]
        Index["Local SQLite Index"]
        Git["Local Git Worktree"]
    end

    subgraph "Platform"
        Api["REST API Server"]
        Domain["Collaboration Domain Engine"]
        Database["PostgreSQL"]
        Realtime["Realtime Channel"]
    end

    Extension --> Bridge
    Extension --> Api
    Bridge --> Git
    Extension --> Index
    Api --> Domain
    Api --> Database
    Api --> Realtime
```

**Diagram sources**
- [apps/desktop-extension/package.json:1-30](file://apps/desktop-extension/package.json#L1-L30)
- [apps/local-agent-bridge/package.json:1-9](file://apps/local-agent-bridge/package.json#L1-L9)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [docs/architecture/data-flow.md:15-35](file://docs/architecture/data-flow.md#L15-L35)

**Section sources**
- [README.md:62-90](file://README.md#L62-L90)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/local-agent-bridge/package.json:1-9](file://apps/local-agent-bridge/package.json#L1-L9)
- [apps/desktop-extension/package.json:1-30](file://apps/desktop-extension/package.json#L1-L30)

## Core Components
The system has four runtime components and several pure packages:

1. **VS Code Desktop Extension:** Activates without launching anything. It registers commands such as connecting or disconnecting the bridge, signing in, opening Mission Control or context preview, toggling context exclusions, and starting a lane. It connects to the local bridge over a per-user session file and optionally connects to the API when an API base URL is configured.
2. **Local Agent Bridge:** A separate Node process bound to a Unix socket. It authenticates the extension via a per-run token, lists workspaces, launches approved agent processes with explicit allowlisted environment variables, tracks running processes, and executes Git operations against managed worktrees and snapshots.
3. **REST API Server:** A Node.js HTTP server composed from ports. It binds to loopback by default, requires `DATABASE_URL`, applies migrations, wires authentication, authorization, rate limiting, audit logging, lane events, and collaboration services, then listens.
4. **PostgreSQL Database:** The durable store for workspace, session, plan, comment, memory coordination, activity, snapshot metadata, and append-only events. Row-Level Security is part of the architectural design for tenant isolation.

Pure domain packages sit at the center: they own business rules, schema contracts, and deterministic state machines without I/O. Infrastructure adapters live around the perimeter in `apps/api/src/adapters`, `apps/local-agent-bridge/src/commands`, and the database layer.

**Section sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/local-agent-bridge/src/server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [docs/architecture/data-flow.md:36-90](file://docs/architecture/data-flow.md#L36-L90)

## Architecture Overview
The architecture follows a hexagonal pattern:

- **Domain core:** `collaboration-domain`, `memory-core`, `context-core`, and `agent-core` define pure behavior: coordination semantics, memory projections, context assembly, and agent adapter contracts.
- **Contracts layer:** `packages/contracts` publishes Zod schemas and shared types used by both sides of every boundary.
- **Application adapters:** `apps/api` adapts HTTP routes, authentication, authorization, rate limits, audit logs, and PostgreSQL persistence to domain services.
- **Infrastructure adapters:** Git commands, process spawning, Unix sockets, PostgreSQL pools, and email delivery are isolated behind concrete implementations.

```mermaid
graph TB
    Contracts["@codehaven/contracts<br/>Zod schemas and shared types"]
    CollaborationDomain["@codehaven/collaboration-domain<br/>Intents, claims, handoffs, replay"]
    MemoryCore["@codehaven/memory-core<br/>Projection, freshness, conflicts"]
    ContextCore["@codehaven/context-core<br/>Preview, manifest, prompt package"]
    AgentCore["@codehaven/agent-core<br/>Adapter contract, providers"]

    DesktopExtension["apps/desktop-extension<br/>VS Code extension"]
    Bridge["apps/local-agent-bridge<br/>Unix socket bridge"]
    Api["apps/api<br/>HTTP server + services"]
    Db["packages/db<br/>Migrations + SQL helpers"]
    Postgres["PostgreSQL"]

    DesktopExtension --> Contracts
    Bridge --> Contracts
    Api --> Contracts
    Api --> CollaborationDomain
    Api --> MemoryCore
    Api --> ContextCore
    Api --> AgentCore
    Api --> Db
    Api --> Postgres
    DesktopExtension --> Bridge
    DesktopExtension --> Api
```

**Diagram sources**
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [packages/collaboration-domain/package.json:1-13](file://packages/collaboration-domain/package.json#L1-L13)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/desktop-extension/package.json:120-153](file://apps/desktop-extension/package.json#L120-L153)

**Section sources**
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md:1-40](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L40)
- [docs/architecture/product-boundary.md:60-100](file://docs/architecture/product-boundary.md#L60-L100)

## Detailed Component Analysis

### System Context and Trust Boundaries
The desktop owns source code, prompts, transcripts, shell output, credentials, and index data. The platform owns collaboration metadata. The only normal network path from desktop to platform carries typed JSON metadata; source blobs travel directly between the desktop and the user-selected Git host.

```mermaid
flowchart TD
    Start(["User action"]) --> Editor["Editor command or file edit"]
    Editor --> BridgeConnect["Extension authenticates to local bridge"]
    BridgeConnect --> LaneStart["User starts agent lane"]
    LaneStart --> LocalAgent["Agent runs in local worktree"]
    LocalAgent --> GitHost["Git refs, commits, trees, and blobs"]
    LaneStart --> PlatformUpload["Platform receives metadata only"]
    PlatformUpload --> Postgres["PostgreSQL"]
    Postgres --> Realtime["Realtime channel"]
    Realtime --> Peer["Peer desktop"]
    Peer --> GitHost
    Peer --> Postgres
```

**Diagram sources**
- [docs/architecture/data-flow.md:15-35](file://docs/architecture/data-flow.md#L15-L35)
- [docs/architecture/data-flow.md:58-90](file://docs/architecture/data-flow.md#L58-L90)

The trust boundaries are intentionally strict:

| Boundary | What crosses | What must not cross |
|---|---|---|
| Extension ↔ local bridge | Workspace-scoped commands, launch requests, results | Unauthenticated clients, shell strings, launches outside trusted workspace |
| Bridge ↔ agent process | Explicit executable, argv array, cwd, declared environment, pid, exit code | Shell strings, inherited environment, arbitrary OS access beyond approval |
| Desktop ↔ Git host | Refs, commits, trees, blobs under user credentials | Platform-side credentials |
| Desktop ↔ platform | Typed workspace-scoped metadata | Repository source, prompts, transcripts, credentials, shell output |
| Platform ↔ PostgreSQL | Durable team state | Secrets or unvalidated payloads |
| Platform ↔ realtime | Presence, active file, transient agent state | Durable authority records |

**Section sources**
- [docs/architecture/data-flow.md:36-90](file://docs/architecture/data-flow.md#L36-L90)
- [docs/architecture/product-boundary.md:30-80](file://docs/architecture/product-boundary.md#L30-L80)

### Hexagonal Domain Packages
The pure domain packages have no I/O dependencies. They depend only on `@codehaven/contracts`, which depends on Zod. This makes them testable, deterministic, and replaceable regardless of whether the backend is hosted on Supabase, a custom Node service, or another managed platform.

```mermaid
classDiagram
    class Contracts {
        +zod Schemas
        +shared Types
        +LaneEventTypes
        +MemoryEventTypes
        +CoordinationTypes
        +BridgePayloads
    }

    class CollaborationDomain {
        +publishIntent(input) CoordinationResult
        +requestResources(input) CoordinationResult
        +approveClaim(claimId, laneId, approverId) CoordinationResult
        +publishHandoff(input) CoordinationResult
        +pauseLane(input) CoordinationResult
        +decideCheckpoint(input) CoordinationResult
        +applyEvents(events) CoordinationResult
        +snapshot() CoordinationSnapshot
        +eventsAfter(sequence) readonly Event[]
    }

    class MemoryCore {
        +replay(events) Projection
        +freshness(anchors) FreshnessResult
        +conflicts() ConflictSet
        +graph() EntitiesAndEdges
    }

    class ContextCore {
        +preview(context) PreviewModel
        +manifest(workspace) Manifest
        +buildPromptPackage(memory) PromptPackage
    }

    class AgentCore {
        +adapter Contract
        +fakeProvider DeterministicFake
        +acp Client
        +opencode Client
        +codex Client
        +claude Client
    }

    CollaborationDomain --> Contracts : "uses"
    MemoryCore --> Contracts : "uses"
    ContextCore --> Contracts : "uses"
    AgentCore --> Contracts : "uses"
```

**Diagram sources**
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [packages/collaboration-domain/package.json:1-13](file://packages/collaboration-domain/package.json#L1-L13)
- [packages/contracts/src/index.ts:1-120](file://packages/contracts/src/index.ts#L1-L120)
- [packages/collaboration-domain/src/engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)

The collaboration engine models intents, resource claims, FIFO waiting, approvals, handoffs, pauses, checkpoints, decisions, and ordered event replay. Its `applyEvents` method consumes a durable event stream and produces a deterministic snapshot. Authorization at the mutation boundary validates actor identity and lane ownership; broader workspace membership, roles, and human decision authorization belong to application-layer concerns.

**Section sources**
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md:1-40](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L40)
- [packages/collaboration-domain/src/engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)

### VS Code Desktop Extension
The extension entry point reads configuration for the bridge session file path, the selected agent provider, and the optional API base URL. Activation is intentionally lazy: it builds a VS Code host, activates the shell, and connects to the bridge only when requested. When an API base URL is configured, it also creates an API client for sign-in and collaboration features.

Key responsibilities:
- Default per-user bridge session directory using the OS username.
- Provider selection from the extension manifest enum.
- Graceful handling of missing or malformed API configuration.
- Lifecycle management of the shell controller and VS Code host.

```mermaid
sequenceDiagram
    participant VSCode as "VS Code Host"
    participant Extension as "Extension Entry Point"
    participant Shell as "Shell Controller"
    participant BridgeClient as "Bridge Client"
    participant ApiClient as "API Client"

    VSCode->>Extension: activate(context)
    Extension->>Extension: read bridge, provider, api settings
    Extension->>Shell: activateShell(host, options)
    alt API base URL configured
        Extension->>ApiClient: createApiClient(baseUrl)
    end
    VSCode->>Extension: user triggers connect bridge
    Extension->>BridgeClient: connectBridge(sessionFilePath)
    BridgeClient-->>Extension: bridge connected
```

**Diagram sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/package.json:1-120](file://apps/desktop-extension/package.json#L1-L120)

**Section sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/package.json:1-120](file://apps/desktop-extension/package.json#L1-L120)

### Local Agent Bridge
The bridge is a separate process that exposes a Unix socket interface to the extension. It uses Zod schemas from `@codehaven/contracts` to validate every incoming request and outgoing result. Each message is bounded by `BRIDGE_MAX_MESSAGE_BYTES`, and the handshake authenticates the extension before exposing workspace-scoped commands.

Important behaviors:
- Session file permissions enforce owner-only access: directory mode `0700`, file mode `0600`.
- Process launch uses an explicit allowlist of environment variables rather than inheriting the parent environment.
- Git commands return structured error codes for dirty repositories, stale bases, unsafe paths, missing objects, and recovery-required states.
- Running agents are tracked in a process registry so they can be stopped when the bridge shuts down.

```mermaid
sequenceDiagram
    participant Extension as "Desktop Extension"
    participant BridgeServer as "Bridge Server"
    participant SessionFile as "Session File"
    participant Auth as "Auth Token Check"
    participant Commands as "Git / Snapshot / Worktree Commands"
    participant Registry as "Process Registry"

    Extension->>BridgeServer: TCP connection to Unix socket
    BridgeServer->>SessionFile: read session.json
    Extension->>BridgeServer: handshake(token, protocol version)
    BridgeServer->>Auth: tokensMatch(token)
    Auth-->>BridgeServer: authenticated
    BridgeServer-->>Extension: handshake result
    Extension->>BridgeServer: processLaunch(approved command, cwd, env)
    BridgeServer->>Registry: spawn and track process
    Registry-->>BridgeServer: pid, stdout/stderr
    BridgeServer-->>Extension: process launch result
```

**Diagram sources**
- [apps/local-agent-bridge/src/server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [packages/contracts/src/index.ts:1-60](file://packages/contracts/src/index.ts#L1-L60)

**Section sources**
- [apps/local-agent-bridge/src/server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)

### REST API Server
The API composition root refuses to start without `DATABASE_URL`, binds to loopback by default, applies migrations, creates a PostgreSQL pool, wires port factories, seeds development data when explicitly enabled, and starts the HTTP server. Missing configuration is treated as startup failure, not degraded mode.

Security-relevant defaults:
- Default host is `127.0.0.1`.
- Default port is `8080`.
- Realtime secret is absent unless explicitly provided.
- Development seed is disabled in production even if the flag is set.
- Configuration errors carry variable names, never values.

```mermaid
flowchart TD
    Env["Environment Variables"] --> Validate["Validate Required Configuration"]
    Validate --> Valid{"Configuration Valid?"}
    Valid -->|No| Fail["Startup Failure"]
    Valid -->|Yes| Migrate["Apply Database Migrations"]
    Migrate --> Pool["Create PostgreSQL Pool"]
    Pool --> Ports["Wire Port Factories"]
    Ports --> Seed["Seed Development Data<br/>Only if Enabled"]
    Seed --> Server["Create HTTP Server"]
    Server --> Listen["Listen on Loopback"]
```

**Diagram sources**
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [apps/api/src/main.ts:60-120](file://apps/api/src/main.ts#L60-L120)
- [apps/api/src/main.ts:120-200](file://apps/api/src/main.ts#L120-L200)

**Section sources**
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [apps/api/src/main.ts:60-120](file://apps/api/src/main.ts#L60-L120)
- [apps/api/src/main.ts:120-200](file://apps/api/src/main.ts#L120-L200)

### Event-Sourced Collaboration Model
The event-sourced model treats durable events as the single source of truth. The collaboration domain defines coordination events such as intents, claims, handoffs, checkpoints, and decisions. The engine applies these events in order, rejects gaps or out-of-order events, and rebuilds state deterministically from the event log.

```mermaid
flowchart TD
    Start(["Mutation Request"]) --> Authorize["Pre-authorized Actor and Lane Ownership"]
    Authorize --> Enrich["Enrich with Actor, Lane, Timestamp, Sequence"]
    Enrich --> Validate["Validate Against Zod Schema"]
    Validate --> Apply["Apply to Pure Domain Engine"]
    Apply --> Decision{"Decision"}
    Decision -->|Granted| Emit["Emit Event(s)"]
    Decision -->|Waiting| Queue["Queue Waiting Request"]
    Decision -->|Rejected| Reject["Return Rejection With Code"]
    Emit --> Persist["Persist Durable Events"]
    Persist --> Replay["Replay Into Projection"]
    Replay --> Broadcast["Broadcast Over Realtime"]
    Broadcast --> Clients["Desktop Clients Update UI"]
```

**Diagram sources**
- [packages/contracts/src/index.ts:120-200](file://packages/contracts/src/index.ts#L120-L200)
- [packages/collaboration-domain/src/engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)

The event envelope includes a schema version, event type, cursor, and payload size/key limits. Lane events and memory events are separate vocabularies, and the current architecture acknowledges that they have not yet been reconciled into one unified event bus.

**Section sources**
- [packages/contracts/src/index.ts:120-200](file://packages/contracts/src/index.ts#L120-L200)
- [packages/collaboration-domain/src/engine.ts:1-80](file://packages/collaboration-domain/src/engine.ts#L1-L80)
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md:60-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L60-L102)

### Cross-Cutting Concerns

#### Authentication
- **Extension-to-bridge:** Per-run token validated from the bridge’s session file. The session file is created with restrictive filesystem permissions.
- **Desktop-to-platform:** Device tokens and workspace-scoped authorization are part of the roadmap design. The API server composes authentication middleware and token services.
- **Development seed:** Requires an explicit environment variable and password, and is refused in production.

**Section sources**
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [apps/api/src/main.ts:100-200](file://apps/api/src/main.ts#L100-L200)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

#### Authorization
Authorization is layered:
- The collaboration engine enforces syntactic actor validity and lane ownership.
- Application services handle workspace membership, roles, invitation acceptance, and resource-level authorization.
- PostgreSQL Row-Level Security is part of the architectural design for per-tenant isolation.

**Section sources**
- [packages/collaboration-domain/src/engine.ts:40-80](file://packages/collaboration-domain/src/engine.ts#L40-L80)
- [docs/architecture/product-boundary.md:80-130](file://docs/architecture/product-boundary.md#L80-L130)

#### Rate Limiting
The API composes a rate limiter, which protects endpoints from abuse and helps keep the backend responsive under load.

**Section sources**
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

#### Audit Logging
Audit recording is wired into the API composition root. Lane events, invitations, membership writes, and other audit-sensitive actions are recorded alongside their business outcome.

**Section sources**
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

### Technology Choices

| Choice | Rationale |
|---|---|
| TypeScript ESM with `nodenext` | Modern module resolution, strict typing, and consistent imports across the monorepo. |
| Zod schemas as wire contracts | Every cross-process payload is validated at boundaries; schemas act as both documentation and runtime checks. |
| PostgreSQL | Centralized durable store for workspace, session, plan, comment, memory coordination, activity, and snapshot metadata. |
| Row-Level Security | Tenant isolation at the database level complements application authorization. |
| Unix socket IPC | Fast, secure local communication between the extension and bridge, restricted by OS permissions. |
| Git as source movement mechanism | Source stays on the desktop and Git host; the platform never holds repository blobs by default. |

**Section sources**
- [README.md:38-60](file://README.md#L38-L60)
- [docs/architecture/product-boundary.md:80-130](file://docs/architecture/product-boundary.md#L80-L130)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)

## Dependency Analysis
The dependency graph favors stable contracts at the center and mutable infrastructure at the edges.

```mermaid
graph LR
    Contracts["@codehaven/contracts<br/>Zod schemas"]
    CollaborationDomain["@codehaven/collaboration-domain"]
    MemoryCore["@codehaven/memory-core"]
    ContextCore["@codehaven/context-core"]
    AgentCore["@codehaven/agent-core"]
    Api["@codehaven/api"]
    Bridge["@codehaven/local-agent-bridge"]
    Extension["desktop-extension"]

    Extension --> Contracts
    Extension --> CollaborationDomain
    Extension --> ContextCore
    Extension --> AgentCore
    Bridge --> Contracts
    Api --> Contracts
    Api --> CollaborationDomain
    Api --> MemoryCore
    Api --> ContextCore
    Api --> AgentCore
```

**Diagram sources**
- [apps/desktop-extension/package.json:120-153](file://apps/desktop-extension/package.json#L120-L153)
- [apps/local-agent-bridge/package.json:1-9](file://apps/local-agent-bridge/package.json#L1-L9)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)

There is no circular dependency among the main packages: contracts have no project dependencies, pure domain packages depend only on contracts, and apps depend on contracts and domain packages. The only coupling risk is drift between the event vocabularies used by coordination and memory systems until integration occurs.

**Section sources**
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md:60-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L60-L102)
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)

## Performance Considerations
- **Local-first execution:** Most heavy work—source editing, Git operations, indexing, memory projection, and prompt assembly—runs on the desktop. This avoids sending large payloads over the network.
- **Bounded IPC messages:** Bridge messages are limited to 64 KiB, reducing memory pressure and preventing oversized payloads from reaching the extension.
- **Deterministic replay:** Pure domain replay avoids nondeterminism and makes tests reproducible.
- **Database-driven durability:** Durable events and collaboration state are persisted, enabling recovery after reconnects or restarts.
- **Ephemeral presence:** Presence and transient agent state use TTL-based channels rather than persistent storage, keeping the durable record lean.
- **Scaling considerations:** The current topology is a monolith with one PostgreSQL instance. Horizontal scaling would require sharding workspaces or sessions, background job queues for Git operations and indexing, and possibly separating the realtime fan-out layer. Caching should not bypass authorization or Row-Level Security.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common operational issues and their likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| API fails to start | Missing `DATABASE_URL` | Set the required environment variable; do not rely on degraded mode. |
| API binds unexpectedly | Host configuration allows non-loopback binding | Keep `HOST` unset for loopback-only default; configure explicitly only when necessary. |
| Extension cannot reach bridge | Session file path or permissions incorrect | Use the per-user session directory with `0700` directory and `0600` file modes. |
| Bridge rejects launch | Command not inside the approved allowlist | Approve the exact executable, argv array, and cwd through the extension’s approval flow. |
| Git operation fails with stale base | Local branch moved past expected base | Refresh the worktree or rebase before retrying. |
| Tests fail on Windows | Unix socket and POSIX permission assertions | Run on Linux; the architecture intentionally assumes POSIX socket semantics. |
| Development seed does not run | Production environment or missing flags | Enable `CODEHAVEN_DEV_SEED=1` and provide `CODEHAVEN_DEV_SEED_PASSWORD`; it is blocked in production. |

**Section sources**
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [apps/local-agent-bridge/src/server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [README.md:30-60](file://README.md#L30-L60)

## Conclusion
CodeHaven’s architecture is deliberately privacy-preserving and event-oriented. The desktop owns sensitive data and performs local work; the platform owns durable coordination metadata and collaborator-visible state. Pure domain packages centralize business logic, Zod schemas serve as authoritative wire contracts, and PostgreSQL provides durable state with Row-Level Security intended for tenant isolation. The bridge isolates agent execution behind explicit approvals and Unix socket permissions.

At this stage, the repository contains substantial pure domain logic and infrastructure scaffolding, but the full end-to-end loop—including real agent lanes, Git transport, review, and apply—is still primarily designed. Future work should preserve the trust boundaries while integrating the pure domain packages with identity, persistence, agent adapters, and Git operations in the documented checkpoint order.

[No sources needed since this section summarizes without analyzing specific files]