# Task 3 report — Bridge server, process registry, and Git command

**Status:** DONE
**Commit:** `bc320b3` — `feat(bridge): add the authenticated bridge server and process registry`
**Branch:** `feature/cp1-foundation`

---

## What I implemented

### `apps/local-agent-bridge/src/server.ts`

`createBridgeServer(options: { token, workspaces, logger }): { listen(socketPath), close() }` —
the NDJSON server over a Unix domain socket.

- **Framing.** One JSON object per line. Each connection keeps its own buffer, splits on `\n`,
  and answers each complete line in the order it arrived (a per-connection promise chain). The
  length check is `Buffer.byteLength(line, "utf8")` against `BRIDGE_MAX_MESSAGE_BYTES` (65536) and
  covers both a complete line and a line that has not been terminated yet. An oversized frame is a
  protocol error: the connection is closed with `invalid_request` and the server keeps running.
- **Malformed frames.** Invalid JSON, or JSON that does not parse against `bridgeRequestSchema`, is
  answered with `invalid_request` and the connection stays open. The response carries the frame's
  `id` when one could be read and a generated UUID otherwise.
- **The handshake gate.** A frame whose command is not `handshake` on an unauthenticated connection
  is answered with `unauthorized` and the connection is closed. A wrong token is `unauthorized` plus
  a close. A successful handshake answers `status: "ok"` with a payload parsed by
  `handshakeResultSchema` and marks the connection authenticated.
- **`process.launch`.** The cwd goes through `WorkspaceRegistry.resolveCwd` (lexical containment),
  and then both the workspace root and the cwd are `realpath`ed and compared again, so a symlink
  inside the root cannot smuggle a cwd out of it and a root reached through a symlink still works.
  The child is started with `spawn(executable, args, { cwd: <realpath'd cwd>, shell: false, stdio:
  ["ignore", "pipe", "pipe"] })`; stdout and stderr are piped and discarded — never returned to the
  client, never logged.
- **`process.stop`** answers the exit code and the signal; an unknown process id is `not_found`.
- **`git.status`** runs inside the approved workspace root and answers with `gitStatusResultSchema`.
- **Every payload** is built with `parseContract` against the matching result schema, so the bridge
  never emits a shape it does not itself accept.
- **Logging** goes only through the contracts logger, with allow-listed keys (`processId`,
  `exitCode`, `count`, `code`, `errorClass`). No path, no executable, no argument, no token.

### `apps/local-agent-bridge/src/process-registry.ts`

`class ProcessRegistry` with `launch`, `stop(processId, timeoutMs?)`, `has`, and `terminateAll`, plus
one addition (see Concerns): `waitForSpawn(processId)`.

- `launch` tracks the child under a `crypto.randomUUID()` id, pipes and discards its output, and
  returns `{ processId, pid, startedAt }`.
- `stop` sends `SIGTERM`, waits for the child to close up to a grace period (2000 ms by default),
  then sends `SIGKILL`; it resolves with the exit code or the signal name. A process that already
  exited reports the recorded exit instead of hanging.
- `terminateAll` stops every tracked child.

### `apps/local-agent-bridge/src/commands/git.ts`

`gitStatus(workspaceRoot)` runs `git rev-parse --show-toplevel`, `git rev-parse --abbrev-ref HEAD`,
and `git rev-parse HEAD`, each with an argument array, `shell: false`, and `cwd: workspaceRoot`. A
non-repository yields `repositoryRoot: workspaceRoot, branch: null, head: null`.

### `apps/local-agent-bridge/src/main.ts`

The entry point. Arguments `--socket <path>`, `--workspace <root>` (repeatable), `--version`, read
from `process.argv` as an array. It creates the workspace registry, generates a 32-byte hex token
(`crypto.randomBytes(32).toString("hex")`), listens on the socket, writes the session file next to
the socket, and prints the absolute session file path on stdout as its only output (the logger writes
to stderr). `SIGINT`/`SIGTERM` close the server, terminate the launched processes, remove the session
file and the socket, and exit 0.

---

## What I tested and the results

`apps/local-agent-bridge/test/server.test.ts` — 13 tests over a real socket in a temp directory.
Every case the brief names is present:

| Brief's case | Test |
| --- | --- |
| valid handshake → `ok`, `protocolVersion` 1, one workspace with the approved root | `a valid handshake is answered with the approved workspaces` |
| wrong token → `unauthorized`, connection closed | `a handshake with the wrong token is refused and the connection is closed` |
| `protocolVersion: 2` → `unsupported` | `a handshake on another protocol version is refused as unsupported` |
| `workspace.list` without a handshake → `unauthorized` | `a command before the handshake is refused as unauthorized` |
| malformed JSON → `invalid_request`, connection still usable (handshake succeeds on the same connection) | `a malformed frame is refused and the connection stays usable` |
| valid JSON that is not a valid request → `invalid_request` | `a frame that is not a bridge request is refused as invalid` |
| a line longer than 65536 bytes → an error, the server keeps serving other clients | `an oversized frame is refused and the server keeps serving other clients` |
| `process.launch` inside the workspace → `ok` with a `pid` and a `processId`, the process runs (`kill(pid, 0)` succeeds) | `a launch inside the workspace starts a process that can be stopped` |
| `process.launch` outside the workspace → `invalid_request`, nothing started | `a launch outside the workspace is refused and starts nothing` |
| `process.launch` through a symlink inside the workspace pointing outside → `invalid_request`, nothing started | `a launch through a symlink that leaves the workspace is refused` |
| `process.launch` of a missing executable → `not_found`/`internal`, no throw | `a launch of an executable that does not exist is refused` |
| `process.stop` → `ok` with an `exitCode` or a `signal` | `a launch inside the workspace starts a process that can be stopped` |
| `process.stop` with an unknown id → `not_found` | `stopping an unknown process is refused as not found` |
| `git.status` in a repository → `ok` with a `repositoryRoot` and a 40-hex `head`; in a plain directory → `branch: null`, `head: null` | `git.status reports the repository of a workspace and nothing for a plain directory` |

The oversized case also covers a line that is never terminated (the server's pending-buffer path),
and asserts the connection is closed while another client is still served.

**Manual smoke test of `main.ts`** (no unit test covers the entry point; Task 5 does):

- The session file is written with mode `0600` inside a `0700` directory; stdout carries only the
  session file path; stderr carries only redacted log lines.
- A real client handshake over the socket answers `{"status":"ok","payload":{"protocolVersion":1,
  "bridgeVersion":"0.1.0","workspaces":[...]}}`.
- `SIGTERM` → the bridge exits with code **0**, the session file and the socket are removed, and a
  child launched through the bridge is terminated with it.

---

## TDD Evidence

### RED

```
$ node --test "apps/local-agent-bridge/test/server.test.ts"
node:internal/modules/esm/resolve:272
  throw new ERR_MODULE_NOT_FOUND;
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/apps/local-agent-bridge/src/server.ts' imported from /home/stanley/Projects/CodeHaven/apps/local-agent-bridge/test/server.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
    ...
  code: 'ERR_MODULE_NOT_FOUND',
  url: 'file:///home/stanley/Projects/CodeHaven/apps/local-agent-bridge/src/server.ts'

✖ apps/local-agent-bridge/test/server.test.ts (164.574843ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the test file imports `../src/server.ts`, which did not exist yet.

### GREEN

```
$ node --test "apps/local-agent-bridge/test/server.test.ts"
✔ a valid handshake is answered with the approved workspaces (20.90925ms)
✔ a handshake with the wrong token is refused and the connection is closed (3.927544ms)
✔ a handshake on another protocol version is refused as unsupported (2.600595ms)
✔ a command before the handshake is refused as unauthorized (2.521632ms)
✔ a malformed frame is refused and the connection stays usable (2.363917ms)
✔ a frame that is not a bridge request is refused as invalid (1.766463ms)
✔ an oversized frame is refused and the server keeps serving other clients (2.390787ms)
✔ a launch inside the workspace starts a process that can be stopped (12.176693ms)
✔ a launch outside the workspace is refused and starts nothing (2.237998ms)
✔ a launch through a symlink that leaves the workspace is refused (2.312821ms)
✔ a launch of an executable that does not exist is refused (5.538099ms)
✔ stopping an unknown process is refused as not found (1.737186ms)
✔ git.status reports the repository of a workspace and nothing for a plain directory (60.8446ms)
ℹ tests 13
ℹ pass 13
ℹ fail 0
```

### Package checks

```
$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 171
ℹ pass 171
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 40 files in 26ms. No fixes applied.
$ biome format .
Checked 40 files in 15ms. No fixes applied.
```

---

## Files changed

- `apps/local-agent-bridge/src/server.ts` (new, 383 lines)
- `apps/local-agent-bridge/src/process-registry.ts` (new, 154 lines)
- `apps/local-agent-bridge/src/commands/git.ts` (new, 47 lines)
- `apps/local-agent-bridge/src/main.ts` (new, 105 lines)
- `apps/local-agent-bridge/test/server.test.ts` (new, 417 lines)

No other file was touched. No dependency was added (the app still depends only on
`@codehaven/contracts`; the handshake probe is plain TypeScript, not a new `zod` import).

---

## Self-review findings

- **Completeness.** Every bullet of the brief's server behavior list is implemented, and every test
  case the brief names is present (the table above maps one to one).
- **Exported names** are exactly as the brief spells them: `createBridgeServer`, `ProcessRegistry`
  (`launch`/`stop`/`has`/`terminateAll`), `gitStatus`, and `main.ts`. The two extra exports are
  `BRIDGE_VERSION` (the handshake result and the session file both need a version, and `main.ts`
  reads it from one place) and `ProcessSpawnError` (the spawn failure needs a code the server can
  map to `not_found`/`internal`).
- **`waitForSpawn` is one method beyond the pinned interface, and it is load-bearing.** The brief
  pins `launch` as synchronous, but Node reports a failed spawn asynchronously (the child's `pid` is
  `undefined` and the `error` event fires on the next tick). Without a second call, the brief's own
  requirement — "an executable path that does not exist returns an error and does not throw" —
  could not be met: the server would have answered `ok` with a pid for a process that never ran.
  `waitForSpawn` resolves when the child is running and rejects with `not_found` (ENOENT) or
  `internal` otherwise; the server awaits it before it builds the launch payload, so the `pid: 0`
  placeholder of a failed spawn is never sent to a client.
- **`createServer({ path })` does not listen in Node.** The brief's step 3 says
  "`createServer({ path: socketPath })`"; the `net.Server` constructor takes no `path` option, so
  that call creates a server that never listens (verified empirically: `server.listening` is
  `false` and no `listening` event fires). The implementation uses `createServer()` plus
  `server.listen(socketPath)`, which is the same intent and actually listens.
- **The session file is written after the socket is listening**, not before as the brief's
  interface paragraph lists. A client that reads the session file and connects immediately would
  otherwise race the `listen` and get `ECONNREFUSED`. The observable contract (the file appears only
  when the socket accepts connections) is unchanged.
- **A protocol-version mismatch needs a pre-check.** `handshakePayloadSchema` pins
  `protocolVersion` to the literal `1`, so a version-2 handshake never parses against
  `bridgeRequestSchema` and the strict path alone would answer `invalid_request`, not the
  `unsupported` the brief requires. The server therefore reads the token and the version loosely
  from a handshake frame that failed the strict parse, and answers `unauthorized` (wrong token
  first, matching the brief's order) or `unsupported` (version mismatch). Every other malformed
  frame is still `invalid_request` with the connection open. The contract stays the authority: the
  frame is rejected either way, only the error code is more precise.
- **The server owns the process registry**, so `close()` terminates the launched children. That is
  how `main.ts` satisfies "closes the server, terminates launched processes" without widening the
  pinned `createBridgeServer` return type.
- **A malformed frame never wedges a connection.** The per-connection queue catches a rejection, so
  one bad frame cannot silence the frames behind it.
- **No speculative features.** No extra command, no barrel file, no configuration knob, no
  dependency.

---

## Issues or concerns

1. **`waitForSpawn` is an addition to the pinned `ProcessRegistry` interface** (see above). It is
   required by the brief's own "missing executable" behavior, but a reviewer who expects the
   interface to be exactly four methods should know it is deliberate.
2. **A `protocolVersion` mismatch is detected by a loose pre-check, not by the request schema.**
   The contracts package (Task 1, already reviewed) pins the version with `z.literal(1)`, so the
   bridge cannot answer `unsupported` from the strict parse alone. The bridge answers the right
   code, but the two layers disagree about where the version is checked. If the reviewer prefers
   the contract to own it, the fix belongs in `packages/contracts` (a `z.number()` version plus an
   explicit server-side comparison) — that is Task 1's file, which this task was told not to touch.
3. **The `handshake` payload's `token` is compared before the protocol version**, so a frame that
   is wrong in both ways is answered `unauthorized`. That follows the brief's bullet order; the
   alternative would leak which of the two was wrong.
4. **`pid: 0` is the placeholder of a failed spawn** inside `ProcessRegistry.launch`. It is never
   sent to a client (the server awaits `waitForSpawn` first), but a caller that uses the launch
   result without waiting would see it.
5. **The `git.status` command runs `git` from `PATH`.** A bridge started in an environment without
   `git` answers `branch: null, head: null` (the same answer as a non-repository) rather than an
   error. That is the brief's mapping for a non-zero exit; it is not distinguished from "git is
   missing".
6. **The `close()` of the server drops an in-flight response** (the socket is destroyed before the
   pending frames are answered). That is the right behavior for a shutdown, and no test depends on
   it.

---

# Fix round 1 — review findings addressed

**Status:** DONE
**Commit:** `4fa46fb` — `fix(bridge): own the version policy, the session directory, and shutdown safety`

## What I changed, per finding

### 1. The version policy moved into the bridge (ruled by the controller)

- `packages/contracts/src/bridge.ts`: `handshakePayloadSchema.protocolVersion` is now
  `z.number().int().positive()` instead of `z.literal(BRIDGE_PROTOCOL_VERSION)`, with a comment that
  the shape carries a version and the server owns the policy.
  `handshakeResultSchema.protocolVersion` and `bridgeSessionFileSchema.protocolVersion` stay
  literals — the result and the session file still say exactly which version the bridge speaks.
- `packages/contracts/test/bridge.test.ts`: `a handshake request needs the agreed protocol version`
  became `a handshake request carries a positive protocol version` — a positive integer version
  (for example `2`) is now accepted by the shape, while `0`, `-1`, and `1.5` are rejected, with the
  same one-line note about who owns the policy.
- `apps/local-agent-bridge/src/server.ts`: the version is compared in the **strict** path, after the
  token check — `payload.protocolVersion !== BRIDGE_PROTOCOL_VERSION` answers `unsupported` and
  closes the connection. The loose pre-parse (`readHandshake`, now `readHandshakeToken`) no longer
  looks at the version; it keeps only the token check, which is what it still legitimately handles:
  a frame whose shape cannot be parsed at all is still refused on its token, so a wrong token never
  reaches a handler.
- The order the plan mandates is kept: **token first, version second.**

### 2. `ProcessRegistry.stop()` could hang forever

`stop` now settles on the deadline: when the SIGKILL timer fires it sends `SIGKILL` **and** settles
the promise with `{ exitCode: null, signal: "SIGKILL" }`. A child that cannot be reaped no longer
leaves `stop` — and through it `terminateAll` → `close()` → the SIGTERM path — pending forever, so
the bridge still exits and still removes its session file and socket.

### 3. The command `switch` had no `default`

A `default:` case now answers `invalid_request` ("the command is not supported"). A command added
to `bridgeCommandSchema` without a matching case gets a typed error instead of silence, so the
client never waits for a response that never comes. The request id is hoisted into `requestId`
before the switch, because the discriminated union narrows to `never` in the default branch.

### 4. `"bridge.process.launched"` was logged before the outcome was known

The log line moved into the child's `spawn` event handler in `ProcessRegistry.launch`, so a launch
is logged only once the child is actually running. A failed spawn is no longer logged as launched
(the server refuses the request instead, and `refuse` logs the error code).

### 5. `main.ts` chmod'ed the socket path's parent

- `main.ts` takes `--session-dir <path>`. The default is a per-user directory under the OS temp
  dir: `path.join(os.tmpdir(), \`codehaven-bridge-${os.userInfo().username}\`)`.
- The socket path **must** be inside the session directory. The bridge refuses to start otherwise
  with `the socket must be inside the session directory` (exit code 1).
- The session directory is created with mode `0700` (and its mode is enforced, so an existing
  directory with a looser mode is tightened) before the socket is created in it, and the session
  file is written there.
- `--socket /tmp/bridge.sock` no longer makes the bridge chmod `/tmp`: the socket must be inside
  the session directory, so the bridge only ever locks down a directory it owns.

### 6. `main.ts` discarded the shutdown promise

`shutdown` now catches the failure of every step (closing the server, removing the session file,
removing the socket), always attempts the session-file removal, and exits 0. The signal handler
also catches a rejection that escapes `shutdown` and still exits 0. A live token is never left
behind in a session file.

### 7. The process registry never pruned exited processes

The registry deletes the entry when the child is gone (its `close` event), so the map holds the
running children only and `terminateAll` no longer walks dead entries. The consequence is that
stopping a process that has already exited answers `not_found`; the server maps the
`ProcessSpawnError("not_found")` that the `stop` throws in that case to `not_found` as well, so
the answer is the same whether the process died before the request or between the registry's
lookup and the stop.

### 8. The test client's `next()` had no timeout

`next()` is now wrapped in the file's existing `withTimeout` helper (5000 ms), so a regression that
stops answering fails the test instead of hanging the suite.

## Covering tests

| Finding | Test |
| --- | --- |
| 1 | `packages/contracts/test/bridge.test.ts` → `a handshake request carries a positive protocol version`; `apps/local-agent-bridge/test/server.test.ts` → `a handshake on another protocol version is refused as unsupported` (asserts `unsupported` **and** the closed connection) |
| 2 | `stopping a child that ignores SIGTERM settles on the kill deadline` |
| 3 | No test: the `default` branch is only reachable with a command the contract knows and the server does not answer. It is a guard, not a behavior a test can reach without changing the contract's command union. |
| 4 | No new test: the log line is not part of the wire behavior. The `process.launch` refusal test covers the outcome the log describes. |
| 5 | `the bridge refuses a socket outside the session directory` (exit code 1, the message names the session directory, and the shared directory keeps its `0755` mode) and `the bridge keeps its session file in a private session directory` (the session directory is `0700`, the session file is `0600`) |
| 6 | `the bridge keeps its session file in a private session directory` (SIGTERM → exit code 0, the session file and the socket are gone) |
| 7 | No new test: the pruning is an internal bookkeeping fix. The stop and launch tests cover the behavior around it. |
| 8 | Every test that awaits a response now fails instead of hanging if the bridge stops answering. |

The stop test uses a child that ignores `SIGTERM` **and** whose grandchild holds the child's output
pipe open, so the child's `close` event never arrives while the grandchild lives — a stop that
waited for the close would never settle. The test kills the grandchild afterwards.

## Commands and output

```
$ node --test "apps/local-agent-bridge/test/*.test.ts"
✔ a valid handshake is answered with the approved workspaces (…)
✔ a handshake with the wrong token is refused and the connection is closed (…)
✔ a handshake on another protocol version is refused as unsupported (…)
✔ a command before the handshake is refused as unauthorized (…)
✔ a malformed frame is refused and the connection stays usable (…)
✔ a frame that is not a bridge request is refused as invalid (…)
✔ an oversized frame is refused and the server keeps serving other clients (…)
✔ a launch inside the workspace starts a process that can be stopped (…)
✔ a launch outside the workspace is refused and starts nothing (…)
✔ a launch through a symlink that leaves the workspace is refused (…)
✔ a launch of an executable that does not exist is refused (…)
✔ stopping an unknown process is refused as not found (…)
✔ git.status reports the repository of a workspace and nothing for a plain directory (…)
✔ stopping a child that ignores SIGTERM settles on the kill deadline (…)
✔ the bridge keeps its session file in a private session directory (…)
✔ the bridge refuses a socket outside the session directory (…)
✔ (the session-file and workspace-registry tests) …
ℹ tests 30
ℹ pass 30
ℹ fail 0

$ node --test packages/contracts/test/bridge.test.ts
ℹ tests 26
ℹ pass 26
ℹ fail 0

$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 174
ℹ pass 174
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 40 files in 42ms. No fixes applied.
$ biome format .
Checked 40 files in 17ms. No fixes applied.
```

## RED evidence — each fix was reverted to prove the test fails

- **Finding 2** (the `settle(...)` line removed from the SIGKILL timer):
  ```
  ✖ stopping a child that ignores SIGTERM settles on the kill deadline (2053.495274ms)
    Error: the stop never settled
  ```
- **Finding 5** (the socket-in-session-directory check disabled):
  ```
  ✖ the bridge refuses a socket outside the session directory (5016.370303ms)
    Error: the bridge never refused to start
  ```
  (The first version of this test used `spawnSync` and HUNG instead of failing, because the
  bridge started and ran forever. It now uses `spawn` with the timeout helper, so the regression
  fails the test rather than wedging the suite.)
- **Finding 1** (the version comparison removed from the server's strict path):
  ```
  ✖ a handshake on another protocol version is refused as unsupported
    AssertionError: 'ok' !== 'error'
  ```

Each revert was restored immediately afterwards (`git diff` confirmed the files were back).

## Manual smoke test of the new entry point

```
$ node apps/local-agent-bridge/src/main.ts --socket /tmp/codehaven-bridge-<user>/bridge.sock --workspace <dir>
stdout: /tmp/codehaven-bridge-<user>/session.json
session dir mode: 700
session file mode: 600
$ kill -TERM <pid>
exit code: 0
remaining in session dir:            (the socket and the session file are gone)
```

## Coordination note for Task 5

The plan's Task 5 starts the bridge as
`node apps/local-agent-bridge/src/main.ts --socket <path> --workspace <tempdir>`. With the ruling in
finding 5, the socket must live inside the session directory, so **that invocation is now refused
by the bridge**. Task 5's test must pass `--session-dir <dir>` (and put the socket inside it), or
use the default per-user session directory. I did not change the plan file: it is outside
`apps/local-agent-bridge`, which this task may not touch.

---

# Fix round 2 — the session directory hardening

**Status:** DONE
**Commit:** `e5bb7f9` — `fix(bridge): refuse a symlinked or foreign session directory`
**Files changed:** `apps/local-agent-bridge/src/main.ts`, `apps/local-agent-bridge/test/server.test.ts`
(nothing else).

## What I changed, per finding

### 1. A symlinked or foreign session directory is refused

`main.ts` gained `assertSessionDirectory(directory)`, called on the session directory **before** the
directory is created or changed, for the default directory and for an explicitly passed
`--session-dir` alike (both go through the same function):

- `fs.lstatSync(directory)` — when the directory exists and is a **symbolic link**, the bridge
  refuses to start with `the session directory must not be a symbolic link`. `lstat` does not follow
  the link, so the check sees the link itself. The `mkdirSync`/`chmodSync` that would have followed
  it never run.
- When the path exists and is not a directory, the bridge refuses with
  `the session directory must be a directory`.
- **Ownership:** `fs.statSync(directory).uid` is compared with `process.getuid?.()`. When they
  differ, the bridge refuses with `the session directory must be owned by this user`. Where
  `process.getuid` is unavailable (Windows), the check is skipped.
- A directory that does not exist yet is left to the bridge: it creates it, and it owns what it
  creates.

### 2. The socket containment check is realpath-based

The lexical check stays (it is the cheap first gate and it keeps the "the socket must be inside
the session directory" message for the obvious escape). The decisive check now compares **real**
paths: the bridge `realpath`s the session directory and the socket's parent directory and requires
the second to be inside the first. A symlinked subdirectory inside the session directory
(`--session-dir /tmp/s --socket /tmp/s/link/bridge.sock`, with `link` pointing elsewhere) now
fails that check, and the bridge refuses to start with
`the socket must be inside the session directory`.

The socket's parent directory must exist; when it does not, the bridge refuses with
`the socket's directory does not exist` (before this change the same situation failed later with a
raw `ENOENT` from `listen`).

## Kept behavior (the rules)

- The session directory is still created with mode `0700`, and the session file with `0600`
  (`the bridge keeps its session file in a private session directory`).
- A socket in a nested **real** subdirectory of the session directory still works
  (`the bridge accepts a socket in a nested directory of the session directory` — the nested
  directory is created by the test, as it had to be before).
- A plain socket outside the session directory is still refused
  (`the bridge refuses a socket outside the session directory`).

## Covering tests

| Finding | Test | What it pins |
| --- | --- | --- |
| 1 | `the bridge refuses a session directory that is a symbolic link` | exit code 1, the message names the symbolic link, the **target of the link keeps its `0755` mode** and never receives a session file |
| 1 | `the bridge refuses a session directory owned by another user` | exit code 1, the message names the ownership. **The test skips unless it runs as root**, because only root can hand a directory to another user (`chownSync(dir, 65534, 65534)`). It is skipped in this environment (uid 1000) and says so. |
| 2 | `the bridge refuses a socket inside a symlinked subdirectory` | exit code 1, the message names the session directory, and the socket never lands in the directory the symlink points at |
| — | `the bridge accepts a socket in a nested directory of the session directory` | the real nested subdirectory still works (the socket is created there) |
| — | `the bridge keeps its session file in a private session directory` | `0700` directory, `0600` file, SIGTERM → exit code 0, the session file and the socket are gone |
| — | `the bridge refuses a socket outside the session directory` | the plain escape is still refused, and the shared directory keeps its `0755` mode |

The two entry-point tests now share a `startBridgeProcess` helper, so each one is a short
arrangement of arguments and assertions.

## Commands and output

```
$ node --test "apps/local-agent-bridge/test/*.test.ts"
✔ the bridge keeps its session file in a private session directory (232.118383ms)
✔ the bridge refuses a socket outside the session directory (190.669809ms)
✔ the bridge refuses a session directory that is a symbolic link (215.628886ms)
﹣ the bridge refuses a session directory owned by another user (0.431205ms) # only root can hand a directory to another user
✔ the bridge refuses a socket inside a symlinked subdirectory (207.79322ms)
✔ the bridge accepts a socket in a nested directory of the session directory (190.748233ms)
ℹ tests 34
ℹ pass 33
ℹ fail 0
ℹ skipped 1

$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 177
ℹ pass 177
ℹ fail 0
ℹ skipped 1
$ biome check --formatter-enabled=false .
Checked 40 files in 29ms. No fixes applied.
$ biome format .
Checked 40 files in 30ms. No fixes applied.
```

(The one skip is the root-only ownership test; every other test in the repository passes.)

## RED evidence — each fix was reverted to prove the test fails

- **Finding 1** (the symbolic-link and directory checks removed from `assertSessionDirectory`):
  ```
  ✖ the bridge refuses a session directory that is a symbolic link (5013.976515ms)
    Error: the bridge never refused to start
  ```
  Without the checks the bridge followed the link: it chmod-ed the link's target and wrote the
  session file (with the live token) into the foreign directory. With only the symbolic-link check
  removed but the "must be a directory" check left in place, the bridge still refused — but with
  the less clear message `the session directory must be a directory`, which is why the explicit
  symbolic-link check exists.

- **Finding 2** (the realpath containment check removed):
  ```
  ✖ the bridge refuses a socket inside a symlinked subdirectory (5014.791048ms)
    Error: the bridge never refused to start
  ```
  Without the check the bridge started and the socket physically landed outside the `0700`
  directory it had just locked down.

Each revert was restored immediately afterwards (`git diff` confirmed the file was back).

## Verification of the ownership comparison

The ownership check could not be exercised as a non-root user, so its comparison was verified
directly against a foreign-owned directory (read-only, no `chown`):

```
$ node -e "const {lstatSync,statSync}=require('node:fs'); ..."
/tmp isSymbolicLink: false isDirectory: true uid: 0 current uid: 1000 -> would be refused: true
/tmp/opencode isSymbolicLink: false isDirectory: true uid: 1000 current uid: 1000 -> would be refused: false
```

## Task 5's invocation

The plan was amended in parallel (commit `53a3d24`) to
`node apps/local-agent-bridge/src/main.ts --session-dir <tempdir> --socket <tempdir>/bridge.sock --workspace <tempdir>`.
That exact invocation was run by hand against this implementation:

```
stdout: /tmp/tmp.MqcR38edAC/session.json
session dir mode: 700
session file mode: 600
exit code: 0
```

## Residual risks (not fixed, by design of the ruling)

- **A time-of-check/time-of-use race remains**: between the `lstat`/`stat` of the session directory
  and the `chmodSync` of it, the directory could be replaced by a symlink. Closing that needs
  `O_NOFOLLOW`-style directory operations, which the ruling does not ask for.
- **The ownership test only runs as root.** In this environment (uid 1000) it is skipped, so the
  refusal path of the ownership check is not covered by an automated test here; the comparison
  itself was verified by hand as shown above.

---

# Fix round 3 — the signal handlers are registered before the bridge announces itself

**Status:** DONE
**Commit:** `2f45a99` — `fix(bridge): register signal handlers before the bridge announces itself`
**Files changed:** `apps/local-agent-bridge/src/main.ts`, `apps/local-agent-bridge/test/server.test.ts`
(nothing else).

## What I changed

`main.ts` registered the `SIGINT` and `SIGTERM` handlers **after** it printed the session file
path. A parent that started the bridge and signalled it in that window killed the process with the
default disposition: the bridge exited without its cleanup, leaving a session file with a live
token and a stale socket on disk.

- The handler registration now happens **before `server.listen()` and before anything is printed
  to stdout** — the handlers are in place before the bridge serves and before it announces itself.
- The cleanup behavior is unchanged: close the server (which terminates the launched children),
  remove the session file, remove the socket, exit 0.
- The session file path moved into a `let sessionFile: string | undefined` that is assigned when
  the file is written, so the cleanup can run before the file exists: a signal that arrives before
  the write leaves nothing to remove, and the file is never written afterwards because the process
  exits. The removal is skipped when no file was written.

## Covering test

`a signal that arrives right after the bridge announces itself still cleans up` in
`apps/local-agent-bridge/test/server.test.ts`:

- It starts the real bridge as a child process and sends `SIGTERM` in the same tick the
  announcement arrives in (the tightest possible reaction — the signal is sent from the stdout
  `data` handler itself, not after an `await`), which is exactly the window in which the handlers
  used to be registered too late.
- It asserts the process exits with code **0** and that **both the session file and the socket are
  gone**.
- It repeats the start-and-signal cycle **10 times**, so the narrow race is observable. The
  assertion messages carry the round number.

## Commands and output

```
$ node --test "apps/local-agent-bridge/test/*.test.ts"
✔ a signal that arrives right after the bridge announces itself still cleans up (…)
ℹ tests 35
ℹ pass 34
ℹ fail 0
ℹ skipped 1

$ pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 188
ℹ pass 188
ℹ fail 0
ℹ skipped 1
$ biome check --formatter-enabled=false .
Checked 46 files in 25ms. No fixes applied.
$ biome format .
Checked 46 files in 25ms. No fixes applied.
```

(The one skip is the root-only ownership test from fix round 2. The suite grew to 188 tests
because Tasks 4 and 5 landed in parallel.)

The new test was run three more times on its own to confirm it is stable with the fix:

```
✔ a signal that arrives right after the bridge announces itself still cleans up (2307.608537ms)
✔ a signal that arrives right after the bridge announces itself still cleans up (1982.819228ms)
✔ a signal that arrives right after the bridge announces itself still cleans up (2080.25751ms)
```

## RED evidence — the ordering was reverted and the test failed

With the handler registration moved back to after the print, the same test fails on the round
where the signal lands in the window:

```
✖ a signal that arrives right after the bridge announces itself still cleans up (747.328405ms)
  AssertionError [ERR_ASSERTION]: round 2

  null !== 0

  actual: null
  expected: 0
```

`null` is the exit code of a process killed by a signal: the bridge died with the default
disposition instead of cleaning up. The revert was restored immediately afterwards.

## Measurement that shaped the test

The bridge takes ~200 ms to boot on this machine (Node's type stripping of the `.ts` sources), and
the socket appears 1–4 ms before the announcement:

```
round 0: socket at 202ms, stdout at 206ms, exit 0
round 1: socket at 236ms, stdout at 237ms, exit null
round 2: socket at 215ms, stdout at 217ms, exit null
```

Rounds 1 and 2 are the bug: the signal was sent when the announcement arrived, and the process
was killed with the default disposition because the handlers were not registered yet.

A signal that arrives **during the boot** (before the bridge's own code runs) still kills the
process with the default disposition — no program can catch a signal before it starts. The test
therefore signals at the first moment the bridge is observable (its announcement), which is the
window the fix closes.

## Residual risk

- The window between the process being spawned and the bridge's own code running (Node's boot) is
  still unprotected: a signal delivered there kills the process with the default disposition. It
  leaves no stale file behind, because the bridge has not written one yet, but the exit code is
  the signal's. Closing that window would need a different process model (for example a supervisor
  that owns the bridge's lifetime).

---

# Fix wave 4 — the whole-branch review's blockers and corrections

**Status:** DONE
**Commit:** `44b4bff` — `fix(bridge): allow a crash restart and align payload caps with the frame cap`
**Files changed:** `apps/local-agent-bridge/`, `apps/desktop-extension/`, `packages/contracts/`, and
`tests/integration/bridge/handshake.test.ts` (the integration suite the brief's item 6 names).

## Blockers

### 1. The bridge cannot restart after a crash

- `apps/local-agent-bridge/src/main.ts` now removes what a previous run left behind **immediately
  before the server listens**: `rmSync(socketPath, { force: true })` and the stale
  `session.json` in the session directory. The socket path is required to live inside the bridge's
  own `0700` session directory, so removing it is safe.
- `apps/local-agent-bridge/src/session-file.ts` exports `SESSION_FILE_NAME` so the entry point and
  the session-file module agree on the name instead of repeating the literal.
- The integration suite no longer removes the socket before starting the bridge: that workaround
  hid the very recovery path the fix is about. It now starts the real bridge, kills it with
  `SIGKILL` (a crash: nothing is cleaned up), and starts a new bridge on the same socket path in
  the same session directory.

**Covering tests**

- `apps/local-agent-bridge/test/server.test.ts` → `the bridge starts again after a crash and
  refuses the old token`: the first bridge is killed with `SIGKILL`, the socket file is asserted to
  still be there, a second bridge starts on the same socket path, its token differs, and the
  crashed run's token is refused with `unauthorized`.
- `tests/integration/bridge/handshake.test.ts` → `the bridge starts again after a crash and
  refuses the old token`: the same recovery through the real client — the new bridge serves a
  handshake, and the old token is refused with a `BridgeError` whose code is `unauthorized`.

### 2. The `Code` logging suffix re-opened a hole

- `packages/contracts/src/logging.ts`: `Code` is gone from `ALLOWED_KEY_SUFFIXES`, and the exact
  key `exitCode` is now on the allow list (`errorCode` was already there). The suffix list is now
  `Id`, `Count`, `Version`, `Ms`, `Bytes`. The comment says why: a broad `Code` suffix would let
  a secret through under a key like `inviteCode`.
- `packages/contracts/test/logging.test.ts`: `redactValue keeps an exit code` (the old
  "by suffix" test, now by exact key) and the new
  `redactValue redacts a secret that only looks like a result code`, which pins `inviteCode`,
  `verificationCode`, and `oneTimeCode` as redacted.

### 3. A legal payload could be an illegal frame

**a. The caps (`packages/contracts/src/bridge.ts`)**

- `processLaunchPayloadSchema.args`: at most **32** entries of at most **1024** characters.
- `handshakeResultSchema.workspaces` and `workspaceListResultSchema.workspaces`: at most **16**
  workspaces.
- `bridgeWorkspaceSchema.root`: at most **1024** characters.
- A note above the shapes records why the caps exist: a payload that fits the schema must also fit
  the frame.

**b. The client (`apps/desktop-extension/src/bridge-client/client.ts`)**

`request` measures the serialized frame before it writes it. A frame longer than
`BRIDGE_MAX_MESSAGE_BYTES` is refused locally with a `BridgeError` whose code is
`invalid_request` and whose message names the frame limit: the frame is never written and the
connection is not dropped.

**Covering tests**

- `packages/contracts/test/bridge.test.ts`: `a launch argument is capped in length` (now 1025
  characters), the new `a launch carries a bounded number of arguments` (33 arguments are
  refused), the new `a legal launch payload fits a legal frame` and
  `a legal workspace list fits a legal frame` (the largest legal payload stays inside
  `BRIDGE_MAX_MESSAGE_BYTES`), and the new `the frame cap is 64 KiB` (item 7).
- `apps/desktop-extension/test/bridge-client/client.test.ts` → `the client refuses a request that
  is longer than the frame limit`: a launch with an oversized argument is refused with
  `invalid_request`, and the connection is still usable afterwards (`listWorkspaces` answers).

## Cheap corrections

### 4. A relative cwd is resolved against the workspace root

`apps/local-agent-bridge/src/workspace.ts` resolves a relative cwd against the **workspace root**
(`path.resolve(root, cwd)`) instead of the bridge's working directory. An absolute cwd is
unchanged, and a relative cwd that leaves the root is still refused.

Covering tests (`apps/local-agent-bridge/test/workspace.test.ts`): `resolveCwd resolves a relative
path against the root` and `resolveCwd refuses a relative path that leaves the root`.

### 5. Startup failures bypass the contracts logger

`apps/local-agent-bridge/src/main.ts` now has a `StartupError` class for the failures the bridge
explains itself (its messages are written by the bridge and carry no path). A startup failure
prints a path-free message — the bridge's own message for a `StartupError`, a generic
`the bridge could not start` for a system error — and logs one structured line through the
contracts logger with `errorClass` alone.

Covering test (`apps/local-agent-bridge/test/server.test.ts`): `a startup failure never prints a
filesystem path` — the session directory cannot be created (its parent is a file), the bridge exits
1, its stderr contains no filesystem path, and it contains the `bridge.startup.failed` log line.

### 6. The secret-shaped argument pin

`tests/integration/bridge/handshake.test.ts` → `a secret-shaped argument never reaches the
bridge's output`: a process is launched with the argument
`sk-abcdefghijklmnopqrstuvwxyz012345`, and the secret is asserted to appear in neither the
bridge's stdout nor its stderr.

### 7. The frame cap constant

`packages/contracts/test/bridge.test.ts` → `the frame cap is 64 KiB`:
`BRIDGE_MAX_MESSAGE_BYTES` is `65_536`.

## One addition beyond the list, and why

The workspace count cap of item 3a would have broken the bridge: the handshake result carries at
most 16 workspaces, so a bridge approved for more than 16 could not build a legal handshake result
and would answer every handshake with `internal`. `WorkspaceRegistry` now refuses more than 16
roots at startup (`too many workspace roots`), so the failure is explicit and early instead of
appearing as a broken handshake. Covered by `a registry refuses more workspaces than one frame
can carry` in `apps/local-agent-bridge/test/workspace.test.ts`.

## Commands and output

```
$ node --test packages/contracts/test/bridge.test.ts
ℹ tests 30
ℹ pass 30
ℹ fail 0

$ node --test "apps/local-agent-bridge/test/*.test.ts"
ℹ tests 40
ℹ pass 39
ℹ fail 0
ℹ skipped 1

$ node --test "apps/desktop-extension/test/bridge-client/*.test.ts"
ℹ tests 12
ℹ pass 12
ℹ fail 0

$ node --test "tests/integration/bridge/*.test.ts"
ℹ tests 15
ℹ pass 15
ℹ fail 0

$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 201
ℹ pass 200
ℹ fail 0
ℹ skipped 1
ℹ pass 19
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 47 files in 61ms. No fixes applied.
$ biome format .
Checked 47 files in 30ms. No fixes applied.
$ tsc --build
```

(The one skip is the root-only ownership test from fix round 2.)

## RED evidence — every fix was reverted to prove its test fails

- **Blocker 1** (the leftover-socket removal removed from `main.ts`):
  ```
  ✖ the bridge starts again after a crash and refuses the old token
    Error: the bridge exited before it reported a session file:
    {"errorClass":"Error","ts":"…","level":"error","event":"bridge.startup.failed"}
    the bridge could not start
  ```
  The second bridge could not bind the socket the crashed run left behind. (The output also shows
  the new path-free startup failure: a log line with the error class and no path.)
- **Blocker 3b** (the client's frame measurement removed):
  ```
  ✖ the client refuses a request that is longer than the frame limit
    actual: 'internal'
    expected: 'invalid_request'
  ```
  Without the local check the oversized frame is written and the bridge refuses it, so the client
  reports the bridge's answer instead of failing locally.
- **Blocker 2** (the `Code` suffix put back):
  ```
  ✖ redactValue redacts a secret that only looks like a result code
    actual: 'invite-1234'
    expected: '[redacted]'
  ```
- **Correction 4** (the cwd resolved against the working directory again):
  ```
  ✖ resolveCwd resolves a relative path against the root
    actual: null
    expected: '/tmp/codehaven-bridge-uWzd3r/workspace/sub'
  ```
- **Correction 5** (the raw error message printed again):
  ```
  ✖ a startup failure never prints a filesystem path
    actual: true
    expected: false
  ```
  (the stderr contained the path)

Each revert was restored immediately afterwards (`git diff` confirmed the file was back).

## Residual risks

- **The `Code` suffix is gone, so a future key that ends in `Code` has to be added by name.** That
  is the price of closing the hole, and it is the same trade the plan's `*At` amendment already
  made.
- **A workspace root longer than 1024 characters is now rejected** by the contract. A path that
  long is not a real workspace on any supported platform.
- **A launch with more than 32 arguments or an argument longer than 1024 characters is refused by
  the contract** instead of by the frame cap. The frame is now the second line of defense rather
  than the first.
- **The client measures the frame it is about to write**, so a request that the contract allows
  but the frame cap forbids is refused locally; a request that the contract forbids is still
  refused by the bridge. The two layers agree now, and the local check is the friendlier one.

---

# Fix wave 5 — the re-review's findings on the final wave

**Status:** DONE
**Commit:** `31c417e` — `fix(bridge): keep startup diagnostics and refuse to hijack a live bridge`
**Files changed:** `apps/local-agent-bridge/`, `packages/contracts/` (plus their tests).

## 1. Startup diagnostics are swallowed

The registry's startup failures (a missing root, a root that is not a directory, no roots at all,
too many roots) are already path-free, but they were not `StartupError`s, so the entry point
dropped their message and printed only `the bridge could not start`.

- `apps/local-agent-bridge/src/main.ts` now wraps the registry call: a failure of the registry
  becomes a `StartupError` carrying the registry's own message, and that message is printed. The
  registry's messages name no path — a property its own test already pins (`a rejected root never
  echoes its path`) — so the printed message still never carries a filesystem path.

**Covering test** (`apps/local-agent-bridge/test/server.test.ts`): `a startup failure names the
reason without naming a path` — a workspace root that does not exist makes the bridge exit 1 with
`workspace root does not exist` on stderr, and neither the missing path nor the temporary
directory appears in the output.

## 2. A second bridge silently hijacks a live bridge's socket

- `apps/local-agent-bridge/src/main.ts` gained `isSocketInUse(socketPath)`: it attempts a
  connection to the socket path before anything is removed. A successful connection means a
  bridge is still listening, and the second start refuses with
  `another bridge is already listening on the socket` — the running bridge keeps its socket and
  its session file. A failed connection (no such file, connection refused, not a socket) means
  the socket is stale, and the crash-restart path removes it and continues.

**Covering test** (`apps/local-agent-bridge/test/server.test.ts`): `a second bridge refuses to
take over a live bridge's socket` — the first bridge starts, the second one on the same socket
path in the same session directory exits 1 with a message that names the live socket, and the
first bridge still answers a handshake with `status: "ok"`.

## 3. The registry does not enforce the contract's root-length cap

- `apps/local-agent-bridge/src/workspace.ts` refuses a root whose resolved length exceeds
  `BRIDGE_MAX_WORKSPACE_ROOT_LENGTH` with `a workspace root must be at most 1024 characters` —
  the limit is named, the path is not.

**Covering test** (`apps/local-agent-bridge/test/workspace.test.ts`): `a registry refuses a root
that is longer than one frame can carry` — the message names the limit and never contains the
rejected path.

## 4. The 16-workspace constant was duplicated

- `packages/contracts/src/bridge.ts` now exports `BRIDGE_MAX_WORKSPACES` (16) and
  `BRIDGE_MAX_WORKSPACE_ROOT_LENGTH` (1024), and the schemas use them:
  `bridgeWorkspaceSchema.root`, `handshakeResultSchema.workspaces`, and
  `workspaceListResultSchema.workspaces`.
- Both are exported from the contracts barrel (`packages/contracts/src/index.ts`), and the
  barrel's export list in `packages/contracts/test/index.test.ts` names them.
- `apps/local-agent-bridge/src/workspace.ts` imports the same constants instead of keeping a
  local literal, so the bridge and the contract cannot drift.

**Covering test** (`packages/contracts/test/bridge.test.ts`): `the workspace caps are the
exported limits` — the largest legal workspace list parses, one more workspace is refused, a root
of the limit length is refused, and a root one character shorter parses.

## Commands and output

```
$ node --test packages/contracts/test/bridge.test.ts
ℹ tests 31
ℹ pass 31
ℹ fail 0

$ node --test "apps/local-agent-bridge/test/*.test.ts"
ℹ tests 42
ℹ pass 41
ℹ fail 0
ℹ skipped 1

$ node --test "apps/desktop-extension/test/bridge-client/*.test.ts"
ℹ tests 12
ℹ pass 12
ℹ fail 0

$ node --test "tests/integration/bridge/*.test.ts"
ℹ tests 15
ℹ pass 15
ℹ fail 0

$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 205
ℹ pass 204
ℹ fail 0
ℹ skipped 1
ℹ pass 19
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 47 files in 58ms. No fixes applied.
$ biome format .
Checked 47 files in 26ms. No fixes applied.
$ tsc --build
```

(The one skip is the root-only ownership test from fix round 2.)

## RED evidence — every fix was reverted to prove its test fails

- **Finding 1** (the registry's failure no longer wrapped in a `StartupError`):
  ```
  ✖ a startup failure names the reason without naming a path
    actual: '{"errorClass":"Error",…,"event":"bridge.startup.failed"}\nthe bridge could not start\n'
    expected: /workspace root does not exist/
  ```
  The operator learned nothing but "the bridge could not start".
- **Finding 2** (the socket probe removed):
  ```
  ✖ a second bridge refuses to take over a live bridge's socket (5252.728778ms)
    Error: the bridge never exited
  ```
  Without the probe the second bridge unlinked the live bridge's socket, deleted its session
  file, bound a new socket, and kept running — exactly the hijack the finding describes.
- **Finding 3** (the root-length check removed):
  ```
  ✖ a registry refuses a root that is longer than one frame can carry
    actual: 'workspace root does not exist'
    expected: /1024/
  ```
  Without the check the registry reported a missing root instead of the real problem.

Each revert was restored immediately afterwards (`git diff` confirmed the file was back).

## Residual risks

- **The socket probe is a time-of-check/time-of-use step**: two bridges that start at the same
  moment can both find a free socket and the second bind then fails with `EADDRINUSE`, which the
  startup error reports as a generic failure. The supervisor retries, so this is a rare race and
  not a hijack.
- **The probe opens a connection to the running bridge** and closes it at once. The bridge sees a
  connection that sends no frame, which it logs nothing about.
- **The registry's messages are printed because they are path-free by construction.** A future
  registry message that carries a path would be printed; the registry's own test
  (`a rejected root never echoes its path`) is what keeps that honest.





