# Deployment & Operations

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [package.json](file://package.json)
- [apps/api/src/main.ts](file://apps/api/src/main.ts)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
- [apps/api/src/identity.ts](file://apps/api/src/identity.ts)
- [apps/api/src/dev-seed.ts](file://apps/api/src/dev-seed.ts)
- [apps/api/src/ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [apps/api/src/migrate.ts](file://apps/api/src/migrate.ts)
- [packages/db/src/migrate.ts](file://packages/db/src/migrate.ts)
- [scripts/live-db.mjs](file://scripts/live-db.mjs)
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
CodeHaven is a monorepo containing the backend API, shared domain packages, migrations, and tooling for launching a local PostgreSQL instance. The production process is a Node.js HTTP server that binds to an environment-configured host and port, connects to a single external PostgreSQL database, applies schema migrations before listening, and exposes REST endpoints plus optional real-time ticket issuance.

This document translates the repository’s implementation into operational guidance: what environment variables are required, how the database lifecycle works, how authentication and rate limiting are wired, and how to reason about deployment, scaling, and maintenance. Where the codebase does not yet implement a feature (for example, SMTP email delivery or container orchestration), the section documents the current state and the safe boundaries defined by the source.

## Project Structure
At deployment time, only the backend API package matters for runtime operations:

- `apps/api` — Node.js HTTP API, composition root, adapters, services, routes, migration runner, and development seed.
- `packages/db` — migration discovery, version ledger management, and a lightweight psql driver used by tests.
- `scripts/live-db.mjs` — local embedded PostgreSQL helper for development and tests; not a production dependency.
- `vscode/` — vendored editor tree referenced in the repository map but explicitly excluded from builds.

```mermaid
graph TB
  Operator["Operator or CI"] --> Runner["Node.js Process<br/>apps/api/src/main.ts"]
  Runner --> HTTP["HTTP Server<br/>apps/api/src/server.ts"]
  Runner --> DBMigrate["Migration Runner<br/>apps/api/src/migrate.ts"]
  DBMigrate --> Migrations["SQL Migration Scripts<br/>packages/db/migrations/*.sql"]
  Runner --> Postgres["PostgreSQL Database"]
  DevDB["Local Embedded Postgres<br/>scripts/live-db.mjs"] -. Development Only .-> Runner
```

**Diagram sources**
- [apps/api/src/main.ts:100-200](file://apps/api/src/main.ts#L100-L200)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)
- [apps/api/src/migrate.ts:1-40](file://apps/api/src/migrate.ts#L1-L40)
- [packages/db/src/migrate.ts:1-40](file://packages/db/src/migrate.ts#L1-L40)
- [scripts/live-db.mjs:1-30](file://scripts/live-db.mjs#L1-L30)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [package.json:1-30](file://package.json#L1-L30)

## Core Components
The operational surface of CodeHaven consists of five main components:

| Component | Responsibility | Operational Boundary |
|---|---|---|
| Composition root (`main.ts`) | Reads environment variables, validates them, creates the database pool, runs migrations, starts the HTTP server, and owns shutdown. | Startup contract, binding policy, secret handling. |
| HTTP server (`server.ts`) | Implements routes, request validation, authorization, rate-limiting integration, and unsupported-feature responses. | Network interface and route behavior. |
| Identity configuration (`identity.ts`) | Enables the account/sign-in identity group only when a sufficiently long HMAC key is provided and the recording email port is not accidentally used in production. | Authentication gate. |
| Rate limiter (`ratelimit.ts`) | In-memory fixed-window limiter keyed by caller-chosen identifiers. | Per-process request throttling. |
| Migration system (`migrate.ts`, `packages/db/src/migrate.ts`) | Enforces minimum schema versions, prevents running against a newer database, and applies pending SQL scripts in ascending order. | Schema evolution and backward-compatibility guard. |

**Section sources**
- [apps/api/src/main.ts:1-120](file://apps/api/src/main.ts#L1-L120)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)
- [apps/api/src/identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [apps/api/src/ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [apps/api/src/migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)
- [packages/db/src/migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

## Architecture Overview
The API follows a composition-root pattern: `main.ts` chooses which persistence ports exist, applies migrations, then composes routes from those ports. There is no in-process memory fallback for production. A missing database connection string is a startup failure, not a degraded mode.

```mermaid
sequenceDiagram
    participant Operator as "Operator"
    participant Main as "Composition Root<br/>main.ts"
    participant Pool as "PostgreSQL Pool"
    participant Migrator as "Migration Runner<br/>migrate.ts"
    participant Server as "HTTP Server<br/>server.ts"

    Operator->>Main: Start process with environment
    Main->>Main: Validate DATABASE_URL, PORT, HOST
    Main->>Pool: Create connection pool
    Main->>Migrator: migrateDatabase(pool)
    Migrator-->>Main: Applied migrations and highest version
    Main->>Server: Compose routes from configured ports
    Server->>Server: Listen on HOST:PORT
    Operator-->>Server: Send HTTP requests
```

**Diagram sources**
- [apps/api/src/main.ts:100-200](file://apps/api/src/main.ts#L100-L200)
- [apps/api/src/migrate.ts:80-141](file://apps/api/src/migrate.ts#L80-L141)
- [packages/db/src/migrate.ts:60-114](file://packages/db/src/migrate.ts#L60-L114)

## Detailed Component Analysis

### Environment Configuration
The composition root reads the following environment variables:

| Variable | Required | Default | Behavior |
|---|---:|---|---|
| `DATABASE_URL` | Yes | None | PostgreSQL connection string. Absence throws `MissingConfigurationError`. |
| `PORT` | No | `8080` | TCP port for the HTTP server. Accepts `0` for any free port. Invalid values throw immediately. |
| `HOST` | No | `127.0.0.1` | Bind address. Blank resolves to loopback; explicit LAN deployments must name `HOST`. |
| `CODEHAVEN_REALTIME_SECRET` | No | None | Enables real-time ticket signing when present and non-blank. Absence leaves the realtime route unsupported. |
| `NODE_ENV` | No | Unset | Used to disable development-only features such as the dev seed and to reject the recording email provider in production. |
| `CODEHAVEN_DEV_SEED_PASSWORD` | Conditional | None | Required when `CODEHAVEN_DEV_SEED=1`; also refused in production. |
| `CODEHAVEN_DEV_SEED_BASE_COMMIT` | No | None | Optional base commit supplied to the development seed. |
| `CODEHAVEN_AUTH_HMAC_KEY` | Conditional | None | Required to enable the identity/sign-in surface. Must be at least 32 characters. |
| `CODEHAVEN_ALLOW_IDENTITY_HEADERS` | No | Disabled | Test-facing flag observed across tests; it is not part of the production startup contract. |

Important safety behaviors:

- Missing `DATABASE_URL` fails fast before any listener starts.
- `HOST` defaults to loopback to avoid exposing credential-related routes to every interface.
- `CODEHAVEN_REALTIME_SECRET=` (blank) is treated as absent, not as a default secret.
- The development seed refuses to run when `NODE_ENV=production`.
- Secret names appear in error messages; secret values do not.

```mermaid
flowchart TD
  Start(["Process Start"]) --> CheckDb["Check DATABASE_URL"]
  CheckDb --> DbPresent{"Present?"}
  DbPresent -->|No| FailDb["Throw MissingConfigurationError"]
  DbPresent -->|Yes| ParsePort["Parse PORT"]
  ParsePort --> PortValid{"Valid number?"}
  PortValid -->|No| FailPort["Throw invalid PORT error"]
  PortValid -->|Yes| ResolveHost["Resolve HOST"]
  ResolveHost --> RealtimeSecret["Read CODEHAVEN_REALTIME_SECRET"]
  RealtimeSecret --> SeedCheck["Check CODEHAVEN_DEV_SEED"]
  SeedCheck --> SeedAllowed{"Allowed and not production?"}
  SeedAllowed -->|Yes| RunSeed["Run development seed"]
  SeedAllowed -->|No| SkipSeed["Skip seed"]
  RunSeed --> ConnectDb["Connect to PostgreSQL"]
  SkipSeed --> ConnectDb
  ConnectDb --> Migrate["Apply migrations"]
  Migrate --> Listen["Listen on HOST:PORT"]
```

**Diagram sources**
- [apps/api/src/main.ts:30-120](file://apps/api/src/main.ts#L30-L120)
- [apps/api/src/main.ts:150-200](file://apps/api/src/main.ts#L150-L200)

**Section sources**
- [apps/api/src/main.ts:1-200](file://apps/api/src/main.ts#L1-L200)

### Database Connection Settings
The API uses a shared PostgreSQL connection pool created by the composition root and passed into adapter factories. The live development helper defines its own connection parameters for the embedded instance:

- Host: `127.0.0.1`
- Port: `55432`
- Database: `codehaven_test`
- Role: `codehaven`
- Superuser role used for initialization: `postgres`

The application itself consumes a full `DATABASE_URL` rather than individual host, port, database, username, and password variables. Operators should therefore configure a PostgreSQL-compatible connection string through `DATABASE_URL`.

Operational implications:

- Use a managed PostgreSQL service or a dedicated cluster.
- Ensure the connection user has sufficient privileges to create databases during development, but production deployments should follow least privilege for the application role.
- TLS configuration depends on the PostgreSQL client library and the supplied connection string; the API does not expose additional TLS options.
- The embedded Postgres helper is intended for local reproduction and tests, not production.

**Section sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [apps/api/src/main.ts:180-200](file://apps/api/src/main.ts#L180-L200)

### Authentication Providers
Authentication is implemented through internal accounts, credentials, and challenges persisted via the configured database adapters. External identity providers (OAuth, SSO, etc.) are not wired into this codebase; the identity group is enabled by an HMAC key rather than by provider configuration.

Current configuration:

| Setting | Purpose | Requirement |
|---|---|---|
| `CODEHAVEN_AUTH_HMAC_KEY` | Enables the identity/sign-in surface and keys OTP verification hashes. | At least 32 characters, non-blank. |
| Email delivery port | Sends one-time codes for verification. | Currently the recording port in development; production must not use the recorder. |

The identity configuration module deliberately returns no identity ports when the HMAC key is absent, so sign-in routes answer `unsupported` instead of partially working. In production, wiring the recording email port throws because a recorded code would never reach a recipient.

External provider integration would need to replace the internal credential stores while preserving the existing port contracts exported by `apps/api/src/ports.ts`. No provider-specific environment variables exist today.

```mermaid
classDiagram
    class IdentityConfig {
        +identityPortsOf(options) AccountPorts | undefined
        -MIN_HMAC_KEY_LENGTH
        -SHORT_KEY_MESSAGE
        -RECORDER_IN_PRODUCTION_MESSAGE
    }

    class CredentialStores {
        +accounts
        +credentials
        +challenges
        +email
        +hmacKey
    }

    class EmailDeliveryPort {
        +send(message) void
    }

    IdentityConfig --> CredentialStores : "validates and returns"
    IdentityConfig --> EmailDeliveryPort : "rejects recorder in production"
```

**Diagram sources**
- [apps/api/src/identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)

**Section sources**
- [apps/api/src/identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)

### Rate Limiters
The built-in rate limiter is an in-memory fixed-window counter. It does not share state between processes, so it cannot provide global rate limiting in a multi-instance deployment.

Configuration shape:

| Field | Meaning |
|---|---|
| `windowMs` | Length of the fixed window in milliseconds. |
| `limit` | Maximum allowed attempts per key within the window. |
| `now` | Injected clock for deterministic testing. |

Keys are chosen by the caller, so different actions can have separate budgets even for the same actor. Because counters live in process memory, restarting an instance resets limits.

For multi-node deployments, operators should place a reverse proxy or gateway in front of the API if consistent global rate limiting is required, or extend the limiter to use a shared store such as Redis.

**Section sources**
- [apps/api/src/ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

### Email Delivery Backends
The repository currently ships only the recording email backend. It captures outgoing messages in memory so tests can assert recipients, subjects, and bodies. The development seed uses this recorder to verify the account-sign-in flow without a real mail provider.

There is no SMTP, SendGrid, AWS SES, or other production email configuration in this codebase. Production deployment must inject a real `EmailDeliveryPort` implementation. Until one exists, the recording port is rejected in production to prevent silent delivery failures.

Recommended operator steps when adding a provider:

1. Implement `EmailDeliveryPort.send`.
2. Wire it in the composition root alongside the existing database and identity configuration.
3. Remove the recording port from production wiring.
4. Add health checks for outbound connectivity and retry/backoff behavior.
5. Retain audit-safe logging: never log message bodies, one-time codes, or tokens.

**Section sources**
- [apps/api/src/credentials/email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [apps/api/src/identity.ts:40-106](file://apps/api/src/identity.ts#L40-L106)
- [apps/api/src/dev-seed.ts:1-120](file://apps/api/src/dev-seed.ts#L1-L120)

### Containerization Options
The repository does not include Dockerfiles, `docker-compose.yml`, Kubernetes manifests, or any container orchestration artifacts. The workspace is designed around `pnpm`, TypeScript compilation, and Node.js execution.

A reasonable deployment model based on the codebase is:

- Build image: install dependencies with `pnpm install --frozen-lockfile`, run typecheck, and emit JavaScript output.
- Runtime image: Node.js runtime with read-only filesystem access, minimal system libraries, and secrets mounted securely.
- Entrypoint: the compiled API process reading `DATABASE_URL`, `PORT`, `HOST`, and other required environment variables.
- Health endpoint: implement a liveness/readiness probe against an existing or new health route.
- External dependencies: PostgreSQL, optional reverse proxy, optional rate-limiting gateway, and eventual email provider.

Because the API defaults to binding loopback, a reverse proxy or ingress controller is expected to expose it externally. Do not set `HOST=0.0.0.0` unless the surrounding infrastructure provides network-level isolation and TLS termination.

[No sources needed since this section proposes deployment patterns not present in the repository]

### Process Supervision and Resource Requirements
The API is a long-running Node.js process. It owns the PostgreSQL connection pool and shuts it down on close. There is no built-in process manager.

Recommended supervision:

- Use a process supervisor such as systemd, PM2, ECS Task definitions, or Kubernetes Deployments.
- Configure graceful shutdown: stop accepting new connections, drain open requests, close the database pool, then exit.
- Set resource limits for CPU and memory based on workload. Node.js heap usage will grow with concurrent requests, presence state, in-memory rate limits, and buffered logs.
- Enable unhandled rejection and uncaught exception handlers at the process level; the codebase does not define centralized handlers here.
- Use restart policies appropriate to your platform (e.g., exponential backoff for transient failures).

Resource requirements depend on:

- Concurrent WebSocket or streaming clients.
- Presence and collaboration state size.
- Memory-based rate-limiter state.
- Database connection pool size.
- Log volume and retention.

The repository pinns Node.js `>= 26.7.0` and `pnpm@12.14.0`.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/api/src/main.ts:130-200](file://apps/api/src/main.ts#L130-L200)

### Monitoring and Observability
The codebase includes structured audit events but does not expose metrics, tracing, or structured logging to stdout/stderr as a complete observability stack.

What exists:

- Audit events cover invitation creation, acceptance, revocation, membership changes, workspace creation, repository linking, session lifecycle, snapshot review/application, and related targets.
- Audit metadata intentionally excludes tokens, invite material, URLs carrying secrets, and other sensitive data.
- The audit recorder generates event IDs and timestamps.

What is missing:

- Metrics collection (request count, latency, error rate, queue depth).
- Distributed tracing headers or correlation IDs beyond event IDs.
- Structured JSON logging configuration.
- Alerting rules or alert destinations.
- Health or readiness endpoints.

Recommended additions:

1. Add request-scoped correlation IDs propagated to audit events.
2. Emit structured logs with severity, timestamp, service name, host, pid, and request context.
3. Export Prometheus or OpenTelemetry metrics for HTTP status codes, latency percentiles, database pool utilization, and audit event throughput.
4. Add `/healthz` and `/readyz` endpoints for container orchestration.
5. Centralize log shipping to a secure log aggregation system.
6. Define alert thresholds for startup failures, migration errors, database connection failures, high error rates, and slow queries.

**Section sources**
- [apps/api/src/audit.ts:1-102](file://apps/api/src/audit.ts#L1-L102)

### Maintenance Procedures

#### Database Migrations
Migrations are SQL files under `packages/db/migrations` named with a four-digit version prefix followed by a lowercase identifier. The migration runner:

- Creates or reads the `schema_migrations` ledger.
- Rejects duplicate version prefixes.
- Applies migrations in ascending order.
- Records each applied migration atomically with its ledger row.
- Refuses to start if the migrations directory is missing or contains no valid migrations.
- Refuses to start if the database schema version is ahead of the shipped build.

```mermaid
flowchart TD
  Start(["Start API"]) --> ReadLedger["Read schema_migrations"]
  ReadLedger --> ScanDir["Scan migrations directory"]
  ScanDir --> Versions{"Any valid migrations?"}
  Versions -->|No| FailMissing["Throw MigrationDirectoryMissing"]
  Versions -->|Yes| CompareVersions["Compare database version vs shipped version"]
  CompareVersions --> Ahead{"Database ahead?"}
  Ahead -->|Yes| FailAhead["Throw SchemaBehindError"]
  Ahead -->|No| ApplyPending["Apply pending migrations"]
  ApplyPending --> Highest["Compute highest version"]
  Highest --> Success(["Server may listen"])
```

**Diagram sources**
- [apps/api/src/migrate.ts:40-141](file://apps/api/src/migrate.ts#L40-L141)
- [packages/db/src/migrate.ts:40-114](file://packages/db/src/migrate.ts#L40-L114)

Operational procedures:

- Always deploy migrations with the application binary that expects them.
- Never manually edit `schema_migrations`.
- Roll back by deploying the older build only if the database is not already ahead.
- Before rollout, verify the migrations directory exists in the packaged artifact.
- Test migrations against a copy of production data before promotion.

**Section sources**
- [apps/api/src/migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)
- [packages/db/src/migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

#### Backup and Recovery
The persistent data store is PostgreSQL. Recommended backup strategy:

- Use native logical backups (`pg_dump`) or the managed service’s point-in-time recovery.
- Include the `schema_migrations` table in every backup.
- Verify restore procedures regularly.
- Encrypt backups at rest and in transit.
- Retain backups according to compliance requirements.
- Restore to a staging database before applying to production.

Recovery order:

1. Restore the database.
2. Confirm the restored schema version.
3. Deploy the matching application build.
4. Allow the migration runner to apply any missing migrations.
5. Verify health and sample audit events.

[No sources needed since this section describes general PostgreSQL backup practices]

#### System Upgrades
Upgrade procedure:

1. Review migration history and confirm the target schema version.
2. Back up the database.
3. Deploy the new application binary.
4. Verify the process started successfully and migrations completed.
5. Check audit events, basic API routes, and downstream integrations.
6. Monitor error rates and latency after rollout.
7. If the database is ahead of the deployed build, roll back the application binary rather than forcing a downgrade.

The migration layer protects against two dangerous states:

- Running against an empty schema because no migrations were shipped.
- Writing to a database whose schema was upgraded by a newer build.

**Section sources**
- [apps/api/src/migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

### Security Hardening Guidelines
Security-relevant implementation details:

- Default bind address is loopback.
- Required secrets are validated but never echoed.
- The development seed is disabled in production.
- Identity requires a minimum-length HMAC key.
- Audit metadata excludes secrets and invite material.
- Device sessions store hashed token material, not raw tokens.
- Refresh-token rotation is compare-and-swap to prevent replay.

Recommended hardening:

- Run the process as a non-root user.
- Mount only required directories as writable.
- Rotate `DATABASE_URL` secrets using the platform secret manager.
- Rotate `CODEHAVEN_AUTH_HMAC_KEY` by issuing new devices or refreshing tokens as appropriate to the authentication design.
- Rotate `CODEHAVEN_REALTIME_SECRET` by rejecting old tickets and issuing new ones.
- Restrict egress to the database and email provider.
- Terminate TLS at a reverse proxy or load balancer.
- Restrict inbound traffic to known clients or networks.
- Enable audit log export and retention controls.
- Avoid printing stack traces to unauthenticated consumers.

**Section sources**
- [apps/api/src/main.ts:30-120](file://apps/api/src/main.ts#L30-L120)
- [apps/api/src/identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [apps/api/src/dev-seed.ts:1-120](file://apps/api/src/dev-seed.ts#L1-L120)
- [apps/api/src/audit.ts:1-102](file://apps/api/src/audit.ts#L1-L102)
- [apps/api/src/ports.ts:1-120](file://apps/api/src/ports.ts#L1-L120)

### Certificate Management and Secret Rotation
The API does not manage certificates directly. TLS termination should occur outside the process:

- Store TLS certificates in the orchestrator’s secret store.
- Reload certificates at the reverse proxy or edge layer.
- Rotate secrets through the platform’s secret rotation mechanism.
- Restart the API process after rotating `DATABASE_URL`, `CODEHAVEN_AUTH_HMAC_KEY`, or `CODEHAVEN_REALTIME_SECRET`.
- Validate that rotated secrets do not leak into logs or audit payloads.

The codebase avoids leaking secrets by throwing `MissingConfigurationError` with the variable name only, and by refusing to echo connection strings or secret values.

[No sources needed since this section describes operational best practices around secrets not implemented in the repository]

### Scaling Considerations
Scaling considerations derived from the implementation:

- **Stateless API:** Routes compose services over database-backed ports, making horizontal scaling feasible behind a load balancer.
- **Shared state risks:** In-memory rate limiting, presence state, and any future in-process caches require either sticky sessions or a shared backend.
- **Database bottleneck:** All routes ultimately depend on PostgreSQL; tune connection pooling, query performance, and read replicas where supported by the adapter layer.
- **Real-time features:** Real-time tickets require `CODEHAVEN_REALTIME_SECRET`; absent or blank values leave those routes unsupported.
- **Identity features:** Without `CODEHAVEN_AUTH_HMAC_KEY`, identity routes are unsupported.
- **Feature gating:** Several surfaces return `unsupported` when their required configuration or ports are absent.

```mermaid
graph TB
  LB["Load Balancer"] --> Instance1["API Instance 1"]
  LB --> Instance2["API Instance 2"]
  LB --> InstanceN["API Instance N"]
  Instance1 --> DB["PostgreSQL"]
  Instance2 --> DB
  InstanceN --> DB
  Proxy["Reverse Proxy / TLS Terminator"] -. optional .-> LB
```

[No sources needed since this diagram shows conceptual scaling architecture]

### High Availability Patterns
High availability should be designed around the external PostgreSQL service:

- Use a managed primary with failover or synchronous replication.
- Protect against connection spikes with connection pooling.
- Place multiple API instances behind a load balancer.
- Use rolling updates to avoid downtime.
- Add readiness probes so the orchestrator does not send traffic until migrations and the database are ready.
- Plan for region or zone failures at the database layer; the API itself has no built-in failover logic.

[No sources needed since this section describes general HA patterns]

## Dependency Analysis
The runtime dependency chain is shallow:

- `main.ts` depends on the migration runner, Postgres adapter factory, identity configuration, and server.
- `server.ts` depends on services, middleware, rate limiting, and audit recording.
- `migrate.ts` depends on `@codehaven/db` for migration discovery and ledger management.
- `identity.ts` depends on the email delivery port and credential stores.
- `dev-seed.ts` depends on account, workspace, session, lane, and audit services for development setup only.

```mermaid
graph LR
  Main["main.ts"] --> Migrate["migrate.ts"]
  Main --> Server["server.ts"]
  Main --> Identity["identity.ts"]
  Migrate --> DbMigrate["@codehaven/db migrate.ts"]
  Server --> RateLimit["ratelimit.ts"]
  Server --> Audit["audit.ts"]
  Identity --> Email["credentials/email.ts"]
  DevSeed["dev-seed.ts"] --> Services["Collaboration Services"]
```

**Diagram sources**
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)
- [apps/api/src/migrate.ts:1-20](file://apps/api/src/migrate.ts#L1-L20)
- [packages/db/src/migrate.ts:1-20](file://packages/db/src/migrate.ts#L1-L20)
- [apps/api/src/identity.ts:1-30](file://apps/api/src/identity.ts#L1-L30)
- [apps/api/src/ratelimit.ts:1-20](file://apps/api/src/ratelimit.ts#L1-L20)
- [apps/api/src/audit.ts:1-20](file://apps/api/src/audit.ts#L1-L20)
- [apps/api/src/dev-seed.ts:1-40](file://apps/api/src/dev-seed.ts#L1-L40)

**Section sources**
- [apps/api/src/main.ts:1-60](file://apps/api/src/main.ts#L1-L60)
- [apps/api/src/server.ts:1-60](file://apps/api/src/server.ts#L1-L60)
- [apps/api/src/migrate.ts:1-20](file://apps/api/src/migrate.ts#L1-L20)
- [packages/db/src/migrate.ts:1-20](file://packages/db/src/migrate.ts#L1-L20)

## Performance Considerations
Performance guidance grounded in the codebase:

- **Connection pooling:** The composition root owns the database pool. Tune pool size for the expected concurrency and database capacity.
- **Request body limit:** The server enforces a maximum request body size, reducing risk from oversized payloads.
- **Rate limiting:** In-memory counters are cheap but do not scale across processes.
- **Audit writes:** Audit events are append-only and intentionally exclude sensitive data; ensure the audit storage can handle steady-state write volume.
- **Migrations:** Schema changes are applied at startup; long-running migrations can delay server readiness. Schedule them during low-traffic windows or pre-apply them with caution.
- **Development seed:** Disable in production. It performs account, workspace, session, and lane setup through the normal services.

Tuning recommendations:

- Measure database query latency and adjust pool settings accordingly.
- Offload heavy work outside the request path where possible.
- Avoid large response payloads; the server already constrains incoming request bodies.
- Add metrics for request latency, error rates, pool utilization, and audit event throughput.
- Benchmark multi-instance deployments with realistic payload sizes and concurrency.

**Section sources**
- [apps/api/src/main.ts:130-200](file://apps/api/src/main.ts#L130-L200)
- [apps/api/src/ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [apps/api/src/audit.ts:1-102](file://apps/api/src/audit.ts#L1-L102)
- [apps/api/src/dev-seed.ts:1-120](file://apps/api/src/dev-seed.ts#L1-L120)

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Process exits immediately on startup | `DATABASE_URL` is missing or blank. | Supply a valid PostgreSQL connection string. |
| Server listens on an unexpected port | `PORT` is unset or invalid. | Set `PORT` to a valid integer between 0 and 65535. |
| Server is unreachable from another machine | Bound to default loopback host. | Explicitly set `HOST` to the intended interface or terminate TLS at a proxy. |
| Identity/sign-in routes return `unsupported` | `CODEHAVEN_AUTH_HMAC_KEY` is absent or too short. | Provide a non-blank HMAC key of at least 32 characters. |
| Realtime routes return `unsupported` | `CODEHAVEN_REALTIME_SECRET` is absent or blank. | Provide a non-blank secret. |
| Development seed refuses to run | `NODE_ENV=production` or `CODEHAVEN_DEV_SEED=1` in production. | Do not set the development seed flag in production. |
| Migrations fail because the directory is missing | Packaged build omitted `.sql` files. | Ensure `packages/db/migrations` is included in the deployment artifact. |
| Application refuses to start because the database is ahead | A newer build upgraded the schema first. | Deploy the newer build that owns the schema version. |
| Local development cannot connect to Postgres | Embedded Postgres helper is stopped. | Run `node scripts/live-db.mjs up` or start the managed database. |
| One-time codes are recorded but never delivered | Recording email port is wired in production. | Replace the recording port with a real email provider. |

**Section sources**
- [apps/api/src/main.ts:30-200](file://apps/api/src/main.ts#L30-L200)
- [apps/api/src/identity.ts:40-106](file://apps/api/src/identity.ts#L40-L106)
- [apps/api/src/migrate.ts:40-141](file://apps/api/src/migrate.ts#L40-L141)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [apps/api/src/dev-seed.ts:80-120](file://apps/api/src/dev-seed.ts#L80-L120)

## Conclusion
CodeHaven’s operational surface is intentionally small and safety-focused. The API refuses to start without a database, defaults to loopback binding, gates identity and realtime features behind secrets, applies schema migrations before listening, and rejects unsafe development-only configurations in production.

Operators should treat PostgreSQL as the single persistent dependency, add structured logging and metrics, choose a real email provider for production, and rely on a reverse proxy or orchestrator for TLS, process supervision, scaling, and health checks. The repository provides strong guards against common misconfigurations; extending it with production-grade observability and external provider support is the next operational step.