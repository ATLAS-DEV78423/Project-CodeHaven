## Approach

CodeHaven is a **pnpm workspace monorepo** of TypeScript packages and apps. There is no Makefile, Dockerfile, or custom build orchestrator at the repo root — the entire build pipeline is expressed through:

- `pnpm-workspace.yaml` (workspace membership)
- Root `package.json` scripts (lint, format, typecheck, test, build)
- Per-package `tsconfig.json` inheriting from shared `tsconfig.base.json`
- `apps/desktop-extension` using its own `esbuild.config.mjs` to bundle the VS Code extension
- GitHub Actions `.github/workflows/ci.yml` as the only CI entry point

## Key files

- `pnpm-workspace.yaml` — declares `packages/*`, `apps/*`, `tests/*`; explicitly allows `esbuild`'s native binary postinstall via `allowBuilds: esbuild: true`.
- `package.json` — pins `pnpm@12.14.0`, `node >=26.7.0`, and exposes `build`, `typecheck`, `lint`, `format`, `test`, `test:integration`, `test:e2e`, `test:opencode-live`, `test:opencode-bridge-live`.
- `biome.json` — Biome 2.x formatter/linter config (spaces, 2-indent, 100-col width); excludes `vscode/`, `.graphify/`, `.opencode/`, `dist/`, `node_modules/`.
- `tsconfig.base.json` — shared TS compiler options: `ES2023` target, `nodenext` module system, `composite: true`, `declaration: true`, `declarationMap: true`, `sourceMap: true`, strict mode flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`).
- `apps/desktop-extension/package.json` + `esbuild.config.mjs` — the only non-TypeScript build step; produces `dist/extension.cjs` with `exports` re-exporting `src/bridge-client/*` and `src/coordination/model.ts` for consumers.
- `.github/workflows/ci.yml` — single workflow running on push/pull_request against `ubuntu-latest` with a Postgres 16 service.

## Architecture and conventions

### Workspace layout
Packages under `packages/*` are library packages (e.g. `@codehaven/agent-core`, `@codehaven/contracts`, `@codehaven/db`), each with its own `package.json` and `tsconfig.json`. Apps under `apps/*` consume them via `workspace:*` dependencies. The `tests/*` workspace contains integration tests that depend on all packages.

### Type-checked build
`pnpm build` runs `tsc --build` (project references) across every package's `tsconfig.json`. Declarations and sourcemaps are emitted alongside sources. `pnpm typecheck` additionally compiles `tsconfig.test.json`, so tests are type-checked but not necessarily emitted.

### Lint/format
Biome replaces ESLint/Prettier. `pnpm lint` runs `biome check --formatter-enabled=false .` (CI gate); `pnpm format` / `format:check` use Biome's built-in formatter.

### Test runner
Tests are plain `.test.ts` files executed by Node's built-in test runner (`node --test`), invoked directly from the root script — no Jest/Vitest. Three tiers exist:
- Unit tests: `packages/*/test/**/*.test.ts`, `apps/*/test/**/*.test.ts`
- Integration suite: `tests/integration/**/*.test.ts` (requires Postgres)
- E2E smoke tests: `tests/e2e/**/*.test.ts` (runs inside a real VS Code instance under xvfb)

Live tests (`test:opencode-live`, `test:opencode-bridge-live`) run against external services.

### Extension bundling
The desktop extension is built separately via `pnpm --filter ./apps/desktop-extension build`, which invokes `node esbuild.config.mjs`. CI hashes the resulting `apps/desktop-extension/dist/extension.cjs` with `sha256sum` and uploads both the bundle and its `.sha256` file as artifacts.

## CI flow (`.github/workflows/ci.yml`)

1. Checkout + setup pnpm 12.14.0 + Node 26 (cached).
2. Provision a Postgres 16 service and a non-superuser `codehaven` role owning `codehaven_test`.
3. `pnpm install --frozen-lockfile`.
4. Gate checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`.
5. Explicitly assert that the two database-backed suites (`apps/api/test/adapters/postgres-ports-live.test.ts`, `packages/db/test/policies.test.ts`) did **not** skip — confirming the Postgres service came up correctly.
6. Run integration suite: `pnpm test:integration`.
7. Full build: `pnpm build`.
8. Build extension bundle: `pnpm --filter ./apps/desktop-extension build`.
9. Generate `extension.cjs.sha256` next to the bundle.
10. Cache the VS Code test electron cache (`~/.vscode-test`) keyed by runner OS and version.
11. Run editor-hosted smoke tests under xvfb: `xvfb-run -a --server-args="-screen 0 1280x1280x24" pnpm test:e2e`.
12. Upload `extension.cjs`, `extension.cjs.sha256`, and `packages/contracts/dist/` as `codehaven-build-artifacts`.

## Conventions and constraints

- **Workspace membership**: Only directories matching `packages/*`, `apps/*`, `tests/*` are part of the pnpm workspace (`pnpm-workspace.yaml`).
- **Node version**: The repository requires Node `>=26.7.0` (`engines` in root `package.json`) and CI pins `actions/setup-node` to `26`.
- **pnpm version pinning**: Both root `package.json` (`packageManager`) and CI (`pnpm/action-setup@v4` with `version: 12.14.0`) lock to pnpm `12.14.0`.
- **Lockfile integrity**: CI installs with `--frozen-lockfile`.
- **TS project references**: Every package has its own `tsconfig.json` inheriting from `tsconfig.base.json`; the root `tsc --build` composes them.
- **Extension artifact contract**: `apps/desktop-extension/package.json` declares `main: "./dist/extension.cjs"`; CI verifies this path exists and publishes a SHA-256 checksum beside it.
- **Postgres RLS testing policy**: The CI job creates a `codehaven` role with `nosuperuser nobypassrls createrole` and asserts that the two database-backed suites do not skip, ensuring row-level security policies are exercised against a non-superuser connection.
- **Excluded paths**: Biome lints everything except `vscode/`, `.graphify/`, `.opencode/`, `dist/`, `node_modules/`.
- **Native build allowance**: `pnpm-workspace.yaml` explicitly enables `esbuild`'s platform-binary postinstall via `allowBuilds: esbuild: true`; other native builds remain disabled.