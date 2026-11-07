# Database Package

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/db/src/index.ts)
- [migrate.ts](file://packages/db/src/migrate.ts)
- [psql.ts](file://packages/db/src/psql.ts)
- [package.json](file://packages/db/package.json)
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [migrate.test.ts](file://packages/db/test/migrate.test.ts)
- [policies.test.ts](file://packages/db/test/policies.test.ts)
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
The database package provides the PostgreSQL schema evolution layer for the application. It does not contain an ORM or a query builder; instead, it focuses on two responsibilities:

- Applying versioned SQL migrations to evolve the PostgreSQL schema safely and deterministically.
- Providing a Postgres driver that executes SQL through `psql` inside a single transaction per call.

Row-Level Security (RLS) policies are defined in migration files rather than in TypeScript code. The RLS configuration enforces workspace tenant isolation by requiring the API to set connection-scoped session variables before executing application queries. The package also exposes a small public API surface through its index file, which re-exports migration types and functions plus the Postgres driver factory.

This document explains how migrations are discovered, validated, applied, recorded, and tested; how RLS isolates tenants; and how to write new migrations safely. It also clarifies what is intentionally outside this package’s scope: there is no general-purpose SQL helper library here.

## Project Structure
The package is organized into three layers:

| Layer | Location | Responsibility |
|---|---|---|
| Public API | `src/index.ts` | Re-exports migration runner types and the Postgres driver factory. |
| Migration runner | `src/migrate.ts` | Discovers migration files, validates naming, orders versions, creates the ledger table, skips already-applied migrations, and records each migration atomically. |
| Postgres driver | `src/psql.ts` | Spawns `psql`, runs statements in one transaction per call, and reads the migration ledger. |
| Migrations | `migrations/*.sql` | Versioned SQL scripts describing schema changes and RLS policy definitions. |
| Tests | `test/*` | Unit tests for the migration runner and integration-style assertions about RLS policy state across all migrations. |

```mermaid
graph TB
  Index["Public API<br/>src/index.ts"]
  Runner["Migration Runner<br/>src/migrate.ts"]
  Driver["Postgres Driver<br/>src/psql.ts"]
  Ledger["schema_migrations Table"]
  Files["Migration Files<br/>migrations/*.sql"]
  Psql["External psql Process"]

  Index --> Runner
  Index --> Driver
  Runner --> Files
  Runner --> Ledger
  Driver --> Psql
  Driver --> Ledger
```

**Diagram sources**
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

**Section sources**
- [package.json:1-10](file://packages/db/package.json#L1-L10)
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

## Core Components
The package exports two main capabilities:

1. **Migration runner:** `applyMigrations` discovers SQL migration files, sorts them by numeric prefix, ensures uniqueness, creates the migration ledger, skips already-applied versions, and writes each migration together with its ledger record in one executor call.
2. **Postgres driver:** `createPsqlDriver` returns an `execute` function and a `readApplied` function. Both use `psql` with `--single-transaction`, so every call is atomic from Postgres’s perspective.

Key exported types include:

| Type | Purpose |
|---|---|
| `MigrationExecutor` | Runs one SQL string against the database with a human-readable label. |
| `MigrationLedgerReader` | Reads already-applied migration versions from oldest first. |
| `AppliedMigration` | Describes one successfully applied migration. |
| `MigrationResult` | Reports which migrations were applied and which were skipped. |
| `PsqlDriver` | Combines `execute` and `readApplied`. |

The public entry point re-exports only these items. There is no query builder, connection pool, transaction manager, or result mapper in this package.

**Section sources**
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [migrate.ts:10-33](file://packages/db/src/migrate.ts#L10-L33)
- [psql.ts:64-92](file://packages/db/src/psql.ts#L64-L92)

## Architecture Overview
At runtime, the application lifecycle initializes the Postgres driver once and then calls `applyMigrations` during startup. The runner scans the configured migrations directory, builds a sorted list of migration files, and invokes the executor for each pending migration.

Each executor call is a separate `psql` process running in a single transaction. Because the runner concatenates the migration body with the ledger insert before calling the executor, either both succeed or neither succeeds.

```mermaid
sequenceDiagram
  participant App as "Application Startup"
  participant Runner as "applyMigrations"
  participant Driver as "PsqlDriver.execute"
  participant Psql as "psql Process"
  participant DB as "PostgreSQL"

  App->>Runner: "applyMigrations(options)"
  Runner->>Runner: "Scan and sort migration files"
  Runner->>Driver: "CREATE LEDGER"
  Driver->>Psql: "Run DDL in single transaction"
  Psql->>DB: "Execute statement"
  DB-->>Psql: "Success or failure"
  Psql-->>Driver: "Resolved or rejected"
  loop "For each pending migration"
    Runner->>Driver: "Migration SQL + ledger insert"
    Driver->>Psql: "Run batch in single transaction"
    Psql->>DB: "Execute batch"
    DB-->>Psql: "Success or failure"
    Psql-->>Driver: "Resolved or rejected"
  end
  Runner-->>App: "{ applied, skipped }"
```

**Diagram sources**
- [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)
- [psql.ts:17-62](file://packages/db/src/psql.ts#L17-L62)

## Detailed Component Analysis

### Migration Runner
The migration runner implements deterministic, idempotent schema evolution.

#### Naming Convention
Migration files must match the pattern:

| Pattern | Meaning | Example |
|---|---|---|
| Four-digit numeric prefix | Ordered version identifier | `0001`, `0016` |
| Underscore separator | Required between version and name | `_` |
| Lowercase alphanumeric and underscore name | Human-readable descriptor | `row_level_security` |
| `.sql` extension | Script file | `.sql` |

A malformed filename throws immediately, before any migration runs. Duplicate version prefixes are also detected early and reject the entire run.

#### Discovery and Ordering
1. Read all entries in `migrationsDir`.
2. Filter to regular files.
3. Parse each filename.
4. Reject duplicates.
5. Sort by numeric version value.

This means ordering depends on the numeric prefix, not lexicographic filename order.

#### Ledger Creation
Before applying migrations, the runner executes a `CREATE TABLE IF NOT EXISTS` statement for `schema_migrations`. Its columns are:

| Column | Type | Role |
|---|---|---|
| `version` | `text` primary key | Migration version prefix. |
| `name` | `text` | Migration name extracted from the filename. |
| `applied_at` | `timestamptz` | Timestamp supplied by the caller or the current time. |

#### Atomic Recording
For each pending migration, the runner reads the SQL file, obtains a timestamp, and sends one executor call containing:

1. The full migration SQL.
2. A semicolon separator.
3. An `INSERT INTO schema_migrations` statement.

Because the driver runs each executor call in a single transaction, partial application cannot leave the schema inconsistent with the ledger.

#### Skipping Applied Versions
If `readApplied` is provided, the runner treats returned versions as already applied. Already-applied versions appear in the `skipped` list and are not executed again. If no ledger reader is provided, every migration is treated as pending.

#### Rollback Strategy
There is no automatic rollback system. The design follows forward-only migrations:

- New changes go into a new numbered migration file.
- To undo a change, add another migration that reverses the effect.
- Because later migrations may drop and recreate objects (for example, RLS policies), the effective schema is the result of replaying all migrations in order, not the union of their text.

The tests verify that duplicate versions and invalid filenames fail fast, that already-applied versions are skipped, and that the ledger-create statement runs before any migration.

```mermaid
flowchart TD
  Start(["Start applyMigrations"]) --> Scan["Read migrationsDir"]
  Scan --> Parse["Parse filenames"]
  Parse --> Validate{"Valid names?"}
  Validate -->|No| Error["Throw naming error"]
  Validate --> CheckDup["Check duplicate versions"]
  CheckDup --> Dup{"Duplicate version?"}
  Dup -->|Yes| DupError["Throw duplicate version error"]
  Dup -->|No| Sort["Sort by numeric version"]
  Sort --> CreateLedger["Execute CREATE LEDGER"]
  CreateLedger --> LoadApplied["Load applied versions"]
  LoadApplied --> ForEach["For each migration in order"]
  ForEach --> Applied{"Version already applied?"}
  Applied -->|Yes| Skip["Add to skipped"]
  Applied -->|No| Execute["Execute migration + ledger insert"]
  Execute --> Record["Record applied migration"]
  Skip --> Next["Next migration"]
  Record --> Next
  Next --> Done(["Return { applied, skipped }"])
```

**Diagram sources**
- [migrate.ts:35-114](file://packages/db/src/migrate.ts#L35-L114)

**Section sources**
- [migrate.ts:12-33](file://packages/db/src/migrate.ts#L12-L33)
- [migrate.ts:35-57](file://packages/db/src/migrate.ts#L35-L57)
- [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)
- [migrate.test.ts:43-104](file://packages/db/test/migrate.test.ts#L43-L104)
- [migrate.test.ts:106-133](file://packages/db/test/migrate.test.ts#L106-L133)
- [migrate.test.ts:135-154](file://packages/db/test/migrate.test.ts#L135-L154)
- [migrate.test.ts:156-167](file://packages/db/test/migrate.test.ts#L156-L167)
- [migrate.test.ts:169-179](file://packages/db/test/migrate.test.ts#L169-L179)
- [migrate.test.ts:181-191](file://packages/db/test/migrate.test.ts#L181-L191)

### Postgres Driver
The Postgres driver is intentionally thin. It spawns `psql` with arguments that ensure:

- One transaction per execution via `--single-transaction`.
- Quiet mode.
- Unaligned, tuple-only output for easy parsing.
- Failure stop on error.
- Input passed through standard input.

The driver exposes:

| Capability | Behavior |
|---|---|
| `execute(sql, label)` | Runs one SQL string and rejects if `psql` exits with a non-zero status. |
| `readApplied()` | Runs `SELECT version FROM schema_migrations ORDER BY version` and returns trimmed, non-empty lines. |

Errors from `psql` are wrapped with context including the label and stderr. This makes failed migrations easier to diagnose when the underlying Postgres error is long.

```mermaid
classDiagram
  class PsqlDriver {
    +execute(sql, label) Promise~void~
    +readApplied() Promise~string[]~
  }

  class MigrationExecutor {
    <<interface>>
    +execute(sql, label) Promise~void~
  }

  class MigrationLedgerReader {
    <<interface>>
    +readApplied() Promise~string[]~
  }

  PsqlDriver ..|> MigrationExecutor
  PsqlDriver ..|> MigrationLedgerReader
```

**Diagram sources**
- [psql.ts:64-92](file://packages/db/src/psql.ts#L64-L92)
- [migrate.ts:14-20](file://packages/db/src/migrate.ts#L14-L20)

**Section sources**
- [psql.ts:10-62](file://packages/db/src/psql.ts#L10-L62)
- [psql.ts:64-92](file://packages/db/src/psql.ts#L64-L92)

### Row-Level Security Policies
RLS policies are defined in SQL migrations. The central policy migration establishes the workspace tenant boundary using connection session settings:

| Session Setting | Meaning |
|---|---|
| `codehaven.workspace_id` | Tenant/workspace selected by the API. |
| `codehaven.user_id` | Authenticated user account. |
| `codehaven.invitation_token_hash` | Token used for invitation bootstrap operations. |

The intended predicate compares `workspace_id` to `current_setting('codehaven.workspace_id', true)::uuid`. The `true` argument returns `NULL` when the setting is missing, and comparing `NULL` to a UUID column is `NULL`, never `TRUE`. That gives the system its fail-closed property: a connection without workspace context matches no rows.

Later migration `0008_context_setting_null_safety.sql` amends these policies because Postgres can reset a placeholder session setting to an empty string after it has been set once. A bare cast of an empty string to UUID raises error `22P02`. The fix uses `nullif(current_setting(...), '')::uuid`, so an empty setting becomes `NULL` and still denies access rather than throwing.

#### Tables With Workspace Policies
The policy migration enables and forces RLS on workspace-scoped tables such as:

- `memberships`
- `invitations`
- `audit_events`
- `repository_links`

Later migrations extend RLS to additional workspace-scoped tables:

- Control-plane tables in `0010_durable_control_plane.sql`: sessions, session participants, lanes, plan steps, step dependencies, activity events, outbox events.
- Comments in `0011_comments.sql`.
- Presence data in `0012_presence.sql`.
- Memory data in `0013_memory.sql`.
- Lane events in `0015_lane_events.sql`.
- Snapshots in `0016_snapshots.sql`.

#### Tables Without Policies
Some tables deliberately have no RLS policy:

| Table | Reason |
|---|---|
| `users` | Authentication path; workspace context may be absent. |
| `devices` | Authentication path; accessed before workspace selection. |
| `account_credentials` | Authentication path. |
| `email_challenges` | Authentication path. |
| `workspaces` | Gating by membership would recurse through `memberships`; the API handles this check until a safer implementation is added. |

#### Append-Only Audit Tables
For append-only audit-style tables like `audit_events`, `memory_events`, and `lane_events`, the migration defines separate read and append policies rather than a blanket `FOR ALL` policy. This prevents accidental UPDATE or DELETE behavior even though RLS is enabled.

#### Bootstrap Policies
The test suite documents bootstrap policies that allow connections without a workspace context to perform narrow authentication-related actions, such as reading a membership by user ID or accepting an invitation by token hash. These are intentional exceptions to the workspace-isolation rule.

```mermaid
flowchart TD
  Conn["API Connection"] --> SetCtx["Set session settings:<br/>workspace_id, user_id, invitation_token_hash"]
  SetCtx --> Query["Run application query"]
  Query --> Policy["PostgreSQL RLS policy evaluation"]
  Policy --> HasCtx{"Workspace context present?"}
  HasCtx -->|No| Deny["Match is NULL → deny access"]
  HasCtx -->|Yes| CheckTenant{"Row belongs to workspace?"}
  CheckTenant -->|Yes| Allow["Allow access"]
  CheckTenant -->|No| Deny
```

**Diagram sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [policies.test.ts:142-198](file://packages/db/test/policies.test.ts#L142-L198)

**Section sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0011_comments.sql](file://packages/db/migrations/0011_comments.sql)
- [0012_presence.sql](file://packages/db/migrations/0012_presence.sql)
- [0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [policies.test.ts:1-120](file://packages/db/test/policies.test.ts#L1-L120)
- [policies.test.ts:122-198](file://packages/db/test/policies.test.ts#L122-L198)

### Integration with the Application Lifecycle
The package itself does not start the application or manage lifecycle hooks. Instead, it provides the primitives an application should use during startup:

1. Build a `PsqlDriver` with a database URL and optional `psql` path.
2. Call `applyMigrations` with the migrations directory, the driver’s `execute`, and the driver’s `readApplied`.
3. Treat failures as fatal: do not continue serving requests if migrations cannot complete.
4. Use the same database connection for subsequent application queries, ensuring session settings remain available for RLS evaluation.

The runner is designed so a caller whose executor is transactional can treat the whole migration batch as one unit. In this package’s default driver, each executor call is already a single Postgres transaction, but the runner still groups each migration script with its ledger row in one call.

**Section sources**
- [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)
- [psql.ts:10-62](file://packages/db/src/psql.ts#L10-L62)

### Examples

#### Writing a Migration
To evolve the schema:

1. Choose the next unused four-digit version number.
2. Create a file named `<NNNN>_descriptive_name.sql` under `migrations`.
3. Include clear comments explaining intent, assumptions, and any security implications.
4. Make the migration reversible by adding a follow-up migration if needed.
5. Avoid changing existing objects in ways that break earlier migrations unless you explicitly drop and recreate them, as seen in the RLS policy migrations.
6. If adding a workspace-scoped table, enable and force RLS and define appropriate policies.
7. Test the migration by replaying all migrations through the runner or driver.

Example migration paths in this repository:

- Initial identity and workspace schema: [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- RLS baseline: [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- Null-safe context handling: [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)
- Lane worktree changes: [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)

**Section sources**
- [migrate.ts:12-33](file://packages/db/src/migrate.ts#L12-L33)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0014_lane_worktree.sql](file://packages/db/migrations/0014_lane_worktree.sql)

#### Defining an RLS Policy
When defining a new workspace-scoped table:

1. Enable RLS on the table.
2. Force RLS so views or direct role access cannot bypass it.
3. Define a `FOR ALL` policy with matching `USING` and `WITH CHECK` predicates when the table supports both reads and writes.
4. For append-only audit-style tables, define separate read and append policies.
5. Avoid recursing through other policed tables unless you use a secure helper such as a `SECURITY DEFINER` function.
6. Update the policy exclusion lists in tests if a table legitimately needs no policy.

Existing examples:

- Workspace isolation for memberships, invitations, repository links, and audit events: [0005_row_level_security.sql](file://packages/db/migrations/0005_row_level_security.sql)
- Control-plane table policies: [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- Snapshot update policy: [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)

**Section sources**
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0010_durable_control_plane.sql](file://packages/db/migrations/0010_durable_control_plane.sql)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [policies.test.ts:1-120](file://packages/db/test/policies.test.ts#L1-L120)

#### Using the Driver and Runner
Typical usage:

1. Import `createPsqlDriver` and `applyMigrations` from the package.
2. Construct a driver with `databaseUrl` and optionally `psqlPath`.
3. Run `applyMigrations` with `migrationsDir`, `driver.execute`, and `driver.readApplied`.
4. Inspect the returned `applied` and `skipped` arrays for diagnostics.
5. Fail the process if migration execution throws.

Reference paths:

- Driver factory: [psql.ts:64-92](file://packages/db/src/psql.ts#L64-L92)
- Runner API: [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)
- Public exports: [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

**Section sources**
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [psql.ts:64-92](file://packages/db/src/psql.ts#L64-L92)
- [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)

## Dependency Analysis
The package has a small, explicit dependency graph:

```mermaid
graph LR
  Index["src/index.ts"]
  Migrate["src/migrate.ts"]
  Psql["src/psql.ts"]
  NodeFS["node:fs/promises"]
  NodePath["node:path"]
  NodeChild["node:child_process"]
  Migrations["migrations/*.sql"]

  Index --> Migrate
  Index --> Psql
  Migrate --> NodeFS
  Migrate --> NodePath
  Psql --> NodeChild
  Migrate --> Migrations
```

**Diagram sources**
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)
- [migrate.ts:1-10](file://packages/db/src/migrate.ts#L1-L10)
- [psql.ts:1-6](file://packages/db/src/psql.ts#L1-L6)

Coupling is low:

- `migrate.ts` depends only on Node filesystem APIs and path resolution.
- `psql.ts` depends only on child-process spawning.
- `index.ts` is a re-export shim.
- Migrations are plain SQL and have no runtime imports.

Potential circular dependencies are avoided by keeping the runner and driver separate and sharing only TypeScript type aliases.

**Section sources**
- [migrate.ts:1-10](file://packages/db/src/migrate.ts#L1-L10)
- [psql.ts:1-6](file://packages/db/src/psql.ts#L1-L6)
- [index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

## Performance Considerations
- Each migration call spawns a separate `psql` process. This is simple and transactional but adds process overhead.
- The runner reads every migration file from disk during discovery, so large migration directories increase startup I/O.
- Migration files are concatenated with their ledger inserts and sent through `psql` stdin. Large batches increase memory temporarily.
- The driver splits `psql` stdout by newline when reading the ledger. This is lightweight but assumes one version per line.
- RLS policies add runtime predicate evaluation. Their cost is usually small compared to query execution, but overly complex predicates or recursive policy checks can degrade performance.

Recommendations:

- Keep migration files focused and incremental.
- Prefer safe additive changes where possible.
- Avoid expensive DDL during high-traffic startup windows.
- Test migrations against realistic schema sizes.
- Monitor `psql` stderr for slow or failing statements.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Migration runner rejects a filename | Filename does not match `NNNN_name.sql`. | Rename the file to use a four-digit version, lowercase name, and `.sql` extension. |
| Runner reports duplicate version | Two migration files share the same numeric prefix. | Merge or rename one of the files so each version is unique. |
| Migration fails at Postgres level | Invalid SQL, constraint violation, or missing object. | Inspect `psql` stderr reported by the driver. Fix the migration and retry. |
| Authentication fails before workspace selection | A policy unexpectedly requires `codehaven.workspace_id`. | Remove the policy from authentication-path tables such as `users`, `devices`, `account_credentials`, or `email_challenges`. |
| RLS throws error `22P02` | Empty-string session setting is cast to UUID. | Ensure policies use the null-safe form documented in migration `0008`. |
| Second migration run applies everything | No ledger reader was provided. | Supply `driver.readApplied` so the runner can skip already-applied versions. |
| `psql` cannot connect | Wrong database URL or missing binary. | Verify `DATABASE_URL` and `psqlPath`, and confirm `psql` is installed and reachable. |

Relevant implementation details:

- Early validation of filenames and duplicate versions prevents silent misconfiguration.
- The driver wraps `psql` errors with the operation label and stderr content.
- The ledger reader expects one version per line from `psql`’s tuple-only output.

**Section sources**
- [migrate.ts:35-57](file://packages/db/src/migrate.ts#L35-L57)
- [migrate.ts:58-114](file://packages/db/src/migrate.ts#L58-L114)
- [psql.ts:17-62](file://packages/db/src/psql.ts#L17-L62)
- [0005_row_level_security.sql:1-102](file://packages/db/migrations/0005_row_level_security.sql#L1-L102)
- [0008_context_setting_null_safety.sql](file://packages/db/migrations/0008_context_setting_null_safety.sql)

## Conclusion
The database package is a focused infrastructure layer for PostgreSQL schema evolution. It provides:

- A deterministic migration runner that validates, orders, and atomically records migrations.
- A minimal Postgres driver that executes SQL through `psql` in single transactions.
- RLS-based tenant isolation implemented in SQL migrations rather than application code.

It intentionally avoids being a general SQL helper library. Applications should compose business logic around raw SQL or their own query builders while relying on this package for schema evolution and connection-scoped RLS enforcement. When extending the system, keep migrations forward-only, preserve the fail-closed RLS invariant, and rely on the existing tests to catch unintended policy changes.

[No sources needed since this section summarizes without analyzing specific files]