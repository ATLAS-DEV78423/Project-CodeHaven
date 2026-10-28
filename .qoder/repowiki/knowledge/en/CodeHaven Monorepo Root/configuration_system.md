## Overview

This monorepo has no centralized configuration framework. Runtime configuration is split across four independent mechanisms, each owned by one app or the workspace root:

1. **Node `process.env`** for the API server and local agent bridge.
2. **CLI flags** for the local agent bridge.
3. **VS Code `workspace.getConfiguration("codehaven")` settings** for the desktop extension.
4. **JSON manifest files** at the repository root (`opencode.json`, `biome.json`, `pnpm-workspace.yaml`, `tsconfig.*.json`, `package.json`).

There is no `.env` loader (no `dotenv` dependency in any `package.json`), no shared config package, and no environment-layering convention beyond what Node provides.

## Root-level manifests

- `package.json` — pnpm workspace entry; declares Node engine `>=26.7.0`, scripts (`lint`, `format`, `typecheck`, `test`, `build`, `test:integration`, `test:e2e`, `test:opencode-live`, `test:opencode-bridge-live`), and dev dependencies.
- `pnpm-workspace.yaml` — defines workspace members as `packages/*`, `apps/*`, `tests/*`; explicitly enables esbuild's postinstall build via `allowBuilds: esbuild: true`.
- `biome.json` — single Biome config for the whole repo (excludes `vscode`, `!.graphify`, `!.opencode`, `pnpm-lock.yaml`, `dist`, `node_modules`); formatter: space indent, width 100; linter preset `recommended`; auto-import organizer on.
- `tsconfig.base.json` — shared compiler options: ES2023 target, `nodenext` module resolution, strict mode, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, isolated modules, composite + declaration + source maps.
- `tsconfig.json` — project references for every package and app under `packages/` and `apps/`.
- `opencode.json` — Opencode MCP client config declaring two servers (`memorix` via local command, `context7` via `npx -y @upstash/context7-mcp@latest`).

These are declarative build/tool configs; they are not runtime configuration consumed by application code.

## API server (`apps/api/src/server.ts`)

The API reads a single feature flag from the environment:

```typescript
const value = process.env[IDENTITY_HEADERS_FLAG];
```

No other `process.env` access appears in the server bootstrap path; all other runtime inputs (ports, database URLs, secrets) are wired through function parameters and TypeScript interfaces defined in the same file (`RealtimeStreamConfig`, `RateLimitConfig`, etc.). There is no validation schema for env vars and no error handling for missing keys — the caller is responsible for supplying them.

## Local agent bridge (`apps/local-agent-bridge/src/main.ts`)

Configuration comes exclusively from CLI flags parsed by `parseArgs(argv)`:

| Flag | Type | Meaning |
|---|---|---|
| `--socket <path>` | required string | Unix socket path the bridge binds |
| `--session-dir <path>` | optional string | Per-user session directory (defaults to `<os.tmpdir()>/codehaven-bridge-<username>`) |
| `--workspace <root>` | repeatable | Workspace roots to expose |
| `--version` | boolean | Print version and exit |

Unknown flags throw `Error("unknown argument")`. Missing required values throw an error naming the flag. The bridge never reads `process.env` for its own configuration — only inherits `PATH` when spawning child worktree commands.

Security constraints enforced at startup:
- Session directory cannot be a symlink.
- Must be owned by the current user (checked via `process.getuid()`).
- Socket must resolve inside the real (non-symlinked) session directory.
- Directory permissions are set to `0o700`.

## Desktop extension (`apps/desktop-extension/src/extension.ts`)

Reads VS Code settings via `vscode.workspace.getConfiguration("codehaven")`:

| Setting key | Default | Meaning |
|---|---:|---|
| `bridge.sessionFilePath` | `""` → falls back to `<tmpdir>/codehaven-bridge-<user>/<BRIDGE_SESSION_FILE_NAME>` | Path to the bridge session token file |
| `api.baseUrl` | `""` | Base URL for the CodeHaven API; if empty, sign-in is disabled |

Malformed `api.baseUrl` does not crash activation — it shows a warning message and continues without an account client. This is the only place in the codebase that uses VS Code's settings API.

## Secrets and sensitive data

- No `.env` files exist at the repository root or per-app level.
- No `dotenv` dependency exists anywhere.
- The bridge generates a random 32-byte hex token per session (`randomBytes(32).toString("hex")`) and stores it in a per-user session file under the locked-down session directory.
- The API's identity headers flag is read directly from `process.env` with no masking or validation.

## Conventions observed

- Each app owns its own configuration mechanism; there is no shared `config` package.
- Runtime configuration is passed as explicit function arguments (not global state) wherever possible — e.g., `createBridgeServer({ token, workspaces, logger })`, `createApiClient({ baseUrl })`.
- Environment variables are used only for deployment-time switches, not for structured application settings.
- CLI arguments use long `--flag` names with separate values, validated eagerly during parsing.
- VS Code extension settings live under the namespace `codehaven.*`.
- Repository-wide tooling config lives in flat JSON/YAML files at the root, excluded from lint/format where appropriate.

## Constraints

- The workspace root requires Node `>=26.7.0` (declared in `package.json` `engines`).
- The TypeScript build requires all referenced packages to type-check successfully (`tsc --build` driven by `tsconfig.json` references).
- The bridge refuses to start if the session directory is a symlink, not owned by the current user, or if the socket resolves outside it.
- Unknown CLI flags cause immediate failure — there is no passthrough behavior.