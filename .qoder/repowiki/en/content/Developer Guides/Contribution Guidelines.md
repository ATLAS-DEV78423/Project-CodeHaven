# Contribution Guidelines

<cite>
**Referenced Files in This Document**   
- [CONTRIBUTING.md](file://CONTRIBUTING.md)
- [README.md](file://README.md)
- [package.json](file://package.json)
- [biome.json](file://biome.json)
- [pnpm-workspace.yaml](file://pnpm-workspace.yaml)
- [tsconfig.base.json](file://tsconfig.base.json)
- [tsconfig.json](file://tsconfig.json)
- [scripts/live-db.mjs](file://scripts/live-db.mjs)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Development Environment Setup](#development-environment-setup)
4. [Code Style and TypeScript Standards](#code-style-and-typescript-standards)
5. [Pull Request Workflow](#pull-request-workflow)
6. [Testing Requirements](#testing-requirements)
7. [Build System, Debugging, and Profiling](#build-system-debugging-and-profiling)
8. [Documentation Contributions](#documentation-contributions)
9. [Issue Reporting and Community Interaction](#issue-reporting-and-community-interaction)
10. [Conclusion](#conclusion)

## Introduction
CodeHaven is a platform monorepo that builds around a VS Code-derived desktop IDE where people coordinate locally run coding agents in shared, Git-backed sessions. The repository is the authoritative home for the platform; the editor tree under `vscode/` is vendored for reference only and must not be imported or patched from this repo.

This guide consolidates the contribution process into one place: environment setup, code style rules, project organization, pull request workflow, testing expectations, build and debugging tools, documentation standards, and issue/reporting behavior.

## Project Structure
The workspace is organized as a pnpm monorepo with three top-level groups:

| Area | Responsibility |
|---|---|
| `apps/api` | Backend routes over PostgreSQL with row-level security on tenant tables |
| `apps/local-agent-bridge` | Local IPC bridge for authenticated process launch, Git status, and identity |
| `apps/desktop-extension` | First-party extension providing activation, collaboration view, status bar, and shell integration |
| `packages/contracts` | Wire-shape authority; every cross-process payload is validated here |
| `packages/collaboration-domain` | Pure coordination engine for claims, handoffs, checkpoints, and replay |
| `packages/memory-core` | Memory domain, anchor freshness, and agent-start surface |
| `packages/context-core` | Context selection, preview model, and local merge |
| `packages/index-core` | Local index scanning, chunking, FTS5 indexing, and retrieval |
| `packages/agent-core` | Adapter contract and deterministic fake provider |
| `packages/db` | Database migrations and SQL helpers |
| `tests/integration` | Cross-package integration suites using real processes and sockets |
| `tests/e2e` | Editor-hosted smoke tests requiring a display or `xvfb` |
| `docs/adr` | Architecture decision records |
| `docs/evidence` | One evidence bundle per closed checkpoint gate |
| `docs/superpowers/plans` | Implementation plans, one per increment |
| `references and planning` | Roadmap, blueprints, and design guides |
| `vscode` | Vendored editor working tree — reference only |

```mermaid
graph TB
    Root["CodeHaven Monorepo"]
    Apps["apps/*"]
    Packages["packages/*"]
    Tests["tests/*"]
    Docs["docs/*"]
    Planning["references and planning/*"]
    Vendor["vscode (vendored)"]

    Root --> Apps
    Root --> Packages
    Root --> Tests
    Root --> Docs
    Root --> Planning
    Root --> Vendor

    Apps --> API["apps/api"]
    Apps --> Bridge["apps/local-agent-bridge"]
    Apps --> Extension["apps/desktop-extension"]

    Packages --> Contracts["packages/contracts"]
    Packages --> Collaboration["packages/collaboration-domain"]
    Packages --> Memory["packages/memory-core"]
    Packages --> Context["packages/context-core"]
    Packages --> Index["packages/index-core"]
    Packages --> AgentCore["packages/agent-core"]
    Packages --> DB["packages/db"]
```

**Diagram sources**
- [CONTRIBUTING.md:60-108](file://CONTRIBUTING.md#L60-L108)
- [README.md:58-89](file://README.md#L58-L89)

**Section sources**
- [CONTRIBUTING.md:60-108](file://CONTRIBUTING.md#L60-L108)
- [README.md:58-89](file://README.md#L58-L89)

## Development Environment Setup

### Prerequisites
- **Node.js**: version at least `26.7.0`, taken from the root `engines` field.
- **pnpm**: version `12.14.0`, pinned by the root `packageManager` field.
- **Git**: any recent version.

On Windows, enable Developer Mode before installing dependencies because pnpm creates package symlinks; without it, installation can appear successful while package links are missing.

### First-time Installation
```bash
git clone https://github.com/ATLAS-DEV78423/Project-CodeHaven.git
cd Project-CodeHaven
pnpm install --frozen-lockfile
pnpm test
```

The dependency tree is never committed. `node_modules/` contains no tracked files; pnpm creates workspace links such as `node_modules/@codehaven/*`, so running `pnpm install` is mandatory after cloning or switching branches.

### Workspace Configuration
The workspace declares packages under:
- `packages/*`
- `apps/*`
- `tests/*`

It also explicitly allows `esbuild` to run its postinstall script, which installs a platform binary.

**Section sources**
- [README.md:24-45](file://README.md#L24-L45)
- [CONTRIBUTING.md:14-43](file://CONTRIBUTING.md#L14-L43)
- [package.json:1-19](file://package.json#L1-L19)
- [pnpm-workspace.yaml:1-8](file://pnpm-workspace.yaml#L1-L8)

## Code Style and TypeScript Standards

### Biome Linting and Formatting
Biome is the only linter and formatter. Do not add ESLint or Prettier.

| Command | Purpose |
|---|---|
| `pnpm lint` | Runs Biome checks with formatting disabled during linting |
| `pnpm format` | Formats source files |
| `pnpm format:check` | Checks formatting without writing |

Biome configuration applies to all files except the vendored editor, Graphify output, OpenCode tooling, generated distributions, and dependency directories. It uses space indentation, two-space width, 100-character line width, the recommended rule preset, and automatic import organization.

### TypeScript Configuration
The root TypeScript configuration references each workspace project, and the base configuration enforces strict compilation across the monorepo.

Key TypeScript expectations include:
- ES2023 target and library.
- ESM modules with `nodenext` module resolution.
- Strict mode enabled.
- Unchecked indexed access disabled.
- Exact optional property types enabled.
- No implicit overrides.
- No fallthrough cases in switch statements.
- Verbatim module syntax.
- Erasable syntax only.
- Relative imports may carry `.ts`.
- Compilation is composite and produces declarations, declaration maps, and source maps.

```mermaid
flowchart TD
    Start["Developer writes TypeScript"] --> Biome["Biome check/format"]
    Biome --> TypeCheck["tsc --build --force"]
    TypeCheck --> TestProgram["Compile test program"]
    TestProgram --> UnitTests["Run unit tests"]
    UnitTests --> IntegrationTests["Run integration tests"]
    IntegrationTests --> E2ETests["Run E2E smoke tests"]
```

**Diagram sources**
- [package.json:1-19](file://package.json#L1-L19)
- [biome.json:1-22](file://biome.json#L1-L22)
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)

**Section sources**
- [biome.json:1-22](file://biome.json#L1-L22)
- [package.json:1-19](file://package.json#L1-L19)
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)
- [README.md:47-62](file://README.md#L47-L62)

## Pull Request Workflow

### Branch and Commit Model
- One task equals one branch.
- Use conventional commit messages, scoped to the affected area. Examples shown in the repository include patterns like `feat(contracts): …` and `fix(bridge): …`.
- Each change should address exactly one plan task from the active implementation plan.

### Definition of Done
Before opening a pull request, contributors should:
1. Read the relevant plan under `docs/superpowers/plans/`.
2. Write the test first, verify it fails, implement the change, then verify it passes.
3. Run the full seven-command check set.
4. Ensure CI is green.
5. Review the diff for secrets, source uploads, authorization gaps, and unsafe process execution.

### Repository Rules That Affect Changes
- The contracts package is the wire authority; cross-process payloads must be schema-defined and runtime-validated there.
- The local bridge is the local-execution boundary; processes are launched through it with explicit approval.
- Sensitive data must not reach logs, backend payloads, or error messages.
- The editor core stays upstream; product behavior belongs in the extension and bridge.

```mermaid
sequenceDiagram
    participant Dev as "Contributor"
    participant Plan as "Implementation Plan"
    participant Test as "Unit / Integration / E2E"
    participant Check as "Seven Commands"
    participant PR as "Pull Request"
    participant CI as "CI"

    Dev->>Plan: "Read the task scope"
    Dev->>Test: "Write failing test"
    Dev->>Dev: "Implement change"
    Dev->>Test: "Verify test passes"
    Dev->>Check: "lint, format, typecheck, test, integration, e2e, build"
    Check-->>Dev: "Failures fixed"
    Dev->>PR: "Open PR"
    PR->>CI: "Run required checks"
    CI-->>PR: "Green status"
```

**Diagram sources**
- [CONTRIBUTING.md:88-135](file://CONTRIBUTING.md#L88-L135)
- [README.md:47-62](file://README.md#L47-L62)

**Section sources**
- [CONTRIBUTING.md:88-135](file://CONTRIBUTING.md#L88-L135)
- [README.md:47-62](file://README.md#L47-L62)

## Testing Requirements

### Test Runner
`node --test` is the only test runner. Do not introduce another framework.

### Unit Tests
Unit tests live under:
- `packages/*/test/**/*.test.ts`
- `apps/*/test/**/*.test.ts`

Run them with `pnpm test`.

### Integration Tests
Integration tests use real bridge processes and real sockets. They are located under `tests/integration/` and are run with `pnpm test:integration`.

### End-to-End Tests
Editor-hosted smoke tests are under `tests/e2e/` and require a display. CI runs them under `xvfb`; locally they may fail without a graphical environment.

### Database-Backed Suites
Suites that talk to PostgreSQL need a live database. Contributors without Docker can use the provided helper:

```bash
node scripts/live-db.mjs up
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test "apps/api/test/adapters/*.test.ts"
node scripts/live-db.mjs down
```

The helper initializes a Postgres cluster as `postgres`, creates the application role `codehaven` as `nosuperuser` and `nobypassrls`, and prints the connection string. Running it as a superuser would make row-level-security tests pass trivially without proving anything.

```mermaid
flowchart TD
    Start(["Start Live Database"]) --> Init["Initialize Postgres Cluster"]
    Init --> Role["Create codehaven Role<br/>nosuperuser nobypassrls createdb"]
    Role --> Database["Create codehaven_test Database"]
    Database --> PrintURL["Print DATABASE_URL"]
    PrintURL --> RunSuite["Run Database-Backed Suite"]
    RunSuite --> Stop["Stop Database Process"]
```

**Diagram sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [CONTRIBUTING.md:45-75](file://CONTRIBUTING.md#L45-L75)

**Section sources**
- [README.md:47-62](file://README.md#L47-L62)
- [package.json:1-19](file://package.json#L1-L19)
- [CONTRIBUTING.md:45-75](file://CONTRIBUTING.md#L45-L75)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

## Build System, Debugging, and Profiling

### Build Commands
| Command | Meaning |
|---|---|
| `pnpm lint` | Biome linting |
| `pnpm format:check` | Biome formatting check |
| `pnpm typecheck` | Full TypeScript build plus test program compilation |
| `pnpm test` | Unit tests |
| `pnpm test:integration` | Integration tests |
| `pnpm test:e2e` | Editor-hosted smoke tests |
| `pnpm build` | TypeScript emit via `tsc --build` |

`pnpm typecheck` forces a rebuild even when `.tsbuildinfo` says outputs are up to date. This prevents a misleading “green” result when source changes were not actually checked.

### Desktop Extension Build
Building the desktop extension produces the extension bundle at `apps/desktop-extension/dist/extension.cjs`:

```bash
pnpm --filter @codehaven/desktop-extension build
```

### Debugging Techniques
- Use `node --test` directly when diagnosing a single test file rather than going through `pnpm run`, which re-verifies `node_modules` and can prune manually created links.
- For database-backed tests, start the live database separately and pass the printed `DATABASE_URL` to the test command.
- On Windows, remember that Unix domain socket and POSIX permission assertions are expected to fail; do not weaken those tests to make Windows green.
- If formatting appears broken locally due to line endings, configure `core.autocrlf=input` or trust CI, because the index stores LF.

### Profiling Tools
The repository ships profiling-related tooling under `vscode/scripts/code-perf.js`. However, `vscode/` is the vendored editor tree and is outside the workspace, Biome scan, and normal build. Treat it as reference material unless you are contributing directly to the editor fork referenced by the architecture blueprint.

```mermaid
flowchart TD
    Source["Source Changes"] --> TypeCheck["TypeScript Composite Build"]
    TypeCheck --> Emit["Declaration and Source Map Emit"]
    Emit --> Bundle["Extension Bundle (when applicable)"]
    Bundle --> Test["Unit / Integration / E2E Tests"]
    Test --> CI["CI Verification"]
```

**Diagram sources**
- [package.json:1-19](file://package.json#L1-L19)
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [CONTRIBUTING.md:30-43](file://CONTRIBUTING.md#L30-L43)
- [README.md:47-62](file://README.md#L47-L62)

**Section sources**
- [CONTRIBUTING.md:30-43](file://CONTRIBUTING.md#L30-L43)
- [README.md:47-62](file://README.md#L47-L62)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

## Documentation Contributions

### Where Documentation Lives
- `docs/adr` holds architecture decision records, one per document.
- `docs/evidence` holds one evidence bundle per closed checkpoint gate.
- `docs/superpowers/plans` holds implementation plans.
- `docs/superpowers/specs` holds design specifications.
- `docs/handoffs` documents session handoff state and decisions.
- `references and planning` contains roadmap, blueprints, and design guides.

### How to Contribute Documentation
- Treat the planning files under `references and planning/` and `docs/superpowers/plans/` as the authoritative source for product and engineering context.
- Follow the same definition of done used for code: write tests or evidence when applicable, run the check set, and open a pull request.
- Keep ADRs focused on irreversible decisions and keep evidence bundles tied to specific gates.
- Avoid introducing new linters, formatters, or test frameworks; the project’s policy is intentionally minimal.

**Section sources**
- [CONTRIBUTING.md:6-12](file://CONTRIBUTING.md#L6-L12)
- [CONTRIBUTING.md:60-108](file://CONTRIBUTING.md#L60-L108)
- [README.md:10-22](file://README.md#L10-L22)

## Issue Reporting and Community Interaction

### Reporting Problems
When filing an issue:
- Describe what you expected.
- Describe what happened.
- Include steps to reproduce.
- For security-sensitive problems, do not open a public issue; contact maintainers privately first.

### Community Norms
- Respect the non-negotiable security boundaries: no sensitive data in logs, payloads, or errors; no shell-based process execution; no unauthorized workspace access.
- Keep product logic in the extension and bridge, not in patched editor files.
- Treat the contracts package as the single source of truth for cross-process shapes.
- Follow the established command set and commit conventions so reviews and CI remain predictable.

**Section sources**
- [CONTRIBUTING.md:136-173](file://CONTRIBUTING.md#L136-L173)
- [CONTRIBUTING.md:110-135](file://CONTRIBUTING.md#L110-L135)

## Conclusion
Contributing to CodeHaven means following a small, strict set of rules: pin dependencies, use pnpm, enforce Biome, compile with strict TypeScript, write tests first, run the seven commands, and respect the security and architectural boundaries defined by the contracts package, the local bridge, and the vendored editor. When in doubt, consult the active plan under `docs/superpowers/plans/`, the architecture blueprint, and the evidence bundles that prove what has already been built and reviewed.