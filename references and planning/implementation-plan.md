# Co-Session IDE — Developer Implementation Plan

**Status:** implementation-ready planning baseline  
**Working name:** Co-Session IDE (internal codename; public name clearance pending)  
**Date:** 2026-10-18

This plan decomposes the product into independently verifiable phases. Implement in order; do not start a later phase until the preceding gate passes. Keep the editor fork separate from the platform monorepo. Detailed module boundaries and data-flow decisions are in `architecture-blueprint.md`.

## Phase status

The checkboxes below are the **tasks** of a phase, not its status. This table is the status.

| Phase | State | Notes |
|---|---|---|
| 0 — name, legal, product boundary, repository setup | **in progress** | `docs/architecture/` now holds seven documents and `docs/adr/` holds two ADRs. Still missing from the evidence bundle: signed acceptance, the supported editor/OS/Git-host matrix, the two spikes, and the clickable prototype. |
| 1 — platform skeleton and local extension shell | **in progress** | The toolchain, the versioned contracts, the extension shell, and the local bridge are implemented, reviewed, and pushed. The exit gate stays open while the editor-hosted smoke tests and the CI artifacts (CP1.5) are missing. |
| 2 — identity, workspace, invitations, authorization | **in progress** | Schema, auth/device sessions, the role matrix and invitations are built and tested. Repository identity confirmation is not started, and no Postgres adapter has run against a real database. |
| 3 … 8 | **not started** | Phase 3 is modelled in `packages/collaboration-domain` as a pure domain only: no persistence, no transport, no server. |

## Global implementation rules

- Preserve the upstream editor core. Product features belong in the extension/local bridge unless a documented extension API gap proves a minimal core patch necessary.
- Source stays on participant machines and the user-selected Git remote. Server stores collaboration metadata only. Local agents use the participant’s own installations, credentials, and approval controls.
- No source file is silently overwritten. All incoming code changes are immutable snapshots based on a known commit; preview and three-way merge before apply; preserve both sides on conflict.
- Treat CLI integrations by demonstrated capability, not by marketing label. OpenCode is the first full structured adapter; Codex and Claude Code adapters disclose supported event/control features; generic agents receive terminal-only support.
- Local index is a cache, not a synchronization channel. Context sent to an agent is bounded, attributable, and user-inspectable.
- Every write endpoint and real-time channel is workspace-scoped, authenticated, authorized, idempotent where retried, and tested for tenant isolation.
- Add an ADR when changing a decision in the architecture blueprint. Update adapter compatibility and data-flow documentation with the code.

## Phase 0 — Name, legal, product boundary, and repository setup

**Goal:** reduce irreversible product and distribution risk before code investment.

### Tasks

- [ ] Use “Co-Session IDE” as internal codename only; run trademark, company-name, domain, package, marketplace, and app-store review before public naming.
- [ ] Decide whether first release must be a full branded VS Code fork or whether an extension on an existing compatible editor is enough to validate collaboration. Prototype both distributions before broad fork customization.
- [ ] Create two repos: editor fork tracked against upstream and platform monorepo. Establish ownership, branch protections, CODEOWNERS, security reporting, dependency update policy, and versioning.
- [ ] Add root `AGENTS.md` with architecture constraints, testing commands, no-secret rules, and links to the architecture blueprint and threat model.
- [ ] Record ADRs: local-first privacy, Git snapshot synchronization, modular monolith, agent adapter capabilities, local index strategy, editor fork strategy, and first Git provider.
- [ ] Choose first supported OS set and Git host based on a prototype, not assumption.
- [ ] Build a clickable workflow prototype for invite → session → lanes/plan → snapshot review → conflict resolution.

### Exit gate

- [ ] Product owner accepts MVP exclusions, data-flow diagram, public-name gate, and the first supported editor/OS/Git-host matrix.
- [ ] A small engineering spike confirms the selected editor distribution can bundle/update the first-party extension and use the required local process APIs.
- [ ] A Git spike pushes/fetches an isolated session ref using the intended credential mechanism without sending repository blobs through the application backend.

## Phase 1 — Platform skeleton and local extension shell

**Goal:** establish buildable, observable seams before implementing product behavior.

### Suggested structure

```text
co-session-platform/
  apps/desktop-extension/
  apps/local-agent-bridge/
  apps/api/
  packages/contracts/
  packages/collaboration-domain/
  packages/db/
  packages/git-sync/
  packages/index-core/
  packages/agent-core/
  packages/context-core/
  tests/integration/
  tests/e2e/
```

### Tasks

- [ ] Configure TypeScript, pnpm workspaces, lint/format/typecheck, unit test runner, API schema validation, build artifacts, and CI. Keep editor repo build tooling separate.
- [ ] Create runtime-validated versioned contracts for IDs, roles, sessions, lanes, plan steps, events, agent capability manifests, index hits, snapshots, and error envelopes.
- [ ] Implement extension activation, workspace detection, Mission Control view, status bar, sign-in placeholder, and graceful no-workspace/offline states.
- [ ] Implement a local bridge protocol over a restricted local IPC channel. Authenticate the extension-to-bridge connection; validate message schemas; bind process launches to approved workspace/cwd.
- [ ] Add structured logs with redaction tests. No prompt/source/secrets/token values in logs.
- [ ] Pin editor API/build versions and run extension smoke tests against the selected fork build in CI.

### Tests and exit gate

- [ ] Unit: contracts reject malformed IDs, unknown event versions, illegal role values, invalid paths, and oversized payloads.
- [ ] Integration: extension ↔ local bridge handshake succeeds; unauthorized local client cannot issue process/Git commands.
- [ ] E2E: open empty window, normal workspace, multi-root workspace, and untrusted workspace; UI remains usable and no process starts without an explicit user action.

## Phase 2 — Identity, workspace, invitations, and authorization

**Goal:** make secure membership the first complete backend workflow.

### Backend modules

- [ ] Implement Identity & Access, Workspace, Invitation, and Audit modules behind operations/interfaces; keep persistence out of UI/API route code.
- [ ] Add PostgreSQL schema/migrations for users, devices, workspaces, memberships, repository links, invitations, and audit events.
- [ ] Implement auth session refresh/revocation, device sign-out, Owner/Editor/Commenter/Viewer action matrix, invitation expiration/use limits, and immediate membership revocation.
- [ ] Generate high-entropy invite tokens, store hashes only, show raw code once, and prevent codes entering logs/analytics.
- [ ] Implement API rate limits and uniform error responses; enforce workspace membership in every REST and real-time subscription path.
- [ ] Implement repository identity preview/confirmation using local Git metadata; do not upload source to identify repository.

### Tests and exit gate

- [ ] Unit: invite hash/expiry/one-use logic, role matrix, revocation rules, idempotency.
- [ ] Integration: create workspace → invite → accept → revoke using actual database and auth provider test environment.
- [ ] Security tests: every role attempts every operation; cross-workspace IDs do not leak existence or data; a removed member's next request is refused and `POST /v1/realtime/ticket` re-reads live membership at mint time. (The socket-close half of this — a revoked socket that cannot continue receiving data — moved to Phase 3, where a transport exists; see `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`.)
- [ ] E2E: owner invites a second account; code is single-use, expires, and can be revoked; invite is not accepted by unauthenticated/unauthorized user.

## Phase 3 — Session, plan, lanes, activity, and realtime

**Goal:** deliver the collaborative control plane without sharing source yet.

### Tasks

- [ ] Implement Session lifecycle and membership; persist one base commit and session policy.
- [ ] Implement lane records owned by a human participant, local agent status, and explicit private/shared lane fields.
- [ ] Implement shared plan/steps with owner/status/dependency, optimistic versions, and audit history.
- [ ] Implement ordered durable activity events and transactional outbox; deliver WebSocket events only after commit.
- [ ] Implement presence and active-file hints as expiring ephemeral state, distinct from durable activity.
- [ ] Implement comments anchored to plan items/activity and a versioned anchor model for paths/diffs.
- [ ] Client uses event cursors, deduplicates event IDs, detects sequence gaps, fetches replay, and reconnects with bounded backoff.
- [ ] Mission Control displays participants, lanes, plan, status, activity, and comments; do not expose private agent transcript.

### Tests and exit gate

- [ ] Unit: session state transitions, plan optimistic concurrency, event sequencing, outbox retry, comment authorization.
- [ ] Integration: concurrent plan edits return explicit version conflict rather than last-write-wins.
- [ ] Realtime: duplicate, reordered, delayed, and missing event delivery is repaired using durable replay.
- [ ] Revocation: a member removed while connected stops receiving authorized realtime data within the short refresh boundary — the socket is reauthorized or closed, not left to expire. (Carried from Phase 2; `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md`.)
- [ ] E2E: two clients see session/plan/comment updates; disconnect/reconnect restores state; viewers cannot mutate.

## Phase 4 — Local code index and context assembly

**Goal:** give agents relevant local context without making source cloud data.

### Tasks

- [ ] Implement `RepositoryIndex` interface, SQLite schema/versioning, workspace identity, safe scanner, configurable exclusions, and index status UI.
- [ ] Use VS Code file system APIs/watchers where possible. Include watcher loss detection and Git/hash reconciliation; do not assume watcher events are complete.
- [ ] Implement lexical FTS5 indexing, path/name ranking, bounded excerpt retrieval, and explainable search hits.
- [ ] Add Tree-sitter adapter for a deliberately chosen priority-language set. Preserve lexical fallback for unsupported languages and parse-error files.
- [ ] Implement incremental update/debounce, delete/rename handling, Git branch/HEAD change detection, rebuild, cancellation, and database migration recovery.
- [ ] Implement context builder for repo instruction files, approved shared memory, session goal/plan, index hits, token/byte budget, and stale-hash verification.
- [ ] Add explicit context preview showing included file path/range, source (memory/index/instruction), and reason; allow exclusion before agent launch.
- [ ] Add likely-secret detection/redaction and prove source is not sent to backend by default through network instrumentation tests.

### Tests and exit gate

- [ ] Unit: ignore rules, path traversal/symlink boundaries, secret redaction, query rank, token budgets, stale-hit removal.
- [ ] Integration: create/modify/rename/delete files; reconcile missed watcher events; reopen after schema update; compare search results to expected fixtures.
- [ ] E2E: workspace files never appear in backend requests; user sees context preview; excluded file is absent from agent input; index can be deleted and rebuilt.
- [ ] Performance: measure first scan, incremental edit, memory/SQLite size, and query latency on small/medium/large fixture repos; establish baseline thresholds before optimization.

## Phase 5 — Local agent bridge and three provider adapters

**Goal:** support local agent work with honest, testable capability differences.

### Tasks

- [ ] Finalize common adapter contract and capability manifest: detect, start, events, send, stop, resume, approvals, hooks, model selection, transcript handling.
- [ ] Implement local executable discovery and user-confirmed launch. Prevent shell interpolation; construct argument arrays; validate cwd; support OS-specific process termination.
- [ ] Implement OpenCode adapter first using supported server/ACP event mechanisms; test version compatibility and approval/tool state mapping.
- [ ] Implement Codex adapter using a supported structured interface where feasible; preserve user approval semantics; do not parse unstable terminal text for core correctness.
- [ ] Implement Claude Code adapter with documented hooks/CLI status support; do not silently capture/share transcripts.
- [ ] Add generic terminal-only mode and UI labels for unsupported structured capabilities.
- [ ] Map provider events to normalized lane events: queued/running/waiting-approval/blocked/completed/failed; retain original provider event locally for diagnostics only.
- [ ] Add agent process crash recovery, user cancel, restart/resume where provider allows, and safe shutdown.
- [ ] Add a fake adapter protocol fixture to make CI deterministic; real CLIs are opt-in developer smoke tests and never require a paid model in ordinary CI.

### Tests and exit gate

- [ ] Contract tests run against fake provider fixtures and captured sanitized protocol fixtures.
- [ ] Security tests verify provider credentials stay in OS/provider-owned storage; prompt and environment values never enter logs/backend.
- [ ] E2E: each adapter is detected/launched locally; event and approval states display correctly; stop/cancel works; unsupported capability is visibly unavailable.
- [ ] Manual smoke matrix records OS, provider version, install path, event support, approval support, resume support, and known limitations.

## Phase 6 — Git worktrees, snapshot transport, apply, and conflict UX

**Goal:** safely synchronize source changes between local computers using Git.

### Tasks

- [ ] Implement local Git adapter with safe argument invocation, repo-root verification, worktree lifecycle, status, diff, commit/tree creation, fetch/push, and cleanup.
- [ ] Use a dedicated session worktree per lane by default; document exceptional same-worktree cases as unsupported.
- [ ] Implement share preview: tracked/untracked changes, ignored files, likely secrets, large/generated files, and explicit confirmation.
- [ ] Implement snapshot record with base commit, lane, author/device, ref, commit/tree IDs, and idempotency token.
- [ ] Implement chosen Git-host auth/ref adapter; enforce push lease/CAS when available; handle branch protection and permission errors without losing local snapshot.
- [ ] Implement peer fetch, ancestry validation, isolated three-way merge preview, clean apply, conflict preservation, manual resolution, and new merge record.
- [ ] Implement recovery UI for interrupted publish/apply/merge, remote rejection, stale base, missing object, duplicate delivery, and revoked membership.
- [ ] Never auto-apply into dirty default branch. Make accepted snapshot and resulting merge visible in source control/activity.

### Tests and exit gate

- [ ] Integration runs with a temporary bare Git remote: clean non-overlapping changes, same-file different hunk, same-hunk conflict, rename/delete, binary file, untracked file, failed push, and stale base.
- [ ] Concurrency: two clients publish from same base; compare-and-swap detects race; both snapshots remain recoverable.
- [ ] E2E: client A publishes, client B receives metadata/fetches, reviews, applies a clean change; a conflicting change shows both versions and does not overwrite either worktree.
- [ ] Fault injection: kill app during push/apply/merge; restart resumes or offers explicit repair without corrupting refs.
- [ ] Validate supported Git-host auth flow, ref behavior, cleanup, and branch protection with a real test repository before claiming product support.

## Phase 7 — Shared memory, overlap warnings, and collaboration polish

**Goal:** turn the session into an effective team workspace without automating judgment.

### Tasks

- [ ] Implement shared memory proposal/approval/edit/archive with author, source, confidence, and file/symbol/commit anchors.
- [ ] Implement anchor freshness resolver and stale status; stale memory is excluded from default agent context.
- [ ] Implement active-file and planned-path indicators with TTL; reconcile disconnects and expiry.
- [ ] Implement overlap warnings using exact paths first; add symbol/import adjacency as advisory confidence-weighted hints after measured usefulness.
- [ ] Implement optional advisory lease with expiry, owner display, and override; never make it a correctness lock.
- [ ] Add explicit “share this status/artifact” controls; avoid private transcript publication by default.
- [ ] Add notifications and review queue for incoming snapshots, plan assignments, approvals, conflicts, and stale memory.

### Tests and exit gate

- [ ] Unit: anchor invalidation, lease expiration, overlap scoring, permissions for memory, explicit sharing flags.
- [ ] Integration: merged/renamed files stale the correct anchors; lease cleanup on disconnect and timeout.
- [ ] E2E: two lanes target same path and see warning; different paths do not block; memory approved by owner appears in teammate context and goes stale after relevant edit.
- [ ] Usability test with small teams verifies that warnings are actionable and not mistaken for hard locks or instant synchronization.

## Phase 8 — End-to-end hardening and beta release

**Goal:** prove the whole loop, operational recovery, privacy, and distribution.

### Required end-to-end scenarios

1. **First run:** install supported editor build, sign in, trust workspace, configure local Git provider and one agent; no cloud source upload occurs.
2. **Invite:** owner creates constrained expiring invite; second user accepts; owner revokes; revoked client loses future access.
3. **Collaborate:** both users enter session, view shared plan/activity, create separate lanes, see presence, assign tasks, and leave private transcripts private.
4. **Agent context:** agent receives user prompt + allowed repo instructions + shared approved memory + relevant bounded local index hits; user inspects context; no stale/ignored/secret file leaks.
5. **OpenCode:** local structured session starts, emits status/tool/approval updates, awaits local approval, resumes, and completes.
6. **Codex and Claude Code:** each adapter runs through documented capabilities; UI accurately labels limitations; provider-specific accounts remain local.
7. **Clean synchronization:** A edits in worktree, previews and publishes snapshot; B receives durable event after reconnect, fetches and reviews, applies, and sees resulting source control state.
8. **Overlap/conflict:** simultaneous edits to same and adjacent files produce advisory overlap; same-hunk conflict preserves both copies and supports manual resolution.
9. **Offline recovery:** disconnect before/after event commit and during push; reconnect replays durable events exactly once logically and does not duplicate merge or lose snapshot.
10. **Security boundary:** Viewer/commenter/editor/owner checks, cross-workspace access attempts, invite brute-force rate limits, socket revocation, secret redaction, and safe process launch pass.
11. **Data lifecycle:** account/workspace deletion, data export, retention expiry, local index wipe, and session archive behave as documented.
12. **Upgrade/failure:** app update during active session, DB migration failure, index corruption, disk full, Git credential expiry, remote ref rejection, and provider crash recover with actionable messaging.

### Test pyramid and environments

- **Unit:** domain invariants, index ranking/filtering, path security, merge decisions, context filtering, adapter normalization, permissions.
- **Integration:** PostgreSQL migrations/transactions, outbox/realtime replay, Git bare remote/provider adapter, SQLite index, local bridge IPC, agent fake protocol.
- **E2E:** two isolated desktop clients, real backend, temporary Git remote, deterministic fake agents; test online/offline and Windows/macOS/Linux supported matrix.
- **Manual provider smoke:** opt-in tests with installed OpenCode/Codex/Claude Code; no hidden paid-model requirement; sanitize logs and test data.
- **Load/soak:** many sessions, reconnect storms, event fanout, presence expiry, indexing large repository, slow Git host, long-lived session cleanup.
- **Security:** tenant isolation, authz matrix, rate limits, local IPC spoofing, path traversal/symlinks, secret and prompt leakage, dependency/code signing, backup restore, deletion verification.

### Release gates

- [ ] No known silent data-loss path; every snapshot/apply failure has a deterministic recovery path.
- [ ] No critical/high unresolved security findings; threat model reviewed; workspace trust and local execution prompts pass.
- [ ] E2E critical paths pass on all supported OS/editor/Git provider versions.
- [ ] Data inventory, privacy policy, retention, export/deletion, telemetry opt-in, and incident process are ready.
- [ ] Clean editor build, extension installation/update, code signing, auto-update rollback, and upstream update strategy tested.
- [ ] Beta documentation clearly explains snapshot latency, local agent setup, agent capabilities, source location, private/shared context, and Git conflict behavior.

## Day-to-day coding-agent workflow

For every implementation task, the human should ask the coding agent to:

1. Read root `AGENTS.md`, this plan, architecture blueprint, and relevant ADRs first.
2. Name the module/interface being changed and describe its invariant and test seam.
3. Implement one phase checklist item only; avoid changing editor core absent an approved ADR.
4. Add unit/integration coverage at the module boundary; update end-to-end tests when a user-visible workflow changes.
5. Run the narrow test first, then package/CI checks specified in `AGENTS.md`; report exact checks and failures.
6. Review the diff for secrets, source uploads, authorization gaps, unsafe process execution, and accidental cross-module imports.
7. Update phase checkbox, compatibility matrix, and architecture/ADR docs when behavior or a boundary changes.

The coding agent must not mark a phase complete on code presence alone; the exit tests and the relevant user-visible workflow must pass.

## Definition of the first usable MVP

The MVP is done when two people on supported computers can invite one another, open the same session, coordinate separate local OpenCode/Codex/Claude Code lanes, see a human-approved shared plan and safe code-context results, publish and review Git-backed snapshots, apply clean changes, resolve conflicts without lost work, and recover after disconnects—while the app backend never receives repository source by default.

