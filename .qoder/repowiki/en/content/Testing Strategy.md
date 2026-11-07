# Testing Strategy

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [package.json](file://package.json)
- [CONTRIBUTING.md](file://CONTRIBUTING.md)
- [.github/workflows/ci.yml](file://.github/workflows/ci.yml)
- [scripts/live-db.mjs](file://scripts/live-db.mjs)
- [tests/integration/smoke.test.ts](file://tests/integration/smoke.test.ts)
- [tests/integration/coordination/acceptance-run.test.ts](file://tests/integration/coordination/acceptance-run.test.ts)
- [tests/integration/coordination/fake-lane.ts](file://tests/integration/coordination/fake-lane.ts)
- [tests/integration/context/no-source-egress.test.ts](file://tests/integration/context/no-source-egress.test.ts)
- [tests/e2e/extension-shell/fixtures.ts](file://tests/e2e/extension-shell/fixtures.ts)
- [tests/e2e/extension-shell/smoke.test.ts](file://tests/e2e/extension-shell/smoke.test.ts)
- [apps/desktop-extension/test/bundle.test.ts](file://apps/desktop-extension/test/bundle.test.ts)
- [apps/desktop-extension/test/opencode-bridge-live.ts](file://apps/desktop-extension/test/opencode-bridge-live.ts)
- [packages/agent-core/test/opencode-live.ts](file://packages/agent-core/test/opencode-live.ts)
- [packages/db/test/policies.test.ts](file://packages/db/test/policies.test.ts)
- [apps/api/test/adapters/postgres-ports-live.test.ts](file://apps/api/test/adapters/postgres-ports-live.test.ts)
- [apps/api/test/migrate.test.ts](file://apps/api/test/migrate.test.ts)
- [apps/local-agent-bridge/test/server.test.ts](file://apps/local-agent-bridge/test/server.test.ts)
- [packages/collaboration-domain/test/engine.test.ts](file://packages/collaboration-domain/test/engine.test.ts)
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
CodeHaven’s testing strategy is a three-layered approach:

- **Unit tests** validate pure domain logic, adapter contracts, wire schemas, index behavior, and process interfaces in isolation. They run quickly, do not require external services, and are executed by the root `pnpm test` command against all `packages/*/test/**/*.test.ts` and `apps/*/test/**/*.test.ts`.
- **Integration tests** exercise cross-package workflows: bridge protocol round-trips, coordination handoffs, memory-scoped context selection, and multi-lane replay. They are invoked through `pnpm test:integration` and may launch real processes or in-process components that depend on workspace packages.
- **End-to-end tests** drive the VS Code desktop extension through a real editor instance using `@vscode/test-electron`, verifying activation, offline behavior, and shell integration. They are invoked through `pnpm test:e2e` and need a display or an `xvfb` runner.

The repository also provides **live database scenarios** through `embedded-postgres` and a helper script so row-level security, migrations, and adapter ports can be validated against PostgreSQL 16 with a non-superuser role. Separate live scripts exercise agent adapters such as OpenCode over the local bridge.

This document explains how those layers fit together, where their fixtures and utilities live, how to write effective tests for event-sourced and concurrent systems, and how CI validates each layer.

## Project Structure
Testing lives across four main areas:

| Area | Responsibility | Entry points |
|---|---|---|
| Unit suites | Pure functions, domain engines, contract validation, bundle shape, local filesystem behavior | `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` |
| Integration suites | Cross-package scenarios under `@codehaven/integration-tests` | `node --test "tests/integration/**/*.test.ts"` |
| E2E suites | VS Code-hosted smoke tests | `tests/e2e/extension-shell/smoke.test.ts` |
| Live suites | Real Postgres, real bridge sockets, real agent binaries | `scripts/live-db.mjs`, `test:opencode-*` scripts |

```mermaid
graph TB
    Root["Repository root"]
    Packages["packages/* unit tests"]
    AppsTests["apps/* unit tests"]
    Integration["tests/integration"]
    E2E["tests/e2e/extension-shell"]
    Scripts["scripts/live-db.mjs"]
    CI[".github/workflows/ci.yml"]
    NodeTest["node --test"]

    Root --> Packages
    Root --> AppsTests
    Root --> Integration
    Root --> E2E
    Root --> Scripts
    Root --> CI

    NodeTest --> Packages
    NodeTest --> AppsTests
    NodeTest --> Integration
    CI --> NodeTest
```

**Diagram sources**
- [package.json:7-20](file://package.json#L7-L20)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)

**Section sources**
- [README.md:45-88](file://README.md#L45-L88)
- [package.json:7-20](file://package.json#L7-L20)
- [CONTRIBUTING.md:28-56](file://CONTRIBUTING.md#L28-L56)

## Core Components
The testing surface is organized around these primary concerns:

| Concern | Where it is tested | How it is isolated or exercised |
|---|---|---|
| Pure collaboration engine | `packages/collaboration-domain/test/engine.test.ts` | Deterministic clocks and IDs; no I/O |
| Coordination lanes and handoffs | `tests/integration/coordination/acceptance-run.test.ts`, `fake-lane.ts` | In-process lanes, bus, registry, and assertions over snapshots |
| Contract schemas | `tests/integration/smoke.test.ts` and package-level schema suites | Parse valid events and assert errors for invalid payloads |
| Bridge IPC | `apps/local-agent-bridge/test/server.test.ts` | Real Unix socket, NDJSON client, child processes |
| Extension bundle shape | `apps/desktop-extension/test/bundle.test.ts` | In-memory esbuild output |
| Editor activation | `tests/e2e/extension-shell/smoke.test.ts` | `@vscode/test-electron` with disposable workspaces |
| Local agent bridge flow | `apps/desktop-extension/test/opencode-bridge-live.ts` | Real bridge server, session file, lane start handoff |
| Agent adapter lifecycle | `packages/agent-core/test/opencode-live.ts` | Real adapter over a bridge-owned ACP transport |
| Row-level security policies | `packages/db/test/policies.test.ts` | Parsed migration statements and live Postgres policies |
| Adapter ports and pre-membership paths | `apps/api/test/adapters/postgres-ports-live.test.ts` | Real Postgres with tenant context |
| Migration startup gate | `apps/api/test/migrate.test.ts` | Per-test throwaway databases |
| Privacy boundary (no source egress) | `tests/integration/context/no-source-egress.test.ts` | Real API server, in-memory index, recorded HTTP calls |

**Section sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/coordination/acceptance-run.test.ts:1-200](file://tests/integration/coordination/acceptance-run.test.ts#L1-L200)
- [tests/integration/smoke.test.ts:1-67](file://tests/integration/smoke.test.ts#L1-L67)
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)
- [apps/desktop-extension/test/bundle.test.ts:1-76](file://apps/desktop-extension/test/bundle.test.ts#L1-L76)
- [tests/e2e/extension-shell/smoke.test.ts:1-80](file://tests/e2e/extension-shell/smoke.test.ts#L1-L80)
- [apps/desktop-extension/test/opencode-bridge-live.ts:1-167](file://apps/desktop-extension/test/opencode-bridge-live.ts#L1-L167)
- [packages/agent-core/test/opencode-live.ts:1-195](file://packages/agent-core/test/opencode-live.ts#L1-L195)
- [packages/db/test/policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)
- [apps/api/test/adapters/postgres-ports-live.test.ts:1-200](file://apps/api/test/adapters/postgres-ports-live.test.ts#L1-L200)
- [apps/api/test/migrate.test.ts:1-168](file://apps/api/test/migrate.test.ts#L1-L168)
- [tests/integration/context/no-source-egress.test.ts:1-200](file://tests/integration/context/no-source-egress.test.ts#L1-L200)

## Architecture Overview
The testing architecture maps directly onto CodeHaven’s product boundaries:

```mermaid
graph TB
    subgraph "Unit Layer"
        EngineTest["Collaboration engine tests"]
        ContractsTest["Contract schema tests"]
        BundleTest["Extension bundle tests"]
        IndexTests["Index and context unit tests"]
    end

    subgraph "Integration Layer"
        CoordinationAcceptance["Coordination acceptance scenario"]
        FakeLane["Fake lane, bus, registry"]
        ContextPrivacy["No-source egress test"]
        BridgeProtocol["Bridge protocol tests"]
    end

    subgraph "E2E Layer"
        VsCodeSmoke["VS Code smoke tests"]
        TestElectron["@vscode/test-electron"]
        WorkspaceFixtures["Disposable workspace fixtures"]
    end

    subgraph "Live Layer"
        EmbeddedPg["EmbeddedPostgres via live-db.mjs"]
        RlsPolicies["Row-level security policy tests"]
        AdapterPorts["Postgres adapter port tests"]
        MigrationGate["Migration startup tests"]
        OpenCodeLive["OpenCode adapter live tests"]
        ExtensionBridgeLive["Extension bridge live test"]
    end

    EngineTest --> CoordinationAcceptance
    ContractsTest --> CoordinationAcceptance
    BundleTest --> VsCodeSmoke
    WorkspaceFixtures --> VsCodeSmoke
    VsCodeSmoke --> TestElectron
    CoordinationAcceptance --> FakeLane
    ContextPrivacy --> BridgeProtocol
    EmbeddedPg --> RlsPolicies
    EmbeddedPg --> AdapterPorts
    EmbeddedPg --> MigrationGate
    EmbeddedPg --> OpenCodeLive
    ExtensionBridgeLive --> OpenCodeLive
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [tests/e2e/extension-shell/smoke.test.ts:1-80](file://tests/e2e/extension-shell/smoke.test.ts#L1-L80)
- [apps/desktop-extension/test/opencode-bridge-live.ts:1-167](file://apps/desktop-extension/test/opencode-bridge-live.ts#L1-L167)
- [packages/agent-core/test/opencode-live.ts:1-195](file://packages/agent-core/test/opencode-live.ts#L1-L195)

## Detailed Component Analysis

### Unit Tests: Pure Domain Logic and Contracts
Unit tests should remain fast, deterministic, and free of network, filesystem, or process dependencies unless they are explicitly marked as live or integration tests.

Key patterns:

- **Pure domain logic**: The collaboration engine is exercised with fixed timestamps and fixed ID sequences. Claims, releases, pauses, handoffs, and resource overlap are asserted without any database or real concurrency.
- **Contract validation**: The integration smoke test parses durable events and capability manifests through the public entry point and asserts that invalid input raises `ContractValidationError`. Package-level contract tests cover error shapes, schema strictness, IDs, events, bridge payloads, and Git contracts.
- **Bundle integrity**: The extension bundle test builds the package with esbuild in memory and asserts that the manifest entry point loads as CommonJS, `vscode` remains external, workspace packages are bundled, and no runtime dependency resolution leaks into the artifact.
- **Local filesystem and index behavior**: Bridge workspace, git identity, snapshot, and apply tests use temporary directories and controlled Git repositories.

```mermaid
flowchart TD
    Start["Unit test entry"] --> DetermineScope["Is the test pure domain logic?"]
    DetermineScope -->|Yes| UseDeterministicData["Use fixed IDs, timestamps, and in-memory state"]
    DetermineScope -->|No| CheckExternal["Does it need a real process or database?"]
    CheckExternal -->|No| UseTempFs["Create temp directory and clean up"]
    CheckExternal -->|Yes| MarkAsLive["Move to live or integration suite"]
    UseDeterministicData --> AssertBehavior["Assert state transitions or parsed values"]
    UseTempFs --> AssertBehavior
    MarkAsLive --> End["Run separately from fast unit tests"]
    AssertBehavior --> End
```

**Diagram sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/smoke.test.ts:1-67](file://tests/integration/smoke.test.ts#L1-L67)
- [apps/desktop-extension/test/bundle.test.ts:1-76](file://apps/desktop-extension/test/bundle.test.ts#L1-L76)
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)

**Section sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/smoke.test.ts:1-67](file://tests/integration/smoke.test.ts#L1-L67)
- [apps/desktop-extension/test/bundle.test.ts:1-76](file://apps/desktop-extension/test/bundle.test.ts#L1-L76)

### Integration Tests: Cross-Component Validation
Integration tests connect multiple packages and sometimes real processes. They are more expensive than unit tests but still avoid full UI or external service setup when possible.

Important suites:

- **Bridge protocol**: A custom NDJSON client connects to a real bridge server over a Unix socket, performs handshake, and validates response shapes. It constructs minimal Git repositories and workspace roots to exercise path and permission checks.
- **Coordination acceptance scenario**: A nine-step workflow runs two lanes, publishes intents, exercises independent parallel work, observes conflict waiting, performs handoff, applies reviews, and records interruption. It uses a deterministic engine and fake lanes rather than a database.
- **Memory-scoped context privacy**: A real API server is started with in-memory ports. A local index stores a marker-containing excerpt, and every outbound `fetch` call is intercepted to prove no source excerpt reaches the backend.
- **Contract round-trip and handshake**: These ensure cross-process payloads survive serialization through the contracts package.

```mermaid
sequenceDiagram
    participant Test as "Integration test"
    participant Server as "Bridge server"
    participant Client as "NDJSON client"
    participant Registry as "Workspace registry"
    participant Socket as "Unix socket"

    Test->>Registry: Create allowed workspace roots
    Test->>Server: createBridgeServer({ token, workspaces })
    Server->>Socket: listen(socketPath)
    Client->>Socket: connect()
    Client->>Server: handshake(token, protocolVersion)
    Server-->>Client: ok response
    Client->>Server: request operation
    Server->>Registry: Validate workspace path
    Registry-->>Server: Allowed or denied
    Server-->>Client: Validated response
```

**Diagram sources**
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)

**Section sources**
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)
- [tests/integration/coordination/acceptance-run.test.ts:1-200](file://tests/integration/coordination/acceptance-run.test.ts#L1-L200)
- [tests/integration/context/no-source-egress.test.ts:1-200](file://tests/integration/context/no-source-egress.test.ts#L1-L200)
- [tests/integration/package.json:1-15](file://tests/integration/package.json#L1-L15)

### End-to-End Tests: Full Workflow Verification
The E2E suite launches a real VS Code instance through `@vscode/test-electron`. It does not mock the editor; instead, it drives activation and verifies observable extension behavior.

Key behaviors:

- **Normal workspace activation**: One folder is created and the extension must register its commands.
- **Empty window activation**: The extension activates without folders.
- **Multi-root workspace activation**: A `.code-workspace` file is opened through `--folder-uri` so both folders appear.
- **Offline behavior**: The extension stays usable when no bridge is running.
- **Workspace fixtures**: Disposable single-folder and multi-root workspaces are created under `tmpdir()` and cleaned up implicitly by OS lifetime.

```mermaid
sequenceDiagram
    participant Runner as "Node test runner"
    participant SmokeTest as "smoke.test.ts"
    participant TestElectron as "@vscode/test-electron"
    participant VsCode as "Real VS Code instance"
    participant Extension as "Desktop extension"
    participant Fixtures as "Disposable workspaces"

    SmokeTest->>Fixtures: createSingleFolderWorkspace()
    SmokeTest->>TestElectron: runTests({ extensionDevelopmentPath, launchArgs })
    TestElectron->>VsCode: Launch with --disable-extensions
    VsCode->>Extension: Activate extension
    Extension-->>VsCode: Register commands and status
    VsCode-->>TestElectron: Exit after tests
    TestElectron-->>SmokeTest: Report success
```

**Diagram sources**
- [tests/e2e/extension-shell/smoke.test.ts:1-80](file://tests/e2e/extension-shell/smoke.test.ts#L1-L80)
- [tests/e2e/extension-shell/fixtures.ts:1-29](file://tests/e2e/extension-shell/fixtures.ts#L1-L29)

**Section sources**
- [tests/e2e/extension-shell/smoke.test.ts:1-80](file://tests/e2e/extension-shell/smoke.test.ts#L1-L80)
- [tests/e2e/extension-shell/fixtures.ts:1-29](file://tests/e2e/extension-shell/fixtures.ts#L1-L29)

### Live Database Scenarios
CodeHaven uses embedded PostgreSQL for live database tests. The helper script manages a persistent cluster under `.local/postgres`, initializes it only once, creates a non-superuser `codehaven` role, and provisions a `codehaven_test` database.

The design has important security implications:

- The cluster is initialized as the `postgres` superuser.
- The application connects as `codehaven`, which is explicitly `nosuperuser` and `nobypassrls`.
- A superuser connection would make every row-level-security assertion pass vacuously.
- CI provisions the same role and database in a Postgres 16 service container.

```mermaid
flowchart TD
    Start["scripts/live-db.mjs up"] --> CheckCluster["Check .local/postgres/PG_VERSION"]
    CheckCluster -->|Missing| Initialize["Initialize embedded Postgres"]
    CheckCluster -->|Exists| SkipInit["Skip initdb"]
    Initialize --> StartServer["Start server"]
    SkipInit --> StartServer
    StartServer --> Connect["Connect as postgres"]
    Connect --> EnsureRole["Create codehaven role if missing"]
    EnsureRole --> EnsureDatabase["Create codehaven_test if missing"]
    EnsureDatabase --> PrintUrl["Print DATABASE_URL"]
    PrintUrl --> Supervise["Stay alive until stopped"]
```

**Diagram sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

Relevant live suites:

| Suite | Purpose | Isolation |
|---|---|---|
| `packages/db/test/policies.test.ts` | Validates effective RLS policies after replaying all migrations | Reads migration files, simulates policy creation/drop order, then asserts against live Postgres |
| `apps/api/test/adapters/postgres-ports-live.test.ts` | Exercises the whole Postgres port surface under RLS | Uses a unique schema per run, sets `codehaven.workspace_id`, and asserts pre-membership paths |
| `apps/api/test/migrate.test.ts` | Verifies startup migration gate | Creates and drops a throwaway database per test |

**Section sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [packages/db/test/policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)
- [apps/api/test/adapters/postgres-ports-live.test.ts:1-200](file://apps/api/test/adapters/postgres-ports-live.test.ts#L1-L200)
- [apps/api/test/migrate.test.ts:1-168](file://apps/api/test/migrate.test.ts#L1-L168)

### Custom Utilities for Bridge and API Scenarios
Several tests build their own clients or helpers rather than importing production HTTP clients:

- **Bridge NDJSON client**: The bridge server test implements a small TCP client that buffers lines, parses NDJSON frames, and times out pending responses.
- **Context privacy interceptor**: The no-source egress test replaces `globalThis.fetch` during a controlled test body, records method, URL, and body, then restores it.
- **Fake lanes**: The coordination acceptance scenario uses `FakeLane` to model actions, claims, handoffs, and reviews while asserting that private words never reach coordination records.
- **Disposable workspaces**: E2E fixtures create temporary directories and `.code-workspace` files, avoiding shared filesystem state.

```mermaid
classDiagram
    class FakeLane {
        +string name
        +string laneId
        +string actorId
        +actions
        +currentIntentId
        +join()
        +publishIntent(resources, goal)
        +request(resources)
        +act(resourceKey, action)
        +release(claimId, resourceKeys, decisionCodes, checks)
        +reviewHandoff(handoffId, resourceKey)
        +interrupt(reason, details)
    }

    class BridgeClient {
        +send(frame)
        +sendLine(line)
        +write(data)
        +next() Promise
        +closed() Promise
    }

    class ContextPrivacyInterceptor {
        -originalFetch
        -calls
        +record(method, url, body)
        +restore()
    }

    class WorkspaceFixtures {
        +createSingleFolderWorkspace() string
        +createMultiRootWorkspace() string
    }

    FakeLane --> "uses" CoordinationEngine
    BridgeClient --> "connects to" UnixSocket
    ContextPrivacyInterceptor --> "wraps" globalThisFetch
    WorkspaceFixtures --> "creates" TemporaryDirectory
```

**Diagram sources**
- [tests/integration/coordination/fake-lane.ts:1-200](file://tests/integration/coordination/fake-lane.ts#L1-L200)
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)
- [tests/integration/context/no-source-egress.test.ts:1-200](file://tests/integration/context/no-source-egress.test.ts#L1-L200)
- [tests/e2e/extension-shell/fixtures.ts:1-29](file://tests/e2e/extension-shell/fixtures.ts#L1-L29)

**Section sources**
- [tests/integration/coordination/fake-lane.ts:1-200](file://tests/integration/coordination/fake-lane.ts#L1-L200)
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)
- [tests/integration/context/no-source-egress.test.ts:1-200](file://tests/integration/context/no-source-egress.test.ts#L1-L200)
- [tests/e2e/extension-shell/fixtures.ts:1-29](file://tests/e2e/extension-shell/fixtures.ts#L1-L29)

### Event-Sourced Systems Testing
Event-sourced and coordination-heavy code should be tested at two levels:

1. **State machine tests**: Assert that given a sequence of inputs, the engine produces the expected claims, waits, releases, handoffs, and snapshots.
2. **Scenario tests**: Assert that a realistic multi-lane workflow preserves intent coverage, claim ownership, review evidence, and interruption state.

The collaboration engine tests focus on the first level: intent requirements, current-intent authorization, independent grants, FIFO conflicts, release wakeups, and handoff effects. The acceptance scenario focuses on the second level: two lanes coordinating one shared contract while allowing independent work.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> IntentPublished : "publishIntent"
    IntentPublished --> ClaimWaiting : "requestResources(conflict)"
    IntentPublished --> ClaimGranted : "requestResources(compatible)"
    ClaimGranted --> Paused : "pause"
    ClaimWaiting --> Paused : "pause"
    ClaimGranted --> Released : "release"
    ClaimWaiting --> Released : "handoff accepted"
    Paused --> Released : "resume and release"
    Released --> [*]
```

**Diagram sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/coordination/acceptance-run.test.ts:1-200](file://tests/integration/coordination/acceptance-run.test.ts#L1-L200)

**Section sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/coordination/acceptance-run.test.ts:1-200](file://tests/integration/coordination/acceptance-run.test.ts#L1-L200)

### Concurrent Operations Testing
Concurrency-sensitive code is modeled deterministically:

- Fixed clocks advance in steps.
- Fixed ID generators produce predictable identifiers.
- Conflicting requests are queued in FIFO order.
- Handoffs resume waiters in a controlled way.
- Lanes perform actions only after the engine returns an authorized result.

For real asynchronous operations such as bridge IPC and agent process lifecycle, tests use timeouts and cleanup hooks rather than relying on timing races.

```mermaid
flowchart TD
    RequestA["Lane A requests exclusive resource"] --> GrantedA["Grant A"]
    RequestB["Lane B requests same resource"] --> WaitingB["Queue B"]
    RequestC["Lane C requests same resource"] --> WaitingC["Queue C"]
    GrantedA --> ReleaseA["Release A with handoff"]
    ReleaseA --> ReviewB["Lane B reviews handoff"]
    ReviewB --> GrantedB["Grant B"]
    GrantedB --> ReleaseB["Release B"]
    ReleaseB --> GrantedC["Grant C"]
```

**Diagram sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/coordination/fake-lane.ts:1-200](file://tests/integration/coordination/fake-lane.ts#L1-L200)

**Section sources**
- [packages/collaboration-domain/test/engine.test.ts:1-200](file://packages/collaboration-domain/test/engine.test.ts#L1-L200)
- [tests/integration/coordination/fake-lane.ts:1-200](file://tests/integration/coordination/fake-lane.ts#L1-L200)

### Security-Critical Path Testing
Security-sensitive tests follow strict rules:

- **RLS is tested with a non-superuser role**. CI provisions `codehaven` as `nosuperuser` and `nobypassrls`; a superuser would bypass policies entirely.
- **Pre-membership paths are explicitly asserted**. Preview and accept-by-token flows are covered because they must work before a membership exists.
- **Source excerpts must never leave the client**. The context privacy test intercepts `fetch`, ensures the index actually finds the marker, asserts at least one request was made, and validates the exact request key set.
- **Sensitive data is excluded from logs and serialized events**. The OpenCode live tests assert that prompts, transcripts, usage data, and internal run IDs do not leak into serialized events.
- **Process execution is restricted to the bridge**. Bridge tests construct Git repositories and worktrees under temp directories and validate environment arrays rather than shell strings.

**Section sources**
- [packages/db/test/policies.test.ts:1-200](file://packages/db/test/policies.test.ts#L1-L200)
- [apps/api/test/adapters/postgres-ports-live.test.ts:1-200](file://apps/api/test/adapters/postgres-ports-live.test.ts#L1-L200)
- [tests/integration/context/no-source-egress.test.ts:1-200](file://tests/integration/context/no-source-egress.test.ts#L1-L200)
- [packages/agent-core/test/opencode-live.ts:1-195](file://packages/agent-core/test/opencode-live.ts#L1-L195)
- [apps/local-agent-bridge/test/server.test.ts:1-200](file://apps/local-agent-bridge/test/server.test.ts#L1-L200)

## Dependency Analysis
The test dependencies reflect the product architecture:

```mermaid
graph LR
    Contracts["@codehaven/contracts"]
    CollaborationDomain["@codehaven/collaboration-domain"]
    ContextCore["@codehaven/context-core"]
    IndexCore["@codehaven/index-core"]
    MemoryCore["@codehaven/memory-core"]
    Api["@codehaven/api"]
    Bridge["@codehaven/local-agent-bridge"]
    DesktopExtension["desktop-extension"]
    Db["@codehaven/db"]

    Integration["@codehaven/integration-tests"]

    Integration --> Contracts
    Integration --> CollaborationDomain
    Integration --> ContextCore
    Integration --> IndexCore
    Integration --> MemoryCore
    Integration --> DesktopExtension
    Integration --> Bridge

    UnitPackages --> Contracts
    UnitPackages --> CollaborationDomain
    UnitPackages --> ContextCore
    UnitPackages --> IndexCore
    UnitPackages --> MemoryCore
    UnitPackages --> Api
    UnitPackages --> Bridge
    UnitPackages --> Db

    E2E --> DesktopExtension
    Live --> Api
    Live --> Db
```

**Diagram sources**
- [tests/integration/package.json:1-15](file://tests/integration/package.json#L1-L15)
- [package.json:1-30](file://package.json#L1-L30)

**Section sources**
- [tests/integration/package.json:1-15](file://tests/integration/package.json#L1-L15)
- [package.json:1-30](file://package.json#L1-L30)

## Performance Considerations
Not all tests are equal:

| Test type | Expected speed | External cost | Recommended use |
|---|---|---|---|
| Pure unit tests | Fast | None | Every commit |
| Bundle tests | Fast | In-memory esbuild build | Every commit |
| Integration tests | Medium | In-process components, optional real sockets | Every commit |
| Live database tests | Slow | Real PostgreSQL process | CI and local live runs |
| E2E tests | Slow | Real VS Code instance | CI under `xvfb` |
| Agent adapter live tests | Slowest | Real external agent binary | Explicit live scripts |

Recommendations:

- Keep unit tests free of `DATABASE_URL`, real sockets, and process spawning.
- Gate database-dependent suites on `DATABASE_URL` and skip clearly when unavailable.
- Use timeouts for any async operation that depends on external processes.
- Prefer in-memory indexes and temporary directories for non-database integration tests.
- Reserve real VS Code and real agent binary tests for explicit live or E2E commands.
- Avoid re-running migration suites against a shared database; the existing pattern of per-test or per-schema isolation is intentional.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Running Tests Locally
Use the documented command set:

| Command | Purpose |
|---|---|
| `pnpm lint` | Biome check |
| `pnpm format:check` | Biome formatting check |
| `pnpm typecheck` | TypeScript build plus test program |
| `pnpm test` | Unit tests |
| `pnpm test:integration` | Integration tests |
| `pnpm test:e2e` | Editor-hosted smoke tests |
| `pnpm build` | Type emit |
| `node scripts/live-db.mjs up` | Start live Postgres |
| `node scripts/live-db.mjs down` | Stop live Postgres |

**Section sources**
- [README.md:45-88](file://README.md#L45-L88)
- [CONTRIBUTING.md:28-56](file://CONTRIBUTING.md#L28-L56)
- [package.json:7-20](file://package.json#L7-L20)

### Windows Limitations
Thirty-nine tests cannot pass on Windows because the bridge binds Unix domain sockets and asserts POSIX file modes. The README documents that these failures are expected locally and must not be weakened to make Windows green.

**Section sources**
- [README.md:89-121](file://README.md#L89-L121)

### Missing Display for E2E Tests
The E2E suite needs a display. On Linux CI, it runs under `xvfb`. Locally, use `xvfb` or another virtual framebuffer.

**Section sources**
- [README.md:63-71](file://README.md#L63-L71)
- [.github/workflows/ci.yml:98-116](file://.github/workflows/ci.yml#L98-L116)

### Live Database Not Available
If database-backed suites skip, verify that `DATABASE_URL` is set. For machines without Docker, start the embedded Postgres helper and use the printed connection string:

```bash
node scripts/live-db.mjs up
```

Then run the targeted suite with the printed `DATABASE_URL`.

**Section sources**
- [CONTRIBUTING.md:58-87](file://CONTRIBUTING.md#L58-L87)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

### OpenCode Live Tests Fail Because Binary Is Missing
Both `packages/agent-core/test/opencode-live.ts` and `apps/desktop-extension/test/opencode-bridge-live.ts` treat a missing executable as a failure, not a skip. Install OpenCode or override the path with `CODEHAVEN_OPENCODE_EXECUTABLE`.

**Section sources**
- [packages/agent-core/test/opencode-live.ts:1-195](file://packages/agent-core/test/opencode-live.ts#L1-L195)
- [apps/desktop-extension/test/opencode-bridge-live.ts:1-167](file://apps/desktop-extension/test/opencode-bridge-live.ts#L1-L167)

### CI Job Appears Green But Database Suites Skipped
CI includes an explicit step that reruns the two database-backed suites and fails if either skips when `DATABASE_URL` is set. This catches cases where the Postgres service or the non-superuser role did not provision correctly.

**Section sources**
- [.github/workflows/ci.yml:17-63](file://.github/workflows/ci.yml#L17-L63)
- [.github/workflows/ci.yml:64-97](file://.github/workflows/ci.yml#L64-L97)

## Conclusion
CodeHaven’s testing strategy is intentionally layered:

- **Unit tests** protect pure logic and contracts.
- **Integration tests** validate cross-package boundaries, including bridge IPC, coordination handoffs, and privacy constraints.
- **E2E tests** verify the extension inside a real VS Code instance.
- **Live tests** validate the parts whose correctness depends on PostgreSQL, row-level security, and external agent processes.

The most valuable tests are those that mirror production behavior closely enough to catch regressions while remaining reproducible: deterministic clocks for event-sourced state, temporary filesystems for process boundaries, non-superuser roles for security policies, and explicit request-shape assertions for sensitive data paths. New tests should follow the same pattern: isolate what can be isolated, simulate only what must be simulated, and reserve real infrastructure for the smallest necessary live surface.