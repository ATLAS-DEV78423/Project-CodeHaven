# Codehaven / Co-Session IDE Development Roadmap and Checkpoint Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Each checkpoint is a release gate; do not begin the next checkpoint until the preceding exit criteria and evidence are complete.

**Goal:** Build a familiar, VS Code-derived desktop IDE where people coordinate local coding agents in shared sessions, exchange reviewable Git-backed snapshots, and collaborate without the backend receiving repository source or private agent transcripts by default.

**Architecture:** Keep the editor fork close to upstream and put product behavior in a bundled first-party extension plus a narrowly scoped local bridge. Use a separate TypeScript/pnpm platform monorepo with a modular API, PostgreSQL durable state, authenticated realtime delivery, local SQLite indexing, local agent adapters, and Git-based snapshot transport. The cloud coordinates people, plans, metadata, and review state; each participant’s machine remains authoritative for source, credentials, agent execution, and private transcripts.

**Tech Stack:** VS Code-derived Electron editor; TypeScript; Node.js; pnpm monorepo; HTTPS API; authenticated WebSocket/realtime transport; PostgreSQL; managed auth/database/realtime candidate such as Supabase pending proof; SQLite FTS5; Tree-sitter for selected languages; Git worktrees and one tested Git host; OpenCode first, then Codex and Claude Code adapters; React + TypeScript only for rich webview surfaces; VS Code theme tokens and Codicons; Radix primitives selectively for accessible custom controls.

**Spec:**
- `references and planning/architecture-blueprint.md`
- `references and planning/backend-blueprint.md`
- `references and planning/frontend-design-guide.md`
- `references and planning/implementation-plan.md`

## Checkpoint status

The checkboxes below are the **plan** of a checkpoint, not its status. This table is the status, and it
is kept short on purpose: the evidence lives in `docs/evidence/` (one bundle per closed gate), the
detail lives in [`progress.md`](../progress.md) §1 and §6, and the checklists live in
[`nextsteps.md`](../nextsteps.md). **Last reconciled 2026-11-07** against `progress.md` §6.55 and
`nextsteps.md` §1 — before that this table had said "CP3–CP8 not started" for four checkpoints that
had already closed, and it still described CP6.9/CP7 surfaces as open after they were wired.

| Checkpoint | State | Notes |
|---|---|---|
| CP0 — name, legal, product boundary, repository setup | **in progress** | The three architecture artifacts landed on 2026-10-23 (`docs/architecture/product-boundary.md`, `data-flow.md`, `mvp-exclusions.md`) together with `docs/adr/`. Still missing: signed acceptance, the support matrix, the two spikes, the clickable prototype. The gate remains unmet. |
| CP1 — platform skeleton and local extension shell | **in progress** | CP1.1–CP1.4 implemented, reviewed and pushed. The exit gate is open on the "API contract package" round-trip, which names a package that does not exist. |
| CP1.5 — editor seam, CI artifact, editor-hosted smoke tests | **executed in CI, passing** | The compatibility matrix, the fork patch inventory and the CI artifact hash are done, and the four editor-hosted smoke tests run under xvfb in CI and pass (`progress.md` §6.35). No display on this machine, so CI was their first run. |
| CP2 — identity, workspaces, invitations, roles | **exit gate satisfied 2026-10-24** | CP2.1–CP2.5 built and tested; six exit criteria each proven by a recorded command, and the port surface runs against a real PostgreSQL 16 as a non-superuser. Evidence: `docs/evidence/2026-10-24-cp2-exit-gate.md`. The realtime clause was split by ADR-0003. |
| CP3 — session, plan, lanes, activity, realtime, comments, presence | **exit gate: 6 of 6 met 2026-10-24** | Nine tables with policies (0010–0012), twenty-two routes, Postgres adapters for every table, two servers over one database. Evidence: `docs/evidence/2026-10-24-cp3-exit-gate.md`. The outbox still has no consumer, by decision (ADR-0005). |
| CP4 — local code index and context assembly | **code-complete 2026-10-25; preview gate closed** | `packages/index-core` scans safely, indexes incrementally against Git HEAD, and retrieves with four explainable reasons; the hits reach the agent-start manifest and the context preview, and a request-recording test proves no source crosses the wire. Evidence: `docs/evidence/2026-10-24-wave-f-cp4-index.md`, `docs/evidence/2026-10-25-cp4-preview.md`. |
| CP5 — local agent bridge and provider adapters | **in progress — OpenCode and Codex observed; Claude not** | The adapter contract, the fake provider, the OpenCode adapter and the ACP facts are proven; the approval gate sits at the process port with `confirm` required, and `launchLaneAgent` now has a production caller (E8.2 B.2). A lane selects its provider (`codehaven.provider`) and asks `detect()` before the join. **Browser/web tool use is now a structured durable `browser_activity` event** (`started`/`finished`) from OpenCode, Codex, Claude and the fake provider, with no URL/tool output in the event; it is persisted, replayed and painted by Mission Control and Studio Session. **Codex `0.167.0` is now observed** by the live probe **3/3** (version, turn, resume, stop); **Claude Code `2.1.238` is 1/2** — version and stop pass, the normal turn timed out, so Claude is **not observed**. The probes found and fixed two real defects: Codex's npm platform binary was unresolved, and Claude rejected `--permission-prompts`. **No real browser-use/Firecrawl provider run has been observed**, and CP5.8 (transcripts) is open. |
| CP6 — Git worktrees, snapshot transport, apply, conflict UX | **in progress — CP6.1–6.2 done; the local and server halves landed** | Worktree lifecycle, create-only snapshot refs, the publish/review/apply routes on PostgreSQL, a three-way apply that commits nothing, and a recovery journal read only while a merge is on disk are landed — the server transitions live-proven (`docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md`). **The bare-remote transport now has a product caller** (I10, `0b998770`): Publish Snapshot to Git Remote runs create → push → publish, and Incoming Changes fetches a missing commit once before its diff. **I11 (`1e9dc3c8`) wires the view's Review and Apply verbs** to the real review route and the bridge merge + apply route. **No selected Git host adapter (S3b) exists**, so host auth, branch protection and host-specific lease behaviour remain open, as do the three-way merge preview and CP6.5's fault injection. **CP6.9's incoming-changes editor view landed 2026-11-05** (`231bed48`) and reads the real snapshot/journal state. The Studio page now reads snapshot metadata and offers server-side Review; apply/resolve remain editor/bridge operations and are not simulated in the browser. **No editor has loaded the contributed view on this machine.** The exit gate is unmet. |
| CP7 — shared memory, overlap, notifications, polish | **fabric, realtime stream and review queue wired; overlap/accessibility still open** | The memory log, the rebuilt projection, the role policy, a two-server test showing an approved memory reaching another client's package (`docs/evidence/2026-10-24-wave-e-memory-persistence.md`) and the lane stream end to end with its gate (`docs/evidence/2026-10-30-cp7-realtime-stream.md`) are done. **The review queue and both notification surfaces now read and answer the real routes** (2026-11-05, `f028639a`), and a decision enqueues on the outbox (`4cbf22ee`); what is unproven is a browser driving them against a live API. Edit/archive have event shapes but no route; the overlap warnings, advisory leases and accessibility pass have no surface. |
| CP8 — end-to-end hardening and beta | **not started** | — |

**Update — 2026-11-07 (I9 code `ce570f5b`, committed; recording commit follows).** The browser front
door now reads the API end to end. **Session** reads workspace → newest open session → lanes/plan/events
and paints **Browsing the web** for active `browser_activity`. **Incoming Changes** reads other lanes'
snapshots and offers only server-side Review; apply/resolve stay editor/bridge operations. **Collaborative
Workspace** reads lanes, lane events, plan steps, presence, activity and members. **Dashboard** reads
workspace/session/lane/activity/presence/member/snapshot data; unavailable history is labelled.
**Workspace creation** creates then selects the server-minted id; repository linking is a labelled
preview confirmed from the local checkout. Browser activity is durable through migration `0020`, the
Postgres lane-event adapter, the API DTO, Mission Control and Studio. Studio is **221/221**; root
typecheck and Biome (440 files) are clean; the live stack check is **2/2** and smoke-api **55 / 0 / 15**.
**No browser has rendered these pages against a live API, no human has seen them, no real provider
browser run has been observed, and no editor-hosted e2e has run on this machine.** Devices remains a
labelled shape because no device-list/revoke route exists; invite acceptance and some onboarding remain
partial. See `docs/evidence/2026-11-07-i9-front-door.md`.

**I10 — the transport gets a caller (code `0b998770`).** The bridge client gained `git.push`/`git.fetch`,
the API client gained snapshot publish, and **Publish Snapshot to Git Remote** creates → pushes →
publishes the caller's own lane. Incoming Changes fetches a missing snapshot commit from the configured
`codehaven.gitRemote` and retries the diff; a refused fetch stays `commit_not_local`. Desktop extension
is **481 pass / 1 skip** and the real bare-remote suite is **7/7**. This is still a configured remote,
not S3b's selected host; no human has watched a publish/fetch. Evidence:
`docs/evidence/2026-11-07-i10-snapshot-transport.md`.

**I11 — the verbs run (code `1e9dc3c8`).** Rows carry lane/base/commit and attach the command they
offer. Review calls the real review route; Apply calls the bridge's three-way merge, records the result
through the real apply route, and reports a conflict as a warning. Desktop extension is **489 pass /
1 skip**. No editor has loaded the view and no human has run either verb; the handlers are exercised
through fake seams. Evidence: `docs/evidence/2026-11-07-i11-review-apply.md`.

**CP5.6 probes (code `deae062e`).** Codex live **3/3 observed**; Claude **1/2**, normal turn timed out
and is not observed. CP8.8 found no new route/auth defect but the Windows session-directory ACL
limitation remains; packaging is missing `@vscode/vsce`, `.vscodeignore`, a Marketplace credential and a
release decision; S3b is still blocked on choosing a host/auth model; no browser-use/Firecrawl harness
or email-provider key is present. Evidence: `docs/evidence/2026-11-07-cp56-live-probes.md`.

**E8.2 — the first watched run** is the slice in flight and is not a checkpoint on this ladder: it is
what makes the loop demonstrable, and the whole roadmap is waiting on it. **18 of its nineteen tasks
are done** — the launch, the producer, the seed, the durable lane-event port, the surface and the
identity group all landed, and are merged into `main` at `f51694cf`. **E.3, a person watching a run, is
the only one open, and it is manual**; nothing on the code side blocks it. Plan:
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`. State:
`progress.md` §1 and §9, `docs/evidence/2026-10-28-e8.2e-surface.md` (the runbook).

In flight on top of CP1, two pure-domain slices that sit outside this ladder:

- **Safe Parallel Change** — `docs/superpowers/plans/2026-10-20-safe-parallel-change.md`, spec
  `docs/superpowers/specs/2026-10-20-safe-parallel-change-design.md`. Coordination contracts, the
  pure coordination engine, the editor coordination presentation model, the deterministic two-lane
  integration test.
- **Memory Fabric (pure domain wave)** —
  `docs/superpowers/plans/2026-10-22-shared-memory-fabric-pure-domain.md`. Memory contracts,
  projection and replay, anchor freshness, the agent-start prompt package, MemPalace import/export.

Both are complete as pure domain. **The dependencies they were waiting on now exist** — CP2 (identity
and roles), CP3 (durable events), CP4 (index and freshness source) and CP5's adapter contract — so what
remains for each is *integration*, not construction: something in `src/` has to call them. Neither is
product progress until that happens, and the CP1 exit gate is unaffected by them.

**Status and the ordered next actions do not live here.** The table above records checkpoint state; the
record is [`progress.md`](../progress.md), the checklist is [`nextsteps.md`](../nextsteps.md), the
rules are [`AGENTS.md`](../AGENTS.md), and the pick-up point is
[`docs/handoffs/2026-10-28-e8.2-midpoint.md`](../handoffs/2026-10-28-e8.2-midpoint.md). This document is
the contract — what each checkpoint means, what its gate is, and when to stop — and it is deliberately
the slowest of the five to change.

## Global Constraints

- Preserve the upstream editor core; product behavior belongs in the extension/local bridge unless an approved ADR proves a minimal core patch is necessary.
- Keep two repositories: a VS Code-derived editor fork and a separate platform monorepo; do not turn the platform repository into a long-lived fork of all VS Code source.
- Source stays on participant machines and the user-selected Git remote; the server stores collaboration metadata only in the MVP.
- Coding agents run locally under each participant’s own installation, account, credentials, and approval controls; the cloud never executes agent commands or receives provider credentials.
- No source file is silently overwritten: use immutable snapshots, known bases, preview, three-way merge, and conflict preservation before apply.
- Treat provider integrations by demonstrated capability, not marketing label; OpenCode is the first structured adapter and Codex/Claude Code must disclose limitations.
- The local index is a disposable private cache, not a synchronization channel; context is bounded, attributable, user-inspectable, and hash-checked before use.
- Every write endpoint and realtime channel is authenticated, workspace-scoped, authorized, idempotent where retried, and covered by tenant-isolation tests.
- Use Owner, Editor, Commenter, and Viewer as the canonical roles; all role behavior must be defined in an action/resource matrix.
- Persist important state before broadcasting it; realtime is a notification and presence path, never the durable record of truth.
- Keep shared memory explicit, reviewable, anchored, and freshness-aware; never turn private transcripts into shared memory automatically.
- Use semantic, theme-aware UI tokens; support keyboard navigation, screen readers, light/dark/high-contrast themes, reduced motion, zoom, and narrow panels.
- Do not claim end-to-end encryption unless key custody makes the claim technically true and independently reviewed.
- Do not add remote agents, shared remote filesystems, CRDT co-editing, cloud embeddings, automatic transcript sharing, billing, public project discovery, custom Git hosting, or autonomous task assignment to the MVP.

## Review Focus

These are the five failure classes most likely to hurt users even if the happy path works. Each checkpoint must add the named evidence before its gate can pass.

1. **Cross-workspace authorization and revocation:** a user, socket, invite, event cursor, or snapshot from workspace A must never reveal or mutate workspace B; revocation must stop future access promptly. Covered by CP2 and CP3 authorization/realtime tests.
2. **Local source and secret leakage:** repository content, prompts, environment variables, provider credentials, invite codes, and private transcripts must not enter backend requests or logs unless explicitly shared. Covered by CP1 redaction tests, CP4 network-instrumentation tests, CP5 credential tests, and CP8 security evidence.
3. **Concurrent edits and data loss:** a failed push, stale base, dirty checkout, interrupted apply, duplicate delivery, or merge conflict must preserve both sides and provide recovery. Covered by CP6 fault-injection and bare-remote integration tests.
4. **Provider capability mismatch:** unsupported events, approvals, resume, model selection, or cancellation must be visibly unavailable rather than silently simulated. Covered by CP5 fake-protocol contract tests and the provider compatibility matrix.
5. **Degraded desktop states:** offline, reconnecting, watcher loss, index corruption, workspace trust restrictions, disk pressure, and revoked access must leave the editor usable and give the user a repair path. Covered across CP1, CP3, CP4, CP6, and CP8 E2E scenarios.

---

## 1. Product Definition

### 1.1 Working names

- **Codehaven:** current working product name in the front-end guide; not cleared for public use.
- **Co-Session IDE:** internal planning codename used by the architecture and implementation baselines.
- **Decision:** keep the codename for repositories and internal ADRs until trademark, company-name, domain, package, marketplace, and app-store checks are complete. Do not make public branding a coding dependency.

### 1.2 User outcome

Two people on supported computers can:

1. sign in and join a workspace by a constrained, expiring invite;
2. open the same session and coordinate a human-approved plan;
3. run separate local OpenCode, Codex, or Claude Code lanes in isolated worktrees;
4. see attributable status, presence, comments, and explicitly shared artifacts without seeing private transcripts by default;
5. inspect bounded local context before an agent run;
6. publish an immutable Git snapshot for review;
7. fetch, preview, apply, or manually resolve incoming changes without losing either side; and
8. recover from disconnects, retries, provider failure, and interrupted Git operations.

The normal editor remains useful when collaboration is offline. “Shared” means deliberately published and reviewable, not keystroke-level mirroring.

### 1.3 MVP success criteria

The first pilot is successful only when the end-to-end loop works with real users, real local checkouts, one tested Git host, and deterministic fake agents in CI. The backend must not receive repository source by default. The MVP is not complete when screens exist; it is complete when the exit evidence in CP8 proves the loop, privacy boundary, recovery behavior, and supported distribution.

### 1.4 Explicit non-goals

The roadmap intentionally excludes:

- server-hosted agents or shared provider keys;
- a cloud code filesystem, automatic source upload, or cloud-first indexing;
- full transcript synchronization or hidden transcript pooling;
- CRDT/co-editing or same-file keystroke mirroring;
- universal Git-host, language, agent, OS, or extension compatibility;
- automatic cross-lane task decomposition or autonomous merging;
- chat-first product chrome, global agent marketplace, animated agent avatars, or elaborate dashboards;
- billing, public project discovery, custom Git hosting, and full browser/remote IDE support.

## 2. Canonical Architecture and Repository Boundaries

### 2.1 Runtime topology

```text
Participant desktop A                         Participant desktop B
┌──────────────────────────────┐             ┌──────────────────────────────┐
│ VS Code-derived editor       │             │ VS Code-derived editor       │
│ First-party collaboration   │             │ First-party collaboration   │
│ extension                    │             │ extension                    │
│ Local agent bridge           │             │ Local agent bridge           │
│ Local SQLite index           │             │ Local SQLite index           │
│ Session Git worktree         │             │ Session Git worktree         │
└──────────────┬───────────────┘             └──────────────┬───────────────┘
               │ HTTPS + authenticated realtime; metadata only │
               └──────────────────┬────────────────────────────┘
                                  ▼
                 Collaboration platform modular monolith
                 ┌─────────────────────────────────────────┐
                 │ Auth / workspace / invite / session      │
                 │ plan / memory / activity / Git metadata  │
                 │ authorization / audit / notifications    │
                 └──────────────┬───────────────┬───────────┘
                                ▼               ▼
                         PostgreSQL       Realtime channels
                                  ▲
                                  │ Git refs and blobs
                                  ▼
                         User-selected Git host
```

### 2.2 State authority

| State | Authority | What the backend may receive |
|---|---|---|
| Team/workspace/session/plan/comment/memory coordination | PostgreSQL | Typed, minimal, workspace-scoped records |
| Source history and snapshot contents | Local Git and selected Git host | Ref/commit/tree metadata and explicit user-approved Git operations; no ordinary source blobs through the API |
| Search/index data | Participant’s local SQLite cache | Nothing by default |
| Agent credentials, shell output, private transcript | Participant machine/provider storage | Nothing by default |
| Presence, active file, transient agent state | Authenticated ephemeral channel with TTL | Minimal status metadata only |
| Durable activity | PostgreSQL append-only event log + outbox | Minimal, redacted event payloads |

### 2.3 Repositories and target layout

The current `vscode/` checkout is the editor-side starting point. It must remain separate from the future platform repository.

```text
co-session-editor/                         # VS Code fork, close to upstream
  extensions/co-session/                    # bundled first-party extension artifact or source link
  docs/                                     # fork patch inventory and distribution notes

co-session-platform/                       # separate pnpm TypeScript monorepo
  apps/
    desktop-extension/                     # commands, views, webviews, settings, status
    local-agent-bridge/                     # process/PTY, Git, keychain, local IPC
    api/                                    # HTTP/WebSocket entrypoints and composition root
  packages/
    contracts/                              # runtime schemas, IDs, events, errors
    auth-client/                            # desktop auth/session token client
    collaboration-domain/                  # workspace/session/plan/memory/comment rules
    git-sync/                               # host adapter, snapshots, merge/apply orchestration
    index-core/                             # scanner, parsers, SQLite, retrieval
    agent-core/                             # adapter contract and capability model
    agent-opencode/                         # OpenCode adapter
    agent-codex/                            # Codex adapter
    agent-claude-code/                      # Claude Code adapter
    context-core/                           # context assembly, freshness, redaction, budgets
    db/                                     # migrations, repositories, fixtures
  tests/
    integration/                            # DB, realtime, Git, bridge, fake agents
    e2e/                                     # two desktop clients plus backend and remote
  docs/
    architecture/                           # ADRs, threat model, provider matrix
```

### 2.4 Architecture decisions that are locked for the roadmap

1. **Modular monolith first.** Start with one TypeScript/Node API and one PostgreSQL database. Add Redis, brokers, microservices, object storage, or Kubernetes only after measured requirements justify them.
2. **Managed platform is an implementation candidate, not the domain boundary.** Prototype Supabase for auth, Postgres, and realtime, but keep business rules, schemas, and authorization decisions in versioned application modules and migrations so the provider can be replaced.
3. **Extension-first product behavior.** Use native workbench APIs for activity bar, tree views, commands, status bar, workspace services, and trust checks. Use a small React webview only for rich Mission Control or diff-adjacent surfaces.
4. **Git is the source movement mechanism.** Use per-lane/session worktrees, immutable snapshot records, isolated refs, ancestry checks, and three-way merge previews. Never auto-apply into a dirty default branch.
5. **Capability manifests over provider equivalence.** Every adapter reports supported detection, start, events, send, stop, resume, approval, hooks, model selection, and transcript behavior.
6. **Lexical/symbolic local retrieval first.** Use ignore-aware scanning, SQLite FTS5, bounded excerpts, Tree-sitter where useful, and a benchmark before considering embeddings.

## 3. Roadmap at a Glance

| Checkpoint | Development outcome | Primary dependency | Release artifact | Exit signal |
|---|---|---|---|---|
| CP0 | Product boundary, distribution, host, privacy, and repository decisions proven | None | Decision record, spikes, clickable workflow, threat/data-flow baseline | Product owner accepts scope and technical spikes pass |
| CP1 | Buildable platform seams and safe local extension shell | CP0 | Platform monorepo skeleton, contracts, extension shell, bridge handshake, CI | Contract, bridge, and no-process-without-action tests pass |
| CP2 | Secure identity, workspace, invite, and role workflow | CP1 | Authenticated workspace membership lifecycle | Role matrix, revocation, invite, and tenant-isolation tests pass |
| CP3 | Shared session control plane with replayable realtime | CP2 | Session, lanes, plan, comments, activity, presence | Two clients recover state after delay, duplication, reorder, and reconnect |
| CP4 | Private local index and inspectable context assembly | CP1 + CP3 UI seams | SQLite index, retrieval, context preview, redaction | Instrumentation proves source does not enter backend traffic by default |
| CP5 | Local agent bridge with honest OpenCode/Codex/Claude capabilities | CP1 + CP3 UI seams | Common adapter contract, fake adapter, first-party adapters | Launch/status/approval/stop behavior is correct or visibly unavailable |
| CP6 | Safe Git worktrees, snapshots, review, apply, and conflict recovery | CP2 + CP3 + bridge | One tested Git-host snapshot flow | Fault injection preserves work and no-overwrite E2E passes |
| CP7 | Shared memory, overlap warnings, notifications, and UX polish | CP3 + CP4 + CP5 + CP6 | Collaboration polish release candidate | Usability test shows warnings are understood as advisory and actionable |
| CP8 | Beta-ready distribution, security, reliability, and operations | CP0–CP7 | Signed beta, support matrix, privacy/retention docs, pilot evidence | Critical E2E, security, recovery, and release gates pass |

### 3.1 Dependency graph

```text
CP0 → CP1 → CP2 → CP3 ─────┬────→ CP6 → CP7 → CP8
                            │       ▲
                            ├→ CP4 ─┤
                            └→ CP5 ─┘
```

CP4 and CP5 may proceed in parallel after CP1 and the relevant CP3 UI/contracts are stable. CP6 may prototype its local Git layer earlier, but its end-to-end checkpoint cannot pass until identity, session metadata, and local bridge seams are available.

## 4. Delivery Operating Model

### 4.1 Checkpoint rules

- Work on one checkpoint at a time unless the dependency graph explicitly permits parallel workstreams.
- Each checkpoint has a written scope, named artifacts, a test plan, an evidence bundle, an exit gate, and a rollback or stop condition.
- A passing build is not sufficient. The user-visible workflow, security boundary, recovery path, and documentation must also be demonstrated.
- Record a new ADR whenever an architecture decision changes. Update the provider compatibility matrix and data-flow documentation with implementation changes.
- Keep all feature work behind the narrowest module/interface that owns its invariant. Do not add cross-layer imports to make a demo pass.
- Use fake providers and deterministic fixtures in ordinary CI. Real CLIs, paid models, and real Git hosts are opt-in smoke tests.
- Every user-visible asynchronous action has idle, in-progress, success, recoverable failure, and retry/repair states.

### 4.2 Definition of Ready

A task may enter a checkpoint only when:

- its owning module and interface are named;
- its input/output data contract is versioned or explicitly marked as a spike;
- the user-visible behavior and non-goals are stated;
- the test seam and fixture strategy are known;
- privacy, authorization, and failure behavior are described; and
- no unresolved decision can change the scope of the checkpoint.

### 4.3 Definition of Done

A task is done only when:

- the smallest meaningful unit/integration/E2E test exists and passes;
- validation happens at trust boundaries, not only in UI controls;
- logs and telemetry contain IDs, timings, counts, and result codes only;
- the relevant accessibility and degraded states are handled;
- documentation, ADRs, compatibility tables, and phase checkboxes are updated;
- the diff has been reviewed for secrets, source uploads, unsafe process execution, authorization gaps, and accidental module coupling; and
- the exact commands and results are recorded in the checkpoint evidence bundle.

### 4.4 Standard verification commands

The platform repository must establish these stable commands during CP1 and use them at every later checkpoint:

```text
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

The editor fork must preserve its existing checks and add extension smoke coverage without replacing upstream validation. The current checkout exposes, among others:

```text
npm run compile
npm run typecheck-client
npm run test-node
npm run test-browser-no-install
npm run test-extension
npm run smoketest-no-compile
npm run hygiene
```

Only commands actually run may be reported as passing.

## 5. Checkpoint 0 — Product Boundary, Spikes, and Repository Setup

**Outcome:** The team has made the irreversible product decisions that would otherwise create rework, and a small prototype proves the editor distribution, local process boundary, and Git source boundary.

**Dependency:** None.

**Suggested owner:** Product/technical lead with one editor engineer, one platform engineer, and one security reviewer.

### Scope and tasks

#### CP0.1 — Lock the product boundary

**Artifacts:** `co-session-platform/docs/architecture/product-boundary.md`, `co-session-platform/docs/architecture/data-flow.md`, `co-session-platform/docs/architecture/mvp-exclusions.md`.

- [ ] Record the user outcome, MVP success criteria, non-goals, canonical vocabulary, and the four-role action matrix.
- [ ] Reconcile “project” in the backend blueprint with “workspace” in the architecture and UI documents; use `workspace` in new product-facing contracts.
- [ ] Record the name decision: Codehaven and Co-Session IDE remain working names pending clearance.
- [ ] Draw the source/metadata/transcript/credential data-flow map and mark every trust boundary.
- [ ] Define what “shared,” “published,” “reviewed,” “applied,” “merged,” “private,” and “stale” mean in the product copy and events.
- [ ] Write the explicit MVP exclusions so future requests cannot silently expand the first release.

**Check:** Product owner signs the boundary document and rejects no-goal ambiguity. Any unresolved choice that changes the MVP becomes a named decision gate rather than an implicit assumption.

#### CP0.2 — Decide distribution and support matrix

**Artifacts:** `co-session-editor/docs/fork-patch-inventory.md`, `co-session-platform/docs/compatibility/editor-os-git-matrix.md`, `co-session-platform/docs/adr/0001-editor-distribution.md`.

- [ ] Prototype both a bundled branded VS Code-derived build and an extension-first compatible editor path.
- [ ] Verify that the selected distribution can bundle/update the first-party extension and access the required workspace, process, terminal, and trust APIs.
- [ ] Choose the initial OS set and one Git host only after the prototype; record unsupported OSes/hosts explicitly.
- [ ] Identify the upstream commit/version to pin and the minimum fork patch set.
- [ ] Define the upstream merge cadence, patch ownership, code-signing responsibility, auto-update strategy, and rollback path.

**Check:** A clean editor build installs and activates the extension on each selected OS target; the patch inventory has no unexplained core changes.

#### CP0.3 — Prove the local execution boundary

**Artifacts:** `co-session-platform/apps/local-agent-bridge/spikes/process-boundary/`, `co-session-platform/docs/architecture/local-execution-spike.md`.

- [ ] Launch one harmless, user-approved local process through an argument-array API with a validated workspace cwd.
- [ ] Prove that shell interpolation is not used and that an untrusted local client cannot issue bridge commands.
- [ ] Show the command, executable, cwd, and approval state before launch.
- [ ] Verify that workspace trust and no-workspace states prevent process launch until the user explicitly acts.
- [ ] Capture OS-specific process stop behavior and known limitations.

**Check:** The spike demonstrates allowed launch, rejected cwd/path, rejected unauthorized IPC client, cancellation, and shutdown without requiring a real agent or paid model.

#### CP0.4 — Prove Git-only source movement

**Artifacts:** `co-session-platform/apps/local-agent-bridge/spikes/git-source-boundary/`, `co-session-platform/docs/architecture/git-host-spike.md`.

- [ ] Create an isolated session ref/worktree from a known base commit.
- [ ] Push and fetch the ref with the candidate Git host and intended user credential flow.
- [ ] Confirm the application backend receives only identifiers and metadata in the prototype path.
- [ ] Test rejected credentials, stale ref/lease, branch protection, and remote permission failure without deleting the local snapshot.
- [ ] Record the exact host behavior, ref naming, cleanup, and support limitations.

**Check:** A temporary repository completes a clean push/fetch round trip and every failure leaves the local work recoverable.

#### CP0.5 — Produce a clickable workflow prototype

**Artifacts:** `co-session-platform/docs/product/clickable-workflow-prototype.md` plus the prototype artifact.

- [ ] Walk through welcome → invite → session → plan/lane → context preview → snapshot review → clean apply → conflict resolution.
- [ ] Include offline, approval-waiting, access-revoked, stale-context, and conflict states.
- [ ] Use precise verbs: `Start agent`, `Share snapshot`, `Review changes`, `Apply changes`, `Resolve conflict`, `Commit merge`.
- [ ] Demonstrate that the editor remains the primary work surface and that private transcript sharing is never implied.

**Check:** At least one developer and one product reviewer can identify the next action in every state without being told internal service concepts.

### CP0 evidence bundle

- Signed product boundary and MVP exclusions.
- Data-flow and threat-boundary diagrams.
- Editor/OS/Git support matrix and fork patch inventory.
- Local process spike report.
- Git source-boundary spike report.
- Clickable workflow prototype and review notes.
- ADRs for editor distribution, local-first privacy, Git snapshot synchronization, modular monolith, agent adapter capabilities, local index strategy, and first Git host.

### CP0 exit gate

- [ ] Product owner accepts the boundary, MVP exclusions, role matrix, data-flow diagram, public-name gate, and support matrix.
- [ ] The selected editor distribution activates the first-party extension and exposes the required local process APIs.
- [ ] Git pushes/fetches an isolated session ref without sending repository blobs through the application backend.
- [ ] No team begins CP1 with an unresolved decision that could invalidate the repository split or source/privacy boundary.

### CP0 stop conditions

Stop and return to decision work if the selected editor cannot support the extension/bridge workflow without broad core patches, the Git host cannot safely support isolated refs, or the proposed product requires cloud source storage to provide the core user outcome.

## 6. Checkpoint 1 — Platform Skeleton and Local Extension Shell

**Outcome:** The platform can build, validate contracts, activate a safe extension shell, and connect to a restricted local bridge before any product state is implemented.

**Dependencies:** CP0 repository and distribution decisions.

**Target repository:** `co-session-platform/`.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Workspace tooling | `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.*`, `.prettierrc*`, CI workflow | Reproducible install, lint, format, typecheck, test, build |
| Runtime contracts | `packages/contracts/src/ids.ts`, `schemas.ts`, `events.ts`, `errors.ts`, `capabilities.ts`, `index.ts` | Versioned runtime validation for all cross-process/network payloads |
| Domain seam | `packages/collaboration-domain/src/ports/*` | Interfaces only; no route-specific persistence |
| Desktop extension | `apps/desktop-extension/src/extension.ts`, `commands/*`, `views/*`, `bridge-client/*` | Activation, workspace/trust detection, Mission Control shell, status, safe message routing |
| Local bridge | `apps/local-agent-bridge/src/server.ts`, `ipc/*`, `process/*`, `security/*` | Authenticated local IPC and approved workspace-bound process boundary |
| Observability | `packages/contracts/src/logging.ts`, `packages/*/src/**/redaction.ts` | Structured redacted logs and shared redaction tests |
| Tests | `tests/unit/contracts/*`, `tests/integration/bridge/*`, `tests/e2e/extension-shell/*` | Boundary and user-state verification |

### CP1.1 — Establish the platform toolchain

- [ ] Create the pnpm workspace and package boundaries above; keep the editor fork out of the workspace.
- [ ] Add the stable commands `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build`.
- [ ] Configure CI for deterministic unit tests, schema checks, package builds, and artifact retention.
- [ ] Add root `AGENTS.md` linking the architecture blueprint, threat model, testing commands, no-secret rules, and current checkpoint.
- [ ] Add dependency/update policy, ownership/CODEOWNERS, security reporting, and versioning rules.

**Check:** A clean checkout installs and runs every command, and CI rejects format, type, contract, or secret-redaction regressions.

### CP1.2 — Define versioned contracts

- [ ] Implement runtime-validated identifiers for users, devices, workspaces, sessions, lanes, plan steps, events, snapshots, and errors.
- [ ] Add schemas for roles, lifecycle states, event envelopes, agent capability manifests, index hits, context manifests, and snapshot metadata.
- [ ] Include `schemaVersion`, `eventId`, workspace/session scope, actor, timestamp, and idempotency key where the contract requires them.
- [ ] Reject malformed IDs, unknown event versions, illegal role/state values, invalid relative paths, and oversized payloads.
- [ ] Keep API DTOs separate from database models and export only the narrow interfaces that later modules consume.

**Check:** Unit tests prove malformed and oversized inputs fail closed and a valid fixture round-trips through extension, bridge, and API contract packages.

### CP1.3 — Implement the extension shell

- [ ] Add extension activation, workspace detection, workspace trust detection, Mission Control entry point, status bar, sign-in placeholder, and empty/offline states.
- [ ] Use native activity-bar/tree/status APIs first; reserve a webview for surfaces that genuinely need rich layout.
- [ ] Map semantic UI states to VS Code theme tokens and Codicons; do not hard-code dark-only colors.
- [ ] Ensure no process, Git command, or network mutation begins during activation or merely by opening a workspace.
- [ ] Add extension smoke tests for empty window, normal workspace, multi-root workspace, untrusted workspace, and offline startup.

**Check:** The editor opens in every supported shell state, remains usable as a normal IDE, and requires an explicit action before local execution.

### CP1.4 — Implement the local bridge handshake

- [ ] Define an authenticated local IPC handshake between extension and bridge with version negotiation and workspace binding.
- [ ] Validate every inbound message against the contracts package and reject unknown commands by default.
- [ ] Bind process/Git commands to an approved workspace/cwd and an explicit user action.
- [ ] Add safe shutdown, reconnect, bridge version mismatch, and unauthorized local-client behavior.
- [ ] Add structured logs with redaction tests proving prompts, source snippets, environment variables, tokens, and credentials never appear.

**Check:** Integration tests cover valid handshake, version mismatch, unauthorized client, invalid workspace, malformed command, cancellation, and restart.

### CP1.5 — Create the fork integration seam

- [ ] Pin the selected editor API/build version in the platform compatibility matrix.
- [ ] Add CI that installs the first-party extension artifact into the selected fork build.
- [ ] Record the fork patch inventory and keep product behavior outside core files unless CP0/ADR approval says otherwise.
- [ ] Run the narrow editor checks first, then the selected compile/smoke checks from the current fork’s `package.json` scripts.

**Check:** CI produces a reproducible extension artifact and a smoke-tested editor build without requiring platform source inside the fork repository.

### CP1 exit gate

- [ ] Contracts reject malformed IDs, roles, paths, event versions, and oversized payloads.
- [ ] Extension ↔ bridge handshake succeeds only for an authenticated, workspace-bound client.
- [ ] An unauthorized local client cannot issue process or Git commands.
- [ ] Empty, normal, multi-root, untrusted, and offline editor states remain usable.
- [ ] Redaction tests and CI artifacts show no source, prompts, credentials, or tokens in logs.

### CP1 stop conditions

Stop if the repository split collapses, a bridge command can execute without explicit user action, a malformed network/IPC payload reaches a handler, or the editor shell requires a custom replacement for a native workbench surface without a documented reason.

## 7. Checkpoint 2 — Identity, Workspace, Invitations, and Authorization

**Outcome:** Secure membership is the first complete backend workflow, including invite acceptance, role enforcement, revocation, auditability, and tenant isolation.

**Dependencies:** CP1 contracts, API composition seam, and desktop auth placeholder.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Database | `packages/db/migrations/*`, `packages/db/src/schema/*`, `packages/db/src/repositories/*` | Versioned PostgreSQL schema, constraints, repositories, fixtures |
| Identity/access | `packages/collaboration-domain/src/identity/*`, `auth-client/src/*` | Session refresh/revocation, devices, roles, authorization decisions |
| Workspace | `packages/collaboration-domain/src/workspace/*` | Workspace creation, repository identity metadata, policies |
| Invitations | `packages/collaboration-domain/src/invitations/*` | Hash-only, expiring, revocable, scoped invite lifecycle |
| API | `apps/api/src/routes/auth/*`, `workspace/*`, `invites/*`, `middleware/*` | Versioned endpoints, uniform errors, rate limits, scope checks |
| Audit | `packages/collaboration-domain/src/audit/*` | Security-sensitive append-only events and redacted exports |
| Tests | `tests/unit/access/*`, `tests/integration/identity/*`, `tests/e2e/invites/*` | Action matrix, lifecycle, revocation, isolation |

### CP2.1 — Create the durable identity/workspace schema

- [ ] Add migrations for users, devices, workspaces, memberships, repository links, invitations, and audit events.
- [ ] Use UUID/ULID identifiers, UTC timestamps, foreign keys, uniqueness constraints, active/removal timestamps, and explicit schema versions.
- [ ] Include `workspace_id` on every workspace-owned table so authorization scope is direct and testable.
- [ ] Store repository identity metadata without uploading source; require user confirmation of local remote/HEAD identity.
- [ ] Define retention/deletion behavior for invitations, audit events, removed members, and deleted workspaces before adding production data.

**Check:** Migrations apply to an empty database and a disposable test database; invalid foreign keys, duplicate memberships, and cross-workspace references fail.

### CP2.2 — Implement authentication and device sessions

- [ ] Implement short-lived access tokens with refresh/revocation and device sign-out through the selected auth provider abstraction.
- [ ] Keep provider/database service secrets out of the desktop client and workspace settings.
- [ ] Add authenticated API middleware that produces a uniform error envelope without leaking resource existence across scopes.
- [ ] Add client handling for signed out, expired, revoked, offline, and re-authentication-required states.

**Check:** Integration tests cover sign-in, refresh, device revocation, expired token, invalid token, and sign-out from one device without exposing another device’s session.

### CP2.3 — Implement the role/action matrix

- [ ] Define `authorize(actor, action, resource)` as the domain seam and make it fail closed.
- [ ] Implement Owner, Editor, Commenter, and Viewer permissions for workspace, invite, member, session, plan, comment, memory, activity, and snapshot operations.
- [ ] Enforce the same decision in API handlers and database policies; hidden UI controls are not authorization.
- [ ] Add immediate membership revocation checks to all REST and realtime subscription paths.

**Check:** Table-driven tests attempt every operation under every role, including removed members and cross-workspace IDs; only the action matrix’s allowed outcomes succeed.

### CP2.4 — Implement secure invitations

- [ ] Generate high-entropy invite tokens, store only cryptographic hashes, return the raw token/link once, and prevent it from entering logs or analytics.
- [ ] Scope each invite to one workspace and maximum role, with expiry, optional use limit, revoke state, and atomic acceptance.
- [ ] Require authentication and display workspace/repository identity, inviter, role, and expiry before acceptance.
- [ ] Rate-limit creation and acceptance; use uniform failure responses for invalid, expired, revoked, and exhausted invites.
- [ ] Add owner revoke/regenerate and member removal flows with confirmation and audit events.

**Check:** E2E creates, accepts, reuses, expires, revokes, and rate-limits an invite; raw invite material appears only in the one-time response fixture and never in logs.

### CP2.5 — Add repository identity confirmation

- [x] Read local Git remote/HEAD metadata through the bridge and show the proposed workspace repository identity before linking. — `git.identity` (`apps/local-agent-bridge/src/commands/git.ts`) returns a proposal from `git config` + `rev-parse` only; `proposeRepositoryIdentity` in `packages/contracts/src/repository.ts` classifies it into one of six states, each of which is the person's next action.
- [x] Compare normalized metadata, allow explicit confirmation, and handle no remote, multiple remotes, changed remote, and detached HEAD states. — `canonicalizeRemoteUrl` is the single notion of "the same repository" (scp / https / ssh collapse; credentials cannot survive it). `POST /v1/workspaces/:id/repository` requires `workspace.update`, refuses a changed identity with `409 conflict` unless the caller sets `replace`, and records who confirmed what at which commit.
- [x] Never upload repository contents for identity confirmation. — the bridge reads configuration and HEAD only; no packfile is opened and no fetch is performed.

**Check:** Fixtures prove matching, mismatch, no-remote, and changed-remote behavior and show a user-readable next action. — `packages/contracts/test/repository.test.ts` (19), `apps/local-agent-bridge/test/git-identity.test.ts` (9, real repositories), `apps/api/test/repository-identity.test.ts` (12), and two live-Postgres tests. Not yet shown in an editor surface: the extension exposes `gitIdentity` on the bridge client but no command renders it.

### CP2 exit gate

- [x] Owner creates a workspace and a constrained expiring invite.
- [x] A second authenticated user previews and accepts the invite, receives the correct role, and can perform only permitted actions.
- [x] Reuse, expiry, revocation, and brute-force attempts are rejected safely.
- [x] Cross-workspace IDs do not reveal existence or data.
- [x] Revoked members lose future API access immediately: the next request is refused, and `POST /v1/realtime/ticket` re-reads live membership at mint time and refuses a removed member and a user-scoped session (`apps/api/test/realtime.test.ts`: "a member who was removed, or never was one, is refused at mint time", "a user-scoped session is refused a ticket").
- [x] Audit events cover membership, invite, role, and security-sensitive changes without raw secrets.

**Evidence:** `docs/evidence/2026-10-24-cp2-exit-gate.md` — one command per criterion with the result it
produced, the tests that carry each claim, the five stop conditions checked, and the two things the
bundle explicitly does not prove (the CI job has never run; the direct RLS script drives `psql`, which
the development machine does not have).

> **Amended 2026-10-24 — `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`.**
> The gate previously required that a revoked member "cannot continue receiving authorized realtime
> data after the configured short refresh boundary". That clause needs a live channel to assert
> against, and no channel exists: `POST /v1/realtime/ticket` mints a ticket and nothing consumes it.
> Building a throwaway transport to satisfy CP2, then replacing it at CP3.4, would produce a gate that
> certifies code scheduled for deletion.
>
> The criterion is split. The half CP2 can prove — the ticket is minted only against live membership,
> carries no role, and expires in two minutes — stays above. The half that needs a transport moves to
> CP3.4 and to CP3's exit gate, where it is stated verbatim. It is deferred, not dropped, and the
> CP2 exit decision must name this amendment.
>
> The risk window is bounded by construction rather than by policy: nothing can leak through a channel
> that does not exist. The exposure begins at CP3.4, which is the checkpoint that closes it.

### CP2 stop conditions

Stop if any route relies on UI-only authorization, invite tokens are stored/logged raw, a removed member can read new workspace data, or repository identity requires uploading source.

## 8. Checkpoint 3 — Session, Plan, Lanes, Activity, and Realtime

**Outcome:** Two authorized users can coordinate a session through a durable shared control plane without sharing source or private agent transcripts.

**Dependencies:** CP2 identity, workspace, and authorization workflow.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Session domain | `packages/collaboration-domain/src/session/*` | Session lifecycle, participants, base commit, lane membership |
| Planning domain | `packages/collaboration-domain/src/planning/*` | Goal, steps, owners, status, dependencies, optimistic versions |
| Activity | `packages/collaboration-domain/src/activity/*`, `packages/db/src/outbox/*` | Append-only ordered events, idempotency, transactional outbox |
| Presence | `packages/collaboration-domain/src/presence/*`, `apps/api/src/realtime/*` | TTL presence and active-file hints, never durable correctness |
| Comments | `packages/collaboration-domain/src/comments/*` | Explicit comments with versioned path/plan/activity anchors |
| Client state | `apps/desktop-extension/src/session/*`, `views/mission-control/*` | Cursors, replay, deduplication, reconnect, Mission Control state |
| Tests | `tests/unit/session/*`, `tests/integration/realtime/*`, `tests/e2e/collaboration/*` | Concurrency, replay, reconnect, two-client behavior |

### CP3.1 — Implement session lifecycle

- [ ] Add session records with workspace scope, goal, lifecycle (`draft → active → review → completed/archived`), base commit, policy, creator, and timestamps.
- [ ] Add participant and lane records with human owner, local agent status, private/shared flags, worktree label, and last heartbeat.
- [ ] Enforce session membership cannot exceed workspace permissions and cannot survive workspace revocation.
- [ ] Keep session base commit as metadata; do not upload source or diffs.

**Check:** Unit and integration tests cover create, join, leave, pause/complete/archive, duplicate requests, missing workspace, and revoked membership.

### CP3.2 — Implement shared goal and plan

- [ ] Add versioned plan steps with owner, status, dependencies, relevant paths/symbols, notes, and audit history.
- [ ] Implement optimistic concurrency with explicit version conflict responses; never last-write-wins for shared plan edits.
- [ ] Keep task completion human-controlled; an agent status of “done” cannot silently mark a plan step complete.
- [ ] Add assignment/reassignment as explicit human actions and preserve the history of changes.

**Check:** Concurrent edits return a conflict with canonical state and a retry path; dependency cycles, illegal state transitions, and unauthorized assignments fail validation.

### CP3.3 — Implement durable activity and replay

- [ ] Define the durable envelope `{eventId, workspaceId, sessionId?, sequence, type, schemaVersion, actorId, occurredAt, payload}`.
- [ ] Persist important state and the corresponding event in one transaction where possible; publish only after commit through an outbox.
- [ ] Make event ingestion idempotent by stable event ID/idempotency key and cap batch and payload sizes.
- [ ] Add cursor-based replay after a client reports a gap or reconnects.

**Check:** Integration tests inject duplicate, delayed, reordered, missing, and retried events; the client returns to canonical state without logical duplication.

### CP3.4 — Implement realtime presence and comments

- [ ] Add private workspace/session channels with subscription and publish authorization.
- [ ] Add expiring presence and active-file hints; they may be dropped and must not be required for correctness.
- [ ] Add comments anchored to plan items, activity, and versioned paths/diffs; preserve anchor state when the underlying path changes.
- [ ] Do not broadcast prompts, full task descriptions, diffs, source, or private transcripts when identifiers and refetch are sufficient.
- [ ] **Carried from CP2** (ADR-0003): a member removed while connected stops receiving authorized realtime data within the configured short refresh boundary — the socket is reauthorized or closed, not merely left to expire.

**Check:** Presence expires without a durable ghost member; comments respect role and anchor permissions; revoked sockets stop receiving authorized data after reauthorization.

### CP3.5 — Build Mission Control and collaboration navigation

- [ ] Add the collaboration activity-bar entry, sidebar, participant list, lanes, session navigation, plan, activity, comments, and “needs attention” filters.
- [ ] Keep the editor central and allow panels to collapse, move, or become an editor tab at narrow widths.
- [ ] Show participant, lane, agent, workspace/session, and connection identity clearly; never display private transcripts by default.
- [ ] Use server-confirmed state for plans, invites, permissions, and comments; use optimistic UI only where rollback is unambiguous.
- [ ] Add loading, empty, error, offline, reconnecting, and access-revoked states.

**Check:** Two desktop clients see shared goal/plan/comment/activity changes, reconnect with replay, and leave viewers unable to mutate state.

### CP3 exit gate

- [ ] Two clients create/join one session, see participants and lanes, edit a shared plan with conflict detection, and comment.
- [ ] Durable events replay after disconnect and repair duplicate, reorder, delay, and sequence-gap scenarios.
- [ ] Presence is ephemeral and distinct from durable activity.
- [ ] Mission Control explains the next action and does not expose private agent transcript or source content.
- [ ] Viewers/commenters/editors/owners see and can perform only their permitted operations.
- [ ] **Carried from CP2** (ADR-0003): a member removed while connected stops receiving authorized realtime data within the configured short refresh boundary.

### CP3 stop conditions

Stop if realtime is treated as the database of record, a sequence gap cannot be repaired, shared plan edits silently clobber each other, or a collaboration screen requires exposing private transcript/source content to function.

## 9. Checkpoint 4 — Local Code Index and Context Assembly

**Outcome:** A participant can search the local repository and inspect the exact bounded context selected for a local agent without sending repository source to the backend by default.

**Dependencies:** CP1 contracts/bridge; CP3 session goal/plan and Mission Control/context surface seams.

**Parallelization:** May run in parallel with CP5 after its interfaces are stable.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Index contract | `packages/index-core/src/repository-index.ts` | `RepositoryIndex` interface and status/result types |
| Scanner | `packages/index-core/src/scanner/*`, `ignore-policy.ts`, `workspace-identity.ts` | Safe file discovery, exclusions, path boundaries |
| SQLite store | `packages/index-core/src/store/*`, `migrations/*` | Schema/versioning, FTS5, files, symbols, jobs |
| Parsers | `packages/index-core/src/parsers/*` | Tree-sitter selected-language adapter and lexical fallback |
| Retrieval | `packages/index-core/src/search/*` | Exact path/name, FTS, symbol/path scope, bounded excerpts, explanations |
| Context | `packages/context-core/src/*` | Instructions, plan, memory, index hits, budgets, stale hashes, redaction |
| Desktop UI | `apps/desktop-extension/src/views/context-preview/*` | Inspect/remove included context and explain selection |
| Tests | `tests/unit/index/*`, `tests/integration/index/*`, `tests/e2e/privacy/*`, `tests/performance/index/*` | Security, correctness, rebuild, performance, network boundary |

### CP4.1 — Establish the safe repository index

- [ ] Implement `RepositoryIndex.open(workspace)`, `update(changes)`, `search(query)`, `getSymbol(id)`, `status()`, and `close()` behind the small interface from the architecture blueprint.
- [ ] Resolve repository root and current HEAD; use relative normalized paths and a canonical workspace identity.
- [ ] Honor `.gitignore`, `.ignore`, editor watcher exclusions, product exclusions, size/binary limits, and secret-path exclusions.
- [ ] Reject traversal, outside-root symlink/junction, case-normalization, and malformed path attempts.
- [ ] Store schema/index/parser versions so upgrades can trigger controlled rebuilds; keep the SQLite cache outside the repository.

**Check:** Temporary repository fixtures prove inclusion/exclusion, traversal rejection, symlink boundary, binary/large-file limits, and delete/rebuild behavior.

### CP4.2 — Add incremental scanning and watcher reconciliation

- [ ] Use VS Code workspace file APIs/watchers where possible, with a full scan only on first use, watcher loss, detected corruption, or explicit rebuild.
- [ ] Debounce updates and handle create/modify/rename/delete, Git branch/HEAD changes, missed watcher events, and cancellation.
- [ ] Reconcile watcher hints with file hashes and Git state; never treat a watcher event stream as a transaction log.
- [ ] Add status UI for scanning, up-to-date, stale, rebuilding, failed, and deleted index states.

**Check:** Integration fixtures intentionally drop watcher events and verify hash/Git reconciliation restores correct search results.

### CP4.3 — Add lexical and symbolic retrieval

- [ ] Store file identity, path, content hash, language, size, Git state, text/chunks, symbols, and reliable edges in SQLite.
- [ ] Implement FTS5 retrieval plus exact path/name ranking, symbol/path scope, and recent session file signals.
- [ ] Add Tree-sitter for a deliberately chosen priority-language set; preserve lexical fallback for unsupported or parse-error files.
- [ ] Return bounded excerpts with path, line range, revision/hash, reason, and a stable local hit identifier.
- [ ] Keep embeddings out of this checkpoint; add them only after a benchmark documents a measurable retrieval gap.

**Check:** Deterministic fixtures verify ranking, symbol extraction, parse-error fallback, path scope, result bounds, and explainable reasons.

### CP4.4 — Build inspectable context assembly

- [ ] Assemble user prompt, session goal/plan, repository instruction files, approved shared memory, current lane state, and bounded local index hits.
- [ ] Apply token/byte budgets, likely-secret detection/redaction, ignore rules, stale-hash checks, and explicit include/exclude decisions.
- [ ] Record a local context manifest containing included file hashes, ranges, source category, reason, and memory IDs; do not store raw source in cloud records.
- [ ] Build a context preview showing included paths/ranges, instruction/memory/index source, stale warnings, excluded content, approximate size, and remove controls.
- [ ] Expose “Explain selection” for debugging without exposing embeddings or internal ranking details to ordinary users.

**Check:** Network instrumentation proves source excerpts remain local by default; an excluded, ignored, stale, or likely-secret file is absent from agent input unless explicitly and safely re-included.

### CP4.5 — Establish the retrieval performance baseline

- [ ] Create small, medium, large, and pathological fixture repositories.
- [ ] Measure first scan time, incremental edit time, query latency, memory use, SQLite size, rebuild time, and cancellation latency.
- [ ] Store baseline results and thresholds before optimization; do not optimize based on intuition.

**Check:** CI or a repeatable local benchmark records baseline metrics and identifies any threshold that would block beta.

### CP4 exit gate

- [ ] Indexing is private, rebuildable, ignore-aware, path-safe, and resilient to watcher loss.
- [ ] Search returns bounded, explainable lexical/symbol hits with stale hashes detected before use.
- [ ] Context preview is user-inspectable and removable before an agent launch.
- [ ] Likely secrets and excluded files are not sent to the agent or backend by default.
- [ ] Performance baselines exist for representative repository sizes.

### CP4 stop conditions

Stop if the index is placed in the repository, source is uploaded to make search work, stale hits can reach an agent without warning, or a parser failure removes lexical fallback.

## 10. Checkpoint 5 — Local Agent Bridge and Provider Adapters

**Outcome:** Users can run local coding agents through a common, honest interface while provider-specific limitations remain visible and private credentials/transcripts remain local.

**Dependencies:** CP1 bridge/contracts; CP3 lane/activity UI and event model.

**Parallelization:** OpenCode begins first; Codex and Claude Code follow only after the common contract and capability matrix are proven.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Common contract | `packages/agent-core/src/adapter.ts`, `capabilities.ts`, `events.ts`, `lifecycle.ts` | Provider-neutral start/send/stop/events and capability manifest |
| Discovery/launch | `apps/local-agent-bridge/src/agents/discovery.ts`, `launcher.ts`, `termination.ts` | Executable discovery, argument arrays, cwd validation, OS process handling |
| OpenCode | `packages/agent-opencode/src/*` | Documented server/ACP integration, events, approvals, cancellation, compatibility |
| Codex | `packages/agent-codex/src/*` | Supported app-server/harness integration and local approval semantics |
| Claude Code | `packages/agent-claude-code/src/*` | Documented CLI/hooks integration, local status, no silent transcript capture |
| Fake provider | `tests/fixtures/fake-agent/*` | Deterministic CI protocol and failure injection |
| Desktop lane UI | `apps/desktop-extension/src/views/agent-lane/*` | Provider, owner, task, state, capabilities, approval, stop/cancel/recovery |
| Tests | `tests/contract/agents/*`, `tests/integration/agents/*`, `tests/e2e/agents/*` | Capability, privacy, lifecycle, crash/recovery, UI labeling |

### CP5.1 — Freeze the common adapter contract

- [ ] Implement the narrow `AgentAdapter` interface: detect, capabilities, start, send, stop, and events.
- [ ] Define capability fields for structured events, approvals, cancellation, session resume, hooks, model selection, transcript export, and local-only behavior.
- [ ] Normalize events to `session_started`, `status_changed`, `progress_summary`, `approval_waiting`, `files_changed`, `session_finished`, and `session_error`.
- [ ] Keep native provider details local for diagnostics; upload only the minimal normalized fields needed for shared lane status.
- [ ] Define normalized states `queued`, `running`, `waiting-approval`, `blocked`, `completed`, and `failed`, without equating provider “done” with plan completion.

**Check:** Contract tests exercise every capability combination and prove unsupported actions are represented as unavailable rather than no-op success.

### CP5.2 — Secure discovery and launch

- [ ] Discover local executables through explicit, OS-aware paths and user settings; never infer a provider from a marketing label alone.
- [ ] Construct argument arrays without shell interpolation; validate executable, workspace cwd, environment allowlist, and lane worktree.
- [ ] Show executable/cwd/approval details before launch and bind the process to the approved lane workspace.
- [ ] Implement user cancel, safe termination, crash detection, restart/resume when the provider supports it, and shutdown cleanup.
- [ ] Keep credentials in OS/provider-owned storage; never copy them into workspace settings, backend payloads, or logs.

**Check:** Security tests reject shell metacharacters, invalid cwd, unapproved executable, wrong worktree, unauthorized bridge client, and credential/log leakage.

### CP5.3 — Implement the OpenCode adapter first

- [ ] Use the documented OpenCode server/ACP mechanisms rather than unstable terminal output parsing for core correctness.
- [ ] Map session, status, tool, approval, file-change, completion, failure, and cancellation events into the common model.
- [ ] Record supported-version compatibility and known event/control gaps.
- [ ] Preserve the local provider transcript; publish only explicitly allowed lane status/artifacts.

**Check:** A local OpenCode smoke test starts, waits for approval, resumes, reports file changes/status, cancels safely, and recovers from disconnect or process exit.

### CP5.4 — Add Codex and Claude Code adapters with capability disclosure

- [ ] Integrate Codex through its supported structured app-server/harness interface where available; do not depend on undocumented terminal text parsing.
- [ ] Integrate Claude Code through documented local CLI/hooks or SDK behavior after validating event/control support.
- [ ] Add the compatibility matrix with provider version, OS, install path, event support, approval support, resume support, and limitations.
- [ ] Render missing capabilities visibly in the lane UI and docs.

**Check:** Each adapter has a sanitized protocol fixture and opt-in developer smoke test; the UI never offers an approval/resume/control action the adapter cannot perform.

### CP5.5 — Add fake provider and lane UX

- [ ] Implement deterministic fake provider scenarios for start, progress, approval, file change, completion, failure, hang, duplicate event, and crash.
- [ ] Add lane header fields for human owner, provider, task/plan association, state, worktree/branch, snapshot status, and capabilities.
- [ ] Add explicit `Start agent`, `Pause/Cancel`, `Share update`, and `Publish snapshot` actions; do not invent cross-agent chat.
- [ ] Batch high-frequency events into concise activity summaries and keep detailed native events local.

**Check:** E2E runs all fake scenarios, displays correct state transitions, and leaves the editor usable when an agent is unavailable or fails.

### CP5 exit gate

- [ ] Fake-provider contract tests pass for every normalized state and capability combination.
- [ ] OpenCode completes the structured local lifecycle with approval and cancellation behavior.
- [ ] Codex and Claude Code show verified capability differences and do not rely on unsupported controls.
- [ ] Provider credentials, prompts, environment values, and private transcripts do not enter backend payloads or logs.
- [ ] Process crash, cancel, restart/resume, and safe shutdown have deterministic outcomes.

### CP5 stop conditions

Stop if a provider requires silent transcript capture, the adapter simulates approval/resume without provider support, process launch can escape the lane worktree, or a provider-specific protocol leaks into common domain contracts.

## 11. Checkpoint 6 — Git Worktrees, Snapshot Transport, Apply, and Conflict UX

**Outcome:** Participants can exchange source changes through Git-backed immutable snapshots, review them, apply clean changes, and resolve conflicts without silent overwrite or lost work.

**Dependencies:** CP2 authorization; CP3 session/base/snapshot metadata; CP5 local bridge/process seam. The local Git adapter may be prototyped earlier, but this checkpoint is not releasable until these dependencies are integrated.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Local Git adapter | `packages/git-sync/src/local-git/*` | Safe Git invocation, repo root, status, diff, worktree, commit/tree, fetch/push |
| Host adapter | `packages/git-sync/src/hosts/*` | One tested Git host’s auth/ref/lease behavior |
| Snapshot domain | `packages/collaboration-domain/src/snapshots/*` | Base/ref/commit/tree metadata, visibility, state, idempotency |
| Merge engine | `packages/git-sync/src/merge/*` | Ancestry validation, isolated three-way preview, apply, conflict preservation |
| Bridge commands | `apps/local-agent-bridge/src/git/*` | Workspace-bound local Git operations and recovery journal |
| Desktop UI | `apps/desktop-extension/src/views/incoming-changes/*` | Share preview, diff/review, apply/resolve/recovery states |
| Tests | `tests/integration/git/*`, `tests/e2e/git-sync/*`, `tests/fault-injection/git/*` | Bare remote, concurrency, conflict, interruption, recovery |

### CP6.1 — Implement safe local Git worktrees

- [ ] Invoke Git with argument arrays and validated repository root; never use shell command concatenation.
- [ ] Implement status, diff, commit/tree creation, worktree create/remove, branch/ref inspection, fetch, push, and cleanup.
- [ ] Create one named session worktree per lane from the session base commit by default; document same-worktree use as unsupported for MVP.
- [ ] Persist a local recovery journal for in-progress worktree/publish/apply operations.
- [ ] Handle missing Git, dirty worktree, detached HEAD, missing object, disk full, credential expiry, and cleanup failure.

**Check:** Integration fixtures create/inspect/clean worktrees and reject invalid roots, unsafe paths, and dirty default-branch operations.

### CP6.2 — Build share preview and immutable snapshot metadata

- [ ] Show tracked/untracked/ignored/generated/large/likely-secret files before publish.
- [ ] Require explicit confirmation for any share operation and distinguish local, published, reviewed, applied, merged, and conflicted states.
- [ ] Create a local snapshot commit/tree against known base `B` and record lane, author, device, session, ref, commit/tree IDs, and idempotency token.
- [ ] Exclude ignored files, secrets, build outputs, and untracked files by default; preserve an explicit user decision for exceptions.
- [ ] Send only snapshot metadata to the backend; source moves through the selected Git host.

**Check:** Share-preview fixtures show exact file decisions and the backend request contains no diff or source content.

### CP6.3 — Implement host ref transport

- [ ] Implement the first supported Git host adapter with explicit credential, ref namespace, CAS/lease, branch protection, and permission behavior.
- [ ] Publish session refs with compare-and-swap/lease semantics where supported and retain the local snapshot on any remote rejection.
- [ ] Make retries idempotent and distinguish duplicate delivery, stale base, missing object, permission rejection, and credential failure.
- [ ] Emit durable `snapshot.published` metadata events only after the backend records the authorized operation.

**Check:** A temporary bare remote and the real candidate host both cover clean push/fetch, duplicate retry, stale ref, failed auth, branch protection, and remote rejection.

### CP6.4 — Implement peer review, apply, and conflict preservation

- [ ] Fetch incoming snapshot into an isolated worktree after validating session membership, workspace identity, ref, base ancestry, and snapshot metadata.
- [ ] Calculate a three-way merge from common base, peer local state, and incoming snapshot; never compare only two tips.
- [ ] Show immutable snapshot author/lane/base/ref/timestamp, changed-file summary, diff, and review state before any apply.
- [ ] Apply only to a clean, explicitly selected session worktree; do not mutate a dirty default branch implicitly.
- [ ] On conflict, preserve both versions and the common base, open a merge tool/manual resolution path, and record a new merge record only after resolution.

**Check:** Bare-remote integration covers non-overlap, same-file different hunk, same-hunk conflict, rename/delete, binary, untracked, stale base, and two simultaneous publishers.

### CP6.5 — Add recovery UX and fault injection

- [ ] Add repair states for interrupted push/fetch/apply/merge, remote rejection, stale base, missing object, duplicate delivery, revoked membership, and cleanup failure.
- [ ] Kill the app at each durable operation boundary and verify restart resumes safely or offers explicit repair.
- [ ] Preserve local snapshots and recovery journal entries until the user confirms cleanup.
- [ ] Record accepted application/merge result in source control and collaboration activity.

**Check:** Fault-injection tests prove no operation loses a snapshot, overwrites both sides, or falsely reports success after interruption.

### CP6 exit gate

- [ ] One tested Git host completes publish → event → fetch → review → clean apply.
- [ ] Conflicts show both versions and common base and never silently discard either side.
- [ ] Dirty default branches are never mutated automatically.
- [ ] Two publishers from the same base are detected by CAS/lease or explicit stale-base behavior; both snapshots remain recoverable.
- [ ] App termination and network/provider failures have a deterministic resume or repair path.

### CP6 stop conditions

Stop if source is relayed through the backend, snapshot publication can silently overwrite a ref, apply can touch a dirty default branch, or a conflict path discards one side.

## 12. Checkpoint 7 — Shared Memory, Overlap Warnings, Notifications, and Collaboration Polish

**Outcome:** The collaboration loop becomes useful for real teams without turning advisory signals into locks or private context into shared data.

**Dependencies:** CP3 durable sessions/activity; CP4 anchors/context; CP5 lane identity; CP6 paths/snapshots/conflicts.

### Files and module boundaries

| Area | Initial files | Responsibility |
|---|---|---|
| Memory domain | `packages/collaboration-domain/src/memory/*` | Propose, approve, edit, stale, refresh, archive, permissions |
| Anchor resolver | `packages/context-core/src/anchors/*` | Path/symbol/commit freshness and stale exclusion |
| Overlap service | `packages/collaboration-domain/src/overlap/*` | Exact-path first, advisory symbol/import confidence later |
| Advisory lease | `packages/collaboration-domain/src/leases/*` | Expiring owner display only; never correctness locking |
| Notifications | `packages/collaboration-domain/src/notifications/*`, `apps/desktop-extension/src/notifications/*` | Durable-event-derived review queue and deduplicated notifications |
| UI polish | `apps/desktop-extension/src/views/*`, `styles/tokens.css`, `components/*` | Theme, density, accessibility, narrow-panel, recovery states |
| Tests | `tests/unit/memory/*`, `tests/integration/polish/*`, `tests/e2e/collaboration-polish/*` | Freshness, overlap, usability, permissions, notification behavior |

### CP7.1 — Implement explicit shared memory

- [ ] Add memory items with content, kind, source, author, confidence, created/updated timestamps, anchors, based-on commit, and status.
- [ ] Implement proposal/approval/edit/archive/refresh operations with Owner/Editor permissions and audit history.
- [ ] Resolve path/symbol/commit anchors after edits, renames, rebases, and merges; mark items possibly stale.
- [ ] Exclude stale memory from default agent context until an authorized user confirms, edits, refreshes, or retires it.
- [ ] Show “why is this included?” and provenance in the memory/context UI.

**Check:** Unit/integration tests cover anchor invalidation, permission failures, stale exclusion, refresh, archive, and explicit re-inclusion.

### CP7.2 — Implement overlap warnings and advisory leases

- [ ] Track active and planned paths with TTL and lane ownership.
- [ ] Warn on exact path overlap first; add symbol/import adjacency only as confidence-weighted advisory hints after measured usefulness.
- [ ] Add optional short-lived editing/agent-writing lease with owner and expiry, but never use it as a filesystem correctness lock.
- [ ] Clean up leases on disconnect and timeout; do not block valid work because presence is stale.

**Check:** Two lanes targeting the same path see a warning, different paths do not block, and disconnect/timeout removes stale indicators.

### CP7.3 — Add notifications and review queue

- [ ] Derive notifications from durable events for incoming snapshots, plan assignments, approvals, conflicts, stale memory, and access changes.
- [ ] Deduplicate notifications by meaningful state transition and avoid focus stealing.
- [ ] Add filters for All, Mine, Needs attention, and Incoming changes.
- [ ] Keep high-frequency presence/agent events out of noisy persistent notifications.

**Check:** E2E verifies one notification per meaningful transition, reconnect deduplication, persistent conflict attention, and no notification leakage across workspaces.

### CP7.4 — Run accessibility and usability polish

- [ ] Test keyboard navigation, visible focus, screen-reader labels, polite live regions, reduced motion, zoom, long paths/names, narrow panels, and localization-safe wrapping.
- [ ] Verify light, dark, and high-contrast themes using editor semantic tokens.
- [ ] Verify every async surface has loading, empty, error, offline, reconnecting, permission-revoked, and repair states.
- [ ] Keep review/apply/merge terminology distinct in every screen and notification.

**Check:** Manual usability sessions with small teams confirm that overlap warnings are advisory, snapshots are not mistaken for instant sync, and the next action is clear.

### CP7 exit gate

- [ ] Approved memory is explicit, attributable, anchored, and stale-aware.
- [ ] Overlap warnings help users coordinate without becoming hard locks.
- [ ] Review queue/notifications surface attention without leaking private content or stealing focus.
- [ ] Mission Control, lane, context, snapshot, conflict, and access states pass accessibility and theme checks.

### CP7 stop conditions

Stop if memory captures private transcripts automatically, overlap becomes a correctness lock, stale context reaches agents silently, or UI polish hides recovery/authorization state behind color or hover-only controls.

## 13. Checkpoint 8 — End-to-End Hardening and Beta Release

**Outcome:** A signed beta can be installed on the supported matrix and survive the critical product, privacy, security, recovery, upgrade, and operational scenarios.

**Dependencies:** CP0 through CP7.

### CP8.1 — Run the critical E2E suite

The suite must run with two isolated desktop clients, a real backend, a temporary Git remote/selected host, and deterministic fake agents. Cover:

1. first run, editor install/update, sign-in, workspace trust, local Git/provider setup, and no source upload;
2. constrained invite, acceptance, role enforcement, revocation, and future-access denial;
3. shared session, plan, lanes, presence, assignments, comments, and private transcript boundaries;
4. context assembly with instructions, approved memory, bounded local hits, stale/secret/ignored exclusion, and preview removal;
5. OpenCode structured lifecycle with approval, resume, file changes, cancellation, and completion;
6. Codex and Claude Code capability-limited flows with honest UI labels;
7. clean snapshot publish, reconnect, review, fetch, apply, and resulting source-control state;
8. overlap warnings, same-hunk conflict, manual resolution, and preservation of both sides;
9. disconnect before/after event commit, during push, during apply, and during merge;
10. every role and cross-workspace access attempt, invite rate limit, socket revocation, redaction, and safe process launch;
11. account/workspace deletion, export, retention expiry, local index wipe, and session archive;
12. app update during active session, DB migration failure, index corruption, disk full, credential expiry, remote ref rejection, and provider crash.

**Check:** Every scenario has a deterministic assertion, a recovery result, and retained evidence. A test cannot pass by merely checking that a screen rendered.

### CP8.2 — Complete the test pyramid and support matrix

- [ ] Unit-test domain invariants, ranking/filtering, path security, merge decisions, context filtering, adapter normalization, and permissions.
- [ ] Integration-test PostgreSQL migrations/transactions, outbox/replay, Git host behavior, SQLite index, local IPC, and fake-agent protocol.
- [ ] Run E2E on each supported OS/editor/Git version combination.
- [ ] Run opt-in provider smoke tests with installed OpenCode/Codex/Claude Code without requiring paid models in ordinary CI.
- [ ] Run load/soak tests for many sessions, reconnect storms, event fanout, presence expiry, large indexing, slow Git host, and long-lived session cleanup.
- [ ] Run security tests for tenant isolation, authz, rate limits, IPC spoofing, traversal/symlinks, secret/prompt leakage, signing, backup restore, and deletion verification.

**Check:** The compatibility matrix contains actual test results, not planned claims; unsupported combinations are clearly marked.

### CP8.3 — Finish privacy, operations, and release readiness

- [ ] Publish data inventory, privacy policy, retention, export/deletion, telemetry opt-in, and incident-response process.
- [ ] Document source location, snapshot latency, local agent setup, capabilities, private/shared context, Git conflict behavior, offline behavior, and recovery.
- [ ] Complete dependency review, code signing, artifact provenance, update/rollback testing, backup/restore, migration forward/rollback strategy, and access review.
- [ ] Add operational dashboards/alerts that contain IDs, timings, counts, and result codes but no source, prompts, invite tokens, secrets, or full provider output.
- [ ] Prepare beta support playbook and a known-limitations document.

**Check:** Security/threat review has no unresolved critical/high finding; every data lifecycle path has an owner and verification receipt.

### CP8 release gate

- [ ] No known silent data-loss path; every snapshot/apply/merge failure has deterministic recovery.
- [ ] No critical/high unresolved security finding; tenant isolation, local execution prompts, and workspace trust pass.
- [ ] Critical E2E paths pass across the supported OS/editor/Git matrix.
- [ ] The signed editor build installs, updates, and rolls back cleanly; extension compatibility is pinned.
- [ ] Privacy, retention, export, deletion, telemetry, incident, and support docs are ready.
- [ ] Pilot users can explain what is local, what is shared, what “published/applied/merged” means, and how to recover a conflict.

### CP8 stop conditions

Do not call the release beta if source or private transcripts leak by default, critical tenant or process-execution paths are unresolved, the editor cannot update/rollback safely, or a failed Git operation can leave users unsure whether their snapshot still exists.

## 14. Cross-Cutting Workstreams

The checkpoint sequence is the release order, but the following workstreams must be visible in every checkpoint review.

### 14.1 Security and privacy

- Maintain the threat model for auth/session tokens, invites, local IPC, process launch, workspace trust, path traversal, symlinks, Git credentials, provider credentials, prompt injection, source/context boundaries, realtime authorization, logs, backups, and deletion.
- Test fail-closed behavior at each boundary; never assume the UI prevented a forbidden request.
- Keep secrets in OS/provider-owned storage; use redacted structured logs and sanitized fixtures.
- Treat repository text, filenames, comments, links, and agent output as untrusted input.

### 14.2 Contract and schema governance

- Version public API/event contracts and reject unknown versions safely.
- Keep DTOs separate from database models.
- Use idempotency keys for retryable writes and stable event IDs for replay.
- Record schema migration and compatibility decisions in ADRs.

### 14.3 Editor and frontend quality

- Prefer native workbench contributions over a replacement shell.
- Use webviews only where rich layout is required, with strict CSP, local bundles, validated extension/webview messages, and no direct process launching from webview code.
- Keep collaboration sidebar approximately 280–360 px where practical, without forcing an oversized minimum width.
- Test keyboard, screen reader, focus return, high contrast, reduced motion, theme tokens, zoom, long labels, and narrow panels for every new surface.

### 14.4 Reliability and recovery

- Every network write and event ingestion path must be idempotent or explicitly non-retryable.
- Keep an offline queue bounded and metadata-only; never blindly queue destructive changes.
- Use transactional outbox for durable events and cursor replay for reconnect.
- Preserve local snapshots and recovery journals until successful user-confirmed cleanup.

### 14.5 Observability

Log only redacted IDs, scopes, timings, counts, state transitions, result codes, and error classes. Add correlation IDs across extension, bridge, API, database, realtime, Git, and agent events without recording source, prompts, environment values, invite codes, credentials, or full provider output.

## 15. Work Breakdown and Parallel Execution Plan

### 15.1 Core sequence

1. **Decision track:** CP0 boundary, distribution, Git host, privacy, support matrix.
2. **Foundation track:** CP1 workspace, contracts, extension shell, bridge, CI.
3. **Security track:** CP2 identity, roles, invites, repository identity, audit.
4. **Control-plane track:** CP3 session, plan, lanes, activity, realtime, comments, Mission Control.
5. **Privacy/context track:** CP4 index, retrieval, context preview, redaction, benchmarks.
6. **Agent track:** CP5 common adapter, OpenCode, fake provider, Codex/Claude capability matrix.
7. **Source-sync track:** CP6 worktrees, snapshots, host refs, review/apply/merge/recovery.
8. **Team polish track:** CP7 memory, overlap, notifications, accessibility, usability.
9. **Release track:** CP8 full E2E, security, operations, packaging, beta pilot.

### 15.2 Allowed parallel work

- During CP0, editor distribution and Git-host spikes may run in parallel, but both must pass before CP1 architecture is frozen.
- During CP1, contract/tooling, extension shell, and bridge handshake can be developed in parallel if all consume the same versioned contracts.
- During CP3, backend session/plan modules and frontend Mission Control can proceed in parallel behind contract fixtures.
- After CP3 interfaces stabilize, CP4 indexing and CP5 agent work can proceed in parallel.
- CP6 UI work may use fake snapshot fixtures while the real host adapter is built, but the checkpoint cannot pass on mocks alone.
- CP8 documentation, packaging, load, security, and E2E work can run in parallel once CP7 behavior is frozen.

### 15.3 Commit/review rhythm

For each task:

1. name the module/interface and invariant;
2. write the narrow failing test or fixture;
3. implement the smallest change;
4. run the narrow check;
5. run the checkpoint-level checks;
6. inspect the diff for source/secrets/auth/process hazards;
7. update docs/ADRs/compatibility tables;
8. make one logical conventional commit.

Do not group unrelated checkpoint tasks into a broad “foundation” commit. A checkpoint review should be able to reject one boundary without invalidating unrelated work.

## 16. Risk Register and Decision Gates

| Risk | Trigger | Mitigation | Decision gate |
|---|---|---|---|
| VS Code fork maintenance overwhelms product work | Core patch count or upstream merge cost grows | Keep extension-first; inventory patches; prototype compatible distribution | CP0, reviewed again at CP8 |
| Provider APIs diverge/churn | Missing structured events or approval semantics | Capability manifests, official interfaces, version matrix, fake fixtures | CP5 |
| Git host cannot safely support session refs | Ref permissions/CAS/credential flow fail | Choose one host, use user-controlled branch namespace if needed, preserve snapshots | CP0 and CP6 |
| Concurrent writes lose work | Dirty checkout, stale base, interrupted merge | Isolated worktrees, immutable snapshots, three-way merge, fault injection | CP6 |
| Privacy claims exceed implementation | Source/transcript appears in traffic/logs | Data-flow map, instrumentation tests, explicit sharing, no false E2E claim | Every checkpoint, final at CP8 |
| Index retrieval is slow or misleading | Large repos, stale watcher state, poor relevance | Lexical/symbol baseline, benchmark, bounded context, explainable hits | CP4 |
| Local agents execute unsafe commands | Untrusted repo/provider or bypassed bridge | Workspace Trust, explicit launch, arg arrays, lane worktree, approvals | CP1 and CP5 |
| Users assume instant shared filesystem | Confusion between status/event and source sync | Precise state copy, snapshot review, conflict UX, pilot usability test | CP6 and CP7 |
| Multi-OS support cost expands scope | Watcher/process/path differences | Start with measured support matrix, platform fixtures, explicit unsupported states | CP0 and CP8 |
| Realtime authorization cache delays revocation | Removed member still receives channel data | API reauthorization, short token lifetime, socket refresh/close tests | CP2 and CP3 |

## 17. Open Decisions to Resolve Before Their Checkpoint

These are not invitations to expand scope; they are bounded choices that need an owner and evidence.

| Decision | Latest checkpoint | Default working call | Evidence required |
|---|---|---|---|
| Public product name | CP0 | Keep Codehaven/Co-Session IDE internal | Legal/name/domain/package/marketplace review |
| Branded fork vs extension-first validation | CP0 | Prototype both; choose the smallest viable distribution | Install/update/process API spike |
| Initial OS matrix | CP0 | Select only platforms proven by the spike | Editor, bridge, watcher, Git smoke results |
| First Git host | CP0 | Select one host with safe refs/auth/CAS | Push/fetch/ref/branch-protection test |
| Managed backend provider | CP0/CP1 | Prototype Supabase behind application-owned rules | Auth/realtime/RLS/revocation/portability test |
| Priority parser languages | CP4 | Choose from pilot repositories | Retrieval usefulness and parse reliability benchmark |
| Codex structured surface | CP5 | Use supported app-server/harness only | Sanitized protocol fixture and capability result |
| Claude Code event/control surface | CP5 | Use documented hooks/CLI/SDK only | Compatibility matrix and smoke result |
| Snapshot ref naming/cleanup | CP6 | Use session-scoped refs with explicit cleanup | Real host behavior and failure recovery |
| Embeddings | Post-CP4 | Do not add unless lexical/symbol benchmark shows a gap | Measured relevance improvement plus privacy/retention plan |

## 18. Final MVP Acceptance Checklist

- [ ] Two supported desktop clients can install, update, sign in, trust a workspace, and remain usable offline.
- [ ] Owner creates a workspace, invites a second user with a role ceiling and expiration, and revokes access.
- [ ] Users create a session, share a goal/plan, assign lanes, comment, and recover after reconnect.
- [ ] Local index scans safely, supports lexical/symbol search, previews context, excludes secrets/stale content, and never uploads source by default.
- [ ] OpenCode works through a structured local adapter; Codex and Claude Code integrations state and enforce their actual capabilities.
- [ ] Each lane uses an isolated worktree and local credentials; the backend receives metadata rather than source or private transcript.
- [ ] A user previews and publishes an immutable Git snapshot, a teammate reviews/fetches/applies it, and the resulting state is visible.
- [ ] Same-hunk conflicts preserve both sides and provide manual resolution without mutating a dirty default branch.
- [ ] Presence, overlap warnings, shared memory, notifications, accessibility, and recovery states are understandable and non-authoritative where they should be advisory.
- [ ] Security, privacy, deletion/export, retention, backup/restore, signing, upgrade/rollback, support, and incident documents are complete.
- [ ] Every checkpoint has its evidence bundle, exit decision, and known limitations recorded.

## 19. Source References Consulted

- `references and planning/architecture-blueprint.md` — product boundary, state authority, repository split, local index, agent adapters, Git synchronization, domain modules, risks, and MVP exclusions.
- `references and planning/backend-blueprint.md` — modular backend, data model, API/realtime shape, invite/auth rules, event idempotency, implementation sequence, and explicit backend non-goals.
- `references and planning/frontend-design-guide.md` — editor-first UI, Mission Control, lane/context/snapshot/memory surfaces, theme/accessibility rules, precise state language, and MVP design scope.
- `references and planning/implementation-plan.md` — ordered implementation phases, task-level test expectations, exit gates, E2E scenarios, and day-to-day coding-agent workflow.
- `vscode/AGENTS.md` and `vscode/package.json` — current editor-repository guidance and available compile/typecheck/test/smoke commands.
