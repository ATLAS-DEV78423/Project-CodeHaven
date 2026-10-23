# Task 4 report — Activation, commands, and the host interface

**Status:** DONE
**Commit:** `b903187` — feat(extension): add the shell activation and commands
**Branch:** `feature/cp1-foundation`

## What I implemented

Three pure modules (no `vscode` import) plus the test that drives them against a fake host.

### `apps/desktop-extension/src/shell/commands.ts` (new)

`COMMAND_IDS` with the four ids, byte-for-byte as the brief spells them:

```ts
export const COMMAND_IDS = {
  connectBridge: "codehaven.connectBridge",
  disconnectBridge: "codehaven.disconnectBridge",
  signIn: "codehaven.signIn",
  openMissionControl: "codehaven.openMissionControl",
} as const;
```

### `apps/desktop-extension/src/shell/host.ts` (new)

The `ShellHost` interface — the only seam between the shell and the editor — with the eight members
the brief lists, plus the `StatusBarPresentation` and `ShellViewItem` type re-exports from
`./model.ts` that the interface needs.

### `apps/desktop-extension/src/shell/activate.ts` (new)

`activateShell(host, options): { dispose(): void }`. It:

- creates the manager with `isTrusted: () => host.isWorkspaceTrusted()`, `connect: options.connect`,
  and an `onChange` that closes the transport when the state is not `"connected"` and repaints;
- derives the first state from `host.workspaceFolders()`, `host.isWorkspaceTrusted()` and
  `manager.state` (`bridge: manager.state.status`, `bridgeDetail: manager.state.detail`) and paints
  the status bar and the view items **once** — activation starts nothing;
- registers exactly the four commands: `connectBridge` → `await manager.connectNow()` (with a
  warning first when the workspace is not trusted), `disconnectBridge` → `manager.disconnect()`,
  `signIn` and `openMissionControl` → the two information messages, byte-for-byte the brief's;
- subscribes to `host.onWorkspaceTrustGranted(...)` and repaints on a trust change;
- returns `dispose()`, which removes the trust subscription, stops the repaints and closes the
  transport.

**The wiring owns the transport.** The `connect` callback hands the client over; the wiring keeps it
and closes it whenever the bridge state leaves `"connected"`, so a disconnect, a failure or a trust
refusal never leaves a socket open. The manager's own contract stays `Promise<void>` — the handle
lives here, in the wiring.

## What I tested

`apps/desktop-extension/test/activate.test.ts` — 10 tests, one per assertion the brief lists, plus
the dispose behaviour the brief's Step 3 requires. The fake host records every call (the registered
command ids, the status-bar presentations, the view items, and the messages), so the assertions are
on real behaviour:

1. activation registers **exactly** the four command ids (the registered set equals
   `Object.values(COMMAND_IDS)`);
2. activation registers **no** command outside the four ids;
3. activation sets the status bar once and the view items once, and does **not** call the injected
   `connect` — activation starts nothing;
4. `codehaven.connectBridge` in an untrusted workspace shows a warning, does **not** call `connect`,
   and the view items then show the refused state ("Local bridge: Blocked — workspace is not
   trusted");
5. `codehaven.connectBridge` in a trusted workspace calls `connect` exactly once (with the
   configured session file path) and the view items then show the connected state;
6. `codehaven.disconnectBridge` returns the state to idle **and** closes the client the `connect`
   callback opened;
7. `codehaven.signIn` shows one information message that says sign-in is not available yet, and
   paints nothing else;
8. `codehaven.openMissionControl` shows one information message that Mission Control is not
   available yet, and paints nothing else;
9. granting trust re-derives the state and updates the view items ("Workspace trust: Trusted");
10. `dispose()` removes the trust subscription (the host holds no listener afterwards) and a trust
    grant after the dispose paints nothing.

I also ran a **mutation check** on the implementation: dropping the `closeClient()` call from
`onChange` and connecting eagerly at activation made 5 of the 10 tests fail (the transport, the
"starts nothing", and the paint-count assertions), so the tests are not vacuous. The mutation was
reverted and the suite is green again.

## TDD evidence

### RED — the test fails before the module exists

```
$ node --test apps/desktop-extension/test/activate.test.ts
node:internal/modules/esm/resolve:272
    throw new ERR_MODULE_NOT_FOUND (
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
'/home/stanley/Projects/CodeHaven/apps/desktop-extension/src/shell/activate.ts'
imported from /home/stanley/Projects/CodeHaven/apps/desktop-extension/test/activate.test.ts
    code: 'ERR_MODULE_NOT_FOUND',
✖ apps/desktop-extension/test/activate.test.ts (116.879407ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the brief says the first run fails with `ERR_MODULE_NOT_FOUND` for
`../src/shell/activate.ts` — exactly what happened.

### GREEN — the test passes with the three modules in place

```
$ node --test apps/desktop-extension/test/activate.test.ts
✔ activation registers exactly the four command ids (6.85186ms)
✔ activation registers no command outside the four ids (0.595369ms)
✔ activation paints once and starts nothing (0.498508ms)
✔ connecting in an untrusted workspace warns and refuses (0.718135ms)
✔ connecting in a trusted workspace connects once and shows the connected state (0.475075ms)
✔ disconnecting returns to idle and closes the transport (0.547287ms)
✔ the sign-in command says it is not available yet (0.559423ms)
✔ the mission control command says it is not available yet (0.384262ms)
✔ granting trust re-derives the state and repaints (0.395399ms)
✔ disposing removes the trust subscription (0.414027ms)
ℹ tests 10
ℹ pass 10
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

No warnings, no skips, pristine output.

### Package checks

```
$ pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json      (clean)

$ pnpm test
ℹ tests 271
ℹ pass 270
ℹ fail 0
ℹ skipped 1        (pre-existing: apps/local-agent-bridge/test/server.test.ts, platform-dependent)

$ pnpm lint
$ biome check --formatter-enabled=false .
Checked 58 files in 54ms. No fixes applied.

$ pnpm format:check
$ biome format .
Checked 58 files in 35ms. No fixes applied.
```

`pnpm` was invoked as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>`.
`pnpm format` was run once (it reformatted the new test file) and `format:check` is clean after it.

## Files changed

- `apps/desktop-extension/src/shell/activate.ts` (new, 144 lines)
- `apps/desktop-extension/src/shell/commands.ts` (new, 13 lines)
- `apps/desktop-extension/src/shell/host.ts` (new, 33 lines)
- `apps/desktop-extension/test/activate.test.ts` (new, 251 lines)

Nothing else. No dependency added, no other file touched.

## Two type deviations from the brief (both forced by the brief itself)

The brief's inline types cannot express two of the brief's own requirements. I widened the two
members and documented them in the code:

1. **`options.connect` returns the client.** The brief says
   `connect: (sessionFilePath: string) => Promise<void>`, and in the same breath that "the `connect`
   callback stores the client it opened, and the shell closes that client". A `Promise<void>` carries
   no client, so the wiring could never close it. The wiring's callback therefore returns the
   handle: `connect: (sessionFilePath: string) => Promise<ShellClient | undefined>`, where
   `ShellClient` is `{ close(): void | Promise<void> }`. The **manager's** contract is untouched — it
   still receives a `Promise<void>`-returning connect, exactly as Task 3 pinned it.
2. **`host.onWorkspaceTrustGranted` returns the remover.** The brief says
   `onWorkspaceTrustGranted(listener: () => void): void`, and that "`dispose()` removes the trust
   subscription". A `void`-returning subscribe gives the caller no way to remove anything, so the
   host now returns the function that removes the subscription:
   `onWorkspaceTrustGranted(listener: () => void): () => void`. The alternative (a `disposed` flag
   that only makes the listener inert) would leave the listener registered on the host.

## Self-review findings

- **Completeness** — all eight host members, all four command ids, and all nine brief assertions are
  present and behave as specified; the two sign-in/Mission Control messages are byte-for-byte the
  brief's.
- **Exported names** — `ShellHost`, `activateShell` and `COMMAND_IDS` are exactly the names Task 5
  imports. The supporting exports (`ShellClient`, `ActivateShellOptions`) are additive.
- **The repaint flow** — one `repaint(bridge)` helper derives the state and paints both surfaces, so
  the status bar and the view can never disagree. The initial paint and the `onChange` paint take
  the same path.
- **Trust** — the trust is read from the host on every derive, never cached, so granting trust
  changes the next paint; the manager re-reads it on every `connectNow()` as well.
- **Discipline** — no reconnection manager, no command palette entries, no barrel file, no `vscode`
  import, no `enum`/`namespace`/parameter properties, no new dependency. Only the four files the
  brief names were touched.
- **Testing** — the tests assert on recorded calls and on the resulting view items, not on
  implementation details; the mutation check above proves they bite.
- Fixed during self-review: Biome's `noConfusingVoidType` rejected `void` inside a union, so the
  connect callback's return type uses `undefined` instead of `void`.

## Issues or concerns

Nothing blocking. Three notes for the reviewer and for Task 5:

1. **Task 5 must hand the client over.** The plan's Task 5 snippet
   (`connect: async (path) => { await connectBridge({ sessionFilePath: path }); }`) discards the
   client, so the wiring would have nothing to close and the socket would stay open on a
   disconnect. The line has to become `connect: (path) => connectBridge({ sessionFilePath: path })`.
   The type change above forces that at compile time rather than letting it pass silently.
2. **Task 5's adapter must return the remover.** `onWorkspaceTrustGranted` becomes
   `onWorkspaceTrustGranted(listener) { const d = vscode.workspace.onDidGrantWorkspaceTrust(listener); return () => d.dispose(); }`.
3. **Known ceiling, already deferred by the Task 3 ruling** — a connect that is abandoned by a
   disconnect may still open its socket in the background: the manager has no handle, and the client
   arrives after the last state change, so no state transition can close it. The wiring closes it
   at the next connect attempt or at `dispose()`, so the leak is bounded; the code carries a
   `ponytail:` comment naming the ceiling. Closing that gap needs an attempt counter in the wiring
   (a disconnect must invalidate the in-flight attempt), which is beyond this brief.

---

# Fix round 1 — the review's two findings

**Status:** DONE
**Commit:** `c94a7d2` — fix(extension): close a late transport and reset a refused bridge on trust
**Files changed:** `apps/desktop-extension/src/shell/activate.ts`,
`apps/desktop-extension/test/activate.test.ts` (nothing else)

## Finding 1 (important) — a transport that arrives after the shell stops wanting it

**What changed.** The close now happens where the handle is, not only where the state changes.

- `closeClient()` was split into `closeHandle(handle)` (closes one handle, whether the shell holds
  it or not) and `closeClient()` (closes and forgets the stored handle). `closeHandle` swallows a
  rejected close and a throwing close, exactly as before.
- In the `connect` callback the awaited handle is now held in a local: if the shell is `disposed`
  when it arrives, the wiring **closes it immediately and does not store it**. The socket is closed
  at the point where the shell learns it does not want it, so neither the dispose path nor the
  "command after dispose" path can strand a handle.
- All four command handlers now return early when `disposed`. A command invoked after
  `controller.dispose()` does nothing: no connect, no state change, no message. (The command
  registrations outlive the controller in the real adapter, so the guard is load-bearing.)

**Covering tests.**

- `a transport that arrives after the dispose is closed` — the regression test the review asked
  for: the fake connect waits on a promise the test settles by hand, the shell is disposed while
  the connect is in flight, the transport then resolves, and the test asserts the transport was
  **closed**. (A new `defer()` helper in the test file settles the late connect.)
- `a command that runs after the dispose does nothing` — after the dispose, the connect command
  calls no `connect`, paints nothing (no view items), warns nothing and informs nothing.

## Finding 2 (minor) — trust granted while the bridge is "refused"

**What changed.** The trust listener now resets a refused bridge: when the manager's state is
`"refused"` and the trust is granted, the wiring calls `manager.disconnect()` before repainting.
The manager goes back to `idle`, the view stops saying "Local bridge: Blocked — workspace is not
trusted" next to "Workspace trust: Trusted", and the idle row carries the connect command again —
so the user can recover from the view, not only from the toolbar button. The reset also closes a
client stranded by a revoked trust, because `disconnect()` moves the state off `"connected"`.

The reset only fires for the `"refused"` state, so it can never cancel a live connection.

**Covering test.** `granting trust unblocks a refused bridge` — the bridge is refused in an
untrusted workspace ("Local bridge: Blocked — workspace is not trusted"), the trust is granted,
and the view then shows "Local bridge: Not running" together with "Workspace trust: Trusted".

## The tests

Three tests added (10 → 13). Each new test was checked against the unfixed code: reverting the
three fixes makes exactly the three new tests fail, and nothing else.

```
$ node --test apps/desktop-extension/test/activate.test.ts
✔ activation registers exactly the four command ids (2.816813ms)
✔ activation registers no command outside the four ids (0.342968ms)
✔ activation paints once and starts nothing (0.338969ms)
✔ connecting in an untrusted workspace warns and refuses (0.532581ms)
✔ connecting in a trusted workspace connects once and shows the connected state (0.368601ms)
✔ disconnecting returns to idle and closes the transport (0.430648ms)
✔ the sign-in command says it is not available yet (0.329552ms)
✔ the mission control command says it is not available yet (0.305637ms)
✔ granting trust re-derives the state and repaints (0.316259ms)
✔ disposing removes the trust subscription (0.329552ms)
✔ granting trust unblocks a refused bridge (0.282218ms)
✔ a transport that arrives after the dispose is closed (0.308569ms)
✔ a command that runs after the dispose does nothing (0.17087ms)
ℹ tests 13
ℹ pass 13
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

Mutation check (the three fixes reverted one at a time, in one pass):

```
✖ granting trust unblocks a refused bridge (1.552499ms)
✖ a transport that arrives after the dispose is closed (0.436782ms)
✖ a command that runs after the dispose does nothing (0.842486ms)
ℹ tests 13
ℹ pass 10
ℹ fail 3
```

### Package checks

```
$ pnpm typecheck
$ tsc --build && tsc -p tsconfig.test.json      (clean)

$ pnpm test
ℹ tests 274
ℹ pass 273
ℹ fail 0
ℹ skipped 1        (pre-existing: apps/local-agent-bridge/test/server.test.ts, platform-dependent)

$ pnpm lint
$ biome check --formatter-enabled=false .
Checked 58 files in 80ms. No fixes applied.

$ pnpm format:check
$ biome format .
Checked 58 files in 35ms. No fixes applied.
```

`pnpm` was invoked as `node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>`.

## Self-review findings

- The four command ids, the two placeholder messages and the host interface are **untouched** — the
  diff only adds guards and one state reset.
- Only the two files the rules name were changed. No dependency added, no other file touched.
- The late-handle close reuses the same `closeHandle` path as the stored one, so a rejected close
  is swallowed in both cases and no unhandled rejection can escape.
- The trust reset cannot cancel a live connection: it fires only for the `"refused"` state, which
  never coexists with an open transport.
- Nothing needed fixing after the first pass of the fixes.

## Issues or concerns

None blocking. The known ceiling from the first round still stands and is unchanged: a connect
abandoned by a *disconnect* (not by a dispose) may still open its socket; the client is closed by
the next connect attempt or by `dispose()`. The `ponytail:` comment in the `connect` callback still
names that ceiling.

One note on the plan's amended contract: the plan now writes the connect option as
`Promise<{ close(): void } | void>`, while the code uses `Promise<ShellClient | undefined>` with
`ShellClient = { close(): void | Promise<void> }`. The `void` arm of a union is what Biome's
`noConfusingVoidType` rejects (it is the only lint finding this task ever produced), so `undefined`
carries the same contract with a clean linter. Task 5's planned entry point —
`connect: (path) => connectBridge({ sessionFilePath: path })` — typechecks against it, and
`connectBridge`'s `BridgeClient` is accepted as the transport handle; I verified both with a
throwaway `tsc` probe against the real modules.



---
