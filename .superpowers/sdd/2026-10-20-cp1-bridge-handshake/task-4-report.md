# Task 4 — Bridge client (report)

**Status:** DONE
**Commit:** `4e13553` — `feat(extension): add the local bridge client`
**Branch:** `feature/cp1-foundation`

## What I implemented

The client half of the bridge protocol, in `apps/desktop-extension/src/bridge-client/`. It has no
`vscode` import, so it runs and is tested without VS Code.

### `src/bridge-client/errors.ts`

- `class BridgeError extends Error` with `readonly code: ErrorCode` (the contracts' error code
  union) and `readonly correlationId?: string`. The message is the bridge's own message; the
  token, a path, and every other value the bridge refuses to log never reaches it.

### `src/bridge-client/client.ts`

- `connectBridge(options: { sessionFilePath: string; timeoutMs?: number; clientVersion?: string }): Promise<BridgeClient>`
  - reads the session file with `fs.readFileSync` and validates it with `bridgeSessionFileSchema`
    through `parseContract`;
  - opens the socket with `node:net`'s `connect(socketPath)`;
  - sends the handshake first — the session file's token, `protocolVersion: BRIDGE_PROTOCOL_VERSION`,
    and a `clientVersion` (`"0.1.0"` by default);
  - resolves a client only after the handshake succeeded.
- `interface BridgeClient` with `listWorkspaces()`, `launchProcess(input)`, `stopProcess(processId)`,
  `gitStatus(workspaceId)`, `close()`.
- One JSON line per request; the response is matched to the request by its id. Every success
  payload is validated with the matching result schema (`workspaceListResultSchema`,
  `processLaunchResultSchema`, `processStopResultSchema`, `gitStatusResultSchema`, and
  `handshakeResultSchema` for the handshake); a payload the contract rejects becomes a
  `BridgeError` with code `internal`.
- `close()` ends the socket and rejects every in-flight request with a `BridgeError` whose code is
  `internal`; a call after `close()` is refused the same way.

### Error-code mapping (the part the brief left implicit)

| Failure | `BridgeError.code` |
|---|---|
| the session file does not exist | `not_found` |
| the session file's `protocolVersion` is not the one this client speaks | `unsupported` |
| the handshake was refused by the bridge (wrong token) | `unauthorized` — the server's own `error.code` |
| the socket could not be opened, the connection dropped, a request timed out, a payload did not match the contract, a call after `close()` | `internal` |
| any other refusal from the bridge (e.g. a cwd outside the workspace) | the server's own `error.code` — e.g. `invalid_request` |

The protocol version is read from the session file *before* the contract, because
`bridgeSessionFileSchema` accepts only the current version and would call an older file malformed
rather than unsupported. The version the client sends in the handshake is still
`BRIDGE_PROTOCOL_VERSION`, as the brief specifies.

## What I tested and the results

`apps/desktop-extension/test/bridge-client/client.test.ts` starts the **real** bridge server
in-process (`createBridgeServer` from `apps/local-agent-bridge/src/server.ts`, imported by
relative path — the bridge package has no barrel) and drives the real client against it over a
real Unix socket. The session file is written by the bridge's own `writeSessionFile`, so the
client reads exactly what the bridge writes. No dependency was added: the desktop-extension
package keeps only `@codehaven/contracts`.

All eight assertions the brief names are covered, one test each:

1. `connectBridge` against a valid session file resolves and `listWorkspaces()` returns the
   approved workspace.
2. a session file with the wrong token rejects with `unauthorized`.
3. a session file with `protocolVersion: 2` rejects with `unsupported`.
4. a missing session file rejects with `not_found`.
5. `launchProcess` with a cwd outside the workspace rejects with `invalid_request`.
6. `launchProcess` with a valid cwd resolves with a `pid`, and `stopProcess` resolves with an
   exit code or a signal.
7. `gitStatus` resolves with a `workspaceId` and a `repositoryRoot` (the workspace is a real git
   repository, so the root is the resolved repository top level).
8. after `close()`, a further call rejects with `internal`.

## TDD Evidence

### RED

Command:

```
node --test "apps/desktop-extension/test/bridge-client/*.test.ts"
```

Output:

```
node:internal/modules/esm/resolve:272
  throw new ERR_MODULE_NOT_FOUND(
        ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/apps/desktop-extension/src/bridge-client/client.ts' imported from /home/stanley/Projects/CodeHaven/apps/desktop-extension/test/bridge-client/client.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
    ...
    code: 'ERR_MODULE_NOT_FOUND',
    url: 'file:///home/stanley/Projects/CodeHaven/apps/desktop-extension/src/bridge-client/client.ts'
✖ apps/desktop-extension/test/bridge-client/client.test.ts (278.611925ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the client module does not exist yet, so the test cannot even load. That is the only
failure — every other import in the test already resolved.

### GREEN

Command:

```
node --test "apps/desktop-extension/test/bridge-client/*.test.ts"
```

Output:

```
✔ connectBridge resolves against a valid session file and lists the approved workspace (27.10302ms)
✔ connectBridge refuses a session file whose token is wrong (4.622445ms)
✔ connectBridge refuses a session file with another protocol version (1.863075ms)
✔ connectBridge refuses a missing session file (0.53786ms)
✔ launchProcess refuses a cwd outside the workspace (4.484189ms)
✔ launchProcess starts a process that stopProcess ends (12.413166ms)
✔ gitStatus reports the repository of a workspace (41.916345ms)
✔ a call after close is refused (3.759546ms)
ℹ tests 8
ℹ pass 8
ℹ fail 0
ℹ skipped 0
ℹ todo 0
```

### Package checks

Command:

```
pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
```

Output (all exit 0):

```
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 186
ℹ pass 185
ℹ fail 0
ℹ skipped 1
$ biome check --formatter-enabled=false .
Checked 45 files in 52ms. No fixes applied.
$ biome format .
Checked 45 files in 23ms. No fixes applied.
```

`pnpm build`, `pnpm test:integration` (4 pass) and `pnpm test:e2e` (0 tests) were run as well and
exit 0. The one skipped test is the pre-existing root-only bridge test.

## Files changed

- `apps/desktop-extension/package.json` (new) — exactly the shape the brief names; one
  dependency, `@codehaven/contracts`.
- `apps/desktop-extension/tsconfig.json` (new) — the shape the brief names.
- `apps/desktop-extension/src/bridge-client/errors.ts` (new) — `BridgeError`.
- `apps/desktop-extension/src/bridge-client/client.ts` (new) — `connectBridge`, `BridgeClient`.
- `apps/desktop-extension/test/bridge-client/client.test.ts` (new) — the eight assertions.
- `tsconfig.json` (modified) — `"apps/desktop-extension"` added to `references`.
- `pnpm-lock.yaml` (modified) — the new workspace package and its link.

No other file was touched.

## Self-review findings

- **Completeness.** Every export, interface, and assertion the brief names is present: `BridgeError`
  (with `code` and `correlationId`), `connectBridge` with the exact option names, `BridgeClient`
  with the five methods, and the eight test assertions. The exported names are spelled exactly as
  the brief spells them, so Task 5's integration suite can rely on them.
- **Quality.** The smallest correct implementation: one socket, one pending-request map, one
  frame handler, one result parser. The client's own request frames are not re-validated against
  `bridgeRequestSchema` before they go out — the bridge validates every frame anyway, and
  re-validating would be a second copy of the contract.
- **Discipline.** No barrel file, no reconnection manager, no speculative method, no new
  dependency, no `vscode` import. The per-request timeout reuses the one `timeoutMs` option
  instead of adding a second knob; the default is 10 s, far above every bridge operation
  (the slowest is a 2 s SIGKILL grace period on `process.stop`).
- **Testing.** The tests drive the real server over a real socket, so they exercise the wire
  format, the handshake gate, the workspace containment check, and the process registry. The
  output is pristine: no warnings, no skipped cases, no git advice noise.
- **One thing worth flagging** (see below): the package has no `exports` map, so Task 5 must
  import the client by subpath.

## Issues or concerns

1. **The package has no `exports` field, as the brief specifies.** `@codehaven/desktop-extension`
   is therefore importable by subpath, not by name:
   `import { connectBridge } from "@codehaven/desktop-extension/src/bridge-client/client.ts";`
   Task 5's brief lists `@codehaven/desktop-extension` among the dependencies it consumes, so if
   that suite expects a bare `import ... from "@codehaven/desktop-extension"`, it will need an
   `exports` map (or a barrel) added to this package. I did not add one: the brief gives the
   `package.json` verbatim, and the controller's instructions forbid a barrel file.
2. **The `unsupported` verdict comes from the client, not the server.** The brief says the client
   sends `protocolVersion: BRIDGE_PROTOCOL_VERSION` and that a session file with version 2 must
   reject with `unsupported`. Those two only agree if the client reads the version out of the
   session file itself, because the server would otherwise answer a version-1 handshake happily.
   The client therefore checks the session file's version before connecting; the server's own
   `unsupported` refusal (a bridge on another version) maps to the same code.
3. **A malformed session file maps to `internal`, not `not_found`.** Only a missing file is
   `not_found`; a file that exists but does not match the contract is the client's own internal
   failure. The brief names `not_found` for the missing-file case only.
