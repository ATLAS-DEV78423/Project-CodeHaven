# Task 3 report — The bridge manager (pure)

**Status:** DONE
**Commit:** `f890f47` — feat(extension): add the local bridge state manager
**Branch:** `feature/cp1-foundation`

## What I implemented

`apps/desktop-extension/src/shell/bridge-manager.ts` — a pure module (no `vscode` import) that owns the
extension's view of the local bridge.

Exports (exactly the names the brief spells):

- `type BridgeState = { status: BridgeStatus; detail: string }`
- `createBridgeManager(options): { readonly state: BridgeState; connectNow(): Promise<void>; disconnect(): void }`

`options` is `{ sessionFilePath, isTrusted, connect, onChange }` exactly as specified.

Behaviour, per the brief:

| Transition | `status` | `detail` |
|---|---|---|
| initial / after `disconnect()` | `idle` | "The local bridge is not running." |
| `connectNow()` in a trusted workspace | `connecting` | "Connecting to the local bridge." |
| `connectNow()` resolved | `connected` | "The local bridge is connected." |
| `connectNow()` rejected | `failed` | "The local bridge could not be reached. Run the local bridge, then try again." |
| `connectNow()` in an untrusted workspace | `refused` | "This workspace is not trusted, so the local bridge stays disconnected." |

The two rules the brief cares about:

- **Explicit action only.** The manager never connects on its own; `connectNow()` is the only path to
  `connect`, and the caller decides when to call it.
- **No connection in an untrusted workspace.** `connectNow()` checks `isTrusted()` first; on `false` it
  sets `refused`, notifies once, and returns **without** calling `connect`.

The failure detail is a fixed string. The error is caught with a bare `catch {}` — its message, its
class, and every path in it are dropped on the floor, so a token or a session-file path can never
reach the status bar or the view.

The refusal is not sticky: `isTrusted()` is a predicate, re-read on every `connectNow()`, so a
workspace that gains trust connects on the next explicit action.

Every transition goes through one `setState()` helper that assigns the new state and calls `onChange`
exactly once with it. `state` is a getter, so `manager.state` always reads the current state.

### One interpretation to note

The brief's *Consumes* line names `bridgeSessionDirectoryName` and `BRIDGE_SESSION_FILE_NAME` from
`@codehaven/contracts`, but the manager's interface takes an already-built `sessionFilePath`, so the
module itself has no use for those two constants (`extension.ts`'s `defaultSessionFilePath()` already
builds that path for the real extension). I consumed them where the path is built in this task — the
test — so the configured path under test is a real session path rather than a made-up string. I did
not add a default-path fallback to the manager: that would duplicate `defaultSessionFilePath()` and
behaviour the brief does not specify.

## What I tested

`apps/desktop-extension/test/bridge-manager.test.ts` — 7 tests, one per behaviour the brief lists:

1. the initial state is `{ status: "idle", detail: "The local bridge is not running." }` and
   `onChange` has **not** been called;
2. `connectNow()` in a trusted workspace calls the injected `connect` exactly once with the configured
   session file path, and the state moves `idle → connecting → connected`;
3. `connectNow()` when `connect` rejects leaves the state `failed`, and **no** reported detail
   contains the error's token text or a path;
4. `connectNow()` in an untrusted workspace does not call `connect`; the state is `refused` with a
   detail that names the reason ("not trusted");
5. after a refusal, `connectNow()` in a trusted workspace connects normally (the refusal is not
   sticky);
6. `disconnect()` returns the state to `idle` and reports it;
7. every change is reported exactly once (3 transitions → 3 `onChange` calls, and the last reported
   state is the state the manager holds).

The connect fake records the session file paths it was called with and the manager records every
reported state, so the assertions are on real behaviour, not on a stub's shape.

## TDD evidence

### RED — the test fails before the module exists

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
node:internal/modules/esm/resolve:272
    throw new ERR_MODULE_NOT_FOUND (
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
'/home/stanley/Projects/CodeHaven/apps/desktop-extension/src/shell/bridge-manager.ts'
imported from /home/stanley/Projects/CodeHaven/apps/desktop-extension/test/bridge-manager.test.ts
    code: 'ERR_MODULE_NOT_FOUND',
✖ apps/desktop-extension/test/bridge-manager.test.ts (191.586977ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the brief says the first run fails with `ERR_MODULE_NOT_FOUND` for
`../src/shell/bridge-manager.ts` — exactly what happened.

### GREEN — the test passes with the module in place

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
✔ the manager starts idle and has reported nothing yet (1.851233ms)
✔ connectNow connects once and reports the progress (0.348138ms)
✔ a failed connection reports a fixed detail that carries no secret (0.406332ms)
✔ an untrusted workspace refuses to connect (0.506587ms)
✔ a refusal is not sticky (0.283723ms)
✔ disconnect returns the state to idle (0.329336ms)
✔ every change is reported exactly once (0.201833ms)
ℹ tests 7
ℹ pass 7
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

No warnings, no skips, pristine output.

### Package checks

```
$ pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json      (clean)

$ pnpm test
ℹ tests 254
ℹ pass 253
ℹ fail 0
ℹ skipped 1        (pre-existing: apps/local-agent-bridge/test/server.test.ts, platform-dependent)

$ pnpm lint
$ biome check --formatter-enabled=false .
Checked 54 files in 56ms. No fixes applied.

$ pnpm format:check
$ biome format .
Checked 54 files in 27ms. No fixes applied.
```

`pnpm` was invoked as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>`.

## Files changed

- `apps/desktop-extension/src/shell/bridge-manager.ts` (new, 80 lines)
- `apps/desktop-extension/test/bridge-manager.test.ts` (new, 154 lines)

Nothing else. No dependency added, no other file touched.

## Self-review findings

- **Completeness** — every state, every fixed message, and every assertion the brief names is present
  and behaves as specified. The five detail strings are byte-for-byte the brief's.
- **Exported names** — `BridgeState` and `createBridgeManager` are exactly the brief's names, so Task 4
  can import `createBridgeManager` from `./bridge-manager.ts` and pass `manager.state.status` /
  `manager.state.detail` straight into the model's input.
- **Reuse over duplication** — `BridgeState["status"]` reuses the `BridgeStatus` union that Task 2
  already exported from `./model.ts`, instead of repeating the five literals; the two cannot drift.
- **Discipline** — no reconnection loop, no retry policy, no barrel file, no default-path fallback, no
  `vscode` import, no `enum`/`namespace`/parameter properties. One `setState()` helper keeps the
  "notify exactly once" rule in a single place.
- **Security** — the failure path never interpolates the error, its message, or a path; the test
  pins that with a secret-shaped token and a path.
- **Testing** — the tests assert on the recorded call arguments and the reported state sequence, not
  on implementation details.

Nothing needed fixing after the first pass.

## Issues or concerns

None blocking. Two notes for the reviewer:

1. The *Consumes* line interpretation described above (the contracts constants land in the test, not
   in the manager module, because the manager receives a built path).
2. `manager.state` is a getter, so a caller that destructures it (`const { state } = manager`) gets a
   snapshot, not a live view. Task 4 uses `manager.state.status` / `manager.state.detail` directly,
   so this does not bite — worth knowing if a later task caches it.

---

# Fix round 1 — the review's five findings

**Status:** DONE
**Commit:** `2d70c31` — fix(extension): guard the bridge manager against stale and concurrent connects
**Files changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`,
`apps/desktop-extension/test/bridge-manager.test.ts` (nothing else)

## The missing concept

The manager had no notion of *which* connect attempt a completion belonged to, so every completion
applied itself over whatever state existed when it landed. The fix introduces that notion: a
monotonic **attempt counter**. `connectNow()` captures its own number, and a completion may only
apply its transition while its number is still the newest one. Everything else follows from it.

## Finding 1 (important) — no attempt identity: a stale completion overwrote a newer state

**Changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`

- Added `let attempt = 0;` — a monotonic counter of connect attempts.
- `connectNow()` captures `const mine = ++attempt;` before it calls `connect`.
- The `failed` transition is now guarded by `if (mine === attempt)`.
- After the await, the success path starts with `if (mine !== attempt) return;` — a stale completion
  (a disconnect overtook it, or a newer attempt replaced it) lands on nothing.
- `disconnect()` bumps the counter (`attempt++`), which is what makes a pending connect stale: the
  user clicks disconnect while the socket is opening, the connect resolves, and the state stays
  `idle` instead of flipping back to `connected`.
- **Trust is re-read after the await.** `isTrusted()` was read once, before the await; it is now read
  again after the connect resolves. A workspace that lost its trust mid-connect ends `refused` with
  the existing fixed refusal detail — never `connected`. The pre-await check stays, so an untrusted
  workspace still never reaches `connect` at all.

The five detail strings are unchanged; the post-await trust check reuses the existing
`DETAILS.refused` ("This workspace is not trusted, so the local bridge stays disconnected.").

**Covering test:** "a disconnect during a pending connect wins over the completion" and "trust
revoked during a pending connect refuses the connection".

## Finding 2 (important) — concurrent `connectNow()` calls opened two connections

**Changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`

- Added `let inFlight = false;` — whether a connect is pending. One connection at a time.
- `connectNow()` returns immediately when `inFlight` is true. The ignored call does **not** bump
  the counter, so the in-flight attempt keeps the outcome: the state stays as it is, `connecting` is
  not reported again, and `connect` is not called a second time.
- `inFlight` is cleared in a `finally`, so both the success and the failure path release it — a
  failed attempt never leaves the manager stuck.

**Covering tests:** "a second connect during a pending connect opens no second connection" (connect
called exactly once, `connecting` reported once) and "a failed connect leaves the manager free to try
again" (the in-flight flag is released after a failure).

## Finding 3 (minor) — the manager handed out its internal object

**Changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`

- The `state` getter returns `{ ...state }`.
- `setState()` reports `{ ...next }` to `onChange`.

A consumer that mutates what it receives can no longer corrupt the manager. This follows the
convention the sibling `src/shell/model.ts` already uses for its status-bar presentation.

**Covering test:** "the state and the reported state are copies" — mutating the reported state and
the state read from the manager leaves the manager's own state intact.

## Finding 4 (minor) — a throwing `onChange` left a half-applied transition

**Changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`

- `setState()` wraps the `onChange` call in `try`/`catch`. The state is applied first and the
  consumer's exception is swallowed, so a throwing consumer can no longer escape `connectNow()`
  (which previously aborted before `connect` was even called, leaving the manager stuck reporting
  `connecting`).
- The module's doc comment now states that **`onChange` must not throw**: the change is still
  applied, but that consumer misses the report.

**Covering test:** "a throwing onChange does not break the state machine" — `connectNow()` resolves,
`connect` was called once, and the state is `connected`.

## Finding 5 (minor) — the suite could not reach the async races

**Changed:** `apps/desktop-extension/test/bridge-manager.test.ts`

- Added a `defer()` helper: a promise the test settles by hand, so a connect can stay in flight
  while the manager is observed.
- Added the three race cases (disconnect during a pending connect, two concurrent `connectNow()`
  calls, trust revoked during a pending connect), plus the two cases the other findings imply
  (a throwing `onChange`, and the copies).

## TDD evidence for the fix round

### RED — the five new tests fail against the pre-fix implementation

The new tests were written and run against the committed implementation (`f890f47`) before the
module was touched:

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
✔ the manager starts idle and has reported nothing yet
✔ connectNow connects once and reports the progress
✔ a failed connection reports a fixed detail that carries no secret
✔ an untrusted workspace refuses to connect
✔ a refusal is not sticky
✔ disconnect returns the state to idle
✔ every change is reported exactly once
✖ a disconnect during a pending connect wins over the completion
✖ a second connect during a pending connect opens no second connection
✖ trust revoked during a pending connect refuses the connection
✖ a throwing onChange does not break the state machine
✖ the state and the reported state are copies
ℹ tests 12
ℹ pass 7
ℹ fail 5
```

Each failure is the defect the review named:

- disconnect during a pending connect → `AssertionError: 'connected' !== 'idle'` (the stale
  completion overwrote the disconnect);
- second connect during a pending connect → the fake `connect` was called **twice**
  (`['…/session.json', '…/session.json']`);
- trust revoked during a pending connect → the state was `{ status: "connected" }`, not
  `{ status: "refused" }`;
- throwing `onChange` → `Error: the consumer failed` escaped from `setState` at
  `bridge-manager.ts:39` into `connectNow` — before `connect` was called;
- copies → mutating `manager.state` corrupted the manager (`detail: 'mutated too'`).

One note for the record: the first version of the concurrent-connect test deadlocked against the
buggy implementation (it awaited the second call before resolving the deferred connect, and the
buggy second call was itself waiting on that promise). The test now asserts **before** it awaits, so
it fails fast instead of hanging.

### GREEN — the fixed implementation passes

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
✔ the manager starts idle and has reported nothing yet (3.522977ms)
✔ connectNow connects once and reports the progress (0.688769ms)
✔ a failed connection reports a fixed detail that carries no secret (0.733243ms)
✔ a failed connect leaves the manager free to try again (0.580835ms)
✔ an untrusted workspace refuses to connect (0.66053ms)
✔ a refusal is not sticky (0.448424ms)
✔ disconnect returns the state to idle (0.479159ms)
✔ every change is reported exactly once (0.399595ms)
✔ a disconnect during a pending connect wins over the completion (0.484735ms)
✔ a second connect during a pending connect opens no second connection (0.612978ms)
✔ trust revoked during a pending connect refuses the connection (0.445439ms)
✔ a throwing onChange does not break the state machine (0.459718ms)
✔ the state and the reported state are copies (0.303028ms)
ℹ tests 13
ℹ pass 13
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### Package checks

```
$ pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json      (clean)

$ pnpm test
ℹ tests 260
ℹ pass 259
ℹ fail 0
ℹ skipped 1        (pre-existing: apps/local-agent-bridge/test/server.test.ts, platform-dependent)

$ pnpm lint
$ biome check --formatter-enabled=false .
Checked 54 files in 68ms. No fixes applied.

$ pnpm format:check
$ biome format .
Checked 54 files in 37ms. No fixes applied.
```

`pnpm` was invoked as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>`.

## Self-review of the fix round

- **The five detail strings are byte-for-byte unchanged.** The five now live in one `DETAILS`
  object in the module, so the fixed message set is visible in one place; the test keeps its own
  copies of the strings so the contract is pinned independently of the implementation.
- **Exported names are unchanged** — `BridgeState` and `createBridgeManager`. Task 4's import is
  unaffected.
- **No new behaviour beyond the findings**: no reconnection loop, no retry policy, no cancellation
  API, no timeout, no barrel file, no dependency, no `vscode` import.
- **The counter and the in-flight flag are two variables, not one.** The counter answers "is this
  completion still the newest attempt?"; the flag answers "is a connect pending?". Overloading one
  variable for both would make the guard depend on the counter's parity — worth the extra line.
- **Every transition still notifies `onChange` exactly once**, and the state a consumer receives is a
  copy.

## Issues or concerns

1. **A rejected connect that lands after a trust revocation reports `failed`, not `refused`.** The
   brief's failure rule is unconditional ("on failure set `failed`"), and the review's post-await
   trust rule is scoped to the resolution, so I kept the two literal: only a *successful* connect
   that finds the workspace untrusted becomes `refused`. Say the word if the refusal should win on
   the failure path too — it is a two-line change.
2. **A disconnect during a pending connect keeps the attempt in flight until it settles.** A
   `connectNow()` in that window is ignored (no second connection), so the click appears to do
   nothing until the old attempt settles (the bridge client's connect timeout is 10 s). The manager
   cannot close a transport it never opened — the brief's `connect` signature returns `void` — so
   opening a second one would leak a socket instead. Documented in the code.
3. **`onChange` must not throw.** The manager swallows the exception so the state machine survives,
   but that consumer misses the report. Documented in the module's doc comment.

---

# Follow-up — the disconnect dead-end

**Status:** DONE
**Commit:** `5a5f2c6` — fix(extension): allow a new connect right after a disconnect
**Files changed:** `apps/desktop-extension/src/shell/bridge-manager.ts`,
`apps/desktop-extension/test/bridge-manager.test.ts` (nothing else)

## The finding

My in-flight guard left a bounded dead-end. `disconnect()` bumped the attempt counter and set the
state to `idle`, but it kept the in-flight flag set until the pending connect settled. During that
window every `connectNow()` was silently dropped — no connection, no state change, no error — while
the UI still offered the Connect action at `idle`, so the click appeared to do nothing. The window
was bounded by the client's connect timeout (~10 s).

## What I changed

**`apps/desktop-extension/src/shell/bridge-manager.ts`**

1. **`disconnect()` now releases the in-flight flag** (`inFlight = false;`) next to the counter bump.
   The counter already invalidates the pending attempt, so the stale resolution is suppressed by the
   `mine !== attempt` check and cannot overwrite the new state. An explicit disconnect is the user's
   intent to connect again, so a fresh connect may start immediately.

2. **The `finally` that releases the flag is now conditional**:
   `if (mine === attempt) { inFlight = false; }`. This is the necessary companion to (1): without it
   the abandoned attempt, settling *after* the replacement attempt started, would clear the flag the
   replacement attempt owns — and a third `connectNow()` would then open a third connection. Only
   the attempt that owns the flag may release it.

The five detail strings and the refusal text are untouched. The exported names are untouched.

## The covering test

`apps/desktop-extension/test/bridge-manager.test.ts` — "a new connect can start right after a
disconnect":

- a first `connectNow()` starts a deferred connect;
- `disconnect()` follows;
- a second `connectNow()` **is attempted** — the injected `connect` is called a second time
  (`connectCalls` is `[SESSION_FILE_PATH, SESSION_FILE_PATH]`);
- the **abandoned** attempt resolves first and lands on nothing — the state is still `connecting`,
  not `connected` and not `idle`;
- the fresh attempt resolves and the state ends `connected`;
- the reported states are exactly `["connecting", "idle", "connecting", "connected"]` — four
  transitions, four notifications, and no report for the stale resolution.

## TDD evidence

### RED — the new test fails against the pre-fix implementation

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
✔ the manager starts idle and has reported nothing yet
✔ connectNow connects once and reports the progress
✔ a failed connection reports a fixed detail that carries no secret
✔ a failed connect leaves the manager free to try again
✔ an untrusted workspace refuses to connect
✔ a refusal is not sticky
✔ disconnect returns the state to idle
✔ every change is reported exactly once
✔ a disconnect during a pending connect wins over the completion
✖ a new connect can start right after a disconnect
✔ a second connect during a pending connect opens no second connection
✔ trust revoked during a pending connect refuses the connection
✔ a throwing onChange does not break the state machine
✔ the state and the reported state are copies
ℹ tests 14
ℹ pass 13
ℹ fail 1
```

The failure is the dead-end itself: the second `connectNow()` was dropped, so the fake `connect` was
called only once.

```
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
+ actual - expected
  [
    '/tmp/codehaven-bridge-ada/session.json',
-   '/tmp/codehaven-bridge-ada/session.json'
  ]
```

### GREEN — the fixed implementation passes

```
$ node --test apps/desktop-extension/test/bridge-manager.test.ts
✔ the manager starts idle and has reported nothing yet (2.27424ms)
✔ connectNow connects once and reports the progress (0.450124ms)
✔ a failed connection reports a fixed detail that carries no secret (0.450131ms)
✔ a failed connect leaves the manager free to try again (0.413315ms)
✔ an untrusted workspace refuses to connect (0.284621ms)
✔ a refusal is not sticky (0.343243ms)
✔ disconnect returns the state to idle (0.352927ms)
✔ every change is reported exactly once (0.206926ms)
✔ a disconnect during a pending connect wins over the completion (0.323286ms)
✔ a new connect can start right after a disconnect (0.444501ms)
✔ a second connect during a pending connect opens no second connection (0.352927ms)
✔ trust revoked during a pending connect refuses the connection (0.249543ms)
✔ a throwing onChange does not break the state machine (0.439176ms)
✔ the state and the reported state are copies (0.173136ms)
ℹ tests 14
ℹ pass 14
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

### Package checks

```
$ pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json      (clean)

$ pnpm test
ℹ tests 261
ℹ pass 260
ℹ fail 0
ℹ skipped 1        (pre-existing: apps/local-agent-bridge/test/server.test.ts, platform-dependent)

$ pnpm lint
$ biome check --formatter-enabled=false .
Checked 54 files in 59ms. No fixes applied.

$ pnpm format:check
$ biome format .
Checked 54 files in 30ms. No fixes applied.
```

`pnpm` was invoked as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>`.

## Self-review

- The simultaneous-connect guard still holds: the in-flight flag is only released by an explicit
  `disconnect()` or by the attempt that owns it settling — "a second connect during a pending connect
  opens no second connection" still passes.
- The stale-suppression still holds: the counter check is untouched, so an abandoned attempt cannot
  overwrite a later state — "a disconnect during a pending connect wins over the completion" and the
  new test both prove it.
- Nothing beyond the finding: no new state, no new message, no new export, no dependency, no
  `vscode` import. The diff is 3 lines of module code plus one test.

## Issues or concerns

The dead-end is gone. One consequence worth naming: a connect that is abandoned by a disconnect may
still open its socket in the background — the brief's `connect` signature returns `void`, so the
manager has no handle to close it. That was true before this follow-up as well; what changed is that
the manager no longer makes the user wait for the abandoned attempt to settle before connecting
again.


