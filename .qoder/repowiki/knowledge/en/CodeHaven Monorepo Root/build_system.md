## Approach

The Codehaven monorepo is built as a **pnpm workspace** (v12.14.0, pinned in root `package.json` via `packageManager`). There is no Makefile, no top-level Dockerfile, and no custom build framework: the build surface is Node/TypeScript (`tsc --build`) plus Vite/esbuild for browser bundles, orchestrated through npm scripts and a single GitHub Actions workflow.

## Key files

- `package.json` — root scripts: `lint`, `format`, `typecheck`, `test`, `test:integration`, `test:e2e`, `db:up`/`db:down`, `dev`, `build`. Declares `engines.node >= 26.7.0`.
- `pnpm-workspace.yaml` — workspace globs `packages/*`, `apps/*`, `tests/*`; deliberately excludes `apps/web` because it uses Vite/npm and its hand-made `node_modules` junctions would be pruned by pnpm.
- `.github/workflows/ci.yml` — the only CI pipeline; runs on push and PR.
- `scripts/dev.mjs` — orchestrates the local dev stack (embedded Postgres via `live-db.mjs`, API, BFF) and provides a `--check` gate that probes two HTTP endpoints.
- `scripts/live-db.mjs` — starts/stops embedded Postgres used by `db:up`/`db:down` and the dev server.
- `tsconfig.base.json` / `tsconfig.json` / `tsconfig.test.json` — shared TypeScript compiler options; root `typecheck` runs both production and test tsconfigs.
- Per-package `package.json` + `tsconfig.json` under `packages/`, `apps/`, `design/studio/`.
- `biome.json` — lint/format rules consumed by `pnpm lint` / `pnpm format`.

## Architecture and conventions

### Workspace layout

Three workspace roots are managed by pnpm:

| Root | Purpose |
|---|---|
| `packages/*` | Shared libraries (agent-core, collaboration-domain, context-core, contracts, db, index-core, memory-core) |
| `apps/*` | Node services (api, bff, desktop-extension, local-agent-bridge); `apps/web` is excluded from the pnpm graph |
| `tests/*` | Integration suite under `tests/integration/` |

`apps/web` and `design/studio` are intentionally outside the pnpm workspace: they install their own dependencies via npm/Vite and use hand-maintained `node_modules` symlinks that pnpm's pruning would destroy.

### Build steps

1. **Install**: `pnpm install --frozen-lockfile` (CI). The root `pnpm-workspace.yaml` whitelists native builds via `allowBuilds` for `esbuild` and `@embedded-postgres/linux-x64` / `windows-x64`, because those packages download platform binaries in postinstall.
2. **Lint**: `biome check --formatter-enabled=false .`
3. **Format check**: `biome format .`
4. **Typecheck**: `tsc --build --force && tsc -p tsconfig.test.json` (both production and test configs).
5. **Test**: `node --test` against `packages/*/test/**/*.test.ts` and `apps/*/test/**/*.test.ts`.
6. **Integration tests**: `pnpm test:integration` runs `tests/integration/**/*.test.ts` against a real Postgres service.
7. **E2E**: `pnpm test:e2e` launches VS Code via `@vscode/test-electron` under xvfb on CI.
8. **Build**: `tsc --build` across all packages/apps with workspace references.
9. **Extension bundle**: `pnpm --filter ./apps/desktop-extension build` (esbuild), then hashed to `apps/desktop-extension/dist/extension.cjs.sha256`.

### CI jobs

The single `ci` job runs on `ubuntu-latest` with a `postgres:16` service container. It provisions a non-superuser `codehaven` role (nosuperuser, nobypassrls, createrole, createdb) and a `codehaven_test` database before running the suites that exercise row-level security policies. A dedicated step re-runs two database-backed suites individually and asserts neither prints `# SKIP`, so a skipped database suite fails the whole job.

Artifacts uploaded are `apps/desktop-extension/dist/extension.cjs`, its SHA-256, and `packages/contracts/dist/`.

### Dev script

`scripts/dev.mjs` is a process manager: it spawns the embedded Postgres, the API (with dev seed), and the BFF, waits for each to be ready, prints the front-door URL and sign-in address, and forwards child output while swallowing connection strings and seed passwords from stdout. `--check` mode performs two HTTP probes (`/bff/api/workspaces` → 401, `/sign-in` → 200 HTML) and exits non-zero on failure; this is the documented "gate" run for evidence bundles.

## Conventions and constraints

- **Node version**: `>=26.7.0` enforced by the `engines` field in root `package.json`.
- **pnpm version**: pinned to `12.14.0` via the `packageManager` field; CI installs the same version through `pnpm/action-setup@v4`.
- **Lockfiles**: CI requires `pnpm install --frozen-lockfile`, so dependency changes require updating `pnpm-lock.yaml`.
- **Native binary allowlist**: `pnpm-workspace.yaml` explicitly permits `esbuild` and the two `@embedded-postgres` platforms in `allowBuilds`; anything else will fail `pnpm install --frozen-lockfile`.
- **Workspace exclusion**: `apps/web` is excluded from the pnpm workspace by design (commented in `pnpm-workspace.yaml`) because it is a Vite/npm project whose `node_modules` junctions must not be pruned.
- **Database-backed tests require Postgres**: the integration suites and `packages/db/test/policies.test.ts` skip unless `DATABASE_URL` is set; CI enforces they actually run by asserting no `# SKIP` lines appear in their TAP output.
- **No top-level Makefile/Dockerfile**: packaging and deployment are not present in this snapshot of the repository — the build surface is entirely npm scripts + TypeScript compilation.
- **Per-package TypeScript**: every package/app has its own `tsconfig.json`; the root `typecheck` script compiles them via `tsc --build` with workspace references rather than a single global compile.
- **Biome for lint/format**: there is no ESLint at the root level; `biome.json` is the single source of linting/formatting rules.
- **Test runner**: Node's built-in `node --test` harness is used for unit and integration suites; Playwright-based e2e tests live under `tests/e2e/` and are gated behind an explicit existence check in the `test:e2e` script.