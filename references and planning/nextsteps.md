# CodeHaven First Integrated Iteration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the currently proven pure-domain slices and partially built platform into the first integrated CodeHaven iteration: a real, authorized, durable collaboration control plane with persisted shared memory and a private local context foundation, while keeping repository source, prompts, transcripts, credentials, and local Markdown instructions on the participant’s machine by default.

**Architecture:** CodeHaven is a VS Code-derived desktop IDE with a first-party extension and local bridge on each participant’s machine, connected to a modular TypeScript/Node backend. PostgreSQL owns workspace and collaboration metadata; Git owns source history and snapshot contents; local SQLite will own the private code index; local agents remain local. This plan does not introduce automatic cross-package wiring into the pure domain: integration happens at authenticated application boundaries, through versioned contracts, durable events, ports, and explicit user actions.

**Tech Stack:** TypeScript 6, Node.js 26, pnpm workspaces, ESM with `nodenext`, Zod contracts, `node:http`, PostgreSQL 16, injected SQL executors, Unix-domain-socket bridge, VS Code extension APIs, local SQLite/FTS5 for CP4, and `node --test`.

**Spec:**

- `progress.md` — verified implementation record and current evidence
- `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` — active waves A–F
- `references and planning/development-roadmap-and-checkpoints.md` — checkpoint scope and exit gates
- `references and planning/architecture-blueprint.md` — product architecture and repository boundaries
- `docs/architecture/product-boundary.md` — product outcome and privacy boundary
- `docs/architecture/data-flow.md` — current implementation/design flow
- `docs/architecture/memory-coordination-integration.md` — the actual memory/coordination seam

## Global Constraints

- The backend never receives repository source, prompts, private transcripts, provider credentials, or shell output by default.
- Local agent execution uses an argument array, never a shell string, and only inside a trusted workspace after explicit user approval.
- `packages/contracts` owns every wire shape and validates it at runtime on both ends.
- Every write endpoint and realtime channel is authenticated, workspace-scoped, authorized, idempotent where retries are possible, and covered by tenant-isolation tests.
- PostgreSQL is the durable source of truth for workspace and collaboration metadata; realtime is notification and presence delivery only.
- Git is the source movement mechanism. The backend records ref/commit/tree metadata, not ordinary source blobs.
- Shared memory is explicit, attributable, reviewable, anchored, freshness-aware, and never an automatic transcript dump.
- The four canonical roles are `owner`, `editor`, `commenter`, and `viewer`.
- The permissive memory policy is not acceptable in a production path. The role-aware `authorizeMemoryScope` rule must be the only memory authorization implementation.
- The editor fork remains close to upstream. Product behavior belongs in `apps/desktop-extension` and `apps/local-agent-bridge` unless a new ADR approves a minimal core patch.
- A document, test, or status table is not evidence by itself. A gate closes only after its command or user-visible workflow actually runs and passes.
- Do not commit, push, deploy, publish, or alter external services as part of this plan unless separately authorized.

---

## 1. Product Definition and Current Reality

### 1.1 What CodeHaven is

CodeHaven / Co-Session IDE is a desktop collaboration environment for small teams where each person keeps a local checkout and runs their own coding agent locally. The product coordinates people, sessions, plans, lanes, comments, activity, memory, and review state without becoming a cloud source-code filesystem or remote agent runner.

The intended user loop is:

1. Sign in and join a workspace through a constrained, expiring invitation.
2. Open the same session and agree on a human-approved plan.
3. Run separate local agent lanes in isolated worktrees.
4. See attributable status, presence, comments, and explicitly shared artifacts, not private transcripts by default.
5. Inspect the bounded local context that will be supplied to an agent.
6. Publish an immutable Git snapshot for review.
7. Fetch, preview, apply, or manually resolve incoming changes without losing either side.
8. Recover from disconnects, retries, provider failure, and interrupted Git operations.

### 1.2 What is already real

The following are implemented as code and locally verified:

- `packages/contracts`: runtime-validated identity, coordination, memory, bridge, capability, event, logging, and context-manifest contracts.
- `packages/collaboration-domain`: pure coordination engine, claims, handoffs, checkpoints, replay, session/lane model, durable-first delivery model, and role/action authorization seam.
- `packages/memory-core`: event-sourced memory projection, replay, conflict sets, graph projection, anchor freshness, MemPalace import/export, and policy interface.
- `packages/context-core`: bounded memory selection, context preview, exclusion reasons, manifests, prompt rendering, and prompt hashing.
- `apps/local-agent-bridge`: authenticated local IPC, safe argument-array process launch, local Git commands, and `LocalWorkspaceState` production for freshness checks.
- `apps/desktop-extension`: activation shell, workspace/trust states, collaboration placeholders, status bar, bridge client, and bridge lifecycle management.
- `apps/api`: first-party identity routes, device sessions, workspace/member/invitation/audit routes, authorization wiring, realtime-ticket minting, and a complete Postgres adapter surface behind ports.
- Integration tests that compose the memory and coordination domains in-process and verify the narrow `kind: "memory"` resource seam.

### 1.3 What is not yet product integration

The pure-domain code is coherent, but the product is not yet connected end to end:

- Postgres adapters have not run against a real database.
- CP2.5 repository identity confirmation is not implemented.
- CP3 sessions, lanes, plans, durable activity, outbox, replay, and realtime transport are not persisted or exposed through the API.
- Memory items, anchors, and memory events have no durable tables or API routes.
- The role-aware memory authorization rule has no production consumer; the permissive default remains in the memory selection path.
- The local index and retrieval layer do not exist; `localIndexHits` is empty.
- Agent adapters, lane worktrees, Git snapshot publication, review, apply, and conflict recovery are not implemented.
- The editor-hosted smoke tests are written but have not executed.
- The CP0 human evidence decisions and CP1.5 editor distribution decision remain open.

### 1.4 What the first integrated iteration means

The first integrated iteration is complete when one real desktop client can authenticate, select a workspace, use a real Postgres-backed collaboration control plane, recover durable state through replay, persist and authorize shared memory, read local repository instructions and context without uploading their contents, and show the resulting state in the extension shell. It is **not yet the full MVP**.

The first iteration does not claim:

- a working OpenCode/Codex/Claude Code adapter;
- isolated session worktrees and Git snapshot transport;
- two-user source review/apply/merge/conflict recovery;
- complete Mission Control UX;
- CP7 shared-memory polish or CP8 beta readiness.

Those remain later checkpoints and are explicitly listed in §8.

---

## 2. Integration Completion Contract

The app and the repository’s Markdown-based project guidance are considered integrated only when the following boundaries are true.

### 2.1 Desktop app ↔ local bridge

**Required behavior:**

- The extension paints a usable normal-editor shell before connecting to anything.
- Connecting is an explicit user action and is refused in an untrusted workspace.
- The bridge authenticates the client, binds it to the workspace, validates every frame against `packages/contracts`, and rejects unknown commands.
- Process launch receives `{ executable, argv, cwd, approvedBy: "user" }`; no shell command string is accepted.
- Bridge death, disconnect, trust refusal, and disposal close transports and leave recoverable state.

**Evidence:** bridge protocol tests, bridge integration tests, redaction tests, and the five CP1.5 editor-hosted states run in CI.

### 2.2 Desktop app ↔ API ↔ Postgres

**Required behavior:**

- The desktop obtains a first-party authenticated device session; client-supplied identity headers cannot create a session in normal configuration.
- Workspace and member operations are authorized by the shared action matrix, not by hidden UI controls.
- Every workspace-owned row carries `workspace_id`; tenant isolation is enforced by API authorization and RLS.
- State is persisted before it is broadcast.
- A client can reconnect using a cursor and recover canonical state without duplicate logical events.

**Evidence:** live Postgres tests using a non-superuser role, API route tests, RLS tests, realtime replay tests, and two-client integration tests.

### 2.3 Desktop app ↔ local Markdown instructions

Repository Markdown files are local project inputs, not backend records. The first implementation must support the existing instruction-file convention without inventing a second remote configuration system.

**Required behavior:**

- The extension/bridge discovers instruction files from the trusted workspace only. Initial supported names are `AGENTS.md`, `CLAUDE.md`, `CODEX.md`, and `OPENCODE.md`; discovery is deterministic and ordered from repository root toward the current workspace path.
- Files are read through the local workspace boundary. Absolute paths, traversal paths, symlinks that resolve outside the workspace root, generated files, and files outside the selected workspace are rejected.
- The loader returns bounded local entries containing path, line range, content hash, category `instruction`, and reason. It may carry content only to the local prompt assembler; it must not send Markdown contents to the API or logs.
- A Markdown instruction file is treated as untrusted repository input. It can guide a local agent but cannot change role authorization, disable redaction, authorize a process launch, approve a memory, or override a user confirmation.
- The context preview shows which instruction files were included, their hashes, bounded line ranges, and exclusion reasons. The user can remove an instruction entry before an agent run.
- Project Markdown is not silently promoted into shared memory. A user may explicitly create a memory proposal or shared session artifact from selected text, subject to contracts, role policy, provenance, redaction, and anchor freshness.
- Provider-native files remain provider-native. CodeHaven reads them for local context but does not rewrite them or inject hidden configuration into another provider’s runtime.

**Evidence:** local fixture repositories containing nested instruction files, conflicting provider files, traversal attempts, outside-root symlinks, oversized Markdown, secret-like content, changed-file hashes, preview removal, and a network-instrumentation assertion that no Markdown body reaches the backend.

**Non-goal:** this plan does not make `progress.md`, `nextsteps.md`, or any planning document a runtime source of truth for the app. Those files govern engineering work. The product’s local instruction loader reads repository guidance files only when preparing an agent context package.

### 2.4 Markdown/project-record synchronization

The project documents remain human-readable evidence and planning records. They are kept consistent with the app through an explicit maintenance loop:

1. Code changes land with tests.
2. The relevant checkpoint evidence command runs.
3. `progress.md` records only the verified result, known gaps, and exact command output summary.
4. `nextsteps.md` is updated only when dependencies, gates, or decisions change.
5. Architecture/ADR documents are updated when an interface or locked decision changes.
6. No document is updated to “done” before the underlying gate runs.

This is intentionally not a bidirectional runtime sync. A Markdown edit cannot mutate database state, permissions, memory lifecycle, or app behavior without an explicit implementation change and tests.

---

## 3. File and Module Map

The implementation should preserve the repository’s existing boundaries rather than adding cross-layer shortcuts.

| Area | Files/modules | Responsibility in this plan |
|---|---|---|
| Contracts | `packages/contracts/src/memory-policy.ts`, `schemas.ts`, `events.ts`, `coordination.ts`, `bridge.ts` | Stable wire and policy interfaces for memory, context, events, and bridge commands. |
| Authorization | `packages/collaboration-domain/src/identity/authorize.ts`, `memory-scope.ts` | One role-aware decision rule for API and memory operations. |
| Domain | `packages/collaboration-domain/src/engine.ts`, `session.ts`, `lanes.ts`, `delivery.ts` | Pure invariants, durable-event shape, replay/cursor behavior. |
| Database | `packages/db/migrations/*`, `packages/db/src/*` | Versioned tables, RLS, migration runner, injected executor. |
| API ports/adapters | `apps/api/src/ports.ts`, `apps/api/src/adapters/*`, `apps/api/src/server.ts`, `apps/api/src/realtime.ts` | Authenticated services, Postgres composition, HTTP routes, durable-first delivery. |
| Memory | `packages/memory-core/src/*` | Projection, replay, freshness, conflict sets, selection policy. |
| Context | `packages/context-core/src/*` | Instruction loader output, local index hits, preview, manifest, prompt hash. |
| Local bridge | `apps/local-agent-bridge/src/workspace-state.ts`, `commands/*`, new local context command module | Workspace boundary, Markdown discovery, local hashes, agent-context handoff. |
| Desktop extension | `apps/desktop-extension/src/extension.ts`, `shell/*`, new collaboration/context view modules | Authentication state, preview surface, explicit commands, offline/reconnect states. |
| Tests | `apps/*/test`, `packages/*/test`, `tests/integration`, `tests/e2e` | Unit, live DB, privacy, two-client, and editor-hosted evidence. |
| Governance docs | `progress.md`, `references and planning/nextsteps.md`, active plans, ADRs | Verified status, execution order, decisions, and evidence; never runtime authority. |

---

## 4. Ordered Implementation Waves

Wave A is the first gate. Wave C may proceed independently of A/B because it is a package-level authorization correction. Waves D–F consume the earlier interfaces in order.

### Wave A — Prove the existing persistence layer in CI

**Outcome:** The ten Postgres ports and seven migrations run against real PostgreSQL under a non-superuser role, and CI fails loudly on unexplained skips.

**Files:**

- Create/modify: `.github/workflows/*` for a `postgres:16` service and non-superuser `DATABASE_URL`.
- Modify: `package.json`, CI scripts, and test setup only where the existing commands need a real database.
- Test: `apps/api/test/adapters/postgres-ports-live.test.ts`, `packages/db/test/*`, `apps/api/test/*`.

**Interfaces:**

- Consumes: `createPostgresPortsFromUrl`, `packages/db` migration runner, RLS context helpers.
- Produces: a CI evidence bundle proving migrations, all ten ports, RLS, invitation atomicity, account/session behavior, and zero unexplained skips.

- [ ] **A1. Add the Postgres service and non-superuser role.** Use PostgreSQL 16; do not use a superuser or `BYPASSRLS` role for the application test connection.
- [ ] **A2. Run migrations and the live adapter suite with `DATABASE_URL` set.** Keep the existing fake-pool tests; they verify statement shape while the live suite verifies database behavior.
- [ ] **A3. Fix only adapter/schema defects found by the real engine.** If a failure requires changing a port’s semantics, stop and record it as a design finding instead of silently changing the domain contract.
- [ ] **A4. Make gated tests fail when they skip despite `DATABASE_URL` being present.** This prevents another vacuous green gate.
- [ ] **A5. Run the full platform verification commands.**

Run:

```bash
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

**Gate:** all live Postgres tests execute and pass with no unexplained skips; all current non-Windows suites remain green; the known Windows Unix-socket limitation remains documented rather than weakened.

### Wave B — Finish CP2 and make identity usable by the desktop app

**Outcome:** The desktop can establish a real user/workspace identity and repository link without uploading source, and CP2 has a complete evidence bundle.

**Files:**

- Modify: `apps/local-agent-bridge/src/commands/git.ts` and bridge command registration for local remote/HEAD metadata.
- Modify: `packages/contracts/src/bridge.ts` and relevant ID/DTO modules for repository identity result/error shapes.
- Modify: `apps/api/src/server.ts`, auth/workspace services, and route tests only where CP2.5 needs an endpoint.
- Modify: `apps/desktop-extension/src/shell/*` and bridge client for confirmation/rejection states.
- Test: bridge, API, integration, and CP2 evidence tests.
- Document: `docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md` is the authority for the split realtime clause.

**Interfaces:**

- Consumes: authenticated device session, workspace membership, local Git metadata, `authorize()`.
- Produces: confirmed repository identity `{ normalizedRemote, headCommit, branchState }` or a typed user-readable failure; no source contents.

- [ ] **B1. Add a bridge command that reads normalized remote/HEAD metadata.** Handle no remote, multiple remotes, changed remote, unborn HEAD, detached HEAD, and unreadable Git state as distinct result codes.
- [ ] **B2. Add explicit confirmation in the desktop shell.** The proposed identity is shown before linking; confirmation is a user action and rejection leaves the workspace unlinked.
- [ ] **B3. Remove or permanently disable the fixture identity path in production composition.** `POST /v1/auth/fixture-session` must not mint a session unless the explicitly gated test seam is enabled.
- [ ] **B4. Run the six CP2 exit criteria and record the command/result for each.** Include the ADR-0003 amendment in the evidence bundle.

**Gate:** an owner can create a workspace, an authenticated second user can accept a constrained invite, repository identity is confirmed from metadata only, unauthorized actions fail, revoked users lose API access, and the CP2 evidence names the deferred realtime half accurately.

### Wave C — Replace duplicate memory authorization with one role-aware policy

**Outcome:** No production memory selection or lifecycle path can use the permissive role-blind default.

**Files:**

- Existing: `packages/contracts/src/memory-policy.ts`.
- Modify: `packages/memory-core/src/policy.ts`, `packages/memory-core/src/memory-context.ts`, `packages/memory-core/src/index.ts`.
- Modify: `packages/collaboration-domain/src/identity/memory-scope.ts`, `index.ts`, and add a role-policy adapter module beside the authorization rule.
- Test: `packages/memory-core/test/policy.test.ts`, `packages/collaboration-domain/test/memory-scope.test.ts`, `tests/integration/memory-coordination/end-to-end-integration.test.ts`.

**Interfaces:**

- Consumes: `MemoryPolicy` from `@codehaven/contracts`, `AuthorizationActor`, `authorizeMemoryScope`.
- Produces: `createRoleMemoryPolicy({ actor, ownerUserId })`, implementing `MemoryPolicy` and failing closed for unknown/removed actors.

- [ ] **C1. Keep `MemoryPolicy` in `packages/contracts` as the shared type-only seam.** Do not add a runtime dependency from `contracts`.
- [ ] **C2. Implement `createRoleMemoryPolicy({ actor, ownerUserId })`.** Map read/write decisions to `authorizeMemoryScope`; approval/archive must require the role permitted to write the item’s scope.
- [ ] **C3. Make memory selection require an explicit production policy.** Rename or isolate the permissive policy so it is test-only and cannot be mistaken for a runtime default.
- [ ] **C4. Update the cross-system integration test.** Assert viewer/commenter/editor/owner outcomes, private-scope ownership, removed actors, and viewer approval denial.

**Gate:** exactly one role-aware memory authorization implementation is used by production-facing selection/lifecycle code; deleting the permissive default does not break non-fixture consumers.

### Wave D — Build the durable CP3 control plane

**Outcome:** Two authorized clients can create/join a session, edit a shared plan with conflict detection, persist activity, reconnect, replay, and receive authenticated realtime notifications.

**Files:**

- Create migrations under `packages/db/migrations/` for `sessions`, `session_participants`, `lanes`, `plan_steps`, `step_dependencies`, `activity_events`, and `outbox_events`.
- Modify `packages/db/src/*` for schema/migration fixtures and policy assertions.
- Extend `apps/api/src/ports.ts` and add Postgres adapters in `apps/api/src/adapters/`.
- Add service/route modules under `apps/api/src/` for sessions, plans, activity, cursors, and SSE/realtime.
- Modify `packages/collaboration-domain/src/session.ts`, `lanes.ts`, `delivery.ts`, and related contracts only when the durable shape requires an explicit interface change.
- Modify `apps/desktop-extension/src/` for authenticated session state, cursor replay, reconnect, and minimal Mission Control state.
- Test: package tests, live Postgres tests, realtime integration tests, and two-client recovery tests.

**Interfaces:**

- Consumes: CP2 authenticated actor/workspace, `authorize()`, pure engine results, `CoordinationResult.events`.
- Produces: durable event envelope `{ eventId, workspaceId, sessionId?, sequence, type, schemaVersion, actorId, occurredAt, payload }`, cursor replay, and authenticated stream closure on revocation.

- [ ] **D1. Add migrations with direct workspace scope.** Every workspace-owned table has `workspace_id`, constraints, indexes, and RLS policies using the existing transaction-local context discipline.
- [ ] **D2. Add session/lane services behind ports.** Enforce that session participants cannot exceed workspace permission and that revoked membership cannot mutate a session.
- [ ] **D3. Add optimistic plan-step versioning.** A stale version returns canonical state plus a conflict response; it never silently overwrites the newer plan.
- [ ] **D4. Add activity persistence and outbox insertion.** Persist important state and durable event before publication; deduplicate by stable event ID.
- [ ] **D5. Add SSE first for authenticated realtime.** Recheck membership at subscription and on the configured refresh boundary; close the stream after revocation.
- [ ] **D6. Add desktop replay and reconnect.** The client deduplicates event IDs, orders by sequence, detects gaps, and refetches from the cursor.
- [ ] **D7. Test duplicate, delayed, reordered, missing, retried, disconnected, and revoked-client scenarios.**

**Gate:** two clients converge on canonical state after delay, duplication, reorder, sequence gaps, disconnect, reconnect, and membership revocation; durable activity remains available even if realtime delivery is unavailable.

### Wave E — Persist and deliver shared memory

**Outcome:** An approved memory written by one authorized client is durable, replayable, freshness-aware, visible to another authorized client, and included in the other client’s next local agent-start package when valid.

**Files:**

- Create migrations for `memory_items`, `memory_anchors`, and `memory_events` with workspace scope and RLS.
- Extend `apps/api/src/ports.ts` and `apps/api/src/adapters/` with memory persistence and event ingestion ports.
- Add API routes for propose, approve, archive, refresh, and read/preview operations.
- Modify `packages/memory-core/src/replay.ts`, projection composition, and persistence adapters only through explicit ports.
- Modify `packages/context-core/src/session-start.ts`, `memory-context.ts`, and manifests to consume durable approved items plus local freshness.
- Modify `apps/local-agent-bridge/src/workspace-state.ts` integration path to supply current local state without sending file contents.
- Modify `apps/desktop-extension/src/` for memory preview, approval, stale exclusion, and access-denied states.
- Test: memory persistence, replay, role policy, freshness, privacy instrumentation, and two-client sharing.

**Interfaces:**

- Consumes: CP3 durable events/cursors, Wave C `createRoleMemoryPolicy`, `LocalWorkspaceState`, `buildAgentStartMemoryPackage`.
- Produces: idempotent memory event ingestion, `rebuild(events) === liveProjection`, typed memory routes, and an agent-start package with `promptHash` and explicit exclusion reasons.

- [ ] **E1. Add the three memory tables and policies.** Use ordinary workspace RLS; do not add a pre-membership exemption for memory rows.
- [ ] **E2. Ingest validated events transactionally.** Validate the event envelope, reject sequence gaps, ignore identical duplicate IDs, reject reused IDs with different payloads, and persist before broadcast.
- [ ] **E3. Rebuild the projection from the durable event log.** Add a test that a fresh projection rebuilt from stored events equals the live projection byte-for-byte in canonical sorted output.
- [ ] **E4. Add role-authorized routes.** A viewer may read permitted memory but cannot approve workspace memory; private scopes require ownership; removed actors fail closed with an access-revoked state.
- [ ] **E5. Re-evaluate freshness locally.** Use `headCommit`, file hashes, and changed paths from the bridge; exclude stale or unverifiable anchors with a reason instead of silently supplying them.
- [ ] **E6. Build the local preview and explicit approval flow.** The user can inspect included instructions, memory, plan, and index entries, remove entries, and see the resulting prompt hash.
- [ ] **E7. Prove two-client sharing without source upload.** Client A proposes/approves an item; client B receives metadata/event state and includes the item only after local freshness evaluation.

**Gate:** approved memory crosses clients through durable metadata/events; a viewer cannot approve; stale memory is excluded with a reason; replay rebuilds the identical projection; no memory statement or Markdown body appears in backend traffic unless the user explicitly publishes it as an allowed artifact.

### Wave F — Establish the private local index and Markdown-aware context assembly

**Outcome:** The desktop can scan, search, and preview bounded local repository context, including supported Markdown instruction files, while proving that source and instruction bodies remain local by default.

**Files:**

- Create `packages/index-core/src/repository-index.ts`, scanner, ignore policy, SQLite store, retrieval, and parser modules following `architecture-blueprint.md`.
- Create local instruction modules under `apps/local-agent-bridge/src/context/` or `packages/context-core/src/instructions/`, keeping filesystem access on the local side.
- Modify `packages/context-core/src/manifest.ts`, `context-preview.ts`, and `session-start.ts` to represent instruction entries and local index hits.
- Modify `packages/contracts/src/schemas.ts` if the current `ContextManifest` needs a minimal explicit instruction/source distinction; preserve strict validation and path/hash bounds.
- Modify `apps/desktop-extension/src/` for context preview and removal commands.
- Test: scanner safety, instruction discovery, FTS/retrieval, context budget, source-boundary instrumentation, and degraded states.

**Interfaces:**

- Consumes: `LocalWorkspaceState`, workspace trust, `IndexHit`, `ContextManifest`, approved memory package.
- Produces: `RepositoryIndex`, local instruction manifest entries, bounded context preview, and a prompt package whose hash is local and attributable.

- [ ] **F1. Implement safe workspace scanning.** Honor Git/editor ignore rules, reject traversal/outside-root links, exclude secrets/generated/vendor/binary/oversized files, and store hashes locally.
- [ ] **F2. Implement deterministic Markdown instruction discovery.** Support `AGENTS.md`, `CLAUDE.md`, `CODEX.md`, and `OPENCODE.md`; order by repository depth and explicit provider applicability; hash content locally.
- [ ] **F3. Add local SQLite FTS5 and lexical/symbol retrieval.** Keep the index rebuildable and outside the repository; do not add server-side source indexing.
- [ ] **F4. Feed real `localIndexHits` and instruction entries into context preview.** Show path, line range, hash, category, inclusion reason, and exclusion reason.
- [ ] **F5. Add explicit removal and stale-hash checks.** A changed instruction/source file is refreshed or omitted; the previous body is not silently reused.
- [ ] **F6. Add network instrumentation.** Assert that API requests contain identifiers, hashes, counts, and permitted metadata only—not source excerpts, Markdown bodies, prompts, credentials, or transcripts.
- [ ] **F7. Add offline, missing-index, corrupt-index, untrusted-workspace, and bridge-unavailable states.** The normal editor remains usable and gives a repair action.

**Gate:** local indexing and Markdown instructions are usable in an agent-start preview; retrieval is explainable; source and Markdown contents do not reach the backend by default; the preview can be inspected and edited before any future adapter receives it.

---

## 5. First Integrated Iteration: User-Visible Acceptance Run

After Waves A–F, run this as a user-visible acceptance sequence. The run is not complete until every step has a recorded result.

1. Open a trusted local repository in the desktop editor.
2. Confirm the extension starts in normal editor mode without launching a process or network mutation.
3. Connect the local bridge explicitly and verify the workspace binding.
4. Sign in using first-party identity and select a workspace.
5. Confirm repository identity from normalized remote/HEAD metadata; verify no source is sent.
6. Create or join a session and verify the session/plan/activity state survives an API restart.
7. Open context preview and verify that local Markdown instruction files, local index hits, plan summary, and approved memory show hashes/line ranges and inclusion reasons.
8. Remove one context entry and verify the resulting prompt hash changes locally.
9. Propose and approve a shared memory item as an allowed role; verify a viewer cannot approve it.
10. Change an anchored file and verify the memory becomes stale or unverifiable and is excluded with a visible reason.
11. Reconnect the desktop and verify cursor replay returns it to canonical state without duplicate activity.
12. Capture network evidence showing metadata-only backend traffic.

**Result:** this demonstrates the first integrated platform iteration, not the final MVP. It should be possible to use the editor, local bridge, identity, durable coordination, shared memory, and private context foundations together without pretending that local agent adapters or Git snapshot collaboration already exist.

---

## 6. Verification Protocol

Run the narrowest relevant checks after each task, then the full set before closing a wave.

```bash
node node_modules/typescript/bin/tsc --build
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
node node_modules/@biomejs/biome/bin/biome format .
```

When CI infrastructure is available, also run:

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

The current local Windows result is expected to include the known Unix-domain-socket bridge failures. Do not weaken those tests. The Postgres live suite and editor-hosted smoke suite must run in CI before their gates can be called proven.

For each completed task, record:

- exact command;
- pass/fail/skip result;
- test count where applicable;
- environment limitation if it prevented execution;
- files changed;
- whether `progress.md`, an ADR, compatibility documentation, or this plan needs updating.

---

## 7. Documentation and Status Maintenance

### 7.1 Update rules

- `progress.md` remains the consolidated verified status. Update it after a wave gate, not after merely writing code.
- `references and planning/nextsteps.md` remains the ordered implementation plan and integration contract. Check off tasks only after their evidence exists.
- `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md` remains the detailed CP2→memory execution plan. This document adds the product/app/Markdown integration view; it does not replace the active plan’s wave-specific instructions.
- `docs/handoffs/` records decisions, discoveries, and what the next session can safely continue.
- `docs/adr/` records changes to locked architecture decisions, including editor distribution, realtime transport, provider boundaries, or any exception to the local-source rule.
- `docs/architecture/data-flow.md` must change when a real boundary changes from `design` to `impl` or when the payload crossing it changes.
- `docs/architecture/memory-coordination-integration.md` must continue to distinguish the real `kind: "memory"` seam from any future automatic lifecycle wiring.

### 7.2 What must never be written into project records

- provider keys, access tokens, invite secrets, passwords, OTPs, cookies, or private credentials;
- repository source excerpts or private transcripts copied into logs or handoffs;
- raw prompt bodies when a hash, count, line range, or result code is sufficient;
- an assertion that a checkpoint passed when its command did not run;
- a claim that the app and Markdown are “synchronized” when the implementation only reads local files into a prompt preview.

### 7.3 End-of-session handoff

At the end of an implementation session, record:

- **Goal** — the wave/task attempted;
- **Discoveries** — actual failures, environment limits, and validated approaches;
- **Accomplished** — completed items with evidence and explicit pending items;
- **Relevant Files** — changed files and their responsibilities;
- **Next command** — the exact next verification or implementation action.

---

## 8. What Comes After the First Integrated Iteration

The first integrated iteration is a foundation, not the complete product described in the product boundary.

### CP5 — Local agent adapters

Implement the capability-manifest contract and first-party local adapters, starting with OpenCode. Test detection, start, structured events, approval, stop, resume, model selection, and visible unsupported actions. Keep provider credentials and private transcripts local.

### CP6 — Git-backed worktrees and snapshots

Create per-lane/session worktrees, immutable snapshot metadata, isolated refs, base/ancestry checks, direct desktop↔Git-host source movement, three-way merge preview, clean apply, conflict preservation, and repair after interrupted operations.

### CP7 — Shared memory and collaboration UX

Turn the durable memory and coordination foundation into the Mission Control experience: overlap warnings, notifications, review queues, memory freshness states, comments, and clear advisory—not-locking—coordination language.

### CP8 — Beta hardening

Run supported editor/OS/Git-host workflows with real users and deterministic fake agents in CI. Complete security, redaction, recovery, retention, deletion/export, accessibility, degraded-state, release, and support-matrix evidence.

### Explicit final-MVP boundary

The MVP is complete only when two people can invite each other, coordinate a human-approved plan, run separate local agents in isolated worktrees, inspect local context, publish/review/apply Git snapshots, resolve conflicts without lost work, recover from disconnects, and pass the privacy/security/reliability gates while the backend does not receive repository source by default.

---

## 9. Open Human Decisions

These must not be invented by an implementation worker:

1. The editor’s long-term home: vendored here or a separate fork repository.
2. The real GitHub org/team slug for `CODEOWNERS`.
3. The security-reporting contact for `SECURITY.md`.
4. The first supported Git host for CP6.
5. The realtime provider beyond the current SSE-first default.

The editor-home decision is the only open decision currently capable of invalidating work already done. The other decisions should be resolved before their dependent checkpoints enter implementation.
