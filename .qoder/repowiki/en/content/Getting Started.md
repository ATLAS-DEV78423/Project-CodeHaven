# Getting Started

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [package.json](file://package.json)
- [CONTRIBUTING.md](file://CONTRIBUTING.md)
- [apps/api/package.json](file://apps/api/package.json)
- [apps/api/src/main.ts](file://apps/api/src/main.ts)
- [apps/api/src/migrate.ts](file://apps/api/src/migrate.ts)
- [scripts/live-db.mjs](file://scripts/live-db.mjs)
- [packages/db/migrations/0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [What CodeHaven Is](#what-codehaven-is)
3. [Prerequisites](#prerequisites)
4. [Installation](#installation)
5. [First Run](#first-run)
6. [Quick Start Tutorial](#quick-start-tutorial)
7. [Troubleshooting](#troubleshooting)
8. [Next Steps](#next-steps)

## Introduction
This guide helps you install, configure, and run CodeHaven locally so you can explore its collaborative sessions and agent lanes. It is written for newcomers but includes the precise environment details experienced developers need to get productive quickly.

## What CodeHaven Is
CodeHaven is a VS Code-derived desktop IDE where people and their locally run coding agents collaborate in shared, Git-backed sessions. The backend coordinates identities, workspaces, plans, memory, review state, and durable lane events — while repository source, prompts, transcripts, and provider credentials stay local. Data moves through Git; coordination moves through durable events.

The current repository is a platform monorepo. The editor tree under `vscode/` is vendored for reference only; the product lives in the extension, bridge, API, and packages.

**Section sources**
- [README.md:1-19](file://README.md#L1-L19)
- [README.md:80-99](file://README.md#L80-L99)

## Prerequisites
Before installing CodeHaven, prepare your machine with these tools.

| Tool | Required version | Why it matters |
|---|---:|---|
| Node.js | `>= 26.7.0` | The repository’s engine constraint and CI run on this line. |
| pnpm | `12.14.0` | Pinned by `packageManager`; use Corepack or an installer that matches it. |
| Git | Any recent version | Cloning the repository and using the Git-backed session model. |
| PostgreSQL-compatible database | A running instance reachable as a connection string | The API requires `DATABASE_URL` at startup and applies migrations before listening. |
| VS Code | A recent stable release | The first-party extension runs inside the editor. |

### Windows-specific note
Enable **Developer Mode** before installing dependencies. pnpm creates package links with symlinks; without Developer Mode, Windows can refuse them silently, making the install appear successful while workspace resolution fails. If you cannot enable Developer Mode, run the installation from an Administrator shell.

**Section sources**
- [README.md:21-37](file://README.md#L21-L37)
- [package.json:1-12](file://package.json#L1-L12)
- [CONTRIBUTING.md:12-23](file://CONTRIBUTING.md#L12-L23)

## Installation
Follow these steps in order.

1. Clone the repository:
   ```bash
   git clone https://github.com/ATLAS-DEV78423/Project-CodeHaven.git
   cd Project-CodeHaven
   ```

2. Install dependencies:
   ```bash
   pnpm install --frozen-lockfile
   ```
   Do not skip this step. The dependency tree is not committed; `pnpm install` creates the workspace links that make `@codehaven/*` packages resolve.

3. Verify the toolchain:
   ```bash
   pnpm lint
   pnpm format:check
   pnpm typecheck
   pnpm test
   ```
   These are the project’s definition of done. At present, some tests bind Unix domain sockets and will fail on Windows; this is expected until those suites are adapted.

4. Prepare a PostgreSQL-compatible database. You have two options:

   - Use the built-in live database helper (no Docker required):
     ```bash
     node scripts/live-db.mjs up
     ```
     This initializes a Postgres cluster in `.local/postgres`, creates the application role, creates the `codehaven_test` database, prints a `DATABASE_URL`, and stays in the foreground as the supervisor. Stop it later with:
     ```bash
     node scripts/live-db.mjs down
     ```

   - Provide your own PostgreSQL server and set `DATABASE_URL` to a valid connection string. The API expects a pool-backed PostgreSQL database because every adapter reads and writes through `pg`.

**Section sources**
- [README.md:39-64](file://README.md#L39-L64)
- [CONTRIBUTING.md:25-60](file://CONTRIBUTING.md#L25-L60)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [apps/api/package.json:16-21](file://apps/api/package.json#L16-L21)

## First Run
CodeHaven’s API enforces a strict startup contract: configuration is validated, migrations are applied, the schema is wired into ports, development seed data can be created, and only then does the HTTP server begin listening.

### Start the API
Set the database URL and start the API:
```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  pnpm --filter @codehaven/api start
```

If you used the live database helper, copy the `DATABASE_URL` printed by `node scripts/live-db.mjs up`.

The API defaults to port `8080` on loopback address `127.0.0.1`. You can override both through `PORT` and `HOST`. Because the default host is loopback, the server intentionally does not bind all network interfaces unless you explicitly name one.

When successful, the process writes a message identifying the bound URL. On failure, it logs the error name and message and exits with status code 1.

### Apply migrations automatically
You do not need to run migrations manually. The API calls the migration layer before listening. It scans the shipped migrations directory, compares the database’s ledger version with the build’s highest migration, applies missing migrations, and refuses to start if no migrations are found or if the database is ahead of this build.

### Optional development seed
For a guided first run, you can ask the API to create sample identity, workspace, membership, session, and lane data. This is disabled by default and blocked in production. To enable it:

1. Set `CODEHAVEN_DEV_SEED=1`.
2. Provide `CODEHAVEN_DEV_SEED_PASSWORD`.
3. Optionally provide `CODEHAVEN_DEV_SEED_BASE_COMMIT`.

The seed uses the same ports the routes serve, so a misconfiguration prevents the server from starting rather than leaving it partially seeded.

```mermaid
flowchart TD
    Start["Start API process"] --> ReadEnv["Read DATABASE_URL, PORT, HOST, optional seed flags"]
    ReadEnv --> ValidateEnv{"Required values present?"}
    ValidateEnv -->|No| FailConfig["Fail with MissingConfigurationError"]
    ValidateEnv -->|Yes| CreatePool["Create pg Pool"]
    CreatePool --> Migrate["Apply migrations against schema_migrations"]
    Migrate --> SchemaOk{"Schema ready?"}
    SchemaOk -->|No| FailMigration["Fail with MigrationDirectoryMissing or SchemaBehindError"]
    SchemaOk -->|Yes| BuildPorts["Build PostgreSQL adapters"]
    BuildPorts --> SeedCheck{"Development seed requested?"}
    SeedCheck -->|Yes| SeedData["Seed accounts, workspaces, memberships, sessions, lanes"]
    SeedCheck -->|No| SkipSeed["Skip seed"]
    SeedData --> StartServer["Create HTTP server and listen"]
    SkipSeed --> StartServer
    StartServer --> Listening["Process writes bound URL and stays alive"]
```

**Diagram sources**
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [apps/api/src/migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

**Section sources**
- [apps/api/src/main.ts:23-200](file://apps/api/src/main.ts#L23-L200)
- [apps/api/src/main.ts:201-357](file://apps/api/src/main.ts#L201-L357)
- [apps/api/src/migrate.ts:1-141](file://apps/api/src/migrate.ts#L1-L141)

## Quick Start Tutorial
This tutorial walks you through the intended workflow once the API and database are running.

### Step 1: Confirm the API is healthy
Run the API with `DATABASE_URL` pointing at your database. When it starts successfully, it prints the bound URL. If it fails, consult the Troubleshooting section.

### Step 2: Open VS Code
Launch VS Code. The CodeHaven desktop extension integrates with the editor to expose collaboration controls, session views, and agent lane launching.

### Step 3: Sign in
Use the sign-in flow exposed by the API. The identity subsystem manages users, devices, invitations, memberships, and roles. The first migration creates the core tables for users, devices, workspaces, and memberships, including owner relationships and role constraints.

### Step 4: Join or create a workspace
A workspace groups collaborators and boundaries. Roles include owner, editor, commenter, and viewer. Memberships link users to workspaces and define what each user can do.

### Step 5: Start a session
A session is the shared state surface around which humans and agents collaborate. Sessions are backed by durable lane events and coordinate claims, handoffs, and checkpoints.

### Step 6: Launch an agent lane
An agent lane represents a focused agent execution path within a session. The API exposes durable lane-event storage alongside authorization checks over sessions, lanes, and memberships.

```mermaid
sequenceDiagram
    participant User as "Human in VS Code"
    participant Extension as "CodeHaven Extension"
    participant API as "CodeHaven API"
    participant Database as "PostgreSQL"

    User->>Extension: Open CodeHaven view
    Extension->>API: Authenticate device / sign in
    API->>Database: Read/write users, devices, memberships
    Database-->>API: Identity state
    API-->>Extension: Signed-in state

    User->>Extension: Create or join workspace
    Extension->>API: Workspace and membership operations
    API->>Database: Persist workspace and role
    Database-->>API: Confirmation
    API-->>Extension: Workspace available

    User->>Extension: Start session and launch lane
    Extension->>API: Session and lane-event operations
    API->>Database: Durable lane events and related state
    Database-->>API: Event persisted
    API-->>Extension: Lane active
```

**Diagram sources**
- [packages/db/migrations/0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [apps/api/src/main.ts:239-319](file://apps/api/src/main.ts#L239-L319)

**Section sources**
- [packages/db/migrations/0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [apps/api/src/main.ts:239-319](file://apps/api/src/main.ts#L239-L319)

## Troubleshooting

### Port conflicts
**Symptom:** The API fails to start or reports a port binding error.  
**Cause:** Another process is already using the configured port.  
**Resolution:**
- Choose another port by setting `PORT`.
- The default port is `8080`.
- The default host is `127.0.0.1`. Avoid binding to all interfaces unless you explicitly set `HOST`.

**Section sources**
- [apps/api/src/main.ts:49-85](file://apps/api/src/main.ts#L49-L85)
- [apps/api/src/main.ts:201-223](file://apps/api/src/main.ts#L201-L223)

### Database connection failures
**Symptom:** The API fails during startup, often before printing its URL.  
**Common causes:**
- `DATABASE_URL` is absent or blank.
- The database is not running.
- The connection string has wrong host, port, database, role, or password.
- The live database helper is not running when using the built-in cluster.

**Resolutions:**
- Ensure `DATABASE_URL` is set.
- If using the live database helper, run `node scripts/live-db.mjs up` in a separate terminal.
- Copy the exact `DATABASE_URL` printed by the helper.
- Stop the helper with `node scripts/live-db.mjs down`.

**Section sources**
- [apps/api/src/main.ts:107-123](file://apps/api/src/main.ts#L107-L123)
- [scripts/live-db.mjs:10-24](file://scripts/live-db.mjs#L10-L24)
- [scripts/live-db.mjs:36-75](file://scripts/live-db.mjs#L36-L75)
- [scripts/live-db.mjs:77-108](file://scripts/live-db.mjs#L77-L108)

### Migration errors
**Symptom:** Startup fails with a migration-related error.  
**Possible meanings:**
- The migrations directory is missing or contains no migrations.
- The database schema version is newer than the build ships.
- The database is fresh and needs its initial migrations applied.

**Resolutions:**
- Do not remove or rename the migrations directory.
- Update the build or roll back the database to a compatible schema version.
- Let the API apply migrations automatically; do not run manual SQL unless you understand the ledger.

**Section sources**
- [apps/api/src/migrate.ts:1-57](file://apps/api/src/migrate.ts#L1-L57)
- [apps/api/src/migrate.ts:94-141](file://apps/api/src/migrate.ts#L94-L141)

### Extension activation problems
**Symptom:** The CodeHaven extension does not activate or shows offline/untrusted states.  
**Likely causes:**
- The API is not running or is unreachable.
- The extension expects a working backend surface.
- The editor environment lacks permissions or display capabilities needed for certain tests and workflows.

**Resolutions:**
- Confirm the API is listening on the expected URL.
- Check whether the extension is installed and enabled in VS Code.
- For headless or CI-like environments, ensure the display and integration prerequisites match your setup. Some e2e flows require a display.

**Section sources**
- [README.md:47-64](file://README.md#L47-L64)
- [CONTRIBUTING.md:36-49](file://CONTRIBUTING.md#L36-L49)

### Windows-specific issues
**Symptom:** Commands report missing modules after `pnpm install`, or socket tests fail with permission errors.  
**Resolutions:**
- Enable Developer Mode before installing dependencies.
- If Developer Mode is unavailable, run the installation from an Administrator shell.
- Accept that some Unix-domain-socket tests pass only on Linux; do not weaken them to force a green Windows run.
- If formatting fails due to CRLF, align your checkout with LF expectations or rely on CI as the authority.

**Section sources**
- [README.md:28-37](file://README.md#L28-L37)
- [README.md:65-79](file://README.md#L65-L79)
- [CONTRIBUTING.md:25-49](file://CONTRIBUTING.md#L25-L49)

## Next Steps
After you have a running API and database:

- Explore the workspace, membership, and session surfaces through the extension.
- Try creating a session and launching an agent lane.
- Inspect the durable lane events recorded in the database.
- Run the full check set to verify your environment:
  ```bash
  pnpm lint
  pnpm format:check
  pnpm typecheck
  pnpm test
  pnpm test:integration
  pnpm test:e2e
  pnpm build
  ```
- Refer to `nextsteps.md` and `progress.md` to understand what is proven, what is still open, and what remains to connect the human-agent-review loop end to end.

**Section sources**
- [README.md:65-79](file://README.md#L65-L79)
- [README.md:1-19](file://README.md#L1-L19)