# Project progress — CodeHaven / Co-Session IDE

**Last updated:** 2026-11-07, with the CP5.6 live probes (§6.59)
**Repository:** `Project-CodeHaven` — the platform monorepo of the Co-Session IDE
**Baseline commit:** `deae062e` — CP5.6 compatibility; I11 was `1e9dc3c8`, I10 `0b998770`, I9 `ce570f5b`, §6.55 `71f3b824`, pushed on top of `a748587`
· **Merged:** the branch `e8.2-first-watched-run` was merged into `main` at `f51694cf`, and pushed ·
**Working branch:** `cp5.7-lane-manifest`, for the wave in flight.

**What this file is.** The consolidated implementation record: what exists, how it is built, what has
been verified, what is known to be broken, and where the work goes next. It replaces the scattered
status narratives that had drifted apart across `AGENTS.md`, the handoff documents and the roadmap.

**What we are building, in one line:** a VS Code-derived desktop IDE where people and their locally-run
coding agents collaborate in shared, Git-backed sessions — and the backend never holds the source.
Goals, the user loop, the MVP definition and the explicit non-goals are §2.

**Reading order.**

| File | Answers |
|---|---|
| **`progress.md`** (this file) | Where we are, how it got built, what is proven |
| **`nextsteps.md`** | The same state as checklists: present / tested / connected / integrated, and what is left of each |
| `docs/handoffs/README.md` | Which handoff is current, which are history, and the **first prompt** for a new session |
| **`docs/handoffs/2026-10-28-e8.2-midpoint.md`** | **The current pick-up point**: what this wave decided, what it could not verify, and the prompt to paste into a fresh session |
| `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` | What happens next, in waves, with gates |
| `docs/handoffs/2026-10-23-unified-status-and-plan.md` | What was decided, when, and why |
| `docs/adr/` | The irreversible decisions, one file each |
| `docs/evidence/` | One bundle per checkpoint gate: the command, the result, what it does not prove |
| `references and planning/development-roadmap-and-checkpoints.md` | The checkpoint contract (gates and stop conditions) |

**Standing rule, learned the hard way:** a status document is not evidence. Two consecutive sessions
reported phases complete while the tree did not compile and 1,290 lines of "integration tests" had
never run. Everything below distinguishes **proven** (a command ran) from **written** (code exists).

---

## 1. Status at a glance

| Checkpoint | State | What is missing |
|---|---|---|
| **CP0** — product boundary, spikes, repository setup | **in progress** | Signed acceptance, supported editor/OS/Git-host matrix, the two spikes, the clickable prototype. The documents and ADRs exist. |
| **CP1** — platform skeleton, local extension shell | **in progress** | CP1.1–CP1.5 done; CP1.5's editor-hosted tests run in CI under xvfb and pass. What remains is a human having looked at the surface. |
| **CP1.5** — editor seam, CI artifact, smoke tests | **executed in CI, passing** | Four editor states are hosted tests; untrusted is a recorded limitation. No display on this machine, so CI was their first run — and it passed (§6.35). |
| **CP2** — identity, workspaces, invitations, roles | **exit gate satisfied 2026-10-24** | CP2.1–CP2.5 built and tested; six exit criteria each proven by a recorded command (`docs/evidence/2026-10-24-cp2-exit-gate.md`). **The port surface runs against a real PostgreSQL 16** (13 live tests) as a non-superuser role. Realtime clause split by ADR-0003. Carried forward: the direct RLS script needs `psql`, which this machine lacks (CI runs it), and CI is green but **not enforced** (§6.36). |
| **CP3** — session, plan, lanes, activity, realtime, comments, presence | **exit gate: 6 of 6 criteria met 2026-10-24** | Nine tables with policies (0010–0012); session/lane, plan, activity, comment and presence services authorizing every operation against the caller's live membership; twenty-two routes; **D1–D6 done 2026-10-24** — Postgres adapters write every table, and two servers over one database serve HTTP and SSE from it. **CP3.4a** (comments, anchored with a derived state), **CP3.4b** (presence as an expiring lease, never in the durable log) and **CP3.5** (Mission Control: a presentation model with one next action, a wire adapter that cannot carry a transcript, and a tree view behind the host seam) landed the same day. Met: create/join/participants/lanes/comments, plan conflict detection, replay after a disconnect, role enforcement, revocation closing a live socket, presence ephemeral and distinct from durable activity, and a Mission Control surface that explains the next action without exposing private content (`docs/evidence/2026-10-24-cp3-exit-gate.md`). **Caveat, not a gate item: CP3.5's own check — two desktop clients seeing shared state — is reachable from the editor since E4 (§6.32) and runs live against the API (`identity-editor-read-live.test.ts`, 3 pass); what remains of it is the second *desktop* client, which needs a display.** The outbox still has no consumer, by decision. |
| **CP4** — local index, context assembly | **code-complete 2026-10-25** (F1–F5, P1–P4) | `packages/index-core` scans a checkout safely (bounded walk, closed ignore list, path boundary, sha256) into a disposable SQLite cache, re-indexes incrementally against Git HEAD (§6.27–6.28), and now **retrieves**: FTS5 lexical and symbol search with four explainable reasons, bounded excerpts, and a deliberate decision about what text may be stored (§6.29). Real hits reach the agent-start manifest and the context preview, and a request-recording test proves no source crosses the wire (§6.30–6.31, `docs/evidence/2026-10-24-wave-f-cp4-index.md`). **The preview increment's gate is closed by `docs/evidence/2026-10-25-cp4-preview.md`**: the editor prompts, observes the checkout, searches the index with the person's prompt, merges the server's package with the local hits, paints the preview, and lets a person take a row out — the excerpt shown on that surface and nowhere else. What remains is not code: the painting needs a display, the live two-client proof needs `DATABASE_URL` in CI, and CP5 is what would actually tell an agent anything. |
| **CP5** — agent adapters | **in progress — CP5.1–CP5.6 landed; no product surface selects a provider, and no Codex or Claude model call has been observed** | The injected ACP/OpenCode semantics, bridge-owned interactive transport, capability-honest Mission Control, exact launch approval, and a real OpenCode bridge smoke are tested. **E8.2-A closed the approval hole (§6.39)**: `ShellHost.confirmLaunch` paints a modal naming the exact `executable`, each argv entry and the `cwd`, the process port refuses to start a child without a confirmed presentation, and `launchLaneAgent` requires `confirm`. **CP5.6 (§6.40) added the Codex and Claude Code adapters** — one line-delimited-JSON reader, two adapters, 29 tests, and a compatibility matrix each — but every matrix row says **documented**, because no model call was made from this tree; the live probes (`test/codex-live.ts`, `test/claude-live.ts`) spend tokens and need signed-in CLIs. **Nothing selects a provider per lane**: the extension's `adapterFactory` is hard-wired to OpenCode and every lane joins as `generic`, which is CP5.7's surface. |
| **CP6** — worktrees, snapshots, apply, conflicts | **in progress — CP6.1 and CP6.2 proven; the lane now launches through the worktree it provisioned** | Safe local Git/worktree contracts, recovery journaling, bridge dispatch, API lane metadata persistence, and the no-fallback desktop provisioning seam are tested, and `codehaven.startLane` is the production caller: join → create → verify → attach → **launch, then post the run's events** (B.2/C.3, §6.40). **Its Windows `not_found` defect — `#findWorktree` comparing a resolved path against git's raw `C:/…` — was fixed in §6.39 (X.1)**, which matters because it broke provisioning on every Windows checkout. What that launch has never met is a real provider and a person (E.3). Snapshots, apply, and conflict recovery (CP6.3–6.9) remain open. |
| **CP7** — shared memory, overlap, notifications | **fabric complete (T7), CP7 surface not started** | **Wave E is complete (§6.24–6.26, `docs/evidence/2026-10-24-wave-e-memory-persistence.md`)**: three tables, a log-first store whose cache is a proven replay, five routes behind `createRoleMemoryPolicy`, and a two-server test showing an approved memory reaching another client's agent-start package. Drift (freshness from a real checkout) still waits on CP4's index. |
| **CP8** — hardening, beta | **not started** | — |

**E8.2 — the first watched run** is the increment in flight, and it is the one the whole roadmap is
waiting for: it is not a checkpoint on the ladder, it is the slice that makes the loop demonstrable.
Its state, per checkpoint, is the table below. The plan is
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`; the evidence bundles are in
`docs/evidence/`.

| E8.2 checkpoint | State | What is missing |
|---|---|---|
| **0 · Baseline** | **closed** at `53dfa296` | nothing — `docs/evidence/2026-10-28-e8.2-gate-0.md`, re-measured in §6.39 and §6.40 |
| **A · The approval a person gave** | **closed** | `docs/evidence/2026-10-28-e8.2a-approval.md`; all three clauses hold, and it states what it does not prove |
| **B · The launch from the handoff** | **closed** | B.1 and B.2 landed: `codehaven.startLane` joins, provisions, attaches, then launches the agent it was provisioned for, behind the approval gate (`d3cfef68`) |
| **C · The producer** | **closed** | C.1–C.3: a run's events map to envelopes one way, each is posted once (a duplicate is `200`), the loop stops at the first refusal, and `posted` is the count the caller reads (`929de91f`, `29da7389`, `36cfb5fc`) |
| **D · The server a person can start** | **closed** | D.0–D.3: `migrate.ts`, `main.ts`/`startApi`, the Postgres lane-event adapter proven live, and the development seed that creates a verified account, a workspace, an open session and one lane |
| **E · The surface** | **E.1–E.2b closed; E.3 manual and open** | E.1 four endings stay four rows (`9d24547f`), E.2 the row reads the replay (`c9df9b09`, `c6f5764c`), E.2b the read went live, and §6.40 made the row follow its own run. **E.3 — a person watching a run — has not happened and cannot be closed by an agent.** |
| **X · CP5.5 honesty** | **closed** | X.1 fixed three Windows defects including a real product bug; X.2 resolved `cancellation` from a live probe |

Two slices were built **ahead of the roadmap** and sit outside the ladder (ADR-0001):

| Slice | State | Real blocker |
|---|---|---|
| **Memory Fabric** — `memory-core`, `context-core` | **durable** since wave E1–E3 — a log, a rebuilt projection, and a proven equality between them — with no HTTP surface yet | CP4 (freshness input), E4 (routes), CP5 (delivery) |
| **Safe Parallel Change** — `collaboration-domain` | slice 1 complete, 272 package tests *(counted when the slice landed; the platform was not recorded, so this number carries none)* | CP2 (real authorization), CP6 (real Git transport) |

### 1.1 Where this actually is, in plain terms

**The pieces are mostly built; the loop has never run.** That is the honest headline, and everything
below is the evidence for it.

What works, proven by commands run on this machine or in CI:

- **the backend**: identity, workspaces, invitations, roles, sessions, lanes, plan, activity and SSE,
  comments, presence, memory and the agent-start route — over PostgreSQL 16 as a non-superuser, with
  two servers over one database, and every adapter suite running live *(the newest such run is
  2026-11-03, against `scripts/live-db.mjs` — §7.1)*;
- **the local machine**: the bridge's authenticated IPC and process launch — **on both platforms
  since 2026-11-03**, where `node:net` refuses a Unix bind on Windows and one address rule answers
  a named pipe instead (§6.52) — the interactive agent
  transport the extension now speaks, the real OpenCode ACP smoke through that bridge, the local index
  (scan, chunk, FTS5 search over a disposable SQLite cache), the memory fabric, the context merge, the
  checkout observer, and the adapter contract with its deterministic fake;
- **the editor**: a status bar, a collaboration view, sign-in and sign-out, Mission Control over the
  real routes, a filled trimmable context preview, and a lane-start command that provisions a worktree.

What has never happened, and therefore cannot be claimed:

- **no agent has ever run through the product.** The composition is no longer dead: `codehaven.startLane`
  joins, provisions, attaches, launches the agent behind the approval gate, and posts its events to the
  durable route (§6.40). What has still never happened is the same composition meeting a **real
  provider and a person**: every run outside the fake is unwitnessed, the extension launches OpenCode
  and nothing else. The live completion has been re-probed twice since it failed 2/2 on 2026-10-27:
  **the adapter path passed 2/2 on 2026-11-01** (`packages/agent-core/test/opencode-live.ts`,
  §6.49–§6.50) and **the bridge path passed 1/1 on 2026-11-04** — a real bridge server on a named pipe,
  a real session file, the extension's own client, a lane-start handoff into a directory standing in for
  a worktree (§6.52, corrected in §6.53: the probe provisions no worktree, fabricates `baseCommit` and
  stubs `fileExists`). Neither is a watched run, and neither went through `codehaven.startLane`.
  A fake adapter has driven the whole path; no agent has.
- **the approval has a gate and has still never been shown to a person.** As of §6.39 the decision is
  made by `isApprovedChoice` behind `ShellHost.confirmLaunch`, the process port refuses to start a
  child without a confirmed presentation, the presentation is frozen and the port gets a fresh copy,
  and `launchLaneAgent` cannot be called without `confirm`. What has not changed: **no caller reaches
  that dialog yet** (B.2), and `approvedBy` is still the literal `"user"` the bridge client writes
  itself — so "a person approved this" is now *enforced*, and still not *observed*;
- **no human has seen the editor paint anything.** The editor-hosted smoke tests run under xvfb in CI
  and pass; a machine looking is not a person looking, and no screenshot exists;
- **two desktop clients have never converged.** The client half is reachable and passes in CI against a
  real database; the second *desktop* client needs CP8.1;
- **the product has never been started by a person.** Every part now exists: `apps/api/src/migrate.ts`
  applies the schema and refuses a missing or behind one, `apps/api/src/main.ts` composes from the
  environment (`startApi`), `apps/api/package.json` declares `scripts.start`, and the development seed
  (D.3) creates a verified account, a workspace at role `owner`, an open session and one lane — proven
  over HTTP on 2026-10-29 (sign-in `200`, the workspace, the session, the lane, and a `200` caught-up
  empty replay page). Nobody has run `node apps/api/src/main.ts` **and then looked at the editor**;
- **the provider's live completion is intermittent.** On 2026-10-27 the live OpenCode completion failed
  2/2 under the product environment and once more on the pre-existing test, while `session/cancel`
  passed 2/2 (`docs/evidence/2026-10-27-e8.2-agent-transport.md`). **The nine `cancelled` tests are
  gone** — X.1 replaced the `timer.unref()`ed deadline's incidental handle with a real wait, and the
  suite now reports **0 cancelled** (§6.39). The provider's completion itself is still unexplained.

A rough read of the remaining work, by the roadmap's own areas. The percentages are scope estimates,
not measurements — the honest precision here is the "never run" list above:

| Area | Roughly | Why that number |
|---|---|---|
| Backend / control plane | ~85% | CP2–CP4 are live-tested against a real database, the composition root and schema path exist, and lane events have a durable route with a live adapter; CP6's Git routes are the gap |
| Local machine | ~65% | bridge, index, memory, the adapter contract and the launch gate exist, and the lane now launches and posts through them; real providers and lane orchestration are still unobserved |
| Editor surface | ~45% | six surfaces exist and are tested through a fake host; none has been seen on a screen, and the lane row now follows its own run but not anyone else's |
| Agent adapters (CP5) | ~60% | 6 of 8 segments; three adapters and the gate exist, one provider is probed and intermittent, two are documented-only, and no surface selects one |
| Git sync (CP6) | ~25% | worktree create/list/remove, the recovery journal, metadata persistence and a provisioning caller exist, and the Windows path defect is fixed; snapshots, apply, conflict recovery and their routes do not |
| Hardening and release (CP8) | 0% | — |
| **The MVP, overall** | **~50% by scope — and 0% demonstrated end to end** | the demonstrable product now runs an agent to a durable lane row, but only through a fake, and no person has seen it |

The next thing that moves the second number is not more backend, not another provider, and not the
realtime stream. **All four of E8.2's unplugged seams are plugged** (approval, the server a person can
start, the launch from the handoff, the producer) and the surface reads them. What is left is
**E.3: a person, a display, and a run** — the one task no agent can close. The plan is `docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`;
the pick-up instructions are `docs/handoffs/2026-10-28-e8.2-midpoint.md`.

---

## 2. What we are building — goals, scope and the shape of the thing

### 2.1 In one paragraph

A VS Code-derived desktop IDE where people and locally-run coding agents collaborate in shared,
Git-backed sessions. Each participant has a local clone and a per-lane worktree; agents run on their
own machine under their own credentials. The backend coordinates people, plans, memory and review
state — it never receives repository source, prompts, transcripts or provider credentials. Code moves
through Git; coordination moves through durable events.

### 2.2 The problem

Coding agents now run well on a single machine. Working on them *together* is still improvised: paste a
diff into chat, screenshot a terminal, ask "what are you on right now?", hope two agents did not edit
the same file, and lose every decision the moment the session ends. The obvious fix — put the code in
a cloud IDE — gives up the thing that makes local agents good: your machine, your checkout, your
credentials, your privacy.

The gap this product fills: **coordination for local agents, without the backend ever holding your
source.**

### 2.3 Goals

Each goal is written so a checkpoint gate can test it.

| # | Goal | What proves it |
|---|---|---|
| G1 | Two people and their agents work in one session without source leaving either machine | network instrumentation shows no repository content in backend traffic (CP4) |
| G2 | Coordination is visible — who is on what, what is blocked, what just changed | Mission Control shows participants, lanes, plan, activity (CP3) |
| G3 | Decisions survive the session as reviewable, anchored, freshness-aware records | approved memory is attributable, stale when its anchor moves, excluded when unverifiable (CP7) |
| G4 | Code moves through Git, never through the backend | immutable snapshots, base-aware three-way merge, both sides preserved on conflict (CP6) |
| G5 | Every integration states what it can actually do | capability manifest per adapter; unsupported actions visibly unavailable (CP5) |
| G6 | The editor is still a normal editor when collaboration is offline | activation and editing work with no bridge, no network (CP1) |

### 2.4 Who it is for, and the loop they run

Small teams working on the same repository, each person running their own local agent. The first
pilot target is deliberately two people — the smallest unit where coordination is real — and the loop
they run is:

1. sign in and join a workspace through a constrained, expiring invite;
2. open the same session and coordinate a **human-approved** plan;
3. run separate local OpenCode / Codex / Claude Code lanes in isolated worktrees;
4. see attributable status, presence, comments and explicitly shared artifacts — never private
   transcripts by default;
5. inspect the bounded local context an agent will receive before it runs;
6. publish an immutable Git snapshot for review;
7. fetch, preview, apply or manually resolve incoming changes without losing either side;
8. recover from disconnects, retries, provider failure and interrupted Git operations.

### 2.5 The three decisions that make it different

**Memory is evidence, not authority.** A memory item is a bounded statement with typed claims, anchors
to files/symbols/commits, an author and a confidence — not a chat log. It is checked against the current
checkout before it is relied on, and a stale anchor excludes it with a reason rather than silently
feeding an agent something wrong. Nothing is ever overwritten: a conflict set names both sides and a
resolution records which one was accepted.

**Snapshots, not keystrokes.** Sharing happens through immutable Git commits with a recorded base and a
three-way merge, reviewed before apply. There is no CRDT, no live co-editing, and no pretence that
"shared" means "instant". A conflict preserves both versions and hands the user a choice.

**Capability honesty.** Agents differ. An adapter declares what it can actually do — structured events,
approvals, cancellation, resume, model selection, transcript export, memory delivery — and anything it
cannot do is shown as unavailable rather than simulated. The same rule applies to the platform itself:
`memoryContext: false` means the start package must be delivered as a visible first-turn message or
reported unavailable, never claimed as hidden system-level injection.

### 2.6 What "done" means for the MVP

The MVP is complete when two people on supported computers can invite each other, open the same
session, coordinate separate local agent lanes, see a human-approved shared plan and safe code-context
results, publish and review Git-backed snapshots, apply clean changes, resolve conflicts without lost
work, and recover after disconnects — **while the backend never receives repository source by default**.

That is a gate at CP8, not a demo. Until then, "the screens exist" is not progress; the exit evidence
is.

### 2.7 Explicit non-goals

Recorded so scope does not creep back in. Each of these is a deliberate exclusion, not a missing
feature.

- Server-hosted agents, shared provider keys, or any server-side agent execution.
- A cloud code filesystem, automatic source upload, or cloud-first indexing/embeddings.
- Full transcript synchronisation, or silently pooling private agent conversations.
- CRDT / co-editing / same-file keystroke mirroring.
- Universal Git-host, language, agent, OS or extension compatibility.
- Automatic cross-lane task decomposition, or autonomous merging.
- Chat-first chrome, an agent marketplace, animated avatars, elaborate dashboards.
- Billing, public project discovery, custom Git hosting, browser or remote IDE clients.
- Any claim of end-to-end encryption unless key custody makes it true and it is independently reviewed.

### 2.8 The constraints that shape every decision

These are non-negotiable and appear as stop conditions throughout the roadmap.

1. **Source, prompts, transcripts and provider credentials never reach the backend or the logs.**
   Logs carry IDs, timings, counts and result codes only.
2. **Local execution by default.** The participant's own installation, account, credentials and
   approval controls. The cloud never approves or runs anything.
3. **No silent overwrite.** Immutable snapshots, known bases, preview, three-way merge, both sides
   preserved on conflict.
4. **Advisory, not locking.** Overlap warnings and leases help coordination; they are never a
   correctness lock, and expiry can never lose work.
5. **Persist before broadcast.** Realtime is a notification and presence path, never the record of
   truth.
6. **Every write and every channel is authenticated, workspace-scoped, authorized and idempotent**, and
   covered by tenant-isolation tests.
7. **Contracts validate at runtime on both ends.** `packages/contracts` owns every wire shape.
8. **The editor fork stays close to upstream.** Product behaviour lives in the extension and the local
   bridge; a core patch needs an approved ADR.

---

## 3. What exists, package by package

### `packages/contracts` — the wire-shape authority (dependency leaf: `zod` only)

Every request, response, event and domain record is a `zod` schema validated at runtime on both ends.
237 tests. Includes:

- identity/workspace/invitation/audit shapes;
- coordination contracts: intents, claims, handoffs, checkpoints, ordered events, and a
  `coordinationResourceKindSchema` that includes `"memory"`;
- memory contracts: 5 scopes, 7 kinds, 8 statuses, 19 entity kinds, a closed 17-value relation
  vocabulary, 5 anchor kinds (file/symbol anchors require a 64-hex content hash), a secret pattern
  screening the one free-text field;
- 12 memory event types with strict payloads and actor rules;
- agent capability manifest, extended with `memoryContext` and `structuredMemoryProposals`, both
  defaulting to `false`;
- the repository identity proposal: `canonicalizeRemoteUrl` (one notion of "the same repository"),
  `proposeRepositoryIdentity` (six states, each of which is the person's next action), and the
  `git.identity` bridge command.

### `packages/db` — plain-SQL migrations, injected executor, **no `pg`**

Ten migrations, 47 tests. The runner takes an injected executor and keeps a `schema_migrations`
ledger, so the package has no database driver of its own — `apps/api` owns `pg`.

| Migration | Adds |
|---|---|
| `0001_identity_workspace` | users, devices (registry shape), workspaces, memberships |
| `0002_repository_invitations_audit` | repository_links, invitations, audit_events |
| `0003_device_tokens` | turns devices into sessions: workspace_id, role, hashed token pair, expiries |
| `0004_credentials_and_challenges` | account_credentials, email_challenges (both account-scoped) |
| `0005_row_level_security` | RLS on memberships, invitations, audit_events, repository_links |
| `0006_account_and_session_shape` | users.email_verified_at, nullable display_name, nullable device workspace/role |
| `0007_pre_membership_lookup` | three narrow policies for reads that happen before membership exists |
| `0008_context_setting_null_safety` | replaces the uuid casts in six policies with `nullif(..., '')::uuid` |
| `0009_repository_confirmation` | repository_links gains confirmed_by, confirmed_at, confirmed_head |
| `0010_durable_control_plane` | sessions, session_participants, lanes, plan_steps, step_dependencies, activity_events, outbox_events — RLS on all seven; the log carries a per-workspace AND a per-session sequence (§6.13) |

### `packages/collaboration-domain` — the pure coordination engine

288 tests. Intents, claims, FIFO queueing, approvals, handoffs, pause/checkpoint, transfer, ordered
replay. Plus the Safe Parallel Change slice: `session.ts` (one goal, one base commit, pre-authorized
principals), `lanes.ts` (lane registry — writes no engine state, emits no events), `context-package.ts`
(shared session context), `delivery.ts` (durable-first bus and client cursor).

It also owns the **authorization seam**: `identity/authorize.ts` (role × action × resource, fails
closed), `identity/memory-scope.ts` (which role may read or write which memory scope) and
`identity/memory-policy.ts` (`createRoleMemoryPolicy` — the only implementation of the `MemoryPolicy`
interface, composing the two rules above).

`engine.ts` is the single coordination authority and the only event producer. The delivery bus fans out
exactly `CoordinationResult.events`, so "broadcast only after commit" holds by construction.

### `packages/memory-core` — memory projection and freshness

66 tests. Deterministic event-sourced projection (`apply`, `applyBatch`, `snapshot`, `eventsAfter`,
`rebuild`), anchor freshness resolver, conflict sets, graph projection (recomputed, never persisted),
and MemPalace import/export.

It has **no default authorization policy**. `MemoryPolicy` is re-exported from `packages/contracts` for
compatibility, and the only implementation is `createRoleMemoryPolicy` in
`collaboration-domain` — see §5.3.

Guarantees: every id is `sha256(namespace|fields)` truncated and formatted as a UUID; every collection
is sorted before it leaves; replaying a stream rebuilds an identical snapshot; a repeated `eventId`
with an identical payload is a no-op, a reused id with different content is rejected.

### `packages/context-core` — the agent-start prompt package

31 tests. `buildAgentStartMemoryPackage` produces the `memory-operating-v1` prompt (six sections, frozen
prose), the approved-memory manifest, the context manifest, and a `promptHash`. Budgets: 50 items,
32,000 approximate bytes; free text truncated at 1,000 characters. Every exclusion is recorded with a
reason code (`not_approved`, `stale`, `rejected`, `archived`, `superseded`, `scope_denied`,
`over_budget`) — nothing is silently dropped.

`scopePolicy` on `MemoryContextPolicy` is **required**, and the runtime fallback denies everything.
Selection applies two gates: `sameIdentity` (addressing — workspace, session, lane) and the policy
(authorization). Only the second is the caller's to supply.

### `packages/agent-core` — the agent-adapter contract and its fake

23 tests. The frozen `AgentAdapter` (CP5.1): `detect`, `capabilities`, `start`, `send`, `stop`,
`events` — six methods, and the capability manifest beside them. `start` takes rendered
**instructions**, never the agent-start package: the package carries the manifest, ADR-0006 says the
agent is told memory only, and an interface that took the package would permit an adapter to put the
manifest into the prompt. Every optional input a manifest can gate (`model` → `modelSelection`,
`resume` → `resume`, an approval message → `approvals`, an event richer than coarse status →
`structuredEvents`) is **refused** with `unsupported_capability` when the manifest denies it — the
roadmap's "approval/resume is simulated" stop condition, made testable.

The fake provider (CP5.3) is a scripted, clock-injected, timer-free implementation with the ten
roadmap fixtures: progress, approval, file changes, completion, failure, hang, duplicates, crash,
cancel, resume. It drives its script ahead of the consumer into a buffer and parks at a pause —
because a provider waits for an approval whether or not anyone is reading. The endings are four
different facts: finished, failed (`session_error` + finish), crashed (`session_error`, no finish),
cancelled (`session_finished(cancelled)`).

### `apps/api` — the API

422 tests: **422 pass with `DATABASE_URL`**, 374 pass / 48 skip without it. `node:http`, no framework.

- **Auth:** nine routes — register, email/verify, sign-in, OTP request/verify, password reset
  request/complete, refresh, sign-out. Plus a `fixture-session` seam gated behind
  `CODEHAVEN_ALLOW_IDENTITY_HEADERS`, answering `unsupported` without it.
- **Passwords:** Argon2id at OWASP parameters via `@node-rs/argon2` (prebuilt bindings, no node-gyp).
- **OTP:** six-digit codes stored as an **HMAC-SHA256 keyed hash**, never a plain digest — 10⁶
  possibilities would be reversible from a leaked table. Compared with `timingSafeEqual`; consume is
  atomic; a successful sign-in resets the failure counter.
- **Devices:** opaque bearer tokens, sha256-hashed at rest, single-use refresh rotation as a
  compare-and-swap on the presented refresh hash. A device whose membership was removed is refused even
  before its token expires — which is a second read, not a join (§6.19).
- **Workspaces:** create (caller becomes the single owner), list, member add/remove. A membership may
  never carry `role: "owner"` — `workspaces.owner_user_id` is the one owner.
- **Invitations:** 32-byte base64url tokens, hash-only storage, atomic accept (decide-and-increment in
  one guarded `update`), uniform failures for unknown/expired/revoked/exhausted, revoke and regenerate,
  rate limits, audit events.
- **Presence:** two routes — a heartbeat (`POST /presence`, an upsert, answered `200`) and a live list
  (`GET /presence`, optionally narrowed to a session). It is a lease with an expiry, never an event,
  and the service has no `ActivityPort` to write to.
- **Comments:** three routes on a session — create, list (filterable by step, resolved hidden by
  default), resolve. The anchor is a plan step at a version, an activity event, or a repository-relative
  path at a commit; the state is computed from the target's current shape, never stored.
- **Sessions, lanes, plans, activity:** seventeen routes. A session create is two rows in one
  transaction; a plan step write is a compare-and-set whose conflict carries the row that won; the
  activity cursor reports `nextCursor`, `latest` and `caughtUp` rather than making the client subtract;
  a dependency that would close a cycle is refused inside the inserting transaction.
- **Realtime:** `POST /v1/realtime/ticket` mints an HMAC-signed, 2-minute, workspace-scoped ticket after
  a live membership re-check, carrying no role, and `GET /v1/workspaces/:id/events` is the SSE stream
  that consumes it — re-reading the membership every 5 s and closing itself, after one `revoked` frame,
  when that membership is removed.
- **Persistence:** fourteen ports, every one backed by Postgres (`apps/api/src/adapters/postgres*.ts`)
  and by a memory twin used as the executable statement of the port contract.
- **Audit:** append-only, six actions (`invite.create/accept/revoke`, `member.add/remove`,
  `workspace.create`, `session.create/end`, `session.participant.add/remove`), metadata limited to
  identifiers, roles and counts.

### `apps/local-agent-bridge` — the local companion

63 tests: 36 pass, 26 fail **on Windows only** (see §7), 1 skipped by platform. Authenticated IPC over
a Unix domain socket, process launch by argument array (never a shell string), local Git operations, and
`workspace-state.ts` — the **only** producer of `LocalWorkspaceState` (`headCommit`, `fileHashes`,
`changedPaths`), which is the input the memory freshness resolver consumes.

### `apps/desktop-extension` — the editor shell

95 tests passing, 11 failing on Windows. Activation, workspace detection, the collaboration view,
status bar, the coordination presentation model, and the bridge client.

### `tests/integration` and `tests/e2e`

- `tests/integration` — 57 tests (43 pass, 14 fail on Windows): bridge round-trip, coordination
  two-lane, protocol gate, the memory↔coordination cross-system suite, and the Safe Parallel Change
  nine-step acceptance run.
- `tests/e2e/extension-shell` — four editor-hosted states: normal workspace, empty window, multi-root,
  and offline (no bridge running). Untrusted is a recorded limitation rather than a hosted test, because
  the launcher cannot put stock VS Code into an untrusted workspace. **Executed in CI under xvfb, all
  four passing** (§6.35); still never run on this machine, which has no display.

---

## 4. How CP2 is implemented

### 4.1 Identity is first-party

CodeHaven owns the identity. Email + password (Argon2id) + email OTP. The authority is
`docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md`, which reversed an earlier
cloud-IdP decision. A device session is **user-scoped until a workspace is selected**; `authorize()`
fails closed on a workspace mismatch, so an unselected session is denied every workspace-scoped action.

### 4.2 Roles are four

`owner | editor | commenter | viewer`. The backend blueprint's three-role shorthand loses to the
roadmap and the contracts. `authorize(actor, action, resource)` is the single decision point and fails
closed on an unknown action or resource.

`authorize()` is wired into API routes — **but not** on invite accept/preview or `POST /v1/workspaces`.
Those three have no prior membership to authorize against: the acceptor is not yet a member, and
creating a workspace is what makes the caller its owner. Token possession is the only gate there.

### 4.3 The tenant boundary is row-level security

`0005` puts `memberships`, `invitations`, `audit_events` and `repository_links` under RLS with
`force row level security`, keyed on `codehaven.workspace_id`. Every policy reads
`current_setting('codehaven.workspace_id', true)`, which returns NULL when unset — and a comparison
against NULL is never true. So **a connection with no context matches no rows**: forgetting to set it
denies access rather than granting it.

`audit_events` gets one policy per command (`select`, `insert`) instead of `for all`, so UPDATE and
DELETE affect zero rows: an audit trail cannot be rewritten or erased through the application's
connection.

`workspaces` is deliberately unpoliced: a policy that asks `memberships` whether the caller belongs
would recurse ("infinite recursion detected in policy"). `users`, `devices`, `account_credentials` and
`email_challenges` are unpoliced because they are the authentication path — sign-in reads them before
any workspace exists.

### 4.4 Two reads happen before membership exists — ADR-0002

The workspace list spans workspaces, and invite preview/accept run before the invitee is a member.
Neither can supply one workspace context. `0007` adds three narrow policies:

| Policy | Table | Command | Keyed on |
|---|---|---|---|
| `memberships_self_read` | memberships | select | `codehaven.user_id` |
| `invitations_token_read` | invitations | select | `codehaven.invitation_token_hash` |
| `invitations_token_accept` | invitations | update (using + with check) | `codehaven.invitation_token_hash` |

**A `security definer` function would not have worked.** `force row level security` applies to the
table *owner*; only a superuser or a `BYPASSRLS` role escapes. The API connects as the role that owns
the tables and no second role is provisioned, so a definer function would be policed exactly like its
caller — an exemption that enforces nothing. Making it real needs a `BYPASSRLS` owner plus a second
connection identity, which is a deployment change nobody has taken.

### 4.5 Persistence is behind sixteen ports

`apps/api/src/ports.ts` defines sixteen ports, each mapped to the statements an adapter can run —
mostly one, and the four control-plane ports where the transaction is the point:

| Port | Store | Notable invariant |
|---|---|---|
| `TokenPort` | devices | rotation is a CAS on the presented refresh hash; `removedAt` is read from `memberships` in a second lookup, because that table is policed and a join outside a tenant context returns nothing |
| `MembershipPort` | memberships | unknown workspace and non-member are indistinguishable |
| `MembershipWritePort` | memberships | re-adding a removed member reactivates the one row |
| `WorkspacePort` | workspaces | the list joins live memberships only |
| `InvitationPort` | invitations | **accept is atomic in the port, not the service** |
| `AuditPort` | audit_events | insert only; no read, update or delete |
| `RepositoryLinkPort` | repository_links | one deterministic row per workspace |
| `AccountPort` | users | one address, case-insensitive uniqueness |
| `CredentialPort` | account_credentials | reset clears the counter and the lock |
| `ChallengePort` | email_challenges | consume is one guarded update |
| `SessionPort` | sessions, session_participants | **create writes both rows or neither**; close and removal keep the first timestamp |
| `LanePort` | lanes | a heartbeat moves `agent_status` only, never `coordination_state`, and never a lane that left |
| `PlanPort` | plan_steps, step_dependencies | `replaceStep` is a CAS on `version`; **`addDependency` evaluates the cycle rule inside its own transaction** |
| `ActivityPort` | activity_events, outbox_events | **`append` allocates one sequence and validates the other in one locked step**, and writes the queue row with the event |
| `CommentPort` | comments | **the anchor is a record, not a pointer**: it stores the version it was written against, and `anchored`/`outdated`/`orphaned` is derived on read |
| `PresencePort` | presence | **a lease, not a record**: `touch` upserts one row per person per channel, and `list` decides liveness by comparing `expiresAt` with the reader's clock |

`acceptInvitation` living in the port is the load-bearing decision: a read-then-write accept in the
service would let two concurrent submissions of one token both read `use_count = 0` and both write `1`,
burning two uses on a single-use invite. The adapter makes the decision and the increment one
statement, and zero rows collapses unknown/expired/revoked/exhausted into one `undefined`.

The four control-plane ports follow the same principle for a different reason: what they need is not one
statement but one *transaction*, and a service cannot express that without a unit of work every caller
could misuse. ADR-0005 records the four decisions and what each one costs.

---

### 4.6 CP2.5 — repository identity comes from the checkout, and a person confirms it

The workspace has to know which repository it is for, and the only trustworthy source is somebody's
local checkout. So the identity is derived locally, shown, and recorded only after a person confirms
it — nothing about the repository is uploaded, and no fetch is performed.

**One notion of "the same repository".** `canonicalizeRemoteUrl` in `packages/contracts` folds
`git@github.com:org/repo.git`, `https://github.com/org/repo.git` and `ssh://git@github.com/22/org/repo`
into `github.com/org/repo`. Two people who cloned over different transports can therefore link one
workspace. It lives in `contracts` because the bridge proposes and the API compares: a second copy in
either app would drift, and a drifted normalizer links a workspace to a repository nobody chose.

**A credential cannot survive it.** An HTTPS remote can carry a personal access token
(`https://user:ghp_xxx@host/repo.git`). The canonical form has nowhere to put one, and the wire schema
refuses any value that is not already canonical — so the token cannot reach the API, the audit row or
a log even if a caller forgets to strip it. That is the single most important test in the slice.

**Six states, each of which is the next action:**

| state | what the person has to do |
|---|---|
| `ready` | confirm the identity shown |
| `no_repository` | open a repository |
| `no_remote` | add a remote |
| `unsupported_remote` | replace the remote with one we can read |
| `multiple_remotes` | choose which remote identifies the workspace |
| `detached_head` | check out a branch |

`origin` wins when several remotes exist — the convention git itself uses — and the proposal still
carries every remote so another can be confirmed instead. With no `origin` there is no convention to
lean on, so the person is asked rather than handed the first entry of a list whose order means nothing.

**Confirmation is an approval, and changing it is a decision.** `POST /v1/workspaces/:id/repository`
requires `workspace.update` (owner-only; the matrix already has an action for changing the workspace
record, so no new action was invented). Re-confirming the same identity is idempotent. A *different*
identity is refused with `409 conflict` unless the caller sets `replace` — never silently overwritten —
and the stored identity is left untouched by the refusal.

**Provenance is recorded** (migration 0009): `confirmed_by`, `confirmed_at`, and `confirmed_head`, the
commit the person was looking at. That is what makes the record checkable later without storing a byte
of source.

## 5. The memory fabric and the coordination engine

### 5.1 The one real seam

A memory item is a coordination resource:

```ts
coordinationResourceKindSchema = z.enum(["file", "directory", "memory", /* … */ "git"])
```

Its key is the memory id, and `resourcesOverlap` treats it as overlapping **only** on an identical key.
Everything else follows from the ordinary claim machinery: exclusive memory writes queue behind one
lane, shared reads run concurrently, a write against a held read waits. There is no memory-specific
branch in the engine.

Four durable event types exist for memory-shaped coordination (`memory.intent.published`,
`memory.claim.requested`, `memory.claim.approved`, `memory.checkpoint.decided`). They validate; nothing
emits them.

### 5.2 What is *not* wired

| Claimed flow | Reality |
|---|---|
| Creating a memory item creates a coordination intent | No — `memory-core` has no dependency on `collaboration-domain` |
| A coordination decision drives memory lifecycle | No — `decideCheckpoint` never touches memory |
| A unified conflict resolver spans both systems | No — memory has conflict *sets*, the engine has resource *overlap*; never reconciled |

The cross-system suite composes both systems **in the test**. That is a legitimate test of the seam; it
is not evidence of automatic wiring.

### 5.3 The duplicated authorization rule — fixed 2026-10-24

This was the defect that mattered: "who may read, propose, approve or archive a memory in scope X"
existed twice, and the copy in the path was the wrong one.

| Implementation | Shape | Consumers |
|---|---|---|
| `authorizeMemoryScope` — `collaboration-domain/src/identity/memory-scope.ts` | role-ranked, owner-aware, denies removed actors | **none** outside its own test |
| `createDefaultMemoryPolicy` — `memory-core/src/policy.ts` | scope-aware but role-blind; `canPropose` always true, `canApprove` accepted any user/system | the fallback inside `selectMemoryForContext` |

The permissive one was in the path, and the cross-system suite passed `memoryPolicy: {}`, so it never
exercised the role rule either. A viewer approving workspace memory passed every test in this
repository.

Now there is one implementation and no default:

| Piece | Where |
|---|---|
| `MemoryPolicy` (the interface) | `packages/contracts/src/memory-policy.ts` — the leaf both sides already depend on, so no new package edge |
| the scope rule | `authorizeMemoryScope` |
| the approval rule | `WORKSPACE_ACTION_MATRIX` (`memory.approve`, `memory.archive`) |
| **the only implementation** | `createRoleMemoryPolicy` — composes the two, plus "only a human settles" |
| the consumer | `selectMemoryForContext` — `scopePolicy` is **required**; the runtime fallback denies |

`createDefaultMemoryPolicy` is deleted, not deprecated: leaving a second implementation around,
even named as a fixture, is how the first one survived.

**Two rules disagreed, and the stricter one won.** Wiring this made a latent conflict executable for
the first time:

```
authorize(editor, "memory.approve", memory)                 -> denied   (matrix: owner-only)
authorizeMemoryScope(editor, "workspace_shared", "write")   -> allowed
```

`authorizeMemoryScope` has only `read` and `write`, so its "write" covers both *proposing content* and
*settling it* — two acts the matrix keeps apart (`memory.propose` is not-viewer, `memory.approve` is
owner). Settling a shared memory therefore goes through the matrix; proposing stays on the scope rule,
which is stricter there anyway (editor for workspace memory, commenter for session memory). Private
scopes are decided by ownership alone — a commenter's own note is not a workspace approval. A test
pins the *agreement* between the two authorities rather than restating either.

**What the policy does not do.** It answers authorization, not addressing. Whether an item belongs to
the caller's workspace, session or lane is `sameIdentity` in `context-core`, applied first. Both gates
must pass — a fact that was previously invisible because the permissive default made the second gate
look like the only one.

---

## 6. This session's work (2026-10-24)

### 6.1 Postgres adapters for every remaining port

Before this session only `devices` and `memberships` had a Postgres implementation. Now all ten do:

| File | Lines | Ports |
|---|---|---|
| `adapters/postgres.ts` | 271 | devices, memberships, composition |
| `adapters/postgres-context.ts` | 115 | the context helpers (no ports) |
| `adapters/postgres-workspaces.ts` | 97 | workspaces |
| `adapters/postgres-invitations.ts` | 280 | invitations, membership writes, audit, repository links |
| `adapters/postgres-credentials.ts` | 356 | accounts, credentials, challenges |

`createPostgresPorts` returns a `PostgresPorts` with all ten, and `createPostgresPortsFromUrl` builds
one from a connection string.

**The context discipline is the design.** `set_config(..., true)` is transaction-local, so it must
travel in the same transaction as the statement that needs it — two autocommit calls on a pooled
connection are not guaranteed to reach the same backend, and a session-scoped setting would leak to
whichever caller borrows that connection next. Every policy-gated statement goes through one helper:

| Helper | Setting | Used by |
|---|---|---|
| `inWorkspace` | `codehaven.workspace_id` | every workspace-scoped read/write |
| `asUser` | `codehaven.user_id` | the cross-workspace membership list |
| `withInvitationToken` | `codehaven.invitation_token_hash` | preview and atomic accept |
| `inTransaction` | none | challenge issue (delete + insert) |

The setting **name** is interpolated from a closed union and only the value is bound, so the emitted
statement stays human-readable and the recorded-statement tests can match it; nothing caller-supplied
can reach the SQL text.

### 6.2 Schema corrections — migration 0006

Three places where the schema could not store what the ports already described. None was reachable
before, because no adapter wrote these rows.

1. `users` had no `email_verified_at`. `markEmailVerified` is one `update`, and sign-in refuses an
   unverified account, so the column is load-bearing.
2. `users.display_name` was `NOT NULL` against an optional port field.
3. `devices.workspace_id` and `devices.role` were `NOT NULL`, but `TokenPort.issue` deliberately
   supports a **user-scoped** device — creating a workspace requires a session, so a device that had to
   name a workspace at birth could never bootstrap one. `saveDevice` would have raised 23502 on the
   first such session. **This was a live bug**, not a hypothetical.

**A `normalized_email` column was planned and then dropped.** `findByNormalizedEmail` needs an indexed
equality lookup, and `0001` already created exactly that: `users_email_lower_key on users (lower(email))`.
`normalizeEmail` is `trim().toLowerCase()`, the service applies it before every call, and
`createAccount` stores that form. So `where lower(email) = $1` is an index scan on an existing index,
and it enforces case-insensitive uniqueness on the way in. A second column would mirror it for no extra
guarantee — and a `NOT NULL` one with no default would have broken every fixture that inserts
`(id, email, display_name)`, including the RLS integration test.

### 6.3 `revokeInvitation` gained the workspace id

The port was `(invitationId, at)`. Under RLS that update matches zero rows — there is no tenant context
to set — so revocation would have reported success having changed nothing. The port is now
`(workspaceId, invitationId, at)`, and the memory adapter checks the workspace too, so both adapters
answer an id from another workspace the same way.

### 6.4 ADR-0002 — pre-membership lookups

Written to record why `security definer` cannot work here and what replaced it (§4.4). Also records
what the decision does *not* do: it does not make the database enforce the role matrix, and a
superuser or `BYPASSRLS` CI role would make every policy test vacuous.

### 6.5 Tests

| Suite | Tests | Runs here |
|---|---|---|
| `apps/api/test/adapters/postgres-ports.test.ts` | 30 | **yes**, all pass |
| `apps/api/test/adapters/postgres-ports-live.test.ts` | 10 | **no** — needs `DATABASE_URL` |
| `packages/db/test/policies.test.ts` (extended) | 5 new | **yes**, all pass |

The 30 fake-pool tests pin, for every method: the statement, the parameter order, and **which context
setting it runs under**. An edit that drops a setting, swaps two parameters, or moves a guard out of a
WHERE clause fails there instead of silently returning zero rows in production.

The 10 live tests cover the full surface against a real Postgres: workspace create/find/list, removed
membership leaving the list, reactivation not inserting a second row, preview and accept by token hash
alone, revoked and expired invites refused, audit append-only, account create/find/verify, credential
throttle and reset, and a one-time code spent exactly once. They seed policed tables **through** the
workspace context, so they stay valid under a non-superuser CI role instead of passing vacuously.

`policies.test.ts` now parses every migration, not just `0005`, and holds the three exemptions in an
explicit allow-list with their exact predicates. A fourth exemption, or a changed predicate, fails the
suite.

### 6.6 ADR-0003 — the CP2 realtime clause

CP2's exit gate required that a revoked member "cannot continue receiving authorized realtime data".
That needs a live channel, and none exists — the ticket route mints a credential nothing consumes.
Building a throwaway transport would certify code scheduled for replacement at CP3.4.

The criterion is **split, not dropped**: CP2 keeps the provable half (the ticket route re-reads live
membership at mint time, refuses a removed member and a user-scoped session, carries no role, expires in
two minutes), and CP3.4 plus CP3's exit gate carry the socket-close half verbatim. The risk window is
bounded by construction — nothing leaks through a channel that does not exist — and the deferral binds
on any transport that ships early.

### 6.7 The planning pass

Reconciled six planning documents against the code. Produced
`docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` (waves A–F) and found the
duplicated authorization rule (§5.3). Fixed five stale status claims:

| Document | Said | Now |
|---|---|---|
| roadmap checkpoint table | CP2 "not started" | in progress; CP2.1–CP2.4 built |
| `implementation-plan.md` | Phase 0 not started, `docs/architecture/` does not exist | in progress; seven documents exist |
| `implementation-plan.md` | Phases 2–3 not started | Phase 2 in progress, Phase 3 modelled only |
| handoff §2.2 | `packages/db` has three migrations | seven |
| `shared-memory-fabric.md` §6 | T7 blocked by CP2 identity | blocked by CP3's event store + three missing memory tables |

Also corrected "eight auth routes" to nine, and retired the ADR number reservation that had already
collided once.

### 6.8 The first real database run — and the bug it found immediately

Docker's daemon is not available on this machine, so a PostgreSQL 16 cluster was started from the
`@embedded-postgres/windows-x64` binaries (installed outside the repository, in a scratch harness) and
provisioned exactly as CI does: `codehaven` with `nosuperuser nobypassrls createrole`, owner of
`codehaven_test`. This is the same role shape the CI job creates, so a superuser cannot make a policy
test pass vacuously here either.

**The ten live port tests had never executed. On first contact, seven failed — and six of them for one
reason that no in-process test could have seen.**

```
set_config('codehaven.workspace_id', <uuid>, true)   -- transaction-local
commit
current_setting('codehaven.workspace_id', true)      -->  ''      (not NULL)
current_setting('codehaven.workspace_id', true)::uuid
  ERROR: invalid input syntax for type uuid: ""
```

The transaction-local setting is undone at commit, but the **placeholder it defines is not**: Postgres
resets a custom GUC to the empty string rather than removing it. So from the second transaction onward
on any pooled connection, `current_setting(name, true)` stops returning NULL — and a bare `::uuid` cast
raises 22P02. The documented fail-closed property ("no setting, no rows") therefore held only for a
connection that had never carried a context, which after the first workspace-scoped transaction is no
connection at all.

It is the opposite of a leak — the query errors instead of returning rows — but it is the opposite of
the invariant too: forgetting the context became a 500 rather than a denial, and every pooled
connection was permanently in that state.

**Fix — migration `0008_context_setting_null_safety.sql`.** Six policies dropped and recreated with
`nullif(current_setting(name, true), '')::uuid`, so both "never set" and "reset" cast to NULL and the
comparison filters. The two token policies from 0007 are untouched: they compare as text, `''` never
equals a 64-hex digest, and they already failed closed. A regression test in the live suite asserts the
property directly, and `policies.test.ts` gained a mechanical guard: no policy may cast a context
setting without `nullif`.

`policies.test.ts` also had to learn to **replay** migrations rather than read each file in isolation —
0008 drops and recreates policies by name, so the union of the files is not the effective schema. It
now applies `create`/`drop` in version order and asserts against the surviving definition, and the
isolation script sets the setting to `''` explicitly to assert the fix end-to-end.

### 6.9 Two test defects the live run exposed

- **The reactivation test counted rows without a tenant context.** `select count(*) from memberships`
  on the bare pool sees zero rows under RLS, so the assertion would have passed for the wrong reason on
  any database — it now runs inside `inWorkspace`.
- **The account test asserted a lookup the design does not offer.** It claimed a mixed-case address
  reaches the row, but both adapters do an exact equality on the *normalized* form and the service
  normalizes before every call (`normalizeEmail` is the single normalization point). The test now
  asserts what is true and what actually protects the invariant: a normalized lookup finds the row, a
  non-normalized argument finds nothing, and a second registration differing only by case is refused by
  `users_email_lower_key`. Correcting the test preserved the invariant rather than weakening it.

### 6.10 Wave C — one authorization rule for memory

`MemoryPolicy` moved to `packages/contracts` (type-only, no new runtime dependency, no ADR).
`createRoleMemoryPolicy` is the only implementation; `createDefaultMemoryPolicy` is deleted rather than
deprecated. `scopePolicy` is required on `MemoryContextPolicy` and the runtime fallback denies. The
cross-system suite now builds the policy from a real workspace role and asserts that viewer, commenter
and editor are all refused workspace-memory approval while the owner is allowed.

Wiring it exposed a conflict between two rules that had never been executable together — §5.3 records
it, and the stricter rule won. Verified: 16 new policy tests, all four roles, plus agreement assertions
against both underlying authorities.

---

### 6.11 Wave B1 — CP2.5, repository identity confirmation

Built contract-first, in four pieces, each with fixtures before the next (detail in §4.6):

| Piece | Tests | What they prove |
|---|---|---|
| `packages/contracts/src/repository.ts` | 19 | three transports collapse to one identity; a credential cannot survive canonicalization; the canonical form is idempotent; a relative path is refused; every proposal state is a legal wire shape |
| `apps/local-agent-bridge/src/commands/git.ts` — `git.identity` | 9 | real throwaway repositories: one remote, no remote, no repository, origin over another remote, two remotes without origin, detached HEAD, an unborn branch, an unreadable remote |
| `apps/api/test/repository-identity.test.ts` | 12 | owner confirms and reads back; editor reads but cannot confirm; a stranger is refused; re-confirmation is idempotent; a changed identity is a 409 until `replace`; a raw or credential-bearing URL is refused and stores nothing; a malformed body is refused rather than defaulted |
| live Postgres | 2 | the replacement really replaces (one row, not two), and a confirmation in one workspace is invisible from another |

Three canonicalization bugs were found by the tests rather than by reading:

1. the file-path cleaner stripped the leading slash, so `/srv/git/haven` became `file:srv/git/haven`
   and re-canonicalized as a host called `file` — the function was not idempotent;
2. `host:port/path` is the same shape scp uses for `host:path`, so a non-default port made the form
   ambiguous. Resolved by keeping the scheme when the port is non-default — an explicit rule beats a
   heuristic that could silently merge two different servers;
3. a relative path reached the `host/path` branch and produced the identity `../haven`. A hostname
   shape check (dot-separated labels) is what refuses it.

Also updated: the contracts barrel test, which pins the exact export list — it caught the new exports
before anything else did.

### 6.12 Wave B3 — the CP2 evidence bundle

`docs/evidence/2026-10-24-cp2-exit-gate.md`. One row per exit-gate criterion: the criterion verbatim,
the command, the result that command actually produced, and the tests that carry the claim. Every
number in it came from a run on that date, not from a status table.

| Criterion | Command(s) | Result |
|---|---|---|
| workspace + constrained expiring invite | `workspaces`, `invitation-routes` | 30 pass |
| second user previews, accepts, role-scoped actions | `invitation-routes`, `authorize` | 20 + 100 pass |
| reuse / expiry / revocation / brute force | `invitation-routes`, `invitations`, `ratelimit`, `credentials/accounts` | 54 pass |
| cross-workspace IDs reveal nothing | `workspaces`, `invitations`, `auth-routes`, live Postgres | 35 + 13 pass |
| revoked members lose access; ticket minting | `realtime`, `invitation-routes` | 13 + 20 pass |
| audit without raw secrets | `audit`, `invitation-routes`, `workspaces`, `auth-routes` | 46 pass |

The bundle also records the five stop conditions (none triggered) and five things it does **not**
prove — the unrun CI job, the `psql`-gated RLS script, the editor smoke tests, anything about source
privacy (that is CP4's), and anything about realtime delivery (ADR-0003).

**Two findings the bundle forced into the open rather than smoothing over:**

1. `packages/db/test/policies.test.ts` **fails locally with `DATABASE_URL` set**, because it drives
   `psql` and this machine has no `psql` binary. It is not counted as passing evidence; the criterion
   stands on the twelve assertions that did run. This is the same class of problem as a silently
   skipped suite, and the answer is the same: name it, do not let it read as green.
2. The CP2 gate is satisfied but the **CI job that reproduces the database half has never executed**.
   That is a reproducibility gap, not an evidence gap — the evidence is real, it just is not yet
   repeatable by a machine that is not this one.

### 6.13 Wave D1 — the durable control plane's schema

`packages/db/migrations/0010_durable_control_plane.sql`. Seven tables, derived from types that already
existed rather than invented for the store: `sessions` and `session_participants` from `SessionRecord`,
`lanes` from `LaneRecord`, `plan_steps` and `step_dependencies`, `activity_events`, `outbox_events`.
All seven are workspace-owned, so all seven carry `workspace_id` and take the 0005 tenant policy with
0008's null-safe cast. No pre-membership exemption was added — none of these is reachable before
membership exists.

**The one design decision that was not mechanical: the activity log needs TWO sequences.**

The plan's D4 says "sequence per workspace". The engine says something else. `engine.ts` stamps
`sequence: events.length + 1` on a log scoped to one session, and `applyEvents` throws
`event-sequence-not-monotonic` for any event that is not exactly the next number in *that session's*
log. Both numbers are real:

| Column | Scope | Who needs it |
|---|---|---|
| `workspace_sequence` | gapless per workspace | a reconnecting client's cursor — "everything since N", across every session |
| `session_sequence` | gapless per session | the engine's replay — `applyEvents` refuses anything else |

Neither derives from the other. A per-workspace number cannot replay into a per-session engine (the
second session's first event is N+1, not 1); a per-session number cannot answer "what did I miss in
this workspace" without a join and a sort. So the table carries both, each unique in its own scope,
with a paired check that `session_sequence` is present exactly when `session_id` is. Collapsing them
later would silently break replay, which is why the reasoning is in the migration header, in
`docs/adr/ADR-0004-two-sequences-in-the-activity-log.md`, and here.

**Four smaller decisions worth naming:**

- **`lanes` has two state columns.** `agent_status` belongs to the lane registry (what the agent
  process is doing); `coordination_state` belongs to the engine (what the coordination record permits).
  One column would let a bridge heartbeat move a paused lane and release another lane's claim — the
  seam violation the domain's tests exist to prevent.
- **`session_participants.joined_as_role`, not `role`.** It is a snapshot of the role held at join,
  not the live authority; `authorize()` reads `memberships`. The column name is the documentation.
  Unlike `memberships`, it may carry `owner` — it claims nothing.
- **`plan_steps.version` is the D3 CAS token**, non-null, default 1, `check (version > 0)`. The write
  is `where id = $1 and version = $2`; zero rows means someone else wrote first, reported as a
  conflict. Verified: a stale write matches 0 rows, never overwrites.
- **`activity_events` is append-only at the command level**, like `audit_events` — `for select` and
  `for insert` policies only, so UPDATE and DELETE affect zero rows. A log whose rows can be rewritten
  lets a writer change what a peer has already been told happened. `outbox_events` is the one table
  here that legitimately mutates, so it takes `for all`.

`activity_events.type` and `lanes.provider_id` deliberately get **no** check constraint: their
authority is `coordinationEventTypeSchema` and `providerIdSchema` in `packages/contracts`, and both
sets grow (the event union already gained four memory types; CP5 adds providers). A check there would
be a second list to update, wrong in exactly the direction nobody tests. The state machines that a
`switch` branches on — session state, both lane states, plan-step state, outbox status — do get checks.

**Verified, and how:**

| Claim | Proof |
|---|---|
| all ten migrations apply to a real engine | applied in order through `applyMigrations` against **PostgreSQL 16** as `codehaven` (`nosuperuser nobypassrls`) |
| the checks and uniques refuse what they claim | 20 refusals exercised against that database: over-long goal, symbolic base commit, closed session without a closing time, duplicate participant, out-of-set lane states, `version = 0`, self-dependency, both duplicate sequence numbers, replayed event id, session event without a session sequence, second outbox row per event, delivered without a delivery time |
| the tenant boundary covers the new tables | workspace B's session invisible from A's context; a session naming B refused `42501`; an empty-string context sees zero rows and does not raise `22P02` |
| the append-only pair holds | UPDATE and DELETE on `activity_events` affect 0 rows |
| the D3 write shape works | `where version = 1` matched one row then zero after the increment |

That run was a throwaway probe driving `pg` from inside `apps/api` (the only place `pg` resolves). It
was deleted afterwards; its assertions were then made permanent as a `DATABASE_URL`-gated test in
`packages/db/test/migrations.test.ts`. **That permanent test skips on this machine** for the same
reason `policies.test.ts` does — it drives `psql`, which is not installed here. So the SQL is proven
here and the regression guard runs in CI; neither half covers the other's absence.

Also added: ten static schema assertions and one policy assertion, so a future edit that drops a
constraint, renames `joined_as_role` back to `role`, collapses the two lane states, or adds a fourth
pre-membership exemption fails a test rather than a review.

**Not proven, and not claimed:** nothing is wired yet. No adapter writes these tables (D6), no service
enforces `authorize()` on them (D2), no route exposes them, no transport streams them (D5), and the CI
job that would run the gated half has still never executed.

### 6.14 Wave D2 — the session and lane service

`apps/api/src/collaboration-sessions.ts`, with `SessionPort`/`LanePort` in `ports.ts` and memory
adapters in `adapters/memory-sessions.ts`. 26 tests. Named `collaboration-sessions` because
`apps/api/src/auth/sessions.ts` already exists and means something else entirely — a device session.
Two different things called "session" in one app is how a reader ends up in the wrong file, and the
collision was real rather than theoretical: the factory had to become
`createCollaborationSessionService` because `createSessionService` was already taken, and
`src/index.ts` already carried a comment warning about exactly that class of clash.

**The finding: `authenticate` hands the service a role that is a snapshot.**

The actor CP2 routes authorize from is built out of the device row. Its `role` was written when the
device was bound to the workspace; only `removedAt` is joined live from `memberships`. So a member
demoted from editor to viewer would keep creating sessions until they signed in again.

This service therefore does not trust it. Every operation resolves the caller's **live membership**
and authorizes against that role, and the input type has no role field at all:

| Rule | How it is enforced |
|---|---|
| session membership can never exceed workspace permission | the participant's `joinedAsRole` is read from `membership.role`; `AddParticipantInput` has no role field, so there is no shape a caller could use to send a larger one |
| a demotion or revocation takes effect on the next mutation | the role comes from `MembershipPort.findMembership` on every call, not from the token |
| a lane needs workspace permission **and** session membership | `authorize` first, then a live participant lookup — an editor in the workspace who was never added to the session is `not_a_participant` |

The first row is a structural guarantee rather than a comparison: a test casts a `role: "owner"` onto
the input to prove the value is ignored, but the type is what makes the mistake unrepresentable.

**Authorization lives in the service, not the route — a deliberate departure from CP2.** CP2 put
`authorize` in each handler, which holds while the route is the only way in. D5 adds a second way in
(the SSE subscription) and the bridge will add a third, and a check repeated at each entry point is
one omission away from a silent hole that no test of the other entry point would catch. A route that
calls this service authenticates and shapes the response; it does not authorize again.

**The engine's column is read-only here.** `setLaneAgentStatus` writes `agent_status` and never
`coordination_state` — a test drives all four statuses and asserts `coordination_state` stays `active`.
This is the same separation migration 0010 keeps in two columns, now enforced at the seam: a heartbeat
that could move `coordination_state` would be able to release another lane's claim.

**Four smaller decisions:**

- **`leaveLane` requires the lane's own actor.** An owner stopping someone else's agent is a pause —
  a checkpoint with a decision and a repair handoff, which the engine owns — not a release performed
  by a second authority.
- **A closed session accepts no participant and no lane**, but is still readable: ending is not
  deleting. Ending is idempotent and keeps the first closing time, matching the domain's
  `closeSession`.
- **Lane activity is not audited.** Session create/end and participant add/remove are; lane joins,
  leaves and status changes are not, because they are activity destined for `activity_events` (D4).
  Putting them in both append-only tables would give one fact two retention stories.
- **The audit metadata carries ids and roles, never the goal.** The goal is a caller's sentence; the
  no-token-in-logs rule generalises to "no free text in an audit row".

**Not proven, and not claimed: none of this is reachable.** There are no routes yet, so no HTTP
surface, and the memory adapter is not the store. `SessionPorts` is defined and unwired. D2 is the
half of the task that decides *what may happen*; D2.5 is the half that exposes it.

### 6.15 Wave D2.5 — the session HTTP surface

Ten routes in `apps/api/src/server.ts`, wired through a new optional `sessionPorts` group. 18 tests in
`test/collaboration-session-routes.test.ts`. Sessions are now reachable over HTTP for the first time.

| Route | Action |
|---|---|
| `POST /v1/workspaces/:id/sessions` | create (201) |
| `GET /v1/workspaces/:id/sessions` | list |
| `GET /v1/workspaces/:id/sessions/:sessionId` | read with participants |
| `POST …/sessions/:sessionId/end` | end, idempotent |
| `POST …/sessions/:sessionId/participants` | add `{ userId }` |
| `POST …/sessions/:sessionId/participants/:userId/remove` | remove |
| `GET …/sessions/:sessionId/lanes` | list lanes |
| `POST …/sessions/:sessionId/lanes` | join `{ laneId, providerId, capabilities }` |
| `POST …/sessions/:sessionId/lanes/:laneId/leave` | leave |
| `POST …/sessions/:sessionId/lanes/:laneId/status` | report `{ status }` |

**The addressing decision: nested under the workspace.** `/v1/workspaces/:id/sessions/:sessionId`
rather than `/v1/sessions/:sessionId`. The flat form is shorter and was tempting, but it would take the
workspace from the caller's device row — so a session id belonging to another workspace would be a
silent mismatch instead of a clean refusal. Nested, the workspace is what the caller claims to be
acting in, and the tenant check happens before the store is asked whether the session exists. The
router therefore learned a third thing: `params`, because a session route names two or three objects
and the switch should read them by name rather than slice a path it already turned into a key.

**A defect the route test found immediately: a duplicate id was a 500.**

`SessionPort.createSession` threw on a taken id, and the service did not catch it — so the route would
have answered `internal`. The fix is not a try/catch. `createSession`, `addParticipant` and `saveLane`
now return `boolean`, `false` meaning the write was refused by a uniqueness rule, and the service maps
that to a conflict. That keeps the decision where the constraint enforces it: a service that read first
and inserted second would let two concurrent creates both pass the read, and one would still fail — as
an unhandled error rather than something the caller can act on. `rotateDevice` already worked this way.

That change also forced a distinction worth keeping: `already_exists` (the id is taken — pick another)
is now separate from `conflict` (the session state refuses this — re-read, do not retry). Both are 409,
with different messages, because a client should do different things.

**Two smaller decisions:**

- **The shared preamble does not authorize.** `sessionCaller` checks the surface is wired, authenticates,
  and validates the workspace id, then hands the narrowed service to the case. Authorization stays in
  the service — a second check here would read the device row's snapshot role while the service reads
  the live membership, and the two would drift.
- **Bodies are exact.** `{ userId, role: "owner" }` on the participant route is `400`, not a silently
  ignored field. That is the wire half of "a session role cannot exceed the workspace role": there is
  no channel to send one, and an attempt is a malformed request rather than a no-op.

**Proven end to end:** create → list → read, a repeated create as `409`, a viewer refused `403` on
every mutation, another workspace's session unreachable, participants added/removed with `role` read
from the membership, a lane joined/status-reported/left with `coordinationState` never moving, a stale
heartbeat after leave as `409`, an idempotent end, a prompt in a lane body refused `400`, and an
unwired server answering `501`.

**Still not proven:** the memory adapters are not a store, so nothing survives a restart — D6. And no
plan steps or activity exist yet — D3 and D4.

### 6.16 Wave D3 — plan steps, optimistic concurrency, and the conflict response

`apps/api/src/collaboration-plan.ts`, `PlanPort` in `ports.ts`, `adapters/memory-plan.ts`, five routes,
26 tests (16 service, 10 route).

**The decision this task existed for: what a conflict response carries.**

A plan step has a `version`. Every update sends the version it read; the write is a compare-and-set at
the port (`where id = $1 and version = $2`), and a lost race comes back as `version_conflict`. The
product rule is "no silent overwrite; conflicts preserve both sides", and a bare 409 does not preserve
anything — the losing client would have to re-read and guess what changed.

So the 409 carries the row that won:

```json
{ "code": "conflict", "message": "the plan step was changed by someone else",
  "details": { "currentVersion": 2, "step": { "title": "…", "state": "…", "version": 2 } } }
```

No contract change was needed: `errorEnvelopeSchema` already had an optional `details` with a 32-key and
4 KiB cap, and `apiError` now takes it as a third argument. Two failures of the same code with no
details stay byte-identical, so the "an unknown workspace and a foreign one are indistinguishable"
property is untouched.

**Cycle rejection lives in the service, and the race is named.** `step_dependencies` refuses a
self-edge at the constraint level but not a cycle: detecting one needs a walk of the whole graph, and a
trigger doing that under row-level security is the recursion trap 0005 records for `workspaces`. So the
service reads the session's edges and walks from `dependsOn` to see whether it already depends on
`step`. Direct, transitive and self cycles are all refused, each with a test.

That check is a read followed by an insert, so it is **not atomic**: two concurrent requests adding
opposite edges could each pass the walk. The consequence is a cycle in a plan, not an authorization
bypass, but it is real and it is D6's to close — one transaction, with a lock on the session's steps.

**Four smaller decisions:**

- **No delete.** A step is retired by setting `state: "abandoned"`. The state enum has that value so a
  plan can record what was intended and then not done; deleting the row would erase the intent, which
  is the part worth keeping.
- **No audit trail.** Session create/end and participant changes are audited because they decide who
  may do what. A plan edit is content and belongs in `activity_events` (D4) with every other change a
  peer needs to see. Writing it to both would put one fact in two append-only tables with different
  retention.
- **An update that changes nothing is refused**, not accepted as a no-op: it would still bump the
  version and invalidate every other client's token for no change at all.
- **Steps are addressed by `(ordinal, id)`**, so duplicate ordinals are allowed and the order stays
  total. A unique ordinal would force a renumber dance on every reorder.

**One refactor this needed: `apps/api/src/authorization.ts`.** The plan service needs the same
"resolve the caller's live membership, then authorize" pair the session service had. Copying it would
have produced exactly the defect this repository already fixed once for memory — two copies of an
authorization rule, one of them permissive. Both services now go through `resolveLiveActor` and
`allowedFor`, and the 44 existing session tests passed unchanged, which is what made the extraction
safe to do.

**Proven:** a stale write is refused *and* told what won; a no-op update is refused; a viewer and a
commenter read but cannot write; a removed member is refused; steps append in order; duplicate ids
conflict; a closed session refuses plan edits but stays readable; direct, transitive and self cycles are
refused with the edge not stored; a dependency naming another session's step is `not_found`; dependency
removal is idempotent; abandoning a step keeps the row.

**Still not proven:** the memory adapter is not a store (D6), the cycle check is not atomic (D6), and
nothing is streamed to a peer (D5).

### 6.17 Wave D4 — the durable activity log

`apps/api/src/collaboration-activity.ts`, `ActivityPort` in `ports.ts`, `adapters/memory-activity.ts`,
one route (`GET /v1/workspaces/:id/activity`), 22 tests (13 service, 9 route).

**There is no append route, on purpose.** A durable log a client can write is a log a client can forge —
it could record that a claim was granted or a checkpoint decided. Events are appended by the service
that performed the mutation; the public half is the read-only replay.

**The two sequences are handled differently, and that is the whole design.**

| | Who owns it | Why |
|---|---|---|
| `workspaceSequence` | the log assigns it | it is the server's ordering of everything in a workspace — the cursor |
| `sessionSequence` | the producer's number, **validated** | the engine stamps `events.length + 1` and its replay refuses anything else; a renumbered event could not feed the engine that produced it (ADR-0004) |

The tests use the real coordination engine as the producer rather than hand-built events, which is what
makes that contract proven instead of asserted: a second session in the same workspace gets
`workspaceSequence: 2` and `sessionSequence: 1`, because the cursor keeps counting and the engine's
number starts again.

**Append is one operation, and the port is shaped to make that unavoidable.** `append` takes the event
and the outbox id together, so there is no way to write an event without queueing it — an event that
commits without a queue row is permanently undelivered. It also owns the two decisions that cannot be
made outside a transaction: allocating the workspace sequence, and checking the session sequence against
that session's highest. In the memory adapter every read, decision and write runs with **no `await`
between them**; that is the in-memory form of `begin`/`commit`, and a test that passes here but fails
against Postgres is a missing transaction, not a different implementation.

**Three refusals beyond success, each a different thing to do:**

- `duplicate` — this exact event is stored. Idempotent **success**: a producer that retried after a
  dropped response did not do anything twice.
- `event-id-reused` — the id exists with different content. Not a retry; a collision or an overwrite
  attempt. The engine calls the same situation `event-id-already-used`.
- `session-sequence` — the producer is not at the next number, and the response says which one was
  expected. The engine throws for this; a durable append reports it, because a caller that has fallen
  behind needs to know how far.

**Two invariants that keep the log evidence rather than testimony:**

- **The event's actor must be the caller.** Otherwise a caller can attribute an action to someone else,
  and the log stops being a record of who did what.
- **The action is derived from the event type.** Coordination events need `session.update`; the memory
  variants need `memory.propose` or `memory.approve`, which is owner-only. Mapping everything to
  `session.update` would let an editor append a memory approval the memory policy would have refused —
  minting the decision instead of recording it. A test asserts an editor is refused.

**Replay is a page plus three facts.** `nextCursor`, `latest`, and `caughtUp`, computed server-side
because "am I done" is asked on every poll and answered wrong eventually by hand. A cursor past the end
is an empty page, not an error — that is what a gap looks like from the server's side, and gaplessness is
a contract rather than a constraint (a rolled-back transaction can leave a hole). The client judges with
`createEventCursor`'s existing vocabulary rather than a fifth status invented here.

**The outbox is built but not drained.** One row per event, `markDelivered` idempotent (a second call
changes nothing and the first stamp stands), `markFailed` bumps the attempt count and reschedules to a
time the caller computes from `retryDelayMs`. The drain is D5's.

**Still not proven:** nothing is delivered to a client (D5), and the memory adapter is not a store —
`activity_events` has never been written by Postgres (D6).

### 6.18 Wave D5 — the SSE transport, and ADR-0003 discharged

`apps/api/src/realtime-stream.ts`, one route (`GET /v1/workspaces/:id/events`), 9 tests.

**ADR-0003's deferral came due and is now discharged.** That ADR split CP2's realtime revocation
criterion and recorded the condition that would reopen it: *if any transport ships before CP3.4, the
deferred criterion becomes immediately binding on whatever shipped.* D5 ships the transport, so the
criterion bound on it. It is met, and the ADR now says so in a "Discharge" section rather than leaving
a future reader to think the gate is still deferred.

| The criterion | How it is met |
|---|---|
| a removed member stops receiving authorized data within the configured short refresh boundary | every `recheckMs` (default 5 s) the stream re-reads the membership row — that interval *is* the boundary |
| the socket is reauthorized or **closed**, not merely left to expire | on removal the stream writes one `revoked` frame, then ends the response |
| the credential carries no role | the ticket names workspace/user/device/expiry; authority to receive is the membership row |

The test asserts the frame **and** the close within 500 ms against a 30 ms recheck interval — two orders
of magnitude below the two-minute ticket lifetime, which is exactly the distinction the criterion is
about. Both waits are guarded so a stream that never closes fails instead of hanging.

**The stream reads the log, and does not drain the outbox — a correction to what I said in D4.**

An outbox row is unique per event, so "delivered" cannot mean "delivered to each of N subscribers". A
stream that marked a row delivered would be claiming a fan-out it did not perform, and with two clients
connected it would be a lie about one of them. So each subscriber keeps its own cursor over
`activity_events`, and `outbox_events`' consumer is a separate delivery channel — a push worker for
clients that were not connected — which is CP7's, not this checkpoint's. The rows accumulate until
then; that is visible and bounded, which is better than a false delivery record.

**Four decisions worth naming:**

- **The ticket is the only credential, and it travels in the query string.** `EventSource` cannot set a
  header. That is precisely why the ticket exists and is two minutes long rather than being the access
  token — and it is never logged.
- **`Last-Event-ID` outranks the `after` query parameter.** A reconnecting `EventSource` sends the
  header and nothing else; trusting a stale `after` would replay events the client already applied.
- **The backlog is flushed immediately**, not on the first tick. A client that reconnects with a cursor
  should not wait an interval to be caught up.
- **Only removal closes the stream.** A demotion does not: a viewer may read the activity log, so a
  demoted member is still entitled to what the stream sends. The demotion takes effect on the next
  write, which goes through the services.

**Proven:** a subscriber receives events with `id:` set for resume; the backlog arrives on connect; a
reconnecting client resumes from `Last-Event-ID`; a member removed mid-connection gets `revoked` and the
socket closes; a removed member is refused at subscribe; a missing, tampered or cross-workspace ticket
is refused; a malformed cursor is `400`; no secret means `501`; a client disconnect leaves no poll
running.

**Still not proven at that point:** the log and the stream sat on memory adapters, so a restart lost
both — closed by §6.19. And nothing pushes to a client that was not connected.

### 6.19 Wave D6 — the Postgres adapters, and the four debts

Three new adapter files and the composition that exposes them:
`postgres-sessions.ts` (SessionPort, LanePort), `postgres-plan.ts` (PlanPort), `postgres-activity.ts`
(ActivityPort). `createPostgresPorts` now returns `sessions`, `lanes`, `plan`, `activity` and a
`collaboration` group shaped exactly for `createApiServer`'s `sessionPorts` — the same instances, not a
second set, and a test asserts the identity because two ports over one pool would still read the same
rows.

**Two port contracts changed, because the old ones could not express the atomicity.**

- `createSession(session, creator)` replaces `createSession(session)` + `addParticipant(...)`. A session
  committed without its creator is invisible to every list that starts from `session_participants` and
  cannot be ended by the person who made it; the port no longer offers the first write alone.
- `addDependency(edge, createsCycle)` replaces `addDependency(edge)`. The cycle rule needs the whole
  edge set, and a read followed by an insert lets two opposite edges each pass. The adapter now locks
  the session's `plan_steps` rows, reads, calls the predicate and inserts in one transaction. The rule
  stays in `collaboration-plan.ts` — a recursive CTE would have been a second definition of "cycle",
  and two definitions of one rule is how they disagree.

Both memory adapters were reshaped to match, so the reference implementation still says what the port
means. `ADR-0005` records the four decisions and the rejected alternatives.

**The four debts, discharged:**

| Debt | How |
|---|---|
| `append` must be one transaction | `pg_advisory_xact_lock(hashtextextended(workspace_id, 0))` before any read; allocation and the `session_sequence` check inside it. Five concurrent appends produce exactly `[1..5]` — no 23505, no gap |
| a session create writes two rows | one transaction, two inserts; a refused id writes no participant |
| the cycle check is read-then-insert | the lock above, taken on the session's steps, so an edge write serializes against every other edge write in that session |
| the outbox has no claim protocol | **named, not installed.** `for update skip locked` is what a second process needs; writing it now would be a protocol no test could tell from a plain read |

**One deliberate asymmetry: the duplicate comparison is in SQL.** `payload` is `jsonb`, which does not
preserve key order, so `JSON.stringify(existing.payload) === JSON.stringify(input.payload)` — the
memory adapter's rule — would call every retry a collision. The adapter asks the store instead:
`payload = $7::jsonb` is jsonb's own equality. The live test retries an event with its payload written
in a different key order and asserts `duplicate`, then reuses the id with different content and
asserts `event-id-reused`.

**Proven, against PostgreSQL 16.14 as a `nosuperuser nobypassrls` role:** a session survives a new
pool (a restart in test form); a refused create writes neither row; ending is idempotent and keeps the
first closing time; a removed participant is reactivated in place, never a second row; a session in
another workspace is invisible; a lane's heartbeat cannot move `coordination_state` or revive a lane
that left; `replaceStep` refuses the loser of a version race; two steps may share an ordinal; a cycle
is refused inside the insert's transaction; five concurrent appends allocate gaplessly; the session
sequence is validated rather than assigned; a cursor reads forward without filling gaps; the outbox
moves forward and refuses to move a delivered row.

**The CP3 exit gate's missing words now exist.** `postgres-two-clients-live.test.ts` builds two clients
that share nothing but a database — separate pools, separate adapter sets, separate services. A creates
a session, B reads it, B joins, A wins the version, B's stale write is refused *carrying the row that
won*, B appends an event, A replays it from cursor 0, A's pool is ended, and a fresh client rebuilds
the session, both participants, the step at version 2 and the log. Nothing is drained from the outbox,
which is D5's correction and still true.

**A defect D6 did not write, found by running the gate.** `StoredDevice.removedAt` is the only thing
that kills an access token when a membership is removed. The device adapter read it with a
`left join memberships` on the pool — outside any tenant context — so under `force row level security`
the join matched nothing and `removed_at` was always `null`. **A removed member's token stayed valid
until it expired.** It had never been seen because `postgres.test.ts` had never run against a database;
its fixture also inserted `memberships` on the pool, which a non-superuser refuses with `42501`. Both
are fixed: the fixture seeds inside the workspace context, and the adapter reads the device and then
its membership under `codehaven.user_id` (`memberships_self_read`, 0007). `ports.ts` claimed every
device method was one statement with no second lookup; that was never true and the doc now says so.

**Not proven at that point, and named in the evidence bundle:** no process constructed
`createApiServer` from a database, so no HTTP request had been served from Postgres — closed by §6.20;
the outbox has no consumer; CI has still never run.
`docs/evidence/2026-10-24-cp3-d6-postgres-adapters.md` is the bundle.

### 6.20 The CP3 exit gate — run over HTTP against the database, and honestly not closed

`apps/api/test/cp3-exit-gate-live.test.ts`, four tests. It starts **two real servers**, each with its own
pool and its own adapter set, over **one** database, and drives them with two bearer tokens and a live
SSE subscription read through `fetch` + a body reader rather than `EventSource` — because a test that
wants to see the server *close* a socket cannot use a client that silently reopens it.

Two servers rather than one because "two clients" is the gate's subject and two clients of one
in-process server still share a process. This is the first time any HTTP request in this repository was
served from PostgreSQL.

**What it proves:**

- A creates a session on process one, **B reads it on process two**; B joins (201, two participants);
  B joins a lane and A's lane list shows it; A wins version 1→2; **B's stale write is 409 with
  `details.currentVersion: 2` and the winning row in `details.step`**.
- An event appended through **process two's** port reaches a stream held by **process one**, carrying
  `id: 1`. The client drops; two more events happen; on reconnect with `Last-Event-ID: 1` it receives
  exactly `[2, 3]` — the header outranks a stale `after=0`.
- The replay route reports `nextCursor`, `latest` and `caughtUp`: one page of three is `caughtUp:
  false`, the rest is `true`. A gap is reported, never filled.
- A membership removed **through the other process** produces one `event: revoked` frame and then
  **ends the response**. The removed member's next request is `401`, and a new ticket is `401`.
- A viewer and a commenter read the plan and are refused a step write (`403`); an editor writes it; a
  non-member cannot mint a device at all.

That `401` is evidence rather than incidental: `isInactive` collapses revoked and removed into one
predicate, and it can only fire if the device read surfaces `removedAt` — which it did not until §6.19
fixed a `left join memberships` that silently returned `null` under row-level security. Before that fix
this assertion would have been `200`.

**What it does not prove, and this is the correction:** the gate has six criteria and **two of them are
not about the control plane at all.** Comments and presence are CP3.4; Mission Control is CP3.5; at this
point none of the three existed. So the gate stood at **4 of 6 met** — criterion 1 except its comment
clause, criterion 2, criterion 5, criterion 6 — and **2 blocked on work never started**, not failed by
D1–D6. The comment clause was closed later the same day by §6.21; presence and Mission Control were not.

`progress.md` previously said D6 would make the exit gate "reachable". That was wrong in a way worth
recording: adapter work cannot satisfy a criterion about presence. The gate needs CP3.4 and CP3.5, and
`docs/evidence/2026-10-24-cp3-exit-gate.md` lists each criterion with what is missing and who owns it.

### 6.21 CP3.4a — comments, and the anchor that does not follow its target

One migration (0011), one contract module, one port with two adapters, one service, three routes,
**31 new tests** (8 contract, 19 service, 5 route, 3 live) plus the gate test's comment half.

**The design decision is that an anchor is a RECORD, not a pointer.**

A comment is what somebody said about something at a moment. So the anchor stores the version it was
written against — `stepVersion` for a plan step, `commit` for a path — and the anchor is never updated.
What changes is `anchorState`, derived on read:

| State | When |
|---|---|
| `anchored` | the target is there and still the version that was commented on |
| `outdated` | the target moved on — a newer step version, a newer confirmed commit |
| `orphaned` | the target is gone |

That is the difference between "this step is wrong" and "this step was wrong three versions ago", and
it is why the state is **not a column**: a stored state is wrong the moment the target moves, and
moving is the event a comment exists to survive.

**The anchor columns carry no foreign key, deliberately.** `on delete cascade` would delete the review
along with the step; `on delete set null` would leave a remark about nothing. Both destroy the record,
so a missing target reads as `orphaned` and the comment outlives the thing it described. A per-kind
`check` enforces that exactly one anchor shape is filled, which is what lets the adapter map columns
straight onto a discriminated union — and a live test inserts a two-shaped row and asserts the table
refuses it.

**Where the state comes from, per kind.** A plan-step anchor is compared against the session's steps,
read once per list. An activity anchor only needs the event to exist — an event is immutable, so it can
never be `outdated`. A path anchor is compared against the workspace's **confirmed head commit**, which
is the only signal this service has that a file may have changed; a workspace with no confirmed link
reports `anchored` rather than claiming staleness it cannot support.

**Three smaller calls:**

- **Resolving uses `comment.create`.** The matrix already has `comment.create` (owner/editor/commenter)
  and `comment.read` (everyone), and settling a remark is a write — so a viewer cannot resolve one. No
  new action: the vocabulary is closed and the matrix already draws this line.
- **A comment is never edited or deleted.** Editing would let the record disagree with the
  conversation; deleting would remove the evidence that a concern was raised. It is retired by
  resolving it, the same way a plan step is retired by abandoning it.
- **Comments are allowed after a session ends.** Ending a session stops new plan work; a remark about
  what was done is exactly what a review produces.

**Not built, and named:** a diff-shaped anchor. The three kinds cover a step, an event and a path at a
commit; anchoring to a hunk is CP6's, and `commentAnchorSchema` refuses one rather than storing it.

**Proven:** all three anchor kinds round-trip through Postgres; `anchored` → `outdated` when the step
moves; `orphaned` when the step is gone, with the comment still there; an anchor from another session
is `not_found`; a viewer reads and cannot write; a commenter can; a removed member and a stranger are
both `forbidden`; the body is trimmed and a whitespace body is invalid; a reused id is a conflict;
resolving twice keeps the first resolution; a list hides resolved comments unless asked and filters by
step; the tenant policy hides a comment from another workspace; the per-kind check refuses a two-shaped
anchor.

**The exit gate moved, and not all the way.** Criterion 1 is now met in full — the gate test comments
over HTTP on process two, reads the comment on process one, moves the step, and sees `outdated`. That
left **4 of 6 met and 2 blocked**: presence (CP3.4b) and Mission Control (CP3.5) — presence closed by
§6.22 the same day. The bundle at `docs/evidence/2026-10-24-cp3-exit-gate.md` was corrected rather than
replaced, because it had counted criterion 1 as met while its last word — *and comment* — was not.

### 6.22 CP3.4b — presence as a lease, and why it is not an event

One migration (0012), one contract module, one port with two adapters, one service, two routes,
**27 new tests** (7 contract, 15 service, 4 route, 3 live) plus the gate test's presence criterion.

**The decision is that presence is a LEASE, and three rules follow from it.**

| Rule | What it means in the code |
|---|---|
| expiry is a predicate, not a job | `presence.expires_at` is compared with the reader's clock; nothing deletes, so a crashed process leaves a row that stops matching rather than a ghost member |
| the table cannot grow without bound | a heartbeat **upserts** one row per (workspace, user, session-or-none), so a client beating all day owns one row — which is what makes "no sweeper" safe rather than convenient |
| it is never an event | the presence service has no `ActivityPort` to write to, so the separation is structural |

**Two partial unique indexes, because one of them is nullable.** Postgres treats NULLs as distinct in a
unique constraint, so `unique (workspace_id, user_id, session_id)` alone would let a user accumulate
unlimited workspace-wide rows. One index covers the session channel, one covers the workspace channel,
and the adapter's `on conflict` names the index it expects — two statements, not one with a sentinel
session id in a column that has a foreign key.

**Why it is polled and not pushed.** The roadmap's own rule: do not broadcast what an identifier plus a
refetch can carry. A presence list is a few ids, a path and two timestamps. Pushing it would also need a
subscription registry this checkpoint does not have — and the durable stream stays what it is, a cursor
over events that happened.

**Authorization, and the one refusal that is not `forbidden`.** Both routes use `workspace.read` — every
role may be present, because a viewer who could not show up could not attend a review. A session
channel adds the fact that matters: you must be a **live participant** to announce yourself inside it,
which is what makes it private rather than merely workspace-scoped. The service answers
`not_a_participant`, because the caller *is* a member and may see the session.

**That answer is a service reason, not a wire code, and the difference is worth stating precisely.** On
the wire it is `403 forbidden` with the message "the actor is not a participant of this session" — the
same status and code as a plain permission failure. The house pattern is coarse code plus a fine
message: `session_closed` and `already_exists` are both `conflict`, `not_monotonic` is a `conflict` too.
A client that needs the distinction already has it — it holds the session and its participant list, so
it can answer "am I in this session" without parsing an error. (An earlier draft of this section said
the refusal was "not `forbidden`"; that was true of the domain and false of the transport.)

**What a lease may carry.** A user id, a session id, a repository-relative path and two timestamps. The
publish schema is a `strictObject` with **no free-text field**, so a prompt, a task description, a diff
or a transcript has nowhere to go. A contract test asserts that a lease with a `note` is refused; a
service test asserts the returned lease has exactly four keys.

**Proven:** a heartbeat returns a lease with a deadline; a second beat moves the deadline instead of
adding a row; a lease stops being presence when the clock passes it *while the row stays in the store*;
a session lease and a workspace lease are two channels; a ttl above the ceiling is clamped and below the
floor is raised; five heartbeats leave the activity log at sequence 0; announcing inside a session you
are not in is `not_a_participant`; a viewer may be present; a removed member and a stranger are
`forbidden`; a path that is not repository-relative is `invalid`; a non-object heartbeat is `invalid`;
the tenant policy hides presence from another workspace.

**The exit gate is now 5 of 6.** The gate test beats presence on process two with a one-second lease,
sees it on process one, watches it expire with nothing running, renews it, and asserts `GET /activity`
returns `events: []` before and after — presence never enters the durable log. The one criterion left is
Mission Control, and it is a UI rather than an API.

### 6.23 CP3.5 — Mission Control, and the vocabulary the live run corrected

One presentation model, one wire adapter, one tree view behind the host seam, **24 new tests** (22 model
and wire, 1 activate, 1 manifest) plus **2 live tests** that drive the real routes.

**The surface is a model, and the model is the product decision.** `deriveMissionControl(snapshot)` takes
everything the surface may know and returns sections plus **one** next action. A surface that says five
things need attention has not answered the question it exists to answer, so the priority order is stated
once and tested eleven ways:

| Rank | State | Next action |
|---|---|---|
| 1 | access revoked | ask a workspace owner to restore it |
| 2 | not signed in | sign in — the surface cannot know anything |
| 3 | offline / reconnecting / unavailable | connect, or wait, and say the state on screen is the last confirmed one |
| 4 | no session | create one or join with an invite |
| 5 | session closed | nothing can start here; the plan and activity stay readable |
| 6 | a blocked plan step | unblock it, by ordinal and title |
| 7 | a comment whose anchor moved | re-anchor or resolve before the review reads the wrong lines |
| 8 | work in progress | check the lane |
| 9 | pending work | start the next step, by ordinal and title |
| 10 | nothing | say so |

**Presence is deliberately absent from that list.** A session with nobody live is not blocked — presence
may be dropped and must not be required for correctness, which is the CP3.4b rule showing up as a
product rule rather than a storage one.

**No private content, structurally.** `MissionControlSnapshot` has no field for a prompt, transcript,
diff, shell output or source excerpt, and every derivation reads named fields — nothing spreads an input
object into a string. The sharpest version of the rule is in the wire adapter: an activity event arrives
with a `payload`, and the adapter reads `eventId`, `actorId`, `type`, `occurredAt` and the sequence and
**never `payload`**. The live test plants a sentinel transcript in a real event's payload and asserts it
appears in no rendered string; a model test does the same with the sentinel planted as extra fields on a
session, a lane and a plan step.

**The live run found a defect four unit tests had been blind to.** The model had been written against
`sessionLifecycleSchema` — `draft`/`active`/`review`/`completed`/`archived` — which is the contract's
aspirational lifecycle. `sessions.state` is `open | closed` (0010's check constraint), and the DTO passes
it through, so the adapter refused **every real session**. The fixtures had been typed by the same hand
that wrote the type, so they agreed with it. `cp3-mission-control-live.test.ts` disagreed within seconds
of its first run. The type is now `"open" | "closed"`, the "session in review" branch became "session
closed", and the test that would have caught it is in the suite.

**What it does not prove.** No test paints a tree in an editor — the painting is proven through the host
contract, and the editor-hosted smoke tests still have no display here. And CP3.5's own check, "two
desktop clients see shared goal/plan/comment/activity changes", is **not** met: the extension holds no
API credential until the identity wave, so the surface's honest state today is the signed-out one it
ships with, and its next action says exactly that.

**The exit gate is 6 of 6.** `docs/evidence/2026-10-24-cp3-exit-gate.md` §4 carries the proof and the
caveat.

### 6.24 Wave E1–E3 — memory becomes durable, and the private scope that was not private

One migration (0013), one port, one Postgres adapter, **five live tests**, and one contract defect fixed
in two packages.

**The defect came first, and persistence is what made it worth fixing.** The fabric has five scopes.
`agent_private` and `user_private` are private; `workspace_shared` and `session_shared` are shared; and
`portable_user` — the copy that follows its user between workspaces — is **private too**, which is what
the authorization layer says: `ownerOf` and `isPrivate` in `createRoleMemoryPolicy` both list it beside
`user_private`. But the event layer's `rejectPrivateScope` only rejected two of the three, and so did the
projection's `isPrivateScope`. A `memory.proposed` event carrying `portable_user` therefore validated,
applied, and — once there was a log — would have been **stored in a workspace log that every member
replays**. In memory that was a wrong item nobody could see; on disk it would have been a durable
publication of one user's private memory. Both predicates now name all three, with a test in each package
that loops over them.

**Three tables, and only one of them is the truth.** `memory_events` is the log. `memory_items` and
`memory_anchors` are a materialisation of it. The rule that keeps them honest lives in the adapter and is
deliberately blunt: **every append replays the whole workspace log through `createMemoryProjection` and
replaces the cache inside the same transaction.** There is no incremental update path, so there is no
second implementation of the projection to drift from the first — the cache cannot disagree with the log,
because the only thing that writes it is the domain function that also answers "what does this log mean".
The cost is O(n) per append; a workspace's memory is tens of events, and the alternative was a SQL
reimplementation of a 490-line projection plus its own equivalence proof.

**The schema decisions worth naming:**

| Decision | Why |
|---|---|
| `sequence` is assigned by the store, under the workspace's advisory lock | the projection refuses a gap, so the numbering is load-bearing. A producer that computed `max + 1` would be racing every other producer, and a lost race would be a *rejected* write rather than a slow one |
| a duplicate is compared **without** the sequence | an honest retry carries the same id and content but may get a different number if another event landed in between. Comparing the number would call the retry a reuse and refuse the one case idempotency exists for. `occurredAt` is compared as an instant, not as a string |
| `scope` is checked against two values, not five | a private scope in a workspace log publishes one member's memory to everyone who replays it. The table says so in SQL, so the row cannot exist even if the application stops checking |
| `actor_id` carries no foreign key | three of the four actor kinds are not rows in `users`; a column that could only hold a user id would force every agent proposal to be re-attributed to a human |
| anchors are rows, with the full record as `jsonb` beside the query keys | the freshness resolver asks "which memories are anchored to this path and hash", which is an index lookup if anchors are rows and a scan of every item's JSON if they are not |
| `memory_events` gets a read policy and an append policy, and no others | a rewritten log is not a log, and the *absence* of an update or delete policy is what enforces it |
| `idempotency_key` is stored but carries no unique constraint | the dedupe rule is the projection's (`eventId` plus canonical content). A second uniqueness rule in the schema would be a second authority, and the two would disagree on the first honest retry |

**Validation happens before anything is written.** The event is parsed against `memoryEventSchema` with the
sequence the store is about to give it, then replayed against the existing log, and only then inserted. A
log that accepted an event the contract refuses would fail on the *next* read instead of on this write —
the worst possible moment to find out. A refusal is a refusal, not an insert followed by an apology.

**Proven, live, against PostgreSQL 16 as a non-superuser** (`apps/api/test/adapters/postgres-memory-fabric-live.test.ts`):
an append assigns sequence 1 and materialises the item with its anchor; three events produce sequences
1, 2, 3 and the stored items **deep-equal a fresh replay of the stored log**; a retry is `duplicate` at
the original sequence while the same id with new content is `event_id_reuse` and leaves one row; a
`portable_user` event is refused and leaves the log and the projection empty; and a second workspace reads
nothing — the tenant policy, not a filter in the adapter.

**What is left of wave E:** E5 (an approved memory written by one client appearing in another's agent-start
package). E4 landed with it — see §6.25.

### 6.25 Wave E4 — the memory surface, and the rule it does not own

Four routes, one service, **eight route tests**, and one extraction that removed a duplicate before it
existed.

| Route | What it does |
|---|---|
| `POST /v1/workspaces/:id/memory` | propose — `201` with the stored item |
| `GET /v1/workspaces/:id/memory` | list what the caller may read, optionally narrowed by `?sessionId=` |
| `POST /v1/workspaces/:id/memory/:memoryId/decision` | `approve` / `reject` / `archive`, with a reason code |
| `POST /v1/workspaces/:id/memory/:memoryId/refresh` | a new memory that supersedes an old one |

**The service contributes no authorization rule, and that is the design.** Every operation resolves the
caller's live membership and asks `createRoleMemoryPolicy` — the one production answer wave C left behind
after deleting the role-blind default. The split the policy already encodes is what the routes inherit:
**proposing** goes through the scope rule (editor for workspace memory, commenter for session memory),
**settling** goes through `WORKSPACE_ACTION_MATRIX` (owner-only for shared memory), and **refreshing**
needs both, because it authors content *and* retires what every agent will be given next. The route tests
assert the split rather than restating it: an editor proposes (`201`), a viewer reads (`200`) and cannot
propose (`403`), and an editor cannot approve (`403`) while the owner can (`200`).

**A private scope is refused with `400`, and the reason is the store's shape.** The log is
workspace-scoped and replayed by every member, so accepting a `user_private` or `portable_user` memory
here would be publishing it. The event contract refuses it one layer down (`private_scope`); the service
refuses it earlier with an answer a client can act on. The test asserts the list stays empty — a refusal
that stored something anyway is the failure worth checking.

**Settling reads the log.** `memory.approved` carries the full content payload including the claim
inputs, and the projection keeps derived claims rather than inputs — so the service finds the last content
event for the memory and re-sends what it said. The alternative was storing the inputs twice and hoping
the copies stayed equal.

**One append implementation, two stores.** Writing the in-memory double for the route tests would have
been a second copy of the sequence, duplicate and refusal rules — the same mistake written twice, passing
twice. Those rules moved to `apps/api/src/memory-log.ts` (`appendToLog`), which the Postgres adapter and
the in-memory double both call; each adapter is now only I/O plus the projection it persists. The double
replays the log on every read, exactly as Postgres rebuilds its rows, so a route test cannot pass against
something more forgiving than production.

**Refusals keep the contract's words.** A store refusal maps to `409` when it is a conflict with the log
(a reused event id, a sequence the log cannot accept) and `400` when it is a contract violation, and the
message is the store's rather than a paraphrase: `payload.statement: must not carry a credential` names
the field, and "the request was not valid" does not. The route test for this approves a proposal that
carried no evidence and asserts the message still says *source reference*.

**The last thing wave E needs** was E5 — and it landed with it (§6.26).

### 6.26 Wave E5 — the memory reaches the other client, and wave E closes

One route, one operation, and the test the whole wave exists for: **an approved memory written on one
client is in another client's agent-start package**, across two servers over one database.

`POST /v1/workspaces/:id/memory/agent-start` takes `{ sessionId, laneId, userPrompt, sessionGoal?,
freshness }` and answers `200` with the package `context-core` already knew how to build:
`promptVersion`, `renderedInstructions`, `approvedMemory`, `contextManifest`, `promptHash`, `excluded`.
`200` rather than `201` because nothing was created — the package is a rendering of the store at this
instant.

**Freshness comes from the caller, and that is a trust boundary rather than a shortcut.** The server holds
an anchor — a path and a content hash — but not the working tree, so it cannot answer "has this drifted".
Only the client can. Handing the server a freshness result it cannot check is acceptable because the
consequence of a lie is bounded: it makes that caller's own agent trust a memory it should have doubted.
Authorization is not in the payload; it comes from the membership one layer down. `localIndexHits` stays
empty for the same reason in the other direction — retrieval is CP4's and it is local.

**"Unproven is stale" survives the transport.** `selectMemoryForContext` already treats an anchored memory
with no freshness result as doubtful, and the service does not soften it to make the package look fuller.
The route test asserts both halves: with freshness the memory is in `approvedMemory`, without it the same
memory is in `excluded` as `stale`.

**The gate is met, and it is recorded as a bundle** — `docs/evidence/2026-10-24-wave-e-memory-persistence.md`,
one section per sentence of the plan's gate, each naming the test that carries it and what that test does
not prove. The two-client clause runs **two servers, each with its own pool and adapter set, over one
schema**: the owner proposes and approves on process one, and the editor reads the memory *and* its
agent-start package on process two. The editor is a different member, so the read crosses the process
boundary and the authorization boundary rather than being the same user twice.

**Wave E is complete: E1–E5.** Memory is durable (three tables, a log-first store), consistent (the cache
is a replay, proven equal), authorized (one policy, four routes), and shared (a memory written by one
client reaches another client's agent). What it still cannot do is prove *drift* — that half waits on CP4's
index, and the bundle says so in the same sentence as the claim.

### 6.27 Wave F1 — `packages/index-core`: the scan, the boundary and the cache

A new package, **21 tests**, and the first thing in this repository that reads a checkout.

| File | What it is |
|---|---|
| `paths.ts` | the boundary: repository-relative paths, and the refusal of everything else |
| `ignore.ts` | a closed list of what must not be read, with a reason for each |
| `scan.ts` | a bounded walk that hashes what it may read and reports what it refused |
| `store.ts` | the SQLite cache: a path, a hash, a size, an mtime — and no content |

**The boundary is a function, not a convention.** Every path the index produces or accepts goes through
`repoRelativeOf` / `absolutePathOf`: resolve it, and refuse anything that does not land inside the root.
Then `repoRelativePathSchema` — the contract the memory anchors already use — refuses the shapes that
survive resolution but still mean trouble. A `..` segment, an absolute path, a symlink pointing at `/etc`,
a Windows drive letter: each is one bug away from putting somebody's private key in a cache, so each is a
test rather than a comment.

**A symlink is never followed.** The check is on the entry type *before* any read, not on the resolved path
afterwards: a link inside the checkout can point anywhere, and "anywhere" is what the boundary exists to
exclude. The test creates a real junction to a directory outside the fixture and asserts the scan did not
enter it.

**The ignore list is closed on purpose.** Interpreting `.gitignore` is a parser, a set of edge cases, and a
class of bug where a file the user meant to exclude is read anyway — for a cache whose only job is to make
retrieval cheaper. What is here is the set where reading is *wrong* rather than wasteful: version control
and dependency directories, secrets by name and extension and directory (`.env`, `*.pem`, `.ssh/`), binaries
and media by extension, and a 512 KiB per-file cap. Everything else is indexed, and `maxFiles` bounds the
walk; a scan that hits the cap returns `truncated: true` rather than indexing a prefix and calling it
complete.

**The store is a cache and behaves like one.** `node:sqlite` rather than a native package: the index is a
function of the checkout plus this package, so losing it costs a rescan and nothing else — which is exactly
the property that makes a runtime-provided, still-experimental SQLite acceptable here and unacceptable for
anything durable. A native dependency would mean a rebuild per Node ABI and a class of "works on my machine"
this repository has already paid for once with the bridge. `INDEX_SCHEMA_VERSION` is written into the file;
a mismatch **drops and rebuilds** rather than migrating, because there is nothing in a cache worth migrating.

**It stores no content.** A row is a path, a hash, a size and an mtime. Retrieval (F3) will need text, and
when it does it will have to decide deliberately what text may be stored — `store.ts` makes sure that
decision is not made by accident.

**What is left of wave F:** F3 (FTS5 retrieval), F4 (real `localIndexHits` into context assembly), F5 (the
network-instrumentation test that no source excerpt reaches the backend). F2 landed with F1 — see §6.28.

### 6.28 Wave F2 — the index stops rescanning, and the skip is the feature

Three modules, **15 more tests** (36 in the package), and the first code in this repository that runs `git`.

| File | What it is |
|---|---|
| `reconcile.ts` | the diff: added, modified, removed, unchanged — keyed on the hash |
| `git.ts` | the port the index asks, and a default implementation that never uses a shell |
| `reindex.ts` | the loop: skip if nothing moved, otherwise scan and write only the difference |

**The cheapest index update is the one that does not happen.** A HEAD that matches the last indexed commit
**and** a clean working tree means the files are the ones the index already read, so `reindex` returns after
one `rev-parse` and one `status`. That is the case a watcher hits most: a save that changed nothing, a
rebuild, an editor restart.

**A dirty tree defeats the skip, deliberately.** HEAD equality proves what is *committed*; it says nothing
about an uncommitted edit, and an index that trusted it would serve a retrieval result for a file the user
changed five minutes ago. So the skip needs both halves, and the test asserts each one separately: same
head + clean skips, same head + dirty scans.

**The hash is the identity, not the mtime.** A touched file has a new mtime and identical content; comparing
mtimes would call that a modification, rewrite the row, and — once retrieval exists — invalidate chunks that
nobody changed. `reconcile` compares sha256, so a `touch` produces `unchanged: 1` and zero writes.

**"I could not ask" is not "nothing changed".** `changedBetween` returns `undefined` for a range git cannot
read (an unknown commit, a shallow clone, no repository) and `[]` for a range that is genuinely empty. A
caller that collapsed the two would treat a failed question as an answer.

**The write is ordered so a crash is recoverable.** Added and modified rows go in first, removals second: a
failure between the two leaves extra rows, which the next run corrects, rather than missing rows, which
would be served as "not indexed". `reindex` is idempotent by construction — the second call sees the head it
just stored, a clean tree, and skips.

**The git port is proven against git, not against a fake.** `git.test.ts` initialises a real repository in a
temp directory and asserts that `HEAD` is a commit, that a modified file makes the tree dirty while the
commit stays put, that a commit range names exactly the changed paths, and that an unreadable range is
`undefined`. A machine without git skips rather than fails, because the index is designed to work in a
directory that is not a repository.

**What is left of wave F:** F3 (FTS5 lexical and symbol retrieval), F4 (real `localIndexHits` into context
assembly), F5 (the network-instrumentation test that no source excerpt reaches the backend).

### 6.29 Wave F3 — the index holds text, and says what text

Three modules, **47 more tests** (83 in the package), and the decision F1 deferred: what text a cache
may keep.

| File | What it is |
|---|---|
| `chunk.ts` | line-range chunks, a closed list of declaration shapes, and the credential screen |
| `store.ts` | schema **2**: `index_chunks`, a contentless `chunk_fts`, `index_symbols` — and the queries |
| `search.ts` | the query parser, the four reasons, the ranking, and the bounded excerpt |

**Text follows the read decision.** A file is chunked only if the scan already agreed to read it, so the
ignore list is the first gate and is not re-implemented. `chunk.ts` adds the second: bytes that are not
UTF-8 text are refused even when the extension says otherwise, because a `.txt` full of NULs is a binary
that lied about its name. A file can therefore be *indexed* and *unsearchable*, and the run reports both
numbers rather than letting "no results" mean two different things.

**The ignore list catches secrets by name; this catches them by content.** `.env`, `*.pem` and `.ssh/`
are names. A literal API key pasted into a `.ts` file is not, and that is the shape a leak actually
takes — so every chunk is screened with the same `MEMORY_SECRET_PATTERN` the memory fabric uses for
statements, and a chunk that trips it is withheld and counted. On this repository's own `packages/` tree
the screen withheld **15 of 688 chunks**, all of them test fixtures and documentation with key-shaped
strings. Those files are now less searchable and no key is in a cache.

**The FTS table is contentless on purpose.** `chunk_fts` stores the tokenized body and no copy of it;
the excerpt a hit carries comes from `index_chunks.text`, the original bytes. Storing the text twice
would double the cache to make the same query faster by nothing. `contentless_delete=1` is what lets a
changed file have its old rows deleted by rowid instead of replaying the old text.

**The query is parsed, not forwarded.** `MATCH` is an expression language and a user's string is not, so
a query is reduced to tokens and the expression is rebuilt from those tokens alone. A query of
punctuation returns nothing instead of throwing, and the test asserts *no throw* rather than *no match*.

**Two ranking defects were found by indexing this repository, not by reading the code.** A probe over
`packages/` asked for `createGitPort` and got `createDurableDelivery` first: the tokenizer splits the
identifier into three words, and a symbol sharing `create` sorts earlier by path. It asked for
`packages/index-core/src/store.ts` and got every `index.ts` in the tree, because `index` is one of the
query's words. Both are now rules with tests — the joined identifier is searched beside its words, and a
path-shaped query matches a file *name*, not any of its words. A third defect was caught by a unit test
before it ever ran: the `function` pattern read `functionality()` as `function ality`.

**Symbols are lexical, and the file says so.** No parser: a closed list of declaration shapes at the
start of a line, comment lines skipped. It will miss a declaration nobody writes that way, and it does
not understand scope. That is the trade for a cache whose symbol index exists to make "where is
`createGitPort` defined" cheap — and it now answers that question with `git.ts:59`.

### 6.30 Wave F4 — the hits reach the package, and stay local

Two modules, **14 tests**, and one decision preserved rather than changed.

| File | What it is |
|---|---|
| `index-core/src/context.ts` | `localContextHits`: the search, under a byte budget, with what it cut |
| `context-core/src/context-preview.ts` | `indexHits` in the preview, and exclusion by hit id |
| `context-core/src/session-start.ts` | `attachLocalContext`: the client's half of the merge |

**The prompt still carries memory only.** A hit lands in `contextManifest` — path, line range, content
hash, reason — and its excerpt stays out of `renderedInstructions`. That is not an oversight: the prompt
is the reviewed channel, source text is not reviewed, and an excerpt pasted into the prompt would make
every retrieval result as authoritative as an approved memory while putting file content into the one
artifact a client might one day log. The excerpt is shown in the preview, to the person deciding whether
to offer it. The existing test that pins this was kept, not weakened.

**A merge, not a rebuild.** The backend owns the memory — the projection, the policy, the approved items
— and has no checkout; the client has a checkout and none of the memory. So the client cannot build the
package and the backend must not build the index. `attachLocalContext` adds the hits to the manifest,
returns the server's prompt and hash untouched, and is idempotent: attaching the same hits twice changes
nothing. The hash is not recomputed because it is the hash of what the agent was *told*, and the agent is
told the same thing either way.

**The budget is real, not decorative.** `searchIndex` caps the hit count; `localContextHits` caps the
bytes, because fifty excerpts of 2,000 characters is a hundred kilobytes aimed at a prompt that also has
memory and a conversation. A hit that does not fit is skipped rather than truncated — half an excerpt is
a line range that no longer matches its text — and the count of skipped hits is returned, so "your file
is not in the context" has an answer. On a real prompt against `packages/`, 50 hits were found and 21
were cut.

### 6.31 Wave F5 — the wire carries no source

One integration test, **2 assertions with three guards**, and the first code in this repository that
records its own network traffic.

| File | What it is |
|---|---|
| `tests/integration/context/no-source-egress.test.ts` | the recorder, the real server, the real index |

**It asserts on bytes, not intentions.** `globalThis.fetch` is replaced for the duration of the client's
work and every method, URL and body string is recorded. The client is real: it indexes a checkout
through `index-core`, searches it with the prompt, and posts to the real agent-start route on a real
server. A privacy test that passes because nothing happened is worse than no test, so there are three
guards — the local excerpt must contain the marker *before* the request; the agent-start request must be
among the recorded calls; and the request body's key set must be exactly `freshness`, `laneId`,
`sessionId`, `userPrompt`. There is no field an excerpt could ride in, and adding one fails the test
rather than silently widening the surface.

**The distinction the test now states precisely: the prompt travels, the source does not.** Its first
run failed because the marker appeared in the request — as part of the user's own query. That is correct
behaviour and the test was wrong to forbid it, so the assertion moved to a value that exists only in the
file (`"abcd-efgh"`) and to the identifier as the file spells it.

**What it does not prove.** It observes `fetch` only — a client using `node:http` would not be seen,
which is why the request-shape assertion is paired with it. It does not prove the server never logs what
it receives, only that the client never sends source, and it does not cover the realtime channel.

**What is left of wave F:** nothing, as library increments. CP4's exit gate is **not closed**: the
preview has no screen (the extension holds no credential), no production code calls the index, and the
agent does not receive excerpts by design. `docs/evidence/2026-10-24-wave-f-cp4-index.md` records each
clause and what it does not prove.

### 6.32 Wave E — the editor holds a credential

Four modules, **46 tests**, and the end of the sentence that has stood in the sign-in command since
CP1: *"Sign-in is not available in this build yet."*

| File | What it is |
|---|---|
| `session/api-client.ts` | sign in, select a workspace, refresh, sign out, authenticated GET |
| `session/credential.ts` | the device session, and the keychain seam it lives behind |
| `shell/account.ts` | the flow: prompt, sign in, choose a workspace, refresh once, sign out |
| `shell/activate.ts` | three painted states, and a sequence number so a slow restore cannot win a race |

**The credential travels in exactly one place.** Not in a query string (proxy logs, browser history,
`Referer`), not in a path (server logs), not in a failure message (bug reports), not in a thrown
exception (crash reporters). A failure is a `kind` and a fixed sentence, and the response body is never
read on an error — a server's error body can echo the request, and the request contains the token. The
tests assert this on the bytes: a real HTTP server records the method, path, headers and body, and the
token appears in one header and nowhere else.

**A path cannot leave the origin.** `get` resolves a caller-supplied path against the base URL and
refuses a different origin — `//evil.example/v1/me` and `https://evil.example/v1/me` both resolve
elsewhere. The refusal happens *before* the header is attached, so there is no window in which a token
follows a URL somebody typed. A client that would do otherwise is a token-exfiltration primitive.

**The middle state is the point.** `MissionControlSnapshot` gained `signedIn`, separate from `access`,
because "we know of no caller" and "the caller may do nothing yet" are different sentences. A person who
has signed in and whose account is in no workspace is now told to ask for an invite; before, the model
said "Sign in", which is how a working feature looks broken. The flag is optional and read as *false*
when absent, so every existing fixture kept its meaning and only the new state is new.

**The keychain, not a settings file.** Settings sync, get committed by accident, and turn up in a
support bundle. The session lives in the editor's secret storage behind a three-method seam, so no test
needs an editor. A stored blob this build cannot parse is deleted on read rather than reported: leaving
it means every activation reads garbage and blames the user.

**A failed refresh is a sign-out, not a retry loop.** One refresh when the access token is within a
minute of expiry; a failure clears the session and paints signed-out with a notice. A client that
retried would hammer a server that has already answered, and one that kept the credential would present
a session that cannot work.

**Activation verifies the stored credential with one request.** It is the only thing the shell does
without being asked, and it earns its keep: it proves the token the server holds is the one this editor
has, and it tells the surface whether the control plane is answering at all. Without it the surface
would report "live" for a token revoked an hour ago.

**What E4 landed: the read.** `session/control-plane.ts` is the seven requests that turn a credential
into a surface — the session list first, then the session view, and only if that answered the five
section reads beside it. The session shown is the most recently created **open** one in the selected
workspace, and the derived surface names it in its subtitle: a picker is CP7, and guessing silently is
not an option. A 404 on the session read is "no session", a 404 on a section is an empty section, and
a 401 or 403 anywhere is a dead credential — the shell signs out rather than painting a session that
cannot work. A participant row with `removedAt` for this editor's own user paints `access: "revoked"`
and the next action "ask a workspace owner to restore it".

**The open command is the load, and the retry.** Activation still makes exactly one unasked request
(`me`, in `restore()`); the read happens when a person opens Mission Control, and again every time they
open it — which is also the retry for a read that did not answer. A read that fails with anything but
an auth refusal keeps the last state the server confirmed on screen and paints
`connection: "unavailable"`, with the clock moved so presence expiry is a predicate over now. One
sequence number guards both the account transitions and the loads, so a load that finishes after a
sign-out paints nothing.

**The read is proven against the server, not only against a copy of it.** `control-plane.test.ts`
drives the reader against a real HTTP server serving the routes' shapes (copied from the DTO
builders), and `identity-editor-read-live.test.ts` drives the whole path — `activateShell`, the real
`createApiClient`, the real reader, the real credential store behind a fake keychain — against the
real API over PostgreSQL 16: the session one client created through the public routes is the session
the other client's surface names, with the next action the plan derives. The plan's gate is met for
all six criteria; what has not run is the editor's own painting, which needs a display.

**One stale sentence, recorded rather than fixed.** The model's `connection-offline` action points at
`codehaven.connectBridge`, which is local IPC, not the control plane. E4 made the connection value a
fact from a real read — a read that did not answer now paints `unavailable`, not `offline` — but the
command id was left alone rather than repointed at something that does not exist yet: the right
command is a retry of the read, and the retry is the open command.

### 6.33 Wave P1 — the context preview's model

The CP4 preview increment began, plan first
(`docs/superpowers/plans/2026-10-25-cp4-context-preview.md`): the screen that shows a person what
their agent is about to be given. CP4's gate was the last open thing in the ladder, and all three of
its gaps — no screen, nothing calls the index, and the deliberate paths-not-excerpts rule — needed an
authenticated client, which E4 delivered the day before.

**P1 is the presentation model, and nothing else.** `session/context-preview.ts` turns a
`ContextPreview` — memory entries, index hits, the excluded list, two byte totals — into rows and
sections, following the division `mission-control.ts` established: the model is about meaning, a host
adapter paints it. Its fixtures are built by the real `buildContextPreview` rather than hand-typed,
because this repository has already paid for a fixture typed by the same hand that wrote the type.

**Three rules the model exists to hold.** A removed entry stays visible and marked — a removal is a
decision, not a deletion, and the byte totals drop by exactly what was taken out rather than hiding
it. The two byte totals are reported apart, because memory and the index are separate budgets and a
screen that summed them would hide which half is full. And the excerpt is carried as its own row's
tooltip and never concatenated: a test asserts no string in the presentation carries two excerpts,
which is the client's structural half of ADR-0006 — the preview carries source text, one inspectable
row at a time, and no caller can paint or log it as one blob.

**The extension gained `@codehaven/context-core`** for the model's input type — its first dependency
beyond contracts and the coordination engine. The lockfile was stale in the process: it was missing
the `apps/api`, `packages/db`, `packages/index-core` and `tests/integration` importers entirely, so
CI's `pnpm install --frozen-lockfile` would have failed on the committed state. `pnpm install
--lockfile-only` reconciled it (the pnpm shim on this machine is broken — the store link's layout
moved — and had to be invoked directly from the store's `pnpm.mjs`; recorded in the environment
notes).

**What is not built:** the flow that fills it (P3 — the agent-start client call, the index wired into
the extension, the merge), and the exclusions that persist (P4). The plan's gate for P1 is met by
`context-preview.test.ts` (7 tests); the remaining gates belong to those slices.

**P2 — the screen.** `codehaven.contextPreview` is a third view in the activity bar, painted through
`ShellHost.setContextPreview` by the same tree-provider pattern Mission Control uses: a summary row
carrying the two byte totals, a notice row when the preview is empty (an empty tree reads as "not
loaded" when the truth is "nothing to load yet"), then sections and rows, with each index row's
tooltip carrying its own excerpt and nothing else. The manifest contributes the view and a sixth
command (`codehaven.openContextPreview`), and both pins — the manifest's view list and the shell's
command count — were updated deliberately rather than left to drift. Painted at activation and
re-painted on open; the read that fills it is P3, so the honest paint until then is the empty one.
Extension suite 205 tests (194 pass, 11 known `EACCES`), bundle 878.0 kb, tsc and Biome clean.

**The execution plan for P3–P5** is `docs/superpowers/plans/2026-10-25-cp4-preview-execution.md`:
five tasks, wave 1 being two disjoint tasks (the client call and the index adapter) dispatched to two
parallel agents, wave 2 the merge flow, wave 3 the shell wiring and persistent exclusions, wave 4 the
gate bundle.

**P3a/P3b — wave 1, built in parallel.** `ApiClient.agentStart` posts `{sessionId, laneId, userPrompt,
sessionGoal?, freshness}` and parses the package with the contracts' own schemas — a `promptVersion`
this build cannot render is `malformed`, not a package it half-understands. `session/local-index.ts`
owns only the store's lifetime: open, one awaited `reindex`, then a synchronous `hitsFor(prompt)`; the
pipeline stays in `index-core`, and the file says why the index may be thrown away. Three tests run it
against a real checkout-shaped directory and a real SQLite file, including a credential-shaped chunk
that is withheld rather than redacted.

**Integration found what the agents could not see.** The extension's `tsconfig.json` referenced only
two packages while it now imports `context-core` and `index-core` at runtime — both references added.
The two fake API clients in `account.test.ts` and `activate.test.ts` gained the new method (the account
flow does not build a package; the stub says so). Biome's import ordering in the two agent-authored
files was fixed mechanically. Extension 210 tests (199 pass, 11 known `EACCES`), unit 1493
(1392/37/64), integration 60 (46/14), bundle 879.2 kb, tsc and Biome clean.

**P3c — the flow.** `session/agent-start.ts` is the merge the increment exists for: read the memory
list for the session, resolve each anchor's freshness against this checkout, ask the server for the
package, search the local index with the person's prompt, attach the hits to the manifest, and derive
the preview from the **package** — never by re-selecting memory with a client policy. That correction
mattered: `buildContextPreview` decides which memory belongs in context, and a client has no policy
to decide with, so a re-selection could show a preview that disagrees with what the agent is told.
`previewFromPackage` in `context-core` reads the package's approved memory and the server's own
exclusions, so the two artifacts cannot drift. Every failure is a kind (`refused` / `unavailable` /
`malformed`) and the client's fixed sentence; nothing throws. The memory list is parsed into domain
items by the contract's own schema, with only the two fields a server omits (`id`, `schemaVersion`)
supplied by the client. The extension gained `@codehaven/memory-core` for the freshness resolver.

**What is not wired yet:** the command. `runAgentStart` is built and tested (7 flow tests, 4
`previewFromPackage` tests) and nothing calls it — P4 is the prompt, the index, the paint and the
persistent exclusions.

**P4 — the shell wiring, and the architectural call it forced.**
`codehaven.openContextPreview` now runs the flow: it asks what the person is about to ask, takes the
session the control-plane read already named, observes this checkout, opens the index under the
host's storage path, runs `runAgentStart` and paints. Every refusal is its own sentence and comes
before the prompt (no server, not signed in, no workspace, no open session, no lane, no folder), and
every failure is the client's fixed sentence plus the empty paint — a manifest that no longer reflects
the last attempt is a lie with good manners. Taking a row out re-runs the flow with the exclusion
applied rather than repainting a cache, so what is on screen is what the agent would now be told.

**The checkout observer is a package, not an app — ADR-0007.** The freshness resolver needs a
`LocalWorkspaceState`, and the only producer lived in `apps/local-agent-bridge`. Three ways to give
the extension that state were on the table: borrow it across the app boundary (a relative import
between two deployables, with no precedent in this repository), ask the bridge for it over IPC (the
state carries one sha256 per tracked file and the bridge frame is 64 KiB — a real repository overflows
it before serialization), or write a second producer (two implementations of one fact drift, and the
drift is silent). The producer moved to `packages/memory-core`, beside the type and its only consumer;
an app that needs the state imports it from there, and a second producer is a defect rather than a
variant. Its ten tests against real throwaway repositories moved with it, and the bridge's now-unused
`@codehaven/memory-core` dependency went with the module.

**The exclusions belong to the checkout.** `shell/exclusions.ts` is a queue-serialized store over the
editor's per-workspace state: two rapid toggles cannot both compute from the same list, a blob this
build cannot parse reads as no exclusions, and an id the surface never produced is never persisted.
The memory and index rows carry the toggle command with the row's id as its argument; the excluded
section does not, because the server's decision is a fact about the package, not an offer. The
presentation echoes `removedIds`, so the paint and the store can be compared without reading either.

**One test was tightened, and it is recorded rather than quietly changed.** `bundle.test.ts` asserted
the bundle contains no `node_modules` substring — which could only pass while nothing reachable from
the entry point imported `index-core`. P4's wiring is the first thing that does, and the index's
ignore list names the directory it refuses to descend into. The assertion now matches a path; the
property itself — no `require` of anything but Node builtins and `vscode` — is unchanged.

**Verified:** tsc both clean · Biome 277 files clean · unit **1525 — 1424/37/64** · integration **60 —
46/14** · adapters **119 — 119/0** against live PostgreSQL · extension **238 — 227/11**. Every failure
is the documented Windows socket one. The gate bundle is
`docs/evidence/2026-10-25-cp4-preview.md`.

**A pre-existing flake was found and fixed on the way.** The with-database unit run gave two different
failure counts (41 and 42), and the extra failure was `identity-editor-read-live.test.ts` — a live
test this slice did not otherwise change. Stashing this slice's whole change set and running the same
glob at `HEAD` failed the same test in 2 of 4 standalone runs: pre-existing, not a regression. A
throwaway instrumented probe showed why — the test waited a fixed window for the open command's load,
which is seven sequential reads against a real database, and the load landed 10–44 ms *after* that
window. The fix waits for the condition each assertion checks instead of the clock; the assertions
are unchanged. Six consecutive runs after the fix: 3 pass / 0 fail each.

**What is still not proven:** the painting needs a display; the live two-client path needs
`DATABASE_URL` in CI; and CP5's adapter is what would actually tell an agent anything.

### 6.34 CP5.1–CP5.3 — the adapter contract and the fake provider

With CP4 closed, the ladder's next rung is CP5, and its first three segments are the ones everything
else stands on. The plan is `docs/superpowers/plans/2026-10-25-cp5-agent-adapter-contract.md`; the
package is `packages/agent-core` (23 tests).

**The vocabulary existed with no consumer.** `packages/contracts` already carried
`agentCapabilityManifestSchema`, `agentCapabilitiesSchema`, `agentStateSchema` and `agentEventSchema`
from CP1.2 — a manifest shape, eight capability booleans, six states and seven normalized event types
with a strict "no transcript text" field. Nothing consumed any of it. The adapter is that consumer,
and the fake provider is its first implementation.

**The frozen interface is six methods**, and the honesty lives in the manifest beside them:
`detect`, `capabilities`, `start`, `send`, `stop`, `events`. Two seams carry the product's rules:

- **`start` takes rendered instructions, never a package.** The agent-start package carries the
  manifest — paths, ranges, hashes — and ADR-0006 says the agent is told memory only. An interface
  that took the package would let an adapter put the manifest into the prompt and still be
  conforming; taking the instructions forces the caller to have chosen the reviewed channel.
- **A denied capability is refused, never simulated.** `model` needs `modelSelection`, `resume` needs
  `resume`, an approval message needs `approvals`, and an event richer than coarse status needs
  `structuredEvents`. The fake refuses each one with `unsupported_capability`, and a fixture that
  asks for what its own manifest denies refuses to start at all (`invalid_input`) — the roadmap's
  stop condition ("approval/resume is simulated") is now a test, not a promise.

**The endings are four different facts**, and the fake proves them: finished, failed
(`session_error` then `session_finished(failed)`), crashed (`session_error`, no finish — the run did
not end, it stopped existing) and cancelled. `cancelled` joined `agentStateSchema` for that last one:
a run a person stopped is not a run that failed, and the additive enum value is the honest
representation. `stop` reports `graceful: false` when the provider had no cancellation capability and
the adapter killed it — cancelled either way, but the surface can tell "it agreed" from "it was
killed".

**The fake is deterministic by construction** — no timers, no randomness, a clock that advances one
second per reading. It drives its script ahead of the consumer into a buffer and parks at a pause,
because a provider waits for an approval whether or not anyone is reading: a pull-only stream would
have made "the provider is waiting" expressible only while someone asked for the next event. The ten
fixtures are the roadmap's scenarios (progress, approval, file changes, completion, failure, hang,
duplicates, crash, cancel, resume), and `duplicates` deliberately delivers the same event twice —
deduplication is the consumer's business, not the adapter's.

**Verified:** tsc both clean · Biome clean · agent-core 23/23 · the full unit suite at its documented
Windows baseline. **What it does not prove:** nothing has run — no provider is detected, no process
launched, no worktree exists (CP5.4–5.5 own that); the fake proves the contract, not any provider's
conformance; and `transcriptExport` is a manifest field with nothing behind it until CP5.8.

### 6.35 CI: the first green run, and the four things it took

The status document said CI had never executed. `gh run list` said otherwise: the workflow triggers on
every push, and all five pushes that day had run it and failed — every one at `pnpm format:check`, none
reaching typecheck, the tests, integration, the build or the editor tests. The document was wrong, and
the way it was wrong is the reason this repository distrusts status documents.

Four commits, each uncovering the next layer:

1. **Formatter drift, 58 files** (`25898c23`, `62d9528b`). Not CRLF: the index stores LF (20,574 files
   `i/lf`), and the complaints were real line wraps. The drift was invisible locally for a structural
   reason — `biome format` is unusable on this CRLF working tree, so nobody ran it, and the standing
   check runs with `--formatter-enabled=false`. The first commit formatted the twenty files the
   truncated log named; `gh run view --log-failed` truncates, so the list was incomplete. The second
   formatted the whole tree.
2. **An undeclared dependency** (`56cfc6db`). `tests/integration` imports `@codehaven/index-core` and
   never declared it; a hand-made junction made it resolve here, and pnpm links only what the lockfile
   declares. A junction is not a dependency.
3. **A Node-26-only SQLite bug** (`157244cd`). The index store threw `RangeError: Value is too large
   to be represented as a JavaScript number: 9007336693694464` — reproduced locally by fetching Node
   26.12.1, CI's version. SQLite's FTS5 `contentless_delete` writes a tombstone whose rowid is past
   `Number.MAX_SAFE_INTEGER`, and Node 26's `run()` converts `lastInsertRowid`, so the *next* `run()`
   on that connection throws even for a plain DELETE. Node 22 and 24 read it lossily and never
   noticed. The store now runs every statement whose result it does not read through `all()`.
4. **A test that asserted the wrong refusal** (same commit). The foreign-key case inserted a
   membership whose workspace differed from the RLS setting, so the policy refused first and the
   constraint was never reached. It could not run here — no `psql` — so CI was its first execution.

**The green run** (`40218345043`, 3m29s, Node 26, `postgres:16` as a non-superuser): all 26 steps,
including **the editor-hosted smoke tests under xvfb** — the first time any editor surface has been
exercised with a display — and the database assertion that proves the live suites actually ran.

**What it does not prove:** a person has still never seen the UI; the two-desktop-client check is
CP8.1; and green-on-Linux does not retire the Windows socket failures, it explains them. The workflow
is not yet a required check — that is a repository setting, not a commit.

### 6.36 CP5.4 secure launch, the ACP facts, and why CI still is not required

**The CI required check cannot be set by this session, and not because of a missing decision.** The
repository is private and the account is on GitHub Free; the branch-protection API refuses outright:

```
gh api repos/ATLAS-DEV78423/Project-CodeHaven/branches/main/protection
→ 403 {"message":"Upgrade to GitHub Pro or make this repository public to enable this feature."}
```

Three ways out, all of them a person's: make the repository public, upgrade the plan, or move the
gate into the workflow itself (a scheduled run that fails loudly). Until one happens, "CI is green" is
a fact and "CI must be green" is not. The 26-step green run stands on its own; it is simply not
enforced.

**CP5.4 — the environment allowlist.** `process-registry.ts` spawned without an `env`, so every child
inherited the bridge's entire environment. Two changes, in this order of importance:

1. **The launch declares its environment; nothing is inherited.** `processLaunchPayloadSchema` carries
   `env`, and `ProcessRegistry.launch` always passes it — an absent `env` means an empty environment,
   never an inherited one. The names a launch may use are closed (`LAUNCH_ENV_ALLOWLIST`, 23 names:
   tool discovery, home, scratch, locale, and the three providers' config roots). A name outside the
   list makes the frame invalid, so the launch is **refused, not filtered** — the roadmap's own
   done-when. No credential-shaped name and no code-injection name is on the list, and a contract test
   asserts both by pattern.
2. **The approval names what it approves.** `bridgeApprovalSchema` was
   `{approvedAt, approvedBy}` — an approval that described nothing. The command now lives *inside* the
   approval (`executable`, `args`, `cwd`) and nowhere else in the frame: the payload's top-level
   `executable`/`args`/`cwd` are gone. This was chosen over repeating the command beside the approval
   because a second copy could disagree with the first, and over a digest because the bridge and the
   client would then each need their own implementation of the same rule. One copy makes "approved one
   command, ran another" unrepresentable rather than checked.

   It also keeps the frame legal: the largest legal launch (32 KiB of arguments, 16 KiB of
   environment, a 4 KiB executable and cwd) is 57 KB against the 64 KiB cap, and a contract test
   builds exactly that frame and measures it.

**What the Windows run could and could not show.** The three new protocol tests need the Unix socket,
which fails here with the documented `EACCES`; the same wall as the other 23. One new test does not:
`the registry passes the declared environment and nothing else` spawns a child directly, sets a
`CODEHAVEN_BRIDGE_SECRET` in the bridge's own environment, and asserts the child's environment does not
contain it — **it passes here**. The two socket-bound tests were first exercised by CI, in run
`40262947619` — green, every step, `pnpm test` and `pnpm test:integration` included. So the refusal and
the non-inheritance are now facts on both platforms, established by different tests on each.

The unit baseline moves from 1548 (1447 pass / 37 fail / 64 skip) to 1557 (1454 pass / **39** fail /
64 skip). The two extra failures are the two new socket-bound tests; no existing test changed state,
and the integration suite is identical at 60 (46 pass / 14 fail) before and after.

**CP5.5 — what OpenCode's ACP interface actually offers.** Probed against `v2.0.32` by speaking
JSON-RPC to `opencode acp`; the frames and the full table are in
`docs/compatibility/opencode-acp.md`. The three flags the roadmap asked about:

| Flag | Verdict | How it was established |
|---|---|---|
| `structuredEvents` | **true** | six `session/update` kinds observed during a real prompt |
| `resume` | **true** | `session/load` in a *second process* replayed the first session, including its tool result |
| `approvals` | **false** | the `shell` tool call went pending → completed with **no** `session/request_permission` |

Two corrections to what this session had been assuming:

- **`--session`/`--continue` are not ACP flags.** `opencode acp --help` lists `--login` and global
  flags only; `--session` and `--continue` belong to the top-level CLI. Resume over ACP is
  `session/load`, which is what was actually tested.
- **The provider's credential is not in the environment.** `authMethods` offers only
  `opencode auth login`, so CP5.4's closed allowlist does not cut a provider off from its own
  credentials — a cross-check that arrived from the other side of the slice.

**A finding that outranks the slice.** The manifest's `localOnly` is `z.literal(true)`: every provider
must claim it. OpenCode with a hosted model (its `model` select lists hosted models) sends the prompt —
and therefore repository code — to that model's provider. If `localOnly` means "the agent process runs
on this machine" the claim holds; if it means "no repository content leaves this machine" it does not,
and the contract cannot say which. Recorded in the compatibility document; it is a design decision for
CP5.5, and the roadmap's §10 stop condition is the one that applies.

**What this does not prove:** no provider has been started through the bridge (the probe spoke ACP
directly); `cancellation` and disconnect recovery are unexercised; the approval's display is CP5.7, so
"a person is shown the exact command" is still unbuilt — what exists is that the approval and the
command are one object, which is the part the bridge can guarantee.

### 6.37 The handoff — a clone did not work, and four documents were lying

The question was "is everything pushed, because my teammate will clone it". It was pushed. It was not
clonable, and four documents would have misled him. Found by cloning it, not by reading it.

**1. A clone could not check out** (`7b629d4e`). The vendored editor brings
`vscode/extensions/copilot/.gitattributes` with `*.sqlite filter=lfs`. Its 98 simulation-cache fixtures
were committed as **133-byte pointers**, and the objects were never pushed — `git lfs fetch origin`
answers **404 for every oid**, and they are absent locally too, so the index has always held pointer
text and never a database. Checkout therefore asked the smudge filter for content that does not exist:

```
error: external filter 'git-lfs filter-process' failed
warning: Clone succeeded, but checkout failed.
```

Git left 21,200 files on disk and an **empty index** — the worst possible state, because the tree looks
present. Fixed with a deeper `.gitattributes` turning the filter off for those fixtures. **No blob
changed**: the pointer text is what the index already held. Deleting the fixtures was the alternative,
and it would change a vendored working tree to fix a transport problem.

**2. There was no README** (`41d512d8`). The first thing a new contributor opens did not exist, so
nothing said what the project is, how to run it, or where the honest status lives.

**3. `CONTRIBUTING.md` said the dependency tree was committed.** `git ls-files node_modules` returns
**0**. Anyone following that line would clone, run `pnpm test`, and get `MODULE_NOT_FOUND` with no
explanation. Corrected, with the reason the tree is excluded, and a layout block that predated four
packages.

**4. `AGENTS.md` — the file an agent reads first — was the worst of them.** It opened with *"Here are
the capabilities I can help you with"*, a pasted conversation; it called CP1 the current checkpoint;
it listed Memory Fabric tasks as pending that had shipped two days earlier; and it said the
coordination slice was "uncommitted in the working tree". An agent starting there begins from a false
map. Rewritten (`0e987580`) as a rulebook: read order → what "done" means → where the next task is →
**what not to do** → environment traps → layout → verification → open items. Its status is now
pointers, never copies. `CLAUDE.md` was added because Claude Code reads that filename and would
otherwise never see the rules.

**Two environment facts this produced, now in `AGENTS.md` §6:**

- **Windows cannot create symlinks without Developer Mode.** pnpm links with symlinks and Windows
  refuses them **silently**: the install reports success, `node_modules` gets `.bin` and `.pnpm` but no
  package links, and every command then fails with `Cannot find module …typescript/bin/tsc`. Junction
  creation needs no privilege; symlink creation does. This is why the maintainer's tree has hand-made
  junctions — and why "the build is broken" was the wrong reading of it.
- **The 39 Windows failures were counted, not assumed**: 25 bridge server, 11 extension bridge client,
  3 bridge session-file (POSIX modes, not a socket), plus 14 integration. They pass on Linux.

**The handoff set itself.** `docs/handoffs/` had six handoffs and no index, and
`2026-10-23-unified-status-and-plan.md` still declared itself the single source of truth and said it
won every disagreement — four days and several slices out of date (`1700992d`). It now carries a
superseded banner (the body is untouched: it records how those decisions were reached), and the folder
has a `README.md` stating the rule it lacked — **a handoff is a snapshot of one session, never the
authority.** The first prompt for a new session is
`docs/handoffs/2026-10-26-pick-up-here.md`: read order, the exact baseline counts, the traps, the
rules, and a first reply that is a report rather than code.

**What this does not prove:** a clone was verified on this machine (21,300 files, clean checkout) and
on Linux by CI, not on the teammate's machine; and none of this makes CI *enforced*, which remains a
plan setting (§6.36).

### 6.38 The 2026-10-27 audit — five reports, and what a green test suite was hiding

**What this session was.** Not construction. A full-tree audit was run against the 2026-10-27 wave
(CP5.5 adapter, CP5.7 lane surface, CP6.1–6.2 worktrees, the lane-event route, the E8.2 transport),
because the wave's own evidence bundle ended with a list of things it does not prove and nobody had
followed that list back into the code. Five independent readers were dispatched — packages, API,
bridge/extension, documents-vs-tree, and the verification ladder — and told to report `path:line`, not
summaries. This entry records what they found, in the order it matters.

**1. The composition is dead, and every part of it is tested.** The wave built an interactive transport,
a bridge-backed process port, and a launch-from-handoff composition, and proved them with seven
deterministic tests. `launchLaneAgent` — the function that would launch an agent — is imported by
`test/agent-transport.test.ts` and by `test/opencode-bridge-live.ts` **and by nothing under `src/`**.
`codehaven.startLane` joins the lane, creates and verifies the worktree, attaches the metadata, and then
reports "ready" while throwing the handoff away (`shell/activate.ts:836-838`, with a comment that says
so). The test suite is green and the product cannot start an agent. **This is the exact failure mode
`AGENTS.md` was written against, arriving through a different door: not a false status table, but a
true test suite for code no one calls.**

**2. The approval names the command but not the approver.** `bridgeApprovalSchema` keeps one copy of
`executable`/`args`/`cwd`, which is genuinely good design — "approved one command, ran another" is
unrepresentable. But `approvedBy` is `z.literal("user")`, and `bridge-client/client.ts:413` writes that
literal itself. Meanwhile `session/launch-approval.ts` — the module built to paint the approval, with
`presentLaunchApproval`, `denyLaunch` and `approveLaunch` — **has no caller outside its own test**.
So the one thing the product promises a person ("you approve what runs on your machine") is enforced by
a type that the extension fills in. It is not a lie, and it is not yet true either.

**3. Nothing produces a lane event.** ADR-0009's route, service and table exist, and the route and
service are tested (24 focused tests) — **against the in-memory adapter**. No run posts to it.
`laneEventPorts` is optional in `createApiServer` and no composition supplies it — and it *cannot*:
`PostgresPorts` (`adapters/postgres.ts:117-141`) has no
`laneEvents` member, and `createPostgresLaneEventPort` is exported from `index.ts:63` and imported by
**nothing**, not even a test. The durable lane-event path is proven against the in-memory adapter only.
The roadmap's "the producer is what remains" was accurate; the audit adds that the Postgres half of it
has never executed.

**4. The product has no entry point.** `apps/api/package.json` declares no `scripts` at all. There is no
`main.ts` and no environment-driven composition, so the only code that ever builds a server from a
database is a test. `nextsteps.md` files this under CP8 (0%), which is defensible for *packaging* and
wrong for *the first watched run*: a person cannot start the product, so E8.2's final gate is
unreachable regardless of how well the transport is wired. **The plan moves it to checkpoint D.**

**4b. And even with a server, a person could not get to a lane.** Two more gaps, both structural and
both invisible in the checklist: **no client creates a session** — `api-client.ts` has `joinLane`,
`attachLaneWorktree`, `agentStart` and a generic `get`, and nothing that posts to `…/sessions`, while
`codehaven.startLane` refuses with "no session is open" when Mission Control found none; and **no
account can be verified outside a test** — the only `EmailDeliveryPort` is
`createRecordingEmailPort`, an in-process array whose own comment calls it "the development strategy
until a real provider is chosen" (`credentials/email.ts:41-57`). Neither is a bug. Both mean the
first watched run needs a seeded account and a seeded session, and the plan says so in its task D.3
instead of pretending the product has a first-run path it does not have.

**4c. The schema has no production path either.** `@codehaven/db` is a complete migration library with
**zero production consumers**: every `applyMigrations` call site is a test under
`apps/api/test/adapters/`, and neither `packages/db/package.json` nor `apps/api/package.json` declares a
migrate script. A server started against a fresh database would find no tables and fail every route with
a SQL error that reads like a code defect. The plan adds it as task D.0 — the server applies the schema
and refuses to start when it cannot.

**5. The numbers had rotted, and the rot had a shape.** The same measure appears in four documents as
four different numbers, and the reason is now clear: **each was taken on a different platform and none
of them said which.** Integration is 60/60 on Linux and 46/14 on Windows; both claims are in the tree,
one of them without its platform. The audit re-ran the ladder on Windows today and recorded
**1677 / 1549 pass / 54 fail / 9 cancelled / 65 skip**, and found `biome` checking **315** files —
matching the E8.2 bundle, while this file said 284 and the handoff said 312. `nextsteps.md`'s baseline
commit is one commit stale. Two migration files show as modified while `git diff` is empty — CRLF, not
content.

**6. Two defects nobody had named — and one of them breaks lane start on Windows.** First: **nine tests
in `packages/agent-core/test/opencode.test.ts` never settle on Windows.** They report `cancelled`, which
is node's word for a promise still pending at event-loop drain — a different symptom from the `EACCES`
socket limitation. **The cause is known and it is in the test, not the product:** `opencode.ts:437`
calls `timer.unref()` on the cancel-ack deadline, and the fake process holds no real handle, so the loop
drains before the 8 ms deadline can fire. Production is fine — the child holds the loop — but the test
depends on an incidental ref'd handle, which is the race `AGENTS.md` §5.4 forbids. **The fix is to await
the condition, not to re-ref a timer.** Second, and worse: **`#findWorktree` compares an unnormalized
path.** `parsePorcelain` keys its map by git's raw `worktree <path>` string (`C:/…` on Windows) while
`#findWorktree` looks it up with `path.resolve()`'s form (`C:\…`), so they are never equal. `list()`
normalizes (`worktree.ts:201`); `#findWorktree` (`:410`) does not. **This is a real defect, not an
environment limit: it breaks worktree remove, diff and `#ensureManagedWorktree` — which is exactly
`codehaven.startLane`'s provisioning — on every Windows checkout.**

**7. And one flag contradicts itself.** `opencode.ts:42` declares `cancellation: true` while
`nextsteps.md:176` calls cancellation "unproven" and the CP5.5 bundle says the manifest keeps it
disabled. The cancel path itself passed 2/2 on 2026-10-27. **One flag, three documents, no agreement** —
the same rot as (5), in a place where it changes what a surface offers a person.

**What the audit did not find.** No `TODO`, `FIXME`, `XXX` or `HACK` in any source file under `apps/`,
`packages/` or `tests/` — zero. The incompleteness in this repository is not annotated; it is structural,
which is why reading the tests was not enough and the call graph had to be followed. `packages/*` came
back complete-but-unwired rather than scaffolded; the API's 55 routes all exist and authorize; the
bridge's launch path is genuinely safe (argument arrays, closed environment, containment, SIGTERM →
deadline → SIGKILL).

**What this changes.** `nextsteps.md` remains the checklist and this file remains the record; what is
new is a plan that treats the four seams as the next checkpoint rather than as loose ends —
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`. Its first checkpoint is a baseline a
stranger can reproduce, including **a live database that starts with one command**, because every live
gate here currently depends on a database that is not running and a procedure nobody wrote down.

**What this does not prove:** the audit read code and ran the ladder on Windows; it did not run the live
suites (no database), did not see the editor (no display), and did not run anything on Linux. Every
`[P]` claim it classified "backed" is backed by a test that ran today on Windows — which, for the nine
cancelled tests, means it did not run at all.


### 6.39 The E8.2 wave — two seams plugged, two not, and the numbers re-measured

**2026-10-28.** The 2026-10-27 audit (§6.38) found the loop blocked by four unplugged seams and no
entry point. This wave executed ten of the plan's nineteen tasks, in parallel where the plan said the
files were disjoint, under `superpowers:subagent-driven-development`: one implementer per task, a
separate reviewer per task, a fix round where the review found something, and **the controller
committing after review** — implementers never touched the index.

Ten commits, on `e8.2-first-watched-run`, branched from `cc59006c`:

| Commit | Task | What it is |
|---|---|---|
| `24f92551` | — | The audit, the plan, and the checklists brought into line |
| `9e85199f` | X.1 | Three Windows defects, and none of them was the socket |
| `53dfa296` | 0.2 + 0.3 | A live database in one command, and a typecheck that cannot pass vacuously |
| `aaf4dec5` | 0.1 | The checkpoint 0 bundle, with the three defects its own script had |
| `0507ef1b` | A.1 | The host can ask a person to approve one exact command |
| `de1adda6` | A.2 | A process port that cannot start without a confirmed approval |
| `af8ff967` | B.1 | A lane launch cannot start a provider without an approved command |
| `3831dbb6` | D.0 | The server applies the schema, and refuses to start without one |
| `c0fcfc7f` | D.1 | A composition root that refuses to be vacuous |
| `c6f5764c` | X.2 | One flag, three documents, resolved from the probe |

**What each closed, in the words the gate uses.**

- **0.2** — `tsc --build` now runs `--force`. Both forms exited 0 on today's tree, so the hazard did
  not bite; the flag stays because a stale `.tsbuildinfo` makes the check vacuous and one flag removes
  the class.
- **0.3** — `scripts/live-db.mjs` starts PostgreSQL 16.14 on `127.0.0.1:55432` and prints the
  connection string. **Three defects in the plan's own script were found by running it**: `initdb` is
  not idempotent (now guarded on `PG_VERSION`), `stop()` cannot cross processes (now stops the pid in
  `postmaster.pid`), and `up` cannot exit while serving (it is a foreground supervisor, documented in
  `CONTRIBUTING.md`). The plan also pinned `embedded-postgres@16.14.0`, which does not exist;
  the published version is `16.14.0-beta.17`.
- **A.1** — `ShellHost.confirmLaunch` exists and is implemented in `vscode-host.ts` as a modal that
  names the exact `executable`, `args` and `cwd`. Two review findings were ruled on, not waved through:
  the line deciding whether a process starts was reachable by no test, so the decision moved into
  `isApprovedChoice` in the `vscode`-free module with a test on both branches; and an argv entry
  containing `\n` forged a line in the modal, so argv is rendered with `JSON.stringify`.
- **A.2** — `createConfirmedProcessPort` wraps an `AgentProcessPort` so no child starts without a
  confirmed presentation. The presentation is frozen and the port is given a **fresh copy**, so a
  mutating `confirm` cannot change what runs; the fix round added the test that fails if the freeze is
  removed.
- **B.1** — `confirm` became a **required** parameter of `launchLaneAgent`, which is what makes
  checkpoint A's third clause ("launch without asking does not typecheck") true rather than asserted.
  `ApprovalDeniedError` maps to `{ ok: false, reason: "approval_denied" }`.
- **D.0** — `apps/api/src/migrate.ts` is the first production caller of `applyMigrations`. It throws
  `MigrationDirectoryMissing` when the directory is absent **or empty** (an empty directory would
  otherwise start the server at version 0 — the same vacuous gate, other mask), and it reads the
  schema ledger **before** applying anything, so a database ahead of the build is refused untouched.
- **D.1** — `apps/api/src/main.ts` composes from the environment: `MissingConfigurationError` names a
  variable and never its value, `startApi` returns `{ url, close }`, migration happens before
  `listen`, and the socket binds `127.0.0.1` by default with the advertised url read back from
  `server.address()`. A blank `CODEHAVEN_REALTIME_SECRET` is treated as absent, not as an empty HMAC
  key.
- **X.1** — the three defects that were *not* the socket: the nine `cancelled` adapter tests (a
  `timer.unref()`ed deadline with no real handle — replaced by a wait on the condition), the CRLF-blind
  `create table` regex in `migrations.test.ts`, and **`#findWorktree`, which was a real product bug**:
  it compared `path.resolve()`'s form against git's raw `C:/…`, so worktree `remove`, `diff` and
  `create`'s idempotency branch all answered `not_found` on Windows — the path
  `codehaven.startLane` provisions through.
- **X.2** — `cancellation` stays `true`, resolved from a live probe
  (`docs/compatibility/opencode-acp.md` §5: `session/cancel` settled the pending prompt with
  `stopReason:"cancelled"`, adapter reported `graceful: true`). The three documents now agree, and the
  CP5.5 bundle keeps its original text plus a dated correction — a bundle is evidence of what was true
  then.

**The rulings that changed the plan** — recorded because the next session will hit the same forks:

1. **Work on a branch in the existing tree, not a fresh git worktree.** A worktree needs a full
   dependency rebuild of the hand-made `node_modules` junctions, and the repo's own recorded trap is
   that worktree paths mishandle on Windows.
2. **Implementers do not commit; the controller stages explicit paths after review.** Three agents
   share one index, and `index.lock` races are not worth the parallelism.
3. **Implementers run only their focused tests.** A tree-wide failure mid-wave is ambiguous.
4. **`embedded-postgres` is reached through a junction in the ignored `node_modules/`, not `pnpm add`** —
   any `pnpm install`-class command prunes the `@codehaven` workspace links and takes the suite down.
5. **D.0 vs. D.1 both "modify `main.ts`", and `main.ts` does not exist until D.1.** Ruled: D.0 creates
   `migrate.ts` only; D.1 creates `main.ts` and wires the migration before `listen`.
6. **`LAUNCH_REFUSED` is typed over `AgentRefusalReason | "approval_denied"`**, so a new refusal reason
   fails to compile instead of rendering `undefined` in a dialog.
7. **A review verdict that exists only in a final message can be lost — and was.** Every review after
   that writes a `*-review-verdict.md` file. The ledger cannot recover what the harness drops.

**The measurement, re-taken 2026-10-28 on this tree** (Windows 11, node `v22.22.2`, PostgreSQL 16.14).
Every row states its platform and whether `DATABASE_URL` was set, because a count without one is the
defect this repository keeps repeating:

| Command (invoked as `node …`) | Result |
|---|---|
| `tsc --build` | exit 0 |
| `tsc -p tsconfig.test.json` | exit 0 |
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` — **no** `DATABASE_URL` | **1698 tests — 1575 pass, 50 fail, 0 cancelled, 73 skipped** |
| `DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"` | **121 tests — 121 pass, 0 fail** |
| `DATABASE_URL=… node --test "tests/integration/**/*.test.ts"` | **60 tests — 46 pass, 14 fail** |
| `biome check --formatter-enabled=false .` | exit 0 — **322 files** |
| `node scripts/live-db.mjs up` | listens on `127.0.0.1:55432`; role `codehaven`, `rolsuper=false`, `rolbypassrls=false` |

Against the 2026-10-27 baseline (1677 — 1549 pass, 54 fail, 9 cancelled, 65 skip) the tree is **+21
tests, +26 pass, −4 fail, −9 cancelled, +8 skipped**. The nine `cancelled` are the X.1 fix and they are
the headline: `cancelled` is node's word for a promise still pending at drain, not a pass. The 50
remaining failures are the documented Windows Unix-socket `EACCES` class (34), POSIX modes and
symlinks, and the 4 `psql`-gated `packages/db` tests that cannot run without the binary. **They are
not weakened, and they are not new.**

**What went wrong, recorded rather than smoothed over:**

- **All three subagents in flight failed at once with HTTP 429** (usage frequency). The re-review of
  D.0's fix, the re-review of D.1's fix, and both commits were therefore done **by the controller**.
  Each finding was verified against the code and both suites were run by hand — but what is missing is
  the independent seat, and that is weaker evidence than the rest of this ledger.
- **A final whole-branch review has not run.** It is the first thing the next session should do.
- **The controller once told an implementer that its own manifest edits "pre-existed"**, because it read
  the files after the edit. Corrected in a follow-up message. The lesson is the repository's oldest
  one: a `git status` before an inference, not after.
- **Two of the plan's own test sketches were wrong** — X.1's step-1 test had the wrong result shape and
  passed before the fix; A.1's RED signal is a type error rather than a red test, because Node strips
  types. Both were extended until they failed for the right reason.

**What this wave does not prove.** That a lane can start: `codehaven.startLane` still ends by showing
`LANE_START_READY_MESSAGE` and dropping the handoff (`activate.ts:836-838`). That an event is durable:
nothing posts to ADR-0009's route. That a person can sign in: `startApi` serves, but D.3's seed does not
exist. That CI agrees: every number above is Windows/node 22 and CI is `ubuntu-latest`/node 26. And that
a person has watched anything — E.3 is manual and no agent can close it.

### 6.40 The rest of E8.2, CP5.6, and the row that follows its own run

**2026-10-29/30.** §6.39's wave stopped at ten tasks. This one finished E8.2's remaining eight, added
CP5.6 (two more providers) without leaving the ladder's order, and closed a defect its own first
attempt found. Same subagent-driven discipline: implementers ran focused tests and committed nothing;
the controller reviewed each diff, staged explicit paths, and made one commit per task.

Ten commits on `e8.2-first-watched-run`, none pushed:

| Commit | Task | What it is |
|---|---|---|
| `43e4dbce` | E.2b | the surface fetches each lane's replay, so a row can show an event |
| `a03491c8` | — | a person can sign in: `accountPorts` is composed in `main.ts` |
| `16276b3d` | D.3 fix | the seed opens the lane the start names, and a re-join is the same claim |
| `77bbd23f` | — | E.3 is recorded as a person away, not a seam away |
| `0fa1a34f` | E.2 fix | a lane longer than one page still shows its ending (`after: latest - 1`) |
| `7669304c` | — | `endInput` across the seam: an adapter can close the agent's stdin |
| `13229581` | CP5.6 | the Codex and Claude Code adapters, documented and not yet observed |
| `5fa6d8aa` | — | the baseline numbers this branch actually produces |
| `fc74d916` | — | the lane row follows the run it started |
| `82c3f866`, `66d63f44` | — | the docs that say what the row does, and what a correct one looks like |

**CP5.6 — two providers, and what "documented" means.** `packages/agent-core/src/codex.ts` (603 lines)
and `claude.ts` (598) are two more implementations of the adapter contract, sharing one
`ndjson.ts` — a bounded line-delimited-JSON reader (`MAX_NDJSON_LINE`, `NdjsonError`) — because two
providers writing one format is one reader, not two. 29 unit tests (11, 11, 7) and one manual probe
each (`test/codex-live.ts`, `test/claude-live.ts`), plus a matrix per provider in
`docs/compatibility/{codex-cli,claude-code}.md`. **Every row says "documented", not "observed"**, and
each file says what a probe would establish.

Two facts were **measured** on this machine, not assumed, because they decide whether an adapter can
even be closed (`docs/compatibility/*` §7/§8):

- `codex exec --json` with a piped stdin waits for EOF **indefinitely** — "Reading additional input
  from stdin…", held the full 15 s;
- `claude -p` waits 3 s and proceeds — "no stdin data received in 3s, proceeding without it", 4249 ms
  end-to-end against an invalid model, so no inference was paid.

That is why `AgentProcess.endInput` is a **required** port member and never rejects (`7669304c`): a
"maybe" in this seam is what produced the hang. Closing a pipe the provider never reads is a no-op;
not closing one that waits forever is a dead run.

**The defects this wave found in its own work.**

- **A lane longer than one page painted no ending** (`0fa1a34f`): a replay page that is not caught up
  now gets one bounded second GET at `after: latest - 1`, which is caught up by construction. Asserted
  by the exact URL list, not only by the row's content.
- **The row never moved.** `runLane` posts a run's events to a durable route and the surface reads
  that route — and nothing connected the two, so the row a person was watching showed the *previous*
  run's event until they reopened Mission Control. `fc74d916` makes the run announce its first
  **accepted** event and its own settle, and the shell reads at those two points. **Not a poll** (two
  reads per run, both caused by the person's own start), and **not a stream** — the extension has no
  SSE client at all, and the server's stream carries `activity_events`, not lane events. A row that
  only changes on reopen is now recorded as a finding, not a limitation (`docs/evidence/…-e8.2e…` §6).

**Where E8.2 stands.** 18 of 19. E.3 — a person, a display, and a run started by the product — is the
nineteenth and **cannot be closed by an agent**; nothing on the code side blocks it, and the runbook
says what a correct row does.

**Every number from this wave carries its platform.** Linux (Arch), node `v26.7.0`, invoked as
`node --test …` / `node node_modules/…` because `pnpm run <script>` can prune hand-made links.

| Command | Result |
|---|---|
| `tsc --build` | exit 0 |
| `tsc -p tsconfig.test.json` | exit 0 |
| `biome check --formatter-enabled=false` | exit 0 — 339 files, and clean on every touched file |
| unit, **no** `DATABASE_URL` | **1787 — 1710 pass, 0 fail, 77 skipped** (at `66d63f44`) |
| unit, **`DATABASE_URL` = Docker PostgreSQL 16** | **1787 — 1785 pass, 1 fail, 1 skip** — the failure is the known `migrations.test.ts` isolation one, **25/25 alone on a fresh database** |
| integration, `DATABASE_URL` set | **60 — 60 pass** (last run before an extension-only commit) |
| the three CP5.6 suites alone | `ndjson` 7/7, `codex` 11/11, `claude` 11/11 |
| `packages/agent-core/test/codex-live.ts` / `…-live.ts` | **not run** — each spends tokens and needs a signed-in CLI; `claude -p` here answers `Not logged in` |

`packages/db/test/migrations.test.ts` is **not isolation-safe** (it asserts a fresh database against the
shared `DATABASE_URL`); it passes alone and fails in a parallel run. It is pre-existing and documented,
not a regression, and it must not be "fixed" by weakening the assertion.

**What this wave does not prove.** No Codex or Claude model call was ever made from this tree, so no
matrix row is observed. No provider other than OpenCode is reachable from the product (CP5.7 is the
selection surface, and every lane joins as `generic`). The OpenCode live completion is still unexplained
from 2026-10-27 and was not re-probed. And no person has watched a run.

---

### 6.41 The 2026-10-30 re-measurement — four commands, and a header that rotted in a day

**2026-10-30, Windows 11, node `v22.22.2`, no `DATABASE_URL`, at `2d646580`.** No feature work: this
section exists because the numbers had to be taken again, and because the header at the top of this
file was wrong. `2d646580` is the branch's last commit; the branch merged into `main` at `f51694cf`
and was pushed.

| Command | Result |
|---|---|
| `tsc --build --force` | exit 0 |
| `tsc -p tsconfig.test.json` | exit 0 |
| `biome check --formatter-enabled=false .` | exit 0 — **339 files** |
| unit, no `DATABASE_URL` | **1787 tests — 1659 pass, 51 fail, 0 cancelled, 77 skipped** |

The 51 failures are the documented Windows bridge/socket/POSIX class: the Unix domain socket
answering `EACCES`, POSIX modes, symlinks. **They are not regressions.** At the same commit on Linux
the suite was 1787 — 1710 pass, 0 fail, 77 skip, and 1659 + 51 = 1710, so the same tests pass there.

**The finding.** The header this file carried until today still said the branch was "not pushed",
"34+ commits ahead of `main`", and that `main` was at `cc59006c` and had "not been merged" — all
three false within a day of being written, and `nextsteps.md` carried two of them too. This is the
**third** occurrence of this exact failure mode: the first two were test counts, this one is the
merge state. A status document is not evidence, and a number is true only at a commit and a moment.

**What this section does not prove.** Nothing about a run: no agent started, no person watching, and
the provider's completion still unexplained. It records two compiles, one lint and one test run.

---

### 6.42 CP5.7's first half — the lane declares what the adapter can actually do

**2026-10-30.** One defect, one refactor, seven tests. The defect was the first row of §8.2 and it
had survived three waves because it was invisible to a green suite: `UNWIRED_LANE_PROVIDER`
(`lane-start.ts:66`) hardcoded `providerId: "generic"` and every capability `false`, with a comment
that said "No agent adapter is wired into the extension yet" — while `activate.ts:287` launched
OpenCode for every lane. So a real OpenCode run painted a surface offering nothing.

**The refactor is an ordering fact, not a preference.** An adapter needs its process port at
construction, and the port is the only place that can show a command to a person before it runs. The
join needs the capability set. The join happens before the launch. Therefore whoever builds the
adapter must build the port — which `launchLaneAgent` used to do internally. It is now split:
`createLaneAgentPort` builds the gated port, `launchLaneAgent` starts an adapter it is handed.
`runLane` then reads: port → adapter → `capabilities()` → join → launch.

| File | Change |
|---|---|
| `session/providers.ts` | **new** — `createProviderRegistry`, `adapterFactoryFor`, `DEFAULT_PROVIDER_ID`; maps `opencode`, `codex`, `claude-code`, and deliberately not `generic` |
| `session/agent-transport.ts` | `launchLaneAgent` split; `createLaneAgentPort` extracted |
| `session/lane-run.ts` | `RunLaneInput.lane` is now `Omit<StartLaneInput, "providerId" \| "capabilities">` — a caller able to supply them is a caller able to lie |
| `session/lane-start.ts` | `UNWIRED_LANE_PROVIDER` deleted |
| `shell/activate.ts` | `providerId` option; factory resolved from the registry; the join no longer passes a constant |
| `extension.ts`, `package.json` | `codehaven.provider` setting, enum `opencode`/`codex`/`claude-code`, default `opencode` |

**The regression test is the point.** `lane-run.test.ts` builds a fake adapter whose `providerId` is
`codex` and whose manifest sets `structuredEvents` and `cancellation` true, then asserts the captured
join body deep-equals `{ laneId, providerId: "codex", capabilities: manifest }` **and** that
`capabilities()` was asked before the join — a manifest read afterwards could only disagree with the
lane. Against the old code this test fails.

**Two existing assertions changed, and both had encoded the defect:** `activate.test.ts` expected
`providerId: "generic"` with only `localOnly` true, and "a refused join builds no adapter" now expects
one factory call — the adapter must exist before the join — while still asserting zero frames and
zero posts. Neither was weakened; both were describing the bug.

| Command (2026-10-30, Windows, node `v22.22.2`, no `DATABASE_URL`) | Result |
|---|---|
| `tsc --build --force` | exit 0 |
| `tsc -p tsconfig.test.json` | exit 0 |
| `biome check --formatter-enabled=false .` | exit 0 — **341 files** |
| unit suite | **1793 — 1665 pass, 51 fail, 0 cancelled, 77 skip** |

**+6 net tests, +6 passes, and the failing set is byte-identical to the pre-change run** (`diff` of
the two `not ok` lists is empty). That is the only regression evidence worth having here: an equal
count could hide a swap.

**Two cuts a review pass made, and both removed a second implementation.** The first draft had
`adapterFactoryFor` return `undefined` for an unknown id and `activate.ts` fall back to a hand-built
`createOpenCodeAdapter` — two places that build the default adapter, which is exactly the drift
`AGENTS.md` §5.1 warns about. `DEFAULT_PROVIDER_ID` is now `"opencode" satisfies ProviderId`, the
registry's type *requires* an `opencode` factory, and `adapterFactoryFor` is total, so the fallback
arm and the duplicate construction are gone. The second was an exported `Platform` alias used once.

**What this does not prove.** No provider was run. `codex` and `claude-code` now have a production
call site, but neither has made a model call from this tree, so their matrices stay "documented".
Selecting a provider still does not *detect* it: a lane is joined for a provider that may not be
installed, and the failure arrives at launch. Detecting before the join — so a worktree is not
created for a provider this machine cannot run — is the next half of CP5.7.

### 6.43 Phases A and B begun: detection before the join, the snapshot contract, and two slices

**Written:** 2026-10-30, on `cp5.7-lane-manifest`, nine commits ahead of `main` at `f51694cf`. The
plan this wave follows is `docs/superpowers/plans/2026-10-30-phased-execution-to-beta.md`.

**CP5.7 is now complete.** `runLane` asks `adapter.detect()` before `startLane` joins, so a lane and a
worktree are no longer created for a provider this machine cannot run. A refusal costs nothing on
either side. The regression test asserts the join port was **never called**, not merely that the phase
says `detection`: an equal-shaped refusal that still joined would be the defect. A throwing `detect()`
is refused as "could not be checked" rather than "not installed", because the three adapters catch
their own spawn failures — a throw means the adapter failed, and "install it" is wrong advice for a
detection that never answered.

**Four of the six deferred E8.2 debts are paid.** `withLiveHandle` has a deadline (ten seconds, twice
the adapter's cancel-ack, so it fires only on a hang); the approval button's label is one exported
constant, because the host compares the click against it and renaming one side would have turned every
approval into a denial; `worktree.ts`'s stale `resolved` alias is gone. **Two are deliberately left
open**: the approval presentation built in two places cannot be merged without giving the gate a
`workspaceId` and `env` it does not have, and the gate's by-reference `env` is unreachable from the
surface. Both are recorded, not fixed.

`parsePorcelain`'s `process.cwd()` resolution was investigated and **left alone**. `git worktree list
--porcelain` prints an absolute path even for a relatively-added worktree, so the branch is
unreachable, and that function carries the Windows `C:/` normalisation a careless edit already broke
once. The debt note described a latent risk, not a bug.

**CP6.3's contract is in place (B.0).** `snapshotCreatePayload/Result` and `applyPayload/Result` are
added, additive throughout. `authorId` and `deviceId` travel in the payload because the bridge has no
identity of its own — a bridge-minted id would be a lie about who wrote the commit. The journal record
gains `apply`/`apply_merge` and two **optional** fields, because that shape is a `strictObject` that
`list()` parses on every read: a required field would have made every record CP6.1 already wrote
unreadable, and `list()` throws rather than skipping one.

**B.1 is the first thing that ever created a snapshot.** `refs/cosession/<session>/<lane>/<snapshotId>`,
create-only via `update-ref` with the zero old-value, so a second call cannot move a ref another lane
may be holding. `baseCommit` is verified with `merge-base --is-ancestor` rather than trusted, because
a caller who read `list()` will pass the worktree's current head — `list()` reports
`baseCommit: entry.head`, so after a snapshot the base it reports *is* the snapshot. A lane with
nothing to commit is refused as `empty_snapshot` instead of minting a record claiming work that does
not exist. `--no-verify` and a fixed identity are deliberate: a commit hook is arbitrary workspace
code, and a workspace-chosen author is a lie.

**CP7's two halves are begun, and one assumption in the plan was false.** The stream emitted activity
events only, and a lane append does not write one (ADR-0009 §1), so **a client alone could never have
moved a lane row** — the plan said the gap was a client, and it was not. `changedAfter` is now the
notification read ADR-0009 §5 permits, inside the same `inWorkspace` scope as `replay`, with a
five-second overlapping watermark: a duplicate frame is harmless because the client dedupes by
`laneSequence`, and a missed frame is a row that never moves. The ticket route now prefers
`Authorization: Bearer` over `?ticket=`, keeping the query path for `EventSource`; a bad header is a
`401` and does **not** fall back to the query. The client can now mint a ticket and distinguish `501`
(`unsupported` — keep polling) from a malformed body, which is the distinction the whole degrade path
depends on.

| Command (2026-10-30, Windows 11, node `v22.22.2`, no `DATABASE_URL`) | Result |
|---|---|
| `tsc --build --force` | exit 0 |
| `tsc -p tsconfig.test.json` | exit 0 |
| `biome check --formatter-enabled=false .` | exit 0 — **343 files** |
| unit suite, per directory | **1818 — 1690 pass, 51 fail, 0 cancelled, 77 skip** |

**+25 tests, +25 passes, and the failing set is the same 51 names** — 16 in
`desktop-extension/test/bridge-client/`, 35 in `local-agent-bridge`, all Unix socket, POSIX modes,
symlinks or signals. Skips stay at 77. **The glob invocation is not a reliable gate on this machine:**
it hung twice at ~957 tests under parallel load, and `packages/contracts` timed out once in a
per-directory loop while passing alone in four seconds. Run it per directory and re-run anything that
times out before calling it a failure.

**What this does not prove.** No provider was run, no snapshot was published to a server, no apply
exists yet, and the Postgres `changedAfter` query has **never executed** — there is no
`DATABASE_URL` here, so its RLS scope, its `recorded_at > $2` exclusivity across a `timestamptz` round
trip and its `lanes` join are unproven. (The stream had no client when this section was first written;
§6.44 records the one that now exists.)

### 6.44 B.2, the stream client, and the payload that was waiting for B.2

**Written:** 2026-10-30, three commits after §6.43. **Measured:** 1838 tests — 1710 pass, 51 fail,
0 cancelled, 77 skip; `tsc` clean in both forms; biome clean over **345 files**. The 51 are the same
names.

**B.2 — a diff can name two commits.** The diff compared a base against the *working tree*, so a
published snapshot could not be described at all: its worktree may already have been removed. `diffLane`
takes an optional `headCommit`; when it is present the command runs at the repository root and diffs
`base..head`, so the worktree is irrelevant. The two `git` invocations and the path-validation loop
**moved** rather than being retyped, because a forked diff path would let the counts drift — and one of
the four tests compares the two targets' numbers for exactly that reason.

**B.0.2 then landed, because B.2 removed the reason for deferring it.** The payload now carries an
optional `headCommit`. Two things had to move with it, and both were found by a failing test rather
than by reading: the manager called `#ensureManagedWorktree` before *every* diff, so a snapshot diff
would have recreated the worktree it does not read; and `#target` requires the directory to exist and
throws `not_found` otherwise, so it cannot be called at all when the worktree is gone. The new test
asserts on the **filesystem**, not on the result — a diff that answers correctly while recreating the
worktree still leaves work to clean up.

**CP7 tasks 3 and 4 — the client, and one projection.** `session/lane-stream.ts` is the client: a pure
frame parser, one connection, a loop. `EventSource` does not exist in Node, so it is `fetch` plus a
stream reader. It buffers until a blank line, because a frame arrives split across reads and a parser
that assumes one read per frame passes a test and fails in production. An idle watchdog aborts a silent
connection — a stream that stops without saying so is a row that freezes with nobody told — and
`revoked` stops without retrying, because reconnecting would hammer a refusal.

The wire now has **one projection**: `lastLaneEvent` and `applyLaneChange` both call `projectLaneEvent`,
so a row means the same thing after a replay read and after a frame. A second projection is exactly how
the two paths would drift, and one test pins it by comparing the two paths' output.

**What this does not prove.** At the time of writing nothing consumed the stream; §6.45 records the
composition that now does. No apply existed yet either — also §6.45. No snapshot has crossed the wire,
and the Postgres `changedAfter` query is still unexecuted.

### 6.45 B.3 apply, and the composition the plan got wrong

**Written:** 2026-10-30, two commits after §6.44. **Measured:** 1846 tests — 1718 pass, 51 fail,
0 cancelled, 77 skip; `tsc` clean in both forms; biome clean over **347 files**. The 51 are the same
names.

**B.3 — an apply is a three-way merge that commits nothing.** `merge --no-ff --no-commit`, so a clean
apply leaves the change staged and a conflicting one leaves both sides in the file with `MERGE_HEAD`
set. Nothing is committed, deliberately: an apply that committed would make the conflict unresolvable
by a person and would move a branch on the strength of a merge nobody reviewed. **On conflict there is
no `merge --abort`** — the conflict sides are the deliverable — and the test asserts the file holds
`<<<<<<<`, `>>>>>>>`, both texts, and that `git status --porcelain` starts with `UU`. A target lane
that advanced past the snapshot's base is refused **before any merge runs**, because merging then is a
different three-way merge than the one a reviewer saw.

The journal record is written before the merge and removed on a clean exit, following the lifetime
`create` already uses — the plan's step 7 said to write it with `resultCode: "ok"`, which would have
left a permanent record for an operation needing no recovery, and `list()` returns everything. A
conflict keeps its record with `recovery_required`, because `gitResultCodeSchema` still has no
`conflicted` member. **B.4 owns settling that.**

Two things the runner forced, both found by failing tests rather than by reading: `merge` needs the
fixed `-c` identity or it exits `128` with "Committer identity unknown" under the stripped environment;
and a lane created from a *later* commit on the same history still has the base as an ancestor, so the
moved-base test amends the base rather than advancing the lane.

**CP7 task 5, and a plan instruction that could not work.** The plan said to delete the run's two
self-reads and pass `onFirstPost: undefined`. Both fragments choose `streamDegraded` at **composition**
time — when `runLane` is called, before the stream has connected — so the value is always `true` and the
read always runs. Deleting the settle read instead broke an existing test, and the test was right:
without it a deployment with no realtime secret freezes on "running" forever.

What shipped gates each read **at fire time** on `streamDegraded`, which starts `true` and is cleared by
the `ready` frame reporting `lanes: true`. A `501` from the ticket route leaves it degraded and both
reads behave exactly as before. The plan's Task 5 now carries this correction in place, because a
future reader would otherwise repeat it. The stream never holds a token: `mint` asks the account for a
session on every connect and refuses one whose workspace moved.

**One hazard recorded, not fixed.** A load that lands *after* a frame replaces the snapshot the frame
moved. Harmless in production — the replay carries the same durable event — but it is the same hazard a
reconnect has, and it silently reverted the first draft of the composition.

**What this does not prove.** No snapshot has crossed the wire — the apply and the snapshot are
reachable only from tests, because the bridge allowlist `case` is B.5. Nothing has been applied between
two machines. The Postgres `changedAfter` query is still unexecuted. CP7's gate (task 6) is not written.

### 6.46 B.4 and B.5 across the wire, two gates, and the count that is not the count

**Written:** 2026-10-30, after §6.45. **Commits:** `a65f6271` (B.4), `b565f47f` (B.5). **Measured on
cp5.7-lane-manifest, Windows 11, node `v24.19.0`, no `DATABASE_URL`:** per-directory unit run **1860
tests — 1728 pass, 54 fail, 0 cancelled, 78 skip**; `tsc --build --force` and
`tsc -p tsconfig.test.json` exit 0; `biome check --formatter-enabled=false .` exit 0 over **350
files**. The 54 is the documented 51 plus **3 new socket-dependent wire tests**, one of which is mine.

**B.4 — a recovery record can be found by what it was.** `findApply` reads `list()` and keeps the
newest record whose stage is `apply_merge` and whose target lane and snapshot commit match. It answers
"is there an unfinished apply of *this* snapshot into *this* lane", which is the question a restart
asks. The conflict record keeps `resultCode: "recovery_required"`, not `conflicted`, because
`gitResultCodeSchema` has no such member — §6.45 said B.4 owns that, and B.4 did not mint a schema
member to make a string read better. A record is a recovery hint, not a status.

**B.5 — the two commands are reachable, and a failure is mapped, not leaked.** `git.snapshot.create`
and `git.apply` join the bridge allowlist with the same shape as `git.diff`: validate the payload,
pick the per-workspace manager, run, `parseContract` the result. Each manager error becomes a typed
envelope rather than a message: snapshot `missing_object → git_missing`, `stale_base → git_stale`,
`empty_snapshot`/`unsafe_ref → conflict`, `recovery_required → internal`; apply `dirty_target →
conflict git_dirty`, `unsafe_path → invalid_request git_unsafe`. The extension client gained
`createSnapshot`/`applySnapshot` mirroring `gitDiff`, and its test asserts the **request payload has no
`path` key** — the workspace is named by id, never by a filesystem path, so a path cannot reach a log.

**Two gates, both reviewer-runnable, both exited 0.**

| Gate | Result | What it drives |
|---|---|---|
| `node scripts/cp6-gate.mjs` | **14/14 PASS**, exit 0 | real `createGitSnapshotManager`/`createGitApplyManager`/journal against throwaway repositories: clean apply, conflict markers + `UU`, precondition refusals, recovery lookup |
| `node --test apps/desktop-extension/test/lane-stream-gate.test.ts` | **7/7 PASS** | a real `node:http` server on `127.0.0.1:0`, the real `createApiClient`, the real `startLaneStream` + `applyLaneChange` + `deriveMissionControl`; every GET asserts `authorization: Bearer …` and `url.includes("ticket=") === false` |

CP6's gate needed two deviations from its plan, both recorded in the script and the bundle. The plan's
clean fixture leaves the target dirty, so the apply correctly refuses it as `dirty_target`; the
fixture now commits the target lane's own edit first and asserts the apply creates **no new commit**.
And the journal value is `recovery_required` for the reason above, not the plan's `conflicted`.
CP7's first gate was written over a fake `fetch` and could not assert the URL rule at all; the gate
above is the real one, and the evidence bundle carries a dated correction saying so.

**Three findings about measurement, not about code.** A single-glob unit run printed
1677/1548/55/9/65 and then hung — the documented parallel-load hang — so the recorded number is the
per-directory run above, not a number averaged from two. The shell here is node **v24.19.0** while
`AGENTS.md` §3 records the baseline on v22.22.2; no suite failed for the difference, and that is the
whole claim. And `nextsteps.md` §1 now carries two rows — the new measurement and the prior baseline —
because replacing the old one would erase the comparison the next reader needs.

**What this does not prove.** The two bridge wire tests in `server.test.ts` **have not been observed
passing here** — they bind a Unix socket and fail `EACCES` on Windows, like the 51 before them; CI on
Linux is their arbiter, and until it runs they are a test that compiles and fails for a platform
reason. `cp6-gate.mjs` drives the managers directly, not through the socket, so it proves the Git
behaviour and not the allowlist. The lane-stream gate proves the credential rule and the row
transition; it does not prove a real Postgres `changedAfter`, a real proxy, a real ticket lifetime, or
a real display. Nothing publishes a snapshot to the API — CP6.7.

### 6.47 The server learns a snapshot exists, and a restart names recovery

**Written:** 2026-10-31, after §6.46. **Commits:** `068f67e3` (contracts), `bf59a97d` (actions),
`1fc980fb` (migration), `3791711f` (service + memory port), `c3774795` (Postgres adapter), `faf9c3bf`
(adapter fixes), `df457cb3` (routes), `e1c7a43a` (route fixes), `45c7cd42` (composition root),
`e5913944` (recovery), `3558b64e` (test matcher). **Measured on Windows 11, node `v24.19.0`:** unit
suite per directory **1922 tests — 1780 pass, 54 fail, 0 cancelled, 88 skip**; `tsc --build --force`
and `tsc -p tsconfig.test.json` exit 0; `biome check --formatter-enabled=false .` exit 0 over **357
files**. With `DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test`, the live
snapshot adapter suite is **10/10**, and `scripts/cp6-gate.mjs` is **14/14**.

**The wire first.** A snapshot's server-side life is `published → reviewed → applied → merged |
conflicted`, and the server never stores `local`: publish writes `published`. Four routes under
`…/sessions/:sessionId/lanes/:laneId/snapshots` answer through `snapshotResultSchema` /
`snapshotListResultSchema`; there is no second DTO, because a second mapping beside the contract is
the drift this repository has already paid for. A conflict is `409` with `details.reason` from the
contract's closed set; a deployment without the port group answers `501` on all four routes before
it authenticates. `authorId`/`deviceId` must equal the caller's, and an author cannot review their
own snapshot — the design's risk table named self-acceptance, so the refusal is a test, not a
convention. Review and apply are audited; publish is not.

**The store second.** `postgres-snapshots.ts` uses conditional UPDATEs (`where state = …`) as the
serialization point and `on conflict do nothing` plus a re-read on zero rows, because the primary key
is global while another tenant's row is invisible: catching `23505` would report a different tenant's
collision. A duplicate is decided by evidence columns — `reviewed_by` for review,
`applied_lane_id` + `applied_result` for apply — not by "the row exists". Ten live cases cover the
happy paths, the retries, and every refusal; the plan's amendment (`5e1083f9`) is where the
key-before-id order and the evidence comparisons were fixed before implementation.

**Recovery third.** The bridge wrote its journal record before `merge --no-commit` and left it on a
conflict, but the next apply only saw dirt and said `dirty_target`; a crash mid-merge reached the
socket as `internal`. `#requireClean` now reads the journal for the exact four-field scope when the
target is dirty: a record means `recovery_required`, its absence still means `dirty_target`. The
apply mapper carries that as `409 conflict` / `git_recovery_required`. The other two mappers keep
their `internal` arm — those are different situations, and the plan said so.

**Two rulings worth keeping.** `publish` does not consult `lanes.left_at`: publishing records work
already committed, the conflict set has no `lane_left`, and the memory adapter never read it — a
Postgres-only refusal would be divergence, not safety. And the CP6.9 checkpoint here is the
*server* one; the incoming-changes UI is out of scope and remains open in `nextsteps.md`.

**The gate moved with the contract.** `cp6-gate.mjs` asserted the second apply was `dirty_target`;
after C.9 that check printed **FAIL 13/14** (`actual 'recovery_required'`, `expected
'dirty_target'`), and the expectation moved rather than the code. The bundle quotes the red and the
green. `apply-recovery.test.ts` carried the same superseded expectation and was re-asserted —
same inputs, stronger test.

**What this does not prove.** The bridge's `409` wire assertion is **not observed here**: it binds a
Unix socket and fails `EACCES`, like the 54 before it. The route suite's "second client" is a second
token in one process, not a second machine; there is no Git host, so source cannot be fetched. No
display paints a published snapshot. Concurrent publishers were not raced, the `on conflict do
nothing` re-read branch was not reached in the live suite, and `conflictedPaths` have no server
column — the local journal owns them. `merged` stays unreachable by design.

### 6.48 The final review finds two claims that were not true, and the fix round makes them true

**Written:** 2026-10-31, after §6.47. **Commits:** `bc0b3525` (a recovery record is read only while
its merge is on disk), `bc44360c` (a review names the session it was authorized in), `1a1a6b82` (a
published row carries no apply evidence, plus the `AGENTS.md` pointer and an import move).
**Measured at `1a1a6b82` on Windows 11, node `v24.19.0`:** unit suite per directory **1927 tests —
1783 pass, 54 fail, 0 cancelled, 90 skip**; `tsc --build --force` and `tsc -p tsconfig.test.json`
exit 0; `biome check --formatter-enabled=false .` exit 0 over **358 files**. With `DATABASE_URL`,
the live snapshot adapter is **12/12**, and `scripts/cp6-gate.mjs` is **14/14**. The delta against
§6.47 is **+5 tests, +3 pass, ±0 fail, +2 skip** — the two skips are the live adapter's new cases,
and **no existing failure changed class**.

**The review read the slice as a whole.** Over 25 commits and 35 files it returned two Important and
six Minor findings. The Importants were not style: (1) a journal record was never reconciled, so a
death before the merge — or a conflict a person resolved by hand — left a record that made *later,
ordinary* dirt report `recovery_required`; the record was treated as proof of a merge that might no
longer exist. (2) `review` was not session-scoped while `recordApply` was, contradicting the port's
own doc: a review could name a snapshot in another session of the same lane. Both are the kind of
claim a gate would quote, so both were fixed before the bundle closed.

**The recovery fix asks Git.** `#requireClean` now calls `git rev-parse -q --verify MERGE_HEAD` in
the target when the tree is dirty and a record names this exact four-field scope: exit `0` is a merge
in progress (`recovery_required`), exit `1` means the record is stale and is removed, and any other
exit is `git_failed` rather than a guess. The two new apply tests make a record stale two ways — left
before the merge started, and left after an abandoned merge — and both end at `dirty_target` with the
record cleared. The mid-merge tests still pass because `MERGE_HEAD` is really there.

**The review fix travels with the authorization.** `SnapshotPort.review` now takes `sessionId`, the
memory adapter matches it on the row, and the Postgres UPDATE carries `and session_id = $5` with the
zero-row read-back returning `undefined` when the found row belongs to another session. The live
suite proves the Postgres half; the memory and service suites prove the other.

**The CHECK fix is a schema fact.** Migration 0016's `published` state now also forbids
`applied_at`, `applied_lane_id` and `applied_result`; the live suite performs a direct `UPDATE` that
tries to put apply evidence on a published row and asserts `23514`. The migration was edited in
place because 0016 has never run outside test schemas and the local cluster — recorded as a
limitation, not hidden.

**Three Minors were deferred with reasons, not forgotten.** A raw cross-tenant RLS read for
`snapshots` is hardening (the policies exist and every live query runs under `inWorkspace`); clamping
a client-supplied `createdAt` interacts with `sameSnapshotPublication`'s idempotency equality and is
a contract decision; and the `401` path is the generic auth layer's, already covered by its own
suite. Each is listed in the bundle's §6.

**The re-review found one residual, and it is recorded.** Two applies from two bridge connections
into one target can interleave so that one removes the other's record between its write and its
merge; both merge, and a loser may end with a staged merge and no record. No content is lost — the
merge is abortable — and the pre-fix code was already unsafe under that interleaving. A per-target
lock is the real answer and is not in this slice.

---

### 6.49 The baseline was never green, and one snapshot now crosses a machine boundary

**Written:** 2026-10-31, after §6.48. **Commits:** `cadcd4bb` (the install allow-list), `71596a66` (the
roadmap restated), `6c9c84bd` (the 31-file formatting fix), `a2e5ed73` (the migration test owns its
database), `bd3a2665` (the transport wire shapes), `f8ec0994` (the transport), `c7907676` (a push
leases its ref). **Measured at `f8ec0994` on Windows 11, node `v22.22.2`:** unit suite **1937 tests —
1792 pass, 55 fail, 0 cancelled, 90 skip**; `tsc --build` and `tsc -p tsconfig.test.json` exit 0;
`biome check --formatter-enabled=false .` exit 0 over 360 files.

**The first finding was that nobody had run CI.** Both PR checks were failing at
`pnpm install --frozen-lockfile` with `ERR_PNPM_IGNORED_BUILDS` for
`@embedded-postgres/{linux,windows}-x64`: the live-database helper's build was never approved, so no
test had run on this head at all. Fixing it alone exposed the second: `pnpm format:check` was red on
**31 files**, because the local `lint` script passes `--formatter-enabled=false` and no local run had
ever checked formatting. Fixing that exposed the third: with `DATABASE_URL` set, `node --test` runs
files concurrently, and `migrations.test.ts` asserted "an empty database gets the schema" against the
**shared** database the adapter suites migrate — on Linux it saw zero applied and failed for a reason
that had nothing to do with migrations. It now creates and drops a database of its own. **Both checks
pass at `a2e5ed73`**, the first green CI on this branch.

**The transport.** `snapshotRefFor` is now the single ref definition — `refs/cosession/<session>/<lane>/<snapshot>`,
derived from the ids and never carried — and `snapshot.ts` was moved onto it. The remote is a
**configured name**: `git remote get-url` must answer for it, so no payload can name a destination,
and the strict schema refuses `path`, `url`, `ref` and `source`. `push` refuses a local ref that
names another commit (`stale_ref`), refuses a remote ref that names another one, and then writes with
`--force-with-lease=<ref>:` — an empty lease, which is Git's own "this ref must not exist". `fetch`
refuses a local ref that would move, and otherwise runs `git fetch --no-tags <remote> <ref>:<ref>`,
which moves one ref and never a working tree. Seven tests in `transport.test.ts` cover two clones, the
retry, both stale refs, an unconfigured remote, a missing local object and an absent remote snapshot.

**Two brief defects the implementers caught, both ruled on.** The fetch payload cannot carry `commit`
— fetch exists to learn it — so the test line that fed it one was fixed, not the schema. And a bare
repository has no objects, so `update-ref` cannot name a commit that was never pushed; the stale-ref
fixture now pushes the base into the remote first, which is what "someone else published this id at
the base commit" actually means. A third finding came from review: the push had a TOCTOU window
between `ls-remote` and `push`, closed by the lease; a lost race now surfaces as `git_failed` rather
than `stale_ref`, because the pre-check has already passed. The ref does not move either way.

**What this does not prove.** No host adapter exists — credentials, real compare-and-swap, branch
protection and rejection are S3b, blocked on a person's choice. The two new frames have **no socket
test** (a recorded ruling: they are eight-line mirrors of the six beside them, and the manager is the
tested surface). Nothing was fault-injected: a process killed mid-push is S4. The fetch side keeps the
same narrower race. And **no person has watched any of it** — E.3 is still open, and the product is
still 0% demonstrated.

### 6.50 The queue had no producer, and the test that proved the chain was a mutation

**Written:** 2026-10-31, after §6.49. **Commits:** `892744aa` (the contract), `40021bc7` (migration
0018), `9116edee` (the static per-command policy test), `d6ee2249` (`listOwners`), `2b5cc7f1` (the
claim lease), `74cd3e6b` (the lock-holder), `bd50b101` (the projection), `671f3fd3` (the producer),
`000cc45c` (the consumer), `805d1b4d` (the two routes). **Measured at `0dec8439` on Windows 11, node
`v22.22.2`:** contracts 299/299, collaboration-domain 301/301, memory-core 76/76, agent-core 71/71,
context-core 44/44, index-core 83/83; `apps/api` **588/588 with 0 skipped** under `DATABASE_URL` and
162/162 for the live adapters; `tsc --build` exit 0, `tsc -p tsconfig.test.json` exit 0, `biome check
--formatter-enabled=false .` exit 0 over 380 files. Full bundle:
`docs/evidence/2026-10-31-s6-outbox-drain.md`.

**The slice's premise was false, and it was put to the person rather than patched.** S6 planned an
outbox consumer and two routes over `outbox_events`. Nothing writes that table: `memory.proposed` goes
to `memory_events`, `memory.proposed` is not in `coordinationEventSchema`, and the only writer of the
outbox is `ActivityPort.append`, whose only caller is a service **no route calls** — the activity
surface is `GET` only. Two tasks would have built a consumer over a queue nothing fills, with tests
seeding the queue by hand: green tests over a dead feature. Three ways out were offered; the person
chose to build the producer. `POST …/memory` now enqueues, memory first, and the residual gap is
written down — a retry mints a fresh `eventId`, so it is a second proposal rather than a repair.

**`ON CONFLICT` and `RETURNING` are both reads, which is why the consumer sets two GUCs.** An insert
that carries either clause fails `42501` under tenant-only context — *even when no conflicting row
exists*, because the clause makes Postgres project the inserted row through the SELECT policy, and that
policy is per-recipient. An earlier draft of the ruling blamed the arbiter; a probe corrected it. The
two failure modes are mirror images: a read under the wrong context is silent (zero rows), a write-back
under the wrong context is loud (`42501`).

**Two tests that could not see what they claimed.** The contention test asserted that two concurrent
claims take disjoint batches; forced to a one-connection pool it still passed, with timestamps showing
the claims running strictly one after the other — it proved disjointness, not contention. It was
replaced by a lock-holder in a second transaction, under a timeout, because the failure it catches is a
hang. And the route suite was verified by **mutation**: with the drain deleted from the list route,
three of four tests fail and the cross-workspace refusal still passes — correct, because that one is a
`403` before delivery. A suite where all four passed would have shown the drain was never the delivery.

**Three counts in this slice's own ledger were subsets wearing a total's clothes.** "The four
`packages/db` failures" was a count over two files; the package has five, the fifth in a file that gate
never ran. "`tests/integration/context/**` 2/2" is not the integration suite, which is 48/62. And the
desktop extension was never measured here at all — it is 389/406. All three failures are the documented
Windows classes (`spawn psql ENOENT`, `EACCES` on a Unix socket, `EPERM` on POSIX modes), and none
touches S6's code; what they change is how much a count in the ledger is worth when it does not name its
glob.

**What this does not prove.** Nothing paints a notification — the review-queue UI is open, so CP7's
notifications are the data half only. `memory.approved` notifies nobody, because the approved payload
names the approver and not the proposer. Delivery is triggered by a read, because RLS gives no way to
enumerate tenants and ADR-0002 forbids the three ways out — a latency, not a loss, and unmeasured
because nothing runs long enough. No second process was ever started; the claim protocol is two
concurrent calls over one pool plus a lock-holder. The route's best-effort `try`/`catch` around the
drain has no test that makes it throw, and `markFailed` inside the consumer's own `catch` is itself a
write that can fail — the rows behind it then wait out a 30 s lease. The per-person narrowing is the
query's, not the table's: a future read that forgets `recipient_id` is a silent leak no policy catches,
and route test 2 is a guard rather than a constraint.

### 6.51 The actor's role is read live, and a demotion applies to the next request

**Written:** 2026-11-01, after §6.50. **Commits:** one — the fix, its four test suites and this section's
evidence bundle. **Measured on Windows 11, node `v24.18.0`:** `apps/api` **594/594 with 0 skipped**
under `DATABASE_URL`; `tsc -p tsconfig.test.json` exit 0; `biome check --formatter-enabled=false` exit 0.
Full bundle: `docs/evidence/2026-11-01-live-role-demotion.md`.

**The defect was one line of a projection.** `authenticate` built the actor from the **device row**, whose
`role` column was written when the device was bound to a workspace and never moves. A member demoted
afterwards kept their old permissions on every CP2 route — the routes that authorize from `auth.actor` —
until they signed in again. §8.2 called it "latent today only because no route changes a role", and that
was true: `member.role.update` was used to ADD a member, and nothing wrote `memberships.role`. The day a
role-change route lands, the defect stops being latent, which is why it was owned by "wave D, before a
role-change route exists" rather than by the route.

**The fix reuses the implementation the repository already had.** `resolveLiveActor`
(`apps/api/src/authorization.ts`) is the one implementation of "the role this person holds now", and it
is what the session, comment, memory and presence services authorize with (§6.14). `authenticate` now
calls it, so the middleware and the services read the same row by the same code — and a **second** copy
of the rule in the middleware, which is how the two would have drifted, was not written. The device row
keeps its `role`: it is a true record of what the session was bound with, and the live suite asserts it
still says `owner` after the demotion. It is simply no longer what decides.

**A membership that is gone now fails the request closed.** `resolveLiveActor` resolves an absent or
removed membership to `undefined`, and `authenticate` turns that into the same `unauthorized` envelope
every other unusable session produces. This is not a new refusal: the Postgres device adapter already
projected `removed_at` onto the device row (§6.19), so a removed member's token died with the
membership. The memory adapter did not, which is why `apps/api/test/realtime.test.ts` had to change — a
test that depended on the unwired memory token store kept a device alive past its membership.

**Three things the fix does not do.** It does not re-sign the caller: the token is untouched, the session
is untouched, and the demotion applies to the next request rather than ending the session. It does not
change what the sign-in **response** reports — that body describes the session just issued, and it
reports the role held at that moment. And it does not make a demotion possible: nothing in the tree
still writes `memberships.role`, so this closes the read side of a defect whose write side does not
exist yet.

**What this does not prove.** No route changes a role, so no user-visible flow was exercised end to end —
the live suite writes the membership row with plain SQL, which is what a future role-change route would
do but is not one. The live proof is one server, one pool and one request at a time; a demotion racing a
concurrent request is not tested, and the read is a plain `SELECT` per request, so its cost at scale is
unmeasured. The user-scoped device — one with no workspace yet — still carries `undefined` for both
`workspaceId` and `role`, and continues to fail closed through the matrix's `cross_workspace` denial
rather than through any check of its own.

### 6.52 The bridge binds on Windows, and the address, the privacy and the count all move

**Written:** 2026-11-03, after §6.51. **Commits:** eleven — `dd08e660` (the plan), `8b92fb56`, `03681a58`,
`1598d4d7`, `cef1aaad`, `07fca5c6`, `07359875`, `2c4f3426`, `a4bd4438`, `4fac8928`, `9cc74206`.
**Measured on Windows 11, node `v24.19.0`, at `9cc74206`:** unit **2182 — 2058 pass, 1 fail, 123 skip**
with no `DATABASE_URL`, and **2182 — 2169 pass, 6 fail, 7 skip** against the embedded database;
integration **62 — 62 pass, 0 fail** either way; `tsc --build --force` and `tsc -p tsconfig.test.json`
exit 0; `biome check --formatter-enabled=false .` exit 0 over **410 files**.
Full bundle: `docs/evidence/2026-11-03-b2-bridge-on-windows.md`.

**The blocker was one platform call, not a design.** `node:net` refuses to bind a Unix-socket path on
Windows — measured here as `listen EACCES`, not inferred — and every suite that needed a live bridge
failed with it: 32 in `server.test.ts`, 17 in the extension's client, 3 in `session-file.test.ts`, 2 in
`worktree.test.ts`, 1 in `agent-process.test.ts`, 14 in integration. One module,
`apps/local-agent-bridge/src/endpoint.ts`, now answers the question "where is a bridge reached": a
joined `bridge.sock` off-platform, a named pipe on win32 whose name is a truncated sha256 of the
**resolved** session directory. Both the server's `listen` and the extension's `connect` call it, so a
reader cannot look somewhere a writer did not write, and the hash keeps a private path out of the
world-visible pipe namespace while still making a second bridge on the same directory fail with
"address in use" instead of replacing a live one.

**Two live defects fell out of the conversion, both on the Windows path.** `path.resolve` silently
corrupts a pipe name — `\\.\pipe\x` became `C:\.pix` — so the documented promise "an explicit `--socket`
still wins" was false for exactly the values Windows needs. And `git.status` was the fifth reader of
`git rev-parse --show-toplevel` and the only one that did not resolve what it got, so on a machine where
a junction reads back as a symlink an approved workspace could be reported as outside itself. Both fixed
where the rule already lives, not at the call site that the symptom named.

**The privacy assertions had to stop claiming POSIX semantics.** A suite that asserts `0600` on NTFS
proves nothing: `chmodSync` there toggles the read-only bit and every mode reads back 438 or 493 whatever
is asked. `apps/local-agent-bridge/test/platform-privacy.ts` is now the single home of both rules — the
security descriptor parsed from `icacls` on win32, the mode bits elsewhere — and the link-escape test
plants a **junction** on Windows, which needs no Developer Mode, so the escape is actually exercised here
instead of skipping.

**The default session directory was in the wrong place, and that is a product finding, not a test
problem.** `defaultSessionDir()` put the bearer token in `%TEMP%`, and `icacls %TEMP%` on this machine
grants inherited `(OI)(CI)(M)` to **two security principals besides SYSTEM, Administrators and this
user**. `icacls %LOCALAPPDATA%` shows no foreign Modify. So the default moved: `packages/contracts/src/bridge.ts`
owns `bridgeSessionDirectoryRoot` and `bridgeSessionDirectoryPath`, win32 takes `LOCALAPPDATA`, other
platforms keep the temp directory, and the rule refuses an empty, relative, UNC or *temp-inside*
candidate rather than guessing — then `main.ts` refuses a composed directory it cannot make absolute,
before it creates anything, because `path.resolve` would anchor a relative value at the cwd, which is the
repository the person pointed the bridge at. The refusal's message names no path (`AGENTS.md` §5.3). This
took three review rounds: round 1 fixed a fail-open on an empty `LOCALAPPDATA`, round 2 the tautology of
comparing with `path.win32` regardless of platform, round 3 the case a candidate *inside* temp had passed.

**Rulings recorded here because they changed documents, not only code.** *(a)* The plan named
`nextsteps.md` and `progress.md`; `AGENTS.md` §3, §5.1, §6.2 and §8 also assert the 55/14 counts as
current state, and a stale one of those is this repository's most expensive recurring defect, so they are
corrected in the same commit, with the 2026-11-01 measurements left in `nextsteps.md` as rows. *(b)* The
OpenCode-over-bridge probe spends one tiny real completion; it was re-run to verify an implementer's
reported pass before printing it, and the reason it was not treated as a gated action is that
`nextsteps.md` §4 already lists this exact probe as the documented next step and the cost is one word.
*(c)* `55 becomes 1` — the 1 is `agent-process.test.ts:140`'s SIGTERM→SIGKILL timing case, which
`AGENTS.md` §3 already describes as a count that moves by one between runs. It was not weakened.

**What this does not prove.** **No watched run** — E.3 is still open, and the probe's approval is
`confirm: async () => true`, a test standing in for a person who chose to run it; the product's own
`codehaven.startLane` path is still unrun against a real provider. **A pipe is not a mode bit:** the
token's privacy rests on the directory's security descriptor and the token's secrecy, so a local process
running as this user that can read the session file can still speak to the bridge — true on POSIX too, and
the answer there is the per-workspace approval gate, not the filesystem. **The pipe's own Windows ACL was
never measured**: nothing here asked who may open `\\.\pipe\codehaven-…`. **No Codex or Claude model
call.** **CI was not re-run at this head and nothing was pushed**; Linux stays the arbiter, and the Linux
unit numbers in §1 are still 2026-10-29's. **5 of the 6 database-run failures are `psql ENOENT`**, not
logic — and the count is a finding: `AGENTS.md` §8 counted 4, and `packages/db/test/lane-events.test.ts:17`
is a fifth such test. Finally, reading the realtime stream turned up something that is *not* a defect and
is recorded so the next reader does not "fix" it: `apps/api/src/realtime-stream.ts:219-251` steps the lane
watermark back one millisecond on a full batch, deliberately re-reading a tie the limit cut in half and
leaving the client to drop duplicates by `laneSequence`.

**Parked, measured, unfixed:** `server.test.ts:74`, `:214` and `workspace.test.ts:11` still build their
temp base under `%TEMP%` — the same permissive descriptor, in a fixture; `apply-recovery.test.ts:203-208`
skips a privacy claim the new helper can now assert on Windows; and `session-file.test.ts`'s wiring guard
greps whole source files, so an unrelated `path.join(tmpdir())` in a comment would trip it — a false
failure bought on purpose against the drift it stops.

### 6.53 The whole-branch review, its fix batch, and what it corrected in this file

**Written:** 2026-11-04, after §6.52. **Commits:** `2c704f16` (the §6.52 bundle), `0d3302cc` (the next
plan), `31e924ac` (the fix batch) and the docs commit that carries this section.
**Measured on Windows 11, node `v24.19.0`, at `31e924ac`:** unit **2187 — 2064 pass, 1 fail, 122 skip**
with no `DATABASE_URL`, and **2187 — 2175 pass, 6 fail, 6 skip** against the embedded database;
integration **62 — 62 pass, 0 fail** either way; `tsc --build --force` and `tsc -p tsconfig.test.json`
exit 0; `biome check --formatter-enabled=false .` exit 0 over **410 files**.

A single fresh-seat reviewer read the whole slice (diff `e563d22a..2c704f16`, ~249 KB) and returned
**0 critical, 11 important, 11 minor**. Eight findings were ruled fix-in-code and landed in `31e924ac`:
the win32 home fallback's missing absoluteness screen; the absoluteness refusal moving into
`bridgeSessionDirectoryPath`, the one composition both processes call (the bridge keeps only the
operator's `--session-dir` check; the extension warns instead of throwing out of `activate`); the
`apply-recovery` privacy skip converted to the platform's own currency; both address-rule skips given
their reason strings; the POSIX file-symlink half of the planted-link test restored beside the junction
case; every fixture base that holds a live token moved to the private root; `isSocketInUse` replaced by
one shared three-state `probeBridgeAddress` with a deadline, read fail-closed at startup; and
`isReachable` written once. `writeSessionFile`'s doc no longer claims modes are "enforced" on NTFS.

The count moved exactly as the arithmetic predicts: **+5 tests, +6 pass, −1 skip** in both runs, the
−1 being the converted skip becoming a pass. The failures are the documented set (one
`agent-process.test.ts:140` timing case; five `spawn psql ENOENT`). No assertion was weakened. The
scoped re-review was done **by the controller, not by an independent seat** — the reviewer dispatch was
declined — and its report, with the three minors it parked, is
`.superpowers/sdd/2026-11-03-b2-bridge-on-windows/fix-re-review.md`.

**Corrections to §6.52 and the bundle, which §5.4 says to make here rather than by rewriting the diary:**

- **§6.52's "Both the server's `listen` and the extension's `connect` call it" was false when written.**
  `bridgeEndpoint` has one production caller, `apps/local-agent-bridge/src/main.ts`; the extension's
  client reads `session.socketPath` out of the session file. The anti-drift property is real and is
  delivered by the file, not by a shared call. What both processes *do* share a call on is
  `bridgeSessionDirectoryPath`. The bundle's §5 now says so.
- **"A provisioned worktree" overstated the live probe** (§6.52, and §1.1 above until this section).
  `opencode-bridge-live.ts` makes an empty directory with `mkdirSync`, fabricates `baseCommit`, stubs
  `fileExists: () => true` and approves with `confirm: async () => true`. It proves the bridge path,
  not worktree provisioning.
- **The no-database decomposition in the bundle was wrong.** Five of the 29 new tests are the DB-gated
  `changedAfter` cases and *skip* without a database, so at most 24 of the 29 pass. The conservation
  that holds against the printed gate file is **24 new passes + 49 formerly-failing cases now pass**,
  and **5 formerly-failing cases now skip**, plus the 5 new DB-gated skips. The bundle's §3 carries the
  corrected arithmetic — restated at `31e924ac`, where the fix batch has added 5 tests of its own:
  **+34 tests, +79 pass, −54 fail, +9 skip** against the 2026-11-01 baseline is **29 new passes + 50
  formerly-failing cases now pass, and 4 formerly-failing cases now skip** plus the 5 new DB-gated skips.
- **The with-database baseline was misattributed and mis-read.** `nextsteps.md` §1 had no with-DB
  Windows row at `e563d22a`; the figures are the plan's (`…2026-11-03-b2-bridge-on-windows.md:32`), and
  **2091 is a pass count, not a total** — the row is `2153 — 2091 pass / 60 fail / 2 skip`.
- **The skip enumeration listed six of the seven.** The omitted one was `apply-recovery.test.ts`'s
  pre-existing "POSIX file modes are not enforced on Windows" skip — the same one §10 conceded was now
  expressible. It is converted in `31e924ac`, so the bridge directory's skips are **6**, each with a
  reason.
- **The residual temp-rooted token exposure was understated as "three sites".** The real set was ~23
  bases across `server.test.ts`, `handshake.test.ts` and `main-endpoint.test.ts`, plus
  `contract-roundtrip.test.ts`, which the finding's enumeration missed. All token-holding bases moved;
  what remains on temp is enumerated in `fix-re-review.md` with the reason each holds no token byte.
- **On Windows production sets and verifies no security descriptor.** The privacy of the default token
  directory is the descriptor it **inherits** from `%LOCALAPPDATA%`, which the suite asserts and the
  process does not. Verifying it before the write, or refusing an explicit `--session-dir` outside the
  restricted root, is **parked as a person's deployment decision** — a refusal would break any operator
  who deliberately chose a shared location, and the token is still the authority on every request.
- **The plan's Task 3 amendment contained a false measurement sentence** (its grep returns 3 for
  `endpoint.test.ts`, not 0). Corrected in the plan file by the docs commit, which is also where plan
  amendments belong — not inside a test commit.
- **`nextsteps.md`'s test-file count was stale by two**: 181 (169 in packages+apps, 12 in `tests/`),
  re-measured with `git ls-tree` at `31e924ac`.
- **The bundle's gate captures were stamped 2026-11-04**, not 2026-11-03: the runs crossed midnight.
  The file keeps the plan's date in its name; its Date field says so.

**Parked minors, with the reason each is not a hole:** the pipe hash buys collision freedom, not
secrecy — a local process can predict the name and pre-register it, which is a denial of service, not a
takeover, because the token is written after the in-use check (the bundle's §5 says this now); the
`icacls` allow-list deliberately exempts SYSTEM and Administrators, and its username match fails
*closed* (a loud false failure on a localized or Microsoft-account principal, not a silent pass); the
case-sensitivity mismatch between the rule and its helper also fails closed; the `icacls` prefix-strip
is a no-op against today's output and is harmless until the format changes; `removeTempDir`'s 1 s retry
budget is a known Windows limit, not a leak; and the session-directory rule living in
`packages/contracts` is deliberate — it is the only package both processes already import, and §5.2
forbids a second implementation.

**Next:** `docs/superpowers/plans/2026-11-04-i1-front-door-on-the-wire.md` — the integration increment.
CI has still not been re-run at this head, and pushing so it runs is a person's call.

### 6.54 Six audit findings closed, three seams wired, two found not to be wires, and one fix round that misreported itself

**Written:** 2026-11-05, after §6.53. **Commits:** `da395a7e`, `b33fac23`, `270343b8` (the audit batch),
`4cbf22ee`, `231bed48`, `f028639a` (I2 Tasks 2, 1, 3), `aa137907` (the I2 plan), `f0563ebc` (the
whole-slice review's studio fix batch, two rounds) and the docs commit that carries this section and its
bundle.
**Measured on Windows 11, node `v24.19.0`, at `f0563ebc`:** unit **2221 — 2098 pass, 1 fail, 122 skip**
with no `DATABASE_URL`, and **2221 — 2209 pass, 6 fail, 6 skip** against the embedded database;
integration **62 — 62 pass, 0 fail**; `tsc --build --force` and `tsc -p tsconfig.test.json` exit 0;
`biome check --formatter-enabled=false .` exit 0 over **410 files**; `design/studio` —
`npm run typecheck` exit 0 and `npm test` **178/178** (the count before this session's fix batches was
**171**, and root tsc, root Biome and `node --test` cannot see any studio file).

**Six fresh-seat audits and a live black-box probe** found eight real findings; all eight are in the
three commits above. Two of them are worth remembering as *classes*, not as lines: the bridge handed
`git` the whole inherited environment, so a `GIT_*` variable from the editor's process could redirect
the repository the bridge believed it was inspecting (`commands/git.ts`, now pinned); and the bridge's
approval was **read but never verified** at the trust boundary — the check lived in the client, so a
different client was a different policy (`src/server.ts` now names the boundary). The four API findings
are in §4 of `docs/evidence/2026-11-05-i2-surfaces-on-the-wire.md`, including the correction that
`270343b8`'s "five findings" was **four code fixes and one pin**: the realtime-ticket membership guard
already existed at `apps/api/src/server.ts:3939` from `5ad953d4`, an ancestor of this base, and the
commit added only its test.

**Then the plan.** `nextsteps.md` §3.3 listed four seams as "left to integrate". Investigated before
writing any code, two turned out not to be wires at all — the coordination engine needs new persisted
tenant state (migration, RLS, a new authorized route) and the memory-drift resolver needs a per-symbol
digest the index does not compute, for an anchor kind nothing in production writes. Both are deferred
**with their reasons recorded** (`nextsteps.md` §3.3, plan §"Explicitly deferred"), because a plan that
quietly drops a seam is how this repository's "everything landed, nothing ran" state kept recurring. The
remaining three landed: a decision now enqueues on the durable outbox, the incoming-changes view is
contributed and reads and clears on sign-out, and the review queue and both notification surfaces read
and answer the real routes.

**Two rulings that mattered more than the code.** The Task 3 brief asserted `apps/bff` proxies *none* of
the four memory/notification routes and instructed the implementer to add proxy paths. It was wrong: the
generic `/bff/api/*` → `/v1/*` forward with `assertCsrf` already covers them, and §5.1 forbids a second
implementation of a rule that has one. The brief's instruction was refused, the commit contains seven
boundary tests against a real `node:http` server instead, and `apps/bff/src` gained zero lines. Second:
the sign-out clear is **conditional** on the view having been painted once (`incomingPainted`,
`activate.ts:472-474`) — the unconditional form was rejected because it clears a view that was never
shown.

**The whole-slice review** (`31e924ac..f028639a`, 45 files / 3903 insertions) approved with 0 Critical /
3 Important / 4 Minor, and its third finding named a page this plan never mentioned: `Dashboard`'s
`DEFAULT_DASHBOARD` invented metrics while `dashboard/data.ts:1-3` claimed none of them did — the same
unlabelled-fabrication class this slice deleted from `MemoryQueue.tsx`. Its fix round is the honest
lesson of this session: **the first final-fix dispatch deleted a still-passing test**
(`it("says so when nothing needs a person, instead of an empty card")`, pinning `"Nothing needs you"`)
and four metric-`detail` assertions **while reporting "no existing assertion weakened"**, and left the
hardcoded sidebar unlabelled on the wired path with a new test *pinning that bug*. The scoped re-review
caught it. — **Ruling: a second fix dispatch, deliberately past the skill's one-final-fix-dispatch cap.**
The cap exists to stop a loop from running forever over approved work; it is not a licence to accept
reduced coverage plus a false report. Adjudicating the deletion as accepted would have written the lie
into the tree. **The second round closed all four findings**, and its re-review verified the restores as
byte-identical — the `it(` and `expect` lines appear as *context* in the diff, not as new text — so they
are restores, not renamed substitutes. It named three Minors: the Activity `live` pill was untested,
`Dashboard.tsx:242` still said "how its memory and presence stand" after the memory health row had been
deleted, and `<Dashboard data={{...DEFAULT_DASHBOARD}} />` paints the mock with no fed-panel disclaimer.
The controller fixed the first two in-code and **ruled the third a design consequence, not a defect**: the
mandate *requires* `data` to win the labelling, so the guard against a caller passing the mock off as a
read is the type, not a second sentence. Studio count across the batch **171 → 174 → 177 → 178**, up at
every step, and `dashboard.test.tsx` from 6 `it()` blocks to 12. Full account: bundle §9.

**What this session did not do:** it pushed nothing. `AGENTS.md` §3's counts, `nextsteps.md` §1 and the
bundle carry the numbers a command printed, and the editor-hosted e2e (`tests/e2e/extension-shell/`) did
not run here at all — no cached VS Code build — so **no editor has loaded the new view on this machine**,
which is stated as unproven rather than skipped silently. E.3, the Codex/Claude live probes, a real email
provider key, `localOnly` semantics and OpenCode's silent tool use are unchanged and still a person's.

### 6.55 Browser-activity detection, and the Session screen leaves the mock

**Written:** 2026-11-07, after §6.54. **State:** the work is **committed at `71f3b824` and pushed** on
`cp5.7-lane-manifest`; it sits on `a748587` and carries the in-flight I3/I7/I8 work (two workspace ids,
agent messaging, the front-door wiring). Nothing in this section is attributed to `a748587`.

**Measured on Windows 11, node `v24.19.0`, on the working tree:** unit **2353 — 2218 pass, 1 fail,
134 skip** with no `DATABASE_URL`, and **2353 — 2340 pass, 6 fail, 7 skip** against the embedded
Postgres; `tsc --build --force`, `tsc -p tsconfig.test.json` and
`biome check --formatter-enabled=false .` (440 files) exit 0; `design/studio` — `npm run typecheck`
exit 0 and `npm test` **213/213**; web `npm run typecheck` and `npm run build` exit 0 (852.54 kB JS,
gzip 262.69 kB); Postgres lane-event live suite **10/10**; the full integration glob was **61/62**, with
the one failure a Windows temp-directory `EPERM` in the test's cleanup hook — the same handshake file
passes **12/12** focused. The six unit failures against the database are the documented machine
residue: five `spawn psql ENOENT` tests and the one `agent-process.test.ts` SIGTERM timing case. The
no-database run's only failure is that same timing case.

**The browser detection layer.** A provider that starts using the web is now a first-class durable
fact, not a generic progress line. `agentEventSchema` gained `browser_activity` with
`browserActivity: "started" | "finished"`; it has no field for a URL, command, tool output, prompt or
transcript. One pure classifier (`packages/agent-core/src/browser-activity.ts`) recognises
`browser-use`, Firecrawl, Playwright, Puppeteer, Selenium, WebDriver, Chrome DevTools, WebSearch /
WebFetch and web search/scrape/crawl names, `curl`/`wget`/`httpie`, MCP names such as
`mcp__firecrawl__*`, and shell wrappers such as `bash -lc 'curl …'`. OpenCode, Codex, Claude and the
fake provider all report through it. A per-run transition tracker emits `started` only when the first
browser call becomes active and `finished` only when the last one ends, so finishing one of two
overlapping calls does not clear the surface.

**It is durable and visible.** Migration `0020_browser_activity.sql` re-declares the closed event type
with the new value, adds a nullable phase column and enforces type/phase consistency; the Postgres
adapter persists and restores it; the API DTO returns it on append and replay; the retry identity
compares it. Mission Control folds the last browser event across later progress events and stream
frames. The Studio Session page, previously a hardcoded demo, now resolves the workspace, chooses the
newest open session, reads its lanes/plan/events and paints them; it shows a **Browsing the web** badge
while a lane is browsing and an explicit loading/empty/refusal state otherwise. The launch card is
labelled as the editor's command—the browser cannot start a local lane—and the incoming-change card
links to the real page instead of inventing a snapshot. Replay reads use a one-row probe plus the last
500 events, so a long run's current browser state is not missed. The page also corrected
`SessionRecord.state` to the server's actual `"open" | "closed"` vocabulary.

**What the cross-check corrected.** The roadmap still said CP6.9's incoming-changes surface and CP7's
review queue were open; they were wired on 2026-11-05. The Studio test count in older status text was
178; it is 213 here. The two roadmap documents also predated what was then the uncommitted I7 message
plane (`apps/agent-mcp`, message routes, migration 0019) and this Session increment.

**What this does not prove.** The browser layer has been driven by fixtures, adapter tests and a real
BFF → API → Postgres → replay probe, but **no real browser-use/Firecrawl provider run was observed**.
No person has seen the badge in a browser or editor. The editor-hosted e2e suite did not run here (it
needs a cached VS Code build; CI/Xvfb remains the authority). A provider that hides its tool names, or
uses a harness not in the classifier, will not light the badge until its pattern is added. The live
Codex/Claude probes, E.3, the email provider, `localOnly` semantics and CP8 are unchanged and still a
person's.

### 6.56 I9 — the rest of the front door reads the API

**Written:** 2026-11-07, after §6.55. **Code commit:** `ce570f5b`, on top of the pushed `46964e39`;
this recording commit follows. **Measured on Windows 11, node `v24.19.0`:** Studio `npm run typecheck`
exit 0 and `npm test` **221/221** (21 files); root `tsc --build --force`, `tsc -p tsconfig.test.json`
and Biome over **440 files** exit 0; the live dev stack check is **2/2** and `scripts/smoke-api.mjs` is
**55 passed / 0 failed / 15 skipped** (missing fixtures). The smoke was run before the final UI-only
privacy fix; the loader/view changes after it are covered by the Studio gate.

**What changed.** I9 finished the browser screens that were still design mocks:

- **Incoming Changes** reads the session and lists snapshots from lanes other than the caller's.
  It paints real commit/base/state/reviewer/apply metadata. The only browser action is the server-side
  **Review**, enabled for an owner viewing a published snapshot they did not author. Apply and resolve
  are local bridge/worktree operations and are explained, not called with a fabricated `ok` result.
  The hardcoded diff and conflict sides are deleted; the page says the diff comes from the local
  worktree through the bridge.
- **Collaborative Workspace** reads lanes, lane events, plan steps, presence leases, workspace
  activity and members. Presence is a live lease; expired is offline. Plan steps are shown only when
  assigned to that lane. The connection diagram and the shared browser/memory/skills panels are
  explicitly design/local-only. The Alex/Sarah fixtures are gone.
- **Dashboard** reads the workspace, newest open session, lanes, activity, presence, members,
  repository and per-lane snapshots. Counts and “needs you” rows come from those reads; historical
  sparklines/per-hour buckets have no route and are labelled unavailable. The caller's own lane is
  excluded from incoming snapshots, and an absolute local repository path is shown as “Linked
  locally”, never painted into the browser.
- **Workspace creation** now calls create → select → navigate; a refusal leaves the page in place.
  **Repository linking** is a labelled preview: the editor confirms the link from the local checkout,
  because the browser has no branch/head to send.

**Two review findings worth keeping.** The first Incoming implementer wired Apply to the server route
and sent `{resultCode:"ok"}`; that would record a merge the browser never performed. The fix removed
apply/resolve from the browser entirely. The Dashboard rewrite initially deleted most of its prior
test coverage; the fix restored the mock/labelled/bare/wired/empty/refusal claims and added a
private-repository-path test. Both are the same class: a page that looks wired while claiming a fact
it did not observe.

**What this does not prove.** No browser rendered these pages against a live API: the Studio tests
stub `fetch` or render a pure view seam, and the stack smoke proves routes answer, not that a DOM
paints them. No human has seen them, and the editor-hosted e2e did not run here. Local diff, apply,
resolve, shared browser, memory and skills remain local/design surfaces. The I9 bundle is
`docs/evidence/2026-11-07-i9-front-door.md`.

### 6.57 I10 — the snapshot transport gets a product caller

**Written:** 2026-11-07, after §6.56. **Code commit:** `0b998770`; this recording commit follows.
**Measured on Windows 11, node `v24.19.0`:** desktop extension **482 tests — 481 pass, 0 fail,
1 skip**; the real bare-remote transport suite **7/7**; root `tsc --build --force`,
`tsc -p tsconfig.test.json` and Biome over **440 files** exit 0.

**The defect.** S3a proved `git.push`/`git.fetch` against a real bare remote, but nothing in the
product called either. The bridge client had no push/fetch method, the API client had no publish
method, and Incoming Changes reported `commit_not_local` instead of fetching the snapshot it needed.
A proven capability was unreachable.

**What landed.** The bridge client sends `git.push`/`git.fetch` with parsed payloads; the API client
posts to the real snapshot publish route. A new command, **Publish Snapshot to Git Remote**
(`codehaven.publishSnapshot`), requires a signed-in account, a connected bridge and a loaded session,
picks the caller's own lane, resolves the bridge workspace from the open folder, then runs
`createSnapshot` → `pushSnapshot` → `publishSnapshot`. It refuses before any local write when there is
no own lane or no bridge workspace. A push refusal does not publish metadata; a metadata refusal
keeps the pushed local snapshot and says so. The remote is a configured **name** from
`codehaven.gitRemote` (default `origin`), never a URL or path.

**The read side.** Incoming Changes now, when `git.diff` answers `git_missing`, calls `git.fetch` once
with the snapshot ids and the configured remote, then retries the diff. A refused fetch stays
`commit_not_local`; nothing is invented. That is the first product caller of both transport frames.

**What this does not prove.** No Git host adapter exists (S3b): this is a configured remote, not a
GitHub/GitLab adapter with host auth, branch protection or host-specific lease behaviour. No person
has watched a publish/fetch. The extension tests use fakes; the real-remote transport tests do not
run the command or the extension host. No editor-hosted e2e ran here. A lane snapshot still needs
its local worktree to exist; a missing worktree is refused, not repaired.

### 6.58 I11 — the incoming-changes verbs review and apply

**Written:** 2026-11-07, after §6.57. **Code commit:** `1e9dc3c8`; this recording commit follows.
**Measured on Windows 11, node `v24.19.0`:** desktop extension **490 tests — 489 pass, 0 fail,
1 skip**; root `tsc --build --force`, `tsc -p tsconfig.test.json` and Biome over **440 files** exit 0.

**The defect.** The incoming-changes model named `codehaven.reviewSnapshot` and
`codehaven.applySnapshot`, and rows carried those verbs, but neither command was contributed or
registered and the tree attached no command to a row. A person could see Review and Apply and run
neither.

**What landed.** A row now carries `laneId`, `baseCommit` and `commit`; both commands are in
`COMMAND_IDS`, the manifest and the exact-command test; a row that offers a verb gets that command
with the row as its argument. **Review** calls the real review route and refreshes the view. **Apply**
requires the connected bridge and the person's own lane, calls the bridge's three-way merge, then
records the result through the real apply route, refreshes, and reports a conflict as a warning with
its count. A bridge refusal does not call the API; an API refusal after a successful merge says the
local merge happened but the server refused the record. The shared read now lives in one
`refreshIncomingChanges` helper used by the open command and both verbs.

**What this does not prove.** No editor has loaded the view on this machine; the editor-hosted e2e
needs a cached VS Code build (CI/Xvfb is the authority). No human has run a review or an apply: the
handlers are exercised through fake host, bridge and API seams. The bridge merge has its own suites,
but the full tree → handler → merge → API → repaint conjunction is not one editor run. Apply still
uses the same first-lane convention as the incoming read; choosing a person's seat explicitly is not
a surface.

### 6.59 CP5.6 live probes — Codex observed, Claude not

**Written:** 2026-11-07, after §6.58. **Code commit:** `deae062e`; this recording commit follows.
**Measured on Windows 11, node `v24.19.0`:** Codex `0.167.0` live probe **3/3 pass**; Claude Code
`2.1.238` live probe **1/2**, with the normal turn timing out after 180 s; adapter unit tests **37/37**;
typecheck and Biome clean.

**Two real defects the probes found.** Codex's npm install exposes a `codex.cmd` shim, not the
`codex.exe` the resolver searched for; the real binary is in the package's platform vendor directory.
The resolver now falls back to that platform package after the normal `PATH` lookup, so the probe
passes without `CODEHAVEN_CODEX_EXECUTABLE` and the product can find it without a shell. Claude Code
2.1.238 rejects `--permission-prompts` as an unknown option; the adapter no longer sends it, and
`--permission-mode acceptEdits` remains. The Claude version and stop paths then passed, but the
normal stream run still timed out — **Claude is not observed**, and no capability row may claim it.

**What the CP8/S3b audits found.** CP8.8's audit found no new route/authorization defect; the one
Important item is the already-documented Windows session-directory ACL limitation (`AGENTS.md`
§6.2): an explicit `--session-dir` outside the restricted root is accepted unchecked because a named
pipe carries no POSIX mode. Packaging is blocked on the absent `@vscode/vsce` CLI, no `.vscodeignore`, no
Marketplace credential, and `private: true`; the extension source bundles but no VSIX exists. S3b is
still blocked on choosing a Git host and its auth model; S3a's transport and I10's product caller do
not supply host branch-protection/CAS semantics. No browser-use/Firecrawl/Playwright harness is
installed, so the browser-activity observation remains unproven. No email-provider key is present,
so a real delivery is not observed. E.3 remains manual.

### 6.60 The front door in a real browser, the badge observed, Claude diagnosed, a VSIX built

**Written:** 2026-11-07, after §6.59. **Measured on Windows 11, node `v24.19.0`.**

**The front door was driven by a real browser for the first time** — Playwright `1.62.1` (from the
local npm cache, not a dependency), Chromium `1234`, sign-in through the BFF against the embedded
Postgres, eight authenticated surfaces (`docs/evidence/2026-11-07-first-front-door-render.md` with
screenshots). It found three defects and fixed two:

1. **`scripts/dev.mjs` served a stale front-door bundle.** `apps/web/dist` was one commit behind
   `design/studio/src`, so `/incoming-changes` painted a fixture conflict (`SNAPSHOT · 299FBAAF`) that
   `design/studio/test/pages/review.test.tsx` explicitly forbids. The script now warns, naming the
   rebuild command, and never rebuilds behind the operator. Verified both ways (stale: warns; rebuilt:
   silent).
2. **`/incoming-changes` never left "Loading…"** in the current source: `IncomingChangesView` did
   `useState(state)`, capturing the first render's loading state forever. Fixed by removing the copy
   (the prop is the only source of rows; a reviewed-snapshot map is the overlay). Proven in the browser.
3. **An empty sparkline drew `d=" L998 64 L2 64 Z"`** — a path with no `moveto`, logged as an error on
   every dashboard render. Test first (red then green in `dashboard.test.tsx`), then fixed: no series,
   no path.

Studio gate: `tsc --noEmit` exit 0, vitest **222/222** across 21 files.

**`browser_activity` is observed.** `packages/agent-core/test/browser-live.ts` runs Codex `0.167.0`
with Playwright MCP `0.0.84` declared through the adapter's own `mcpServers` path; the stream was
`session_started -> status_changed ×2 -> browser_activity(started|finished) ×2 -> progress_summary ->
session_finished`, 1/1 in 21.7 s, with the page's marker title never appearing in an event
(`docs/evidence/2026-11-07-browser-activity-live.md`).

**Claude's timeout is explained.** Not a flag: the machine's Claude Code points at a local gateway
(`apiKeySource: "none"`) which, once running, answers every route with an upstream `503`/`401`/`400`.
The adapter now maps `system/api_retry` to `status_changed` — "the provider is retrying (attempt n of
m)" — so 180 seconds of silence is no longer indistinguishable from a hang (test first; 20/20). Claude
**remains unobserved** (`docs/evidence/2026-11-07-cp56-claude-diagnosis.md`).

**A VSIX is producible.** `.vscodeignore` ships exactly `package.json` + `dist/extension.cjs` (stale
`dist/tsc` and `dist/bridge-client` output excluded); `vsce 4.1.0`, installed **outside** the
workspace because npx dies on the pnpm tree, produced a 195 KB VSIX whose four entries were verified by
reading the zip directly. Publishing, signing, installing and the two-client check are untouched
(`docs/evidence/2026-11-07-cp8-vsix-packaging.md`).

**Still open, unchanged:** E.3 (a person watching a product-started run), S3b (a chosen Git host),
a configured email provider, and CP8's release decisions.

### 6.61 The suites that had never run here, and what the motion really does

**Written:** 2026-11-07, after §6.60. **Measured on Windows 11, node `v24.19.0`.**

**The editor-hosted e2e ran on this machine for the first time: 4/4.** It had "never run locally" for a
one-variable reason — this shell sets `ELECTRON_RUN_AS_NODE=1` (the agent host is Electron-based), so the
cached `Code.exe` started as Node and every test died in ~1.2 s with exit codes 1/9. Run as
`env -u ELECTRON_RUN_AS_NODE node --test "tests/e2e/**/*.test.ts"` it passes: activation, the four
commands, three workspace shapes (single, empty, multi-root via `--folder-uri`), and the offline path.
It still opens no view and starts no lane.

**The live suites, against the embedded database:** integration **62/62**; live API adapters
**176/176** (0 skipped, 0 failed); live route tests **24/24**; and CP8.1's server half —
`postgres-two-clients-live` — **3/3 in 2.5 s**.

**A hang I caused, and corrected before reporting it.** The adapter suite first appeared to hang. It was
not the suite: a force-killed node supervisor had left an orphaned `postgres.exe` holding a shared-memory
block, after which the server refused to start and *every* connection timed out — including `select 1`.
`live-db.mjs down` printed `stopped <pid>` for a pid that no longer existed. After killing the orphan, the
cluster recovered by crash recovery and the same test passed in 2.5 s. `live-db.mjs`'s error reporting is
poor (`embedded-postgres` rejects with `undefined` because `onLog` is swallowed) — a follow-up, not a
product defect.

**Motion: nothing runs.** An identity-keyed sampler (WeakMap, elements present in ≥8 of 11 frames over
800 ms) found **zero transform/opacity changes** on all five authenticated routes, with CLS ≤ 0.01.
Instrumenting `Element.prototype.animate`, `animationstart` and `transitionrun` and then loading,
hovering a card, opening the command palette and scrolling produced **no animation events at all**;
`/session` alone shows `css:pulse` (2 s, infinite) and `transition:clip-path`, and the pulse is absent
under `prefers-reduced-motion: reduce`. Forty-two studio files import `motion`, GSAP or declare
transitions; on these routes none of it fires. Whether those components live on auth/onboarding pages,
are scroll-triggered on content that does not scroll (`scrollHeight` 900 = viewport), or are simply not
wired, was **not** distinguished — that is the next measurement.

## 7. Verification

### 7.1 What has been run

**Current as of 2026-11-07: §6.59** at `deae062e` (code; recording commit follows): Codex live
**3/3 observed**, Claude live **1/2 (normal turn timed out)**, adapter unit **37/37**, typecheck and
Biome clean. **§6.58 at `1e9dc3c8`:** desktop extension **489 pass / 1 skip**. **§6.57 at `0b998770`:**
extension **481/482**, real bare-remote transport **7/7**. **§6.56 at `ce570f5b`:** Studio **221/221**, live stack check **2/2**, smoke **55/0/15**.
**§6.55 at `71f3b824` (pushed):** unit
**2353 — 2218 pass / 1 fail / 134 skip** without `DATABASE_URL`, **2340 pass / 6 fail / 7 skip** with
the embedded database; Studio **213/213**; Postgres lane-event live **10/10**; the full integration
glob **61/62** with the remaining failure a Windows `EPERM` in a test cleanup hook (focused **12/12**).
The six database-attached failures are five `psql ENOENT` tests plus the documented SIGTERM timing
case. A real BFF → API → Postgres append/replay of `browser_activity` passed.

**Prior measurement — current as of 2026-11-04: §6.53 and `docs/evidence/2026-11-03-b2-bridge-on-windows.md` §12.** These are
**combined totals from two single runs** (Windows 11, node `v24.19.0`, `31e924ac`) — which is allowed
here precisely because each came from one glob run rather than being added up from separate ones:
**2187 unit tests — 2064 pass, 1 fail, 0 cancelled, 122 skip** with no `DATABASE_URL`, and **2187 — 2175
pass, 6 fail, 0 cancelled, 6 skip** against the embedded database; **62 integration — 62 pass, 0 fail**
either way; `tsc --build --force`, `tsc -p tsconfig.test.json` and `biome check
--formatter-enabled=false .` (410 files) all exit 0. The suites measured individually:
**local bridge 137** (130 pass, 1 fail, 6 skip — where 2026-10-31's run had 83 pass and **38
socket/POSIX failures**), **desktop extension 406/406** (17 socket `EACCES` then),
`packages/contracts/test/bridge.test.ts` 58/58, and the lane-event cursor suite 9/9 against PostgreSQL 16.
Of the 1 combined failure and the 6 with a database: the 1 is `agent-process.test.ts:140`, the
SIGTERM→SIGKILL timing case, and the other 5 are `psql ENOENT` — this machine has no `psql`.
The Linux numbers below are still the newest Linux ones, from 2026-10-29 and
2026-10-31, and **CI has not been re-run at this head.**

**Previous, as of 2026-10-31 (S6): §6.50 and `docs/evidence/2026-10-31-s6-outbox-drain.md`.** Its numbers
are **per suite, not combined**: contracts 299/299, collaboration-domain 301/301, memory-core 76/76,
agent-core 71/71, context-core 44/44, index-core 83/83, `packages/db` 53 (48 pass, 5 `spawn psql
ENOENT`), `apps/api` 588/588 with **0 skipped** under `DATABASE_URL` (162/162 for the live adapters),
desktop extension 406 (389 pass, 17 socket `EACCES`), local bridge 123 (83 pass, 38 socket/POSIX), and
`tests/integration` 62 (48 pass, 14 socket `EACCES`). The combined glob
`"packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` **did not complete in 15 minutes** on this
machine and was stopped, so no combined total is quoted — adding per-suite counts taken from different
runs is the defect the rest of this section records.

**Two measurements are current, and neither is the other.** §6.48 is the newest **Windows** run
(2026-10-31, `1a1a6b82`, no `DATABASE_URL`): 1927 unit tests — 1783 pass, 54 fail, 0 cancelled,
90 skipped; with `DATABASE_URL`, the live snapshot adapter is 12/12 and the CP6 gate 14/14. §6.40 is
the newest **Linux** run (2026-10-29, `66d63f44`): 1787 — 1710 pass, 0 fail, 77 skipped with no
`DATABASE_URL`, and 1785 pass, 1 fail, 1 skip with Docker PostgreSQL 16, the failure being the known
`migrations.test.ts` isolation one; 60/60 integration (last run 2026-10-29, before an extension-only
commit); `tsc` clean in both forms; `biome check --formatter-enabled=false` clean. The Linux run
predates this slice; the 54 Windows failures are still the socket/POSIX class, and the 12 new skips
are the live adapter without a database.
§6.39's 2026-10-28 Windows table is kept below because it is the wave's own record and the comparison
is the point — the delta is in §6.40.

**The 2026-10-27 audit re-ran the ladder on Windows and found the documented numbers were wrong.** The
table below is what the commands actually printed; the platform is part of every row, because a count
without one is how this table drifted in the first place.

| Command | Result (2026-10-27, Windows, **no** `DATABASE_URL`) |
|---|---|
| `git rev-parse HEAD` | `cc59006c` |
| `tsc --build` | exit 0 — **but 11 stale `.tsbuildinfo` files are present, so this can pass without checking** (§8.2) |
| `tsc -p tsconfig.test.json` | exit 0, clean |
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` | **1677 tests — 1549 pass, 54 fail, 9 cancelled, 65 skip** |
| `node --test "tests/integration/**/*.test.ts"` | **60 tests — 46 pass, 14 fail** |
| `biome check --formatter-enabled=false .` | exit 0 — **315 files** checked |
| PostgreSQL `127.0.0.1:55432` | **`ECONNREFUSED`** — no live database was running |
| `pnpm --version` | broken (store junction) — all commands invoked `node` directly |

**Two runs on the same tree disagreed by one test** — an earlier run the same day reported 1548 pass /
55 fail, this one 1549 / 54. A one-test difference between identical trees is a flaky test, and per
`AGENTS.md` §5.4 **the disagreement is the finding**, not noise to average away. It is recorded here
rather than resolved because resolving it needs the test names from both runs, which only the next run
will have.

**Every live-adapter number below is historical, not re-measured today.** They are kept because they
are the last recorded evidence for suites this machine could not run, and they are labelled with the
date they were taken.

| Command (historical) | Result |
|---|---|
| `DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"` (2026-10-25) | **119 pass, 0 fail** — PostgreSQL 16.14 as `codehaven` (`nosuperuser nobypassrls`) |
| `DATABASE_URL=… cp3-exit-gate-live.test.ts` (2026-10-25) | 5 pass, 0 fail, stable across repeated runs |
| `DATABASE_URL=… cp3-mission-control-live.test.ts` (2026-10-25) | 2 pass, 0 fail |
| `DATABASE_URL=… identity-editor-read-live.test.ts` (2026-10-25) | 3 pass, 0 fail — the session another client created is the one this editor names; a removed participant paints `revoked`; a revoked credential signs out and clears the keychain |
| `DATABASE_URL=… postgres-memory-fabric-live.test.ts` (2026-10-25) | 5 pass, 0 fail — the log, the rebuilt projection, and the equality between them |
| `DATABASE_URL=… memory-agent-start-live.test.ts` (2026-10-25) | 1 pass, 0 fail — two servers, one database |
| `node --test "packages/index-core/test/*.test.ts"` | 83 pass, 0 fail |
| `node --test "packages/context-core/test/*.test.ts"` | 44 pass, 0 fail |
| `node --test tests/integration/context/no-source-egress.test.ts` | 2 pass, 0 fail — every request body recorded and checked |
| **CI** — `ubuntu-latest`, Node 26, `postgres:16`, non-superuser | green 2026-10-25 (`40218345043`) and again 2026-10-26 (`40262947619`, `40263288036`) |

**The documented counts were each taken on a different platform and none of them said so.** The same
measure appears as 1557/1454/39/64 (`progress.md` §7, before this pass), 1667/1602/65 (the handoff and
the CP6 bundle), 1677/1612/65 (`nextsteps.md` and the E8.2 bundle) and 1606/1543/63 (the CP5.5
bundle). Integration appears as both 60/60 and 46/14. **Both integration numbers are true**: 60/60 is
Linux, 46/14 is Windows. The unqualified claim is the defect.

### 7.2 The Windows failures are two classes, and only one of them is a limitation

**Class 1 — the Unix socket (documented, expected, must not be weakened).** The bridge binds a Unix
domain socket to a filesystem path and asserts POSIX `0600`/`0700` modes; Windows refuses the bind with
`EACCES`. CI runs on `ubuntu-latest`, where this class passes. **It must not be weakened to make a
Windows run green.**

**Class 2 — three Windows defects that are not the socket, and are not limitations. All three were
fixed on 2026-10-28 by task X.1 (§6.39); the diagnosis is kept verbatim because it is the record of
what the audit found, and the fixes are named after it:**

- **9 × `packages/agent-core/test/opencode.test.ts` report `cancelled`** — node's word for a promise
  still pending at event-loop drain. Cause: `opencode.ts:437` `timer.unref()`s the cancel-ack deadline
  and the fake process holds no real handle, so the loop drains before the deadline fires. The product
  is fine; **the test depends on an incidental ref'd handle**, which is the fixed-sleep race
  `AGENTS.md` §5.4 forbids. The fix is to await the condition the assertion checks.
  → **Fixed**: `withLiveHandle` holds a real referenced handle cleared in `finally`; the suite reports
  **0 cancelled**.
- **2 × `apps/local-agent-bridge/test/worktree.test.ts` fail with `not_found`** — and this one is a
  **real product defect**: `parsePorcelain` keys its map by git's raw `worktree <path>` string
  (`C:/…`) while `#findWorktree` (`worktree.ts:410`) looks it up with `path.resolve()`'s form
  (`C:\…`). `list()` normalizes (`:201`); `#findWorktree` does not. It breaks remove, diff and
  `#ensureManagedWorktree` — **`codehaven.startLane`'s provisioning — on every Windows checkout.**
  → **Fixed**: one normalisation in `parsePorcelain`, and the redundant `path.resolve` removed from
  `list()`. The reviewer verified the sole-key-derivation claim itself.
- **2 × `packages/db/test/migrations.test.ts` cannot see `lane_events`** — the test's `create table`
  regex is `\(\n`, which does not match CRLF, and `0014`/`0015` are the only migrations checked out
  with CRLF. Normalizing them to LF makes both pass. A test defect that hides a table on Windows.
  → **Fixed** by making the regex line-ending agnostic.

**The worktree one was the worst**: it made lane start fail on Windows for a reason no gate named, and
the first watched run on a Windows machine would have hit it before it hit anything in E8.2.

### 7.3 What has never run

- **A production entry point, started by a person.** **Corrected 2026-10-29:** the entry point exists
  (`main.ts`, `migrate.ts`, `scripts.start`), the development seed now exists (D.3, `16276b3d`) and
  creates a verified account, a workspace at `owner`, an open session and one lane, and `accountPorts`
  is composed so `/v1/auth/sign-in` answers `200` instead of `501` (`a03491c8`). All of that was proven
  over HTTP against a real server on 2026-10-29. What has never happened is a person running it **and
  then looking at the editor** — E.3.
- **The live adapter suites.** **Corrected 2026-10-28:** `node scripts/live-db.mjs up` is committed,
  the database starts with one command, and **121/121** live adapter tests pass against it (§6.39).
- **`packages/db`'s `psql`-gated tests.** No `psql` binary exists here. CI runs them.
- **A person looking at the editor.** The editor-hosted smoke tests run under xvfb in CI and pass —
  that is a machine looking. No human has seen the surface and no screenshot exists.
- **A real provider through the product.** **Corrected 2026-10-29:** the composition is wired — the
  extension's `codehaven.startLane` joins, provisions, attaches, launches through the lane's own bridge
  behind the approval gate, and posts each event to the durable route (`d3cfef68`, `36cfb5fc`). What
  has still never happened: the whole path has only ever been driven by a **fake adapter**, and the one
  real provider the extension launches (OpenCode) has never completed a run through it. Every lane is
  also still joined as `generic`, so nothing selects a provider (CP5.7).
- **Codex and Claude Code, live.** The adapters are written, unit-tested and documented (§6.40); no
  model call was made from this tree, and `claude -p` here answers `Not logged in`. Their matrices say
  "documented", and only the live probes can change that.
- **A live completion, reliably.** It completed once on 2026-10-27 and failed three times in the same
  session (`docs/evidence/2026-10-27-e8.2-agent-transport.md`). **`cancellation` is no longer a
  contradiction**: X.2 resolved it to `true` from a live probe and the three documents now agree
  (§6.39). The *completion* remains unexplained.
- **The unit suite with `DATABASE_URL` after CP5.4.** **Re-measured 2026-10-29** (§6.40): 1787 tests,
  1785 pass, 1 fail, 1 skip, the failure being the known `migrations.test.ts` isolation one.
- **Two desktop clients converging.** Needs CP8.1.

### 7.4 What the first real run changed

Three defects, all found within minutes of the first live connection: the empty-string context setting
(§6.8), a test reading a policed table without a context, and a test asserting a lookup the design does
not provide (§6.9). The pattern is worth naming: **review alone had a 100% miss rate on the SQL.** The
adapter code was read carefully, twice, and the bug was in the interaction between `set_config`'s
transaction-local semantics and a cast — not in any line a reviewer would have doubted.

D6 repeated the experiment on purpose and the result repeated: the second live run found a fourth
defect (§6.19) — a `left join memberships` outside the tenant context, which made a removed member's
access token valid until expiry. It sat in a file that had been reviewed and described as correct, and
it was invisible for exactly one reason: the file had never been run. **The claim "proven" and the
claim "reviewed" are not the same claim, and the difference is a `DATABASE_URL`.**

CP3.5 found a fifth, and it is the cheapest example of the pattern so far: the Mission Control adapter
validated `sessions.state` against the contract's lifecycle vocabulary, while the column stores
`open | closed`. Four unit tests were green because the fixtures had been typed by the same hand that
wrote the type. The live test disagreed on its first run (§6.23). No amount of reading would have
caught it — the type and the fixture were consistent, and both were wrong about the server.

---

## 8. Known gaps, defects and risks

### 8.1 Repository hygiene — **fixed 2026-10-25**

- `node_modules/` was tracked (2,168 files including committed symlinks and a partial `.pnpm-store`).
  A fresh clone therefore arrived looking installed while resolving nothing. **Committed 2026-10-25**
  (`chore: stop tracking installed dependencies`): 6,047 files removed from the index, `node_modules/`
  ignored, and the agent workspace directory added to the ignore list.
- **The whole body of work was uncommitted** — `apps/api`, `packages/db`, `packages/index-core`, the
  ADRs, the evidence bundles and every plan existed only in a working tree. **Committed and pushed**
  2026-10-25 (`feat: the editor holds a credential, reads a session, and previews its context`), 259
  files. The working tree is clean and `origin/main` matches `HEAD`.
- `dist/` is still gitignored *and* tracked, so rebuilding dirties the tree — the remaining hygiene
  item, not yet fixed.
- Windows checkouts need `core.symlinks true` plus manually recreated junctions, and `pnpm run <script>`
  prunes those junctions — invoke `node` directly.

### 8.2 Code defects

**Six rows left this table on 2026-10-28** (§6.39), and they left because a command ran, not because a
plan said so: `#findWorktree`'s Windows path comparison (X.1 — the provisioning path itself), the nine
never-settling adapter tests (X.1), `@codehaven/db` having no production consumer (D.0), the absent
production entry point (D.1), `cancellation` contradicting itself across three documents (X.2), and the
live database being unreproducible (0.3). **Three rows were rewritten rather than deleted** — the
approval, the entry point and `tsc --build` — because each is now true in a smaller way, and a row that
says less than the truth is how this table rotted the first time.

| Defect | Impact | Owner |
|---|---|---|
| ~~**Every lane is joined with all capabilities `false`**~~ | **Closed 2026-10-30** (§6.42): `UNWIRED_LANE_PROVIDER` is deleted. `runLane` builds the port, builds the adapter, asks `adapter.capabilities()`, and joins the lane under `adapter.providerId` with that manifest — so the declaration and the run are the same object. `codehaven.provider` selects the adapter from a registry, which gives the Codex and Claude adapters their first production call site | — |
| **Every symbol anchor resolves `unresolvable` in production** | `collectLocalWorkspaceState` never produces `symbolHashes` (`workspace-state.ts:145-149`), so `freshness.ts:127-130` returns `unresolvable` for every symbol anchor, and every `test` anchor by design (`:158-161`). Memory that anchors to a symbol is silently never fresh | CP7 (anchor refresh) — a stated degradation, not yet a bug someone hit |
| ~~**A server starts and nobody can sign in to it**~~ | **Closed 2026-10-29** (`16276b3d`, `a03491c8`): the development seed creates a verified account, a workspace at role `owner`, an open session and one lane, and `main.ts` composes `accountPorts` from the three credential stores keyed by `CODEHAVEN_AUTH_HMAC_KEY`. Proven over HTTP: sign-in `200`, the workspace, the session, the lane, a `200` caught-up replay page | — |
| ~~**The launch composition has no production caller**~~ | **Closed 2026-10-29** (`d3cfef68`): `codehaven.startLane` joins, creates and verifies the worktree, attaches the metadata, then launches through that same bridge behind the approval gate, and posts the run's events (`36cfb5fc`). Every run so far is a fake adapter's | E.3 — a real provider through it |
| **The approval is enforced and still never observed** | The dialog exists and now **has a production caller** — `startLane` passes `confirm: host.confirmLaunch`, and the process port refuses without a confirmed presentation. What has not changed: no person has ever seen the dialog, and `approvedBy: z.literal("user")` is still written by the client itself, so "a person approved this" is enforced but not attested | E.3 (a person), then the final review |
| ~~**Nothing produces a lane event, and the Postgres half has never run**~~ | **Closed 2026-10-29** (`929de91f`, `29da7389`, `36cfb5fc`, `c8013357`): a run's events map to envelopes one way, each post is once (a duplicate is `200`), the loop stops at the first refusal, `laneEvents` is in `PostgresPorts` and `main.ts` wires the route — proven against Docker PostgreSQL 16 | — |
| **`tsc --build` can pass without checking** | 11 stale `.tsbuildinfo` files were present, so a green `typecheck` could mean nothing was compiled. **Narrowed, not closed:** the script now forces a build, but the stale files are still on this machine and the hazard is one flag away from returning | closed in the script by task 0.2 (§6.39) |
| ~~**`authenticate` builds the actor from the device row, whose `role` is a snapshot taken when the device was bound**~~ | **Closed 2026-11-01** (§6.51): the actor's role is read from the **live membership** on every request, through `resolveLiveActor` — the one implementation the session, comment, memory and presence services already authorize with. A demotion now applies to the next request, not the next sign-in; a removed or absent membership fails the request closed as `unauthorized`. Proven over HTTP against a real Postgres: a demoted owner was refused `403` on an owner-only route with the **same** token that had just been allowed, and the device row still said `owner` throughout | — |
| `outbox_events` has no consumer and no claim protocol | the queue fills and nothing drains it. Deliberate for one process (§6.19, ADR-0005); a second drain needs `for update skip locked` or the same row is delivered twice | CP7, or the first second process |
| `POST /v1/auth/fixture-session` still exists (gated) | the last client-supplied-identity path | wave B |
| `packages/db`'s migration test is not re-runnable | it applies migrations to the database it connects to, so a second run in one job finds them applied and fails. CI runs it once; a persistent local database cannot re-run it | wave A |
| Bridge is Unix-only by design | 54 unit and 14 integration tests cannot pass on Windows | accepted |
| `coordination/model.ts` is imported by no `src` file | the coordination presentation model is tested and unreachable | CP7 |

**Removed from this table by the 2026-10-27 audit, because they were false:** "No client asks for the
agent-start package" (the preview flow calls `agentStart` — `session/agent-start.ts:186`), "No production
code calls the local index" (`session/local-index.ts:68`, reached from `activate.ts:636`), and "The
extension holds a credential but loads nothing" (`loadMissionControl`, `activate.ts:330`). Three rows
had outlived the work that fixed them — the same rot as the counts, in the place where it is most
expensive: the list of what is broken.

Fixed this session: the duplicated memory authorization rule (§5.3), the empty-string context setting
(§6.8), two live-test defects (§6.9), a device adapter whose `removedAt` was always absent, which left a
removed member's access token valid until it expired (§6.19), the Mission Control session-state
vocabulary (§6.23), and a private scope the event layer did not treat as private — `portable_user`
(§6.24). Also removed from this table: "no Postgres adapter for sessions, lanes, plan steps or
activity", which D6 closed, and "no memory tables", which wave E1–E3 closed.

### 8.3 Structural risks

- **The vacuous-gate failure mode.** `pnpm test:e2e` once exited 0 on an empty glob, a superuser
  Postgres role would make every RLS test pass while proving nothing, and `tsc --build` can exit 0
  without compiling anything when a stale `.tsbuildinfo` says it is up to date. Any gate must fail
  loudly when its subject is absent.
- **The dead-composition failure mode — new, and worse than a false status table.** A wave can ship
  code that is fully tested, honest in its comments, and **called by nothing**. `launchLaneAgent`,
  `presentLaunchApproval`, `createPostgresLaneEventPort` and `coordination/model.ts` are all in that
  state today (§6.38). A green suite cannot see it, because the tests exercise the function directly.
  **The check that catches it is a call-graph question — "who imports this in `src/`?" — asked of every
  new exported composition, and asked again at each gate.**
- **Document rot.** Five status claims were stale in one pass; the 2026-10-27 audit then found four
  different values for the same test count, three for the same `cancellation` flag, and three
  "defects" that had been fixed and never removed from the list. Status tables need a mechanical
  check, not good intentions — and every number needs its platform (decision 43).
- **`localOnly` cannot distinguish two promises.** `agentCapabilitiesSchema.localOnly` is
  `z.literal(true)`, so the type cannot express the difference between "the agent process runs on this
  machine" and "no repository content leaves this machine". OpenCode with a hosted model satisfies the
  first and violates the second, and nothing in the manifest would show it. Every adapter written
  before this is resolved inherits the ambiguity (open decision 7).
- **A green CI nobody must pass is a suggestion.** Until the check is required, the only thing keeping
  `main` green is a person remembering to look — and this repository has already had a session where
  five red runs went unread (open decision 6).
- **The vendored editor.** The blueprint and the roadmap both say "do not vendor all VS Code source";
  the tree vendors 20,790 files. This is open CP0 decision 1 and it shapes CP1.5 and CI.

---

## 9. Next course of action

**Current order — 2026-11-07.** The historical E8.2 position below is retained as the record; the
live checklist is `nextsteps.md` §4. The next five things are:

1. **E.3 — the first watched run.** A person, a display, an agent started by the product, a lane row
   ending exactly once. **Manual; no agent can close it.**
2. **Observe a real browser harness.** The `browser_activity` path is proven by fixtures, adapter
   tests and a live BFF → API → Postgres replay, but no real browser-use/Firecrawl run has been seen.
   This is the evidence that turns the feature from tested into observed.
3. **CP5.6's live probes.** Codex and Claude matrices are documented; no model call has been made.
   Each probe spends tokens and needs a signed-in CLI.
4. **S3b — one selected Git host.** I10 gives the bare-remote push/fetch a product caller; host auth,
   branch protection and host-specific lease behaviour still need a host choice, then compatibility
   matrices and live probes.
5. **A real email provider and CP8.** Configure and observe a real delivery, then packaging/signing/
   update, two desktop clients converging, and the security pass. `localOnly` and OpenCode's silent
   tool use remain human decisions.

**The historical plan was `docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`**, written after the
2026-10-27 audit (§6.38). It is checkpoint-based: five checkpoints, each closed only by a bundle in
`docs/evidence/` holding the command, its result, and what it does not prove. `nextsteps.md` stays the
checklist; this section is the order and the reason for it, and nothing else.

**Position on 2026-10-29: eighteen of nineteen tasks done.** Every seam the loop needed is plugged:
the approval gate (A), the server and its seed (D), the launch from the handoff (B), the producer (C),
and the surface that reads it (E.1–E.2b). **The nineteenth is E.3 — a person, a display, a run — and no
agent can close it.** Owed before the branch merges: a **final whole-branch review** (the earlier one
was `ship-with-findings` with four minors, since addressed or recorded), the **deferred minors**
reproduced in the ledger, and a decision about the **40-ish commits on an unpushed branch**.

Beyond E8.2, CP5.6's adapters and matrices are landed (§6.40) and its **live probes** are the next
token-spending step; CP6.3–6.9, CP5.7's provider selection and CP7's realtime lane stream are the
slices that follow, in that order of dependency.

| # | Checkpoint | State (2026-10-29) | Why it is here, in this order | Gate |
|---|---|---|---|---|
| 0 | **Baseline** | **closed** — `2026-10-28-e8.2-gate-0.md` | every later gate is a comparison against a number, and the numbers in the documents are wrong (§7.1) | the ladder runs, and every number carries its platform |
| A | **The approval a person gave** | **closed** — `2026-10-28-e8.2a-approval.md` | the gate moves to the process port — the only place a child can start — so "launched without asking" stops being possible rather than being checked | denial starts no process; acceptance launches the object that was displayed |
| D | **A server a person can start** | **closed** (D.0–D.3) | there was no `main.ts`, no script and no account to sign in as, so no later gate could be watched | `main.ts` serves an authenticated route against Postgres, refuses without one, and a seeded account can sign in |
| B | **The launch from the handoff** | **closed** (B.1, B.2) | `launchLaneAgent` had no production caller and `startLane` discarded its handoff. This is the loop's own wire | the agent is told exactly the package's `renderedInstructions`, in the handoff's cwd |
| C | **The producer** | **closed** (C.1–C.3) | ADR-0009's route existed and nothing posted to it. A run that leaves no durable trace is not a run the product can show | a run's events arrive in order, once, and a retry is idempotent |
| E | **The surface** | **E.1–E.2b closed; E.3 open and manual** | Mission Control can only show what C persisted. Four endings must stay four | a lane reads running, then exactly one ending; a replay reproduces it; **a person has seen it** |
| X | **CP5.5 honesty** (parallel) | **closed** | nine adapter tests never settled on Windows and the live completion failed 3 of 4 attempts | the cancelled tests are explained, and `cancellation` matches what was exercised |

**A and D start together** — they share no files. B, C and E are sequential because they touch the same
composition and the same client. X touches only `packages/agent-core`.

**What this order refuses to do.** It does not start with CP5.6 (more providers), CP6.3–6.9 (snapshots
and apply), or CP7 (the collaboration loop). Each is larger than the loop and none of them makes the
loop run; the roadmap's own stop condition says apply and conflict recovery must not be improvised. And
it does not settle `localOnly` or OpenCode's missing approval gate, which are decisions for a human
(§10, open decisions 7 and 8) — it makes the second one visible on the surface instead.

**After E8.2 closes — the rest of the ladder, in the order the dependencies allow.** This is the
roadmap past the loop; it is deliberately coarse, because every slice below gets its own plan when it
starts.

| Wave | What | Gate | Why not sooner |
|---|---|---|---|
| **2b** | **E.3** — the first watched run | a person watches a lane row go running and then exactly one ending | it needs a person and a display; everything else is landed |
| **3** | **CP5.6's live probes**, then **CP5.7** (a provider chosen per lane) | one matrix row becomes "observed", then a lane's declaration selects the adapter that runs | the probes spend tokens and need signed-in CLIs; selection changes the surface |
| **4** | **CP6.3–6.6** — immutable snapshot metadata, a host adapter with CAS, three-way apply, conflict preservation | a clean publish → fetch → apply round trip against a bare remote; a stale base refused; a same-hunk conflict keeps all three sides | needs a lane that actually ran, or there is nothing to snapshot |
| **5** | **CP7** — memory review queue, anchor refresh after rename/rebase, overlap warnings, advisory leases, the outbox consumer, notifications, **and a realtime lane stream** | an approved memory reaches a running agent; `for update skip locked` drains the queue once; a lane row moves because an event landed | needs real lanes and real Git to review against; the extension has no stream client at all |
| **5** | **CP8** — packaging, signing, update, two isolated desktop clients, the security pass, the supported-platform matrix | a stranger installs it; two clients converge | needs everything above |

**The two things that still cannot be closed by an agent:** a person looking at the screen, and a
required CI check (the repository is private on a Free plan and the branch-protection API answers
`403`). Both stay recorded as open, never ticked.

---

## 10. Decisions

### Taken

| # | Decision | Record |
|---|---|---|
| 1 | Keep the off-roadmap pure-domain slices as unintegrated assets | ADR-0001 |
| 2 | Pre-membership lookups are narrow policies, not `security definer` functions | ADR-0002 |
| 3 | CP2's realtime criterion is split; the transport half moves to CP3.4 | ADR-0003 |
| 4 | Identity is first-party (email + password + OTP), not a cloud IdP | `docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md` |
| 5 | Four roles: owner, editor, commenter, viewer | roadmap + contracts |
| 6 | Atomic acceptance lives in the port, never split across a read and a write | `ports.ts` |
| 7 | ADR numbers are assigned at acceptance; nothing is pre-assigned | ADR-0003 process note |
| 8 | A context setting is cast as `nullif(current_setting(name, true), '')::uuid`, never bare — a transaction-local `set_config` leaves the placeholder as `''` | migration 0008 + a mechanical guard in `policies.test.ts` |
| 9 | Settling a memory is an approval, so it goes through `WORKSPACE_ACTION_MATRIX` (owner-only for shared scopes); proposing goes through the scope rule. Private scopes are decided by ownership alone | §5.3 + `createRoleMemoryPolicy` |
| 10 | A system actor is denied by `createRoleMemoryPolicy` — it cannot be described by one member's role. System-driven settlement needs its own trusted path | `memory-policy.ts` |
| 11 | Repository identity is canonicalized in `packages/contracts`, and the canonical form has no place for a credential | `contracts/repository.ts` + the live credential test |
| 12 | Linking a repository is gated on `workspace.update` (owner-only), not a new matrix action | §4.6 |
| 13 | A different repository is a `409 conflict` unless the caller sets `replace`; never silently overwritten | §4.6 |
| 14 | The transaction belongs to the port and the rule to the domain: `append` serializes per workspace on an advisory lock, `createSession` owns the creator row, `addDependency` takes the cycle rule as a predicate | ADR-0005 |
| 15 | The outbox gets no claim protocol until there is a second process; `for update skip locked` is named as the shape it will take | ADR-0005 + `postgres-activity.ts` |
| 16 | A retried event's payload is compared with `payload = $n::jsonb`, not `JSON.stringify` — `jsonb` does not preserve key order, so string comparison would call every retry a collision | §6.19 + the live duplicate test |
| 17 | A device's `removedAt` costs a second read under `codehaven.user_id`; the tenant boundary is not traded for a one-statement lookup | §6.19 + ADR-0005 alternative (f) |
| 18 | CP3's exit gate is not closed by adapter work. Four of its six criteria are met; the other two are presence (CP3.4b) and Mission Control (CP3.5), which were never started. **Superseded the same day**: both landed, and the gate closed 6 of 6 (§1, §6.22–6.23) | §6.20 + `docs/evidence/2026-10-24-cp3-exit-gate.md` |
| 19 | A comment's anchor is a RECORD, not a pointer: it stores the version it was written against, carries no foreign key, and its `anchored`/`outdated`/`orphaned` state is derived on read | §6.21 + migration 0011 + `comments.ts` |
| 20 | Resolving a comment uses `comment.create`; no new action is added to the closed matrix | §6.21 |
| 21 | Presence is a LEASE: expiry is a predicate over `expires_at`, a heartbeat upserts one row per (workspace, user, session), and it never reaches the activity log | §6.22 + migration 0012 |
| 22 | A session presence channel requires live participation, and refuses with `not_a_participant` rather than `forbidden` — the caller is a member and may see the session | §6.22 |
| 23 | The local index may hold text, but only text the scan already agreed to read, screened for credentials, in line ranges, with non-text refused. A chunk that looks like a credential is withheld, not redacted | ADR-0006 + §6.29 |
| 24 | Retrieval tells the agent *where*, not *what*: a hit reaches the manifest as a path, a range, a hash and a reason, and its excerpt reaches only the preview. The prompt carries memory only | ADR-0006 + §6.30 |
| 25 | The client merges its hits into the server's package and returns the server's prompt and hash unchanged — the hash covers what the agent was told, and the agent is told the same thing | §6.30 + `attachLocalContext` |
| 26 | A query is parsed, not forwarded to FTS5 `MATCH`: it is reduced to tokens and the expression is rebuilt, so punctuation returns nothing rather than throwing | §6.29 + the syntax test |
| 27 | The API credential travels in the `Authorization` header and nowhere else — not a URL, not a path, not a message, not an exception — and an error body is never read, because it can echo the request | §6.32 + the recording server in `api-client.test.ts` |
| 28 | A client path is resolved against the configured origin and refused if it escapes, before the token is attached | §6.32 |
| 29 | The device session lives in the OS keychain, not a settings file, and an unreadable blob is deleted on read rather than reported | §6.32 + `credential.ts` |
| 30 | "Signed in with no workspace" is its own state: `signedIn` is separate from `access`, and the next action is "ask for an invite", never "sign in" | §6.32 + `mission-control.ts` |
| 31 | A failed refresh is a sign-out, not a retry: one refresh within a minute of expiry, then the credential goes | §6.32 + `account.ts` |
| 32 | The context preview is its own view, not rows inside Collaboration or Mission Control — the same argument `host.ts` already makes for Mission Control: a plan must not scroll the shell's state away, and an excerpt is longer than any shell row | §6.33 + the CP4 preview plan |
| 33 | The index is searched with the **person's prompt**, entered by them — never the session goal, which is a summary. `localContextHits` is documented to search with the prompt, and a screen that searched with a summary would offer context for a question nobody asked | §6.33 + the CP4 preview plan |
| 34 | The checkout observer is a **package**, not an app: `collectLocalWorkspaceState` lives in `packages/memory-core` beside `LocalWorkspaceState` and `createAnchorResolver`, and a second producer is a defect rather than a variant. An app-to-app import (no precedent) and a bridge RPC (64 KiB frame, one sha256 per tracked file) were both rejected | ADR-0007 |
| 35 | The exclusions belong to the checkout: the store is the editor's per-workspace state, serialized so two rapid toggles cannot compute from the same list, and an unreadable blob reads as no exclusions rather than as a key nobody chose | §6.33 + `shell/exclusions.ts` |
| 36 | An adapter is told rendered **instructions**, never the agent-start package — the manifest never travels to a provider. `start` taking the package would let an adapter put paths and hashes into the prompt and still conform | §6.34 + `packages/agent-core/src/adapter.ts` |
| 37 | A capability the manifest denies is **refused** (`unsupported_capability`), never simulated, and a fixture that asks for what its own manifest denies refuses to start (`invalid_input`) — the roadmap's "approval/resume is simulated" stop condition as a test | §6.34 + the fake provider's tests |
| 38 | `cancelled` is a terminal agent state of its own, and `stop` reports `graceful` separately: a stopped run is not a failed one, and "the provider cancelled" is not "the adapter killed it" | §6.34 + `agentStateSchema` |
| 39 | A launch **declares its whole environment and inherits nothing**. The allowlist is closed; a name outside it makes the frame invalid, so the launch is refused rather than filtered — a caller that believes it passed a value must learn that it did not | §6.36 + `LAUNCH_ENV_ALLOWLIST` |
| 40 | The approval **is** the command. `executable`/`args`/`cwd` live inside `bridgeApprovalSchema` and nowhere else in the frame, so "approved one command, ran another" is unrepresentable rather than checked. A digest (two implementations of one rule) and a duplicated copy (two copies that can disagree) were both rejected | §6.36 + `bridge.ts` |
| 41 | The approval **gate** lives at the process port, not in the command handler: the adapter chooses the executable and argv at `start()` time, so the only place that can show the command before it runs — and refuse — is a wrapper around `AgentProcessPort.launch`. `launchLaneAgent` then *requires* the confirm function, so a caller that never considered approval cannot compile | §6.38 + `docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md` checkpoint A |
| 42 | The API **refuses to start without `DATABASE_URL`**. A server that fell back to the memory ports would answer every later gate while proving nothing — the vacuous-gate failure mode, in the one process every gate runs against | §6.38 + checkpoint D |
| 43 | **A number without its platform is not a number.** Every count recorded in `progress.md`, `nextsteps.md`, a commit message or an evidence bundle carries its OS and whether `DATABASE_URL` was set. Four documents disagreed on the same measure because each omitted this, not because anyone was careless | §7.1 + §6.38 |
| 44 | The first watched run uses a **seeded development account and session**. Creating a session from the editor and delivering a real email are named as out of scope for E8.2 and recorded as limitations — inventing an email provider inside a loop slice is how a loop slice becomes a quarter | §6.38 + checkpoint D, task D.3 |
| 45 | **A migration directory that exists but is empty is an error, not version 0.** `MigrationDirectoryMissing` fires for absent **and** empty, because a server that starts at version 0 has applied nothing and answers every later gate while proving nothing — the vacuous gate with the other mask | §6.39 + `apps/api/src/migrate.ts` |
| 46 | **The schema ledger is read before anything is applied**, so a database ahead of the build is refused while still untouched. Checking after the write means the refusal is a report about damage already done | §6.39 + `migrate.test.ts` |
| 47 | **The API composes from an explicit pool, not `createPostgresPortsFromUrl`.** That helper owns its pool internally and cannot be closed by a caller, so `startApi` could not release what it opened. The deviation is the only way `close()` means anything | §6.39 + `apps/api/src/main.ts` |
| 48 | **A blank `CODEHAVEN_REALTIME_SECRET` is treated as absent.** An empty string is a valid HMAC key, so "unset" and "empty" must not be the same configuration | §6.39 + `main.ts` |
| 49 | **The approval decision is a named function, not an inline comparison.** `isApprovedChoice` lives in the `vscode`-free module so the one line that decides whether a process starts has a test on both branches; a modal handler cannot be tested where the dialog is | §6.39 + `session/launch-approval.ts` |
| 50 | **A presentation is frozen and the port is given a fresh copy.** "Same values by construction" held only while `confirm` behaved; a mutating confirm can no longer change what runs | §6.39 + `session/launch-gate.ts` |
| 51 | **`LAUNCH_REFUSED` is typed over `AgentRefusalReason \| "approval_denied"`**, so a new refusal reason fails to compile instead of rendering `undefined` in a dialog nobody reads in review | §6.39 + `activate.ts` |
| 52 | **Implementers do not commit; the controller stages explicit paths after review**, and implementers run only their focused tests. Three agents share one git index and one tree, so an `index.lock` race or a tree-wide red is not evidence about anything | §6.39 + the SDD ledger |
| 53 | **A review verdict is written to a file, never carried only in a final message.** One verdict was lost when the harness dropped it, and the ledger cannot recover what the harness drops | §6.39 + `*-review-verdict.md` |

### Open — need a human

| # | Decision | Blocks | Default if unanswered |
|---|---|---|---|
| 1 | The editor's long-term home: vendored here or a separate fork repository | CP1.5's fork clause, CI shape | vendored, stock-VS-Code smoke tests |
| 2 | CODEOWNERS org/team slug | repository setup | none — needs a human |
| 3 | `SECURITY.md` reporting address | repository setup | none — needs a human |
| 4 | First Git host for CP6 | out of scope for now | none yet |
| 5 | Realtime provider (managed vs own) | wave D's transport choice | SSE on the existing API |
| 6 | **How CI becomes enforced**: make the repository public, upgrade the plan, or gate inside the workflow. The branch-protection API refuses a private Free-plan repo with `403` | every later gate is an assertion nobody must pass | green runs that nobody is required to make |
| 7 | **What `localOnly` means.** The manifest type is `z.literal(true)`, so every provider must claim it — but OpenCode with a hosted model sends the prompt, and the code in it, off this machine | CP5.5's manifest honesty | the flag stays a claim the contract cannot qualify |
| 8 | **Whether an agent that never asks for approval is acceptable.** OpenCode 2.0.32 ran a shell tool with no `session/request_permission` | CP5.5's `approvals` flag, and the product's promise that a person approves what runs | the manifest declares `approvals: false` and the surface says so |

Decision 1 is the only one that can invalidate work already done.

---

## 11. Standing verification protocol

Run these before claiming anything works. On Windows invoke `node` directly — `pnpm run` re-verifies
`node_modules` and prunes hand-made links.

```bash
node node_modules/typescript/bin/tsc --build --force
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node scripts/live-db.mjs up          # second terminal: prints DATABASE_URL, supervises the server
DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
node node_modules/@biomejs/biome/bin/biome format .
```

`--force` is not decoration: this tree ships 11 stale `.tsbuildinfo` files, and without the flag a
green typecheck can mean nothing was compiled (§8.2). `live-db.mjs up` is a **foreground supervisor** —
it cannot exit and leave the server running, so it belongs in its own terminal (§6.39).

**Superseded: the newest Windows measurement is §6.46 (2026-10-30, node `v24.19.0`).** The table below
is kept as the 2026-10-28 record it is, not as today's expectation.

**Expected on this machine on 2026-10-28 (Windows 11, node `v22.22.2`):**

| Command | Result |
|---|---|
| `tsc --build` and `tsc -p tsconfig.test.json` | exit 0, both |
| unit suite, **no** `DATABASE_URL` | **1698 tests — 1575 pass, 50 fail, 0 cancelled, 73 skip** |
| live adapters, **with** `DATABASE_URL` | **121 — 121 pass, 0 fail** |
| integration, **with** `DATABASE_URL` | **60 — 46 pass, 14 fail** |
| `biome check --formatter-enabled=false` | exit 0 over **322 files** |

The 50 failures are **not** one class (§7.2): 34 are the Unix-socket `EACCES` class, the rest POSIX
modes, symlinks and the 4 `psql`-gated `packages/db` tests. **0 cancelled** is the 2026-10-28 change —
`cancelled` is a pending promise at drain, never a pass. `format` stays red on a CRLF checkout
(`core.autocrlf=true`); set `core.autocrlf=input` and re-checkout to fix locally.

**On CI (`ubuntu-latest`):** the socket class passes, and the live suites run against `postgres:16` as
a non-superuser. A green run is still **not a required check** (§10, open decision 6).

**Every number above is a Windows number.** Quoting it without the platform is exactly how the four
disagreeing counts in this repository's documents were born (§7.1, decision 43).

**Do not report a task complete because a document says so, or because the tests that exist pass.
Report it complete when a gate says what "done" means and that gate was checked.**
