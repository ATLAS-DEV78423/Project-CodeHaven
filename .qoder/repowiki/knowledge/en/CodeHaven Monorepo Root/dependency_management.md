## System

The CodeHaven monorepo uses **pnpm** as the package manager and build orchestrator for all TypeScript/Node.js code. The root `package.json` pins the pnpm version via the `packageManager` field (`pnpm@12.14.0`) and enforces Node.js `>=26.7.0` through `engines`. The workspace is declared in `pnpm-workspace.yaml`, which scopes packages to three top-level directories: `packages/*`, `apps/*`, and `tests/*`. An explicit `allowBuilds: esbuild: true` entry permits esbuild's native postinstall binary, while everything else is frozen.

## Key Files

- `package.json` — root manifest declaring shared devDependencies (`@biomejs/biome`, `typescript`, `@types/node`, `@vscode/test-electron`) and workspace-wide scripts (`lint`, `format`, `typecheck`, `test`, `test:integration`, `test:e2e`, `build`).
- `pnpm-workspace.yaml` — workspace declaration plus the single `allowBuilds` exception for esbuild.
- `pnpm-lock.yaml` — generated lockfile (committed; CI runs `pnpm install --frozen-lockfile`).
- `.github/workflows/ci.yml` — CI pipeline that installs dependencies with `--frozen-lockfile`, caches pnpm, and runs the full suite against a real Postgres 16 service.
- `vscode/extensions/.npmrc`, `vscode/remote/.npmrc`, `vscode/build/.npmrc` — per-subtree npmrc overrides used by the vendored VS Code tree (not part of the CodeHaven workspace).

## Architecture and Conventions

- **Workspace layout**: Third-party libraries are declared per-package inside each `package.json` under `packages/` and `apps/`; there is no central dependency map beyond the root `package.json`'s shared `devDependencies`.
- **Version pinning**: All dependencies use exact versions (no ranges or caret prefixes). The root `package.json` pins Biome at `2.5.15`, TypeScript at `6.0.3`, `@types/node` at `26.6.5`, and `@vscode/test-electron` at `3.1.0`. Lockfile entries are committed alongside manifests.
- **Lockfile enforcement**: CI invokes `pnpm install --frozen-lockfile`, so any drift between `package.json` and `pnpm-lock.yaml` fails the build. There is no automated update bot configured in this repo (no Dependabot or Renovate config at the root).
- **Workspace hoisting**: pnpm's default strict virtual-store behavior applies; cross-package imports resolve through workspace links rather than duplicated copies.
- **Private registries / auth**: No `.npmrc` exists at the repository root, and no `registry=` or `_authToken=` directives appear in the workspace manifests. Authentication (if any) is expected to be supplied by the user's environment or a global npmrc outside the repo. The vendored VS Code subtree under `vscode/` carries its own `.npmrc` files configuring `disturl`, `target`, `runtime`, `legacy-peer-deps=true`, and long `timeout=180000`, but these do not affect the CodeHaven workspace.
- **Build-only exceptions**: `pnpm-workspace.yaml` explicitly allows only esbuild's postinstall script to run native builds (`allowBuilds: esbuild: true`). This is the sole workspace-level permission for building native modules during install.
- **CI caching**: GitHub Actions caches the pnpm store via `actions/setup-node@v4` with `cache: pnpm`, keyed on the pinned pnpm version.

## Rules Enforced

1. **Install must match the lockfile exactly** — enforced by `pnpm install --frozen-lockfile` in `.github/workflows/ci.yml`.
2. **Only pnpm may be used as the package manager** — enforced by the `packageManager: "pnpm@12.14.0"` field in the root `package.json`, which causes pnpm to reject invocation by other managers.
3. **Node.js version must be >=26.7.0** — declared in `engines.node`; CI sets Node 26 via `actions/setup-node@v4`.
4. **No arbitrary native build scripts run during install** — the workspace-level `allowBuilds` in `pnpm-workspace.yaml` whitelists only `esbuild`; all other packages with postinstall/native build steps will fail unless individually permitted.
5. **Workspace scope is limited to `packages/*`, `apps/*`, `tests/*`** — declared in `pnpm-workspace.yaml`; subprojects elsewhere (e.g., `vscode/`) are independent npm projects.