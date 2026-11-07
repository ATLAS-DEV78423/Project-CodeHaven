# Dependency Management in the Codehaven Monorepo

## System and Approach

The repository is a **pnpm workspace** monorepo for Node.js + TypeScript. The root `package.json` declares:

- `"private": true` — no npm publish.
- `"type": "module"` — ESM-only codebase.
- `"engines.node": ">=26.7.0"` — pinned minimum Node runtime.
- `"packageManager": "pnpm@12.14.0"` — pnpm version locked via Corepack, so every contributor and CI installs the exact same pnpm binary.

There is no `package-lock.json`; instead the lockfile is `pnpm-lock.yaml`, committed to the repo. CI runs `pnpm install --frozen-lockfile`, which rejects any deviation between `pnpm-lock.yaml` and the declared dependency graphs.

## Workspace Layout

`pnpm-workspace.yaml` defines four top-level patterns:

| Pattern | Meaning |
|---|---|
| `packages/*` | Shared libraries (agent-core, collaboration-domain, context-core, contracts, db, index-core, memory-core) |
| `apps/*` | Runtime apps (api, bff, desktop-extension, local-agent-bridge, web) |
| `tests/*` | Integration/e2e suites |
| `!apps/web` | Excluded from the workspace |

`apps/web` is deliberately excluded because it is a browser bundle built by Vite, not a Node package imported by anything else; including it would force `pnpm install` and re-verify hand-made `node_modules` junctions that the repo depends on. It installs separately via npm alongside `design/studio`.

## Build-time Dependencies

The workspace opts into pnpm's `allowBuilds` list so that packages which run native postinstall scripts are permitted:

- `esbuild`
- `@embedded-postgres/linux-x64`
- `@embedded-postgres/windows-x64`

This is necessary because esbuild and embedded-postgres download platform-specific binaries during install. Without the explicit allowlist, `pnpm install --frozen-lockfile` fails when an unapproved build occurs on a new platform.

## Versioning Strategy

Each sub-package under `packages/*` has its own `package.json` with its own `dependencies` / `devDependencies`. There is no root-level dependency graph beyond tooling (`typescript`, `@biomejs/biome`, `@types/node`, `@vscode/test-electron`, `embedded-postgres`). Cross-package references use pnpm's workspace protocol (the workspace resolver resolves them locally rather than publishing/requiring versions). This is visible in each package's `package.json`.

## CI Enforcement

`.github/workflows/ci.yml` enforces the following dependency policy:

1. `pnpm/action-setup@v4` pins pnpm to `12.14.0` (matching `packageManager` in root).
2. `actions/setup-node@v4` uses Node `26` with `cache: pnpm`.
3. `pnpm install --frozen-lockfile` — the lockfile is authoritative; any drift fails CI.
4. Lint, format, typecheck, test, integration tests, and build all run after install.
5. The extension bundle hash (`extension.cjs.sha256`) is computed as part of CI artifacts so the produced artifact is verifiable against a downloaded copy.

## Conventions Observed

- All third-party Node dependencies are declared in per-package `package.json` files under `packages/*` and `apps/*`.
- The lockfile `pnpm-lock.yaml` is the single source of truth; `--frozen-lockfile` is used in CI.
- pnpm workspaces resolve inter-package dependencies without publishing.
- Native/postinstall builds are whitelisted explicitly in `pnpm-workspace.yaml` via `allowBuilds`.
- Browser-only bundles (`apps/web`, `design/studio`) bypass pnpm and install via npm.
- The workspace intentionally excludes `apps/web` to avoid forcing a full pnpm install that would overwrite hand-maintained node module junctions.
- Node engine version is constrained at the workspace root via `engines.node`.

## Notable Absences

- No vendored third-party JS source (no `vendor/` directory); dependencies are resolved through pnpm.
- No private npm registry configuration in this repository snapshot (no `.npmrc` at the root; the `vscode/` subtree contains its own `.npmrc` but that belongs to the VS Code tree-of-life fork, not the Codehaven app code).
- No Dependabot or Renovate configuration in the Codehaven root; updates appear to be performed manually.