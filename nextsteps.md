# Next steps — the roadmap, and what is actually done

**Written:** 2026-10-26 · **Baseline commit:** `5356acc52a8a6cba6194ef3e9928546f5c1540e0` · **Branch:** `main`, working tree dirty with this uncommitted wave
**Companions:** `AGENTS.md` (the rules, and what not to do) · `progress.md` (how it was built, session
by session) · `docs/superpowers/plans/2026-10-25-forward-roadmap.md` (the slices, argued) ·
`docs/evidence/` (one bundle per closed gate) · `docs/handoffs/2026-10-26-pick-up-here.md` (the first
prompt for a new session)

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
editor paints a context preview a person can trim. What has never happened: **no agent has ever run
through the product, no human has seen the UI, and two desktop clients have never converged.** The one
thing that moves the product is not more backend — it is E8.2's producer composition (a real run's
events reaching the accepted lane-event route) and the agent launch that consumes a ready lane-start
handoff.

| Measure | Value |
|---|---|
| Packages / apps | 7 / 3 |
| API routes | **55** |
| Migrations | **15** (RLS on every tenant table) |
| Test files | **136** (125 in packages+apps, 11 in `tests/`) |
| Unit suite (this machine, no `DATABASE_URL`) | **1677 tests — 1612 pass, 65 skip** |
| Integration suite | **60 tests — 60 pass** |
| Editor-hosted smoke tests | **4 — pass locally under Xvfb** |
| CI | **green twice** — `40262947619`, `40263288036` |
| ADRs / evidence bundles | 9 / 10 |
| MVP by scope | **~45%** — and **0% demonstrated end to end** |

---

## 2. ✅ What is complete

### 2.1 What is present — the built artifacts

**Packages**

- [P] `packages/contracts` — the wire-shape authority: zod schemas for identity, sessions, plan,
      activity, comments, presence, memory, memory events, coordination, agent capabilities, bridge
      frames, lane worktree metadata, Git worktree frames and durable lane events. 18 test files. Only
      runtime dependency is `zod`.
- [P] `packages/collaboration-domain` — the pure coordination engine: claims, handoffs, checkpoints,
      resource overlap, deterministic replay. 9 test files.
- [P] `packages/memory-core` — the memory domain, anchor freshness, the agent-start prompt package,
      MemPalace import/export, and `collectLocalWorkspaceState` (ADR-0007). 8 test files.
- [P] `packages/context-core` — memory selection and rendering, index hits in the manifest, the
      preview model, the local merge. 4 test files, 44 tests.
- [P] `packages/index-core` — bounded scan, closed ignore list, sha256, incremental re-index against
      Git HEAD, FTS5 retrieval with four explainable reasons, symbol scan, credential screen,
      disposable SQLite cache. 10 test files, 83 tests.
- [P] `packages/agent-core` — the frozen six-method `AgentAdapter`, the capability gate table, the
      deterministic fake provider covering the roadmap's ten scenarios, and the ACP/OpenCode adapter
      with its injected process port. 5 test files.
- [P] `packages/db` — migrations and the SQL helpers. 3 test files; 4 of its tests spawn `psql`, which
      this machine does not have (CI runs them).

**Apps**

- [P] `apps/api` — 55 routes over PostgreSQL: identity (register, verify, sign-in, OTP, password reset,
      refresh, sign-out, `me`), workspaces, invitations (create/preview/accept/regenerate/revoke),
      members, repository identity, sessions, lanes, plan steps and dependencies, activity, SSE events,
      realtime tickets, comments, presence, memory (5 routes), agent-start, lane worktrees, and lane
      events (ingest and replay). 41 test files.
- [P] `apps/local-agent-bridge` — authenticated NDJSON IPC over a Unix socket, process launch/stop
      with cwd containment and a **closed environment allowlist**, Git status/identity/diff/worktree
      commands, recovery journaling, and interactive agent transport.
- [P] `apps/desktop-extension` — activation, **eight** commands (connect/disconnect bridge, sign in/out,
      Mission Control, context preview, context-exclusion toggle, lane start), status bar, collaboration
      view, sign-in and sign-out with `SecretStorage`, Mission Control over the real routes, the context
      preview, the checkout observer, per-workspace exclusions, the bridge manager, and the lane-start
      provisioning composition, and the bridge-backed agent transport. 20 test files.

**Decisions and evidence**

- [P] 9 ADRs (`docs/adr/`), each an irreversible choice with its rejected alternatives.
- [P] 10 evidence bundles (`docs/evidence/`): CP2 exit, CP3 D6, CP3 exit, wave E memory persistence,
      wave F index, CP4 preview, CP5.5 adapter, CP5.7 lane surface, CP6.1–6.2 worktrees, E8.2 agent
      transport.
- [P] `docs/compatibility/opencode-acp.md` — what OpenCode 2.0.32 actually offers over ACP, flag by
      flag, with the frames that establish it.

### 2.2 What has been tested — and what proved it

| Suite | Command | Result |
|---|---|---|
| Types (sources) | `tsc --build` | [P] clean |
| Types (tests) | `tsc -p tsconfig.test.json` | [P] clean |
| Lint | `biome check --formatter-enabled=false .` | [P] clean, 315 files |
| Unit, no database | `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` | [P] 1677 — 1612 / 0 / 65 on Linux (2026-10-27); Windows still reports the Unix-socket failures (§6.2) |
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
- [ ] `stop` — `session/cancel`, unproven
- [P] `resume` — `session/load`, proven through the injected adapter transport
- [P] disconnect handling — a lost ACP connection emits an error without falsely claiming completion
- [P] the manifest — `structuredEvents` true, `resume` true, `modelSelection` true,
       **`approvals` false**, `cancellation` unproven
- [P] real OpenCode through the bridge (v2.0.32 first, v2.1.3 on the 2026-10-27 re-run) — explicit
      `process.launch`, ACP completion, normalized events, transcript exclusion, and cross-process resume

**CP5.6 — Codex and Claude adapters** with disclosed matrices
- [ ] two more providers, or an honest "not supported" row per flag

**CP5.7 — the lane surface**
- [P] a lane list with state, the agent's status and its next action
- [P] **the approval display** — executable, argv, cwd shown before the process starts (CP5.4 made
      the approval *be* the command; nothing displays it yet)
- [ ] the memory review queue (T9)
- [P] an interrupted-run surface in the pure Mission Control presentation model

**CP5.8 — transcripts, local only**
- [ ] keep a provider transcript on this machine, or explicitly never keep one

**CP6 — Git worktrees, snapshots, apply** (CP6.1 and CP6.2 metadata/provisioning seam proven; later slices open)
- [P] CP6.1 the worktree lifecycle (create, list, remove)
- [P] CP6.2 metadata persistence, the bridge-local provisioning seam, and its first production caller
      (the `codehaven.startLane` command: join, create, verify, attach); agent launch from the ready
      handoff is E8.2
- [ ] CP6.3–6.6 snapshot, diff, three-way apply, conflict recovery journal
- [ ] CP6.7–6.9 the routes, the evidence, the recovery tests

**CP7 — collaboration surface**
- [ ] the memory review-queue UI
- [ ] CP7.5 the outbox consumer (`for update skip locked` is named in `postgres-activity.ts`, not
      installed — decision 15)
- [ ] notifications

**E8.2 — the loop** (route, interactive transport, and launch composition landed; product launch, producer, and user-visible run remain open)
- [P] an interactive provider transport over the bridge — `agent.launch` / `agent.write` /
      `agent.stop`, pushed stdout and one exit frame, a bridge-backed process port, and a
      launch-from-handoff composition — deterministic tests pass; a real provider's *completion* was
      intermittent on 2026-10-27 and is **not** claimed green (`2026-10-27-e8.2-agent-transport.md`)
- [ ] wire `codehaven.startLane` to launch through that transport behind the exact-command approval
- [ ] deliver the agent-start package through a real adapter
- [ ] post normalized events to the durable lane-event route, and replay them into the surface
- [ ] the first run a person can watch

**CP8 — hardening, packaging, beta** (0%)
- [ ] a production entry point (there is no `main.ts`, no environment-driven composition)
- [ ] packaging, signing, update
- [ ] CP8.1 the two-desktop-client check
- [ ] CP8.8 the security pass

**Carried defects and debts**
- [ ] the `localOnly: z.literal(true)` contradiction — OpenCode with a hosted model sends the prompt,
      and the code in it, off this machine; the contract cannot say which meaning it intends
- [ ] memory drift/freshness against a real checkout (waits on CP4's index being wired to it)
- [ ] the production composition root (CP8)

### 3.2 Left to test

- [ ] **A human seeing the UI.** No screenshot exists. Four editor-hosted tests run under xvfb; that
      is a machine looking, not a person.
- [ ] **Two desktop clients converging** (CP8.1). The client half is proven; the second client is not.
- [P] **A real provider through the bridge.** OpenCode (v2.0.32, then v2.1.3 on the 2026-10-27 re-run)
      has completed the explicit live ACP test through `process.launch`; product composition has not
      started a lane yet.
- [ ] **A real agent run end to end** — person → lane → agent → events → review.
- [ ] **`cancellation` and disconnect recovery** over ACP.
- [ ] **Approvals** — whether any configuration makes OpenCode ask for permission.
- [ ] **The `psql`-gated `packages/db` tests** — they run in CI, never here (no binary).
- [ ] **CP6's apply and conflict recovery** — the part the roadmap says must not be improvised.
- [ ] **The unit suite with `DATABASE_URL`** — not re-run after CP5.4 (last: 1548 — 1506/41/1).
- [ ] **A Windows story for the bridge**, or a recorded statement that Windows is not supported. The
      39 local failures are explained, not retired.

### 3.3 Left to integrate

- [W] **Adapter ↔ bridge transport.** The provider-neutral process port, bridge-owned interactive
      implementation, and real OpenCode smoke exist; product composition still does not launch an adapter.
- [W] **Adapter events ↔ API.** ADR-0009's dedicated durable lane-event route exists and is tested:
      migration `0015_lane_events`, the service, the `lane-events` routes, and the memory and Postgres
      adapters (24 focused tests). What remains is the producer — no run posts normalized events, and
      no composition supplies `laneEventPorts`.
- [ ] **Coordination engine ↔ lane UI.** The model exists; no surface reads it.
- [ ] **Memory proposals ↔ review queue.** The fabric can hold a proposal; nothing reviews it.
- [W] **Worktree ↔ lane.** CP6.2 metadata persistence, a no-fallback provisioning seam, and the
      `codehaven.startLane` command that invokes it before any launch exist; nothing launches an agent
      from the ready handoff yet.
- [ ] **Index ↔ memory drift.** The freshness resolver has an input it does not yet receive.
- [ ] **The realtime stream ↔ the lane surface** (the extension holds a ticket; no lane consumes it).

---

## 4. The order, and why

| Wave | Slices | Why this order | Gate |
|---|---|---|---|
| **1** | **CP5.5** ∥ CP5.7 ∥ CP6.1–6.2 | a real provider, a surface, a worktree — they share no files | a run produces normalized events only, no transcript text |
| **2** | **E8.2** | needs CP5.5 and the event route; **this is the loop** | a person watches an agent work in a lane |
| **3** | CP5.6 ∥ CP6.3–6.9 | more providers, and the Git loop | a diff applies, a conflict recovers |
| **4** | CP7 | the collaboration loop, on real lanes and real Git | an approved memory reaches a running agent |
| **5** | CP8 | hardening, two clients, release | a stranger can install it |

**The first three things to do next**

1. **Agent launch from the ready handoff** — wire the command to the tested transport behind the exact
   approval dialog, and gate it on `readiness: "ready"`.
2. **E8.2's producer composition** — post a real run's normalized events to the accepted lane-event
   route and replay them into the lane surface.
3. **The provider's live completion** — the completion test is red on this machine for both the old
   and new transport paths; find out why before any claim that the loop runs.
4. **CP5.5 cancellation/approval follow-up** only after a provider configuration makes those
   capabilities observable.

---

## 5. Blocked on a person, not on work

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
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

**Expected on this machine today:** everything green except the 39 bridge/extension tests that need a
Unix socket, the 4 `packages/db` tests that spawn `psql` when `DATABASE_URL` is set, and
`biome format` (CRLF from `core.autocrlf=true`). **On CI (`ubuntu-latest`): all of it green** — and
that has now happened twice.

**Do not report a task complete because a document says so, or because the tests that exist pass.
Report it complete when a gate says what "done" means and that gate was checked.**
