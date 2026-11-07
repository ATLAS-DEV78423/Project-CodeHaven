# API Service

<cite>
**Referenced Files in This Document**
- [apps/api/src/main.ts](file://apps/api/src/main.ts)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
- [apps/api/src/index.ts](file://apps/api/src/index.ts)
- [apps/api/src/ports.ts](file://apps/api/src/ports.ts)
- [apps/api/package.json](file://apps/api/package.json)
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
This document describes the CodeHaven API service as implemented in the `@codehaven/api` application package. It explains how the process starts, how environment configuration is validated, how the PostgreSQL connection and schema are prepared, how domain services and persistence ports are wired, and how the HTTP server is initialized, mounted, and shut down. It also documents the request routing surface, middleware-like authorization helpers, error handling patterns, rate limiting, security posture, and operational concerns such as graceful shutdown and health behavior.

The API is a Node.js HTTP service built directly on `node:http`. It does not use an external web framework; instead, it creates a single `createServer`, parses method and path, matches against a closed route table, authenticates callers through bearer tokens, resolves domain services from injected ports, executes business logic, and returns structured JSON responses.

## Project Structure
The API lives under `apps/api`. Its runtime entry point is `src/main.ts`, which is invoked by the `pnpm start` script. The HTTP layer, routes, and domain service wiring live in `src/server.ts`. Shared port types, adapters, authentication helpers, domain services, and public exports live alongside them.

```mermaid
graph TB
  Main["main.ts<br/>Composition root"] --> Server["server.ts<br/>HTTP router + services"]
  Main --> Migrate["migrate.ts<br/>Schema migration"]
  Main --> PostgresPorts["adapters/postgres.ts<br/>PostgreSQL ports"]
  Main --> IdentityPorts["identity.ts<br/>Account / challenge / HMAC ports"]
  Main --> Seed["dev-seed.ts<br/>Development seed gate"]
  Server --> Contracts["@codehaven/contracts<br/>Domain types and schemas"]
  Server --> Domain["@codehaven/collaboration-domain<br/>Authorization helper"]
  Server --> Memory["@codehaven/memory-core<br/>Freshness result type"]
  Server --> Ports["ports.ts<br/>Port type definitions"]
  Index["index.ts<br/>Public adapter/service exports"] --- Server
```

**Diagram sources**
- [apps/api/src/main.ts:1-357](file://apps/api/src/main.ts#L1-L357)
- [apps/api/src/server.ts:1-500](file://apps/api/src/server.ts#L1-L500)
- [apps/api/src/index.ts:1-277](file://apps/api/src/index.ts#L1-L277)
- [apps/api/src/ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/api/src/main.ts:1-357](file://apps/api/src/main.ts#L1-L357)
- [apps/api/src/server.ts:1-500](file://apps/api/src/server.ts#L1-L500)
- [apps/api/src/index.ts:1-277](file://apps/api/src/index.ts#L1-L277)
- [apps/api/src/ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Core Components
- **Composition root (`main.ts`)**: Validates required environment variables, binds host and port, creates a shared PostgreSQL pool, runs migrations, constructs persistence ports, optionally seeds development data, wires domain services into `createApiServer`, starts listening, and exposes an idempotent close function.
- **HTTP server and router (`server.ts`)**: Creates a raw Node HTTP server, defines a fixed `/v1/*` route table, validates bodies, applies per-endpoint rate limits, authenticates requests using device access tokens, resolves workspace/session identifiers, calls domain services, and returns typed JSON errors or results.
- **Port contracts (`ports.ts`)**: Defines the abstractions for devices, memberships, users, workspaces, sessions, lanes, plans, activity, comments, presence, memory, invitations, audit, and repository links. Adapters implement these contracts for in-memory or PostgreSQL backends.
- **Public API surface (`index.ts`)**: Re-exports adapter factories, port types, credential helpers, session/token services, authorization helpers, collaboration services, invitation/lane-event/memory services, and standard error utilities.

**Section sources**
- [apps/api/src/main.ts:1-357](file://apps/api/src/main.ts#L1-L357)
- [apps/api/src/server.ts:1-500](file://apps/api/src/server.ts#L1-L500)
- [apps/api/src/ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [apps/api/src/index.ts:1-277](file://apps/api/src/index.ts#L1-L277)

## Architecture Overview
At startup, the composition root owns all long-lived resources. It refuses to run without a database URL, ensures the schema exists, then builds one set of PostgreSQL-backed ports. Those ports are passed to the HTTP server factory, which composes domain services around them. Optional feature groups — invitations, workspace bootstrap, accounts, sessions, comments, presence, lane events, memory, and realtime streaming — are supplied as grouped options. If a group is omitted, its routes answer `unsupported` rather than half-working.

```mermaid
sequenceDiagram
  participant Process as "Node process"
  participant Main as "main.ts"
  participant Pool as "pg.Pool"
  participant Migrate as "migrate.ts"
  participant Ports as "postgres.ts ports"
  participant Identity as "identity.ts"
  participant Server as "server.ts"
  participant Http as "node:http.Server"

  Process->>Main: "startApi(process.env)"
  Main->>Main: "validate DATABASE_URL, PORT, HOST"
  Main->>Pool: "new Pool({ connectionString })"
  Main->>Migrate: "migrateDatabase(pool)"
  Migrate-->>Main: "schema ready"
  Main->>Ports: "createPostgresPorts(pool)"
  Ports-->>Main: "shared persistence ports"
  Main->>Identity: "identityPortsOf(credentials, email)"
  Identity-->>Main: "account/challenge/HMAC ports"
  Main->>Server: "createApiServer(options)"
  Server->>Http: "createServer(handler)"
  Main->>Http: "listen(PORT, HOST)"
  Http-->>Main: "listening"
  Main-->>Process: "StartedApi { url, close }"
```

**Diagram sources**
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [apps/api/src/server.ts:2220-2320](file://apps/api/src/server.ts#L2220-L2320)
- [apps/api/src/server.ts:4753-4762](file://apps/api/src/server.ts#L4753-L4762)

### Startup Sequence
1. Read and validate `DATABASE_URL`, `PORT`, `HOST`, optional `CODEHAVEN_REALTIME_SECRET`, and optional development seed flags.
2. Create the PostgreSQL connection pool.
3. Run schema migrations before any route accepts traffic.
4. Construct PostgreSQL-backed ports for identity, collaboration, invitations, audit, and other features.
5. Optionally seed development data when explicitly requested outside production.
6. Compose the API server with feature groups.
7. Bind the HTTP server to loopback by default.
8. Return a started API handle that can be closed exactly once.

**Section sources**
- [apps/api/src/main.ts:40-190](file://apps/api/src/main.ts#L40-L190)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

## Detailed Component Analysis

### Composition Root Pattern in `main.ts`
The composition root centralizes three responsibilities:
- **Environment validation**: Required values are checked early and fail fast. Missing credentials raise a specific `MissingConfigurationError` that names the variable but never echoes its value. Port parsing rejects non-integer or out-of-range values. Host defaults to loopback to avoid exposing password and invite endpoints to the network.
- **Database setup**: A single `pg.Pool` is created here so the composition root can call `pool.end()` during both successful shutdown and failed startup. Migrations run before the server listens, ensuring routes do not fail with database-table errors.
- **Service wiring**: Persistence ports are constructed once and reused across invitation, workspace, session, comment, presence, lane-event, and memory surfaces. Optional account and realtime secrets are spread into the server options only when present, keeping disabled features clearly unavailable.

```mermaid
flowchart TD
  Start(["Start"]) --> ValidateEnv["Validate DATABASE_URL, PORT, HOST,<br/>realtime secret, dev seed"]
  ValidateEnv --> CreatePool["Create pg.Pool"]
  CreatePool --> Migrate["Run migrations"]
  Migrate --> BuildPorts["Build PostgreSQL ports"]
  BuildPorts --> BuildIdentity["Build identity ports"]
  BuildIdentity --> MaybeSeed{"Dev seed enabled?"}
  MaybeSeed -->|Yes| Seed["Seed development data"]
  MaybeSeed -->|No| BuildServer["Build API server"]
  Seed --> BuildServer
  BuildServer --> Listen["Listen on bound host/port"]
  Listen --> Return(["Return StartedApi"])
```

**Diagram sources**
- [apps/api/src/main.ts:40-190](file://apps/api/src/main.ts#L40-L190)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

**Section sources**
- [apps/api/src/main.ts:1-190](file://apps/api/src/main.ts#L1-L190)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)

### HTTP Server Initialization and Middleware Stack
The server is created by `createApiServer` in `server.ts`. It does not use Express or Koa. Instead, it:
- Creates a Node `http.Server`.
- Parses each request’s method and pathname.
- Matches the request against a hard-coded route table under `/v1`.
- Reads and validates JSON bodies up to a bounded size.
- Applies per-route rate limits for identity-sensitive operations.
- Authenticates protected routes through `authenticate`, which uses the token service backed by device storage.
- Resolves workspace and session identifiers from paths.
- Calls domain services and writes structured JSON responses.

There is no CORS middleware in this codebase. Security-relevant configuration is explicit:
- Default host is `127.0.0.1`.
- Realtime tickets require a signing key; otherwise the route answers `unsupported`.
- Fixture-session identity headers are gated by an environment flag and are intended for tests, not production.
- Rate limiting is applied to registration, OTP requests, reset requests, acceptance, and creation endpoints.

```mermaid
flowchart TD
  Request["Incoming HTTP request"] --> Parse["Parse method and path"]
  Parse --> Match["Match /v1 route"]
  Match --> Body["Read and validate JSON body"]
  Body --> Limit{"Rate-limited?"}
  Limit -->|Yes| Error429["429 rate_limited"]
  Limit -->|No| Auth["Authenticate bearer token"]
  Auth -->|Unauthorized| Error401["401 unauthorized"]
  Auth --> Resolve["Resolve workspace/session IDs"]
  Resolve --> Service["Call domain service"]
  Service --> Response["Write JSON response"]
```

**Diagram sources**
- [apps/api/src/server.ts:2220-2320](file://apps/api/src/server.ts#L2220-L2320)
- [apps/api/src/server.ts:2597-2680](file://apps/api/src/server.ts#L2597-L2680)
- [apps/api/src/server.ts:4753-4762](file://apps/api/src/server.ts#L4753-L4762)

**Section sources**
- [apps/api/src/server.ts:2220-2320](file://apps/api/src/server.ts#L2220-L2320)
- [apps/api/src/server.ts:2597-2680](file://apps/api/src/server.ts#L2597-L2680)
- [apps/api/src/server.ts:4753-4762](file://apps/api/src/server.ts#L4753-L4762)

### Route Organization
Routes are organized by feature area under the `/v1` prefix:

| Area | Representative Routes | Purpose |
|---|---|---|
| Authentication | `POST /v1/auth/register`, `POST /v1/auth/sign-in`, `POST /v1/auth/otp/request`, `POST /v1/auth/otp/verify`, `POST /v1/auth/password/reset/request`, `POST /v1/auth/password/reset/complete`, `POST /v1/auth/refresh`, `POST /v1/auth/sign-out`, `GET /v1/me` | Account lifecycle, OTP challenges, refresh/sign-out, current actor lookup |
| Workspace bootstrap | `GET /v1/workspaces`, `POST /v1/workspaces`, `POST /v1/workspaces/:id/repository`, `GET /v1/workspaces/:id/repository`, `POST /v1/workspaces/:id/select` | Create workspaces, attach repositories, bind user-scoped sessions |
| Invitations and membership | `POST /v1/invitations`, `GET /v1/invitations`, `POST /v1/invitations/:id/revoke`, `POST /v1/invitations/:id/regenerate`, `POST /v1/invitations/preview`, `POST /v1/invitations/accept`, `POST /v1/members/:userId/remove` | Invite flow and member management |
| Sessions and lanes | `POST /v1/workspaces/:id/sessions`, `GET /v1/workspaces/:id/sessions`, `GET /v1/workspaces/:id/sessions/:sessionId`, `POST /v1/workspaces/:id/sessions/:sessionId/end`, lane and worktree routes | Session lifecycle, lane event ingestion and replay, worktree attachment |
| Plan, activity, comments | Plan steps/dependencies, activity log, comments and resolution | Collaboration state machine, append-only activity, scoped comments |
| Presence and memory | `POST /v1/workspaces/:id/presence`, `GET /v1/workspaces/:id/presence`, memory routes | Live presence and agent memory |
| Realtime ticket | `POST /v1/realtime/ticket` | Signs a realtime stream ticket when configured |

Optional surfaces return `unsupported` when their port group is missing:
- Accounts
- Invitations
- Workspace bootstrap
- Sessions
- Comments
- Presence
- Lane events
- Memory
- Realtime tickets

**Section sources**
- [apps/api/src/server.ts:1208-1210](file://apps/api/src/server.ts#L1208-L1210)
- [apps/api/src/server.ts:1983-2203](file://apps/api/src/server.ts#L1983-L2203)
- [apps/api/src/server.ts:2648-4752](file://apps/api/src/server.ts#L2648-L4752)

### Database Integration with PostgreSQL
The API uses the `pg` library. The composition root creates one shared `Pool` and passes it to `createPostgresPorts`. Every adapter that needs persistence receives the same pool through port objects, ensuring consistent tenant isolation and transaction behavior at the adapter level. Schema changes are applied through `migrateDatabase` before the server listens.

Key characteristics:
- Pool creation and teardown are owned by the composition root.
- Migrations run before listening to avoid ambiguous database-errors.
- Feature groups can be absent; missing tables cause routes to answer `unsupported` rather than accept unsupported requests.
- Device rotation uses compare-and-swap semantics keyed by refresh hash to prevent concurrent refresh-token reuse.

**Section sources**
- [apps/api/src/main.ts:201-290](file://apps/api/src/main.ts#L201-L290)
- [apps/api/src/ports.ts:1-120](file://apps/api/src/ports.ts#L1-L120)

### Authentication System
Authentication is token-based:
- Clients authenticate with a bearer token attached to the request.
- The token service looks up device records by hashed access tokens.
- Protected routes use `authenticate` to resolve the actor and reject unauthenticated requests.
- Sign-in flows create user-scoped device sessions; binding to a workspace occurs via `POST /v1/workspaces/:id/select`.
- A fixture-session seam exists for tests but is disabled in production unless explicitly allowed.

Security details:
- Tokens are stored as hashes; raw values are returned only at issue time.
- Refresh rotation is single-use because it compares the previously seen refresh hash.
- Membership removal is enforced through a separate membership lookup, not just device revocation.

**Section sources**
- [apps/api/src/server.ts:2220-2320](file://apps/api/src/server.ts#L2220-L2320)
- [apps/api/src/server.ts:2597-2680](file://apps/api/src/server.ts#L2597-L2680)
- [apps/api/src/server.ts:2983-3015](file://apps/api/src/server.ts#L2983-L3015)
- [apps/api/src/ports.ts:1-120](file://apps/api/src/ports.ts#L1-L120)

### Domain Packages and Contracts
The server imports:
- `@codehaven/contracts` for domain types, ID schemas, and input validators.
- `@codehaven/collaboration-domain` for authorization helpers.
- `@codehaven/memory-core` for freshness-related types.

These packages define the contract between the HTTP surface and domain logic. The API does not bypass them; route handlers parse inputs against contract schemas and pass strongly typed payloads to services.

**Section sources**
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

### Graceful Shutdown Handling
The composition root returns a `close` function that:
- Prevents duplicate shutdown.
- Closes the HTTP server.
- Immediately closes all open connections to avoid keep-alive sockets delaying shutdown.
- Ensures the PostgreSQL pool is ended even if server closure fails.
- Is triggered by `SIGINT` and `SIGTERM`.

If startup fails after the pool is opened but before listening succeeds, the pool is also closed before rethrowing the error.

**Section sources**
- [apps/api/src/main.ts:300-357](file://apps/api/src/main.ts#L300-L357)

### Error Handling Patterns
Errors follow a consistent structure:
- Route-level failures produce JSON envelopes with a status and message.
- Standard statuses include `unsupported`, `invalid_request`, `unauthorized`, `forbidden`, `not_found`, `rate_limited`, and `internal`.
- Sensitive values (connection strings, passwords, codes) are intentionally excluded from error messages and logs.
- Unhandled promise rejections in the route handler fall back to a generic `internal` error.

Logging in this file is minimal:
- Successful startup prints the bound URL.
- Startup failure prints the error name and message.
- Development seeding prints resource identifiers, not credentials.

**Section sources**
- [apps/api/src/main.ts:1-357](file://apps/api/src/main.ts#L1-L357)
- [apps/api/src/server.ts:4753-4762](file://apps/api/src/server.ts#L4753-L4762)

### Health Check Endpoints
There is no dedicated `/health` or `/status` endpoint. Operational readiness is implied by whether the process has successfully started and printed its listening URL. A load balancer should treat process liveness and the absence of startup errors as the primary health signal. If a health check is needed, it should be added as a new route guarded by the same authentication and rate-limiting rules used elsewhere.

**Section sources**
- [apps/api/src/main.ts:330-357](file://apps/api/src/main.ts#L330-L357)
- [apps/api/src/server.ts:2648-3015](file://apps/api/src/server.ts#L2648-L3015)

### Security Considerations
- **Host binding**: Defaults to loopback. Wildcard binding is deliberately not a default because some routes are intentionally unprotected or minimally protected.
- **CORS**: No CORS middleware is present. Cross-origin access depends on the surrounding proxy or deployment configuration.
- **Request validation**: Bodies are limited to a maximum byte size, parsed as JSON, and validated against contract schemas.
- **Rate limiting**: Per-address and per-actor limits protect registration, OTP sending, password reset, invitation acceptance, and creation endpoints.
- **Realtime security**: Tickets are signed with a deployment secret; absent secret means realtime routes are unavailable.
- **Fixture seam**: Test-only identity injection is disabled in production unless explicitly enabled.
- **Secrets handling**: Configuration validation and startup errors avoid echoing sensitive values.

**Section sources**
- [apps/api/src/main.ts:20-80](file://apps/api/src/main.ts#L20-L80)
- [apps/api/src/server.ts:201-260](file://apps/api/src/server.ts#L201-L260)
- [apps/api/src/server.ts:2597-2680](file://apps/api/src/server.ts#L2597-L2680)
- [apps/api/src/server.ts:3290-3348](file://apps/api/src/server.ts#L3290-L3348)

## Dependency Analysis
The API package declares workspace dependencies on shared domain packages and on `pg`. The runtime entry point loads `main.ts`, which constructs the database, ports, services, and HTTP server.

```mermaid
graph LR
  Api["@codehaven/api"] --> Contracts["@codehaven/contracts"]
  Api --> CollaborationDomain["@codehaven/collaboration-domain"]
  Api --> ContextCore["@codehaven/context-core"]
  Api --> Db["@codehaven/db"]
  Api --> MemoryCore["@codehaven/memory-core"]
  Api --> Pg["pg"]
  Main["main.ts"] --> Server["server.ts"]
  Main --> Postgres["adapters/postgres.ts"]
  Main --> Identity["identity.ts"]
  Server --> Ports["ports.ts"]
```

**Diagram sources**
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/api/src/main.ts:1-40](file://apps/api/src/main.ts#L1-L40)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

**Section sources**
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/api/src/main.ts:1-40](file://apps/api/src/main.ts#L1-L40)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)

## Performance Considerations
- **Single shared pool**: One PostgreSQL pool is created at the composition root and reused across all ports. This avoids per-request connection overhead and ensures consistent resource ownership.
- **Body size limit**: Requests larger than the configured limit are drained safely to avoid malformed clients resetting connections.
- **Rate limits**: Identity-sensitive routes are throttled to reduce brute-force and mail-bomb risk.
- **Compare-and-swap token rotation**: Prevents concurrent refresh-token reuse without expensive locking at the HTTP layer.
- **Minimal logging**: Startup and shutdown logging is lightweight; most diagnostics should rely on structured logs produced by infrastructure, proxies, or application-specific instrumentation.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Missing Environment Variables
**Symptoms:**
- Process exits immediately.
- Error mentions a required environment variable.

**Likely causes:**
- `DATABASE_URL` is missing or blank.
- `CODEHAVEN_DEV_SEED_PASSWORD` is missing when development seeding is enabled.
- `CODEHAVEN_DEV_SEED_BASE_COMMIT` is optional, but the seed password is required when the seed flag is set.

**Resolution:**
- Provide `DATABASE_URL`.
- Do not enable development seeding in production.
- Ensure `CODEHAVEN_DEV_SEED=1` is only used in controlled environments.

**Section sources**
- [apps/api/src/main.ts:40-190](file://apps/api/src/main.ts#L40-L190)
- [apps/api/src/main.ts:201-290](file://apps/api/src/main.ts#L201-L290)

### Port Binding Failures
**Symptoms:**
- Startup reports a port parsing error or listen failure.
- The process exits after printing an error.

**Likely causes:**
- `PORT` is not an integer between 0 and 65535.
- Another process is already bound to the port.
- The chosen host is not available on the system.

**Resolution:**
- Set `PORT` to a valid integer.
- Use `0` when a test or orchestrator wants the OS to assign a free port.
- Keep `HOST` at its loopback default unless you explicitly intend to expose the API.

**Section sources**
- [apps/api/src/main.ts:80-120](file://apps/api/src/main.ts#L80-L120)
- [apps/api/src/main.ts:300-330](file://apps/api/src/main.ts#L300-L330)

### Database Migration Failures
**Symptoms:**
- Startup fails before the server begins listening.
- Errors reference database connectivity or schema issues.

**Likely causes:**
- `DATABASE_URL` points to an unreachable or incompatible database.
- Migration files have not been applied or are inconsistent.

**Resolution:**
- Verify the PostgreSQL instance is reachable.
- Confirm the correct database and credentials are configured.
- Inspect migration files and ensure they match the deployed schema.

**Section sources**
- [apps/api/src/main.ts:201-290](file://apps/api/src/main.ts#L201-L290)

### Realtime Routes Returning Unsupported
**Symptoms:**
- Realtime ticket routes respond with an unsupported error.

**Likely causes:**
- `CODEHAVEN_REALTIME_SECRET` is not provided.
- The realtime feature group was not wired.

**Resolution:**
- Configure `CODEHAVEN_REALTIME_SECRET` in the deployment.
- Avoid leaving it blank; an empty string is treated as absent.

**Section sources**
- [apps/api/src/main.ts:120-160](file://apps/api/src/main.ts#L120-L160)
- [apps/api/src/server.ts:201-240](file://apps/api/src/server.ts#L201-L240)

### Unexpected Network Exposure
**Symptoms:**
- The API is reachable from unexpected interfaces.

**Likely causes:**
- `HOST` was explicitly set to a non-loopback address.

**Resolution:**
- Leave `HOST` unset to bind to loopback.
- Place the API behind a reverse proxy if cross-machine access is required.

**Section sources**
- [apps/api/src/main.ts:60-100](file://apps/api/src/main.ts#L60-L100)

### Graceful Shutdown Not Completing Quickly
**Symptoms:**
- `SIGTERM` is received but the process stays alive.

**Likely causes:**
- Long-running keep-alive connections delay server close.
- The server close callback fails.

**Resolution:**
- The implementation closes all connections and still ends the pool in a `finally` block.
- Investigate slow client behavior or downstream timeouts if shutdown remains delayed.

**Section sources**
- [apps/api/src/main.ts:300-357](file://apps/api/src/main.ts#L300-L357)

## Conclusion
The CodeHaven API service follows a strict composition-root pattern: environment validation happens first, database migrations run before listening, shared PostgreSQL resources are created and centrally torn down, and optional feature groups are wired explicitly. The HTTP layer is a focused router over `node:http` that validates inputs, authenticates through device tokens, delegates to domain services, and returns structured errors. Security is enforced through loopback binding by default, bounded request sizes, per-endpoint rate limits, token hashing, compare-and-swap refresh rotation, and absent-feature gates. For production deployments, operators should provide `DATABASE_URL`, configure the intended `PORT` and `HOST`, supply `CODEHAVEN_REALTIME_SECRET` only when realtime tickets are required, and place the service behind a reverse proxy if external access or TLS termination is needed.