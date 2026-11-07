# The suites that had never run here — and what the motion actually does

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`, cached VS Code `1.145.2`, Playwright `1.62.1`

This bundle answers one question: *can the things that were only ever run on CI run here?* Four of them
can. One of them (motion) produced a result nobody expected.

## Result

| Suite | Command | Result |
|---|---|---|
| editor-hosted e2e | `env -u ELECTRON_RUN_AS_NODE node --test "tests/e2e/**/*.test.ts"` | **4/4 pass**, 13.3 s — **first run on this machine** |
| integration | `DATABASE_URL=… node --test "tests/integration/**/*.test.ts"` | **62/62 pass**, 4.5 s |
| live API adapters | `DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"` | **176/176 pass**, 0 fail, 0 skipped |
| live route tests | `DATABASE_URL=… node --test "apps/api/test/*-live.test.ts"` | **24/24 pass** |
| two clients (CP8.1's server half) | `DATABASE_URL=… node --test apps/api/test/adapters/postgres-two-clients-live.test.ts` | **3/3 pass**, 2.5 s |

The e2e run asserts, inside a real editor: the extension is present and **activates**, the four commands
(`connectBridge`, `disconnectBridge`, `signIn`, `openMissionControl`) are **registered**, the workspace
folder count matches each of the three workspace shapes (single folder, empty window, multi-root via
`--folder-uri`), and that the offline path (`disconnectBridge` with no bridge) leaves the extension
alive. It does **not** open a view or start a lane.

### Why the e2e had "never run" — a one-variable environment trap

It was not the suite. Every test failed in ~1.2 s with VS Code exit codes 1 and 9, and
`Code.exe --version` printed `v24.22.1` — a Node version, not an editor version. The cause:
**`ELECTRON_RUN_AS_NODE=1` is set in this shell** (the agent host is Electron-based), so the cached
VS Code started as plain Node and exited immediately. Clearing it for the run is the whole fix:

```bash
env -u ELECTRON_RUN_AS_NODE node --test "tests/e2e/**/*.test.ts"
```

This is worth knowing for any future CI or agent run on a machine whose shell inherits that variable.

## A hang I caused, and corrected before reporting it

`apps/api/test/adapters/*.test.ts` first appeared to hang. It did not: I had force-killed the node
supervisor of the embedded Postgres during an earlier run, which left **one orphaned `postgres.exe`
holding a shared-memory block**. Postgres then refused to start (`FATAL: pre-existing shared memory block
is still in use`) and every connection — including a bare `select 1` — timed out. `scripts/live-db.mjs
down` reported `stopped <pid>` for a pid that no longer existed while the real server lived on.

After killing the orphan, `live-db.mjs up` recovered the cluster by crash recovery and the same
two-client test **passed in 2.5 s**. So: **no test defect**, and `live-db.mjs`'s failure reporting is
poor (`embedded-postgres` rejects with `undefined` because `onLog` is swallowed) — worth a follow-up,
not a claim of a bug in the product.

## Motion: the measurements

Two harnesses. The first keyed samples by DOM index and was discarded — element counts change as data
arrives, so its numbers were re-render churn, not animation. The second keys by **element identity**
(`WeakMap`), keeps only elements present in ≥8 of 11 frames over 800 ms, and separates:

- **transform/opacity changes** = animation;
- **position/size changes** = layout (data arriving).

| Route | persistent elements | transform/opacity changed | layout moved | CLS |
|---|---|---|---|---|
| `/dashboard` | 210 | **0** | 14 | 0.001 |
| `/session` | 264 | **0** | 21 | 0.001 |
| `/incoming-changes` | 108 | **0** | 0 | 0 |
| `/memory-queue` | 251 | **0** | 43 | 0.01 |
| `/collaborative-workspace` | 192 | **0** | 21 | 0 |

**With `prefers-reduced-motion: reduce` the numbers are identical** — there was nothing to suppress.

Instrumenting `Element.prototype.animate`, `animationstart` and `transitionrun` and then exercising the
surfaces:

| Action | Animation/transition events |
|---|---|
| load `/dashboard` | **none** |
| hover a metric card | **none** |
| open the command palette (Ctrl+K, confirmed visible) | **none** |
| load `/session` | `css:pulse` ×1, `transition:clip-path` ×3 |
| switch a session tab | no tabs exist to switch |
| scroll `/dashboard` through its whole height | **none** (`scrollHeight` 900 = viewport; the page does not scroll) |

`pulse` (2000 ms, infinite) is **absent under reduced motion** — the one component that had an animation
respects the preference. Everything else is inert.

## What this means, stated carefully

- **"All animations are correct" cannot be claimed, and the reason is worse than "untested": on the five
  authenticated surfaces reachable from the front door, almost no animation runs at all.** 42 files under
  `design/studio/src` import `motion`, GSAP or declare transitions; none of it fired on load, hover,
  dialog open or scroll on these routes.
- The possible explanations — the animated components live on auth/onboarding pages I did not drive,
  they are scroll-triggered on content that does not scroll, or they are not wired to these routes — were
  **not distinguished**. That is the next measurement, and it is cheap.
- Layout stability is genuinely good: CLS ≤ 0.01 on every route, and no console errors during any of the
  interaction runs.

## What this bundle does not prove

- **E.3 is untouched.** No product-started run was watched by a person. The e2e activates the extension;
  it starts no lane.
- **The two-desktop-client check is not closed.** What passed is two `pg` client objects with separate
  pools against one database — CP8.1's server half. Two *editors* converging is still unproven.
- The e2e asserts command registration and activation, not that a contributed view paints.
- No email was delivered (no key), S3b does not exist, and nothing was installed from a VSIX.
- Motion was measured on the front door only, in Chromium, at one viewport size.
