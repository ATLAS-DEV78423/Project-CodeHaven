# CodeHaven Complete Application Development Roadmap

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this roadmap task-by-task. Every task must be tracked with checkbox syntax, tested independently, reviewed, and recorded in the project status documents.

**Goal:** Deliver the complete CodeHaven / Co-Session IDE MVP: two people on supported computers can coordinate local coding agents in shared sessions, inspect private local context, exchange reviewable Git-backed snapshots, preserve both sides of conflicts, and recover from failures without the backend receiving repository source or private transcripts by default.

**Architecture:** CodeHaven is an editor-first desktop product built around a VS Code-derived editor, a first-party extension, and an authenticated local bridge. Each participant keeps the repository, local index, agent credentials, provider process, private transcript, and Git worktrees locally. A modular TypeScript/Node backend stores only authorized coordination metadata in PostgreSQL and delivers durable events through an authenticated realtime path; Git remains the source movement mechanism.

**Tech Stack:** TypeScript 6, Node.js 26, pnpm 12.14.0, ESM with `nodenext`, Zod, `node:http`, PostgreSQL 16, injected SQL executors, local SQLite/FTS5, VS Code extension APIs, Git worktrees, `node --test`, and Biome.

**Source documents:**

- `progress.md` — verified current state; read first.
- `references and planning/development-roadmap-and-checkpoints.md` — detailed checkpoint requirements and exit gates.
- `references and planning/nextsteps.md` — immediate CP2→CP4 integration plan and Markdown/context contract.
- `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` — active execution waves A–F.
- `references and planning/architecture-blueprint.md` — system boundaries and locked architecture.
- `references and planning/backend-blueprint.md` — backend/domain model and API shape.
- `references and planning/frontend-design-guide.md` — editor-first UX and accessibility rules.
- `docs/architecture/product-boundary.md` — user outcome, privacy boundary, and vocabulary.
- `docs/architecture/data-flow.md` — implementation/design boundary map.
- `docs/architecture/memory-coordination-integration.md` — actual memory/coordination seam.

## Global Constraints

- Repository source, prompts, transcripts, provider credentials, invite secrets, and shell output never reach the backend or logs by default.
- Local process launch uses an argument array, never a shell string, and only inside a trusted workspace after explicit user approval.
- `packages/contracts` owns every cross-process and network wire shape and validates it at runtime on both ends.
- Every write endpoint and realtime channel is authenticated, workspace-scoped, authorized, idempotent where retried, and covered by tenant-isolation tests.
- PostgreSQL is the durable authority for collaboration metadata; realtime is notification/presence delivery, never the record of truth.
- Git is the source movement mechanism. The backend records ref/commit/tree metadata, not ordinary source blobs.
- Memory is explicit, attributable, reviewable, anchored, freshness-aware, and never an automatic transcript dump.
- Canonical roles are `owner`, `editor`, `commenter`, and `viewer`.
- The editor core remains close to upstream; product behavior belongs in the extension and local bridge unless an ADR approves a minimal core patch.
- Dependencies use exact versions. `packages/contracts` keeps its runtime dependency surface limited to `zod` unless an ADR approves a change.
- Biome is the only platform linter/formatter. `node --test` is the only platform test runner.
- Relative ESM imports carry explicit `.ts` extensions.
- Do not commit, push, deploy, publish, delete, or change external infrastructure without explicit authorization.
- A status document is not evidence. A checkpoint is complete only after its real command or user-visible acceptance workflow runs and passes.

---

## 1. Product Outcome

CodeHaven is for small teams where each participant runs their own local coding agent and keeps control of their own machine, repository, credentials, and private conversation. The application coordinates the team around a shared goal and plan without pretending to be a cloud IDE or a live collaborative text editor.

### The final MVP user loop

1. Install the supported editor build and first-party extension.
2. Open a trusted local repository; normal editing remains useful offline.
3. Sign in and create or join a workspace through a constrained, expiring invitation.
4. Confirm repository identity from local Git remote/HEAD metadata without uploading source.
5. Create a session with a human-approved goal and plan.
6. Assign separate local lanes and isolated worktrees to people/agents.
7. Inspect the exact local context package: instructions, plan, approved memory, and bounded index hits.
8. Run a local provider adapter with explicit capability disclosure and approval controls.
9. Publish an immutable Git snapshot through a tested Git host.
10. Let teammates receive metadata, fetch the source directly from Git, review, preview, and apply clean changes.
11. Preserve both sides and the common base for conflicts; never silently overwrite a dirty checkout.
12. Recover after reconnects, duplicate/reordered events, provider failure, interrupted Git operations, and revoked access.

### Explicit non-goals

- Server-hosted agents or shared provider keys.
- A cloud source filesystem, automatic source upload, or cloud-first indexing/embeddings.
- Full transcript synchronization or hidden transcript pooling.
- CRDT/co-editing or same-file keystroke mirroring.
- Universal Git-host, OS, language, editor-extension, or provider compatibility.
- Automatic task decomposition or autonomous merging.
- Chat-first chrome, an agent marketplace, billing, public project discovery, custom Git hosting, or browser/remote IDE support.
- Any end-to-end encryption claim unless key custody makes it technically true and independently reviewed.

---

## 2. Verified Starting Point — 2026-10-24

### Implemented and locally verified

- `packages/contracts`: runtime schemas for identity, coordination, memory, bridge, capabilities, events, logging, and context manifests.
- `packages/collaboration-domain`: coordination engine, claims, handoffs, checkpoints, replay, session/lane model, delivery cursor, and role authorization seam.
- `packages/memory-core`: event-sourced projection, replay, freshness, conflicts, graph projection, MemPalace import/export, and policy interface.
- `packages/context-core`: memory selection, context preview, exclusion reasons, manifests, prompt rendering, and prompt hashing.
- `packages/db`: seven migrations, migration ledger, injected SQL executor, and RLS policy tests.
- `apps/api`: first-party auth, device sessions, workspaces, memberships, invitations, audit, realtime ticket minting, and all ten Postgres port implementations.
- `apps/local-agent-bridge`: authenticated IPC, safe process launch, local Git commands, and `LocalWorkspaceState` production.
- `apps/desktop-extension`: activation shell, trust/empty/offline states, status bar, bridge lifecycle, and collaboration placeholders.
- Pure-domain integration tests for the memory/coordination seam.

### Not proven or not implemented

- No Postgres adapter has yet run against a real database.
- CP0 human evidence and CP1.5 editor-hosted smoke tests remain open.
- CP2.5 repository identity confirmation is not implemented.
- CP3 durable sessions, plans, activity, outbox, replay, and realtime transport are not implemented.
- Memory persistence routes/tables are not implemented.
- The role-aware memory rule exists, but the permissive memory policy still sits in the selection path.
- CP4 local index/retrieval is not implemented; `localIndexHits` is empty.
- CP5 agent adapters are not implemented.
- CP6 Git worktrees, host refs, snapshots, review/apply, and conflict recovery are not implemented.
- CP7 collaboration polish and CP8 release evidence are not implemented.

### First integrated iteration versus final MVP

The **first integrated iteration** is the CP2–CP4 platform foundation: real Postgres proof, usable identity/workspace flow, durable sessions/replay/realtime, authorized persisted memory, local instruction loading, private indexing, and context preview.

The **final MVP** additionally requires CP5 local agents, CP6 Git-backed source synchronization, CP7 collaboration UX, and CP8 security/reliability/release evidence. Do not report the first iteration as the finished application.

### Working-tree update — 2026-11-07 (I9 code `ce570f5b`, committed)

**This subsection supersedes the 2026-10-24 snapshot for current state.** The accepted record is
`progress.md` §6.55–§6.56; the checklist is `nextsteps.md`; the checkpoint contract is
`references and planning/development-roadmap-and-checkpoints.md`. The work below is on
`cp5.7-lane-manifest`, on top of the pushed `71f3b824`, carrying the I3/I7/I8/I9 work.

**Delivered in this increment.**

- **I8 Session wiring:** `design/studio` Session resolves the workspace, picks the newest open session,
  reads its lanes, plan and lane events, and paints them. Loading, empty, signed-out, no-workspace and
  refusal states are explicit; the launch card is labelled as the editor's command and the incoming-change
  card links to the real page.
- **Browser-activity detection:** a durable `browser_activity` lane event (`started`/`finished`) from
  OpenCode, Codex, Claude and the fake provider. One pure classifier recognises browser-use, Firecrawl,
  Playwright, Puppeteer, Selenium, Chrome DevTools, WebSearch/WebFetch, web scrape/search tools,
  curl/wget/httpie, MCP names and shell wrappers. A per-run tracker handles overlapping calls. The event
  carries no URL, command, tool output, prompt or transcript. Migration `0020` persists it; the API DTO
  returns it; Mission Control folds it; Studio shows a **Browsing the web** badge.
- **I9 front door:** Incoming Changes reads other lanes' snapshots and offers only server-side Review;
  Collaborative Workspace reads lanes/plan/presence/activity/members; Dashboard reads real counts and
  labels unavailable history; Workspace creation creates then selects the server-minted id; repository
  linking is a labelled preview. Studio **221/221**. See `docs/evidence/2026-11-07-i9-front-door.md`.
- **I10 snapshot transport caller:** Publish Snapshot to Git Remote creates → pushes → publishes the
  caller's own lane; Incoming Changes fetches a missing commit from `codehaven.gitRemote` and retries
  the diff. Desktop extension **481 pass / 1 skip**; real bare-remote transport **7/7**. This is a
  configured remote, not a selected host. See `docs/evidence/2026-11-07-i10-snapshot-transport.md`.
- **I11 review/apply verbs:** incoming-change rows attach the command they offer; Review calls the real
  review route, Apply calls the bridge merge then records the result through the real apply route, and
  a conflict is a warning. Desktop extension **489 pass / 1 skip**. See
  `docs/evidence/2026-11-07-i11-review-apply.md`.
- **CP5.6 live probes:** Codex `0.167.0` **3/3 observed**; Claude Code `2.1.238` **1/2** (version and
  stop pass; normal turn timed out, not observed). The probes fixed Codex's Windows npm resolution and
  removed Claude's unsupported `--permission-prompts`. See
  `docs/evidence/2026-11-07-cp56-live-probes.md`.
- **Verified:** typecheck and Biome (440 files) clean; unit **2353 — 2218 pass / 1 fail / 134 skip** without
  DB and **2340 / 6 / 7** with the embedded database (five missing-`psql` tests, one Windows SIGTERM timing
  case); Postgres lane-event live **10/10**; integration **61/62** (one Windows cleanup `EPERM`, focused
  handshake **12/12**); a real BFF → API → Postgres append/replay of `browser_activity` passed; live stack
  check **2/2** and smoke-api **55 / 0 / 15**; desktop extension **489 pass / 1 skip** and the real
  bare-remote transport **7/7**.

**Still open, in order.**

1. **E.3 — a person watching a run.** Manual; no agent can close it.
2. **A real browser-harness observation.** No browser-use/Firecrawl provider run has been seen; the
   classifier is proven by fixtures, adapter tests and a live HTTP replay.
3. **CP5.6 live probes** and **S3b — one selected Git host adapter**; the bare-remote push/fetch now has
   a product caller, but host auth, branch protection and lease behaviour still need a host choice. See
   `nextsteps.md` §4.
4. **Remaining front-door honesty:** Devices is labelled because no device-list/revoke route exists; invite
   acceptance and parts of onboarding remain partial.
5. **CP8:** packaging/signing/update, two desktop clients converging, and the security pass.
6. **A real email provider** and the open `localOnly` / approval-policy decisions remain human calls.
7. **CP8 is not release-ready:** no `@vscode/vsce`, `.vscodeignore`, Marketplace credential or release
   decision; no VSIX. The CP8.8 audit's one Important item is the documented Windows session-directory
   ACL limitation, not a new route/auth defect.

**What the 2026-10-24 list above must not be read as today:** Postgres adapters have run live, CP3
sessions/replay/realtime are implemented, CP4 indexing/retrieval is implemented, CP5 adapters exist
(two still unobserved live), and CP6/CP7's server and surface halves have largely landed. It is a
historical snapshot, not the current state.

---

## 3. Dependency Graph and Parallelization Rules

```text
CP0 decisions/spikes ──► CP1 seams/CI ──► CP2 identity/authorization ──► CP3 durable control plane ──┬─► CP4 local index/context ──┐
                                                                                                      ├─► CP5 agent adapters ───────┤
                                                                                                      └───────────────► CP6 Git sync ─► CP7 UX ─► CP8 beta
```

### Gated sequence

1. CP0 decisions must be resolved before a decision can invalidate repository boundaries or privacy.
2. CP1 must establish contracts, bridge security, extension shell, and honest CI before product workflows are trusted.
3. CP2 must establish real identity, workspace scope, roles, invitations, revocation, and repository identity metadata.
4. CP3 must establish the durable collaboration control plane before shared memory persistence and multi-user UI are treated as product behavior.
5. CP4 and CP5 may proceed in parallel after their CP3 interfaces stabilize.
6. CP6 depends on CP2, CP3, and the local bridge/agent seams.
7. CP7 depends on CP3–CP6.
8. CP8 depends on every prior checkpoint and is the only release/beta gate.

### Allowed parallel lanes

| Lane | Can run in parallel with | Must not cross |
|---|---|---|
| CP0 editor/Git spikes | Each other | Neither may freeze architecture until both report evidence |
| CP1 contracts/toolchain | Extension shell and bridge | Shared contract changes must be coordinated |
| Wave A Postgres proof | Wave C memory authorization | Do not change the same adapter/schema files concurrently |
| CP3 backend persistence | CP3 desktop state model | Both consume the same contract fixtures |
| CP4 index/context | CP5 fake provider/common adapter | CP4 never imports provider packages; CP5 never reads backend source |
| CP6 host adapter | CP6 review UI using fake snapshots | UI cannot claim host support until real host tests pass |
| CP8 packaging/security/docs/load/E2E | Each other after behavior freeze | All must converge on one release candidate |

### Parallel execution rule

Parallelism is allowed only when tasks have disjoint files, independent contracts, and no shared migration/interface being edited. If two tasks need the same contract or migration, execute them sequentially behind a reviewed interface change.

---

## 4. Checkpoint Roadmap

Each checkpoint has a user-visible outcome, task segments, evidence, and a stop condition. The agent must not mark a checkpoint complete from code inspection alone.

### CP0 — Product boundary, distribution, privacy, and repository decisions

**Outcome:** The team has made the decisions that could otherwise invalidate the architecture.

**Segments:**

- [ ] CP0.1 Sign and accept `docs/architecture/product-boundary.md`, `data-flow.md`, and `mvp-exclusions.md`.
- [ ] CP0.2 Decide the editor long-term home: separate fork repository or current vendored working tree.
- [ ] CP0.3 Select the initial editor/OS support matrix from a real prototype.
- [ ] CP0.4 Run the local process-boundary spike: approved executable, argument array, trusted cwd, cancellation, unauthorized IPC rejection.
- [ ] CP0.5 Run the Git source-boundary spike against a candidate host: isolated ref/worktree, push/fetch, stale ref, branch protection, credential failure, recoverability.
- [ ] CP0.6 Produce the clickable workflow prototype covering welcome, invite, session, plan/lane, context, snapshot review, apply, conflict, offline, stale, revoked, and approval-waiting states.
- [ ] CP0.7 Record accepted decisions in ADRs and resolve the real `CODEOWNERS` and security-contact inputs with the user.

**Evidence:** signed boundary, support matrix, fork patch inventory, local process spike, Git spike, clickable workflow, and ADR set.

**Stop if:** the chosen editor needs broad core patches, the Git host cannot safely support isolated refs, or the product outcome requires cloud source storage.

### CP1 — Platform skeleton, local bridge, extension shell, and CI

**Outcome:** The system has safe seams before product state is added.

**Segments:**

- [ ] CP1.1 Keep the pnpm monorepo reproducible; pin dependencies; keep `vscode/` outside platform builds.
- [ ] CP1.2 Keep every cross-process shape in `packages/contracts`; reject malformed IDs, paths, roles, events, payload sizes, and schema versions.
- [ ] CP1.3 Keep extension activation side-effect free; preserve normal editor behavior; require explicit actions for bridge/process/Git/network mutations.
- [ ] CP1.4 Keep the bridge authenticated, workspace-bound, contract-validated, fail-closed, and argument-array-only.
- [ ] CP1.5 Execute editor-hosted smoke tests in CI under xvfb; validate empty, normal, multi-root, untrusted, and offline states.
- [ ] CP1.6 Make CI fail loudly on missing suites, unexplained skips, bad artifacts, or missing content hashes.

**Evidence:** all seven stable commands, artifact hash/load check, bridge integration, redaction tests, editor-hosted smoke tests.

**Stop if:** a bridge command runs without explicit approval, malformed payloads reach handlers, or the editor shell requires an unexplained core replacement.

### CP2 — Identity, workspaces, invitations, roles, and repository identity

**Outcome:** A real user can create/select a workspace, invite another user, enforce roles, revoke access, audit changes, and confirm repository identity without uploading source.

**Segments:**

- [ ] CP2.1 Run all current migrations and Postgres adapters against PostgreSQL 16 with a non-superuser role.
- [ ] CP2.2 Finish first-party authentication, device session refresh/rotation, sign-out, and revocation in the desktop client.
- [ ] CP2.3 Enforce the Owner/Editor/Commenter/Viewer action matrix in API and database tenant boundaries.
- [ ] CP2.4 Finish invitation preview, acceptance, expiry, single-use limits, revocation, rate limiting, and audit.
- [ ] CP2.5 Add local Git remote/HEAD identity discovery, normalization, explicit confirmation, and typed failure states.
- [ ] CP2.6 Remove the fixture identity path from production composition; retain only an explicitly gated test seam if still required.
- [ ] CP2.7 Record ADR-0003’s split realtime criterion in the CP2 evidence bundle.

**Evidence:** live Postgres adapter tests, RLS tests, auth/invite tests, repository identity fixtures, six CP2 exit criteria, and no unexplained skips.

**Stop if:** a role decision exists only in UI, raw invite material is stored/logged, a revoked member can read new data, or repository identity requires source upload.

### CP3 — Durable sessions, plans, lanes, activity, comments, and realtime

**Outcome:** Two authorized clients coordinate through a durable control plane and recover canonical state after disconnects, duplicates, reorder, and gaps.

**Segments:**

- [ ] CP3.1 Add workspace-scoped `sessions`, `session_participants`, and `lanes` with lifecycle and authorization invariants.
- [ ] CP3.2 Add versioned plan steps, dependencies, human assignment, conflict responses, and audit history.
- [ ] CP3.3 Add ordered durable activity events, idempotency, transactional outbox, cursor replay, and gap repair.
- [ ] CP3.4 Add authenticated SSE/realtime subscriptions, presence TTL, comments, and close-on-revocation.
- [ ] CP3.5 Connect the desktop client to snapshot/refetch/replay state rather than optimistic state that cannot roll back.
- [ ] CP3.6 Build the minimal Mission Control surface: participants, lanes, goal, plan, activity, comments, connection, and access states.
- [ ] CP3.7 Test delayed, duplicate, reordered, missing, retried, disconnected, and revoked-client scenarios.

**Evidence:** two-client integration/E2E suite, live outbox/replay tests, realtime authorization/revocation test, and desktop recovery walkthrough.

**Stop if:** realtime is treated as the database, sequence gaps cannot be repaired, plan edits silently clobber one another, or private transcript/source is required for the UI to work.

### CP4 — Private local index, Markdown instructions, and inspectable context

**Outcome:** A participant can search the local repository and inspect exactly what will be supplied to a local agent without sending source to the backend.

**Segments:**

- [ ] CP4.1 Add `packages/index-core` with safe root resolution, ignore policy, path normalization, file hashing, SQLite schema, and rebuild.
- [ ] CP4.2 Add incremental scan/watcher reconciliation with full-scan recovery after missed events or corruption.
- [ ] CP4.3 Add FTS5 lexical search, selected-language symbols, lexical fallback, bounded excerpts, and explainable hit reasons.
- [ ] CP4.4 Add deterministic local discovery for `AGENTS.md`, `CLAUDE.md`, `CODEX.md`, and `OPENCODE.md`.
- [ ] CP4.5 Treat Markdown as untrusted local input; it cannot authorize actions, change roles, bypass redaction, or silently become shared memory.
- [ ] CP4.6 Assemble prompt, plan, instructions, approved memory, lane state, and index hits under explicit budgets and stale/secret exclusion.
- [ ] CP4.7 Build context preview with hashes, ranges, reasons, removal controls, and prompt hash.
- [ ] CP4.8 Add source-boundary instrumentation and scan/retrieval performance baselines.

**Evidence:** temporary repository fixtures, traversal/symlink tests, watcher-loss recovery, retrieval benchmark, preview tests, and network instrumentation.

**Stop if:** the index lives in the repository, source is uploaded to make search work, stale/secret content reaches the agent silently, or parser failure removes lexical fallback.

### CP5 — Local agent adapters and honest capability manifests

**Outcome:** Users can run supported local providers through a common interface without pretending that providers have equivalent capabilities.

**Segments:**

- [ ] CP5.1 Freeze `AgentAdapter`: `detect`, `capabilities`, `start`, `send`, `stop`, and `events`.
- [ ] CP5.2 Define capability fields for structured events, approvals, cancellation, resume, hooks, model selection, transcript export, and local-only behavior.
- [ ] CP5.3 Add deterministic fake provider fixtures for progress, approval, file changes, completion, failure, hang, duplicates, crash, cancel, and resume.
- [ ] CP5.4 Add secure local discovery/launch/termination with executable, argv, cwd, environment allowlist, worktree, and approval display.
- [ ] CP5.5 Implement OpenCode through documented server/ACP interfaces; test approval, status, file changes, cancellation, and disconnect recovery.
- [ ] CP5.6 Implement Codex and Claude Code only through verified structured/documented interfaces; disclose unsupported controls.
- [ ] CP5.7 Add lane UI showing provider, owner, task, state, worktree, snapshot status, and capabilities.
- [ ] CP5.8 Keep native provider details and private transcripts local; publish only normalized shared status/artifacts.

**Evidence:** common contract tests, fake-provider E2E, OpenCode smoke, provider matrix, credential/log redaction, crash/restart tests.

**Stop if:** approval/resume is simulated, process launch escapes the lane worktree, provider internals leak into common contracts, or private transcripts are captured without explicit sharing.

### CP6 — Git worktrees, snapshots, host transport, review, apply, and conflict recovery

**Outcome:** Source moves directly through Git and users can review/apply/resolve changes without silent overwrite or lost work.

**Segments:**

- [ ] CP6.1 Add safe local Git operations: status, diff, worktree, commit/tree, refs, fetch, push, cleanup, and recovery journal.
- [ ] CP6.2 Create one session worktree per lane from a known base commit; reject unsafe roots, dirty default branches, missing objects, and disk failures.
- [ ] CP6.3 Add share preview and immutable snapshot metadata with file decisions, author/device/lane/base/ref/commit/tree, and idempotency.
- [ ] CP6.4 Implement one selected Git-host adapter with auth, ref namespace, CAS/lease, branch protection, rejection, retry, and cleanup behavior.
- [ ] CP6.5 Send only snapshot metadata to the backend; fetch source directly from the Git host.
- [ ] CP6.6 Implement three-way merge preview from common base + local + incoming.
- [ ] CP6.7 Apply only to a clean explicitly selected session worktree; preserve base, local, and incoming sides on conflict.
- [ ] CP6.8 Add recovery states and fault injection for interrupted push/fetch/apply/merge and app termination.
- [ ] CP6.9 Build incoming-changes UI with review/apply/resolve/repair verbs.

**Evidence:** bare-remote tests, real host smoke, clean publish/fetch/apply, stale-base/CAS tests, same-hunk conflict, rename/delete/binary tests, fault injection.

**Stop if:** source is relayed through the backend, a ref can be silently overwritten, apply touches a dirty default branch, or a conflict discards either side.

### CP7 — Shared memory, overlap warnings, notifications, and collaboration UX

**Outcome:** The end-to-end collaboration loop is understandable and useful without turning advisory state into locks or sharing private reasoning.

**Segments:**

- [ ] CP7.1 Complete explicit memory lifecycle: propose, approve, edit, refresh, stale, archive, conflict, provenance, and audit.
- [ ] CP7.2 Resolve anchors after edits, renames, rebases, and merges; exclude stale memory by default with explanations.
- [ ] CP7.3 Add exact-path overlap warnings, then measured symbol/import confidence hints if useful.
- [ ] CP7.4 Add expiring advisory leases for display only; never use them as correctness locks.
- [ ] CP7.5 Derive deduplicated notifications/review queue from durable events.
- [ ] CP7.6 Polish Mission Control, lanes, context, snapshots, conflicts, memory, access, and repair states.
- [ ] CP7.7 Verify keyboard navigation, focus, screen readers, live regions, reduced motion, zoom, long paths, narrow panels, light/dark/high-contrast themes.
- [ ] CP7.8 Run small-team usability sessions; confirm users understand local/shared, published/applied/merged, stale, conflict, and advisory warning language.

**Evidence:** memory/overlap/notification integration tests, accessibility checks, usability notes, cross-workspace privacy tests, and final UI state inventory.

**Stop if:** private transcripts become memory automatically, overlap blocks correctness, stale context reaches agents silently, or UI polish hides recovery/authorization state.

### CP8 — Hardening, operations, packaging, and beta

**Outcome:** A signed beta installs, updates, rolls back, and survives critical product, privacy, security, recovery, and operational scenarios.

**Segments:**

- [ ] CP8.1 Run two isolated desktop clients against a real backend, temporary Git remote/selected host, and deterministic fake agents.
- [ ] CP8.2 Cover install/update, trust, sign-in, invites, roles, revocation, sessions, plans, context, agents, snapshots, conflicts, reconnect, and provider failure.
- [ ] CP8.3 Test account/workspace deletion, export, retention, local index wipe, session archive, migration failure, index corruption, disk full, credential expiry, and update during active work.
- [ ] CP8.4 Run the supported OS/editor/Git matrix; mark unsupported combinations explicitly.
- [ ] CP8.5 Run unit, integration, E2E, load/soak, security, backup/restore, deletion verification, and redaction suites.
- [ ] CP8.6 Complete privacy/data inventory, retention/export/deletion, telemetry, incident, support, provider capability, and known-limitations documents.
- [ ] CP8.7 Complete code signing, artifact provenance, migration strategy, backup/restore, update/rollback, and release notes.
- [ ] CP8.8 Resolve all critical/high security findings and record the final release decision.

**Evidence:** retained critical-E2E receipts, compatibility matrix with actual results, security/threat review, signed artifact, operations runbook, privacy docs, support playbook, and beta pilot report.

**Stop if:** a critical/high security issue remains, source/private transcripts leak by default, a failed Git operation creates uncertainty about snapshot existence, or update/rollback is unsafe.

---

## 5. First Integrated Iteration Gate

This is the first meaningful product milestone before agents and Git synchronization are complete.

- [ ] A trusted desktop workspace opens with a usable normal editor.
- [ ] The bridge connects only after explicit user action and reports the bound workspace.
- [ ] First-party auth selects a workspace through real Postgres-backed state.
- [ ] Repository identity is confirmed from remote/HEAD metadata only.
- [ ] A session/plan/activity record persists across API restart.
- [ ] A client reconnects and repairs state from a durable cursor.
- [ ] Shared memory is proposed/approved under role authorization and persisted by event replay.
- [ ] A changed anchor makes memory stale/unverifiable and excludes it with a reason.
- [ ] Local Markdown instructions are discovered, hashed, bounded, previewed, and removable.
- [ ] Local index hits are explainable and private.
- [ ] Network instrumentation proves no source, Markdown body, prompt, credential, or transcript reaches the backend by default.
- [ ] `progress.md`, `nextsteps.md`, the active plan, and `data-flow.md` record the actual evidence.

**Milestone meaning:** this is a real integrated platform foundation, not the final CodeHaven MVP.

---

## 6. Final MVP Gate

The final MVP is complete only when all of the following are true:

- [ ] Two supported desktop clients install, update, authenticate, trust a workspace, and remain usable offline.
- [ ] Owner invites a second user, assigns a role, and revokes access safely.
- [ ] Users create a session, share a goal/plan, assign lanes, comment, and recover after reconnect.
- [ ] Local indexing/context preview includes instructions, approved memory, and bounded hits while excluding stale, ignored, and likely-secret content.
- [ ] OpenCode completes the tested local structured lifecycle; Codex and Claude Code disclose and enforce their actual capabilities.
- [ ] Every lane runs in an isolated local worktree with local credentials and no backend source upload.
- [ ] A user previews and publishes an immutable Git snapshot; a teammate fetches, reviews, and applies it through the selected host.
- [ ] Same-hunk and related conflicts preserve both sides and the common base for manual resolution.
- [ ] Presence and overlap warnings are advisory and expire safely.
- [ ] Shared memory is explicit, attributable, anchored, freshness-aware, and never transcript-derived without publication.
- [ ] Security, privacy, retention, deletion/export, backup/restore, signing, support, incident, and release docs are complete.
- [ ] Every checkpoint has an evidence bundle and an accepted exit decision.

---

## 7. Task Execution Protocol

### One task means one reviewable unit

Every task must name:

- owning package/app/module;
- exact files to create or modify;
- input/output contract and invariant;
- narrow test or fixture;
- full-check command after the narrow test;
- documentation/ADR impact;
- stop condition and recovery path.

### Required task loop

1. Read `progress.md`, this roadmap, the relevant checkpoint plan, and local instructions.
2. Inspect the current code, callers, tests, and recent diff before editing.
3. If behavior is new or changed, write the narrow failing test/fixture first.
4. Implement the smallest complete change.
5. Run the narrow test and fix failures based on evidence.
6. Run typecheck/lint/format/build as appropriate.
7. Review the diff for secrets, source upload, unsafe process execution, authorization gaps, stale docs, and accidental coupling.
8. Update the evidence/status document only with verified results.
9. Make one logical conventional commit only when the user authorizes commits.
10. Create a handoff with completed, pending, discoveries, relevant files, and the exact next command.

### Failure rule

Do not repeat a failed command unchanged. Read the error, re-read the affected code, identify the cause, then change the approach. After three unsuccessful attempts at the same blocker, stop and report the blocker rather than weakening tests or inventing a workaround.

### Documentation rule

`progress.md` is the verified status record. This roadmap is the complete sequence and exit contract. `nextsteps.md` is the immediate integration plan. Architecture files and ADRs change when boundaries or locked decisions change. No document is allowed to turn a written task into a claimed result.

---

## 8. Standard Verification Commands

### Local platform checks

```bash
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
node node_modules/@biomejs/biome/bin/biome format .
```

### CI/release checks

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

On the current Windows development environment, bridge-dependent Unix-socket tests are expected to fail because the bridge requires POSIX socket permissions. Do not weaken them; CI on Linux is the proving environment until a deliberate cross-platform bridge design exists.

---

## 9. Open Decisions

These decisions require the human owner and must not be invented by an agent:

1. Editor long-term home: separate fork repository or current vendored working tree.
2. Real GitHub organization/team slug for `CODEOWNERS`.
3. Security-reporting address for `SECURITY.md`.
4. First supported Git host for CP6.
5. Realtime provider beyond the current SSE-first working default.
6. Initial OS/editor support matrix after CP0 spikes.
7. Priority parser languages after CP4 fixture/benchmark evidence.

An agent may recommend a default, but must record it as an open decision and stop before implementing a choice that changes scope or invalidates existing work.

---

## 10. Definition of Done for the Entire Roadmap

The roadmap is complete only when the final MVP gate passes, the complete critical E2E run is retained, the supported matrix contains actual results, no critical/high security findings remain, and the user can explain:

- what stays on each participant’s machine;
- what metadata the backend stores;
- what “shared,” “published,” “reviewed,” “applied,” “merged,” “private,” and “stale” mean;
- how agent capabilities differ;
- how to recover a failed push/apply/merge;
- how to remove or refresh stale context and memory;
- how to revoke access and delete/export workspace data.

Until then, report the current checkpoint and evidence—not a percentage-complete number.
