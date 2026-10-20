# CP1.4 — Local Bridge Protocol, Bridge Process, and Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the local bridge as a real, testable process: a versioned, authenticated, workspace-bound IPC protocol owned by `packages/contracts`, a bridge that launches local processes with argument arrays inside an approved workspace, and a client that both the desktop extension and the integration suite use.

**Architecture:** The bridge is a separate local Node process reached over a Unix domain socket in a per-user private directory. It writes a session file (mode `0600`) containing the socket path and a one-time authentication token; the client reads that file, connects, and proves itself with the token in a first `handshake` frame. Every frame is one line of JSON validated by `packages/contracts`; a connection that has not completed a handshake may issue no other command. Process launch uses `spawn(executable, args, { shell: false })` with the cwd resolved and proven to sit inside an approved workspace root, and requires an explicit approval record.

**Tech Stack:** Node 26.7.0 (`node:net`, `node:child_process`, `node:crypto`, `node:fs`), TypeScript 6.0.3 (ESM, `nodenext`, project references), pnpm 12.14.0, zod 4.6.7, `node --test`.

**Spec:**
- `references and planning/development-roadmap-and-checkpoints.md` — §6 CP1.4 (local bridge handshake), §6 CP1 exit gate, §14.1 security and privacy, §14.4 reliability and recovery, §14.5 observability
- `references and planning/architecture-blueprint.md` — §"Security, privacy, and reliability requirements", §"External API and event contract"
- `references and planning/backend-blueprint.md` — §3 desktop connector
- `AGENTS.md` (repo root) — architecture constraints (no-secret rules, argument arrays, trusted workspace), toolchain
- `docs/superpowers/plans/2026-10-19-cp1-foundation-toolchain-contracts.md` — the contracts package this plan extends (including its recorded Implementation Amendments)

**Scope note:** This plan covers CP1.4 only. CP1.3 (the VS Code extension shell: activation, workspace/trust detection, Mission Control entry point, status bar, empty/offline states) is a separate plan — it needs the VS Code extension toolchain and `@types/vscode`, and it consumes the client this plan delivers. CP1.5 (fork integration seam) stays separate. The CP1.2 exit assertion that "a valid fixture round-trips through extension, bridge, and API contract packages" is partially satisfied here: the bridge and the client are real consumers of `@codehaven/contracts` in this plan; the API and the extension host are still to come.

## Global Constraints

- Node `>= 26.7.0`; pnpm `12.14.0`; TypeScript `6.0.3`; zod `4.6.7`. Exact pins, no `^`/`~`.
- Source is ESM with `module`/`moduleResolution` = `nodenext`; every relative import carries an explicit `.ts` extension.
- `verbatimModuleSyntax` and `erasableSyntaxOnly` are on: no `enum`, no `namespace`, no parameter properties, no decorators. Type-only imports use `import type`.
- Tests use the Node built-in runner (`node --test`). No test framework, assertion library, or TS loader dependency.
- Biome is the only linter and formatter. The root `lint` script is `biome check --formatter-enabled=false .`.
- `packages/contracts` remains a leaf: it imports nothing from `apps/*` or other `packages/*`, and nothing outside `zod`.
- **Local process launch uses an argument array, never a shell string.** `shell` is never enabled. No command is ever built by string concatenation.
- **A process may only be launched inside a trusted, approved workspace**, with the cwd proven to resolve inside that workspace root, and only with an explicit approval record in the request.
- **The bridge token never appears in a log line, an error message, or a response payload.** The session file is written with mode `0600` inside a directory with mode `0700`.
- **Every frame is validated against `packages/contracts` before it reaches a handler.** An unknown command, an unknown field, or a malformed payload is rejected; it is never coerced.
- **A connection that has not completed a successful handshake may issue no other command.** An unauthorized client can never reach a process or Git handler.
- Logs carry IDs, timings, counts, state transitions, and result codes only. Source, prompts, environment values, credentials, paths, and tokens are redacted by the contracts logger.
- One logical conventional commit per task. No grouped commits.
- The VS Code fork in `vscode/` stays outside this workspace, outside Biome's scan, and outside every build.

## Review Focus

The five failure classes most likely to hurt a user even when the happy path works. Each line is pinned by a test in the task that owns the code.

1. **An unauthorized local client issuing a command.** A process that connects without the token, or with a wrong token, must reach no handler — not even a "read-only" one. Pinned in the bridge server and the integration suite.
2. **A command escaping the approved workspace.** A cwd of `../..`, a symlink pointing outside the root, or a workspace id that was never approved must be rejected before any process starts.
3. **Shell interpretation of an argument.** An argument containing `; rm -rf /` or `$(...)` must reach the child as one literal argument, never be executed.
4. **The token or a credential leaking into a log line or a response.** The session file's token, the client's token, and a secret-shaped value in a payload must not appear in any log line.
5. **A malformed or oversized frame reaching a handler.** Invalid JSON, a line over the size cap, an unknown command, an unknown field, and a payload of the wrong shape must all be rejected with a typed error and must not disturb other connections.

---

## File Structure

```
packages/contracts/
  src/bridge.ts            # protocol version, command union, request/response envelopes,
                           # per-command payload and result schemas, session-file shape
  src/logging.ts           # (modified) allow-list suffix additions: *Code, *Ms, *At, *Bytes
  src/index.ts             # (modified) export the bridge shapes
  test/bridge.test.ts      # contract unit tests

apps/local-agent-bridge/
  package.json
  tsconfig.json
  src/main.ts              # argument parsing, session file, server start, signal handling
  src/session-file.ts      # write/read the 0600 session file in a 0700 directory
  src/auth.ts              # constant-time token comparison
  src/workspace.ts         # approved workspace registry; cwd resolution inside a root
  src/process-registry.ts  # launched-process tracking; stop with SIGTERM then SIGKILL
  src/server.ts            # net server, NDJSON framing, handshake gate, command dispatch
  src/commands/git.ts      # git status via an argument array inside an approved workspace
  test/session-file.test.ts
  test/workspace.test.ts
  test/server.test.ts

apps/desktop-extension/
  package.json
  tsconfig.json
  src/bridge-client/client.ts     # connect, handshake, command helpers, typed errors
  src/bridge-client/errors.ts     # BridgeError
  test/bridge-client/client.test.ts

tests/integration/bridge/
  handshake.test.ts       # the handshake matrix + the command matrix
  package.json            # (modified) add the two workspace dependencies
```

---

### Task 1: Bridge protocol contracts

**Files:**
- Create: `packages/contracts/src/bridge.ts`
- Create: `packages/contracts/test/bridge.test.ts`
- Modify: `packages/contracts/src/index.ts`
- Modify: `packages/contracts/src/logging.ts` (allow-list suffix additions)
- Modify: `packages/contracts/test/logging.test.ts` (if the allow-list change affects it)

**Interfaces:**
- Consumes: `workspaceIdSchema`, `uuidSchema` from `./ids.ts`; `isoTimestampSchema` from `./schemas.ts`; `errorEnvelopeSchema` from `./errors.ts`.
- Produces: `BRIDGE_PROTOCOL_VERSION`, `bridgeCommandSchema`, `bridgeWorkspaceSchema`, `bridgeApprovalSchema`, `bridgeRequestSchema`, `bridgeResponseSchema`, `bridgeSessionFileSchema`, `handshakePayloadSchema`, `handshakeResultSchema`, `workspaceListResultSchema`, `processLaunchPayloadSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`, `gitStatusPayloadSchema`, `gitStatusResultSchema`, and their inferred types. Later tasks import these from `@codehaven/contracts` and from `../src/bridge.ts`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/bridge.test.ts` covers:

- `BRIDGE_PROTOCOL_VERSION` equals `1`.
- `bridgeCommandSchema.parse("handshake")` succeeds; `"process.run"` is rejected; `"HANDshake"` is rejected.
- `bridgeRequestSchema.parse({ id: "r1", command: "handshake", payload: { token: "0123456789abcdef0123456789abcdef", protocolVersion: 1, clientVersion: "1.0.0" } })` succeeds.
- The same request with `token` of 15 characters is rejected; with `protocolVersion: 2` is rejected; with `clientVersion: ""` is rejected.
- A request with an undeclared top-level key is rejected.
- A request with a payload that does not match its command is rejected — e.g. `command: "process.launch"` with a handshake payload.
- A request with `command: "not.a.command"` is rejected (the discriminated union has no such member).
- `bridgeRequestSchema.safeParse({ id: "r1", command: "workspace.list", payload: { extra: 1 } }).success` is `false` (the payload is a strict object with no fields).
- `processLaunchPayloadSchema` accepts `{ workspaceId: <uuid>, executable: "/bin/echo", args: ["a", "b"], cwd: "/tmp/ws", approval: { approvedAt: "2026-10-20T10:00:00.000Z", approvedBy: "user" } }`.
- The same payload without `approval` is rejected; with `approval.approvedBy: "system"` is rejected; with an extra `env` field is rejected (no environment pass-through in this checkpoint).
- `processLaunchPayloadSchema.safeParse({ ...valid, args: ["x".repeat(4097)] }).success` is `false`.
- `bridgeResponseSchema.parse({ id: "r1", status: "ok", payload: { any: "thing" } })` succeeds; `{ id: "r1", status: "error", error: { code: "unauthorized", message: "bad token" } }` succeeds; `{ id: "r1", status: "ok", payload: {}, error: {...} }` is rejected (a response is either ok or an error, never both).
- `bridgeSessionFileSchema.parse({ socketPath: "/tmp/x/bridge.sock", token: "0123456789abcdef0123456789abcdef", protocolVersion: 1, bridgeVersion: "0.1.0", pid: 4242, workspaces: [{ workspaceId: <uuid>, root: "/tmp/ws" }] })` succeeds; a session file with a missing `workspaces` field is rejected.
- `handshakeResultSchema` accepts `{ protocolVersion: 1, bridgeVersion: "0.1.0", workspaces: [{ workspaceId: <uuid>, root: "/tmp/ws" }] }` and rejects `protocolVersion: 2`.
- `gitStatusResultSchema` accepts `{ workspaceId: <uuid>, repositoryRoot: "/tmp/ws", branch: "main", head: "<40 hex>" }` and rejects `branch: ""`, and rejects a `head` that is not 40 lowercase hex.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/bridge.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/bridge.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/bridge.ts`**

Exactly:

- `export const BRIDGE_PROTOCOL_VERSION = 1;`
- `export const BRIDGE_MAX_MESSAGE_BYTES = 65_536;` — the maximum length of one frame line on the wire.
- `export const bridgeCommandSchema = z.enum(["handshake", "workspace.list", "process.launch", "process.stop", "git.status"]);`
- `export const bridgeWorkspaceSchema = z.strictObject({ workspaceId: workspaceIdSchema, root: z.string().min(1).max(4096) });`
- `export const bridgeApprovalSchema = z.strictObject({ approvedAt: isoTimestampSchema, approvedBy: z.literal("user") });`
- `export const handshakePayloadSchema = z.strictObject({ token: z.string().min(16).max(256), protocolVersion: z.number().int().positive(), clientVersion: z.string().min(1).max(64) });`
- `export const handshakeResultSchema = z.strictObject({ protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION), bridgeVersion: z.string().min(1).max(64), workspaces: z.array(bridgeWorkspaceSchema).max(64) });`
- `export const workspaceListResultSchema = z.strictObject({ workspaces: z.array(bridgeWorkspaceSchema).max(64) });`
- `export const processLaunchPayloadSchema = z.strictObject({ workspaceId: workspaceIdSchema, executable: z.string().min(1).max(4096), args: z.array(z.string().max(4096)).max(256), cwd: z.string().min(1).max(4096), approval: bridgeApprovalSchema });`
- `export const processLaunchResultSchema = z.strictObject({ processId: z.string().min(1).max(64), pid: z.number().int().positive(), startedAt: isoTimestampSchema });`
- `export const processStopPayloadSchema = z.strictObject({ processId: z.string().min(1).max(64) });`
- `export const processStopResultSchema = z.strictObject({ processId: z.string().min(1).max(64), exitCode: z.number().int().nullable(), signal: z.string().max(32).nullable() });`
- `export const gitStatusPayloadSchema = z.strictObject({ workspaceId: workspaceIdSchema });`
- `export const gitStatusResultSchema = z.strictObject({ workspaceId: workspaceIdSchema, repositoryRoot: z.string().min(1).max(4096), branch: z.string().min(1).max(255).nullable(), head: z.string().regex(/^[0-9a-f]{40}$/).nullable() });`
- `export const bridgeRequestSchema = z.discriminatedUnion("command", [ ...one member per command... ])` where each member is `z.strictObject({ id: z.string().min(1).max(64), command: z.literal("<command>"), payload: <that command's payload schema> })` and the `workspace.list` payload is `z.strictObject({})`.
- `export const bridgeResponseSchema = z.strictObject({ id: z.string().min(1).max(64), status: z.enum(["ok", "error"]), payload: z.record(z.string(), z.unknown()).optional(), error: errorEnvelopeSchema.optional() }).refine((response) => (response.status === "ok") !== (response.error !== undefined), "a response is either ok or an error");`
- `export const bridgeSessionFileSchema = z.strictObject({ socketPath: z.string().min(1).max(4096), token: z.string().min(16).max(256), protocolVersion: z.literal(BRIDGE_PROTOCOL_VERSION), bridgeVersion: z.string().min(1).max(64), pid: z.number().int().positive(), workspaces: z.array(bridgeWorkspaceSchema).min(1).max(64) });`
- Export the inferred types for every schema above.

- [ ] **Step 4: Extend the logging allow list**

In `packages/contracts/src/logging.ts`, add these suffix rules to the allow list so a bridge can log result codes, durations, and timestamps: a key ending in `Code` (e.g. `exitCode`), `Ms` (e.g. `latencyMs`), or `Bytes` (e.g. `payloadBytes`). The `At` suffix was rejected in review as too broad (a key like `pathAt` would pass through unredacted) — the exact keys `detectedAt`, `createdAt`, and `updatedAt` were added instead; `startedAt`, `endedAt`, and `occurredAt` were already exact keys. Keep the rest of the exact-key list unchanged, and add the three exact timestamp keys `detectedAt`, `createdAt`, and `updatedAt` (the other timestamps the bridge logs — `startedAt`, `endedAt`, `occurredAt` — are already exact keys). Do not add any rule that would allow a path, a command line, or free text: `executable`, `cwd`, `args`, `stdout`, and `stderr` must stay redacted.

Add a test in `packages/contracts/test/logging.test.ts`: `exitCode` passes through, `latencyMs` passes through, `executable` is redacted, `cwd` is redacted, `stderr` is redacted.

- [ ] **Step 5: Export the bridge shapes from the barrel**

Add to `packages/contracts/src/index.ts` a value block re-exporting `BRIDGE_PROTOCOL_VERSION`, `BRIDGE_MAX_MESSAGE_BYTES`, `bridgeCommandSchema`, `bridgeWorkspaceSchema`, `bridgeApprovalSchema`, `bridgeRequestSchema`, `bridgeResponseSchema`, `bridgeSessionFileSchema`, `handshakePayloadSchema`, `handshakeResultSchema`, `workspaceListResultSchema`, `processLaunchPayloadSchema`, `processLaunchResultSchema`, `processStopPayloadSchema`, `processStopResultSchema`, `gitStatusPayloadSchema`, `gitStatusResultSchema` from `./bridge.ts`, and a matching `export type { ... }` block for their inferred types.

Update `packages/contracts/test/index.test.ts`'s expected export list to include the new names (it compares the exported key set against one list, so a missing entry here fails the test).

- [ ] **Step 6: Run the checks**

Run: `node --test packages/contracts/test/bridge.test.ts && node --test packages/contracts/test/logging.test.ts && node --test packages/contracts/test/index.test.ts && pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/bridge.ts packages/contracts/src/index.ts packages/contracts/src/logging.ts packages/contracts/test/bridge.test.ts packages/contracts/test/logging.test.ts packages/contracts/test/index.test.ts
git commit -m "feat(contracts): add the local bridge protocol shapes"
```

---

### Task 2: Bridge process — session file, authentication, workspace registry

**Files:**
- Create: `apps/local-agent-bridge/package.json`, `apps/local-agent-bridge/tsconfig.json`
- Create: `apps/local-agent-bridge/src/session-file.ts`, `src/auth.ts`, `src/workspace.ts`
- Create: `apps/local-agent-bridge/test/session-file.test.ts`, `apps/local-agent-bridge/test/workspace.test.ts`

**Interfaces:**
- Consumes: `bridgeSessionFileSchema`, `bridgeWorkspaceSchema`, `workspaceIdSchema` from `@codehaven/contracts`.
- Produces (used by Task 3):
  - `writeSessionFile(directory: string, session: BridgeSessionFile): string` — writes `session.json` in `directory` with mode `0600`, creating the directory with mode `0700`; returns the file path.
  - `readSessionFile(path: string): BridgeSessionFile` — reads and validates the file against `bridgeSessionFileSchema`; throws on invalid content.
  - `removeSessionFile(path: string): void` — deletes the file, ignoring a missing file.
  - `tokensMatch(expected: string, presented: string): boolean` — constant-time comparison; false for different lengths.
  - `class WorkspaceRegistry` with `constructor(roots: string[])`, `readonly workspaces: BridgeWorkspace[]`, `resolveCwd(workspaceId: string, cwd: string): string | null` — returns the resolved absolute cwd when it lies inside that workspace's root, otherwise `null`; `has(workspaceId: string): boolean`.
  - `createWorkspaceRegistry(roots: string[]): WorkspaceRegistry` — helper that resolves each root to an absolute path and assigns a `workspaceId` per root.

**Interfaces (details that must hold):**
- `resolveCwd` MUST reject a cwd that is not inside the workspace root — including `..` traversal, an absolute path elsewhere, and a path whose resolved form leaves the root. The check is `path.relative(root, resolved)` and must not start with `..` and must not be absolute.
- The registry must reject a root that does not exist or is not a directory when it is created.
- `tokensMatch` must use `crypto.timingSafeEqual` on equal-length buffers and must not throw on a length mismatch.

- [ ] **Step 1: Write the failing tests**

`apps/local-agent-bridge/test/session-file.test.ts`:

- `writeSessionFile(dir, session)` creates `dir` and `dir/session.json`; `fs.statSync(file).mode & 0o777` equals `0o600`; `fs.statSync(dir).mode & 0o777` equals `0o700`.
- `readSessionFile(file)` returns the same object that was written.
- `readSessionFile` on a file containing invalid JSON throws.
- `readSessionFile` on a file whose JSON is missing `token` throws.
- `removeSessionFile(file)` deletes it; calling it again does not throw.

`apps/local-agent-bridge/test/workspace.test.ts`:

- `createWorkspaceRegistry([dir])` yields one workspace with an id that is a lowercase canonical UUID and `root` equal to the resolved directory.
- `createWorkspaceRegistry([])` throws; `createWorkspaceRegistry(["/definitely/not/here"])` throws.
- `resolveCwd(id, path.join(root, "sub"))` returns the resolved path.
- `resolveCwd(id, path.join(root, "..", "escape"))` returns `null`.
- `resolveCwd(id, "/etc")` returns `null`.
- `resolveCwd("not-a-known-id", root)` returns `null`.
- `tokensMatch("a".repeat(32), "a".repeat(32))` is `true`; `tokensMatch("a".repeat(32), "b".repeat(32))` is `false`; `tokensMatch("short", "a".repeat(32))` is `false` and does not throw.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test "apps/local-agent-bridge/test/*.test.ts"`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/session-file.ts`.

- [ ] **Step 3: Implement the package and the three modules**

`apps/local-agent-bridge/package.json`:

```json
{
  "name": "@codehaven/local-agent-bridge",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

`apps/local-agent-bridge/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "include": ["src/**/*.ts"]
}
```

`src/session-file.ts`, `src/auth.ts`, `src/workspace.ts` implement the interfaces above:
- Use `node:fs` `mkdirSync(directory, { recursive: true, mode: 0o700 })` and `writeFileSync(path, JSON.stringify(session), { mode: 0o600 })`.
- `readSessionFile` parses with `JSON.parse` and validates with `bridgeSessionFileSchema.parse(...)`.
- `WorkspaceRegistry.resolveCwd` uses `path.resolve` and `path.relative`; it must also reject a cwd whose relative path starts with `..` or is absolute.
- `tokensMatch` uses `crypto.timingSafeEqual` after checking the lengths are equal.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test "apps/local-agent-bridge/test/*.test.ts"`

Expected: PASS, all assertions green.

- [ ] **Step 5: Register the package with the workspace toolchain**

- Add `"apps/local-agent-bridge"` to the root `tsconfig.json` `references` array.
- Add `"apps/*/test/**/*.ts"` to `tsconfig.test.json`'s `include`.
- Change the root `test` script to `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"`.
- Run `pnpm install` so `pnpm-lock.yaml` records the new workspace package, and commit the lockfile with this task.

- [ ] **Step 6: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/local-agent-bridge packages/contracts tsconfig.json tsconfig.test.json package.json pnpm-lock.yaml
git commit -m "feat(bridge): add session file, token auth, and workspace registry"
```

---

### Task 3: Bridge server, process registry, and Git command

**Files:**
- Create: `apps/local-agent-bridge/src/server.ts`, `src/process-registry.ts`, `src/commands/git.ts`, `src/main.ts`
- Create: `apps/local-agent-bridge/test/server.test.ts`

**Interfaces:**
- Consumes: the Task 2 modules; the bridge request/response schemas and `parseContract` from `@codehaven/contracts`.
- Produces:
  - `createBridgeServer(options: { token: string; workspaces: WorkspaceRegistry; logger: Logger }): { listen(socketPath: string): Promise<void>; close(): Promise<void>; }` — the NDJSON server.
  - `class ProcessRegistry` with `launch(input: { executable: string; args: string[]; cwd: string; logger: Logger }): { processId: string; pid: number; startedAt: string }`, `stop(processId: string, timeoutMs?: number): Promise<{ processId: string; exitCode: number | null; signal: string | null }>`, `has(processId: string): boolean`, and `terminateAll(): Promise<void>`.
  - `gitStatus(workspaceRoot: string): Promise<{ repositoryRoot: string; branch: string | null; head: string | null }>` — runs `git rev-parse --show-toplevel`, `git rev-parse --abbrev-ref HEAD`, and `git rev-parse HEAD` with argument arrays inside `workspaceRoot`; a non-repository yields `repositoryRoot: workspaceRoot, branch: null, head: null`.
  - `main.ts` — the process entry point. Arguments: `--socket <path>`, `--session-dir <path>` (the bridge's own private directory; the socket must live inside it), `--workspace <root>` (repeatable), `--version`. It creates the workspace registry, generates a 32-byte hex token with `crypto.randomBytes(32).toString("hex")`, writes the session file next to the socket, starts the server, prints the session file path to stdout, and on `SIGINT`/`SIGTERM` closes the server, terminates launched processes, removes the session file, and exits 0.

**Server behavior (must hold):**
- One JSON object per line, UTF-8, newline-terminated. A line longer than `BRIDGE_MAX_MESSAGE_BYTES` (65536) is a protocol error: the connection is closed with an `invalid_request` error and the server keeps running.
- A frame that is not valid JSON, or that does not parse against `bridgeRequestSchema`, is answered with an error response (`code: "invalid_request"`) using the request id when one could be read, or a generated id otherwise. The connection is NOT closed for a malformed frame.
- A frame whose `command` is not `handshake` on a connection that has not completed a handshake is answered with `code: "unauthorized"` and the connection is closed.
- A `handshake` with a wrong token is answered with `code: "unauthorized"` and the connection is closed. A handshake with a `protocolVersion` other than the bridge's is answered with `code: "unsupported"` and the connection is closed.
- A successful handshake answers with `status: "ok"` and a payload matching `handshakeResultSchema`, and marks the connection authenticated.
- `process.launch` resolves the cwd through the workspace registry; an unapproved workspace id or a cwd outside the root is answered with `code: "invalid_request"`. **Before spawning, the bridge resolves symlinks: it `realpath`s BOTH the workspace root and the requested cwd, and requires the realpath'd cwd to still be inside the realpath'd root.** (Both sides must be realpath'd: a workspace root that is itself reached through a symlink would otherwise fail every containment check.) A cwd whose realpath escapes the root — for example a symlink inside the workspace pointing outside it — is answered with `code: "invalid_request"` and no process is started. The launch uses `spawn(executable, args, { cwd: <realpath'd cwd>, shell: false, stdio: ["ignore", "pipe", "pipe"] })` — never a shell string. The child's stdout and stderr are piped and discarded, never returned to the client and never logged.
- `process.stop` answers with the exit code and signal; stopping an unknown process id answers `code: "not_found"`.
- `git.status` runs inside the approved workspace root and answers with `gitStatusResultSchema`.
- Every response payload is built by parsing the value with the matching result schema before it is sent, so the bridge never emits a shape it does not itself accept.

- [ ] **Step 1: Write the failing test**

`apps/local-agent-bridge/test/server.test.ts` — the test drives the server over a real socket in a temp directory:

- Start the server with a known token and one approved workspace (a temp dir).
- A client that sends a valid handshake receives `status: "ok"` and a payload whose `protocolVersion` is `1` and whose `workspaces` has one entry with the approved root.
- A client that sends a handshake with a wrong token receives `status: "error"` with `error.code === "unauthorized"`, and the connection is closed.
- A client that sends a handshake with `protocolVersion: 2` receives `status: "error"` with `error.code === "unsupported"`.
- A client that sends `workspace.list` without a handshake receives `status: "error"` with `error.code === "unauthorized"`.
- A client that sends a malformed JSON line receives `status: "error"` with `error.code === "invalid_request"`, and the connection stays usable: a subsequent valid handshake on the SAME connection succeeds.
- A client that sends a valid JSON line that is not a valid request (for example `{"id":"x","command":"nope","payload":{}}`) receives `status: "error"` with `error.code === "invalid_request"`.
- A client that sends a line longer than 65536 bytes receives an error and the server keeps serving other clients.
- After a successful handshake, `process.launch` with `cwd` inside the workspace returns `status: "ok"` with a `pid` and a `processId`, and the process is running (`kill(pid, 0)` succeeds).
- `process.launch` with a cwd outside the workspace returns `status: "error"` with `error.code === "invalid_request"`, and no process was started.
- `process.launch` with a cwd that is a symlink INSIDE the workspace pointing OUTSIDE it returns `status: "error"` with `error.code === "invalid_request"`, and no process was started. (The bridge realpaths the workspace root and the cwd, and compares the two.)
- `process.launch` with an executable path that does not exist returns an error (`code: "not_found"` or `"internal"`) and does not throw.
- `process.stop` on the launched process returns `status: "ok"` with an `exitCode` or a `signal`.
- `process.stop` with an unknown process id returns `code: "not_found"`.
- `git.status` inside a temp git repository returns `status: "ok"` with a `repositoryRoot` and a 40-hex `head`; inside a non-repository it returns `branch: null` and `head: null`.

Use a short-lived helper process for the launch test (for example `process.execPath` with `["-e", "setTimeout(() => {}, 60000)"]`).

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "apps/local-agent-bridge/test/server.test.ts"`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/server.ts`.

- [ ] **Step 3: Implement the server, process registry, Git command, and entry point**

- `src/process-registry.ts`: track each launched child by a generated id (`crypto.randomUUID()`); `stop` sends `SIGTERM`, waits for `exit` up to a grace period (default 2000 ms), then sends `SIGKILL`; resolve with the exit code or signal name; `terminateAll` stops every tracked child.
- `src/commands/git.ts`: run the three `git rev-parse` invocations with `spawn` and an argument array, `shell: false`, and `cwd: workspaceRoot`; capture stdout, trim it, and map a non-zero exit to `branch: null, head: null`.
- `src/server.ts`: implement the server behavior listed above. Use `node:net`'s `createServer({ path: socketPath })`; accumulate the incoming buffer per connection, split on `\n`, and parse each complete line. The request id in an error response is the parsed `id` when available, else a generated id.
- `src/main.ts`: parse `process.argv` as an array (never a shell string). Require `--socket` and at least one `--workspace`. Write the session file, start the server, and register `SIGINT`/`SIGTERM` handlers that close the server, terminate the children, remove the session file, and exit 0. Print the absolute session file path on stdout as the only output.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test "apps/local-agent-bridge/test/server.test.ts"`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 6: Commit**

```bash
git add apps/local-agent-bridge
git commit -m "feat(bridge): add the authenticated bridge server and process registry"
```

---

### Task 4: Bridge client

**Files:**
- Create: `apps/desktop-extension/package.json`, `apps/desktop-extension/tsconfig.json`
- Create: `apps/desktop-extension/src/bridge-client/client.ts`, `src/bridge-client/errors.ts`
- Create: `apps/desktop-extension/test/bridge-client/client.test.ts`

**Interfaces:**
- Consumes: the bridge schemas and `parseContract` from `@codehaven/contracts`.
- Produces:
  - `class BridgeError extends Error` with `readonly code: ErrorCode` and `readonly correlationId?: string`.
  - `connectBridge(options: { sessionFilePath: string; timeoutMs?: number; clientVersion?: string }): Promise<BridgeClient>` — reads the session file, opens a socket connection, performs the handshake, and resolves a client on success; on any failure (missing file, connection refused, unauthorized, unsupported version) it throws a `BridgeError` whose `code` is `not_found`, `unauthorized`, `unsupported`, or `internal`.
  - `interface BridgeClient` with:
    - `listWorkspaces(): Promise<BridgeWorkspace[]>`
    - `launchProcess(input: { workspaceId: string; executable: string; args: string[]; cwd: string; approval: { approvedAt: string; approvedBy: "user" } }): Promise<{ processId: string; pid: number; startedAt: string }>`
    - `stopProcess(processId: string): Promise<{ processId: string; exitCode: number | null; signal: string | null }>`
    - `gitStatus(workspaceId: string): Promise<GitStatusResult>`
    - `close(): Promise<void>`
  - Every client method validates the response payload with the matching result schema; a payload that does not match becomes a `BridgeError` with code `internal`.

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/bridge-client/client.test.ts` — the test starts a real bridge server in a temp directory and drives the client against it:

- `connectBridge` against a valid session file resolves, and `listWorkspaces()` returns the approved workspace.
- `connectBridge` against a session file whose token is wrong rejects with a `BridgeError` whose `code` is `unauthorized`.
- `connectBridge` against a session file whose `protocolVersion` is 2 rejects with a `BridgeError` whose `code` is `unsupported`.
- `connectBridge` against a missing session file rejects with a `BridgeError` whose `code` is `not_found`.
- `launchProcess` with a cwd outside the workspace rejects with a `BridgeError` whose `code` is `invalid_request`.
- `launchProcess` with a valid cwd resolves with a `pid`, and `stopProcess` resolves with an exit code or signal.
- `gitStatus` resolves with a `workspaceId` and a `repositoryRoot`.
- After `close()`, a further call rejects with a `BridgeError` whose `code` is `internal`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "apps/desktop-extension/test/bridge-client/*.test.ts"`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../../src/bridge-client/client.ts`.

- [ ] **Step 3: Implement the client**

`apps/desktop-extension/package.json`:

```json
{
  "name": "@codehaven/desktop-extension",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

`apps/desktop-extension/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "include": ["src/**/*.ts"]
}
```

`src/bridge-client/errors.ts` and `src/bridge-client/client.ts` implement the interfaces above:
- Read the session file with `fs.readFileSync` and validate it with `bridgeSessionFileSchema.parse(...)`; a missing file becomes a `BridgeError` with code `not_found`.
- Connect with `node:net`'s `connect(socketPath)`; send one JSON line per request and match responses by request id.
- Send the handshake first, with the session file's token, `protocolVersion: BRIDGE_PROTOCOL_VERSION`, and a `clientVersion`.
- Map an error response to a `BridgeError` carrying the server's `error.code` and `error.message`.
- Validate every success payload with the matching result schema; a mismatch becomes a `BridgeError` with code `internal`.
- `close()` ends the socket and rejects any in-flight request with a `BridgeError` whose code is `internal`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test "apps/desktop-extension/test/bridge-client/*.test.ts"`

Expected: PASS, all assertions green.

- [ ] **Step 5: Register the package with the workspace toolchain**

- Add `"apps/desktop-extension"` to the root `tsconfig.json` `references`.
- Run `pnpm install` and commit the updated `pnpm-lock.yaml`.

- [ ] **Step 6: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop-extension tsconfig.json pnpm-lock.yaml
git commit -m "feat(extension): add the local bridge client"
```

---

### Task 5: Integration suite — the handshake and command matrix

**Files:**
- Create: `tests/integration/bridge/handshake.test.ts`
- Modify: `tests/integration/package.json` (add the two workspace dependencies)

**Interfaces:**
- Consumes: `@codehaven/contracts`, `@codehaven/local-agent-bridge`, `@codehaven/desktop-extension`.
- Produces: the CP1 exit-gate evidence for the bridge — an end-to-end run of a real bridge process with a real client.

- [ ] **Step 1: Write the test**

`tests/integration/bridge/handshake.test.ts` — the suite starts the REAL bridge as a child process (`node apps/local-agent-bridge/src/main.ts --session-dir <tempdir> --socket <tempdir>/bridge.sock --workspace <tempdir>` — the socket must live inside the session directory), waits for its session file, and drives it with the real client:

- The bridge writes a session file with mode `0600` inside a directory with mode `0700`, and the file validates against `bridgeSessionFileSchema`.
- A valid handshake succeeds and returns the approved workspace.
- A wrong token is rejected with `unauthorized` and the connection is closed.
- A protocol version mismatch is rejected with `unsupported`.
- An unauthenticated command is rejected with `unauthorized`.
- A malformed frame is rejected with `invalid_request` and the connection survives.
- A launch inside the workspace succeeds; a launch outside it is rejected with `invalid_request`.
- The token never appears in the bridge's stdout or in any logged line: assert that the session file's token string is not present in the bridge's captured stdout/stderr.
- A literal shell-metacharacter argument reaches the child as one literal argument and is never interpreted: launch `process.execPath` with `["-e", "require('fs').writeFileSync(process.argv[1], process.argv[2])", "<file-inside-the-workspace>", "a; rm -rf /"]`, then assert the file exists and its contents are exactly `a; rm -rf /`. The child writes what it received to a file inside the approved workspace, so the test needs no output channel from the bridge.
- Restarting the bridge produces a new session file with a different token, and the old token is refused.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "tests/integration/bridge/*.test.ts"`

Expected: FAIL — the dependencies are not yet wired into `tests/integration/package.json`.

- [ ] **Step 3: Wire the dependencies and make the test pass**

Add to `tests/integration/package.json`:

```json
"dependencies": {
  "@codehaven/contracts": "workspace:*",
  "@codehaven/desktop-extension": "workspace:*",
  "@codehaven/local-agent-bridge": "workspace:*"
}
```

Run `pnpm install` so the workspace links exist, then run the test and fix what fails.

- [ ] **Step 4: Run the checks**

Run: `node --test "tests/integration/bridge/*.test.ts" && pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build`

Expected: everything exits 0.

- [ ] **Step 5: Commit**

```bash
git add tests/integration pnpm-lock.yaml
git commit -m "test(bridge): cover the handshake and command matrix end to end"
```

---

### Task 6: Contract round-trip across the three consumers

**Files:**
- Create: `tests/integration/bridge/contract-roundtrip.test.ts`
- Modify: `tests/integration/package.json` if needed (no new dependency)

**Interfaces:**
- Consumes: `@codehaven/contracts`, `@codehaven/local-agent-bridge`, `@codehaven/desktop-extension`.
- Produces: the deferred CP1.2 exit assertion — a valid fixture parsed and re-serialized through the contracts package, the bridge, and the client, ending in the same canonical value.

- [ ] **Step 1: Write the test**

`tests/integration/bridge/contract-roundtrip.test.ts`:

- Take one valid `bridgeRequestSchema` fixture (a `workspace.list` request).
- Parse it with the contracts package, serialize it, parse it again, and assert deep equality — the round trip is stable.
- Start the real bridge, send the same request through the real client, and assert the response validates against `bridgeResponseSchema` and that the bridge's own parse of the request produced the same command id.
- Assert that a request fixture with an extra unknown field is rejected by the contracts package AND refused by the live bridge — the same shape, the same verdict, on both sides of the wire.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "tests/integration/bridge/contract-roundtrip.test.ts"`

Expected: FAIL before the test exists; after writing it, it must pass — if it does not, the contract and the bridge disagree, which is the bug this test exists to catch.

- [ ] **Step 3: Fix any disagreement the test exposes**

If the bridge and the contracts package disagree about a shape, the CONTRACTS PACKAGE is the authority (the roadmap: "packages/contracts owns every wire shape and validates at runtime on both ends"). Change the bridge to match the contract, never the other way round. Record the change in the report.

- [ ] **Step 4: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build`

Expected: everything exits 0.

- [ ] **Step 5: Commit**

```bash
git add tests/integration
git commit -m "test(contracts): round-trip a fixture through the bridge and the client"
```

---

## Exit Criteria for This Plan

- [ ] A bridge process starts, writes a `0600` session file in a `0700` directory, and answers a valid handshake with the approved workspaces.
- [ ] A wrong token, a protocol-version mismatch, an unauthenticated command, and a malformed frame are each rejected with the documented error code. The wrong token, the version mismatch, and an unauthenticated command close the connection; a malformed frame does not (a malformed frame is a client bug, not a credential problem).
- [ ] `process.launch` uses an argument array with no shell, requires an approval record, and refuses a cwd outside the approved workspace.
- [ ] `git.status` runs inside an approved workspace with an argument array and returns the repository root, branch, and head.
- [ ] The token never appears in a log line, in a response payload, or in the bridge's stdout.
- [ ] A valid contract fixture round-trips through the contracts package, the live bridge, and the live client to the same canonical value.
- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build` all exit 0.

## Follow-on Plans (not part of this plan)

1. **CP1.3 — Extension shell.** Activation, workspace and trust detection, the collaboration activity-bar entry, the status bar, the sign-in placeholder, and the empty/offline states, all built on the client this plan delivers. Needs the VS Code extension toolchain (`@types/vscode`, a bundle step) and the roadmap's extension smoke tests.
2. **CP1.5 — Fork integration seam.** Pins the editor build, installs the first-party extension artifact in CI, and records the fork patch inventory.
3. **CP1 exit-gate remainder.** The API consumer of `@codehaven/contracts` (the round-trip assertion names three consumers: extension, bridge, API) and the roadmap's remaining CP1 evidence.

---

## Implementation Amendments (recorded after execution)

1. **The `*At` logging allow-list suffix was replaced with exact timestamp keys.** The Task 1 text specified an `At` suffix, but any key ending in `At` (`pathAt`, `textAt`) would then pass through unredacted, and neither the allow list nor the value-level secret patterns catch a path or free text under such a key. The shipped rule adds the exact keys `detectedAt`, `createdAt`, and `updatedAt`; `startedAt`, `endedAt`, and `occurredAt` were already exact keys. Cost if wrong: a future timestamp key must be added by name.

---

## Implementation Amendments (recorded after execution)

1. **The handshake payload's `protocolVersion` accepts any positive integer; the server enforces the supported version.** Task 1 specified `z.literal(BRIDGE_PROTOCOL_VERSION)`, which makes a version-2 handshake unparseable and forces the server to detect a mismatch with a loose pre-parse outside the contract path. The contract now validates the SHAPE of a version (`z.number().int().positive()`) and the server owns the POLICY: after the token check it compares the version against `BRIDGE_PROTOCOL_VERSION` and answers `unsupported` on a mismatch. The two changes land together — changing only the contract would make the bridge accept version-2 handshakes. Cost if wrong: one contract field and one server comparison.
2. **The bridge owns its session directory.** `main.ts` no longer infers the session directory from the socket path's parent: `--socket /tmp/bridge.sock` would have made the bridge chmod `/tmp` to `0700`. The bridge takes `--session-dir <path>` (default: a per-user directory under the OS temp dir) and requires the socket to live inside it. Cost if wrong: one CLI flag.

---

## Implementation Amendments (recorded after execution, second pass)

3. **Reconnect and cancellation are scoped explicitly.** The roadmap's CP1.4 line names "reconnect" and "cancellation" without defining them. This increment implements them as: **reconnect** — the client is a one-shot connection, so a supervisor (the desktop extension) re-establishes it by calling `connectBridge` again after the bridge restarts, which re-reads the session file and re-handshakes; the integration suite proves a fresh client connects to a restarted bridge and that the pre-restart token is refused. **Cancellation** — a launched process is cancelled with `process.stop`, and a request the bridge never answers is abandoned by the client's per-request timeout. A transparent, always-on reconnecting client is deferred to the extension plan, which owns the retry policy. Cost if wrong: the extension plan adds a persistent client.
4. **The `Code` logging allow-list suffix was removed; `exitCode` is an exact key.** The suffix rule let `inviteCode`, `verificationCode`, and `oneTimeCode` pass through unredacted — the same class of hole the `*At` amendment was written to close, and the module's own policy names invite tokens as never-loggable. `errorCode` was already an exact key; `exitCode` is now too.
5. **A legal payload must fit a legal frame.** `processLaunchPayloadSchema` allowed 256 arguments of 4096 characters (about 1 MB) while the wire frame cap is 64 KiB, so a valid request could be refused by the bridge as oversized. The caps are tightened (at most 32 arguments of at most 1024 characters; at most 16 workspaces with roots of at most 1024 characters) and the client measures the serialized frame before writing it, so an oversized request fails locally with a clear error instead of resetting the connection.
6. **A relative `cwd` is resolved against the workspace root**, not the bridge's own working directory, so naming a valid subdirectory works instead of being refused as "outside the workspace".
7. **A stale socket no longer blocks a restart.** Node unlinks a Unix socket on a clean close but not after a crash, so the bridge removes a leftover socket (and a stale session file) in its own private session directory before it listens.
