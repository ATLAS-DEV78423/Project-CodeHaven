# Editor & Platform Support

<cite>
**Referenced Files in This Document**   
- [package.json](file://package.json)
- [apps/desktop-extension/package.json](file://apps/desktop-extension/package.json)
- [vscode/package.json](file://vscode/package.json)
- [CONTRIBUTING.md](file://CONTRIBUTING.md)
- [AGENTS.md](file://AGENTS.md)
- [nextsteps.md](file://nextsteps.md)
- [progress.md](file://progress.md)
- [.github/workflows/ci.yml](file://.github/workflows/ci.yml)
- [tests/integration/smoke.test.ts](file://tests/integration/smoke.test.ts)
- [docs/compatibility/editor-smoke-tests.md](file://docs/compatibility/editor-smoke-tests.md)
- [docs/compatibility/editor-os-git-matrix.md](file://docs/compatibility/editor-os-git-matrix.md)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
This document records the editor, platform, and runtime compatibility for CodeHaven as it exists in the repository today. It focuses on:

- Supported VS Code versions, distributions, and extension host compatibility.
- The current OS support matrix, including Windows, macOS, and Linux.
- System requirements for Node.js, package manager, PostgreSQL, and Git.
- Installation and dependency management procedures across platforms.
- Testing strategy through unit, integration, CI, smoke, and live adapter validation.
- Known platform-specific issues and documented workarounds.

CodeHaven is a monorepo that packages local agent adapters, a desktop extension shell, a backend API, and a contract layer. Its editor integration targets a vendored VS Code fork; its runtime requires Node.js and optionally PostgreSQL.

## Project Structure
The relevant compatibility surface lives in several places:

- `package.json` declares the workspace engine and scripts used by development and CI.
- `apps/desktop-extension/package.json` declares the extension's supported VS Code engine and provider configuration.
- `vscode/package.json` identifies the vendored upstream version (`code-oss-dev 1.143.0`).
- `docs/compatibility/editor-os-git-matrix.md` is the authoritative compatibility matrix for editor, OS, toolchain, and Git host.
- `.github/workflows/ci.yml` defines the only currently authoritative CI platform and its dependencies.
- `CONTRIBUTING.md`, `AGENTS.md`, and `nextsteps.md` document platform expectations, known failures, and installation guidance.

```mermaid
graph TB
    Repo["CodeHaven Monorepo"]
    Extension["Desktop Extension<br/>apps/desktop-extension"]
    Adapter["Agent Adapters<br/>packages/agent-core"]
    Backend["API Server<br/>apps/api"]
    Contracts["Contracts Package<br/>packages/contracts"]
    VscodeFork["Vendored VS Code Fork<br/>vscode/package.json"]
    CI["CI Workflow<br/>.github/workflows/ci.yml"]
    Docs["Compatibility Documentation<br/>docs/compatibility/*"]

    Repo --> Extension
    Repo --> Adapter
    Repo --> Backend
    Repo --> Contracts
    Repo --> VscodeFork
    Repo --> CI
    Repo --> Docs
    Extension --> VscodeFork
    Backend --> Contracts
    Adapter --> Contracts
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

## Core Components
For editor and platform support, four components are central:

| Component | Responsibility | Compatibility Relevance |
|---|---|---|
| Vendored VS Code fork | Provides the editor and extension host | Pinned to upstream `1.143.0`; source-only; not built into a runnable product by this repo. |
| Desktop extension | Embeds CodeHaven UI and bridges to local agents | Declares `engines.vscode ^1.140.0`; uses stable VS Code APIs only. |
| Agent adapters | Launch and communicate with Claude Code, Codex CLI, and OpenCode ACP | Each adapter documents whether capabilities such as approvals, cancellation, resume, and model selection are supported. |
| Local bridge | Runs agent processes and manages lifecycle | Uses Unix domain sockets and POSIX file modes; currently unsupported on Windows. |

**Section sources**
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

## Architecture Overview
At a high level, CodeHaven does not ship a standalone editor binary. Instead, it contributes an extension designed to run inside a compatible VS Code-compatible editor host, while its backend and adapters depend on Node.js and optionally PostgreSQL.

```mermaid
graph TB
    User["Developer"]
    VSCode["VS Code Compatible Host<br/>code-oss-dev 1.143.0"]
    Extension["CodeHaven Extension<br/>desktop-extension"]
    Bridge["Local Agent Bridge"]
    Provider["Agent Provider<br/>OpenCode / Codex / Claude Code"]
    API["CodeHaven API"]
    Postgres["PostgreSQL 16"]

    User --> VSCode
    VSCode --> Extension
    Extension --> Bridge
    Bridge --> Provider
    Extension --> API
    API --> Postgres
```

**Diagram sources**
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)

## Detailed Component Analysis

### VS Code Version and Distribution Compatibility
The repository pins two related but distinct versions:

| Item | Value | Meaning |
|---|---|---|
| Vendored editor version | `1.143.0` (`code-oss-dev`) | The forked editor source tree checked into `vscode/`. |
| Extension declared engine | `^1.140.0` | The minimum VS Code version the extension claims to target. |
| Extension API types | `@types/vscode 1.140.0` | Type definitions used by the extension build. |

Important caveats:

- The vendored editor is **source-only**. There is no compiled `vscode/out/` directory and no build script in this repository that produces a runnable editor.
- The extension uses a small, deliberately stable subset of the VS Code API: workspace, window, commands, TreeDataProvider, status bar, events, and disposables. No proposed APIs, webviews, terminal APIs, or `vscode.git` extension APIs are used.
- Because the fork is vendored, any upgrade must be re-vendored and diffed against the previous tag before updating the extension's type pins.

**Supported VS Code versions:**

- The extension declares `^1.140.0`.
- The vendored fork is `1.143.0`.
- The repository does not assert that a runnable fork has been built or tested end-to-end.

**Distributions:**

- The fork is identified as `code-oss-dev`.
- No distribution installer is produced by this repository.
- Compatibility with third-party forks (for example, VSCodium or other OSS builds) is not asserted here; only the pinned upstream version and the extension's API surface are documented.

**Extension host compatibility:**

- The extension relies only on stable extension-host APIs.
- It supports untrusted workspaces at the declaration level and restricts one configuration when trust is unavailable.
- Workspace trust itself cannot be forced from a test; untrusted behavior is covered by unit tests rather than editor-hosted tests.

**Section sources**
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)
- [docs/compatibility/editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

### Platform Support Matrix
The current authoritative platform state is narrower than a full consumer product matrix would normally claim.

| Platform | Current Status | Notes |
|---|---|---|
| Linux (`ubuntu-latest`) | **Authoritative CI target** | Unit suites pass; integration suite passes; PostgreSQL service runs. |
| macOS | **Undecided** | Not run in the documented matrix. |
| Windows | **Unsupported for the bridge** | Unix domain socket and POSIX mode assertions fail; extension unit logic may pass, but the bridge transport is the blocker. |

The Windows failure is architectural, not incidental:

- The bridge binds a Unix domain socket.
- The bridge asserts POSIX file modes `0600` and `0700`.
- Supporting Windows would require a named-pipe transport and ACL-based replacements for the POSIX assertions.

There is no separate per-distribution matrix for Ubuntu, Fedora, or Debian. The CI runner is `ubuntu-latest`, so the supported Linux baseline is effectively GitHub Actions' Ubuntu image, not a specific Ubuntu release.

**Section sources**
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)
- [AGENTS.md:165-180](file://AGENTS.md#L165-L180)
- [nextsteps.md:44-52](file://nextsteps.md#L44-L52)

### System Requirements

#### Node.js
| Requirement | Value | Source |
|---|---|---|
| Minimum Node.js | `>=26.7.0` | Root `package.json` engines. |
| CI Node.js | `26` | `.github/workflows/ci.yml`. |
| Development note | A Windows machine was observed running Node `22.22.2` and still passing some suites, but this is below the declared floor and should not be treated as supported. | `docs/compatibility/editor-os-git-matrix.md`. |

#### Package Manager
| Requirement | Value | Source |
|---|---|---|
| pnpm | `12.14.0` | Root `packageManager` field and CI setup. |
| TypeScript | `6.0.3` | Workspace devDependencies and documentation. |
| Biome | `2.5.15` | Workspace devDependencies and documentation. |

#### PostgreSQL
| Requirement | Value | Source |
|---|---|---|
| Database | PostgreSQL 16 | CI service container `postgres:16`. |
| Role behavior | Non-superuser role without `BYPASSRLS` | CI comment explains why superusers would make row-level security tests meaningless. |
| Test database | `codehaven_test` | Provisioned in CI. |
| Required privileges | `createrole`, `createdb` | Used by policy and migration tests. |

#### Git Integration
Git is present in the environment because the project is a Git repository and the backend implements local Git operations. However, the compatibility matrix explicitly states that no Git hosting provider (GitHub, GitLab, Bitbucket, self-managed) is claimed as supported until a dedicated integration leg runs against it.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

### Installation Procedures

#### Recommended Environment
Use the following as a baseline:

1. Install Node.js `>=26.7.0`.
2. Install pnpm `12.14.0`.
3. Ensure `git` is available.
4. For backend and policy testing, provision PostgreSQL 16.
5. On Windows, enable Developer Mode if you intend to run the full repository install, because pnpm uses symlinks.

#### Repository Setup
From the repository root:

1. Run `pnpm install --frozen-lockfile` to install workspace dependencies.
2. Run `pnpm lint` and `pnpm format:check` to verify style rules.
3. Run `pnpm typecheck` to validate TypeScript compilation.
4. Run `pnpm test` to execute unit and adapter tests.
5. If PostgreSQL is available, set `DATABASE_URL` and run `pnpm test:integration`.
6. Build the extension bundle with `pnpm --filter ./apps/desktop-extension build`.

On Windows, expect the same command surface, but be aware of the documented socket and symlink limitations.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [CONTRIBUTING.md:16-35](file://CONTRIBUTING.md#L16-L35)
- [AGENTS.md:165-180](file://AGENTS.md#L165-L180)

### Dependency Management
The repository is a pnpm workspace:

- The root `packageManager` pins pnpm to `12.14.0`.
- The root `engines.node` pins Node.js to `>=26.7.0`.
- Scripts include `lint`, `format:check`, `typecheck`, `test`, `test:integration`, and `build`.
- The extension bundle is built separately under `apps/desktop-extension`.
- CI caches the VS Code test build using `~/.vscode-test` keyed by runner OS and editor version `1.143.0`.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)

### Testing Strategy Through Smoke Tests and Platform Validation
Testing is layered:

| Layer | Purpose | Platform Behavior |
|---|---|---|
| Unit tests | Validate contracts, models, adapters, and non-platform code | Pass on Linux; contain expected failures on Windows due to sockets and POSIX semantics. |
| Integration tests | Validate contracts and bridge behavior against real services | Run against PostgreSQL 16 in CI; skip when `DATABASE_URL` is unset. |
| Live adapter tests | Validate provider capability manifests and behavior | Separate scripts exist for OpenCode and other providers. |
| Extension bundle tests | Validate that the built extension can be loaded | Asserted by the extension's own test suite and included in CI. |
| Editor-hosted smoke tests | Validate editor states such as normal workspace, empty window, multi-root workspace, offline bridge, and untrusted workspace | Written but not yet executed outside CI; CI uses `xvfb-run` because runners have no display. |

```mermaid
flowchart TD
    Start(["Test Entry"]) --> Unit["Run Unit Suite"]
    Unit --> Integration{"DATABASE_URL Set?"}
    Integration -->|Yes| PostgresTests["Run PostgreSQL-Dependent Suites"]
    Integration -->|No| SkipPostgres["Skip Database Suites"]
    PostgresTests --> IntegrationSuite["Run Integration Suite"]
    SkipPostgres --> IntegrationSuite
    IntegrationSuite --> Bundle["Build Extension Bundle"]
    Bundle --> BundleTest["Validate Bundle Load"]
    BundleTest --> E2E["Run Editor-Hosted Smoke Tests"]
    E2E --> Result(["Test Result"])
```

**Diagram sources**
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [tests/integration/smoke.test.ts:1-67](file://tests/integration/smoke.test.ts#L1-L67)
- [docs/compatibility/editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

**Section sources**
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [tests/integration/smoke.test.ts:1-67](file://tests/integration/smoke.test.ts#L1-L67)
- [docs/compatibility/editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

### Common Platform-Related Issues and Workarounds

#### Windows Socket and POSIX Failures
- **Symptom:** Multiple unit and integration tests fail on Windows with errors related to Unix domain sockets and POSIX file modes.
- **Cause:** The bridge binds a Unix domain socket and asserts POSIX `0600`/`0700` permissions.
- **Scope:** Approximately 51 unit failures plus additional integration failures are attributed to this limitation.
- **Resolution path:** Replace the transport with named pipes and replace POSIX mode assertions with Windows ACL checks. This is a design decision, not a simple port.
- **Current status:** Linux remains the authoritative platform; Windows is unsupported for the bridge.

**Section sources**
- [AGENTS.md:165-180](file://AGENTS.md#L165-L180)
- [nextsteps.md:44-52](file://nextsteps.md#L44-L52)
- [progress.md:397-409](file://progress.md#L397-L409)

#### Windows Symlink Failures Without Developer Mode
- **Symptom:** `pnpm install` appears to succeed, but `node_modules` lacks linked binaries or contents.
- **Cause:** pnpm uses symlinks, and Windows silently refuses them unless Developer Mode is enabled.
- **Workaround:** Enable Windows Developer Mode before installing dependencies.

**Section sources**
- [CONTRIBUTING.md:34-35](file://CONTRIBUTING.md#L34-L35)
- [AGENTS.md:165-177](file://AGENTS.md#L165-L177)

#### Missing PostgreSQL
- **Symptom:** Database-dependent suites are skipped.
- **Cause:** Suites check for `DATABASE_URL`; CI provisions a real PostgreSQL 16 service container instead.
- **Workaround:** Set `DATABASE_URL` to a running PostgreSQL 16 instance, or use the repository's database helper scripts where applicable.

**Section sources**
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [CONTRIBUTING.md:59-86](file://CONTRIBUTING.md#L59-L86)

#### Node.js Version Below Declaration
- **Symptom:** Some suites pass locally even though the Node version is below `>=26.7.0`.
- **Cause:** A Windows developer machine was observed using Node `22.22.2`.
- **Recommendation:** Treat Node `26` as the supported runtime and treat results from lower versions as indicative, not authoritative.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [docs/compatibility/editor-os-git-matrix.md:1-98](file://docs/compatibility/editor-os-git-matrix.md#L1-L98)

#### Editor-Hosted Smoke Tests Cannot Run Without a Display
- **Symptom:** Editor-hosted smoke tests require a graphical VS Code window.
- **Cause:** CI runners do not have a display.
- **Workaround:** Use `xvfb-run` in headless environments, as done in CI.

**Section sources**
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [docs/compatibility/editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

## Dependency Analysis
The compatibility dependencies form a clear chain:

```mermaid
graph LR
    Node["Node.js >=26.7.0"] --> Pnpm["pnpm 12.14.0"]
    Pnpm --> Workspace["Workspace Dependencies"]
    Workspace --> Contracts["contracts package"]
    Workspace --> Extensions["desktop-extension"]
    Workspace --> Adapters["agent-core adapters"]
    Workspace --> Backend["api server"]
    Vscode["VS Code 1.140+ / 1.143.0 fork"] --> Extensions
    Postgres["PostgreSQL 16"] --> Backend
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [vscode/package.json:1-80](file://vscode/package.json#L1-L80)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)

Key observations:

- The extension depends on VS Code extension host APIs, not directly on Node.js features beyond what the editor provides.
- The adapters depend on external CLI or ACP tools (OpenCode, Codex CLI, Claude Code), each with its own version probe and capability manifest.
- The backend depends on PostgreSQL 16 for migrations, routes, and row-level security tests.
- The repository's CI enforces Node `26`, pnpm `12.14.0`, and PostgreSQL 16 on Linux.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)

## Performance Considerations
This section addresses platform-related performance considerations grounded in the repository's current state:

- The vendored VS Code fork is not built by this repository, so editor startup and extension load performance cannot be measured from this tree alone.
- CI caches the VS Code test build under `~/.vscode-test` to avoid repeatedly downloading or building the editor host.
- PostgreSQL is run as a service container in CI, which avoids the cost of provisioning a database per job but adds container startup overhead.
- The bridge's process termination strategy includes SIGTERM followed by SIGKILL after a timeout, which prevents hung agent processes from blocking indefinitely.

[No sources needed since this section provides general guidance derived from already cited files]

## Troubleshooting Guide

| Problem | Likely Cause | Resolution |
|---|---|---|
| `pnpm install` succeeds but linked binaries are missing on Windows | Developer Mode is disabled, preventing symlinks | Enable Windows Developer Mode and reinstall. |
| Tests skip database suites | `DATABASE_URL` is not set | Provision PostgreSQL 16 and export `DATABASE_URL`. |
| PostgreSQL tests fail with permission errors | Running as a superuser or a role with `BYPASSRLS` | Use a non-superuser role without `BYPASSRLS`, as CI does. |
| Bridge-related tests fail on Windows | Unix domain socket or POSIX mode not supported | Do not weaken tests; treat Windows as unsupported for the bridge until a named-pipe transport is implemented. |
| Editor-hosted smoke tests cannot start | No display in headless CI | Run under `xvfb-run` with a virtual framebuffer. |
| Extension fails to activate on an older editor | Editor version below `^1.140.0` | Upgrade to a VS Code-compatible host meeting the declared engine. |
| Node.js warnings about unsupported version | Local Node version below `>=26.7.0` | Upgrade to Node `26` or later. |

**Section sources**
- [CONTRIBUTING.md:34-86](file://CONTRIBUTING.md#L34-L86)
- [.github/workflows/ci.yml:1-116](file://.github/workflows/ci.yml#L1-L116)
- [AGENTS.md:165-180](file://AGENTS.md#L165-L180)
- [docs/compatibility/editor-smoke-tests.md:1-30](file://docs/compatibility/editor-smoke-tests.md#L1-L30)

## Conclusion
CodeHaven's editor and platform support is intentionally narrow and well-documented:

- The editor target is a vendored VS Code fork at `1.143.0`, and the extension declares compatibility with VS Code `^1.140.0`.
- Only Linux is currently the authoritative CI platform. macOS is undecided, and Windows is unsupported for the bridge because of Unix domain sockets and POSIX file modes.
- The required runtime is Node.js `>=26.7.0` with pnpm `12.14.0`.
- PostgreSQL 16 is required for backend and policy tests, and CI validates it with a non-superuser role.
- Installation follows standard pnpm workflow commands, with special attention to Windows Developer Mode and PostgreSQL availability.
- Testing is layered: unit tests, integration tests, extension bundle validation, and editor-hosted smoke tests under `xvfb-run`.
- Known platform problems are documented rather than hidden; the correct response is to preserve failing tests, improve cross-platform support through explicit design changes, and keep Linux as the authoritative arbiter until broader support is proven.