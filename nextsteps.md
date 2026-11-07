# Next steps — the roadmap, and what is actually done

**Written:** 2026-10-26 · **Re-audited:** 2026-10-27 (§6.38 of `progress.md`) · **Updated:**
2026-11-04, after the Windows slice's whole-branch review and its fix batch
(`docs/evidence/2026-11-03-b2-bridge-on-windows.md` §12) · **Previously:** 2026-11-03, after the
bridge learned to bind on Windows, and 2026-11-01, after the `ui/surface` lane merged into
`cp5.7-lane-manifest` (`docs/evidence/2026-11-01-lane-merge.md`) ·
**Baseline for the newest numbers:** `31e924ac`, measured on Windows/Node `v24.19.0` both with and
without `DATABASE_URL` · **Branch:**
`cp5.7-lane-manifest`; **`ui/surface` is merged into it at `fb85e2c2` — the two lanes are one
branch now** — and `e8.2-first-watched-run` is merged into `main` at `f51694cf` and pushed
**Companions:** `AGENTS.md` (the rules, and what not to do) · `progress.md` (how it was built, session
by session) · `docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md` (**the plan for what
comes next**) · `docs/evidence/` (one bundle per closed gate) ·
`docs/handoffs/2026-10-28-e8.2-midpoint.md` (**the first prompt for a new session**)

**Update — 2026-11-07.** `progress.md` §6.55 is committed and pushed (`71f3b824`). I9 now finishes the
browser front door (`ce570f5b`, committed; recording commit follows): **Incoming Changes** reads other
lanes' snapshots and offers only server-side Review; **Collaborative Workspace** reads lanes/plan/
presence/activity/members; **Dashboard** reads workspace/session/lane/activity/presence/member/snapshot
data; **Workspace creation** creates then selects the server-minted id. Studio is **221/221**, root
typecheck and Biome (440 files) are clean, the live stack check is **2/2**, and smoke-api is
**55 / 0 / 15**. I10 gives the snapshot transport a product caller (`0b998770`): **Publish Snapshot to
Git Remote** creates, pushes, then publishes the caller's lane snapshot; Incoming Changes fetches a
missing commit once from `codehaven.gitRemote` and retries the diff. I11 (`1e9dc3c8`) wires the view's
**Review** and **Apply** verbs to the real review route and the bridge merge + apply route. Desktop
extension is **489 pass / 1 skip**; the real bare-remote transport suite is **7/7**. Still unproven: a
browser/editor rendering these surfaces against a live API, a human running review/apply, a selected
Git host (S3b), and editor-hosted e2e. **CP5.6 is partly observed:** Codex `0.167.0` live probe **3/3**
(version, turn, resume, stop); Claude Code `2.1.238` **1/2** — version and stop pass, the normal turn
timed out, so Claude is **not observed**. The probes found and fixed two real defects: Codex's npm
platform binary was unresolved and Claude rejected `--permission-prompts`. §6.55 still holds for the
browser-activity layer: Session reads the real
workspace/session/lane/plan/event routes and paints **Browsing the web**; `browser_activity` is durable
through OpenCode, Codex, Claude and the fake provider, migration `0020`, the API DTO and Mission
Control. No real browser-use/Firecrawl run, no human viewing the badge, and no editor-hosted e2e have
happened on this machine.

**How to read this file.** Every checkbox below is one of three things, and the label says which:

- **[P] proven** — a command ran on this machine or in CI, and the result is recorded;
- **[W] written** — the code exists and typechecks, but nothing has executed it;
- **[ ] open** — it does not exist.

A box is only ticked as **[P]** when there is a command behind it. A status table is not evidence;
this repository has already been burned by one that claimed two phases complete while the tree did not
compile.

---

## 1. Where this stands, in one paragraph

The pieces are mostly built and the loop has never run. The backend is live-tested against a real
PostgreSQL 16 as a non-superuser, the bridge launches and stops real processes, the local index scans
and retrieves, the memory fabric is durable and reaches another client's agent-start package, and the
editor paints a context preview a person can trim. **As of 2026-10-28 the approval gate is real and the
server can be started** — `confirm` is a required parameter of the launch, the process port refuses to
start a child without a confirmed presentation, and `node apps/api/src/main.ts` migrates and listens.
What has never happened: **no agent has ever run through the product, no human has seen the UI, and two
desktop clients have never converged.** The one thing that moves the product is not more backend — it is
E8.2's producer composition (a real run's events reaching the accepted lane-event route) and the agent
launch that consumes a ready lane-start handoff.

| Measure | Value |
|---|---|
| **Working tree, 2026-11-07 (committed `71f3b824`, pushed)** | **Unit 2353 — 2218 pass / 1 fail / 134 skip** without DB; **2340 / 6 / 7** with DB; Studio **213/213**; Postgres lane-event live **10/10**; integration **61/62** (one Windows cleanup `EPERM`); typecheck and Biome (440 files) clean. The six DB failures are five `psql ENOENT` + one SIGTERM timing case. |
| Packages / apps | 7 / 5 (the new apps are `apps/bff` and `apps/web`) |
| API routes | **67** route cases over **55** distinct paths — both counts are in `apps/api/src/server.ts`, and they are two different things |
| Migrations | **18** (RLS on every tenant table) |
| Test files | **181** (169 in packages+apps, 12 in `tests/`) — `git ls-tree -r --name-only HEAD -- packages apps tests`, re-measured 2026-11-04 |
| Unit suite — **Windows, Node `v24.19.0`, no `DATABASE_URL`, measured 2026-11-05 at `f0563ebc`** | **2221 — 2098 pass, 1 fail, 0 cancelled, 122 skip** — the same single `agent-process` SIGKILL timing case as the 2026-11-04 row; **+34 tests / +34 pass** is I2 Task 1 (+14), Task 2 (+1), `apps/bff` (+7) and the audit batch's tests |
| Unit suite — **Windows, Node `v24.19.0`, `DATABASE_URL` set, measured 2026-11-05 at `f0563ebc`** | **2221 — 2209 pass, 6 fail, 0 cancelled, 6 skip** — the same six: 1 timing case and 5 `spawn psql ENOENT` |
| Integration — **Windows, measured 2026-11-05 at `f0563ebc`** | **62 — 62 pass, 0 fail, 0 skip** |
| **`design/studio` — the gate no root command reaches** | `npm run typecheck` exit **0**; `npm test` **178 — 178 pass, 0 fail** (21 files). Measured 2026-11-05 at `f0563ebc`. Root Biome excludes it (`biome.json:12`), `tsconfig.test.json:11` does not include it, and it runs vitest, not `node --test` — so a green root run says nothing about the front door's pages |
| Unit suite — **Windows, Node `v24.19.0`, no `DATABASE_URL`, measured 2026-11-04 at `31e924ac`** | **2187 — 2064 pass, 1 fail, 0 cancelled, 122 skip** — the documented 55 is down to the one `agent-process` SIGKILL timing case |
| Unit suite — **Windows, Node `v24.19.0`, `DATABASE_URL` set (the embedded `live-db.mjs`), measured 2026-11-04 at `31e924ac`** | **2187 — 2175 pass, 6 fail, 0 cancelled, 6 skip** — the 6 are 1 timing case and **5** `psql` `ENOENT` tests (`AGENTS.md` §8 counted 4; `packages/db/test/lane-events.test.ts:17` is the fifth) |
| Integration — **Windows, measured 2026-11-04 at `31e924ac`** | **62 — 62 pass, 0 fail, 0 skip**, both with and without `DATABASE_URL` (was 48/14; the 14 were the Unix socket) |
| The bridge on Windows | **it binds.** `node:net` refuses a Unix-socket path (`listen EACCES`), so `apps/local-agent-bridge/src/endpoint.ts` answers a named pipe on win32 and `…/bridge.sock` elsewhere. The **server** derives the address with `bridgeEndpoint` and publishes it in the session file; the extension's client connects to the published value (`client.ts`) — what the two processes share a call on is `bridgeSessionDirectoryPath`, the directory |
| Live provider probe — **Windows, 2026-11-04 at `9cc74206`** | **`opencode-bridge-live.ts` 1 — 1 pass (5.6 s): OpenCode launched by the real bridge over a named pipe, from a lane-start handoff, through the extension's client.** The handoff's cwd is an empty directory standing in for a worktree — the probe provisions none. `packages/agent-core/test/opencode-live.ts` (adapter path) was 2/2 on 2026-11-01. **Codex and Claude: no model call made** |
| Unit suite — **Windows, Node `v24.19.0`, no `DATABASE_URL`, measured 2026-11-01 at `fb85e2c2` (the merged tree)** | **2153 — 1985 pass, 55 fail, 0 cancelled, 113 skip** |
| Unit suite — **Windows, Node `v22.22.2`, no `DATABASE_URL`, measured 2026-10-31 at `f8ec0994` (S3a)** | **1937 — 1792 pass, 55 fail, 0 cancelled, 90 skip** |
| Unit suite — **Windows, Node `v24.19.0`, no `DATABASE_URL`, per directory, measured 2026-10-31 at `1a1a6b82`** | **1927 — 1783 pass, 54 fail, 0 cancelled, 90 skip** |
| Unit suite — **prior measurement, Windows, Node `v24.19.0`, per directory, 2026-10-31 at `3558b64e`** | **1922 — 1780 pass, 54 fail, 0 cancelled, 88 skip** |
| Unit suite — **prior baseline, Windows, Node `v24.19.0`, per directory, 2026-10-30** | **1860 — 1728 pass, 54 fail, 0 cancelled, 78 skip** |
| Unit suite — **prior baseline, Windows, Node `v22.22.2`, single glob, `2d646580`** | **1787 — 1659 pass, 51 fail, 0 cancelled, 77 skip** |
| The 54 failures (the two 2026-10-31 rows) | the 51 documented socket/POSIX failures **plus three new socket-dependent wire tests** for B.5 (`server.test.ts` ×2, `client.test.ts` ×1), which pass only on Linux |
| Unit suite — **Linux, no `DATABASE_URL`, branch `e8.2-first-watched-run`** | **1787 — 1710 pass, 0 fail, 77 skip** (2026-10-29, node `v26.7.0`); not re-run at this head |
| Unit suite — **Linux, `DATABASE_URL` set (Docker PostgreSQL 16)** | **1787 — 1785 pass, 1 fail, 1 skip** (2026-10-29), the failure being the known isolation one in `packages/db/test/migrations.test.ts`, which is **25/25 alone on a fresh database** (§3.2) |
| Integration — **Linux, `DATABASE_URL` set** | **60 — 60 pass** (2026-10-29) |
| Live adapters — **Windows, `DATABASE_URL` set** | **121 — 121 pass, 0 fail** (2026-10-28) |
| Live provider probe — **Windows, Node `v24.19.0`, 2026-11-01 at `69c4c0b1`** | **OpenCode 2.0.32: 2 — 2 pass, 0 fail** (`node --test packages/agent-core/test/opencode-live.ts`, 26.5 s). **Codex and Claude: no model call made.** The limits are in §2.1 |
| Integration — **Windows, 2026-11-01 at `fb85e2c2`** | 62 — 48 pass, 14 fail (the Unix socket) — superseded by the 2026-11-04 row above |
| Integration — **Linux CI** | 60 — 60 pass |
| Editor-hosted smoke tests | **4/4 pass under Xvfb in CI**, and **4/4 pass on Windows 11 on 2026-11-07** — the first local run. It needs `env -u ELECTRON_RUN_AS_NODE`: this shell sets that variable, which makes `Code.exe` start as Node and every test fail in ~1.2 s (`docs/evidence/2026-11-07-suites-on-this-machine.md`) |
| CI | **not re-run on this merge** — the last green run is `40262947619`, `40263288036`, on an earlier commit; **not a required check**. The branch merged into `main` at `f51694cf`; the wave after that is on `cp5.7-lane-manifest` and has not been pushed |
| ADRs / evidence bundles | 10 / **24** — `docs/evidence/2026-11-05-i2-surfaces-on-the-wire.md` is the newest; the previous row said 22 when the directory already held 23, which is what happens to a counted list nobody re-counts |
| MVP by scope | **~55%** — and **0% demonstrated end to end** |

**The unit-suite rows are the same command on different platforms, and that is the point.** Earlier
versions of this table printed one number without saying where it came from, which is how four
documents ended up disagreeing (§7.1 of `progress.md`). The 51 Windows failures of the `2d646580`
baseline row are the documented bridge/socket/POSIX class — the Unix domain socket answering
`EACCES`, POSIX modes, symlinks — and the same tests pass on Linux: 1659 + 51 = 1710. **0 cancelled** is this wave's change: the nine
`cancelled` were a `timer.unref()`ed deadline in `packages/agent-core/test/opencode.test.ts`, and
they were a pending promise, not a pass (§6.39).

---

## 2. ✅ What is complete

### 2.1 What is present — the built artifacts

**Packages**

- [P] `packages/contracts` — the wire-shape authority: zod schemas for identity, sessions, plan,
      activity, comments, presence, memory, memory events, coordination, agent capabilities, bridge
      frames, lane worktree metadata, Git worktree frames and durable lane events. 19 test files. Only
      runtime dependency is `zod`.
- [P] `packages/collaboration-domain` — the pure coordination engine: claims, handoffs, checkpoints,
      resource overlap, deterministic replay. 10 test files.
- [P] `packages/memory-core` — the memory domain, anchor freshness, the agent-start prompt package,
      MemPalace import/export, and `collectLocalWorkspaceState` (ADR-0007). 8 test files.
- [P] `packages/context-core` — memory selection and rendering, index hits in the manifest, the
      preview model, the local merge. 4 test files, 44 tests.
- [P] `packages/index-core` — bounded scan, closed ignore list, sha256, incremental re-index against
      Git HEAD, FTS5 retrieval with four explainable reasons, symbol scan, credential screen,
      disposable SQLite cache. 10 test files, 83 tests.
- [P] `packages/agent-core` — the frozen six-method `AgentAdapter`, the capability gate table, the
      deterministic fake provider covering the roadmap's ten scenarios, and the ACP/OpenCode adapter
      with its injected process port. 8 test files. **OpenCode ran live on the adapter path** —
      `node --test packages/agent-core/test/opencode-live.ts` → 2/2 (2026-11-01, `69c4c0b1`):
      OpenCode 2.0.32 completed a run through the bridge-owned ACP transport, and `session/cancel`
      returned `{ state: "cancelled", graceful: true }`. **The bridge path now runs live too** —
      `node --test apps/desktop-extension/test/opencode-bridge-live.ts` → 1/1 in 5.6 s (2026-11-04,
      `9cc74206`): the real bridge server on a named pipe, the real session file, the extension's real
      client, and the launch from a lane-start handoff whose cwd is an empty directory standing in for
      a worktree (`opencode-bridge-live.ts` provisions none, fabricates `baseCommit`, and stubs
      `fileExists`). The first of that
      entry's three limits — adapter path only, because the Unix-socket bind was refused on Windows —
      is **closed**. Two remain, and they are not platform limits: the **harness reaps the children,
      the product does not** — `opencode acp` does not exit on its own (a standalone child was still
      alive 985 s after spawn) and only the test harness kills it, so
      a production lane would still leak an `opencode.exe`; and **this is not E.3** — nobody has
      watched a run in a product surface.
- [P] `packages/db` — migrations and the SQL helpers. 4 test files; **5** of its tests spawn `psql`, which
      this machine does not have (CI runs them) — measured 2026-11-04 at `9cc74206`, unchanged at `31e924ac`: the four in
      `migrations.test.ts`/`policies.test.ts` plus `lane-events.test.ts:17`.

**Apps**

- [P] `apps/api` — **67 route cases over 55 distinct paths**, over PostgreSQL: identity (register, verify, sign-in, OTP, password reset,
      refresh, sign-out, `me`), workspaces, invitations (create/preview/accept/regenerate/revoke),
      members, repository identity, sessions, lanes, plan steps and dependencies, activity, SSE events,
      realtime tickets, comments, presence, memory (5 routes), agent-start, lane worktrees, and lane
      events (ingest and replay). 60 test files.
- [P] `apps/local-agent-bridge` — authenticated NDJSON IPC over a Unix socket, process launch/stop
      with cwd containment and a **closed environment allowlist**, Git status/identity/diff/worktree
      commands, recovery journaling, and interactive agent transport. 13 test files.
- [P] `apps/desktop-extension` — activation, **eight** commands (connect/disconnect bridge, sign in/out,
      Mission Control, context preview, context-exclusion toggle, lane start), status bar, collaboration
      view, sign-in and sign-out with `SecretStorage`, Mission Control over the real routes, the context
      preview, the checkout observer, per-workspace exclusions, the bridge manager, and the lane-start
      provisioning composition, and the bridge-backed agent transport. 28 test files.
- [P] `apps/bff` — the browser-side gateway: it proxies the API for the front door, holds the CSRF
      token a browser cannot forge, and federates GitHub sign-in through Supabase GoTrue (ADR-0010).
      3 test files, and it is a workspace package, so `pnpm test` runs them.
- [W] `apps/web` — the Vite SPA bundle the browser loads. It is **outside** the pnpm workspace
      (`!apps/web` in `pnpm-workspace.yaml`), so **no repository gate reaches it**.
- [W] `design/studio` — the front door's pages: they exist and their API calls are real — but **no
      person has validated what they render**, so this is *written*, not *proven*. Its vitest suite
      was green in the UI lane's own tree (81/81, `docs/superpowers/plans/2026-10-31-ui-all-surfaces.md`
      §10.6); **no run of its own `typecheck` script is recorded anywhere**, and there is no
      `design/studio/node_modules` on this machine to run it with. It is outside the pnpm workspace
      and excluded from the root Biome config (`!design/studio`), so **no repository gate reaches it**
      either.

**Decisions and evidence**

- [P] 10 ADRs (`docs/adr/`), each an irreversible choice with its rejected alternatives.
- [P] 22 evidence bundles (`docs/evidence/`), of which these are the ones that closed a gate: CP2
      exit, CP3 D6, CP3 exit, wave E memory persistence,
      wave F index, CP4 preview, CP5.5 adapter, CP5.7 lane surface, CP6.1–6.2 worktrees, E8.2 agent
      transport, E8.2 checkpoint 0 (the baseline a stranger can reproduce), E8.2 checkpoint A (the
      approval a person gave), and E8.2 checkpoint E (the surface — a bundle that records its gate
      as **NOT RUN**, and exists so the checkpoint cannot be mistaken for closed).
- [P] `docs/compatibility/opencode-acp.md` — what OpenCode 2.0.32 actually offers over ACP, flag by
      flag, with the frames that establish it.

### 2.2 What has been tested — and what proved it

| Suite | Command | Result |
|---|---|---|
| Types (sources) | `tsc --build` | [P] clean |
| Types (tests) | `tsc -p tsconfig.test.json` | [P] clean |
| Lint | `biome check --formatter-enabled=false .` | [P] clean, 405 files (2026-11-01, the merged tree's committed blobs) |
| Unit, no database | `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` | [P] **1787 — 1659 pass / 51 fail / 0 cancelled / 77 skip** on Windows (2026-10-30, `2d646580`); 1787 — 1710 / 0 / 77 on Linux (2026-10-29). The 51 are the socket class (§6.2 of `AGENTS.md`) |
| Unit, with database | the same, `DATABASE_URL=…` | [P] 1548 — 1506 / 41 / 1 *(2026-10-25; not re-run after CP5.4)* |
| Integration | `node --test "tests/integration/**/*.test.ts"` | [P] 60 — 60 / 0 |
| Editor-hosted | CI, xvfb | [P] 4 pass |
| Live adapters | `DATABASE_URL=… apps/api/test/adapters/*` | [P] 119 pass *(2026-10-25)* |
| Memory agent-start, live | `DATABASE_URL=… memory-agent-start-live.test.ts` | [P] 1 pass |
| Identity in the editor, live | `DATABASE_URL=… identity-editor-read-live.test.ts` | [P] 3 pass |
| CI | `.github/workflows/ci.yml` | [P] green ×2 |

**The 39 failures are one Windows limitation, not regressions.** The bridge binds a Unix socket and
asserts POSIX `0600`/`0700`; Windows refuses the bind with `EACCES`. 23 of the 39 are pre-existing;
2 are CP5.4's protocol tests hitting the same wall; the remainder are the extension's socket tests.
All pass on Linux. **They must never be weakened to make a Windows run green.**

### 2.3 What is connected — the wiring that exists

- [P] **Editor → API.** Device token in the `Authorization` header only; a client path is resolved
      against the configured origin and refused before the token attaches; an error body is never read.
- [P] **Editor → bridge.** NDJSON frames over a Unix socket, one handshake token from the bridge's
      `session.json`, unauthenticated until the handshake succeeds. Twelve commands, including the three
      Git worktree lifecycle calls and the three interactive agent transport calls.
- [P] **Bridge → OS.** Argument array, never a shell string; cwd resolved and `realpath`-checked
      inside an approved root; **the child's environment is declared by the launch and nothing is
      inherited**; SIGTERM, a deadline, then SIGKILL.
- [P] **API → PostgreSQL.** 15 migrations, `force row level security` on every tenant table, a
      transaction-local `set_config` cast through `nullif(…, '')`, policies per command.
- [P] **Memory fabric → agent-start route.** An approved memory on one server reaches another
      client's agent-start package (two servers, one database).
- [P] **Index → context preview.** The editor observes the checkout, searches the local index with the
      person's prompt, merges the server's package with local hits, paints them, and a person can take
      a row out. Excerpts reach the preview and never the manifest (ADR-0006).
- [P] **Review queue → API, and notifications → API.** `design/studio`'s queue reads
  `GET …/memory` and posts `POST …/memory/:id/decision`, and both notification surfaces read and ack —
  through `apps/bff`'s existing generic `/bff/api/*` → `/v1/*` proxy, which gained **no** route. Proven at
  the unit level both ends: the studio tests record the request each page makes against a stubbed
  `globalThis.fetch`, and seven bff boundary tests run against a real `node:http` server, including that a
  forwarded write carries the CSRF token a browser cannot forge. **What "proven" means here is narrow:** no
  browser has done this against a live API, so it is wiring, not an integrated path — see §2.4.
- [P] **A decision → the outbox → the drain.** `settle` now enqueues the activity row the notification
  consumer claims, so approving a proposal is not only a log line (`apps/api/src/collaboration-memory.ts`).
- [P] **Contributed view → API read.** `codehaven.incomingChanges` and `codehaven.openIncomingChanges`
  exist in the manifest, `session/incoming-changes-read.ts` reads the CP6.9 snapshot and journal state
  through the shell's client, and sign-out clears the painted rows. **The editor-hosted suite now runs on
  this machine (4/4, 2026-11-07)** and proves activation, the four commands and the three workspace shapes —
  it still does **not** open the contributed view, so "an editor painted the panel" remains unproven.
- [P] **Coordination engine → extension model.** `apps/desktop-extension/src/coordination/model.ts`
      presents the engine's state. No lane UI consumes it yet.
- [P] **Adapter contract → fake provider.** Every denied capability is refused, never simulated.

### 2.4 What is integrated — paths that actually run end to end

- [P] **Sign in → read another client's session.** `activateShell` + the real client + the real reader
      against the real API: the session another client created is the one this editor names; a removed
      participant paints `revoked`; a revoked credential signs the editor out and clears the keychain.
      3 live tests.
- [P] **Two servers, one database.** A session created by one process is read by the other; a plan
      conflict carries the winning row; an event appended by one process reaches a stream held by the
      other; a removed member's socket closes.
- [P] **Bridge round trip.** Client → socket → handshake → launch → stop, including a
      shell-metacharacter argument that arrives as one literal argument, and a child that ignores
      SIGTERM and is killed at the deadline. *Both are CI evidence: they need the Unix socket, and the
      SIGTERM half cannot pass on Windows at all — there is no `SIGTERM` to ignore there.*
- [P] **Coordination, two lanes.** The protocol gate, the acceptance run and deterministic replay, in
      `tests/integration/coordination/`.
- [P] **Memory + coordination, deterministic replay.** Three integration files in
      `tests/integration/memory-coordination/`.
- [P] **No source on the wire.** A request-recording test proves no repository source crosses the wire
      during context assembly.

---

## 3. ⬜ What is left

### 3.1 Left to build

**CP5.5 — the OpenCode adapter** (semantic adapter and provider-through-bridge smoke proven; product loop remains open)
- [P] `detect` — resolve the real binary (`%APPDATA%/npm/node_modules/@opencode/cli/bin/opencode.exe`;
      `spawn("opencode")` is `ENOENT`, and Windows cannot spawn a `.cmd` without a shell)
- [P] `start` — `opencode acp` + `initialize` + `session/new` over the injected process port
- [P] event mapping — ACP's six observed `session_update` kinds → the normalized seven; **drop
      `agent_thought_chunk` entirely** (it is a provider transcript, ADR-0006)
- [ ] `send` — text, and approval **only if** a configuration makes OpenCode ask (it did not)
- [P] `stop` — `session/cancel` is a notification; the pending prompt settles with
      `stopReason:"cancelled"` and the adapter reports `graceful: true` (live probe on 2.1.3,
      2026-10-27, `docs/compatibility/opencode-acp.md` §5; the deterministic cancel-path tests in
      `packages/agent-core/test/opencode.test.ts` cover the deadline and the ungraceful fallback)
- [P] `resume` — `session/load`, proven through the injected adapter transport
- [P] disconnect handling — a lost ACP connection emits an error without falsely claiming completion
- [P] the manifest — `structuredEvents` true, `resume` true, `modelSelection` true,
      **`approvals` false**, **`cancellation` true**. The flag was the one contradiction in this
      file: it said "unproven" here while the code said true and the CP5.5 bundle said "disabled".
      Resolved from the passing live cancel probe above, not from a preference; the CP5.5 bundle
      carries a dated correction. `approvals` stays false because OpenCode never asked — that is an
      open decision (progress.md §10, decision 8), not a bug
- [W] real OpenCode through the bridge (v2.0.32 first, v2.1.3 on the 2026-10-27 re-run) — explicit
      `process.launch`, ACP request/response, normalized events, transcript exclusion and
      cross-process resume all observed; **the completion itself was intermittent** (1 pass, then 2
      fails under the product environment, and the pre-existing live test failed too). The transport
      carries ACP; the provider's completion is unexplained

**CP5.6 — Codex and Claude adapters** with disclosed matrices (written and tested; **no provider run
observed**, and neither is selected by the product yet)
- [W] **Codex** — `packages/agent-core/src/codex.ts`: `codex exec --json` JSONL → the normalized
      seven; `detect` runs `codex --version` through the process port; `start` is an argument array
      (`exec --json -s workspace-write -C <cwd> -- <instructions>`), `resume` addresses the stored
      thread id and sets the sandbox through a config override (`exec resume` has no `-s`); `send`
      refuses both kinds; `stop` terminates the process and says what that means. Event shapes are
      **documented** (tag `rust-v0.163.0`, developers.openai.com), not observed
- [P] **the measured fact that shaped both adapters** — the bridge's interactive transport keeps the
      agent's stdin as an open pipe (ACP needs it), and `codex exec` **waits for that pipe's EOF**
      before it does anything (`Reading additional input from stdin...`, held for the full 15 s of a
      test pipe on 2026-10-29); `claude -p` waits **3 s**, then proceeds. The port now has `endInput`
      (bridge command `agent.endInput`, closed allowlist), both adapters close stdin right after
      launch, and the bridge proves the child sees EOF
- [W] **Claude Code** — `packages/agent-core/src/claude.ts`: `--print --output-format stream-json
      --verbose --permission-mode acceptEdits --permission-prompts none`, prompt positional; only a
      `result` envelope produces a finish (success or failure), a stream that ends without one is a
      crash; the session id from `system/init` feeds `--resume`; `send` refuses
- [P] **shared framing** — `packages/agent-core/src/ndjson.ts`: chunk-boundary-safe JSONL, bounded at
      256 KiB, blank lines skipped, a non-JSON line refused without echoing it; 7 tests
- [P] adapters exported from `@codehaven/agent-core` beside OpenCode and the fake
- [ ] **not observed, by design** — no `codex exec` and no `claude -p` model call was made from this
      tree, so every matrix row is "documented" or "observed from `--help`/source", never "a real run
      produced this". `packages/agent-core/test/codex-live.ts` and `claude-live.ts` are the probes a
      person runs deliberately (off the default glob, and they spend tokens)
- [ ] **not selected** — the extension still starts OpenCode for every lane; choosing a provider from
      the lane's declaration is CP5.7's surface, and **the declaration now follows the adapter** (§6.42)
- [ ] `localOnly` still cannot express "the process runs here" vs "no repository content leaves this
      machine" (`AGENTS.md` §9)

**CP5.7 — the lane surface**
- [P] a lane list with state, the agent's status and its next action
- [P] **the lane's declaration comes from the adapter that runs it** — `UNWIRED_LANE_PROVIDER` is
      deleted; `runLane` builds the port, builds the adapter, asks `adapter.capabilities()`, and joins
      under `adapter.providerId` with that manifest (§6.42 of `progress.md`). A regression test pins the
      join body to a fake `codex` adapter's own manifest and asserts it was asked before the join
- [P] **a provider can be selected** — `codehaven.provider` (enum `opencode` / `codex` / `claude-code`,
      default `opencode`) picks the factory from `session/providers.ts`. This is the Codex and Claude
      adapters' first production call site
- [P] **the provider is detected before the join** — `runLane` asks `adapter.detect()` before
      `startLane` joins, so no lane and no worktree is created for a provider this machine cannot run
      (§6.43). A throwing `detect()` is refused as "could not be checked" rather than "not installed".
      The regression test asserts the join port was never called
- [W] **the approval display** — `ShellHost.confirmLaunch` exists and is implemented as a modal that
      names the exact command (`vscode-host.ts:432-444`), and the gate at the process port cannot be
      skipped (A.1, A.2). **Nothing in production reaches it yet** — that is B.2 — and the bridge client
      still writes `approvedBy: "user"` itself, so the contract cannot yet tell a human approval from an
      extension's claim. `presentLaunchApproval` remains imported only by its test; the production
      presentation is built in `launch-gate.ts`
- [ ] the memory review queue (T9)
- [P] an interrupted-run surface in the pure Mission Control presentation model

**CP5.8 — transcripts, local only**
- [ ] keep a provider transcript on this machine, or explicitly never keep one

**CP6 — Git worktrees, snapshots, apply** (CP6.1 and CP6.2 metadata/provisioning seam proven; later slices open)
- [P] CP6.1 the worktree lifecycle (create, list, remove) — **and the Windows defect that made it answer
      `not_found` is fixed** (`#findWorktree` compared `path.resolve()`'s form against git's raw `C:/…`;
      one normalisation in `parsePorcelain`, §6.39)
- [P] CP6.2 metadata persistence, the bridge-local provisioning seam, and its first production caller
      (the `codehaven.startLane` command: join, create, verify, attach); agent launch from the ready
      handoff is E8.2 task B.2
- [P] **CP6.3's contract, and the first thing that ever created a snapshot** — B.0 adds the snapshot
      and apply payload/result pairs, additive throughout, with `authorId`/`deviceId` in the payload
      because the bridge has no identity of its own. B.1 writes `refs/cosession/<session>/<lane>/
      <snapshotId>`, create-only via `update-ref` with the zero old-value, verifying `baseCommit` with
      `merge-base --is-ancestor` rather than trusting it — a caller who read `list()` passes the
      worktree's current head. `--no-verify` and a fixed identity are deliberate: a commit hook is
      workspace code. **Five tests; nothing published, nothing applied** (§6.43)
- [P] **CP6.4 diff is commit-to-commit when asked** — `diffLane` in `commands/git.ts` takes an optional
      `headCommit`; the cwd is the repository root and the diff is `base..head`, so a snapshot can be
      diffed after its worktree is removed. The two `git diff` invocations stay one implementation.
      Added to `git.diff` without a new command.
- [P] **CP6.5 apply is a three-way merge that commits nothing** — `commands/apply.ts`: the source
      worktree may be absent, the target must exist; both ancestry checks run before a merge; a
      conflicted merge leaves markers and `MERGE_HEAD` and returns `{resultCode:"conflicted",
      conflictedPaths}`. **Five tests; the reviewer scenario passes 14/14**
      (`docs/evidence/2026-10-30-cp6.3-6.6-git-loop.md`)
- [P] **CP6.6 recovery is a journal record, not an undo** — `findApply` filters the existing record
      directory; an apply writes its record **before** `merge --no-commit` and removes it only on a
      clean result. A record that survives means "this target is mid-merge for this snapshot". The
      `conflicted` result code does not exist in `gitResultCodeSchema`, so the record says
      `recovery_required`; that deviation is documented at the call site and in the bundle. **Four
      tests, one POSIX-only skip on Windows**
- [P] **CP6.5/6.6 have bridge commands** — `git.snapshot.create` and `git.apply` in the server switch,
      `createSnapshot` / `applySnapshot` on the client, with a conflict returned as a result rather
      than an error envelope. **Written and typechecked; the three wire tests fail on Windows at
      `listen EACCES` and are unproven on this platform — CI/Linux is the arbiter**
- [P] **CP6.7–6.9 the server learns a snapshot** — four routes under
      `…/sessions/:sessionId/lanes/:laneId/snapshots` (publish `201`, list `200`, review/apply `200`,
      conflicts `409` with `details.reason`, no group `501`); the composition root passes the shared
      Postgres ports; the adapter's publish/dedupe/id-reuse/review/apply transitions are **live-proven
      on PostgreSQL 16 (12/12)**; and a target left mid-merge answers `recovery_required`, which the
      bridge now maps to `409` instead of `internal`. The final review's fix round made the record
      honest (read only while `MERGE_HEAD` is on disk, so an abandoned conflict is stale and cleared),
      scoped `review` to its session on both adapters, and forbade apply evidence on a `published`
      row. Gate: `scripts/cp6-gate.mjs` **14/14** at `1a1a6b82`; evidence
      `docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md`. **Not proven:** a second machine
      exchanging source (no Git host), a display for a published snapshot, concurrent publishers, a
      raw cross-tenant RLS read, and two simultaneous applies into one target (per-connection
      serialization only). What that entry listed as unproven about the socket — the bridge binding on
      Windows — **is proven as of 2026-11-04** (`docs/evidence/2026-11-03-b2-bridge-on-windows.md`);
      Linux remains the arbiter for everything else. The
      CP6.9 incoming-changes **editor view** landed 2026-11-05 (`231bed48`) — contributed, reading, and
      cleared on sign-out; no editor has loaded it yet, and the studio page is still a labelled mock. See
      §3.3.

**CP7 — collaboration surface**
- [W] the memory review-queue UI — wired to the real routes 2026-11-05 (`f028639a`); what is and is not
      proven is in §3.3 "Memory proposals ↔ review queue"
- [P] CP7.5 the outbox consumer — **installed, and the queue has a producer.** `for update skip locked`
      is in `postgres-activity.ts` (the `claimPending` lease, migration 0018's `claimed_until`), and
      `POST …/memory` is what fills the queue: without it the consumer drained nothing (decision 15 is
      closed, not deferred). Proven live under a role with neither `rolsuper` nor `rolbypassrls`, plus
      a lock-holder that shows a held row is skipped rather than waited for —
      `docs/evidence/2026-10-31-s6-outbox-drain.md`
- [P] notifications — **the data half; nothing paints one.** `memory.proposed` projects to the owners
      who must approve it, one row per recipient, deduplicated on `(recipient, event)`; the list drains
      on read and a row is visible only to its recipient. `memory.approved` notifies nobody, and no
      surface reads these rows yet

**E8.2 — the loop** (18 of the 19 plan tasks landed; **E.3 is the only one open, and it is manual** —
see `progress.md` §6.40)
- [P] an interactive provider transport over the bridge — `agent.launch` / `agent.write` /
      `agent.stop`, pushed stdout and one exit frame, a bridge-backed process port, and a
      launch-from-handoff composition — deterministic tests pass; a real provider's *completion* was
      intermittent on 2026-10-27 and is **not** claimed green (`2026-10-27-e8.2-agent-transport.md`)
- [P] **an approval a person actually gave** — `ShellHost.confirmLaunch` is a modal naming the exact
      `executable`, each argv entry and the `cwd`; `isApprovedChoice` decides, with a test on both
      branches; `createConfirmedProcessPort` refuses to start a child without a confirmed presentation;
      the presentation is frozen and the port gets a fresh copy (A.1, A.2)
- [P] **"launch without asking" does not typecheck** — `confirm` is a **required** parameter of
      `launchLaneAgent` (B.1). This is checkpoint A's third clause, and it is now structural
- [P] **a server a person can start** — `apps/api/src/main.ts` (`startApi`), `apps/api/src/migrate.ts`,
      and `scripts.start`; migrates before `listen`, refuses a missing/empty/behind schema, binds
      `127.0.0.1`, treats a blank realtime secret as absent (D.0, D.1)
- [P] **`launchLaneAgent` has a production caller** — `codehaven.startLane` refuses without a preview
      for that exact lane, then joins, provisions, attaches, launches behind the approval gate, and
      shows the sentence that says the agent is running (`lane-run.ts`, B.2). The instructions are the
      package the preview produced, so "the agent is told what you reviewed" holds by construction
      rather than by two fetches agreeing. Tested with a fake adapter: **no real provider has been
      started through it** — that is E.3
- [P] **a producer** — the run owns its stream, mints the branded `runId` itself (ADR-0009 §4), and
      posts each envelope in order, awaiting it, stopping at the first refusal (`lane-run.ts`, C.1–C.3)
- [P] **a development seed** — `seedDevelopment` creates a verified account, a workspace, a membership,
      a repository link and an open session through the services the routes already serve, reads the
      verification code out of the recording email port in-process, and refuses in production before
      writing anything (D.3). It takes the operator's `HEAD` as `baseCommit`, because the bridge
      resolves that commit before a lane can provision
- [P] **durable lane events have a Postgres caller** — `laneEvents` is in `PostgresPorts`, `main.ts`
      wires the route's four ports from the same instances, and a live test reads an appended event
      back through a second pool (D.2)
- [P] **four endings stay four rows** — completed, failed, provider-cancelled and bridge-terminated
      each name their own next action (E.1)
- [P] **the read side exists** — `readLaneEvents` parses the replay page through the contract and the
      wire projects one lane's latest event to `type`, `agentState`, `occurredAt`, `laneSequence` (E.2)
- [P] **nothing fetches a replay yet** — corrected: the reader now fetches each lane's replay after the
      lanes read (ids are only known then), one GET per lane at the route's own limit, into the wire's
      `laneEvents`. A 404 is an absent replay and the row keeps its other facts; any other failure fails
      the read, as the sibling reads do. Proven against fake routes
- [P] **`/v1/auth/sign-in` answers `501` on a real server** — corrected: `main.ts` composes
      `accountPorts` from the same three credential stores the routes use, keyed by
      `CODEHAVEN_AUTH_HMAC_KEY` (blank = absent, so the routes keep answering `501`; under 32 characters
      refused without echoing it; a recorder delivery port in production refused rather than shipping a
      code into an array). **Proven against a real server**: `200` with a session, `401` for a wrong
      password, then `/v1/workspaces` `200` at role `owner`
- [P] **the seeded session had no lane** — so neither the preview nor the start could proceed
      (`startLane` names the lane the session list showed it). The seed now joins one through the same
      service the route calls, and a re-join by the claim's own actor is the same claim rather than a
      conflict — without that, every lane a person could see was impossible to start. **Proven over
      HTTP**: one lane `idle`/`active` and a `200` caught-up empty replay page
- [P] **a final whole-branch review** of `cc59006c..HEAD` — `review-whole-branch.md`: 0 blockers,
      0 majors, 4 minors, 5 nits
- [P] the checkpoint A evidence bundle (`docs/evidence/2026-10-28-e8.2a-approval.md`) — all three
      clauses hold, and the bundle states that the dialog has been exercised only through the host seam
- [ ] the first run a person can watch (E.3 — **manual; no agent can close it**, and it is now gated on
      E.2b and the `accountPorts` gap above)

**CP8 — hardening, packaging, beta** (0%)
- [ ] packaging, signing, update
- [ ] CP8.1 the two-desktop-client check
- [ ] CP8.8 the security pass

**Carried defects and debts**
- [ ] the `localOnly: z.literal(true)` contradiction — OpenCode with a hosted model sends the prompt,
      and the code in it, off this machine; the contract cannot say which meaning it intends
- [ ] memory drift/freshness against a real checkout (waits on CP4's index being wired to it)
- [ ] **the six deferred minors** from E8.2's first wave — `withLiveHandle` has no upper bound, two
      stale aliases in `worktree.ts`, the approval presentation built in two places, the `"Run"` label
      duplicated, and `env` forwarded by reference. Listed in
      `docs/handoffs/2026-10-28-e8.2-midpoint.md` §5
- [ ] **a final whole-branch review** of `e8.2-first-watched-run` — never run

### 3.2 Left to test

- [ ] **A human seeing the UI.** Screenshots now exist, but a machine took them: on 2026-11-07 an agent
      drove the real front door in Chromium through sign-in and eight surfaces
      (`docs/evidence/2026-11-07-first-front-door-render.md`, images beside it). That found three defects
      and fixed two — and it is still a machine looking. No person has yet said the editor or the front
      door looks right.
- [ ] **Two desktop clients converging** (CP8.1). The client half is proven; the second client is not.
- [P] **A real provider through the bridge.** OpenCode (v2.0.32, then v2.1.3 on the 2026-10-27 re-run)
      has completed the explicit live ACP test through `process.launch`. **On 2026-11-04 the same
      provider ran through the bridge protocol itself** — real server, named pipe, session file, the
      extension's client, a lane-start handoff into a directory standing in for a worktree — 1/1 in
      5.6 s (`apps/desktop-extension/test/opencode-bridge-live.ts` at `9cc74206`). Product composition can now
      start a lane through the real adapter (B.2), and has not yet run one to completion: the sentence
      that must exist is a provisioned worktree and a lane row fed by its events.
- [ ] **A real agent run end to end** — person → lane → agent → events → review.
- [P] **`cancellation`** — resolved from a live probe: `session/cancel` settled the pending prompt with
      `stopReason:"cancelled"` and the adapter reported `graceful: true`. Disconnect recovery over ACP
      is still untested beyond the deterministic fake.
- [ ] **Approvals** — whether any configuration makes OpenCode ask for permission.
- [P] **The `psql`-gated `packages/db` tests** — 25/25 on 2026-10-28 on Linux, where `psql` exists. They
      are **not isolation-safe**: `migrations.test.ts:438` asserts `applied.length >= 2` against the
      shared `DATABASE_URL`, so it passes alone and fails whenever another live file has already
      migrated that database. Run it separately, or give it its own schema; do not weaken the assertion.
- [ ] **CP6's apply and conflict recovery** — the part the roadmap says must not be improvised.
- [P] **The unit suite with `DATABASE_URL`** — 1735 — 1734 pass, 0 fail, 1 skip on 2026-10-28
      (Linux, Docker PostgreSQL 16.15), with `packages/db/test/migrations.test.ts` run on its own for the
      reason above. `scripts/live-db.mjs` runs on this machine now (embedded PostgreSQL on
      127.0.0.1:55432, role `codehaven`, db `codehaven_test`); the `initdb`/ICU limitation it hit in
      2026-10-28 is not the state of the box.
- [P] **A Windows story for the bridge** — recorded, and it is "Windows is supported". The bridge
      binds a named pipe where `node:net` refuses a Unix path, the server derives that address and
      publishes it in the session file the client reads, the privacy assertions are made the way each
      platform actually carries them, and the session directory default moved to the root this machine
      restricts to this user. Measured 2026-11-04 at `31e924ac`: the documented **55 local failures
      are retired — 1 remains**, the `agent-process.test.ts:140` SIGKILL timing case `AGENTS.md`
      already calls a count that moves by one. The bridge directory's skips are now **6**, each naming
      its platform property: 3 signal-class (no deliverable or ignorable `SIGTERM`), 1 clean-close
      unlink (a pipe has no socket file), 1 foreign-owner refusal (no `process.getuid`), 1 POSIX
      address shape (a pipe is not a file to compare against). The whole-branch review's fix batch
      converted the one pre-existing skip that had become expressible
      (`apply-recovery.test.ts`'s journal privacy) into a real Windows assertion. Bundle:
      `docs/evidence/2026-11-03-b2-bridge-on-windows.md` §12. **What is *not* the story:** a pipe
      carries no POSIX mode, so the token's privacy rests on the directory's **inherited** security
      descriptor and the token's secrecy — production sets and verifies no descriptor of its own, so an
      explicit `--session-dir` outside the restricted root is accepted unchecked; a local process that
      can read the session file can still speak to the bridge, as on POSIX; the pipe's own Windows
      ACL was never measured; and two suites still write a live session file under `%TEMP%` —
      `apps/desktop-extension/test/bridge-client/client.test.ts:34` and the live probe's
      `opencode-bridge-live.ts:44` (the bridge's own suites moved every token-holding base to the private
      root; bundle §10).

### 3.3 Left to integrate

- [W] **Adapter ↔ bridge transport.** The provider-neutral process port, bridge-owned interactive
      implementation, and real OpenCode smoke exist; product composition still does not launch an adapter.
- [W] **Adapter events ↔ API.** ADR-0009's dedicated durable lane-event route exists and is tested:
      migration `0015_lane_events`, the service, the `lane-events` routes, the memory adapter, and now
      the Postgres adapter against a live database. A run posts its envelopes to it, in order, once
      (C.1–C.3), and the surface now fetches each lane's replay and paints the latest event (E.2b).
- [ ] **Coordination engine ↔ lane UI.** The model exists; no surface reads it. **Deferred with a
      ruling, 2026-11-05:** closing it is not a wire. `src/coordination/model.ts` has no production
      importer, and giving it one needs new persisted claim/handoff/checkpoint state, a migration, RLS on
      it, and a new authorized route — a slice that touches tenant data, not an integration of code that
      already exists. `docs/superpowers/plans/2026-11-05-i2-surfaces-on-the-wire.md` says the same and
      did not attempt it.
- [W] **Memory proposals ↔ review queue.** **Wired and unit-tested 2026-11-05** (I2 Task 3,
      `f028639a`). `design/studio/src/pages/MemoryQueue.tsx` no longer holds a hardcoded `PROPOSALS`
      array: it reads `GET …/memory` through `lib/api.ts`, and Approve/Reject/Archive posts
      `POST …/memory/:id/decision` and paints the status the **server** returns (`decideRow`,
      `settleInto`), not the one clicked. `account/Notifications.tsx` and
      `ui/NotificationsPopover.tsx` read `GET …/notifications` and ack through
      `POST …/notifications/:id/read` (`lib/notifications.ts`). The four routes ride `apps/bff`'s
      existing generic `/bff/api/*` → `/v1/*` proxy — **`apps/bff/src` gained no line** — and
      `apps/bff/test/server.test.ts` adds seven boundary tests, including that a forwarded write carries
      the CSRF token the browser cannot forge. Task 2 (`4cbf22ee`) closed the other half of the loop:
      a decision now enqueues on the durable outbox, so the drain has the notification, not only the
      log. **What this does not prove:** no browser has done this against a live API. The studio tests
      stub `globalThis.fetch` and assert the request each page makes; the bff tests prove the proxy and
      the gate over real HTTP. `MemoryQueue.tsx` is ~464 lines with a separable `ProposalRow` (parked
      Minor).
- [P] **Worktree ↔ lane.** CP6.2 metadata persistence, a no-fallback provisioning seam, and the
      `codehaven.startLane` command that joins, provisions, attaches, then launches through the lane's
      own bridge behind the approval gate. Tested with a fake adapter; no real provider has completed
      a run through it (E.3).
- [P] **The realtime stream ↔ the lane surface.** The plan's own claim that this was "a client" was
      false: the stream emitted activity events only, and a lane append does not write one
      (ADR-0009 §1), so no client could ever have moved a lane row. The **server** half now exists —
      `changedAfter` as a notification read inside the same `inWorkspace` scope as `replay`, a
      five-second overlapping watermark, `event: lane` and `ready.lanes`, and a ticket route that
      prefers `Authorization: Bearer` over `?ticket=`. The **client** half exists too:
      `session/lane-stream.ts` (fetch + `ReadableStream`, no `EventSource`) mints a ticket before every
      connect, treats `501` as `unsupported`, buffers partial frames, aborts an idle connection and
      reconnects with the activity cursor; the shell starts it and `applyLaneChange` moves one row
      without a second read. **The gate as Task 6 specified it now exists** —
      `apps/desktop-extension/test/lane-stream-gate.test.ts`, 7/7 on Windows over a real
      `node:http` server and the real `createApiClient`, including the credential-never-in-URL proof
      (`docs/evidence/2026-10-30-cp7-realtime-stream.md` §9). **The Postgres `changedAfter` read now has
      live tests** — `apps/api/test/adapters/postgres-lane-events-live.test.ts` runs the real query for
      the announcement payload, the exclusive microsecond boundary, the ordering, and cross-workspace
      refusal (`9cc74206`); they need `DATABASE_URL` and passed in the 2026-11-05 run below §1
- [ ] **Incoming changes ↔ the editor view.** **Wired 2026-11-05** (I2 Task 1, `231bed48`). The
      extension contributes the view `codehaven.incomingChanges` and the command
      `codehaven.openIncomingChanges`; `session/incoming-changes-read.ts` reads the CP6.9 snapshot and
      journal state through the shell's API client, `activate.ts` paints it, and signing out clears the
      view to a named signed-out state instead of leaving a peer's rows on screen. 14 new extension
      tests plus a manifest test pin the contribution. **What this does not prove:** no editor has
      actually loaded the view — `tests/e2e/extension-shell/smoke.test.ts` needs
      `@vscode/test-electron`, no editor build is cached on this machine, so it did not run here; CI
      under Xvfb remains the authority for those 4 tests. The **studio** page
      `design/studio/src/pages/IncomingChanges.tsx` now reads snapshot metadata from other lanes and
      offers the server-side Review action; its fabricated diff/conflict sides are deleted. Apply and
      resolve stay editor/bridge operations and are explained, not simulated. What remains unproven is
      a browser driving the page against a live API (I9, `ce570f5b`).
- [ ] **Index ↔ memory drift.** The freshness resolver has an input it does not yet receive. **Deferred
      with a ruling, 2026-11-05:** the missing input is `symbolHashes`, and the index writes every symbol
      row with its *file's* hash — there is no per-symbol digest to pass. Passing the file hash would
      make symbol anchors read `stale` instead of `unresolvable`, which is the worse of the two lies, and
      nothing in production writes a `kind: "symbol"` anchor today. This needs the index to compute and
      store a per-symbol hash, not a wire.

---

## 4. The order, and why

**The current order is checkpoint-based and lives in
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`** — five checkpoints with gates,
written after the 2026-10-27 audit found that the wave below landed *code* without landing a *caller*.
The wave table is kept because it is still the roadmap; what changed is that E8.2 is now decomposed
into the four seams that actually block it.

| Wave | Slices | Why this order | Gate |
|---|---|---|---|
| **1** | **CP5.5** ∥ CP5.7 ∥ CP6.1–6.2 | a real provider, a surface, a worktree — they share no files | **landed, with four seams unplugged (§6.38)** |
| **2** | **E8.2** — checkpoint A (approval) ∥ D (a server) → B (launch) → C (producer) → E (surface) | **this is the loop**, and it is blocked by composition, not by features | **18/19 tasks landed**; **E.3 open and manual**, and nothing else blocks it: the replay, `accountPorts` and the seed's lane are landed and proven over HTTP (§6.40) |
| **3** | CP5.6 ∥ CP6.3–6.9 | more providers, and the Git loop | **CP6.3–6.9 landed; the reviewer scenario passes 14/14 and the live adapter 12/12**; CP5.6's gate is still a live probe, not a test; CP6.9's editor view **landed 2026-11-05** (`231bed48`) and no editor has loaded it here |
| **4** | CP7 | the collaboration loop, on real lanes and real Git | **the lane stream is client-complete and its gate is 7/7**; **the outbox consumer is installed and the queue has a producer, and notifications have their data half** (`2026-10-31-s6-outbox-drain.md`); the review-queue **UI** now reads and answers those routes (`f028639a`), and a decision enqueues on the outbox (`4cbf22ee`) — no browser has done it against a live API |
| **5** | CP8 | hardening, two clients, release | a stranger can install it |

**The first five things to do next — as of 2026-11-07, in this order**

1. **E.3 — the first watched run.** A person, a display, an agent started by the product, an event
   arriving on a lane row. **Manual; no agent can close it, and it must never be ticked on an agent's
   report.** Everything it needs is landed and proven over HTTP: sign-in, the workspace at role
   `owner`, the open session, one lane, and a replay page. The runbook is
   `docs/evidence/2026-10-28-e8.2e-surface.md`.
2. ~~**A real browser-harness observation.**~~ **Observed 2026-11-07.**
   `node --test packages/agent-core/test/browser-live.ts` runs Codex `0.167.0` with **Playwright MCP
   `0.0.84`** as its declared MCP server; a real harness call lights `browser_activity(started)` →
   `(finished)` once per tool call and the run completes (1/1, 21.7 s). Firecrawl and browser-use were
   still not exercised, and the surface painted a *replayed* row rather than a live one — the bundle is
   `docs/evidence/2026-11-07-browser-activity-live.md`.
3. **CP5.6 — the Claude probe is diagnosed, and still not observed.** Codex **3/3**. Claude **1/2**: the
   180 s timeout was not a flag and not a hang — the machine's Claude Code is pointed at a local gateway
   (`ANTHROPIC_BASE_URL=http://localhost:8082`, `apiKeySource: "none"`), and with that gateway running
   every route answers an upstream `503`/`401`/`400` in ~43 s. The adapter mapped those retries to
   `status_changed` so a stalled run is no longer silent. **Do not mark Claude observed until a turn
   completes.** `docs/evidence/2026-11-07-cp56-claude-diagnosis.md`.
4. **S3b — one selected Git host adapter.** The bare-remote transport now has a product caller: I10's
   publish command creates → pushes → publishes, and Incoming Changes fetches a missing commit before
   its diff. What is still missing is a **host choice** (GitHub/GitLab) with host auth, branch
   protection and host-specific lease behaviour. The 2026-11-07 audit found this blocked on a human
   choice and credential flow, not on a missing transport; do not implement host endpoints by guessing.
5. **Email is still not closable here; packaging is half closed.** No email-provider key is present, so
   no real delivery is observed (the Resend port's request shape *is* covered by a unit test with an
   injected `fetch`). Packaging: `apps/desktop-extension/.vscodeignore` now ships exactly
   `package.json` + `dist/extension.cjs`, and `vsce 4.1.0` (resolved outside the workspace) produces a
   195 KB VSIX whose contents were verified without vsce — `docs/evidence/2026-11-07-cp8-vsix-packaging.md`.
   **Still open:** no Marketplace credential, `private: true`/`UNLICENSED`, nothing signed, nothing
   installed into an editor, no release decision, no two-client check. The CP8.8 audit found no new
   route/auth defect, but the documented Windows session-directory ACL limitation (an explicit
   `--session-dir` outside the restricted root is accepted unchecked) remains.

Done already, so do not re-plan it: checkpoint 0 (a live database in one command, `tsc --build --force`,
every number with its platform), the incoming-changes **Review/Apply** handlers (I11, `1e9dc3c8`), the approval gate at the process port (A.1, A.2, B.1), the API
composition root and the schema path (D.0, D.1), CP5.5's honesty lane (X.1, X.2), the whole-branch
review and the checkpoint A bundle, E8.2's launch, producer, seed, durable port, surface and identity
tasks (B.2, C.1–C.3, D.2–D.3, E.1–E.2, E.2b, P.1), **CP6.3–6.9 (the Git loop, the snapshot
publish/review/apply routes, and live recovery)**, **the bridge on Windows (one address rule, a named
pipe where the socket bind is refused, the privacy assertions made per platform, and the session
directory in the root the OS restricts — `2026-11-03-b2-bridge-on-windows.md`)**, and **CP7's realtime
lane stream end to end, including its gate**.

---

## 5. Blocked on a person, not on work

- [ ] **The first watched run (E.3).** Nothing on the code side blocks it any more — the replay fetch,
      the identity group and the seeded lane are landed and proven over HTTP (§3.1) — so all that
      remains is a person with a display. It has not happened. **It must never be ticked on an agent's
      report**, and no document may claim a demonstrated run before someone has seen one.
- [ ] **CI cannot be a required check.** `gh api …/branches/main/protection` →
      `403 Upgrade to GitHub Pro or make this repository public`. The repo is private on a Free plan.
      Three ways out: make it public, upgrade the plan, or gate inside the workflow. Until one
      happens, green is a fact and "must be green" is a convention.
- [ ] **A display.** Somebody has to look at the editor and say whether it is right. Until then every
      surface claim is "tested through a fake host".
- [ ] **The `localOnly` decision.** Either the manifest means "the process runs locally" (then
      OpenCode is compliant) or "no repository content leaves this machine" (then it is not, and the
      flag is a lie for every hosted model). This is a design decision, not a bug fix.
- [ ] **Whether OpenCode's missing approval gate is acceptable.** If it cannot be made to ask, the
      product ships an agent that acts without asking — which the roadmap's stop condition says to
      declare, not to hide.

---

## 6. Verification protocol

Run from the repository root. On Windows invoke `node` directly — `pnpm run` re-verifies
`node_modules` and prunes hand-made junctions.

```bash
node node_modules/typescript/bin/tsc --build --force
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node scripts/live-db.mjs up          # second terminal: prints DATABASE_URL, supervises the server
DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

`--force` matters: 12 stale `.tsbuildinfo` files are present, so a green `tsc --build` can mean
nothing was compiled. `live-db.mjs up` is a foreground supervisor — it belongs in its own terminal,
and killing it stops the database.

**Expected on this machine today (Windows 11, node `v24.19.0`, measured 2026-11-04 at `31e924ac`,
no `DATABASE_URL`):** unit suite **2187 tests — 2064 pass, 1 fail, 0 cancelled, 122 skip**; with
`DATABASE_URL` pointed at `scripts/live-db.mjs`, **2187 — 2175 pass, 6 fail, 6 skip**, the extra 5
being the `psql` `ENOENT` tests this machine cannot run; integration **62 — 62 pass, 0 fail** either
way; `biome check --formatter-enabled=false .` clean over **410 files**; `tsc --build --force` and `tsc
-p tsconfig.test.json` both exit 0. **The one unit failure is
`apps/local-agent-bridge/test/agent-process.test.ts:140`** — the SIGTERM→SIGKILL escalation whose timing
`AGENTS.md` §3 already describes as a count that moves by one between runs. The 55-failure Windows
bridge/socket/POSIX class this section used to list is **retired**: the bridge binds a named pipe where
`node:net` refused the Unix path, and the cases that assert something Windows has no way to express
now skip with the reason in the skip line.
Explained, never weakened. **0 cancelled** is the 2026-10-28 change. `biome format` stays red on a
CRLF checkout (`core.autocrlf=true`). **On CI (`ubuntu-latest`): all of it green** — most recently
with the pre-E8.2 wave, and **not re-run at this head**.

**Run the suite per directory on this machine, not as one glob.** The single glob hung twice at ~957
tests under parallel load, and `packages/contracts` timed out once inside a per-directory loop while
passing alone in four seconds. A timeout is not a failure until it is re-run. *(2026-11-04: the full
single glob completed twice here — 69 s without the database, 84 s with it — so the hang did not
reproduce; the per-directory habit is still the cheaper diagnosis.)*

**Do not report a task complete because a document says so, or because the tests that exist pass.
Report it complete when a gate says what "done" means and that gate was checked.**
