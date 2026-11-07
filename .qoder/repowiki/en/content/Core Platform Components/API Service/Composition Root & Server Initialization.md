# Composition Root & Server Initialization

<cite>
**Referenced Files in This Document**   
- [main.ts](file://apps/api/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [postgres.ts](file://apps/api/src/adapters/postgres.ts)
- [migrate.ts](file://apps/api/src/migrate.ts)
- [package.json](file://apps/api/package.json)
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
This document explains how the API process starts, where configuration is validated, how the PostgreSQL pool and domain ports are composed, and how the HTTP server is bound and shut down. The focus is the composition root at `apps/api/src/main.ts`, which owns environment validation, database migration, service wiring, and process lifecycle.

The API is a Node.js application built with TypeScript and the `pg` PostgreSQL driver. Its entry point is `apps/api/src/main.ts`, launched through the npm script defined in `apps/api/package.json`.

## Project Structure
The API package is a private workspace package that re-exports its implementation from `src/index.ts` and runs via `node src/main.ts`. It depends on:
- Domain and contract packages such as `@codehaven/collaboration-domain` and `@codehaven/contracts`.
- Persistence and infrastructure packages such as `@codehaven/db`.
- Local API modules under `apps/api/src`, including the server, ports, adapters, authentication, invitations, lane events, memory, presence, and realtime support.

```mermaid
graph TB
  A["apps/api/package.json"] --> B["apps/api/src/main.ts"]
  B --> C["apps/api/src/server.ts"]
  B --> D["apps/api/src/adapters/postgres.ts"]
  B --> E["apps/api/src/migrate.ts"]
  D --> F["apps/api/src/ports.ts"]
  C --> G["@codehaven/collaboration-domain"]
  C --> H["@codehaven/contracts"]
  E --> I["@codehaven/db"]
```

**Diagram sources**
- [package.json:1-25](file://apps/api/package.json#L1-L25)
- [main.ts:1-40](file://apps/api/src/main.ts#L1-L40)
- [server.ts:1-30](file://apps/api/src/server.ts#L1-L30)
- [postgres.ts:1-35](file://apps/api/src/adapters/postgres.ts#L1-L35)
- [migrate.ts:1-25](file://apps/api/src/migrate.ts#L1-L25)

**Section sources**
- [package.json:1-25](file://apps/api/package.json#L1-L25)

## Core Components
The startup pipeline has four responsibilities:

| Responsibility | Owner | Purpose | Failure behavior |
|---|---|---|---|
| Environment parsing | `main.ts` | Validates required variables and converts them into safe values | Throws early; no server starts |
| Database migration | `migrate.ts` | Ensures schema versioning matches the build | Throws before listening |
| Port wiring | `postgres.ts`, `main.ts` | Builds one shared PostgreSQL pool and composes all domain ports | Pool is closed on failure |
| HTTP binding and shutdown | `main.ts`, `server.ts` | Creates the HTTP server, binds it, advertises the real socket address, and handles graceful shutdown | Propagates errors to the process exit code |

Key design rules:
- Missing `DATABASE_URL` is a hard startup failure. There is no degraded mode.
- Memory-port fallbacks are intentionally refused because an in-memory-only server would pass smoke tests while persisting nothing.
- Default binding is loopback (`127.0.0.1`). LAN or public exposure requires an explicit `HOST`.
- Optional feature groups (invitations, workspaces, sessions, comments, presence, lane events, memory, realtime tickets) answer `unsupported` when their port group is absent rather than accepting requests they cannot complete.

**Section sources**
- [main.ts:12-40](file://apps/api/src/main.ts#L12-L40)
- [server.ts:201-450](file://apps/api/src/server.ts#L201-L450)

## Architecture Overview
The composition root builds dependencies in a strict order so failures occur before any network listener exists.

```mermaid
flowchart TD
  Start(["Process start"]) --> ParseEnv["Parse and validate environment<br/>DATABASE_URL, PORT, HOST, optional secrets"]
  ParseEnv --> ValidatePort{"PORT valid?"}
  ValidatePort -->|No| FailPort["Throw invalid PORT error"]
  ValidatePort -->|Yes| CreatePool["Create PostgreSQL pool from DATABASE_URL"]
  CreatePool --> Migrate["Apply and verify migrations"]
  Migrate --> BuildPorts["Build Postgres ports<br/>with shared pool"]
  BuildPorts --> IdentityPorts["Wire identity ports<br/>accounts, credentials, challenges"]
  IdentityPorts --> SeedCheck{"Development seed requested?"}
  SeedCheck -->|Yes| SeedRun["Seed development data"]
  SeedCheck -->|No| BuildServer["Compose API server with port groups"]
  SeedRun --> BuildServer
  BuildServer --> Bind["Bind HTTP server to host and port"]
  Bind --> Listening{"Listen succeeded?"}
  Listening -->|No| ClosePool["Close pool and throw"]
  Listening -->|Yes| Ready["Return URL and close function"]
  Ready --> Signal["Wait for SIGINT/SIGTERM"]
  Signal --> Shutdown["Close connections and pool"]
  FailPort --> Exit(["Exit 1"])
  ClosePool --> Exit
```

**Diagram sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [migrate.ts:100-141](file://apps/api/src/migrate.ts#L100-L141)

## Detailed Component Analysis

### Environment Validation
The composition root validates three primary environment variables:

| Variable | Required | Default | Behavior |
|---|---:|---|---|
| `DATABASE_URL` | Yes | None | Refused if missing or blank; used to construct the PostgreSQL pool |
| `PORT` | No | `8080` | Must be an integer between `0` and `65535`; `0` means “pick a free port” |
| `HOST` | No | `127.0.0.1` | Blank is treated as absent; default is loopback only |

Optional security-related variables include:
- `CODEHAVEN_REALTIME_SECRET`: omitted when blank; absence disables realtime ticket routes.
- `CODEHAVEN_DEV_SEED`, `CODEHAVEN_DEV_SEED_PASSWORD`, `CODEHAVEN_DEV_SEED_BASE_COMMIT`: seed flags guarded by both an explicit flag and a production refusal.

Error handling avoids leaking secrets:
- `MissingConfigurationError` carries the variable name but never its value.
- Invalid `PORT` messages do not repeat the rejected input.
- Connection strings are considered credentials and are excluded from startup diagnostics.

```mermaid
flowchart TD
  Entry(["Environment object"]) --> DbUrl["Validate DATABASE_URL"]
  DbUrl --> PortRaw["Read PORT"]
  PortRaw --> PortEmpty{"Blank?"}
  PortEmpty -->|Yes| UseDefault["Use 8080"]
  PortEmpty -->|No| ParsePort["Parse number"]
  ParsePort --> ValidPort{"Integer 0–65535?"}
  ValidPort -->|No| ErrorPort["Throw invalid PORT error"]
  ValidPort -->|Yes| KeepPort["Keep parsed port"]
  UseDefault --> HostRaw["Read HOST"]
  KeepPort --> HostRaw
  HostRaw --> HostEmpty{"Blank?"}
  HostEmpty -->|Yes| Loopback["Use 127.0.0.1"]
  HostEmpty -->|No| TrimHost["Trim whitespace"]
```

**Diagram sources**
- [main.ts:40-120](file://apps/api/src/main.ts#L40-L120)

**Section sources**
- [main.ts:40-120](file://apps/api/src/main.ts#L40-L120)

### Database Connection Setup
The composition root creates exactly one `pg.Pool` from `DATABASE_URL`. The pool is created here rather than inside the adapter factory because the factory does not return the pool instance, and leaking a pool handle would prevent clean shutdown.

The adapter layer wraps many domain ports behind a single `PostgresPorts` object:
- Device and token persistence.
- Membership reads and writes.
- Workspace management.
- Invitations.
- Accounts, credentials, and challenges.
- Collaboration session ports.
- Lane, plan, activity, comment, presence, memory, and lane-event ports.

All adapters share the same pool instance so that rows are read and written consistently across surfaces.

```mermaid
classDiagram
  class StartedApi {
    +string url
    +close() Promise~void~
  }

  class PostgresPorts {
    +devices TokenPort
    +memberships MembershipPort
    +workspaces WorkspacePort
    +invitations InvitationPort
    +membershipWrites MembershipWritePort
    +audit AuditPort
    +repositoryLinks RepositoryLinkPort
    +accounts AccountPort
    +credentials CredentialPort
    +challenges ChallengePort
    +sessions SessionPort
    +lanes LanePort
    +plan PlanPort
    +activity ActivityPort
    +comments CommentPort
    +presence PresencePort
    +memory MemoryPort
    +laneEvents LaneEventPort
    +collaboration SessionPorts
    +commentPorts CommentPorts
    +presencePorts PresencePorts
  }

  class ApiServerOptions {
    +ports ApiPorts
    +invitationPorts InvitationPorts
    +workspacePorts WorkspacePorts
    +sessionPorts SessionPorts
    +commentPorts CommentPorts
    +presencePorts PresencePorts
    +laneEventPorts LaneEventPorts
    +memoryPorts MemoryPorts
    +accountPorts AccountPorts
    +realtimeSecret string
  }

  StartedApi --> PostgresPorts : "owns"
  ApiServerOptions --> PostgresPorts : "consumes grouped ports"
```

**Diagram sources**
- [main.ts:120-160](file://apps/api/src/main.ts#L120-L160)
- [postgres.ts:100-180](file://apps/api/src/adapters/postgres.ts#L100-L180)
- [server.ts:201-450](file://apps/api/src/server.ts#L201-L450)

**Section sources**
- [main.ts:201-230](file://apps/api/src/main.ts#L201-L230)
- [postgres.ts:1-35](file://apps/api/src/adapters/postgres.ts#L1-L35)
- [postgres.ts:100-180](file://apps/api/src/adapters/postgres.ts#L100-L180)

### Service Wiring Order
The composition root wires services in this order:

1. **Refuse incomplete configuration.** If `DATABASE_URL` is missing, the process fails immediately.
2. **Create the PostgreSQL pool.**
3. **Apply migrations.** This ensures the schema matches the build before any route can run.
4. **Build Postgres-backed ports.** All storage-dependent features share the same pool.
5. **Wire identity ports.** Accounts, credentials, and challenges come from the same stores used by the seed and routes.
6. **Run development seed when explicitly requested.**
7. **Compose the API server.** Port groups are passed as structured objects so missing features answer `unsupported`.
8. **Bind the HTTP server.**
9. **Return a started API with a URL and an idempotent `close` function.**

```mermaid
sequenceDiagram
  participant Process as "Node process"
  participant Main as "startApi"
  participant Migrate as "migrateDatabase"
  participant Pg as "PostgreSQL pool"
  participant Ports as "createPostgresPorts"
  participant Identity as "identityPortsOf"
  participant Seed as "seedDevelopment"
  participant Server as "createApiServer"
  participant Http as "HTTP server"

  Process->>Main: "Start with process.env"
  Main->>Main: "Validate DATABASE_URL, PORT, HOST"
  Main->>Pg: "Create pool"
  Main->>Migrate: "Apply migrations"
  Migrate-->>Main: "Success or throw"
  Main->>Ports: "Build shared Postgres ports"
  Main->>Identity: "Wire account/credential/challenge ports"
  Main->>Seed: "Seed if asked"
  Seed-->>Main: "Done or throw"
  Main->>Server: "Compose server with port groups"
  Server-->>Main: "API handler"
  Main->>Http: "listen(port, host)"
  Http-->>Main: "listening event"
  Main-->>Process: "StartedApi(url, close)"
```

**Diagram sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [migrate.ts:100-141](file://apps/api/src/migrate.ts#L100-L141)

**Section sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

### Security Model
The security model is defensive by construction:

| Concern | Implementation | Rationale |
|---|---|---|
| Missing database | Hard startup failure | A server without persistence would pass smoke tests while doing nothing useful |
| Memory-port fallback | Intentionally refused | An in-memory-only server is exactly what the checkpoint rejects |
| Network binding | Loopback by default | Routes include invite acceptance and credential endpoints that skip authorization; wildcard binding could expose them |
| Realtime secret | Omitted when blank | Absence disables ticket routes instead of minting unsigned tickets |
| Development seed | Explicit flag plus production refusal | Prevents known passwords from appearing in production |
| Error output | Names variables and types, not values | Avoids logging connection strings, passwords, or tokens |

A key architectural pattern is that optional domain features are represented by optional port groups. If a deployment lacks the corresponding tables or configuration, the server answers `unsupported` rather than accepting the request and failing later.

**Section sources**
- [main.ts:12-40](file://apps/api/src/main.ts#L12-L40)
- [main.ts:40-120](file://apps/api/src/main.ts#L40-L120)
- [main.ts:120-200](file://apps/api/src/main.ts#L120-L200)
- [server.ts:201-450](file://apps/api/src/server.ts#L201-L450)

### Startup Sequence
The runtime startup sequence is:

1. `main.ts` checks whether it is the actual entry point using `process.argv[1]` and `import.meta.url`.
2. `main()` calls `startApi(process.env)`.
3. `startApi` validates `DATABASE_URL`, parses `PORT`, resolves `HOST`, and creates the pool.
4. Migrations are applied before any route listens.
5. Postgres ports and identity ports are wired.
6. The development seed runs only when explicitly enabled.
7. The server is composed with all port groups.
8. The HTTP server is bound with promise-based success/failure handling.
9. The real bound address is read back from the socket, not restated from user input.
10. A `close` function closes the server, drops open connections, and ends the pool.
11. `SIGINT` and `SIGTERM` trigger graceful shutdown.
12. Unhandled startup errors write a diagnostic containing only the error name and message, then exit with code `1`.

```mermaid
flowchart TD
  Entry(["Entry point check"]) --> Run["Call main()"]
  Run --> Start["await startApi(process.env)"]
  Start --> Bound["Bind server"]
  Bound --> Log["Log loopback URL"]
  Log --> Signals["Register SIGINT and SIGTERM"]
  Signals --> Graceful["Graceful shutdown"]
  Start --> CatchStart["Catch startup error"]
  CatchStart --> Stderr["Write name and message to stderr"]
  Stderr --> ExitCode["Exit 1"]
```

**Diagram sources**
- [main.ts:320-357](file://apps/api/src/main.ts#L320-L357)

**Section sources**
- [main.ts:320-357](file://apps/api/src/main.ts#L320-L357)

### Integration with Domain Packages
The server imports domain contracts and authorization logic directly:
- `@codehaven/collaboration-domain` provides authorization helpers.
- `@codehaven/contracts` provides type definitions and schema validators for identifiers, roles, lanes, plans, sessions, and related entities.
- `@codehaven/memory-core` contributes freshness semantics used by the memory surface.
- `@codehaven/db` supplies migration orchestration.

The composition root does not import route handlers itself; it composes them through `createApiServer` and passes port objects. This keeps the boundary between application wiring and business routes clear.

**Section sources**
- [server.ts:1-30](file://apps/api/src/server.ts#L1-L30)
- [migrate.ts:1-25](file://apps/api/src/migrate.ts#L1-L25)

### Configuration Examples
Below are practical configuration patterns. They describe environment values conceptually rather than embedding secrets.

#### Development
- Set `DATABASE_URL` to a local PostgreSQL connection string.
- Leave `PORT` unset to use `8080`, or set it to a small non-zero port.
- Leave `HOST` unset to bind only to `127.0.0.1`.
- Do not set `CODEHAVEN_DEV_SEED=1` unless you want the seed to run.
- If seeding, also set `CODEHAVEN_DEV_SEED_PASSWORD`.
- Optionally set `CODEHAVEN_DEV_SEED_BASE_COMMIT` for a starting commit.

Example command-line style:
- `DATABASE_URL="postgresql://user:password@localhost:5432/codehaven_dev"`
- `PORT=8080`
- `HOST=127.0.0.1`

#### Production
- Set `DATABASE_URL` to the managed database connection string.
- Set `PORT` to the container or platform port.
- Set `HOST` explicitly only when the deployment intentionally exposes the process on a specific interface.
- Set `NODE_ENV=production`.
- Set `CODEHAVEN_REALTIME_SECRET` to a strong secret if realtime tickets are needed.
- Never set `CODEHAVEN_DEV_SEED=1`; production refuses it even if present.

Example command-line style:
- `DATABASE_URL="postgresql://user:password@db.example.com:5432/codehaven_prod"`
- `PORT=3000`
- `HOST=0.0.0.0`
- `CODEHAVEN_REALTIME_SECRET="<strong-random-secret>"`
- `NODE_ENV=production`

**Section sources**
- [main.ts:40-120](file://apps/api/src/main.ts#L40-L120)
- [main.ts:120-200](file://apps/api/src/main.ts#L120-L200)

### Graceful Shutdown Handling
The returned `close` function is idempotent:
- It closes the HTTP server.
- It calls `closeAllConnections` to avoid keep-alive sockets preventing shutdown.
- It ends the PostgreSQL pool.
- It guards against multiple closures with a local flag.

Signal handlers register once for `SIGINT` and `SIGTERM`. On shutdown, `close()` is awaited; success exits with code `0`, failure exits with code `1`. Errors during shutdown do not suppress the exit.

**Section sources**
- [main.ts:260-357](file://apps/api/src/main.ts#L260-L357)

### Error Propagation Patterns
Errors propagate through these layers:

| Layer | Pattern |
|---|---|
| Environment validation | Synchronous throws with descriptive names |
| Migration | Throws typed errors such as `MigrationDirectoryMissing` or `SchemaBehindError` |
| Pool creation and wiring | Wrapped in try/catch; pool is ended before rethrowing |
| Server binding | Promise-based rejection converted from the `error` event |
| Top-level entry point | Converts unknown errors to a safe diagnostic and exits with code `1` |

The top-level catch deliberately prints only `error.name` and `error.message`. This avoids echoing `DATABASE_URL`, passwords, tokens, or other sensitive details.

**Section sources**
- [main.ts:201-230](file://apps/api/src/main.ts#L201-L230)
- [main.ts:230-310](file://apps/api/src/main.ts#L230-L310)
- [main.ts:320-357](file://apps/api/src/main.ts#L320-L357)
- [migrate.ts:40-141](file://apps/api/src/migrate.ts#L40-L141)

## Dependency Analysis
The following diagram shows how the composition root connects the process, configuration, database, adapters, server, and domain packages.

```mermaid
graph LR
  Node["Node process"] --> Entrypoint["apps/api/src/main.ts"]
  Entrypoint --> Env["Environment variables"]
  Entrypoint --> Pool["pg.Pool"]
  Entrypoint --> Migrate["migrate.ts"]
  Entrypoint --> Adapter["adapters/postgres.ts"]
  Entrypoint --> Server["server.ts"]
  Adapter --> Ports["ports.ts"]
  Server --> Contracts["@codehaven/contracts"]
  Server --> Domain["@codehaven/collaboration-domain"]
  Server --> Memory["@codehaven/memory-core"]
  Migrate --> DbPackage["@codehaven/db"]
```

**Diagram sources**
- [main.ts:1-40](file://apps/api/src/main.ts#L1-L40)
- [postgres.ts:1-35](file://apps/api/src/adapters/postgres.ts#L1-L35)
- [server.ts:1-30](file://apps/api/src/server.ts#L1-L30)
- [migrate.ts:1-25](file://apps/api/src/migrate.ts#L1-L25)

**Section sources**
- [main.ts:1-40](file://apps/api/src/main.ts#L1-L40)
- [postgres.ts:1-35](file://apps/api/src/adapters/postgres.ts#L1-L35)
- [server.ts:1-30](file://apps/api/src/server.ts#L1-L30)
- [migrate.ts:1-25](file://apps/api/src/migrate.ts#L1-L25)

## Performance Considerations
- **Single pool:** All adapters share one `pg.Pool`, avoiding duplicate connections and ensuring consistent transactional context.
- **Early validation:** Expensive operations like migration and server binding happen only after environment validation, reducing wasted startup time.
- **Bounded request size:** The server limits request bodies to a fixed byte size, protecting against large payloads.
- **Rate limiting:** Registration, invitation acceptance, OTP sending, and reset requests are rate-limited to reduce brute-force and mail-bomb risk.
- **Idempotent shutdown:** `close()` is designed to be safe to call more than once, which simplifies cleanup under restarts.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | What to Check | Resolution |
|---|---|---|---|
| Startup fails immediately with a missing-variable message | `DATABASE_URL` is absent or blank | Inspect environment variables before launching the process | Provide a valid PostgreSQL connection string |
| Startup fails with an invalid port message | `PORT` is missing digits, negative, or above `65535` | Check `PORT` in the environment or deployment config | Set `PORT` to an integer between `0` and `65535` |
| Server binds to a different port than configured | `PORT=0` was used | Review the startup log’s advertised URL | Use a concrete port in production; `0` is mainly for tests |
| Server is unreachable from another machine | `HOST` is still the default loopback | Check whether `HOST` is set | Set `HOST` explicitly only when intended |
| Server starts but every route returns unsupported or unauthorized | Database tables are missing or migrations did not apply | Verify `DATABASE_URL` points to the correct database and migrations exist | Ensure `@codehaven/db` migrations directory is packaged and reachable |
| Startup fails with a schema-behind error | Database version is newer than the current build | Compare database schema version with shipped migrations | Roll back the database or deploy a newer build |
| Startup fails with a missing migrations directory error | The migrations folder is not included in the deployed artifact | Check that `packages/db/migrations` is present in the running process | Repackage with migrations included |
| Seed data is created in production | `CODEHAVEN_DEV_SEED=1` was set | Check production environment variables | Remove the seed flag in production |
| Graceful shutdown hangs | Keep-alive connections or slow clients | Observe whether `closeAllConnections` and pool end complete | Investigate client behavior; the implementation already forces connection closure |
| Startup logs contain sensitive data | Custom error handling outside the composition root may echo environment values | Review custom error hooks | Use only error name and message in logs |

**Section sources**
- [main.ts:40-120](file://apps/api/src/main.ts#L40-L120)
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [migrate.ts:40-141](file://apps/api/src/migrate.ts#L40-L141)

## Conclusion
The API composition root is intentionally strict. It refuses to start without a database, binds only to loopback by default, refuses memory-only fallbacks, and gates development seeds behind explicit flags. Its startup sequence separates configuration validation, schema migration, port wiring, and server binding so that failures fail fast and cleanly. The resulting `StartedApi` exposes a single URL and an idempotent close function, making integration testing and graceful shutdown straightforward.

Domain features are integrated through typed port groups rather than direct coupling, allowing optional surfaces to report `unsupported` when their backing store or configuration is absent. This design favors honest failure over degraded behavior that might hide operational problems.