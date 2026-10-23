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
  - `main.ts` — the process entry point. Arguments: `--socket <path>`, `--workspace <root>` (repeatable), `--version`. It creates the workspace registry, generates a 32-byte hex token with `crypto.randomBytes(32).toString("hex")`, writes the session file next to the socket, starts the server, prints the session file path to stdout, and on `SIGINT`/`SIGTERM` closes the server, terminates launched processes, removes the session file, and exits 0.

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

