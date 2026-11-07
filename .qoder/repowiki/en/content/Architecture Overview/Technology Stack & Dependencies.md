# Technology Stack & Dependencies

<cite>
**Referenced Files in This Document**
- [package.json](file://package.json)
- [pnpm-workspace.yaml](file://pnpm-workspace.yaml)
- [biome.json](file://biome.json)
- [tsconfig.base.json](file://tsconfig.base.json)
- [tsconfig.json](file://tsconfig.json)
- [tsconfig.test.json](file://tsconfig.test.json)
- [apps/web/package.json](file://apps/web/package.json)
- [apps/web/vite.config.ts](file://apps/web/vite.config.ts)
- [design/studio/package.json](file://design/studio/package.json)
- [design/studio/vite.config.ts](file://design/studio/vite.config.ts)
- [design/studio/tsconfig.json](file://design/studio/tsconfig.json)
- [apps/api/package.json](file://apps/api/package.json)
- [packages/contracts/package.json](file://packages/contracts/package.json)
- [apps/desktop-extension/package.json](file://apps/desktop-extension/package.json)
- [apps/desktop-extension/esbuild.config.mjs](file://apps/desktop-extension/esbuild.config.mjs)
- [scripts/live-db.mjs](file://scripts/live-db.mjs)
</cite>

## Update Summary
**Changes Made**
- Added `apps/web` and `design/studio` as separate npm projects outside the pnpm workspace.
- Documented exact dependency pinning across both applications.
- Updated dependency analysis, build toolchain, and troubleshooting sections to reflect the new boundary between the pnpm-managed Node packages and the npm-managed browser applications.
- Revised version compatibility matrix to include Vite 8, React 19, Tailwind CSS v4, and design-studio UI dependencies.

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Technologies](#core-technologies)
4. [Architecture Overview](#architecture-overview)
5. [Dependency Analysis](#dependency-analysis)
6. [Build and Development Toolchain](#build-and-development-toolchain)
7. [Testing Strategy](#testing-strategy)
8. [Version Compatibility Matrix](#version-compatibility-matrix)
9. [Upgrade Procedures](#upgrade-procedures)
10. [Platform Requirements](#platform-requirements)
11. [Troubleshooting Guide](#troubleshooting-guide)
12. [Conclusion](#conclusion)

## Introduction
This document describes CodeHaven’s technology stack, dependency boundaries, and tooling. The repository is a Node.js TypeScript monorepo that ships:

- Shared domain contracts and libraries under `packages`.
- Runtime applications under `apps`, including an API server, a local agent bridge, and a VS Code desktop extension.
- Two npm-based browser applications under `apps/web` (the front door) and `design/studio` (the studio design application).
- A shared test harness under `tests` for integration and end-to-end scenarios.

The stack centers on strict TypeScript with ESM and `nodenext` module resolution, PostgreSQL through the native `pg` driver, Zod v4.6.7 for runtime schema validation, `@node-rs/argon2` for password hashing, esbuild for bundling the VS Code extension, embedded-postgres for reproducible local testing without Docker, and Vite for building the browser applications.

**Updated** Both `apps/web` and `design/studio` are now independent npm projects whose dependencies are pinned to exact versions. They are deliberately excluded from the pnpm workspace so they install their own `node_modules` trees, while still sharing source code through Vite aliases.

## Project Structure
CodeHaven uses pnpm workspaces to manage multiple packages and apps from one root. The workspace declares three top-level groups:

| Workspace group | Purpose |
|---|---|
| `packages/*` | Reusable libraries such as contracts, database access, memory, index, collaboration, context, and agent core. |
| `apps/*` | Runtime surfaces: API server, desktop extension, and local agent bridge. |
| `tests/*` | Integration and end-to-end suites that are not part of the published library graph. |

```mermaid
graph TB
  Root["Root workspace<br/>pnpm-workspace.yaml"] --> Packages["packages/*"]
  Root --> Apps["apps/*"]
  Root --> Tests["tests/*"]
  Root -. "Excluded" .-> Web["@codehaven/web"]
  Root -. "Excluded" .-> Studio["codehaven-studio"]
  Packages --> Contracts["@codehaven/contracts"]
  Packages --> Memory["@codehaven/memory-core"]
  Packages --> Context["@codehaven/context-core"]
  Packages --> Index["@codehaven/index-core"]
  Packages --> Collaboration["@codehaven/collaboration-domain"]
  Packages --> Agent["@codehaven/agent-core"]
  Packages --> DB["@codehaven/db"]
  Apps --> Api["@codehaven/api"]
  Apps --> DesktopExtension["desktop-extension"]
  Apps --> LocalBridge["@codehaven/local-agent-bridge"]
  Web --> StudioSource["design/studio/src"]
```

**Diagram sources**
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)

The workspace explicitly excludes `apps/web` because it is a browser bundle built by Vite rather than a Node package imported by other workspace members. Keeping it out avoids forcing `pnpm install`, which would re-verify and prune the hand-made `node_modules` junctions the repo depends on. Instead, `apps/web` installs with npm. `design/studio` follows the same pattern.

**Section sources**
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)

## Core Technologies

### TypeScript with ESM and nodenext Module Resolution
TypeScript is configured at the root level through a shared base configuration and then referenced by each package or app. Key settings include:

- Target: ES2023.
- Library: ES2023.
- Module system: ESM via `module: "nodenext"` and `moduleResolution: "nodenext"`.
- Strict mode enabled with additional safety checks such as `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`, and `erasableSyntaxOnly`.
- Composite project references for incremental builds and declaration generation.
- Source maps and declaration maps are emitted for debugging and type consumers.

The root build orchestrates all project references, while the test configuration extends the base but disables emission so tests can run directly against TypeScript during development.

| Setting | Value | Rationale |
|---|---:|---|
| `target` | ES2023 | Matches the required Node.js engine and avoids unnecessary transpilation. |
| `module` | `nodenext` | Uses Node.js native ESM resolution rules, improving compatibility with modern package exports. |
| `moduleDetection` | `force` | Enforces explicit ESM/CJS decisions instead of guessing file format. |
| `strict` | true | Stronger type safety across the monorepo. |
| `verbatimModuleSyntax` | true | Keeps import/export syntax close to runtime semantics. |
| `composite` | true | Enables incremental builds across packages. |
| `skipLibCheck` | true | Speeds up builds when third-party types are stable. |

**Section sources**
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)
- [tsconfig.test.json:1-12](file://tsconfig.test.json#L1-L12)
- [package.json:1-30](file://package.json#L1-L30)

### Browser Applications with Vite and React
The front door (`apps/web`) and the studio design application (`design/studio`) are browser applications built with Vite and React. Both use Tailwind CSS v4 through `@tailwindcss/vite`.

| Application | Entry | Bundler | React | Tailwind |
|---|---|---|---:|---:|
| Front door (`apps/web`) | Vite | Vite 8.3.5 | React 19.3.1 | Tailwind CSS 4.3.3 |
| Studio design app (`design/studio`) | Vite | Vite 8.3.5 | React 19.3.1 | Tailwind CSS 4.3.3 |

Both applications declare `type: "module"` and use Vite scripts for development, building, and preview. The studio adds Vitest for component and page tests.

Key architectural detail:

- `apps/web` imports the studio’s source directory through a Vite alias named `@studio`.
- React and React DOM are deduplicated so the front door and the shared studio source do not load two copies of React at runtime.
- The studio is intentionally outside the pnpm workspace; its `node_modules` tree is separate from the root workspace.

**Updated** These applications are npm projects, not pnpm workspace members. Their dependencies are pinned to exact versions, which makes their dependency graph deterministic even though they do not participate in the root lockfile.

**Section sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)
- [design/studio/vite.config.ts:1-12](file://design/studio/vite.config.ts#L1-L12)
- [design/studio/tsconfig.json:1-19](file://design/studio/tsconfig.json#L1-L19)
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)

### PostgreSQL via pg Driver
The API depends on `pg` version 8.23.1 for connecting to PostgreSQL. Types for the driver are provided by `@types/pg`, also pinned to 8.23.1 in the API package. The database layer lives in `packages/db`, which exposes its entry point through ESM exports and is consumed by the API.

Design implications:

- `pg` is a low-level driver; it does not provide an ORM. Schema evolution and migrations are managed separately through the database package and scripts.
- Using `pg` gives fine-grained control over SQL, transactions, prepared statements, and connection behavior.
- Type definitions are kept aligned with the runtime driver version to reduce mismatch risk.

**Section sources**
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [packages/db/package.json:1-10](file://packages/db/package.json#L1-L10)

### Zod v4.6.7 for Schema Validation
Zod is pinned to version 4.6.7 in the contracts package. The contracts package is designed as a shared boundary for data shapes used across the application.

Why Zod here:

- It provides both static inference through TypeScript and runtime validation.
- Keeping schemas in a dedicated package makes input/output contracts explicit and reusable.
- Version pinning prevents accidental drift between packages that depend on the same contract surface.

Trade-offs:

- Zod v4 introduces changes compared to earlier major versions; upgrading requires reviewing breaking changes in schema APIs and error reporting.
- Adding Zod validation adds runtime cost, but this is usually acceptable near API boundaries where untrusted input enters the system.

**Section sources**
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)

### @node-rs/argon2 for Password Hashing
The API package depends on `@node-rs/argon2` version 2.2.2. This is a Rust-backed implementation of Argon2, offering better performance than pure-JS alternatives.

Reasons for choosing `@node-rs/argon2`:

- Security: Argon2 is a modern memory-hard hashing algorithm suitable for passwords.
- Performance: Native Rust bindings avoid JavaScript CPU overhead.
- Compatibility: The package integrates cleanly with Node.js ESM projects.

Alternatives considered:

- Pure-JS Argon2 implementations would simplify installation but run slower.
- bcrypt is widely supported but generally less secure and slower than Argon2.
- Other native modules could introduce more complex native build requirements.

**Section sources**
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)

### esbuild for Bundling the Desktop Extension
The VS Code desktop extension is built with esbuild. Its build script compiles the extension entry point into a CommonJS bundle targeting Node 20, excludes `vscode` as an external dependency, enables source maps, and conditionally minifies based on `NODE_ENV`.

Key characteristics:

- Output: `dist/extension.cjs`.
- Platform: Node.
- Format: CommonJS because the VS Code extension manifest declares a CJS main.
- External dependencies: Only `vscode` is excluded; internal workspace packages are bundled.
- Watch mode: Available through the extension’s npm script.

Trade-offs:

- esbuild is fast and simple, but its default bundling may differ from webpack or Vite in edge cases.
- The extension still targets Node 20 even though the root engine constraint requires a newer Node version; this keeps the extension compatible with the supported VS Code runtime.

**Section sources**
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/desktop-extension/esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)

### Embedded Postgres for Testing
The root development dependencies include `embedded-postgres` version 16.14.0-beta.17. A helper script manages a persistent local PostgreSQL instance for integration tests:

- Data directory: `.local/postgres`.
- Port: 55432.
- Test database: `codehaven_test`.
- Application role: `codehaven`, created with login, password, `nosuperuser`, `nobypassrls`, and `createdb`.
- Superuser bootstrap: The embedded cluster is initialized as `postgres` so the application role cannot accidentally become superuser.
- Lifecycle commands: `up` initializes and starts the database; `down` stops it using the platform-appropriate process termination method.

This approach removes Docker as a hard requirement for local development while preserving realistic security boundaries for row-level security tests.

```mermaid
flowchart TD
  Start(["Developer runs live-db script"]) --> Command{"Command?"}
  Command -->|"up"| InitCheck["Check .local/postgres/PG_VERSION"]
  InitCheck --> Initialized{"Database initialised?"}
  Initialized -->|"No"| Initialise["Run initdb"]
  Initialized -->|"Yes"| Start["Start embedded Postgres"]
  Initialise --> Start
  Start --> CreateRole["Create codehaven role"]
  CreateRole --> EnsureDb["Create codehaven_test if missing"]
  EnsureDb --> PrintUrl["Print DATABASE_URL and address"]
  PrintUrl --> Running["Server running in foreground"]
  Command -->|"down"| ReadPid["Read postmaster.pid"]
  ReadPid --> Kill{"Platform?"}
  Kill -->|"Windows"| Taskkill["taskkill /f /t /pid ..."]
  Kill -->|"macOS/Linux"| SigInt["Kill process with SIGINT"]
  Taskkill --> Stopped["Process stopped"]
  SigInt --> Stopped
```

**Diagram sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

## Architecture Overview
At a high level, CodeHaven separates concerns by package:

- `@codehaven/contracts` defines shared Zod schemas and types.
- Domain packages (`memory-core`, `index-core`, `collaboration-domain`, `context-core`) implement business logic and depend on contracts.
- `@codehaven/agent-core` coordinates agent-related concepts and depends on contracts.
- `@codehaven/db` encapsulates database access and is consumed by the API.
- `@codehaven/api` is the HTTP-facing application that uses `pg`, `@node-rs/argon2`, and workspace packages.
- `desktop-extension` is a VS Code extension built with esbuild.
- `@codehaven/local-agent-bridge` is a small bridge package depending on contracts.
- `apps/web` is the production front door, built by Vite and importing the studio’s source through an alias.
- `design/studio` is the shared design application and UI source consumed by the front door.

```mermaid
graph LR
  Contracts["contracts"] --> Memory["memory-core"]
  Contracts --> Index["index-core"]
  Contracts --> Collaboration["collaboration-domain"]
  Contracts --> Agent["agent-core"]
  Memory --> Context["context-core"]
  Context --> Api["api"]
  Memory --> Api
  Index --> Api
  Collaboration --> Api
  Agent --> Api
  Contracts --> LocalBridge["local-agent-bridge"]
  Db["db"] --> Api
  DesktopExtension["desktop-extension"] --> Contracts
  DesktopExtension --> Memory
  DesktopExtension --> Index
  DesktopExtension --> Collaboration
  DesktopExtension --> Context
  DesktopExtension --> Agent
  WebFrontDoor["@codehaven/web"] --> StudioSource["design/studio/src"]
  StudioSource --> Contracts
  StudioSource --> Memory
  StudioSource --> Index
  StudioSource --> Collaboration
  StudioSource --> Context
  StudioSource --> Agent
```

**Diagram sources**
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [packages/agent-core/package.json:1-13](file://packages/agent-core/package.json#L1-L13)
- [packages/context-core/package.json:1-14](file://packages/context-core/package.json#L1-L14)

## Dependency Analysis
The workspace enforces a clear dependency direction: contracts sit at the bottom, domain packages depend only on contracts or other domain packages, and applications depend on both domain packages and the database layer.

| Package | Main runtime dependencies | Notes |
|---|---|---|
| `@codehaven/contracts` | `zod` | Shared schemas and types. |
| `@codehaven/memory-core` | `@codehaven/contracts` | Pure domain logic. |
| `@codehaven/index-core` | `@codehaven/contracts` | Indexing domain logic. |
| `@codehaven/collaboration-domain` | `@codehaven/contracts` | Collaboration domain logic. |
| `@codehaven/context-core` | `@codehaven/contracts`, `@codehaven/memory-core` | Context logic layered over memory. |
| `@codehaven/agent-core` | `@codehaven/contracts` | Agent coordination logic. |
| `@codehaven/db` | None declared | Database access abstraction. |
| `@codehaven/api` | All relevant workspace packages, `pg`, `@node-rs/argon2` | HTTP application boundary. |
| `desktop-extension` | All relevant workspace packages | VS Code extension, built with esbuild. |
| `@codehaven/local-agent-bridge` | `@codehaven/contracts` | Minimal bridge package. |
| `@codehaven/web` | `react`, `react-dom` | Production front door built by Vite. |
| `codehaven-studio` | React UI libraries, D3, GSAP, Radix, Tailwind utilities | Shared design application source. |

**Updated** Both browser applications pin every dependency to an exact version. This means:

- `apps/web` pins React 19.3.1, Vite 8.3.5, Tailwind CSS 4.3.3, and related tooling.
- `design/studio` pins React 19.3.1, Vite 8.3.5, Radix UI components, D3 visualization libraries, GSAP, Lucide icons, Motion, and Tailwind utilities.
- There is no caret or tilde range around these versions in either package file.
- CI and contributors resolve these applications independently from the root pnpm workspace.

Potential coupling risks:

- Many packages depend on `contracts`; changes there should be treated as interface changes.
- The API package has the broadest runtime dependency set and should be reviewed before adding new heavy dependencies.
- The desktop extension bundles many workspace packages, increasing bundle size; keep unused imports out of extension entry points.
- The front door shares source code with the studio, so React version mismatches must be avoided through the `dedupe` configuration.

**Section sources**
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

## Build and Development Toolchain

### Monorepo Setup with pnpm
The root `package.json` declares:

- `private: true`, indicating this is a monorepo root.
- `type: "module"`, making the root package ESM.
- `packageManager: "pnpm@12.14.0"`, locking the package manager version.
- Engine constraint: Node.js >= 26.7.0.

The workspace file includes packages, apps, and tests, and explicitly allows `esbuild` and selected embedded-postgres platform binaries to build platform-specific artifacts through their postinstall scripts.

**Updated** `apps/web` and `design/studio` are deliberately excluded from the workspace. They install with npm and maintain separate `node_modules` trees. This separation prevents the root workspace from interfering with the hand-made `node_modules` junctions the repository relies on.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)

### Shared TypeScript Configuration
All packages inherit from `tsconfig.base.json`. The root `tsconfig.json` aggregates project references for the full build. The test config extends the base configuration, disables emission, narrows included files, and enables JS support for test helpers.

The studio design application uses a different TypeScript profile suited to a browser bundler:

- Target: ES2022.
- Library: ES2022 plus DOM types.
- Module resolution: `bundler`, matching Vite’s expectations.
- JSX: `react-jsx`.
- No emission: compilation is used for type checking only.

Recommended practices:

- Keep package-specific overrides minimal.
- Use project references rather than duplicating compiler options for pnpm workspace packages.
- Treat the studio’s `bundler` module resolution as an exception tied to Vite.
- Run `pnpm typecheck` to validate both production and test configurations.

**Section sources**
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)
- [tsconfig.test.json:1-12](file://tsconfig.test.json#L1-L12)
- [design/studio/tsconfig.json:1-19](file://design/studio/tsconfig.json#L1-L19)

### Single Linter and Formatter with Biome
Biome is the single source of truth for formatting and linting across the workspace. The root configuration:

- Includes all files except `vscode`, `.graphify`, `.opencode`, lockfiles, generated output, and `node_modules`.
- Uses space indentation, width 2, and line width 100.
- Enables recommended linter rules.
- Provides an assist action for organizing imports.

Scripts available at the root:

| Script | Behavior |
|---|---|
| `lint` | Runs Biome check without formatting. |
| `format` | Writes formatted code across the workspace. |
| `format:check` | Checks formatting without writing. |

**Section sources**
- [biome.json:1-22](file://biome.json#L1-L22)
- [package.json:1-30](file://package.json#L1-L30)

### Development Dependencies
Root development dependencies include:

| Dependency | Version | Role |
|---|---:|---|
| `@biomejs/biome` | 2.5.15 | Linting and formatting. |
| `@types/node` | 26.6.5 | Node.js type declarations. |
| `@vscode/test-electron` | 3.1.0 | Electron-based test utilities for VS Code extensions. |
| `embedded-postgres` | 16.14.0-beta.17 | Local PostgreSQL instance for tests. |
| `typescript` | 6.0.3 | Compiler used by the workspace. |

The API package pins `pg` and `@types/pg` together, reducing type/driver mismatch risk.

**Updated** The browser applications maintain their own development dependencies:

| Application | Development Dependencies | Role |
|---|---|---|
| Front door | Vite 8.3.5, React plugin 6.1.2, Tailwind CSS 4.3.3, TypeScript 7.0.2 | Vite build pipeline and type checking. |
| Studio | Vite 8.3.5, React plugin 6.1.2, Tailwind CSS 4.3.3, TypeScript 7.0.2, Vitest 5.0.5 | Build pipeline, type checking, and component/page tests. |

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

## Testing Strategy
CodeHaven uses Node’s built-in test runner through `node --test`. The root scripts define:

- `test`: Runs unit tests under `packages/*/test/**/*.test.ts` and `apps/*/test/**/*.test.ts`.
- `test:integration`: Runs integration tests under `tests/integration/**/*.test.ts`.
- `test:e2e`: Runs end-to-end tests under `tests/e2e/**/*.test.ts`.
- `test:opencode-live` and `test:opencode-bridge-live`: Live integration scripts for agent-related flows.

The studio design application adds its own test command:

- `vitest run`: Executes studio tests under `design/studio/test`.

The live database helper supports integration testing by providing a non-superuser application role and a per-test-capable setup.

```mermaid
sequenceDiagram
  participant Dev as "Developer"
  participant Pnpm as "pnpm scripts"
  participant NodeTest as "Node test runner"
  participant Vitest as "Vitest"
  participant LiveDb as "live-db.mjs"
  participant PG as "Embedded Postgres"

  Dev->>Pnpm: Run test:integration
  Pnpm->>NodeTest: node --test tests/integration/**/*.test.ts
  Note over NodeTest: Tests connect to a real database
  Dev->>LiveDb: node scripts/live-db.mjs up
  LiveDb->>PG: initialise() + start()
  LiveDb->>PG: create role and database
  PG-->>Dev: DATABASE_URL and address
  NodeTest->>PG: Execute migration and queries
  Dev->>LiveDb: node scripts/live-db.mjs down
  LiveDb->>PG: Stop process
  Dev->>Vitest: Run studio tests
  Vitest-->>Dev: Component and page results
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

## Version Compatibility Matrix

| Component | Current Version | Environment or Constraint | Notes |
|---|---:|---|---|
| Node.js | >= 26.7.0 | Root engines field | Required by the workspace. |
| pnpm | 12.14.0 | Root packageManager field | Locks package manager version. |
| TypeScript | 6.0.3 | Root devDependencies | Used for compilation and project references. |
| TypeScript (browser apps) | 7.0.2 | apps/web and design/studio devDependencies | Used for Vite-era type checking. |
| Biome | 2.5.15 | Root devDependencies | Linter and formatter. |
| Zod | 4.6.7 | contracts package | Schema validation boundary. |
| pg | 8.23.1 | API package | PostgreSQL driver. |
| @types/pg | 8.23.1 | API package | Must match `pg` major/minor for accurate types. |
| @node-rs/argon2 | 2.2.2 | API package | Rust-backed Argon2. |
| embedded-postgres | 16.14.0-beta.17 | Root devDependencies | Local Postgres for testing. |
| esbuild | 0.28.2 | Desktop extension devDependencies | Bundles the VS Code extension. |
| vscode (extension engine) | ^1.140.0 | Desktop extension engines field | Declared VS Code version range. |
| Vite | 8.3.5 | Browser applications | Bundler for front door and studio. |
| React | 19.3.1 | Browser applications | Pinned exactly in both npm projects. |
| Tailwind CSS | 4.3.3 | Browser applications | Tailwind CSS v4 with Vite plugin. |
| Vitest | 5.0.5 | Studio devDependencies | Component and page tests for the design application. |

**Updated** The matrix now distinguishes between the pnpm workspace’s TypeScript 6 toolchain and the browser applications’ TypeScript 7 toolchain, and includes the exact-pinned browser dependencies.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

## Upgrade Procedures

### Upgrading TypeScript
1. Update `typescript` in the root `package.json`.
2. Run `pnpm install`.
3. Run `pnpm typecheck` to validate all project references.
4. If compilation errors appear, review whether stricter TS 6 features require code adjustments.
5. Confirm tests still pass with `pnpm test` and `pnpm test:integration`.

For the browser applications:

1. Update `typescript` in `apps/web/package.json` and `design/studio/package.json`.
2. Install with npm in each application directory.
3. Run the application’s `typecheck` script.
4. Verify Vite builds succeed.

### Upgrading Zod
1. Update `zod` in `packages/contracts/package.json`.
2. Run `pnpm install`.
3. Review Zod v4 changelog for breaking changes.
4. Run `pnpm typecheck` and `pnpm test` to validate schema usage across the workspace.
5. Pay special attention to error messages and validation API differences.

### Upgrading pg and @types/pg
1. Update both `pg` and `@types/pg` in `apps/api/package.json` to matching versions.
2. Run `pnpm install`.
3. Run `pnpm typecheck`.
4. Run integration tests against the live database to verify driver behavior.
5. Review `pg` release notes for connection or query API changes.

### Upgrading @node-rs/argon2
1. Update `@node-rs/argon2` in `apps/api/package.json`.
2. Run `pnpm install`.
3. Verify native binary installation succeeds.
4. Run tests that exercise password hashing.
5. Check for deprecations in hash options or API changes.

### Upgrading embedded-postgres
1. Update `embedded-postgres` in the root `package.json`.
2. Remove or refresh `.local/postgres` if initialization behavior changes.
3. Run `node scripts/live-db.mjs up`.
4. Validate that `DATABASE_URL` is printed and the database accepts connections.
5. Run integration tests.

### Upgrading esbuild
1. Update `esbuild` in `apps/desktop-extension/package.json`.
2. Run `pnpm install`.
3. Run `pnpm --filter desktop-extension build`.
4. Verify the output exists at `dist/extension.cjs`.
5. If the extension fails to load in VS Code, compare bundling behavior with previous versions and adjust `external` dependencies if necessary.

### Upgrading Browser Applications
Because `apps/web` and `design/studio` pin dependencies to exact versions:

1. Edit the relevant dependency in `apps/web/package.json` or `design/studio/package.json`.
2. Replace the value with the desired exact version.
3. Run `npm install` inside that application directory.
4. For the studio, run `npm test` to validate component and page tests.
5. For the front door, run `npm run build` to confirm Vite produces the expected bundle.
6. Confirm that React and React DOM remain identical across both applications to avoid duplicate React instances.

**Updated** Exact pinning means upgrades are deliberate manual actions rather than automatic minor or patch bumps. Every change should be reviewed individually.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [packages/contracts/package.json:1-20](file://packages/contracts/package.json#L1-L20)
- [apps/api/package.json:1-25](file://apps/api/package.json#L1-L25)
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/desktop-extension/esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)

## Platform Requirements

### Windows
- Node.js >= 26.7.0 is required.
- pnpm 12.14.0 is locked through the root package manager declaration.
- `embedded-postgres` must install a Windows-compatible binary; the workspace allows `esbuild` and selected embedded-postgres platform binaries to build platform binaries.
- The live database script uses `taskkill /f /t /pid ...` to stop Postgres on Windows.
- Browser applications install with npm and rely on platform-native Vite and Node tooling.

### macOS
- Node.js >= 26.7.0 is required.
- pnpm 12.14.0 is locked through the root package manager declaration.
- `embedded-postgres` installs a macOS-compatible binary.
- The live database script terminates Postgres using `SIGINT`.
- Browser applications install with npm and rely on platform-native Vite and Node tooling.

### Linux
- Node.js >= 26.7.0 is required.
- pnpm 12.14.0 is locked through the root package manager declaration.
- `embedded-postgres` installs a Linux-compatible binary.
- The live database script terminates Postgres using `SIGINT`.
- Browser applications install with npm and rely on platform-native Vite and Node tooling.

Common platform considerations:

- Native dependencies such as `@node-rs/argon2` and `embedded-postgres` require platform binaries.
- The workspace explicitly permits `esbuild` and selected embedded-postgres platform binaries to build platform binaries.
- CI and developer environments should ensure native build tools are available if native addons need recompilation.
- Because `apps/web` and `design/studio` are outside the pnpm workspace, npm must be available to install their dependencies.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

## Troubleshooting Guide

### TypeScript Build Fails Across Packages
Symptoms:

- Incremental build errors.
- Missing type information in IDEs.
- Errors appearing in unrelated packages.

Likely causes:

- One package changed a shared contract without updating dependent packages.
- Project reference order or composite build state is stale.

Recovery steps:

1. Run `pnpm typecheck`.
2. Fix errors starting from `@codehaven/contracts`.
3. Re-run the build after fixing upstream types.
4. Clear build caches if incremental state appears corrupted.

**Section sources**
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)
- [tsconfig.json:1-15](file://tsconfig.json#L1-L15)

### Node.js Engine Mismatch
Symptoms:

- Installation warnings about unsupported Node versions.
- Unexpected runtime behavior due to unsupported ESM features.

Recovery steps:

1. Install Node.js >= 26.7.0.
2. Use the pnpm version declared in the root package.
3. Avoid overriding the engine constraint unless intentionally maintaining legacy compatibility.

**Section sources**
- [package.json:1-30](file://package.json#L1-L30)

### Embedded Postgres Cannot Start
Symptoms:

- Port 55432 already in use.
- Initialization fails because `.local/postgres` contains unexpected data.
- Role or database creation fails.

Recovery steps:

1. Stop any existing Postgres process on port 55432.
2. Run `node scripts/live-db.mjs down`.
3. Delete `.local/postgres` if the cluster is corrupted.
4. Run `node scripts/live-db.mjs up`.
5. Confirm that `DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` is printed.

**Section sources**
- [scripts/live-db.mjs:1-108](file://scripts/live-db.mjs#L1-L108)

### Desktop Extension Does Not Load
Symptoms:

- VS Code reports the extension failed to activate.
- Bundle output is missing or incorrectly formatted.

Recovery steps:

1. Run `pnpm --filter desktop-extension build`.
2. Confirm `dist/extension.cjs` exists.
3. Verify `vscode` is marked as external.
4. Check that the extension manifest still points to the CJS main.
5. Clear VS Code extension cache if needed.

**Section sources**
- [apps/desktop-extension/package.json:1-153](file://apps/desktop-extension/package.json#L1-L153)
- [apps/desktop-extension/esbuild.config.mjs:1-28](file://apps/desktop-extension/esbuild.config.mjs#L1-L28)

### Formatting or Linting Conflicts
Symptoms:

- Biome reports inconsistent formatting.
- Import organization differs between editors.

Recovery steps:

1. Run `pnpm format`.
2. Run `pnpm lint`.
3. Configure your editor to use Biome as the default formatter and linter.
4. Do not add separate ESLint or Prettier configurations for the workspace.

**Section sources**
- [biome.json:1-22](file://biome.json#L1-L22)
- [package.json:1-30](file://package.json#L1-L30)

### Front Door or Studio Cannot Resolve React
Symptoms:

- Vite warns about multiple copies of React.
- Hooks fail at runtime because two React instances are loaded.
- Studio components render correctly locally but break in the front door.

Likely cause:

- The front door and studio resolved different `react` or `react-dom` packages.

Recovery steps:

1. Confirm both applications pin React 19.3.1 and React DOM 19.3.1.
2. Delete the application’s `node_modules` and reinstall with npm.
3. Verify `apps/web/vite.config.ts` includes `react` and `react-dom` in `resolve.dedupe`.
4. Confirm the studio is still excluded from the pnpm workspace.

**Section sources**
- [apps/web/package.json:1-26](file://apps/web/package.json#L1-L26)
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [design/studio/package.json:1-1](file://design/studio/package.json#L1-L1)
- [pnpm-workspace.yaml:1-18](file://pnpm-workspace.yaml#L1-L18)

### Vite Build Fails in Browser Applications
Symptoms:

- `npm run build` fails.
- Tailwind CSS or React plugin cannot be resolved.
- Studio source cannot be imported from the front door.

Recovery steps:

1. Run `npm install` in the failing application directory.
2. Confirm Vite 8.3.5, the React plugin, and Tailwind CSS v4 are installed.
3. For the front door, verify the `@studio` alias points to `design/studio/src`.
4. Confirm `fs.allow` in the front door’s Vite config includes the repository root.
5. Run `npm run build` again.

**Section sources**
- [apps/web/vite.config.ts:1-38](file://apps/web/vite.config.ts#L1-L38)
- [design/studio/vite.config.ts:1-12](file://design/studio/vite.config.ts#L1-L12)

## Conclusion
CodeHaven’s stack emphasizes predictable, type-safe boundaries and fast iteration:

- TypeScript with `nodenext` ESM provides a modern module model and strong compile-time guarantees for the Node-side monorepo.
- Zod centralizes runtime validation at the contracts boundary.
- `pg` gives direct, controllable access to PostgreSQL.
- `@node-rs/argon2` delivers secure, performant password hashing.
- esbuild keeps the VS Code extension build fast and focused.
- embedded-postgres enables realistic local testing without Docker.
- Vite powers the browser applications.
- pnpm workspaces, a shared TypeScript base, and Biome keep the Node-side monorepo consistent.
- Exact dependency pinning in `apps/web` and `design/studio` makes the browser applications’ dependency graphs deterministic and intentional.

When upgrading, treat `contracts`, `pg`, `embedded-postgres`, and the browser application dependencies as high-impact areas because they affect shared interfaces, database behavior, test reproducibility, and frontend stability. Always validate with the root typecheck, unit tests, integration tests, studio tests, and platform-specific build steps.