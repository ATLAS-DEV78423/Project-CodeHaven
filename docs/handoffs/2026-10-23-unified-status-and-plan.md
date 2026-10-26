# Unified status and next course of action — 2026-10-23

> **SUPERSEDED 2026-10-26 — this is a historical snapshot, not current state.**
> Read [`nextsteps.md`](../../nextsteps.md) for the state and [`progress.md`](../../progress.md) for the
> record. Since this was written, CP4's preview, CP5.1–CP5.4 and two green CI runs landed; the
> checkpoint states, counts and "next course" below are stale. The "this document wins" rule holds
> only for the day it was written — for what wins now, see [`AGENTS.md`](../../AGENTS.md).
> Kept unedited below because it records how these decisions were reached.

This is the **single source of truth** for where the project actually stands and what happens next.
It supersedes the status sections of `AGENTS.md`, the deleted `IMPLEMENTATION_SUMMARY.md` and
`README-integration.md`, and the in-flight paragraphs of the roadmap. Where this document and
another disagree, this document wins — it was written by verifying the code, not by reading the
previous status claims.

Verify anything below with the commands in §8 before trusting it. Status tables rot; `tsc` and
`node --test` do not.

---

## 1. How to read this

- **§2** is what exists and is proven to work.
- **§3** is what was previously claimed and is not true. Read this before planning anything.
- **§4** maps the work onto the roadmap's checkpoints.
- **§5** is the decisions only a human can make.
- **§6** is the plan. **Start at §6.0.**
- **§7** is what is deliberately not being built, and the dependency that blocks it.

---

## 2. Verified state

Two things are true at once, and keeping them separate is what previous sessions got wrong: the
**pure-domain code is in good shape**, and the **product is still at checkpoint CP1**.

### 2.1 What passes

| Suite | Passing | Failing |
|---|---|---|
| `packages/contracts` | 218 | 0 |
| `packages/memory-core` | 77 | 0 |
| `packages/context-core` | 31 | 0 |
| `packages/collaboration-domain` | 272 | 0 |
| `packages/db` | 28 | 0 (3 skip: no `DATABASE_URL`) |
| `apps/api` | 153 | 0 (6 skip: no `DATABASE_URL`) |
| `apps/desktop-extension` | 95 | 11 |
| `apps/local-agent-bridge` | 27 | 26 |
| `tests/integration` | 43 | 14 |
| **Total** | **944** | **51** |

`tsc --build` and `tsc -p tsconfig.test.json` are clean. Biome lint is clean.

**Re-measured 2026-10-24, after the adapter work:** `node --test "packages/*/test/**/*.test.ts"
"apps/*/test/**/*.test.ts"` reports 992 tests — 935 passing, 37 failing, 20 skipped — and
`tests/integration` reports 57 — 43 passing, 14 failing. Every failure is still the Windows bridge
limitation, unchanged. The per-suite rows above predate the identity routes and the Postgres adapter
surface, so the aggregate is the current number and the rows are history.

**All 51 failures are the same Windows-only limitation**, not regressions: the local bridge binds a
Unix domain socket to a filesystem path and asserts POSIX `0600`/`0700` modes. Windows rejects the
bind with `EACCES`, the bridge exits, and every test that needs a live bridge fails. CI runs on
`ubuntu-latest`, where these are expected to pass. Do not weaken them to make a Windows run green.

**Not executed anywhere, by design:** the editor-hosted smoke tests (`tests/e2e/extension-shell/`)
have never run — this machine has no display, and the VS Code launcher's dependencies cannot be linked
for runtime here. CI under xvfb is their first real run. The Postgres adapter's integration tests skip
without `DATABASE_URL`; Docker's daemon is not running on this machine.

### 2.2 What exists in code

- `packages/contracts` — the wire-shape authority (zod, dependency leaf). Includes coordination
  contracts with a `"memory"` resource kind and four memory-coordination event types.
- `packages/collaboration-domain` — pure coordination engine: intents, claims, FIFO queueing,
  approvals, handoffs, pause/checkpoint, transfer, ordered replay. Plus the Safe Parallel Change slice-1
  modules: `session.ts` (one goal, one base commit, pre-authorized principals), `lanes.ts` (the lane
  registry — writes no engine state, emits no events), `context-package.ts` (the shared session
  context, `resourceKinds` derived from the contracts enum), `delivery.ts` (the durable-first bus and
  the client cursor).
- `packages/memory-core` — memory projection, replay, anchor freshness, conflict sets, graph
  projection, MemPalace import/export.
- `packages/context-core` — the agent-start memory prompt package and context manifest.
- `packages/db` — plain-SQL migrations with an **injected** executor and a `schema_migrations` ledger.
  Seven migrations: users/devices/workspaces/memberships; repository_links/invitations/audit_events;
  device session tokens; account credentials and email challenges; row-level security; the account and
  session shape the adapters need; the pre-membership lookup policies. No `pg` dependency of its own.
- `apps/api` — the API: `node:http` server, opaque bearer tokens (sha256-hashed at rest), device
  sessions with single-use refresh rotation as a compare-and-swap, invitations with atomic acceptance,
  audit events, a fixed-window rate limiter, and `authorize()` wired into the routes. Persistence sits
  behind injected ports with a **complete** Postgres surface — devices, memberships, workspaces,
  invitations, membership writes, audit, repository links, accounts, credentials and challenges, all
  composed behind `createPostgresPorts` — which has **not yet run against a real database**.
- `apps/local-agent-bridge` — authenticated IPC, process launch, local Git, and
  `workspace-state.ts` (the only producer of `LocalWorkspaceState` for the freshness resolver).
  Unix-only today.
- `apps/desktop-extension` — activation, collaboration view, status bar, coordination presentation
  model, bridge client.
- `tests/integration` — bridge round-trip, coordination two-lane and protocol gate, the
  memory↔coordination cross-system suite, and the Safe Parallel Change acceptance run.

---

## 3. What is not true (and was believed)

| Claim | Reality |
|---|---|
| "Phase 1 and Phase 2 of the memory/coordination integration are complete." | The commit that shipped with this claim did not compile. Four defects: `intentIdSchema` referenced but never declared; the `handoff.published` event variant missing from the union; `CoordinationCheckResult` declared twice; the engine returning `apply`/`applyBatch` its interface never declared. All fixed on 2026-10-23. |
| "Integration tests were created for memory + coordination workflows." | The 1,290 lines under `tests/integration/memory-coordination/` had never been compiled or run. They called `requestClaim` (real name `requestResources`), `engine.apply` (never existed), passed `createdAt` into `IntentInput`, imported `buildAgentStartMemoryPackage` from `memory-core` (it lives in `context-core`), and asserted tautologies — comparing two `snapshot()` calls on the same object and calling it determinism. Rewritten as 15 real tests. |
| "Rejection keeps the marker and hands back a repair handoff" was implemented. | The code deliberately skipped the handoff, with a comment claiming the spec wanted that. The spec says the opposite. Implemented on 2026-10-23. |
| `pnpm test:e2e` is a working gate. | `tests/e2e/` does not exist. `node --test` exits 0 when its glob matches nothing, so the seventh stable command is inert and CI is green because of it. |
| CP0 is satisfied. | `docs/architecture/` has three memory-fabric documents but none of the three CP0 gate files (`product-boundary.md`, `data-flow.md`, `mvp-exclusions.md`), and there is no `docs/adr/` for the ADR rule in `AGENTS.md`. |

**Standing rule for future sessions:** a status document is not evidence. Compile and run.

---

## 4. Where the work sits on the roadmap

```
CP0  product boundary, data flow, MVP exclusions, ADRs      ✓ gate met (docs + ADR-0001 present)
 └─ CP1  platform skeleton + local extension shell           ◐ CP1.1–CP1.4 done
    ├─ CP1.5  editor seam, CI artifact, smoke tests           ◐ written, never executed
    └─ CP1 exit gate                                          ✗ open (needs CP1.5 to run green in CI)
CP2  identity, workspaces, invitations, roles                ◐ CP2.1–CP2.4 built; see the gaps below
CP3  session, plan, lanes, activity, realtime                ◐ modelled in the pure domain (E5 slice 1); no backend
CP4  local code index and context assembly                   ◐ freshness source (E6.4) built; index not
CP5  local agent bridge and provider adapters                ✗ not started
CP6  worktrees, snapshot transport, apply, conflict UX       ✗ not started
CP7  shared memory, overlap warnings, notifications          ✗ not started
```

**What CP2 actually has, and the three gaps that keep it from being shippable:**

| CP2 checkpoint | State |
|---|---|
| CP2.1 durable identity/workspace schema | Built — `packages/db`, three migrations, 20 tests. Two Postgres-gated tests skip without `DATABASE_URL`. |
| CP2.2 authentication and device sessions | Built — `apps/api`, opaque bearer tokens, device sign-out, single-use refresh rotation as a compare-and-swap. |
| CP2.3 role/action matrix | Built — `authorize()` in `collaboration-domain`, wired into the API routes, table-driven tests. |
| CP2.4 secure invitations | Built — high-entropy tokens, hash-only storage, atomic acceptance, uniform failures, rate limits, audit events. |

The remaining gaps, in order:

1. ~~**Most ports have no Postgres adapter.**~~ **Closed 2026-10-24.** Every port now has one:
   `apps/api/src/adapters/postgres-workspaces.ts` (workspaces), `postgres-invitations.ts`
   (invitations, membership writes, audit, repository links), `postgres-credentials.ts` (accounts,
   credentials, challenges) and the original `postgres.ts` (devices, memberships), composed behind
   `createPostgresPorts`. Still **never executed against a real database** — see gap 4.
2. **Database policies enforce the tenant boundary, not the role decision.** `0005_row_level_security.sql`
   puts `memberships`, `invitations`, `audit_events` and `repository_links` under RLS with
   `force row level security` (an owner bypasses RLS without it). That stops a handler bug from
   crossing workspaces. It does **not** mirror the role/action matrix: a viewer is still refused by the
   API but not by the database. Spec line 54 asks for both.
3. ~~**Invite preview and accept cannot work under RLS as written.**~~ **Decided and built
   2026-10-24** — `docs/adr/ADR-0002-pre-membership-lookup-under-rls.md`. The `security definer` route
   does not work here: with `force row level security` and a single database role, the function owner
   is subject to the same policies it is meant to bypass, so it would be inert. `0007_pre_membership_lookup.sql`
   instead adds three narrow policies — a membership self-read keyed on `codehaven.user_id`, and an
   invitation read plus a guarded accept keyed on `codehaven.invitation_token_hash`. The workspace list
   and the two invitation paths are served; the repository link stays an ordinary tenant-scoped read,
   because the preview learns the workspace id from the invitation.
4. **No Postgres adapter has ever run.** Docker's daemon is not running on the dev machine, so every
   `DATABASE_URL`-gated test skips. CI must supply `postgres:16` and a non-superuser role — superusers
   bypass RLS even with `force`, so a superuser CI role would make the policy tests vacuous. The port
   surface now has a live suite waiting for that run: `apps/api/test/adapters/postgres-ports-live.test.ts`.
5. **The realtime ticket exists; the transport does not.** `POST /v1/realtime/ticket` mints an
   HMAC-signed, 2-minute, workspace-scoped ticket after a live membership re-check, carrying no role.
   Subscribing, presence, snapshot/cursor and socket-close-on-revocation all need the realtime
   provider decision, which is still open. **CP2's exit gate no longer depends on the transport**:
   `ADR-0003` splits the revocation criterion, keeps the provable half (ticket minted only against
   live membership, no role, two-minute expiry) in CP2, and carries the socket-close half verbatim
   into CP3.4 and CP3's exit gate.

**The bootstrap loop now closes.** `POST /v1/workspaces` creates a workspace with the caller as its
owner, and `POST /v1/workspaces/:id/members` adds members (owner-only). A membership may never carry
`role: "owner"` — `workspaces.owner_user_id` is the single owner, so an owner-role membership would be
a second owner contradicting the table. Re-adding a *removed* member reactivates the one row rather
than inserting a second, because `unique (workspace_id, user_id)` makes a second row impossible.

Two slices were built **ahead of the roadmap** and sit outside this ladder:

| Slice | State | Real blocker |
|---|---|---|
| **Safe Parallel Change** (coordination) | **Slice 1 implemented**: session, lanes, shared context, durable-first delivery, the protocol gate, and the nine-step acceptance run — 272 package tests, all passing | needs CP2 (roles) for real authorization; needs CP6 for real Git transport; E5.7 (the Mission Control surface) is scoped but not designed |
| **Memory Fabric** (pure domain wave) | Tasks 1–5, 10 complete and tested; the freshness *source* now exists in the bridge (E6.4) | needs CP2 (identity), CP3 (durable events), CP4 (index/freshness source — now half-built), CP5 (adapter delivery) |

That is the structural reason the "Phase 3" tasks (`7.1`–`7.4` in the old AGENTS.md) cannot be
finished as written: unified conflict resolution and cross-system replay need persistence and
identity that do not exist. They can only be *modelled* further, not integrated.

**The memory↔coordination seam is now real at both ends but still unwired.** `"memory"` is a
coordination resource kind, `LocalWorkspaceState` is produced by the bridge, and the freshness
resolver consumes it. Nothing joins them into one delivered package yet — that is Memory Fabric T5
onward, and it needs CP4.

---

## 5. Decisions only a human can make

These block work but must not be invented by an agent:

1. **CODEOWNERS** — needs the real GitHub org or team slug. The only handle in the checkout is a
   personal account.
2. **SECURITY.md contact** — no security-reporting address exists anywhere in the repo.
3. **The editor's long-term home** — vendored `vscode/` inside this monorepo, or a separate fork
   repository. The blueprint says do not vendor; the tree vendors 20,790 files. This decision
   gates CP1.5 and shapes CI.
4. **Which editor build the smoke tests run against** — stock VS Code via `@vscode/test-electron`, or
   a compiled fork. The fork is source-only and its upstream base commit is unrecorded
   (`docs/fork-patch-inventory.md` §4), so building it is not currently reproducible. Recommendation
   in §6 Wave 3: stock now, fork once decision 3 is made.
4. **Whether to keep building slices ahead of the roadmap.** Recommendation in §6: stop, close CP1,
   then go through CP2 in order. The alternative is to keep extending the pure domain; that work is
   real but unshippable until CP2/CP4 exist.

---

## 6. Next course of action

**Progress (2026-10-23, late session):** Waves 1 and 2 are done. Wave 3 (CP1.5) is written but has
never executed. Wave 5 is done and overshot its brief — CP2.1 through CP2.4 are all built, and the
Safe Parallel Change slice 1 landed on top of them. See §4 for the three gaps that keep CP2 from
being shippable.

**Progress (2026-10-24, later):** the six planning documents were reconciled against the code and the
next course of action is written down in
`docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md`. Two findings from that pass
matter more than the plan itself:

1. **The memory authorization rule exists twice, and the permissive copy is the wired one.**
   `authorizeMemoryScope` (role-ranked, in `collaboration-domain`) has no production consumer;
   `createDefaultMemoryPolicy` (role-blind, `canPropose` always true, `canApprove` accepts any user) is
   the fallback inside `selectMemoryForContext`. The cross-system suite passes `memoryPolicy: {}`, so it
   never exercises the role rule. Latent today, an authorization bypass the moment a bridge command
   exposes `memory.approve`. Fix is wave C of the new plan.
2. **T7's blocker is narrower than recorded.** CP2 identity is built, so memory persistence needs CP3's
   durable event store plus the three memory tables `packages/db` does not have — not CP2.

**Decision taken (2026-10-24): CP2's realtime clause is amended, not satisfied by a placeholder.**
`docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`. The gate had required that a revoked
member "cannot continue receiving authorized realtime data" — an assertion that needs a live channel,
and no channel exists. The criterion is split: the ticket-minting half (live membership re-check at
mint time, no role in the ticket, two-minute expiry) stays in CP2 because it is provable today; the
socket-close half moves verbatim to CP3.4 and to CP3's exit gate. The risk window is bounded by
construction — nothing leaks through a channel that does not exist — and the deferral binds on any
transport that ships early. Both gates now cite the ADR.

**Progress (2026-10-24):** the Postgres adapter surface is complete and the pre-membership RLS
question is decided. Migration 0006 adds the two account columns and relaxes the two device columns
the ports already described; migration 0007 adds the three narrow policies `ADR-0002` argues for;
every port has a Postgres implementation behind one `createPostgresPorts`. `revokeInvitation` now
carries the workspace id — without it the update matched zero rows under RLS and reported success.
What is proven locally is the statement discipline (30 fake-pool tests) and the policy shape; what
is not is any of it against a real database, which is §6.0 item 2.

| Wave | Status |
|---|---|
| 1 — repository hygiene | **done** (W1, W2, W3) |
| 2 — CP0 documentation gate | **done** (W4, W5, W6, W7) |
| 3 — CP1.5 editor seam | **written, never executed** — W8, W9, W10 done; W11 (`2026-10-23-cp1.5-editor-smoke-tests.md`) implemented as `tests/e2e/extension-shell/` and wired into CI under xvfb. No display on the dev machine, so CI is the first real run. |
| 4 — close CP1 | blocked on Wave 3 running green in CI |
| 5 — CP2.1/CP2.2 | **done and exceeded** — CP2.1 schema, CP2.2 auth/API, plus CP2.3 (role matrix wired into routes) and CP2.4 (invitations) |

Ordered. Each wave has a done-when that can be checked mechanically. Do not start a wave before the
previous one's gate is met — every wave here exists to unblock the next.

### 6.0 Start here (the next three actions)

1. ~~**Wire the first-party identity routes.**~~ **Done** — nine endpoints are live
   (`/v1/auth/register`, `email/verify`, `sign-in`, `otp/request`, `otp/verify`,
   `password/reset/request`, `password/reset/complete`, `refresh`, `sign-out`). One piece of the brief
   was not carried out: the `POST /v1/auth/fixture-session` seam still exists, gated behind
   `CODEHAVEN_ALLOW_IDENTITY_HEADERS` and answering `unsupported` without it. Deleting it is still
   open, and it is the last place a client-supplied identity can mint a session.
2. **Run the Postgres adapters once.** Docker's daemon is not running on this machine, so none of the
   now-complete adapter surface has touched a database. CI must supply `postgres:16` and set
   `DATABASE_URL`; until then every gated test skips and the adapters are reviewed-but-unproven.
   The live suite for the full port surface is `apps/api/test/adapters/postgres-ports-live.test.ts`.
3. **Get Wave 3 to actually run.** `tests/e2e/extension-shell/` exists and is wired into CI under
   xvfb, but it has never executed. Until it does, CP1's exit gate cannot close and the pipeline is
   red by design (`test:e2e` fails loudly when the suite is missing — see §6.1).

### Wave 1 — Repository hygiene (unblocks every future clone)

| # | Task | Done when |
|---|---|---|
| W1 | `git rm -r --cached node_modules dist` on every package, add both to `.gitignore`, keep the lockfile. | `git ls-files node_modules \| wc -l` is 0; `pnpm install --frozen-lockfile` on a clean clone yields a working tree. |
| W2 | Make the e2e gate honest: either create `tests/e2e/` with a suite, or make `test:e2e` fail with "no e2e suite yet" until it exists. | `pnpm test:e2e` exits non-zero with a clear message, or runs real tests. |
| W3 | Document the Windows dev setup in `CONTRIBUTING.md`: why the bridge suite is Unix-only; why `pnpm run` prunes hand-made links (invoke `node` directly); `core.autocrlf=input` for `format:check`; and that this environment silently refuses symlink creation (it reports success and writes an empty file), so tracked symlinks are unworkable — which is itself an argument for W1. | A Windows contributor can reach a green platform-independent suite by following the file. |

**Why first:** every later wave needs a clone that works, and a CI whose green means something.

**Consequence of W2, stated plainly:** `pnpm test:e2e` now exits 1 with
`No e2e suite yet (CP1.5)`, so **CI is red until Wave 3 W11 creates `tests/e2e/`**. That is the
intended trade — a red pipeline that names a missing gate is better than a green one that lies — but
it means no unrelated work can be merged green until CP1.5 lands. If that blocks delivery, the
alternative is to drop `test:e2e` from CI's required steps until W11, which is honest only if the
step is also removed from the seven "stable commands".

### Wave 2 — Close the CP0 documentation gate

| # | Task | Done when |
|---|---|---|
| W4 | `docs/architecture/product-boundary.md` — what the product is and is not, from roadmap §1. | CP0 evidence bundle names it and it exists. |
| W5 | `docs/architecture/data-flow.md` — editor ↔ bridge ↔ API ↔ store, with the trust boundary marked. | Same. |
| W6 | `docs/architecture/mvp-exclusions.md` — the roadmap's §1.4 non-goals, restated as testable exclusions. | Same. |
| W7 | `docs/adr/` with `ADR-0001` recording the two off-roadmap slices: what was built ahead of the roadmap, why, and what integrating them will require. | The ADR rule in `AGENTS.md` has a home; the slices have a written justification. |

**Why now:** CP1's exit gate cannot close without CP0, and the ADR rule currently has nowhere to land.

### Wave 3 — CP1.5, the editor seam

| # | Task | Done when |
|---|---|---|
| W8 | Editor compatibility matrix: pinned editor version, `@types/vscode`, the exact API surface the extension uses, and what breaks on upgrade. | A reader can tell which editor builds the extension supports. |
| W9 | Fork patch inventory: enumerate every patch applied to `vscode/`. Today the honest answer is "none, it is a vendored working tree" — record that, and the rule that product behaviour stays out of core files. | The inventory exists and matches `vscode/`. |
| W10 | Verify and harden the CI artifact: it already builds `apps/desktop-extension/dist/extension.cjs` and uploads it. Add a content hash and assert the bundle loads. | CI publishes a reproducible artifact with a hash. |
| W11 | Editor-hosted smoke tests for the five states (empty window, normal workspace, multi-root, untrusted, offline startup). This is the long pole: it needs an editor download and a headless display in CI. Start with one state, then extend. | `tests/e2e/extension-shell/*` runs in CI and covers all five states. |

**Why before CP2:** CP1's exit gate explicitly requires the five editor states, and W11 is the only
item that can invalidate the current extension shell design.

**Status (2026-10-23): W8, W9, W10 done. W11 blocked.**

- W8 → `docs/compatibility/editor-os-git-matrix.md`. Records the eleven `vscode` APIs the extension
  actually uses, and marks the OS set and Git host **undecided** — CP0.2 gates both on a prototype
  that has not run.
- W9 → `docs/fork-patch-inventory.md`. Diffed the vendored tree against the `1.143.0` archive:
  388 files differ, 5 exist only here, 41 only upstream. **No patches recorded — but the tree's
  upstream base commit is unrecorded**, and `1.143.0` is a release-branch tip, so the tree matches
  neither. The inventory cannot prove the core is unpatched, and says so.
- W10 → CI now hashes the bundle (`sha256sum` → `extension.cjs.sha256`) and ships the hash inside the
  artifact. "The bundle loads" was already asserted by `apps/desktop-extension/test/bundle.test.ts`.

**W11 is blocked on a capability, not on effort.** The vendored editor is source-only
(`code-oss-dev 1.143.0`, no `vscode/out/`, no `vscode/node_modules/`, no `.git-local/`), so there is
no runnable editor to host a smoke test, and nothing in this repository builds one. Two paths:

**The plan for W11 is written:** `docs/superpowers/plans/2026-10-23-cp1.5-editor-smoke-tests.md`
(Path A, five tasks). What is built today is measured in `docs/handoffs/2026-10-23-built-state.md`.

| Path | What it involves | Cost |
|---|---|---|
| **A. Stock VS Code via `@vscode/test-electron`** | New pinned devDependency; downloads ~120 MB of official VS Code matching `engines.vscode`; runs the extension in a real workbench; needs a display (xvfb on Linux CI). Tests the extension's API usage — which is the actual risk — but not the fork. | A dependency + a CI job with a display. Days, not weeks. |
| **B. Build the vendored fork** | `npm install` inside `vscode/` (~2 GB), compile, then install the extension into it. This is what CP1.5's wording literally asks for ("installs the artifact into the selected fork build"). | A long build in CI, native toolchain, and it first requires W9's missing base commit. |

Recommendation: **A now, B when the editor's long-term home is decided** (§5 decision 3). A proves the
extension works against a real workbench today; B only becomes meaningful once the fork is pinned to a
recorded commit and the distribution decision is made. Do not ship an e2e harness that cannot run —
that is the same vacuous-gate failure W2 just fixed.

### Wave 4 — Close CP1

Assemble the exit-gate evidence: contracts reject malformed input (covered), unauthorized local
client cannot issue commands (covered by the bridge suite), the five editor states (W11), and
redaction evidence showing no source, prompts, credentials, or tokens in logs. Update the roadmap's
status table and delete the CP1 row from this document's open list.

### Wave 5 — CP2.1 and CP2.2 (the real unblocker)

`packages/db` schema for identity/workspace/roles, `apps/api` with authentication and device
sessions. This is what turns the two pure-domain slices from exercises into product. Do not start
CP2.3–CP2.5 or any memory/adapter work before this lands.

---

## 7. Deliberately deferred

Recorded so the next session does not re-derive the dependency analysis.

| Work | Blocked by |
|---|---|
| Memory Fabric T5 — bridge/extension memory commands | CP4 (index/freshness source in the bridge) |
| Memory Fabric T6 — adapter delivery | CP5 (`packages/agent-core`, provider adapter) |
| Memory Fabric T7 — backend persistence + authorization | CP2 (identity/roles), CP3 (durable events) |
| Memory Fabric T8 — two-user/two-agent sync | T7 |
| Memory Fabric T9 — review-queue UI | T5 |
| Memory Fabric T11 — security/ops evidence | T7 (threat model and prompt contract docs already exist) |
| Old "Phase 3" 7.1–7.4 — unified conflict resolution, lifecycle coordination, cross-system replay | CP2/CP3 for persistence and identity. The *modelling* is done; the *integration* has nothing to integrate with. |
| CP2.3–CP2.5, CP3–CP7 | In roadmap order |

---

## 8. Standing verification protocol

Run these before claiming anything works. On Windows, invoke `node` directly — `pnpm run` re-verifies
`node_modules` and prunes hand-made links.

```bash
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
node node_modules/@biomejs/biome/bin/biome format .
```

Expected on Windows today: everything green except the 51 bridge-dependent tests and
`format` (CRLF from `core.autocrlf=true` makes all files "unformatted"; set `core.autocrlf=input`
and re-checkout to fix locally). On CI (`ubuntu-latest`) all seven commands are expected green once
W2 lands.

**Do not report a task complete because a document says so, or because the tests that exist pass.
Report it complete when the gate in §6 says what "done" means, and that gate was checked.**
