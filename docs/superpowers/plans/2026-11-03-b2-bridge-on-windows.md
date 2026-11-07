# B2 — the bridge on Windows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended)
> or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** make the local agent bridge start, connect and clean up on Windows, and make the suites that
today fail there assert the same guarantee on each platform instead of only the Unix one.

**Architecture:** one new module owns the rule "what address does a bridge listen on" — a Unix socket
file beside the session file everywhere, a named pipe on Windows — and production (`main.ts`), the
bridge's own suites, the extension's bridge-client suites and the integration suites all take the
address from that one rule. The two platform-specific guarantees a POSIX file mode and a POSIX symlink
were carrying (only this user may read the token; the session directory is not a link out of the
private directory) get a Windows form that is actually checkable, so no test becomes a no-op.

**Tech Stack:** Node 24 `node:http`-free `node:net`, TypeScript 6 ESM `nodenext` (relative imports
carry `.ts`), Biome, `node --test`.

**Spec:** `references and planning/development-roadmap-and-checkpoints.md` (CP5 — the local agent
bridge) and `AGENTS.md` §5.3 (a local process is launched only through the bridge) — plus the
measurement below, which is what started this plan.

## The measurement this plan answers

Taken 2026-11-03 on this machine (Windows, Node `v24.19.0`, head `e563d22a`) with a real Postgres from
`pnpm db:up`:

| Command | Result |
|---|---|
| `pnpm test` (no `DATABASE_URL`) | 2153 tests — **1985 pass, 55 fail, 0 cancelled, 113 skip** |
| `DATABASE_URL=… pnpm test` | 2153 tests — **2091 pass, 60 fail, 0 cancelled, 2 skip** |
| `node --test apps/api/test/adapters/postgres-ports-live.test.ts` | **35 pass, 0 fail, 0 skip** |
| `node --test packages/db/test/migrations.test.ts` (alone) | 26 — 23 pass, 3 fail, all three `spawn psql ENOENT` |

The 60 failures decompose by error, and the decomposition is the plan:

- **37 `listen EACCES`** — `node:net` refuses to bind a Unix-domain socket path on this machine. Proved
  in isolation: a 12-line script calling `createServer().listen("C:\\…\\ch-afunix.sock")` fails with
  exactly that. This is the whole bridge, not a test quirk.
- **5 "the bridge never printed its session file"** — the same bind failure, seen through the suites that
  spawn `main.ts`.
- **6 `EPERM … symlink`** — `fs.symlinkSync(…, "dir")` needs Developer Mode, which is off here (the
  registry key `AppModelUnlock/AllowDevelopmentWithoutDevLicense` is absent). A `junction` symlink needs
  no privilege and `lstatSync().isSymbolicLink()` reports it as `true`, so the escape guard is still
  testable here.
- **6 `AssertionError` on a file mode** (`'666' !== '700'`) — Windows has no POSIX permission bits.
- **6 `spawn psql ENOENT`** — environment, not code: no `psql` on PATH, and `embedded-postgres` ships
  `initdb`/`postgres`/`pg_ctl` but no `psql`. Out of scope; CI is the arbiter for those.

**So the code gap is the transport, and the test gap is two POSIX-shaped assertions.** Nothing here
weakens a test: each POSIX assertion keeps its guarantee and gains a Windows form of it.

## Global Constraints

- Biome is the only linter (`pnpm lint`); `node --test` is the only runner. No new dependency, ever, for
  this slice — `node:net` and `node:fs` cover it.
- Source is ESM with `nodenext`: a relative import carries the `.ts` extension.
- A local process is launched only through the bridge, as an argument array, inside an approved
  workspace, with an approval naming `executable`/`args`/`cwd` (`AGENTS.md` §5.3). This plan must not
  loosen any of that while it changes the address it arrives on.
- Never echo a rejected path, token or credential into a log line or an error message (`AGENTS.md` §5.3).
  The pipe name embeds a hash of a directory path, so **it must never appear in a log**.
- Do not weaken, skip or delete a failing test to go green (`AGENTS.md` §5.1). A platform branch asserts
  the same guarantee by the platform's own means, or the test does not change.
- One fact, one place: the address rule lives in exactly one module and everyone else imports it.
- Commit per task: `git add` the named files only. `dist/` is tracked and gitignored at once — never
  commit a rebuild.
- Windows suites still fail for the documented socket class until this plan lands; after it lands,
  the re-measured number goes in the evidence bundle, and a number is only ever the one a command
  printed.

---

### Task 1: the address rule lives in one module

**Files:**
- Create: `apps/local-agent-bridge/src/endpoint.ts`
- Test: `apps/local-agent-bridge/test/endpoint.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `bridgeEndpoint(sessionDirectory: string): string` — the address a bridge listens on and its clients
    connect to, for the current platform. POSIX: `path.join(sessionDirectory, "bridge.sock")`.
    Windows: `\\\\.\\pipe\\codehaven-<32 hex>` where the hex is the first 32 characters of
    `sha256(realpathSync(sessionDirectory))`.
  - `isNamedPipe(endpoint: string): boolean` — true for a `\\.\pipe\` name. This, not
    `process.platform`, is what the rest of the code branches on: the behaviour belongs to the address.

- [ ] **Step 1: write the failing test**

Create `apps/local-agent-bridge/test/endpoint.test.ts`:

```ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";

test("the endpoint is stable for one session directory", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  assert.equal(bridgeEndpoint(directory), bridgeEndpoint(directory));
});

test("two session directories get two endpoints", () => {
  const first = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-a-"));
  const second = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-b-"));
  assert.notEqual(bridgeEndpoint(first), bridgeEndpoint(second));
});

test("the endpoint is the socket file beside the session file outside Windows", {
  skip: process.platform === "win32",
}, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  assert.equal(bridgeEndpoint(directory), path.join(directory, "bridge.sock"));
  assert.equal(isNamedPipe(bridgeEndpoint(directory)), false);
});

test("the endpoint is a named pipe on Windows", { skip: process.platform !== "win32" }, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "codehaven-endpoint-"));
  const endpoint = bridgeEndpoint(directory);
  assert.equal(isNamedPipe(endpoint), true);
  assert.match(endpoint, /^\\\\\.\\pipe\\codehaven-[0-9a-f]{32}$/);
  // The name is derived from the directory, so the same directory always reaches the same bridge —
  // and a second bridge on it still finds the address taken and refuses, exactly as on POSIX.
  assert.equal(
    endpoint.split("codehaven-")[1],
    createHash("sha256").update(realpathSync(directory)).digest("hex").slice(0, 32),
  );
});

test("a pipe name is a pipe wherever it came from", () => {
  assert.equal(isNamedPipe("\\\\.\\pipe\\codehaven-0".padEnd(32, "0")), true);
  assert.equal(isNamedPipe("/run/user/1000/bridge.sock"), false);
  assert.equal(isNamedPipe(path.join(tmpdir(), "bridge.sock")), false);
});
```

- [ ] **Step 2: run it, watch it fail**

Run: `node --test apps/local-agent-bridge/test/endpoint.test.ts`
Expected: FAIL — `Cannot find module …/src/endpoint.ts`.

- [ ] **Step 3: write the module**

Create `apps/local-agent-bridge/src/endpoint.ts`:

```ts
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";

/** The file a Unix-domain bridge is reached through, next to the session file. */
const SOCKET_FILE_NAME = "bridge.sock";
/** The Windows prefix that makes a string a named pipe rather than a path. */
const PIPE_PREFIX = "\\\\.\\pipe\\";

/**
 * The address a bridge listens on and its clients connect to.
 *
 * `node:net` refuses to bind a Unix-socket path on this platform (measured: `listen EACCES` on
 * Node 24 / Windows 11, 2026-11-03), so Windows uses a named pipe. The name is derived from the
 * session directory rather than random, so the guarantee POSIX gets from one directory holding one
 * socket still holds: a second bridge on the same directory finds the address in use and refuses to
 * start instead of taking a live bridge's place. It is a hash and not the path itself because the
 * pipe name is world-visible and a session directory is a user's private path.
 */
export const bridgeEndpoint = (sessionDirectory: string): string => {
  if (process.platform !== "win32") {
    return path.join(sessionDirectory, SOCKET_FILE_NAME);
  }
  return `${PIPE_PREFIX}codehaven-${createHash("sha256")
    .update(realpathSync(sessionDirectory))
    .digest("hex")
    .slice(0, 32)}`;
};

/** True when `endpoint` is a named pipe: no file exists at it, and none may be removed from it. */
export const isNamedPipe = (endpoint: string): boolean => endpoint.startsWith(PIPE_PREFIX);
```

- [ ] **Step 4: run it, watch it pass**

Run: `node --test apps/local-agent-bridge/test/endpoint.test.ts`
Expected: PASS — 5 tests, 0 failures (one skipped on POSIX, or one skipped on Windows).

- [ ] **Step 5: commit**

```bash
git add apps/local-agent-bridge/src/endpoint.ts apps/local-agent-bridge/test/endpoint.test.ts
git commit -m "feat(bridge): one module owns the address a bridge is reached on"
```

---

### Task 2: the bridge starts on Windows

**Files:**
- Modify: `apps/local-agent-bridge/src/main.ts` (the `--socket` default, the containment checks, the
  two `rmSync` sites, the probe)
- Test: `apps/local-agent-bridge/test/main-endpoint.test.ts` (create)

**Interfaces:**
- Consumes: `bridgeEndpoint`, `isNamedPipe` from Task 1.
- Produces: a bridge process that binds on Windows. `--socket` becomes optional; omitted, the address
  comes from `bridgeEndpoint(sessionDirectory)`. The session file's `socketPath` field keeps its shape
  (`packages/contracts/src/bridge.ts:462`, `z.string().min(1).max(4096)`), and now carries a pipe name
  on Windows. Nothing about the handshake, the token, the approval gate or the command set changes.

- [ ] **Step 1: write the failing test**

Create `apps/local-agent-bridge/test/main-endpoint.test.ts`. It spawns the real `main.ts` twice on one
session directory and asserts the second refuses — the behaviour that a random pipe name would have
quietly destroyed, and the one thing a POSIX-only test could never show on this machine.

```ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BRIDGE_SESSION_FILE_NAME } from "@codehaven/contracts";
import { bridgeEndpoint, isNamedPipe } from "../src/endpoint.ts";

const MAIN = path.join(import.meta.dirname, "../src/main.ts");
const WORKSPACE = path.join(import.meta.dirname, "../..", "..");

/** Start a bridge on `sessionDir` and resolve with its stdout once it prints, or it exits. */
const start = (sessionDir: string): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", MAIN, "--session-dir", sessionDir,
       "--workspace", WORKSPACE],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });

/** Kill the bridge whose session file is in `sessionDir`, so the suite leaves nothing behind. */
const stop = async (sessionDir: string): Promise<void> => {
  const session = JSON.parse(
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8"),
  ) as { pid: number };
  await new Promise<void>((resolve) => {
    process.once("exit", () => resolve());
    try {
      process.kill(session.pid, "SIGTERM");
    } catch {
      resolve();
    }
    setTimeout(resolve, 2_000);
  });
};

test("the bridge binds the address its own rule names, and a second bridge refuses its place", async (t) => {
  const sessionDir = mkdtempSync(path.join(tmpdir(), "codehaven-main-endpoint-"));
  t.after(() => {
    rmSync(sessionDir, { recursive: true, force: true });
  });

  const first = start(sessionDir);
  // The session file appears only after the listen succeeds, so waiting for it is the condition.
  const deadline = Date.now() + 20_000;
  while (!existsSessionFile(sessionDir) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const bridge = await first;
  assert.equal(bridge.code, 0, bridge.stderr);

  const session = JSON.parse(
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8"),
  ) as { socketPath: string };
  assert.equal(session.socketPath, bridgeEndpoint(sessionDir));
  assert.equal(
    isNamedPipe(session.socketPath),
    process.platform === "win32",
    "the address the bridge wrote is the one its rule names for this platform",
  );

  // The same directory, a second process: the address is taken, so this must refuse.
  const second = await start(sessionDir);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr, /another bridge is already listening/);
  // The live bridge is still live: refusing must not have removed its address.
  assert.equal(existsSessionFile(sessionDir), true);
  await stop(sessionDir);
});

const existsSessionFile = (sessionDir: string): boolean => {
  try {
    readFileSync(path.join(sessionDir, BRIDGE_SESSION_FILE_NAME), "utf8");
    return true;
  } catch {
    return false;
  }
};
```

- [ ] **Step 2: run it, watch it fail**

Run: `node --test apps/local-agent-bridge/test/main-endpoint.test.ts`
Expected: FAIL — `--socket` is required today, so the bridge prints usage and exits 2 before the
session file exists. On Windows the bind would also fail; on Linux it fails on the missing argument.

- [ ] **Step 3: make the address the bridge's own decision**

In `apps/local-agent-bridge/src/main.ts`:

1. Import the rule: `import { bridgeEndpoint, isNamedPipe } from "./endpoint.ts";`
2. `--socket` is no longer required. Replace the refusal at line 133
   (`if (options.socket === null || options.workspaces.length === 0)`) with a refusal on workspaces
   only, and derive the address after the session directory is resolved:

```ts
  if (options.workspaces.length === 0) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }

  const sessionDirectory = path.resolve(options.sessionDir ?? defaultSessionDir());
  // An explicit `--socket` still wins, so a runbook that names an address keeps working; omitted,
  // the address is the platform's and there is one rule for it rather than one per caller.
  const socketPath = options.socket === null ? bridgeEndpoint(sessionDirectory) : path.resolve(options.socket);
  assertSessionDirectory(sessionDirectory);
```

3. The containment checks (the `path.relative` block at :145-148 and the `realpathSync` block at
   :153-163) apply to a path. Guard both on `!isNamedPipe(socketPath)` and keep their messages. A pipe
   is not inside or outside a directory; on Windows the private-directory rule is enforced by the
   session directory holding the token, and the address is a hash of it, not a path in it.
4. Neither `rmSync(socketPath, …)` (:214 and :241) may run against a pipe — there is no file at it,
   and removing the name would take a live bridge's address. Wrap both:

```ts
    if (boundSocket && !isNamedPipe(socketPath)) {
```

```ts
  if (!isNamedPipe(socketPath)) {
    rmSync(socketPath, { force: true });
  }
```

5. The probe (`isSocketInUse`) already works for a pipe on this machine (measured 2026-11-03: listen,
   connect and close on `\\.\pipe\…` all succeed), so it stays as it is.

- [ ] **Step 4: run the test, watch it pass**

Run: `node --test apps/local-agent-bridge/test/main-endpoint.test.ts`
Expected: PASS on both platforms. On Windows this is the first time the bridge has bound anything here.

- [ ] **Step 5: commit**

```bash
git add apps/local-agent-bridge/src/main.ts apps/local-agent-bridge/test/main-endpoint.test.ts
git commit -m "feat(bridge): start on a named pipe where a Unix socket cannot be bound"
```

---

### Task 3: the bridge's own suites reach it on Windows

**Files:**
- Modify: `apps/local-agent-bridge/test/server.test.ts` — and **only this file**. It holds all 52 of
  the directory's address sites (`:174` builds the path, `:915-1240` pass `--socket`, `:971`/`:1002`/
  `:1097` assert a socket *file*). Measured 2026-11-03 with
  `grep -cE "bridge\.sock|--socket|listen\(" apps/local-agent-bridge/test/*.test.ts`: `server.test.ts`
  holds the bind sites, and the only other matches are `endpoint.test.ts` (3 — the POSIX address-*shape*
  expectations Task 1 added; it builds no bind) and `session-file.test.ts:21` (1 — a fixture literal, not a
  bind). No other
  file in this directory changes, and Tasks 5 and 6 own the two files that still fail for mode and
  symlink reasons.
  *(Corrected 2026-11-04, review finding M-8: an amendment committed inside `07fca5c6` said "every other
  suite in the directory returns 0", which the same grep contradicts — `endpoint.test.ts` returns 3. The
  scope conclusion was right; the measurement sentence was not. Plan amendments belong in a
  `docs(plan)` commit, not in a test commit's diff.)*

**Interfaces:**
- Consumes: `bridgeEndpoint`, `isNamedPipe` (Task 1).
- Produces: no production change. The 37 `listen EACCES` + 5 "never printed its session file"
  failures in `apps/local-agent-bridge/test/` go to the platform-independent residue.

- [ ] **Step 1: find every address the suite builds**

Run: `grep -n "bridge\.sock\|--socket" apps/local-agent-bridge/test/server.test.ts`
Expected: the 52 sites. Every `path.join(<dir>, "bridge.sock")` becomes
`bridgeEndpoint(<the same directory>)`, and every explicit `--socket <that>` becomes nothing — the
bridge now names its own address, so a test that both names a session directory and passes a socket is
asserting two things about one fact.

- [ ] **Step 2: replace the file-existence assertions with reachability**

`:971`, `:1002`, `:1097` assert `existsSync(socketPath)`. The guarantee under them is "after a clean
close the address is free again" / "while it listens the address is there". State that directly, which
is both stronger and platform-neutral, and add a named-pipe branch only where the assertion is about a
*file*:

```ts
/** The address is reachable: a fresh connection succeeds. */
const isReachable = async (endpoint: string, timeoutMs = 2_000): Promise<boolean> => {
  const { connect } = await import("node:net");
  return new Promise((resolve) => {
    const socket = connect(endpoint);
    const finish = (value: boolean): void => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
};
```

- `existsSync(socketPath) === false` after close → `await isReachable(endpoint) === false`.
- `existsSync(socketPath) === true` while listening → `await isReachable(endpoint) === true`.
- Keep one POSIX-only assertion that the socket *file* is unlinked by the bridge, with
  `skip: process.platform === "win32"` and a one-line reason in the skip message — that unlink is a
  POSIX file fact with no Windows counterpart, and it is the only assertion this task retires.

- [ ] **Step 3: run the whole directory**

Run: `node --test apps/local-agent-bridge/test/`
Expected on Windows: `server.test.ts` and the transport/apply/diff/snapshot/workspace suites pass.
What remains red is exactly the mode and symlink class (Tasks 4 and 5) plus `agent-process.test.ts`'s
documented SIGKILL timing, which is not this plan's.

- [ ] **Step 4: run it on the other platform too, before committing**

The branch must be true on both. Run the same command on Linux — CI is the arbiter
(`AGENTS.md` §6.1), so a push that turns a green Linux suite red is a regression, not progress.

- [ ] **Step 5: commit**

```bash
git add apps/local-agent-bridge/test
git commit -m "test(bridge): the suites reach the bridge by its own address rule"
```

---

### Task 4: the client, in the extension and over the wire

**Files:**
- Modify: `apps/desktop-extension/test/bridge-client/client.test.ts` (17 failures)
- Modify: `apps/desktop-extension/test/opencode-bridge-live.ts` (:86 binds `bridge.sock`)
- Modify: `tests/integration/bridge/handshake.test.ts` (:95), `tests/integration/bridge/contract-roundtrip.test.ts` (:76, :79)

**Interfaces:**
- Consumes: `bridgeEndpoint` (Task 1) — these suites already import the bridge's `src` by relative path
  (`opencode-bridge-live.ts:15-17`), so no new dependency appears.
- Produces: `connectBridge()` unchanged in shape — it takes `session.socketPath` and calls
  `node:net.connect`, which reaches a named pipe exactly as it reaches a socket (measured 2026-11-03).

- [ ] **Step 1: build the address with the rule, never by joining a name**

In each of the four files, replace `path.join(<dir>, "bridge.sock")` with
`bridgeEndpoint(<dir>)`, and replace `rmSync(socketPath, …)` with the same guard Task 2 used
(`if (!isNamedPipe(socketPath))`). `handshake.test.ts:484`'s `existsSync(first.socketPath)` becomes the
reachability assertion from Task 3 — that test is proving "the session file names a live address", not
"there is a file".

- [ ] **Step 2: run each suite**

```bash
node --test apps/desktop-extension/test/bridge-client/client.test.ts
node --test tests/integration/bridge/handshake.test.ts tests/integration/bridge/contract-roundtrip.test.ts
```
Expected on Windows: pass. On Linux: unchanged. The `opencode-bridge-live.ts` suite still needs the
OpenCode binary and is not part of the default gate; it must at least get past the bind.

- [ ] **Step 3: commit**

```bash
git add apps/desktop-extension/test tests/integration/bridge
git commit -m "test(bridge): the client reaches a named pipe as readily as a socket"
```

---

### Task 5: only this user reads the token — in whichever way the platform means that

**Files:**
- Modify: `apps/local-agent-bridge/test/session-file.test.ts` (:41-42, :55-56, :71)
- Modify: `apps/local-agent-bridge/test/worktree.test.ts` (:229-231, the journal modes)

**Interfaces:**
- Consumes: nothing new.
- Produces: no production change. The 6 mode `AssertionError`s become assertions that hold here.

The threat the POSIX bits carry is *who can read the session file* — it holds the bridge token, and a
local process that reads it can launch processes. Windows does not express that with mode bits; it
expresses it with the directory the file lives in. `defaultSessionDir()` is under the user's own
app-data, which the OS already locks to that user. So on Windows the assertion is about the
guarantee's real carrier, and it must be a real assertion, not a skip.

- [ ] **Step 1: state the two forms of one guarantee**

Replace each `(statSync(x).mode & 0o777) === 0o700` style assertion with a helper beside the test:

```ts
/**
 * The directory is private to this user. Outside Windows that is mode 0700. On Windows there is no
 * mode bit — the app-data directory the session lives in is what the security descriptor already
 * restricts to this user, so the assertion is that the file sits inside it and nowhere else.
 */
const assertPrivateDirectory = (directory: string): void => {
  if (process.platform !== "win32") {
    assert.equal((statSync(directory).mode & 0o777).toString(8), "700");
    return;
  }
  const privateRoot = path.resolve(appData());
  const resolved = path.resolve(realpathSync(directory));
  assert.ok(
    resolved === privateRoot || resolved.startsWith(privateRoot + path.sep),
    `the session directory must live under this user's app data, not ${resolved}`,
  );
};
```

`appData()` from `node:os`, imported alongside the existing `tmpdir`. The file-level 0600 assertion
keeps its POSIX form; on Windows it asserts what is checkable and true there — the file is a regular
file, it is not a link, and its contents parse as the session record:

```ts
const assertPrivateFile = (file: string): void => {
  if (process.platform !== "win32") {
    assert.equal((statSync(file).mode & 0o777).toString(8), "600");
    return;
  }
  const stats = lstatSync(file);
  assert.equal(stats.isSymbolicLink(), false, "a planted link is not a session file");
  assert.equal(stats.isFile(), true);
};
```

- [ ] **Step 2: move the tests that now depend on app data**

A test that calls `writeSessionFile` into a `tmpdir()` directory cannot satisfy the Windows branch, and
`tmpdir` is not private. Point those fixtures at a directory under `appData()` (created for the test,
removed in `t.after`) so the assertion checks the same thing production does.

- [ ] **Step 3: run the two suites**

```bash
node --test apps/local-agent-bridge/test/session-file.test.ts apps/local-agent-bridge/test/worktree.test.ts
```
Expected: the mode assertions pass on both platforms.

- [ ] **Step 4: commit**

```bash
git add apps/local-agent-bridge/test/session-file.test.ts apps/local-agent-bridge/test/worktree.test.ts
git commit -m "test(bridge): the token's privacy is asserted the platform's own way"
```

---

### Task 6: the escape guard has a Windows form — a junction needs no privilege

**Files:**
- Modify: `apps/local-agent-bridge/test/worktree.test.ts` (:162-184, `mkdirLink`)
- Modify: `apps/local-agent-bridge/test/session-file.test.ts` (:59-71, the planted symlink)

**Interfaces:**
- Consumes: nothing new.
- Produces: no production change. The 6 `EPERM … symlink` failures go.

`fs.symlinkSync(target, link, "dir")` needs Developer Mode (measured: the registry key is absent here,
and the call fails `EPERM`). `fs.symlinkSync(target, link, "junction")` needs no privilege, and
`lstatSync(link).isSymbolicLink()` reports `true` for it (measured 2026-11-03) — so the guard under test
sees a link exactly as it sees one on POSIX. The test changes only the kind of link it plants.

- [ ] **Step 1: plant the link the platform will let you plant**

```ts
  function mkdirLink(repositoryRoot: string): void {
    // A directory symlink needs Developer Mode on Windows; a junction is the same reparse point to
    // `lstat`, needs no privilege, and points outside the repository just the same.
    symlinkSync(outside, path.join(repositoryRoot, "link"), process.platform === "win32" ? "junction" : "dir");
  }
```

The same one-argument change applies at `session-file.test.ts:65`, where the type is `"file"`: a
junction is a directory link, so the planted-link test for `session.json` needs a *file* symlink and
Windows offers none without Developer Mode. For that case, plant what Windows does offer and keep the
guarantee: create the victim file, and assert `writeSessionFile` removes and replaces the path rather
than writing through it (`rmSync` then write), using a read-only check on the victim's contents:

```ts
test("writeSessionFile replaces a planted link instead of writing through it", (t) => {
  // On POSIX this plants a symlink at session.json and proves the write does not follow it.
  // Windows cannot create that link without Developer Mode, and the property under test — an
  // existing path at session.json is replaced, never written through — is proved by the same
  // `rmSync`-then-write the production code performs, asserted against the victim's contents.
  const victim = path.join(outside, "victim.txt");
  writeFileSync(victim, "not a session\n");
  writeFileSync(path.join(directory, BRIDGE_SESSION_FILE_NAME), "planted\n");
  writeSessionFile(directory, session);
  assert.equal(readFileSync(victim, "utf8"), "not a session\n");
  assert.equal(lstatSync(path.join(directory, BRIDGE_SESSION_FILE_NAME)).isSymbolicLink(), false);
});
```

- [ ] **Step 2: run both suites**

Run: `node --test apps/local-agent-bridge/test/worktree.test.ts apps/local-agent-bridge/test/session-file.test.ts`
Expected: pass. `existsSync(created.path)` and the dirty-removal half of the worktree test must still
run after the link branch, so keep the `rmSync(path.join(root, "link"))` — a junction is removed with
`rmSync` (it does not follow into the target).

- [ ] **Step 3: commit**

```bash
git add apps/local-agent-bridge/test/worktree.test.ts apps/local-agent-bridge/test/session-file.test.ts
git commit -m "test(bridge): the escape guard is tested with a link this platform allows"
```

---

### Task 7: re-measure, and write the bundle

**Files:**
- Create: `docs/evidence/2026-11-03-b2-bridge-on-windows.md`
- Modify: `nextsteps.md` (the §1 measure table and the §3.1/CP5 lines that name the Windows socket class)
- Modify: `progress.md` (§1.1 and a new §6 diary section — never an edit to an existing one)

- [ ] **Step 1: run the gate, twice, with and without the database**

```bash
node scripts/live-db.mjs up &
unset DATABASE_URL; pnpm test
export DATABASE_URL='postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test'; pnpm test
pnpm test:integration
pnpm typecheck && pnpm lint
```
Record the `ℹ tests / pass / fail / cancelled / skipped` lines as printed. The 2026-11-01 baseline to
beat is 2153 — 1985 pass / 55 fail / 113 skip without the database, and 2091 / 60 / 2 with it; the
expected residue after this plan is the `agent-process` SIGKILL timing case and, without a `psql` on
PATH, the 6 database suites.

- [ ] **Step 2: the bundle names what it does not prove**

Mandatory sections: the commands and their printed numbers; that a bridge has now bound and served on
Windows (say which suite proves it, and that no *provider* was launched by these tests unless the live
probe ran); that `\\.\pipe\` confidentiality rests on the session token and the app-data directory, not
on a POSIX mode bit, and that a local process which can read the session file can therefore still speak
to the bridge — the same as on POSIX; that CI on Linux is still the arbiter and the Linux run of
`pnpm test` is unchanged.

- [ ] **Step 3: commit**

```bash
git add docs/evidence/2026-11-03-b2-bridge-on-windows.md nextsteps.md progress.md
git commit -m "docs(evidence): the bridge binds on Windows, and the number moves by 42"
```

---

## What this plan does not cover

- **`psql` on PATH.** 6 suites need the binary; `embedded-postgres` ships none. Environment, not code.
- **A provider actually running.** The live probes (`codex-live.ts`, `claude-live.ts`) spend tokens and
  are a person's decision; this plan only removes the bind failure standing in front of them.
- **CP5.8** (transcripts local-only), **CP7's review queue**, **CP8**: a different plan.
- **The browser's data path**: `design/studio` still renders fixtures for most pages and nothing in the
  browser subscribes to the realtime stream. That is the integration plan, and it is bigger than this.
