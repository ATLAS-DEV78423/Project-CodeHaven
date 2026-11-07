# External System Integrations

<cite>
**Referenced Files in This Document**
- [main.ts](file://apps/api/src/main.ts)
- [server.ts](file://apps/api/src/server.ts)
- [postgres.ts](file://apps/api/src/adapters/postgres.ts)
- [postgres-context.ts](file://apps/api/src/adapters/postgres-context.ts)
- [identity.ts](file://apps/api/src/identity.ts)
- [email.ts](file://apps/api/src/credentials/email.ts)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [realtime.ts](file://apps/api/src/realtime.ts)
- [realtime-stream.ts](file://apps/api/src/realtime-stream.ts)
- [index.ts](file://packages/db/src/index.ts)
- [psql.ts](file://packages/db/src/psql.ts)
- [repository.ts](file://packages/contracts/src/repository.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [schemas.ts](file://packages/contracts/src/schemas.ts)
</cite>

## Update Summary
**Changes Made**
- Updated Git contract definitions section with enhanced security boundaries for bridge communication
- Added SHA-1 commit validation requirements and remote name sanitization details
- Documented deterministic ref naming scheme preventing arbitrary client-controlled refs
- Enhanced security considerations for Git bridge communication protocols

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
This document explains how CodeHaven integrates with external systems today and where integration points remain open for future providers. The current repository implements:

- A Node.js API server backed by a single PostgreSQL database.
- Local Git workspace coordination through a local bridge process with enhanced security boundaries; it does not call GitHub, GitLab, or Bitbucket directly.
- An email delivery abstraction currently implemented as an in-memory recorder for development and tests.
- Internal authentication using device tokens, hashed credentials, and HMAC-based one-time codes.
- Realtime notifications over Server-Sent Events with short-lived signed tickets.
- Row-Level Security policies enforcing workspace isolation on selected tables.
- In-memory fixed-window rate limiting and request-size limits.

External integrations that are **not yet implemented** include provider-specific Git hosting (GitHub, GitLab, Bitbucket), SMTP or third-party email backends, OAuth identity providers, outbound webhooks, and distributed rate limiting. Where the codebase defines interfaces suitable for such providers, this document describes them and the security constraints they must satisfy.

## Project Structure
CodeHaven is organized as a monorepo. The backend lives under `apps/api`, shared domain types under `packages/contracts`, migrations and a `psql` driver under `packages/db`, and additional logic under collaboration, memory, context, index, and agent packages. The vendored editor tree under `vscode/` is reference material and is not imported from this repository.

```mermaid
graph TB
  Client["Client"] --> ApiServer["API HTTP Server<br/>apps/api/src/server.ts"]
  ApiServer --> CompositionRoot["Composition Root<br/>apps/api/src/main.ts"]
  CompositionRoot --> PostgresAdapter["PostgreSQL Ports<br/>apps/api/src/adapters/postgres.ts"]
  PostgresAdapter --> PgPool["pg Pool"]
  PostgresAdapter --> RLS["Row-Level Security<br/>migrations/0005_row_level_security.sql"]
  CompositionRoot --> IdentityGroup["Identity Group<br/>apps/api/src/identity.ts"]
  IdentityGroup --> EmailPort["Email Delivery Port<br/>apps/api/src/credentials/email.ts"]
  ApiServer --> RateLimiter["Fixed-Window Rate Limiter<br/>apps/api/src/ratelimit.ts"]
  ApiServer --> RealtimeTicket["Realtime Ticket Signing<br/>apps/api/src/realtime.ts"]
  ApiServer --> Stream["SSE Realtime Stream<br/>apps/api/src/realtime-stream.ts"]
  ApiServer --> Contracts["Wire Contracts<br/>packages/contracts/src/*"]
  CompositionRoot --> MigrationDriver["Migration Driver<br/>packages/db/src/psql.ts"]
```

**Diagram sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [postgres.ts:1-120](file://apps/api/src/adapters/postgres.ts#L1-L120)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [package.json:1-30](file://package.json#L1-L30)
- [main.ts:1-200](file://apps/api/src/main.ts#L1-L200)

## Core Components
The integration surface is intentionally small at this stage. The composition root refuses to start without a database URL, binds only to loopback by default, and constructs one shared PostgreSQL pool. All adapters compose through port interfaces so storage can be swapped, although only PostgreSQL is wired today.

Key responsibilities:

| Area | Current State | Integration Point |
|---|---|---|
| Database connectivity | PostgreSQL via `pg` connection pool | Connection string, host binding, shutdown lifecycle |
| Database schema | Migrations applied before listening | `psql` driver and migration ledger |
| Tenant isolation | Row-Level Security policies on selected tables | Workspace-scoped session settings |
| Authentication | Device tokens, hashed credentials, HMAC OTPs | No external identity provider configured |
| Email delivery | Recording adapter stores messages in memory | `EmailDeliveryPort` is the extension point |
| Repository identity | Canonical remote URL normalization | Bridge proposes identity; client performs checkout locally |
| Notifications | SSE stream plus optional lane-event hints | No webhook publisher |
| Rate limiting | In-memory fixed window per action key | Not shared across processes |
| Realtime access | HMAC-signed ticket with two-minute TTL | No third-party realtime provider |

**Section sources**
- [main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [postgres.ts:1-120](file://apps/api/src/adapters/postgres.ts#L1-L120)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)

## Architecture Overview
The API starts by validating required configuration, applying database migrations, creating the PostgreSQL-backed ports, composing the identity group when its secret is present, optionally seeding development data, and then starting the HTTP server. The server composes routes from typed ports rather than calling database helpers directly.

```mermaid
sequenceDiagram
    participant Proc as "Process"
    participant Main as "startApi<br/>main.ts"
    participant Pool as "pg Pool"
    participant Migrate as "applyMigrations<br/>packages/db/src"
    participant Adapter as "createPostgresPorts<br/>postgres.ts"
    participant Identity as "identityPortsOf<br/>identity.ts"
    participant Server as "createApiServer<br/>server.ts"
    participant Http as "HTTP Listener"

    Proc->>Main: Read environment variables
    Main->>Main: Validate DATABASE_URL, PORT, HOST
    Main->>Pool: Construct connection pool
    Main->>Migrate: Apply pending migrations
    Migrate-->>Main: Success or startup failure
    Main->>Adapter: Create shared PostgreSQL ports
    Main->>Identity: Compose identity group if HMAC key exists
    Identity-->>Main: Account ports or undefined
    Main->>Server: Wire route ports and optional realtime secret
    Server->>Http: Bind loopback listener
    Http-->>Proc: Listening URL
```

**Diagram sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [postgres.ts:1-120](file://apps/api/src/adapters/postgres.ts#L1-L120)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)

## Detailed Component Analysis

### Git Hosting Provider Integrations
#### Current Behavior
CodeHaven does not integrate directly with GitHub, GitLab, or Bitbucket. Instead, it treats repositories as local workspaces coordinated through a local bridge process with enhanced security boundaries. The workspace bootstrap path receives a canonical repository identity from the client, shows it to the user, and records confirmation. Source code, prompts, transcripts, and provider credentials do not enter the backend.

The contract normalizes remotes into a credential-free canonical form. Supported schemes include `http`, `https`, `ssh`, `git`, and `file`. SCP-like forms and Windows drive paths are accepted where safe. Userinfo, including personal access tokens embedded in HTTPS URLs, is deliberately stripped.

**Updated** The Git bridge communication now includes comprehensive security boundaries:

- **SHA-1 Commit Validation**: All commit references must be exactly 40-character lowercase hexadecimal strings matching the pattern `/^[0-9a-f]{40}$/`, preventing injection attacks through malformed commit hashes.
- **Remote Name Sanitization**: Remote names are restricted to pre-configured git remote names using the pattern `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`, with length limits of 1-64 characters. This prevents path traversal attacks and argument injection through malicious remote specifications.
- **Deterministic Ref Naming Scheme**: Snapshot references follow the strict format `refs/cosession/${sessionId}/${laneId}/${snapshotId}`, generated by the `snapshotRefFor` function. Clients cannot choose arbitrary ref locations, preventing ref hijacking and namespace pollution attacks.

```mermaid
flowchart TD
  Start(["Client proposes remote"]) --> Normalize["Canonicalize remote URL"]
  Normalize --> Scheme{"Scheme supported?"}
  Scheme -->|No| Reject["Reject unsupported scheme"]
  Scheme -->|Yes| Strip["Strip userinfo and default port"]
  Strip --> Path["Normalize path and .git suffix"]
  Path --> HostCheck{"Host and path valid?"}
  HostCheck -->|No| Reject
  HostCheck -->|Yes| Proposal["Return canonical identity"]
  Proposal --> Confirm["User confirms repository identity"]
  Confirm --> Record["Record confirmed branch and commit"]
  
  subgraph "Bridge Security Boundaries"
    SHA["SHA-1 Commit Validation<br/>40-char lowercase hex"]
    Remote["Remote Name Sanitization<br/>Pre-configured names only"]
    Ref["Deterministic Ref Naming<br/>refs/cosession/session/lane/snapshot"]
  end
  
  Record --> SHA
  Record --> Remote
  Record --> Ref
```

**Diagram sources**
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [git.ts:1-50](file://packages/contracts/src/git.ts#L1-L50)

#### GitHub, GitLab, and Bitbucket Integration Plan
The repository currently lacks provider SDKs, OAuth application registration, webhook receivers, and provider-specific synchronization workers. A future provider integration should:

1. Add a provider interface behind the existing `RepositoryLinkPort` or a new provider port.
2. Keep source fetches local whenever possible; upload only metadata such as canonical URLs, branches, and commits.
3. Store provider access tokens in a dedicated secret store and never log them.
4. Use provider APIs for repository discovery, branch listing, and pull-request status.
5. Treat the local bridge as the authoritative executor for Git operations.
6. Model events consistently with the existing lane-event and activity models.
7. Apply the same security boundaries used in bridge communication: validate all external inputs, sanitize paths, and use deterministic naming for internal resources.

At present, repository identity validation already prevents accidental transport of provider secrets through the canonical URL path.

**Section sources**
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [git.ts:1-50](file://packages/contracts/src/git.ts#L1-L50)
- [git.ts:36-37](file://packages/contracts/src/git.ts#L36-L37)

### Database Connectivity and PostgreSQL Configuration
#### Connection Pooling
The composition root constructs a single `pg.Pool` from `DATABASE_URL`. The pool is shared by every PostgreSQL-backed port, created before the server listens, closed on startup failure, and closed during shutdown after stopping the HTTP listener. There is no per-route pool and no fallback to a memory store.

Important operational implications:

- The connection string is required at startup.
- The default host is loopback, not a wildcard interface.
- The default port is `8080`.
- The process exits non-zero when configuration or migration fails before listening.
- Shutdown closes all connections and ends the pool idempotently.

#### SSL Configuration
SSL behavior is delegated to the PostgreSQL connection string and the underlying `pg` driver. The current implementation passes the full connection string to the pool constructor. To enable TLS:

- Set `sslmode=require`, `verify-ca`, or `verify-full` in the connection string.
- Supply certificates through the driver’s standard connection options if needed.
- Ensure the deployed certificate authority is trusted by the runtime.
- Avoid logging the connection string, because it may contain passwords and certificate paths.

#### Row-Level Security Policies
Row-Level Security is enabled for four tables: `memberships`, `invitations`, `repository_links`, and `audit_events`. The API sets tenant-scoped session settings inside transactions so the policy predicate reads `codehaven.workspace_id`. Missing context results in zero rows matched — a fail-closed design.

Authentication-related tables (`users`, `devices`, `account_credentials`, `email_challenges`) are intentionally not workspace-policed because authentication occurs before a workspace is known.

```mermaid
flowchart TD
  Conn["Database Connection"] --> Tx["Begin Transaction"]
  Tx --> SetCtx["Set session context<br/>workspace_id, user_id"]
  SetCtx --> Query["Execute Policy-Gated Statement"]
  Query --> RLS{"Workspace matches?"}
  RLS -->|Yes| Commit["Commit Transaction"]
  RLS -->|No| Deny["Match Zero Rows<br/>Fail Closed"]
  Commit --> Release["Release Connection"]
  Deny --> Rollback["Rollback on Error"]
  Rollback --> Release
```

**Diagram sources**
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)

#### Migration Driver
The migration driver shells out to `psql` with tuple-only output and single-transaction execution. It executes SQL and reads the `schema_migrations` table to determine applied versions. Failures include missing binaries, bad URLs, and failed statements.

```mermaid
sequenceDiagram
    participant App as "Application"
    participant Driver as "createPsqlDriver"
    participant Psql as "psql Process"
    participant DB as "PostgreSQL"

    App->>Driver: execute(sql, label)
    Driver->>Psql: Spawn with -A -t --single-transaction
    Psql->>DB: Run statement
    DB-->>Psql: Output or error
    Psql-->>Driver: stdout or stderr
    Driver-->>App: Resolve or reject
```

**Diagram sources**
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

**Section sources**
- [main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [postgres.ts:1-120](file://apps/api/src/adapters/postgres.ts#L1-L120)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

### Email Delivery Backends
#### Current Backend
The active email implementation is a recording adapter. Its `send` method appends outgoing messages to an array for assertions and development inspection. It is used by the identity group and development seed.

#### Extension Point
`EmailDeliveryPort` defines a single asynchronous `send` method receiving normalized recipient, subject, and body. The identity layer owns the port wiring; swapping SMTP, SES, SendGrid, or another provider must not change account service calls.

#### SMTP Configuration Guidance
Although SMTP is not implemented in this tree, a provider implementation should:

- Accept host, port, encryption mode, username, password, sender address, and optional TLS CA configuration through a deployment secret.
- Normalize recipients once, using the existing `normalizeEmail` function.
- Reject blank recipients and oversized bodies at the boundary.
- Retry transient network failures with bounded retries and exponential backoff.
- Record delivery outcomes without including message bodies or credentials.
- Guard against production running with the recording adapter.

#### Template Customization
The current message payload carries a plain text body. Template customization would need to:

- Introduce a template resolver or formatter behind the same port contract.
- Keep localized strings out of audit logs and telemetry.
- Allow operators to configure sender names, subjects, and body templates through secrets or configuration, not source code.
- Preserve the rule that one-time codes exist only in the delivery channel itself.

**Section sources**
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [main.ts:1-200](file://apps/api/src/main.ts#L1-L200)

### Authentication Service Integrations
#### Current Flow
Authentication is internal:

1. Clients authenticate with device tokens or credentials.
2. Access and refresh tokens are stored as hashes.
3. One-time codes are generated and verified using an HMAC key.
4. The identity group is absent unless `CODEHAVEN_AUTH_HMAC_KEY` is present and long enough.
5. Production refuses the recording email adapter.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Routes as "Auth Routes<br/>server.ts"
    participant Identity as "Account Ports<br/>identity.ts"
    participant Stores as "Credential Stores"
    participant Email as "Email Delivery Port"

    Client->>Routes: Request sign-in or register
    Routes->>Identity: Resolve account ports
    Identity-->>Routes: Ports or unsupported
    Routes->>Stores: Verify or issue credential
    Routes->>Email: Deliver verification code
    Email-->>Routes: Acknowledge recorded or sent
    Routes-->>Client: Auth result
```

**Diagram sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)

#### OAuth and Identity Providers
There is no OAuth client, token exchange, or third-party identity provider integration. A future integration should:

- Implement an OIDC or provider-specific client behind a pluggable identity adapter.
- Exchange provider tokens for CodeHaven device tokens.
- Map provider identities to users and memberships.
- Support authorization flows initiated by clients or server-side callbacks.
- Never persist provider tokens in the same tables as CodeHaven credentials.
- Enforce least privilege scopes and rotate provider secrets regularly.

**Section sources**
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [main.ts:1-200](file://apps/api/src/main.ts#L1-L200)

### Webhook Configurations and Event Subscriptions
#### Current Notification Mechanism
Notifications use Server-Sent Events. A client connects to a workspace-scoped stream, presents a signed realtime ticket, and receives activity events. The stream periodically re-checks membership to close connections belonging to removed members. Lane events have a separate durable cursor and can be announced as hints.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Stream as "SSE Stream<br/>realtime-stream.ts"
    participant Ticket as "Ticket Verifier<br/>realtime.ts"
    participant Activity as "Activity Port"
    participant Membership as "Membership Port"

    Client->>Stream: Connect with Last-Event-ID
    Stream->>Ticket: Verify HMAC ticket
    Ticket-->>Stream: Valid claims or rejected
    Stream->>Activity: Poll activity events
    Stream->>Membership: Recheck membership
    Membership-->>Stream: Active or removed
    Stream-->>Client: Event frames or heartbeat
```

**Diagram sources**
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)

#### Webhook Strategy
Outbound webhooks are not implemented. When adding them, consider:

- A dedicated worker consuming lane events or activity events.
- Signed payloads with short expiration.
- Per-workspace destination configuration.
- Retry queues with idempotency keys.
- Dead-letter handling for permanently failing endpoints.
- Audit logging of delivery attempts without sensitive payload content.

**Section sources**
- [realtime-stream.ts:1-200](file://apps/api/src/realtime-stream.ts#L1-L200)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)

### API Rate Limiting
Rate limiting is currently an in-memory fixed-window limiter keyed by caller-chosen strings. The server uses it for invitation creation and acceptance. It is process-local, so multi-instance deployments share no budget.

```mermaid
flowchart TD
  Start(["Rate limit check"]) --> Lookup["Lookup window by key"]
  Lookup --> Fresh{"Fresh window?"}
  Fresh -->|Yes| Reset["Reset count to 1"]
  Fresh -->|No| Inc["Increment count"]
  Reset --> Allowed{"Count within limit?"}
  Inc --> Allowed
  Allowed -->|Yes| Allow["Allow request"]
  Allowed -->|No| Deny["Reject request"]
```

**Diagram sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

For external-facing APIs, add:

- Global per-IP or per-client limits.
- Endpoint-specific stricter limits for authentication and invitation endpoints.
- Persistent counters for multi-process deployments.
- Headers indicating remaining quota.
- Backpressure for realtime streams.

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

## Dependency Analysis
The backend depends on a small set of external libraries and internal packages:

| Dependency | Role | Notes |
|---|---|---|
| `pg` | PostgreSQL driver and connection pooling | Used by the API and adapters |
| `@node-rs/argon2` | Password hashing | Used by credential services |
| `@codehaven/contracts` | Shared wire shapes | Imported by server, contracts, and adapters |
| `@codehaven/collaboration-domain` | Authorization and collaboration rules | Used by server and services |
| `@codehaven/db` | Migration and psql driver exports | Used by composition root and migrations |
| Other workspace packages | Collaboration, memory, context, index, agent contracts | Wired through ports |

```mermaid
graph LR
  Api["@codehaven/api"] --> Contracts["@codehaven/contracts"]
  Api --> Collaboration["@codehaven/collaboration-domain"]
  Api --> Memory["@codehaven/memory-core"]
  Api --> Context["@codehaven/context-core"]
  Api --> Index["@codehaven/index-core"]
  Api --> Agent["@codehaven/agent-core"]
  Api --> Db["@codehaven/db"]
  Api --> Pg["pg"]
  Api --> Argon2["@node-rs/argon2"]
```

**Diagram sources**
- [api package.json:1-25](file://apps/api/package.json#L1-L25)
- [db package.json:1-10](file://packages/db/package.json#L1-L10)

**Section sources**
- [api package.json:1-25](file://apps/api/package.json#L1-L25)
- [db package.json:1-10](file://packages/db/package.json#L1-L10)

## Performance Considerations
- Use a production-grade connection pool tuned for concurrency, maximum connections, idle timeout, and statement timeout.
- Keep queries parameterized and avoid unbounded joins across tenant boundaries.
- Monitor connection exhaustion, slow queries, and lock contention.
- For realtime streams, tune poll intervals, recheck intervals, heartbeat intervals, and batch sizes according to event volume and client reconnect patterns.
- For email delivery, buffer outgoing messages and respect provider rate limits.
- For rate limiting, move from in-memory to a shared store such as Redis when deploying multiple instances.
- For Git provider integrations, cache repository metadata where appropriate but always validate freshness and permissions.
- For Git bridge operations, the SHA-1 validation and deterministic ref naming provide strong guarantees but add validation overhead; monitor performance impact in high-throughput scenarios.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common integration issues and their likely causes:

| Symptom | Likely Cause | Recommended Action |
|---|---|---|
| API refuses to start | Missing `DATABASE_URL` | Supply the variable; do not log its value |
| API binds unexpectedly | `HOST` changed from loopback | Review deployment configuration |
| Authentication routes return unsupported | Missing or short `CODEHAVEN_AUTH_HMAC_KEY` | Provide a sufficiently long key or disable the identity surface intentionally |
| Production rejects identity wiring | Recording email adapter is wired in production | Replace with a real provider |
| Migrations fail | Missing `psql`, invalid connection string, or SQL error | Inspect stderr and migration output |
| Row-Level Security denies all rows | Missing `codehaven.workspace_id` context | Ensure operations run through the context helper |
| Realtime stream disconnects immediately | Invalid or expired HMAC ticket | Verify signing secret and ticket lifetime |
| Rate limit rejects legitimate requests | Too narrow per-action key or too low limit | Adjust window, limit, and key strategy |
| Git identity mismatch | Non-canonical remote or different credentials | Normalize and confirm the exact canonical identity |
| Bridge operation fails with SHA-1 validation error | Malformed commit hash | Ensure commit references are exactly 40-character lowercase hexadecimal strings |
| Remote name rejected | Invalid remote specification | Use only pre-configured git remote names matching the allowed pattern |
| Ref creation fails | Client attempted arbitrary ref location | Use the `snapshotRefFor` function to generate deterministic refs |

**Section sources**
- [main.ts:1-200](file://apps/api/src/main.ts#L1-L200)
- [identity.ts:1-106](file://apps/api/src/identity.ts#L1-L106)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)
- [postgres-context.ts:1-115](file://apps/api/src/adapters/postgres-context.ts#L1-L115)
- [realtime.ts:1-200](file://apps/api/src/realtime.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [git.ts:1-50](file://packages/contracts/src/git.ts#L1-L50)

## Conclusion
CodeHaven's external integration surface is intentionally conservative. The backend persists state in PostgreSQL with row-level tenant isolation, authenticates internally, delivers emails through a swappable port, and exposes realtime updates over SSE. Git hosting provider integrations, SMTP providers, OAuth identity providers, outbound webhooks, and distributed rate limiting are not yet implemented.

When extending the system, preserve these principles:

- Credentials never leave the machine that owns them unless absolutely necessary.
- External secrets are supplied through deployment configuration and never logged.
- Network defaults are restrictive: loopback binding, minimal feature enablement, and explicit opt-in.
- Failure modes are fail-closed: missing context denies access, missing features return unsupported, and production refuses unsafe development wiring.
- Persistence and authorization remain the source of truth; external providers supply auxiliary state or actions.
- All external inputs must be validated and sanitized, following the enhanced security boundaries established in Git bridge communication: SHA-1 commit validation, remote name sanitization, and deterministic ref naming prevent injection attacks and maintain system integrity.