Here are the capabilities I can help you with:

**Implementation Strategy for Memory Fabric + Safe Parallel Change Integration:**

**Phase 1: Continue Memory Fabric Implementation**
- **Task 5.1**: Update coordination contracts to support memory resource coordination
- **Task 5.2**: Add memory-specific overlap rules (resource-overlap.ts)
- **Task 5.3**: Create integration tests for memory + coordination workflows
- **Task 5.4**: Implement memory coordination event schemas

**Phase 2: Complete Safe Parallel Change**
- **Task 6.1**: Finish coordination engine implementation
- **Task 6.2**: Add memory resource-specific coordination logic
- **Task 6.3**: Verify deterministic replay with memory + coordination events
- **Task 6.4**: Create end-to-end integration scenarios

**Phase 3: Full Integration**
- **Task 7.1**: Create unified conflict resolution (memory + coordination)
- **Task 7.2**: Implement memory lifecycle coordination (Intent → Memory items)
- **Task 7.3**: Build cross-system replay and synchronization
- **Task 7.4**: Add documentation and examples for integrated workflows

**Current Implementation Status:**

**Memory Fabric (Shared Memory Fabric)** ✅ READY FOR COORDINATION
- **Tasks 1-5 (Pure Domain Wave - COMPLETED):**
  - Task 1: Strict memory contracts (49 tests passing)
  - Task 2: Memory domain core (all tests passing)
  - Task 3: Anchor freshness resolution (14 tests passing)
  - Task 4: Agent-start memory prompt package (31 tests passing)
  - Task 5: MemPalace import/export (all tests passing)

- **Tasks 6-11 (DEFERRED):**
  - T5 bridge/extension memory commands
  - T6 adapter delivery
  - T7 backend persistence + authorization
  - T8 two-user/two-agent synchronization
  - T9 memory review-queue UI
  - T11 security/ops evidence

**Safe Parallel Change (Coordination)** ✅ STARTED
- **Created:**
  - packages/collaboration-domain/ (engine.ts, resource-overlap.ts)
  - packages/contracts/src/coordination.ts (coordination contracts)
  - apps/desktop-extension/src/coordination/model.ts (presentation model)
  - tests/integration/coordination/two-lane.test.ts (integration tests)

**Key Integration Point:**
Both systems intentionally coordinate around memory resources:
- **Memory Fabric**: Provides persistent shared memory storage and management
- **Safe Parallel Change**: Provides intent-based coordination for memory resources
- **Coordinated Resource**: `"memory"` exists as a resource kind in coordination contracts

**Integration Strategy:**
1. **Memory Fabric → Coordination**: When Memory Fabric items are created/updated, they create coordination intents
2. **Coordination → Memory Fabric**: When coordination claims/decisions are made, they drive Memory Fabric item lifecycle
3. **Cross-system conflict resolution**: Both systems handle conflicts but need coordination between them

**Record what worked, not only what failed.** Store validated approaches and explicit user confirmations alongside corrections. Saving only failures drifts behavior away from what the user already accepted; a clear "yes, that's right" is feedback worth keeping too.

**Recalled memory is a claim about the past.** A memory naming a specific file, function, or flag describes the past at write time — check the file exists or grep the symbol before recommending it. If the user says to ignore or not use memory, proceed as if memory were empty: do not apply, cite, compare, or mention stored content.

## When to resolve memory

Use `memorix_resolve` when a task is done or a bug is fixed. This keeps future searches focused on active work instead of surfacing completed items.

## End sessions with a summary

When a session finishes, call `memorix_session_end` with a short structured summary so the next agent can resume. Recommended sections:
- **Goal** — what this session was working on
- **Discoveries** — findings, gotchas, learnings
- **Accomplished** — completed items, plus PENDING items for the next session
- **Relevant Files** — paths and what changed

## Tools quick reference

| Tool | Use when |
|---|---|
| `memorix_project_context` | Start or continue coding work with the task-lensed Memory Autopilot brief |
| `memorix_context_pack` | Get structured refs/freshness for code-bound memories |
| `memorix_graph_context` | Build a compact memory graph packet for graph-specific questions |
| `memorix_search` | Find relevant past context |
| `memorix_detail` | Read full content of a specific memory |
| `memorix_store` | Save something worth persisting |
| `memorix_store_reasoning` | Save the "why" behind a decision |
| `memorix_resolve` | Mark completed/outdated memories |
| `memorix_session_start` | Load session context (handoff, orchestration coordination) |
| `memorix_evidence` | Check a memory source, freshness, and verification state |
| `memorix_feedback` | Record whether a memory helped, conflicted, or was corrected |
| `memorix_media` | Inspect or import controlled local media |
## CodeHaven platform (project notes)

This repository is the **platform monorepo** of the Co-Session IDE. The VS Code editor fork is
vendored in `vscode/` as a committed working tree (it has its own `.git-local/` that is ignored) —
never import from it and never patch the editor core from here.

### Current layout

- `references and planning/` — architecture blueprint, backend blueprint, roadmap (source of truth)
- `docs/superpowers/plans/` — implementation plans, one per increment
- `docs/superpowers/specs/` — the design spec each plan argues from
- `docs/handoffs/` — session handoffs: state, rulings, open decisions
- `docs/evidence/` — one bundle per checkpoint gate: the command, the result it produced, and what it
  does not prove. A checkpoint's gate is closed by a bundle here, not by a status table.
- `.opencode/` — Memorix integration files (plugin, skills) for this project
- `packages/contracts/` — the wire-shape authority (zod schemas); source files land with CP1.2
- `packages/collaboration-domain/` — the pure coordination engine (claims, handoffs, checkpoints, replay)
- `apps/local-agent-bridge/` — the local bridge: authenticated IPC, process launch, local Git
- `apps/desktop-extension/` — the first-party extension: activation, collaboration view, status bar
- `tests/integration/` — cross-package integration suite

### Target layout (see the roadmap)

- `apps/*` — desktop extension, local agent bridge, API
- `packages/*` — contracts, collaboration-domain, db, git-sync, index-core, agent-core, context-core
- `tests/*` — integration and e2e suites
- `tasks/` — PRDs

### Toolchain

- pnpm workspaces, Node 26, TypeScript 6 with project references.
- Stable commands: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`.
- Biome is the only linter and formatter — do not add ESLint or Prettier; the editor fork keeps its own ESLint setup.
- `node --test` is the only test runner — do not add a test framework dependency.
- Source is ESM with `nodenext`; relative imports must carry the explicit `.ts` extension.
- The editor fork in `vscode/` stays outside the workspace, outside Biome's scan, and outside every build.

### Dependency and update policy

- Every dependency is pinned to an exact version — no `^` or `~` ranges.
- `pnpm-lock.yaml` is committed, and CI installs with `pnpm install --frozen-lockfile`.
- A dependency bump lands in its own commit, runs the full check set (`pnpm lint`,
  `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`,
  `pnpm build`), and updates the provider/compatibility documentation when it changes a public
  contract.
- `packages/contracts` gains no new runtime dependency without an ADR; its only dependency is
  `zod`.
- Versioning: while unpublished, `packages/contracts` stays on `0.1.x`. A breaking change to a
  wire shape bumps the `schemaVersion` of the affected envelope (currently `1`) and is recorded
  in the roadmap plan before it ships.

### Architecture constraints (non-negotiable)

- Repository source, prompts, transcripts, and provider credentials never reach the backend or logs.
- Logs carry IDs, timings, counts, and result codes only.
- Local process launch uses an argument array, never a shell string, and only inside a trusted workspace.
- `packages/contracts` owns every wire shape and validates at runtime on both ends.
- Every write endpoint and realtime channel is authenticated, workspace-scoped, and authorized.

### Reference documents

- `references and planning/development-roadmap-and-checkpoints.md` — checkpoints and exit gates
- `references and planning/implementation-plan.md` — phase task lists
- `references and planning/architecture-blueprint.md` — module boundaries and locked decisions
- `docs/superpowers/plans/2026-10-20-safe-parallel-change.md` — the active plan (Safe Parallel Change)

### Current checkpoint

CP1 — CP1.1 (toolchain), CP1.2 (versioned contracts), CP1.4 (local bridge) and CP1.3 (extension
shell) are implemented, reviewed, and pushed. Next: CP1.5 (editor seam, CI artifact, editor-hosted
smoke tests), then CP2 (identity, workspaces, invitations, roles).

In flight on top of CP1: the **Safe Parallel Change** slice
(`docs/superpowers/plans/2026-10-20-safe-parallel-change.md`, spec
`docs/superpowers/specs/2026-10-20-safe-parallel-change-design.md`). It adds the coordination
contracts, the pure coordination engine, the editor coordination presentation model, and the
deterministic two-lane integration test. Its work is uncommitted in the working tree.

Handoffs, newest first:

- `docs/handoffs/2026-10-22-repository-gap-audit.md` — the repository-wide gap sweep
- `docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md` — the Safe Parallel Change slice
- `docs/handoffs/2026-10-20-cp1-session-handoff.md` — CP1 state, rulings, open decisions, environment gotchas

### Open CP1.1 items (need a human decision)

- **CODEOWNERS** — the repository has no `CODEOWNERS` file. It needs the real GitHub org or team
  handle, which is not recorded anywhere in this checkout. Do not invent one; ask, then add the
  file.
- **SECURITY.md contact** — the security-reporting address is not recorded anywhere in this
  checkout. Do not invent one; ask, then write `SECURITY.md`.
