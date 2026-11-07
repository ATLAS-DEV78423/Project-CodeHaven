# Infrastructure Services

<cite>
**Referenced Files in This Document**   
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [errors.ts](file://apps/api/src/errors.ts)
- [audit.ts](file://apps/api/src/audit.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [migrate.ts](file://apps/api/src/migrate.ts)
- [server.ts](file://apps/api/src/server.ts)
- [index.ts](file://apps/api/src/index.ts)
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
This document describes the cross-cutting infrastructure services that support the API: rate limiting, centralized error handling, audit recording, ports abstraction, and database migration management. It explains how these components are composed through dependency injection, how they should be extended for new features, and what operational concerns apply to production deployments.

The codebase favors small, explicit interfaces over shared global state. External dependencies — databases, email delivery, authentication storage, session stores, presence backends, and activity logs — are modeled as typed ports. Business logic depends on those ports rather than concrete implementations, which makes testing straightforward and allows different persistence backends to be swapped without changing route handlers.

## Project Structure
The relevant infrastructure lives under the API application package:

- `apps/api/src/ratelimit.ts` — fixed-window rate limiter.
- `apps/api/src/errors.ts` — typed error envelope builder and HTTP status mapping.
- `apps/api/src/audit.ts` — append-only audit event recorder.
- `apps/api/src/ports.ts` — interface and stored-type definitions for every external dependency.
- `apps/api/src/migrate.ts` — pre-start schema evolution guard.
- `apps/api/src/server.ts` — service composition, port wiring, and request lifecycle integration.
- `apps/api/src/index.ts` — public exports for adapters, services, and configuration shapes.

```mermaid
graph TB
  Client["Client"] --> Server["API server<br/>compose routes and middleware"]
  Server --> Errors["Typed error envelopes"]
  Server --> RateLimiter["Fixed-window rate limiter"]
  Server --> Audit["Audit recorder"]
  Server --> Ports["Ports abstraction"]
  Ports --> DB["Postgres adapter"]
  Ports --> Memory["In-memory adapter"]
```

**Diagram sources**
- [server.ts:1-100](file://apps/api/src/server.ts#L1-L100)
- [index.ts:240-277](file://apps/api/src/index.ts#L240-L277)

**Section sources**
- [index.ts:1-277](file://apps/api/src/index.ts#L1-L277)

## Core Components
The infrastructure surface consists of five tightly coupled but independently testable pieces:

| Component | Responsibility | Configuration shape | Public API |
|---|---|---|---|
| Rate limiter | Enforce per-key request limits using a fixed window | Window duration, limit, injected clock | `check(key)` |
| Error handler | Map domain error codes to HTTP statuses and structured responses | None; uses contracts types | `apiError`, `httpStatusFor`, `unauthorized` |
| Audit recorder | Append immutable system-wide events with timestamps and metadata | Persistence port, time source, optional UUID generator | `record(input)` |
| Ports abstraction | Define stable interfaces for persistence and external systems | Adapter-specific constructors | Typed ports such as `TokenPort`, `WorkspacePort`, `AuditPort` |
| Migration manager | Validate migrations exist and bring the database to the expected schema version | Pool and optional migrations directory | `migrateDatabase(pool)` |

These components are assembled by the server factory so that each feature slice receives only the ports it needs.

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

## Architecture Overview
The API follows a layered approach:

1. Routes receive an HTTP request.
2. Middleware authenticates the caller.
3. Optional rate limiting checks a caller-chosen key.
4. Authorization validates workspace membership and permissions.
5. Service methods perform business logic against typed ports.
6. Auditable actions are recorded through the audit recorder.
7. Errors are converted into typed envelopes with deterministic messages.
8. Port implementations write to Postgres or memory.
9. Before listening, the server runs migrations and refuses to start if the schema is missing or ahead.

```mermaid
sequenceDiagram
  participant C as "Client"
  participant S as "Server"
  participant RL as "Rate Limiter"
  participant A as "Audit Recorder"
  participant P as "Port Implementation"

  C->>S: "HTTP request"
  S->>RL: "check(key)"
  RL-->>S: "allowed or denied"
  S->>P: "Business operation"
  P-->>S: "Result or rejection"
  S->>A: "record(AuditInput)"
  A-->>P: "Persist audit event"
  S-->>C: "Typed success or ApiError response"
```

**Diagram sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

## Detailed Component Analysis

### Rate Limiting System
The rate limiter implements a fixed-window algorithm, not a sliding window. Each key owns its own window start time and attempt count. When the current time reaches or exceeds the configured window duration, the window resets and the next attempt becomes the first request in the new window.

Key characteristics:

- The key is chosen by the caller. The repository keys invitation creation and acceptance per actor and action so unrelated operations do not share a budget.
- A fresh window always admits at least one request. A limit below one is treated as a configuration bug rather than a client failure.
- The clock is injected via `now()`, allowing tests to step deterministically across window boundaries.
- State is held in process memory. There is no distributed token bucket, no shared Redis, and no persistent counters.

Configuration options:

| Option | Type | Meaning |
|---|---:|---|
| `windowMs` | number | Fixed window duration in milliseconds |
| `limit` | number | Maximum allowed attempts per window per key |
| `now` | function returning number | Injected wall-clock used by both decision and reset logic |

Algorithm flow:

```mermaid
flowchart TD
  Start["check(key)"] --> Get["Lookup window for key"]
  Get --> Exists{"Window exists<br/>and not expired?"}
  Exists -->|No| NewWindow["Create window<br/>startedAt = now()<br/>count = 1"]
  NewWindow --> FreshLimit{"limit >= 1?"}
  FreshLimit -->|Yes| Allow["Return true"]
  FreshLimit -->|No| Deny["Return false"]
  Exists -->|Yes| Increment["Increment count"]
  Increment --> Compare{"count <= limit?"}
  Compare -->|Yes| Allow
  Compare -->|No| Deny
```

Operational guidance:

- Use separate keys for distinct operations from the same actor.
- Do not rely on this limiter for globally coordinated throttling across multiple processes because state is local.
- Treat very small limits as configuration errors since the implementation guarantees the first request in a fresh window succeeds.

**Diagram sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

### Centralized Error Handling
All API failures use a single envelope type composed of an HTTP status and a body defined by the contracts package. The error module maps known error codes to their canonical HTTP status codes and provides helpers for common cases.

Supported error codes and their statuses:

| Error code | HTTP status | Typical meaning |
|---|---:|---|
| `unauthorized` | 401 | Authentication is required |
| `forbidden` | 403 | Actor lacks permission |
| `not_found` | 404 | Requested resource is absent |
| `invalid_request` | 400 | Input validation failed |
| `conflict` | 409 | Optimistic concurrency or duplicate identity conflict |
| `rate_limited` | 429 | Client exceeded a configured rate limit |
| `unsupported` | 501 | Capability is known but not implemented |
| `internal` | 500 | Unexpected server-side failure |

Envelope structure:

| Field | Required | Purpose |
|---|---:|---|
| `code` | Yes | Machine-readable error classification |
| `message` | Yes | Human-readable description |
| `details` | No | Optional machine-readable context; contracts cap size |

Design rules:

- Two failures with the same code and no details must produce byte-identical bodies so callers cannot distinguish unknown resources from unauthorized ones when appropriate.
- Details are reserved for rare cases where clients need actionable context, such as optimistic write conflicts.
- The `unauthorized` helper and constant message standardize authentication failures.

Usage pattern:

1. Decide the domain error code inside the service layer.
2. Convert it into an `ApiError` using `apiError`.
3. Return the status and body together so the transport layer can serialize consistently.

**Section sources**
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

### Audit Recording System
The audit subsystem records access-affecting decisions as immutable append-only events. Lane activity, frequent low-consequence changes, and transient state transitions are deliberately excluded so the audit trail remains a focused record of authorization-relevant actions.

Audited actions include invitation and member lifecycle events, workspace creation, repository linking, and session lifecycle changes. The closed union forces maintainers to explicitly opt in any new auditable action.

Audit input fields:

| Field | Required | Purpose |
|---|---:|---|
| `workspaceId` | Yes | Tenant scope |
| `actorUserId` | Yes | Identity performing the action |
| `action` | Yes | Closed union of auditable operations |
| `targetType` | Yes | Resource category such as invitation, member, workspace, repository, session, or participant |
| `targetId` | No | Optional row identifier |
| `metadata` | No | Identifiers, roles, and counts only |
| `eventId` | Generated | Unique event identifier |
| `createdAt` | Generated | ISO timestamp from the injected clock |

Security rule: never place tokens, token hashes, or URLs carrying credentials into metadata. The audit trail is append-only and long-lived; sensitive values belong in short-lived responses or encrypted secrets, not in audit rows.

Recorder behavior:

- Generates a unique event ID unless overridden.
- Stamps the timestamp using an injected time source.
- Defaults empty metadata to an object so every row carries JSON.
- Delegates persistence to `AuditPort.recordAuditEvent`.

```mermaid
classDiagram
  class AuditRecorder {
    +record(input) Promise~void~
  }

  class AuditInput {
    +workspaceId
    +actorUserId
    +action
    +targetType
    +targetId
    +metadata
  }

  class StoredAuditEvent {
    +eventId
    +workspaceId
    +actorUserId
    +action
    +targetType
    +targetId
    +metadata
    +createdAt
  }

  class AuditPort {
    <<interface>>
    +recordAuditEvent(event) Promise~void~
  }

  AuditRecorder --> AuditPort : "persists"
  AuditRecorder --> StoredAuditEvent : "creates"
  AuditInput --> StoredAuditEvent : "transforms"
```

**Diagram sources**
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ports.ts:400-480](file://apps/api/src/ports.ts#L400-L480)

**Section sources**
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ports.ts:400-480](file://apps/api/src/ports.ts#L400-L480)

### Ports Abstraction Layer
The ports file defines the contract between API services and persistence or external systems. Every port is a TypeScript interface describing method signatures and stored data shapes. Concrete adapters implement these interfaces; services depend only on the interfaces.

Major port categories:

| Port group | Examples | Responsibility |
|---|---|---|
| Authentication and sessions | `TokenPort`, `SessionPort`, `MembershipPort`, `MembershipWritePort` | Device tokens, sessions, memberships |
| Accounts and credentials | `AccountPort`, `CredentialPort`, `ChallengePort` | Email accounts, password hashes, OTP challenges |
| Workspaces and invitations | `WorkspacePort`, `InvitationPort` | Workspace lifecycle and invitation acceptance |
| Collaboration surfaces | `LaneEventPorts`, `CommentPorts`, `PresencePorts`, `PlanPort`, `ActivityPort` | Lanes, comments, presence, plans, activity |
| Cross-cutting | `AuditPort`, `RepositoryLinkPort`, `EmailDeliveryPort` | Audit trail, repository identity, email transport |

Stored types mirror database rows, including security-sensitive fields such as hashed tokens, password digests, HMAC-based challenge hashes, and role projections. The documentation in the ports file explains why certain fields are absent, how atomicity is enforced in the adapter, and why some reads require two statements rather than one join.

Important design principles:

- Ports describe operations, not SQL. Adapters translate them into safe statements.
- Atomic decisions live in adapters when race conditions matter, such as inviting, accepting, revoking, rotating refresh tokens, or locking accounts.
- Tokens and secrets are never exposed through ports, audits, or errors unless the contracts require it.
- Omitting a port group causes the corresponding routes to return `unsupported` rather than half-working functionality.

Example port families already present:

- Token rotation uses compare-and-swap semantics keyed by device identifier and refresh hash.
- Invitation acceptance increments usage atomically under constraints preventing replay.
- Credential lockout tracks failed attempts and expiration.
- Email challenges use HMAC-based codes and track consumption and attempt counts.

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [ports.ts:201-500](file://apps/api/src/ports.ts#L201-L500)

### Database Migration System
Before the server listens, the migration manager ensures the database schema matches the build. It performs three safety checks:

1. The migrations directory exists.
2. The database is not ahead of the shipped schema version.
3. At least one migration was applied or recognized so the build is not starting against an empty schema.

Failure modes:

| Condition | Exception | Reason |
|---|---|---|
| Migrations directory missing | `MigrationDirectoryMissing` | A packaged build may have omitted `.sql` files |
| No valid migrations found | `MigrationDirectoryMissing` | Vacuous schema is rejected |
| Database version higher than shipped version | `SchemaBehindError` | An older server must not run against a newer database |
| Ledger table does not exist yet | Not an error | First-start scenario is allowed |

Version discovery:

- Shipped versions are read from filenames matching a strict pattern: four-digit version, underscore, lowercase identifier, `.sql`.
- The database ledger is read from `schema_migrations`; an undefined-table error means no migrations have been applied.
- The highest version determines whether the database is behind, equal, or ahead.

Lifecycle sequence:

```mermaid
sequenceDiagram
  participant Boot as "Application boot"
  participant Mig as "migrateDatabase"
  participant FS as "Filesystem"
  participant PG as "Postgres pool"
  participant DB as "@codehaven/db applyMigrations"

  Boot->>Mig: "Start server"
  Mig->>FS: "Check migrations directory"
  FS-->>Mig: "Exists or throw"
  Mig->>PG: "Read schema_migrations"
  PG-->>Mig: "Ledger or undefined table"
  Mig->>Mig: "Compare database version with shipped version"
  Mig->>DB: "Apply migrations with readApplied ledger"
  DB-->>Mig: "Applied and skipped versions"
  Mig->>Mig: "Reject version zero"
  Mig-->>Boot: "Report applied versions and final version"
```

**Diagram sources**
- [migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

Operational guidance:

- Never ship a build without its migrations directory.
- Upgrade the database first, then deploy the newer server that ships the corresponding migrations.
- If the server starts against a database ahead of its build, stop deployment and upgrade the server instead of forcing writes.
- Keep migration filenames strictly compliant with the enforced pattern so version parsing remains reliable.

**Section sources**
- [migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

### Configuration Patterns, Service Discovery, and Dependency Injection
Configuration and dependency injection follow a consistent pattern:

- Factories accept plain option objects.
- Mutable or testable primitives like clocks and identifiers are injected.
- External dependencies are supplied as port groups rather than individual arguments.
- Missing capabilities are represented by omitting port groups, causing unsupported behavior instead of partial initialization.

Examples:

- The rate limiter takes `windowMs`, `limit`, and `now`.
- The audit recorder takes an `AuditPort`, a time source, and an optional ID generator.
- The server composes port groups such as `ApiPorts`, `InvitationPorts`, and `WorkspacePorts`.
- Adapters expose constructor functions like `createPostgresPorts` and `createMemory*Port`.

Service discovery is intentionally simple: there is no runtime registry. Dependencies are wired at application startup by constructing port implementations and passing them into service factories and the server constructor. This keeps the dependency graph visible in the composition root and avoids hidden globals.

Public exports make it easy for consumers to compose servers with either in-memory or Postgres adapters, while keeping business services such as account creation, invitations, lane events, sessions, comments, presence, and real-time streaming available for testing and reuse.

**Section sources**
- [server.ts:1-200](file://apps/api/src/server.ts#L1-L200)
- [index.ts:1-277](file://apps/api/src/index.ts#L1-L277)

## Dependency Analysis

```mermaid
graph LR
  Server["server.ts"] --> Errors["errors.ts"]
  Server --> Rate["ratelimit.ts"]
  Server --> Audit["audit.ts"]
  Server --> Ports["ports.ts"]
  Index["index.ts"] --> Ports
  Index --> Audit
  Index --> Rate
  Index --> Server
```

Coupling observations:

- The server imports the error envelope, rate limiter, audit recorder, and many port types, making it the central composition point.
- The audit module depends only on the audit port and Node’s UUID generator, keeping it portable and testable.
- The rate limiter has no external dependencies beyond its injected clock.
- The migration module depends on filesystem utilities, a Postgres pool, and the shared `@codehaven/db` migration runner.
- Ports are the primary boundary: business services and routes depend on interfaces, not concrete adapters.

Potential risks:

- The server file is large and composes many feature slices. Adding new cross-cutting concerns should prefer small modules rather than expanding this file.
- The rate limiter is process-local. Scaling horizontally requires a shared backend if global throttling is needed.
- Audit metadata is mutable at the call site before being frozen into a stored event; callers must enforce the no-secret policy.

**Diagram sources**
- [server.ts:1-120](file://apps/api/src/server.ts#L1-L120)
- [index.ts:1-277](file://apps/api/src/index.ts#L1-L277)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

## Performance Considerations
- **Rate limiter:** Each check is O(1) map lookup and increment. Memory grows linearly with the number of active keys. For high cardinality workloads, consider pruning stale windows or moving to a distributed counter.
- **Audit recording:** Writes are append-only and fire after the main operation. In hot paths, consider batching if the audit port supports it, though the current interface is one-event-at-a-time.
- **Error envelopes:** Structured responses avoid expensive exception stacks when possible and keep payloads bounded by the contracts definition.
- **Migrations:** Schema validation runs once at startup. Avoid repeated migration calls in long-running processes.
- **Ports:** Atomic adapter operations prevent extra round trips and reduce race conditions. Prefer single-statement decisions such as invite acceptance and token rotation.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Rate Limits
Symptoms:

- Requests are rejected even when the overall volume seems low.
- Behavior differs between processes.
- Tests cannot observe window resets.

Checks:

- Verify the key distinguishes operations and actors.
- Confirm `windowMs` and `limit` reflect intended thresholds.
- Ensure the injected clock advances past the window boundary in tests.
- Remember that the limiter is process-local; horizontal scaling does not share state.

### Error Responses
Symptoms:

- Clients see inconsistent messages for the same failure.
- Unknown error codes fail to compile.
- Debug details leak sensitive information.

Checks:

- Use `apiError` with the appropriate `ErrorCode`.
- Add a status mapping for any new code to keep the mapping total.
- Reserve `details` for necessary machine-readable context.
- Never log or audit raw tokens, hashes, or credential-bearing URLs.

### Audit Gaps
Symptoms:

- Important actions are missing from the audit trail.
- Metadata contains unexpected sensitive values.
- Event timestamps appear manipulated.

Checks:

- Add new actions to the closed `AuditAction` union.
- Record through `createAuditRecorder.record`.
- Let the recorder generate IDs and timestamps.
- Sanitize metadata to identifiers, roles, and counts only.

### Migration Failures
Symptoms:

- The server refuses to start.
- Deployment fails when upgrading the database.
- Migrations appear ignored.

Checks:

- Confirm the migrations directory exists in the deployed artifact.
- Verify migration filenames match the enforced pattern.
- Check that the database is not ahead of the shipped version.
- Inspect the ledger table and highest version reported by the migration outcome.

**Section sources**
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

## Conclusion
The API’s infrastructure services are intentionally small, explicit, and test-driven. Rate limiting is simple and local, error handling is centralized and deterministic, auditing is append-only and security-conscious, ports isolate persistence from business logic, and migrations protect the database schema at startup. Together, they form a reusable foundation for adding new endpoints safely, swapping backends without rewriting routes, and operating the service predictably in production.

When extending the system:

- Implement new persistence through typed ports.
- Add new auditable actions deliberately to the closed union.
- Use the centralized error envelope for all failures.
- Configure rate limits per key and per operation.
- Run migrations before serving traffic and refuse unsafe schema mismatches.
- Wire dependencies through factory functions in the composition root.

[No sources needed since this section summarizes without analyzing specific files]