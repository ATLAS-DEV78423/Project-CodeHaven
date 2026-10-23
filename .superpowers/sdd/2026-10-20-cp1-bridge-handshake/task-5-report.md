# Task 5 report — Integration suite: the handshake and command matrix

**Status:** DONE_WITH_CONCERNS
**Commit:** `4f67309` — `test(bridge): cover the handshake and command matrix end to end`
**Branch:** `feature/cp1-foundation`

---

## What I implemented

### 1. `tests/integration/bridge/handshake.test.ts` (new, 10 tests)

The suite starts the **real** bridge as a child process
(`node apps/local-agent-bridge/src/main.ts --session-dir <dir> --socket <dir>/bridge.sock --workspace <root>`),
waits for the session file the bridge itself prints on stdout, and drives it over a real Unix socket.

The bridge entry point is resolved through the workspace link
(`import.meta.resolve("@codehaven/local-agent-bridge/src/main.ts")`), so the test does not hard-code a repo layout.

| Brief case | Test | How it is driven |
|---|---|---|
| Session file `0600` in a `0700` directory, validates against `bridgeSessionFileSchema` | `the bridge writes a session file with mode 0600 inside a directory with mode 0700` | `statSync` + `parseContract(bridgeSessionFileSchema, …)` |
| Valid handshake returns the approved workspace | `a valid handshake returns the approved workspace` | **real client** (`connectBridge` → `listWorkspaces`) |
| Wrong token → `unauthorized`, connection closed | `a handshake with the wrong token is refused and the connection is closed` | **real client** (patched session file) **and** a raw socket (error frame + observed close) |
| Protocol version mismatch → `unsupported` | `a handshake with another protocol version is refused` | raw socket (the client always sends the current version) |
| Unauthenticated command → `unauthorized` | `a command without a handshake is refused` | raw socket (the client always handshakes first) |
| Malformed frame → `invalid_request`, connection survives | `a malformed frame is refused and the connection survives` | raw socket: handshake → broken frame → `workspace.list` still answered |
| Launch inside the workspace succeeds, outside → `invalid_request` | `a launch inside the approved workspace succeeds and a launch outside it is refused` | **real client** |
| The token never appears in stdout or in a logged line | `the token never reaches the bridge's output` | captured child stdout/stderr; the stderr is asserted to *contain* `bridge.handshake.accepted`, so the log lines exist and the token is absent from them |
| A shell metacharacter argument stays one literal argument | `a shell metacharacter argument reaches the child as one literal argument` | **real client** launches `node -e "require('fs').writeFileSync(process.argv[1], process.argv[2])" <file> "a; rm -rf /"`; the file must contain exactly `a; rm -rf /` |
| Restart → new session file, new token, old token refused | `restarting the bridge issues a new token and refuses the old one` | **real client** against a patched session file carrying the previous token |

The raw socket exists only because the real client can never produce a wrong token, a wrong protocol
version, an unauthenticated command, or a broken frame.

### 2. `tests/integration/package.json`

Added the two workspace dependencies from the brief (`@codehaven/desktop-extension`,
`@codehaven/local-agent-bridge`) next to the existing `@codehaven/contracts`; `pnpm install` created the
links and updated `pnpm-lock.yaml` (three `link:` entries, **no new external dependency**).

### 3. `apps/desktop-extension/package.json` — an `exports` map (as the task allowed)

The subpath import `@codehaven/desktop-extension/src/bridge-client/client.ts` **does not typecheck**
under `nodenext`: TS2877 — *"This import uses a '.ts' extension to resolve to an input TypeScript file,
but will not be rewritten during emit because it is not a relative path."* (`rewriteRelativeImportExtensions`
only rewrites relative specifiers). I added the map the task suggested:

```json
"exports": {
  ".": "./src/bridge-client/client.ts",
  "./errors": "./src/bridge-client/errors.ts"
}
```

and the test imports `@codehaven/desktop-extension` and `@codehaven/desktop-extension/errors`.
This is reported as required.

---

## Extra items from the Task 4 review

### 1. The client's inbound buffer is now capped (`apps/desktop-extension/src/bridge-client/client.ts`)

The client accumulated inbound data with no limit while the bridge caps its own frames at
`BRIDGE_MAX_MESSAGE_BYTES`. The client now applies the same cap after the line loop: a leftover
(never-terminated) frame larger than the limit fails the pending requests with
`BridgeError("internal", "the bridge sent a frame that is longer than the limit")` and destroys the socket.

**Test:** `the client refuses a frame that is longer than the limit` — a fake bridge writes 4× the limit
with no newline; the client must reject the pending request with that error and close the connection
(the fake server observes the close).

### 2. The contract-mismatch path is pinned

**Test:** `the client refuses a payload that does not match the contract` — a fake bridge answers
`workspace.list` with `{"unexpected": true}` (a valid `bridgeResponseSchema` payload that does not match
`workspaceListResultSchema`); the client must reject with `internal` and *"does not match the contract"*.

### 3. The `gitStatus` assertion is stronger

The test now approves `repository/packages/nested` as the workspace and asserts the reported
`repositoryRoot` is the repository toplevel (`realpathSync(repository)`) **and** that it is not the
workspace root (`realpathSync(nested)`) — the old assertion could not tell the two apart.

---

## TDD evidence

### RED

```
$ node --test "tests/integration/bridge/*.test.ts"
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@codehaven/desktop-extension'
  imported from /home/stanley/Projects/CodeHaven/tests/integration/bridge/handshake.test.ts
✖ tests/integration/bridge/handshake.test.ts (200.46739ms)
ℹ tests 1  ℹ pass 0  ℹ fail 1
```

Expected: the workspace dependencies were not yet wired into `tests/integration/package.json`.

### GREEN

```
$ node --test "tests/integration/bridge/*.test.ts"
✔ the bridge writes a session file with mode 0600 inside a directory with mode 0700
✔ a valid handshake returns the approved workspace
✔ a handshake with the wrong token is refused and the connection is closed
✔ a handshake with another protocol version is refused
✔ a command without a handshake is refused
✔ a malformed frame is refused and the connection survives
✔ a launch inside the approved workspace succeeds and a launch outside it is refused
✔ the token never reaches the bridge's output
✔ a shell metacharacter argument reaches the child as one literal argument
✔ restarting the bridge issues a new token and refuses the old one
ℹ tests 10  ℹ pass 10  ℹ fail 0
```

### Full check set (all exit 0)

```
$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check && pnpm build
tsc --build && tsc -p tsconfig.test.json      → 0
pnpm test             → tests 188, pass 187, fail 0, skipped 1 (pre-existing platform skip)
pnpm test:integration → tests 14,  pass 14,  fail 0
pnpm lint             → Checked 46 files. No fixes applied.
pnpm format:check     → Checked 46 files. No fixes applied.
pnpm build            → 0
```

`pnpm format:check` reported my two files as unformatted once; `pnpm format` fixed them and the check
passes.

### Mutation checks (the assertions are not vacuous)

| Mutation | Result |
|---|---|
| Remove the client's buffer cap | `the client refuses a frame that is longer than the limit` fails (10 s timeout, *"the bridge did not answer in time"* instead of *"longer than the limit"*) |
| Bridge closes the connection on a malformed frame (`close=false` → `true` in `server.ts`) | `a malformed frame is refused and the connection survives` fails |

Both mutations were reverted; the committed tree is clean.

### Stability

`tests/integration/bridge/*.test.ts` ran **40 consecutive times with 0 failures**.

---

## Files changed

| File | Change |
|---|---|
| `tests/integration/bridge/handshake.test.ts` | **new** — the 10-test integration suite |
| `tests/integration/package.json` | two workspace dependencies |
| `pnpm-lock.yaml` | three `link:` entries (no new external dependency) |
| `apps/desktop-extension/package.json` | `exports` map (`.` and `./errors`) — needed for `nodenext` |
| `apps/desktop-extension/src/bridge-client/client.ts` | the inbound-buffer cap (+11 lines) |
| `apps/desktop-extension/test/bridge-client/client.test.ts` | fake-bridge helper, the two new client tests, the stronger `gitStatus` assertion |

Nothing else was touched. No file outside the list I was allowed to change was modified.

---

## Self-review findings

- **Completeness** — all ten cases from the brief are present and asserted, one test each.
- **Meaningfulness** — every assertion fails when the behaviour regresses (verified by mutation, table above).
  The log assertion is not vacuous: the stderr is asserted to contain `bridge.handshake.accepted` *before*
  the token is asserted to be absent from it.
- **Discipline (YAGNI)** — no shared helper module and no fixture library: the helpers
  (`startBridge`, `connectRaw`, `readSession`, `waitForFile`) live inside the one test file. `process.stop`
  and `git.status` are **not** in the integration suite because the brief's list does not name them
  (`git.status` is covered in the client test, `process.stop` in the existing client test).
- **Testing hygiene** — no leaked child processes: the bridge is stopped in every test, and the client
  socket is closed before the bridge is stopped, so the bridge's graceful shutdown always runs.
- **Output is pristine** — no warnings, no skipped test added by me.

Two things I did *not* do, on purpose:

- I did not add a `process.stop` or `git.status` case to the integration suite (not in the brief).
- I did not touch `apps/local-agent-bridge/**` (not in my allowed file list) — see the concern below.

---

## Concerns

### 1. A pre-existing race in the bridge makes `apps/local-agent-bridge/test/server.test.ts` flaky (~1%)

`apps/local-agent-bridge/src/main.ts` writes the session file to stdout **before** it registers the
`SIGINT`/`SIGTERM` handlers:

```ts
process.stdout.write(`${sessionFile}\n`);   // line 150 — the parent can act on this now
...
process.on("SIGINT", handleSignal);         // line 183
process.on("SIGTERM", handleSignal);        // line 184
```

A parent that reads the stdout line and signals the child immediately can land in the microsecond
window between the two. The kernel then applies the default disposition and the child dies **from the
signal** instead of shutting down cleanly: the session file and the socket are left behind, and
`apps/local-agent-bridge/test/server.test.ts:565` (`assert.equal(await withTimeout(bridge.code, …), 0)`)
fails with `null !== 0`.

Measured: 1 failure in 60 runs of that file; the same 1-in-60 flake was seen once in the full
`pnpm test` run during this task. I reproduced the mechanism with an instrumented copy of `main.ts`
(the probe child logged *"signal handler registered"* **after** the signal had already killed it, and the
session file and socket were still on disk afterwards — the shutdown handler never ran).

**This is not caused by my changes** — it is in the bridge's startup code and its own test, both owned by
an earlier task. The one-line fix is to register the signal handlers **before** writing the session file
to stdout (i.e. move `process.on("SIGINT"/"SIGTERM", …)` above `process.stdout.write(...)`).

My suite is immune to it: `startBridge` removes a stale socket file before spawning, so a bridge that
died from an unhandled signal cannot make the next start fail. The restart test therefore stayed green
through 40 consecutive runs.

**Recommendation:** the controller should route this to the bridge task — the CP1 exit gate runs
`pnpm test`, and that test is ~1% flaky today.

### 2. The extension package now has an `exports` map pointing at source files

`apps/desktop-extension/package.json` exposes `"." → "./src/bridge-client/client.ts"` and
`"./errors" → "./src/bridge-client/errors.ts"`. This is what makes the package importable under
`nodenext` (the task's sanctioned fallback), but it means the package's public entry point is the bridge
client and the "types" are the `.ts` sources, not the `dist/` output. The package is private and
workspace-only, so nothing ships with it today; if the package is ever published or consumed from
`dist/`, the map should point at the built files instead.

### 3. The `tests/integration` package depends on `@codehaven/local-agent-bridge` only for its entry path

The dependency is real (the suite resolves and launches the bridge through it), but it is not imported as
a module — the bridge is deliberately run as a child process, so the integration suite exercises the real
process boundary rather than an in-process server.

---

# Follow-up round — the two open review findings

**Commit:** `3ff97cc` — `fix(client): cap complete oversized frames symmetrically with the bridge`
**Files changed:** `apps/desktop-extension/src/bridge-client/client.ts`,
`apps/desktop-extension/test/bridge-client/client.test.ts`, `tests/integration/bridge/handshake.test.ts`
(nothing else).

## Finding 1 (important) — the frame cap now covers a COMPLETE frame

**What was wrong.** The cap ran after the newline loop, so it only ever measured the trailing partial
buffer. A frame that arrived complete (newline included) was accumulated in full and handed to
`handleFrame`; the cap never fired and an arbitrarily large complete frame was still held in memory.
The bridge caps the *finished line* (`apps/local-agent-bridge/src/server.ts`:
`Buffer.byteLength(line, "utf8") > BRIDGE_MAX_MESSAGE_BYTES` → `invalid_request`, close), so the two
sides were not symmetric.

**The fix.** The finished line is now measured **inside** the loop, before the frame is handled —
exactly where the bridge measures it — and the refusal is shared with the unterminated case through one
helper:

```ts
  const refuseOversized = (): void => {
    buffered = "";
    failPending(
      new BridgeError("internal", "the bridge sent a frame that is longer than the limit"),
    );
    socket.destroy();
  };

  socket.on("data", (chunk: string) => {
    buffered += chunk;
    let index = buffered.indexOf("\n");
    while (index >= 0) {
      const line = buffered.slice(0, index);
      buffered = buffered.slice(index + 1);
      if (line.trim() !== "") {
        // A finished frame is measured before it is handled, the same way the
        // bridge measures a finished frame it receives.
        if (Buffer.byteLength(line, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
          refuseOversized();
          return;
        }
        handleFrame(line);
      }
      index = buffered.indexOf("\n");
    }
    // A frame that never ends would grow the buffer without bound.
    if (Buffer.byteLength(buffered, "utf8") > BRIDGE_MAX_MESSAGE_BYTES) {
      refuseOversized();
    }
  });
```

The empty-line skip comes first, as in the bridge (`handleFrame` skips a blank line before it measures it).

**Covering tests** (`apps/desktop-extension/test/bridge-client/client.test.ts`):

- `the client refuses a complete frame that is longer than the limit` — **new**. The fake bridge writes
  `BRIDGE_MAX_MESSAGE_BYTES` bytes and then `"y\n"`, so the line is complete and one byte over the
  limit. The first write stops *exactly* at the limit, so the trailing-buffer cap cannot fire before the
  newline arrives — only the in-loop cap can refuse this frame. The client must reject the pending
  request with `internal` / *"longer than the limit"* and close the connection.
- `the client refuses an unterminated frame that is longer than the limit` — **kept** (renamed from
  *"the client refuses a frame that is longer than the limit"*). It writes
  `BRIDGE_MAX_MESSAGE_BYTES * 4` with no newline and pins the trailing-buffer cap.

**Mutation check (the tests really discriminate):**

| Mutation | Result |
|---|---|
| Remove the in-loop size check from `client.ts` | `the client refuses a complete frame that is longer than the limit` **fails**: `AssertionError: The input did not match the regular expression /longer than the limit/. Input: 'the bridge sent a frame that is not valid JSON'` — the oversized frame was handled instead of refused. The unterminated test still passes (that path was already covered). |

(An earlier attempt at the complete-frame test wrote the whole oversized frame in one `write()`. It did
**not** discriminate: the kernel delivered it in several chunks, so the *trailing-buffer* cap fired
first in both the fixed and the unfixed client. The two-write form above removes that ambiguity.)

## Finding 2 (minor) — the "launch outside the workspace" refusal is now attributable to containment

**What was wrong.** The test refused a directory that did not exist, so the request would also have been
refused by the *existence* rule (`realpathSync` → *"the cwd does not exist"*) — the assertion would still
have passed if the containment rule had been removed.

**The fix.** The test now creates the outside directory before the launch:

```ts
  // The directory outside the workspace exists, so the refusal can only come
  // from the containment rule and not from a missing directory.
  const outside = path.join(base, "outside");
  mkdirSync(outside);
  await assert.rejects(
    client.launchProcess({ …, cwd: outside, approval }),
    isBridgeError("invalid_request"),
  );
```

**Mutation check (both containment rules removed from the bridge, temporarily):**

| Test version | Result with containment removed |
|---|---|
| Old (outside directory missing) | **passes** — the refusal came from the existence rule; the assertion was vacuous |
| New (outside directory created) | **fails** — the launch is no longer refused, so the containment rule is what the assertion pins |

Both mutations were reverted; the bridge sources are untouched in the commit.

## Commands and output

```
$ node --test "apps/desktop-extension/test/bridge-client/*.test.ts"
✔ connectBridge resolves against a valid session file and lists the approved workspace
✔ connectBridge refuses a session file whose token is wrong
✔ connectBridge refuses a session file with another protocol version
✔ connectBridge refuses a missing session file
✔ launchProcess refuses a cwd outside the workspace
✔ launchProcess starts a process that stopProcess ends
✔ gitStatus reports the repository toplevel of a workspace inside it
✔ the client refuses a complete frame that is longer than the limit
✔ the client refuses an unterminated frame that is longer than the limit
✔ the client refuses a payload that does not match the contract
✔ a call after close is refused
ℹ tests 11  ℹ pass 11  ℹ fail 0
```

```
$ node --test "tests/integration/bridge/*.test.ts"
✔ the bridge writes a session file with mode 0600 inside a directory with mode 0700
✔ a valid handshake returns the approved workspace
✔ a handshake with the wrong token is refused and the connection is closed
✔ a handshake with another protocol version is refused
✔ a command without a handshake is refused
✔ a malformed frame is refused and the connection survives
✔ a launch inside the approved workspace succeeds and a launch outside it is refused
✔ the token never reaches the bridge's output
✔ a shell metacharacter argument reaches the child as one literal argument
✔ restarting the bridge issues a new token and refuses the old one
ℹ tests 10  ℹ pass 10  ℹ fail 0
```

```
$ pnpm typecheck && pnpm test && pnpm test:integration && pnpm lint && pnpm format:check
tsc --build && tsc -p tsconfig.test.json      → exit 0
pnpm test             → tests 189, pass 189, fail 0, skipped 1 (pre-existing platform skip)
pnpm test:integration → tests 14,  pass 14,  fail 0
pnpm lint             → Checked 46 files. No fixes applied.
pnpm format:check     → Checked 46 files. No fixes applied.
```

## Status of the earlier concern

Concern 1 from the first round (the bridge announcing itself on stdout before it registers its signal
handlers) has been fixed upstream in `2f45a99 fix(bridge): register signal handlers before the bridge
announces itself` — the parent of this commit. Nothing in my suite needed to change for it.
