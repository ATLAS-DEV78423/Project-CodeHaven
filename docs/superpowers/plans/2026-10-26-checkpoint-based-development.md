# Checkpoint-Based Development Plan

> **For agentic workers:** execute one task per fresh subagent, use test-first development,
> parallelize only disjoint file sets, and close every checkpoint with a command-backed evidence
> bundle. Do not commit, push, deploy, or alter external services without separate authorization.

**Date:** 2026-10-26  
**Status:** ready for execution  
**Repository:** `Project-CodeHaven`  
**Primary authorities:** `AGENTS.md`, `nextsteps.md`, `progress.md`, and
`docs/superpowers/plans/2026-10-25-forward-roadmap.md`

## 1. Purpose

This plan defines how the remaining CodeHaven checkpoints will be developed and verified using
checkpoint gates, roadmap dependencies, fresh subagents, and safe parallel execution.

The immediate objective is to move from a context preview to the first product loop without making
unproven claims:

1. implement OpenCode ACP adapter semantics;
2. make lane state and launch approval visible in the editor;
3. create safe local Git worktrees, one per lane;
4. integrate the bridge and API boundaries only after their contracts are explicit;
5. close E8.2 only after a lane-event ADR and a real user-visible run.

This document is an execution plan. `nextsteps.md` remains the current checklist, `progress.md`
remains the implementation record, and `docs/evidence/` remains the authority for completed gates.

## 2. Current roadmap position

The current state and open work are maintained in `nextsteps.md`; this plan does not duplicate its
status numbers. The roadmap order is:

| Roadmap stage | Development order | Completion evidence |
|---|---|---|
| CP0–CP4 | Existing foundation and control plane | Existing ADRs and evidence bundles |
| CP5.5 | OpenCode over ACP | Normalized adapter events and honest capability matrix |
| CP5.7 | Lane surface and approval display | Capability-honest Mission Control and exact local launch approval |
| CP6.1 | Safe local Git/worktree primitives | Real temporary repositories and refusal/recovery tests |
| CP6.2 | One managed worktree per lane | Two isolated lanes with metadata-only API persistence |
| E8.2 | Agent-start package delivered to a real lane | A person watches a real lane run and sees distinct outcomes |
| CP5.6 ∥ CP6.3–6.9 | Additional providers and Git snapshot/apply loop | Provider matrix, clean apply, conflict preservation, recovery |
| CP7 | Memory review, notifications, collaboration loop | Approved memory reaches a running agent |
| CP8 | Hardening, packaging, two clients, beta | Installation and two-client acceptance evidence |

The older checkpoint labels in `references and planning/development-roadmap-and-checkpoints.md` may
drift from this sequence. For this plan, `nextsteps.md` and the forward roadmap are authoritative.

## 3. Non-negotiable constraints

- Repository source, prompts, transcripts, provider credentials, shell output, and environment
  values never reach the backend or logs.
- Local processes launch only through the bridge, with argument arrays, explicit user approval,
  approved workspace containment, and a closed environment allowlist.
- The command shown for approval and the command executed must be the same structured object.
- Git must never silently overwrite refs, discard dirty work, substitute a stale base, or lose a
  conflict side.
- Absolute local worktree paths remain local-only. The API receives metadata, never source paths,
  diffs, blobs, or excerpts.
- Contracts are strict and runtime-validated through `packages/contracts`.
- Source remains ESM with `nodenext` and explicit `.ts` relative imports.
- Biome is the only formatter/linter and `node --test` is the only test runner.
- Every dependency version is exact.
- Every task starts with a failing focused test, then implementation, then a passing focused test.
- No fixed sleeps in live tests; wait for the condition under test.
- No task is called proven without a command-backed evidence bundle.
- No commits are created until the user authorizes them.

## 4. Execution model

### 4.1 Roles

**Integration owner — the coordinating session**

- records the baseline and source SHA;
- reserves shared files before dispatch;
- resolves contract and migration decisions;
- reviews each subagent result and diff;
- integrates only verified work;
- runs the full verification ladder;
- creates evidence bundles and updates status documents after gates pass.

**Feature subagents**

- receive one task brief and only the interfaces needed for that task;
- own an explicit file set;
- write tests first;
- run only focused tests while other lanes are active;
- report commands, results, files touched, assumptions, and blockers;
- do not modify another lane's files or shared integration seams.

**Review subagents**

- inspect a completed task against its contract, privacy boundary, and stop conditions;
- do not widen scope or edit unrelated files;
- return findings before integration.

### 4.2 Parallelism rules

Parallel work is permitted only when file ownership and contract dependencies are disjoint.

The first implementation wave is:

```text
CP5.5 pure ACP semantics  ||  CP5.7 pure lane presentation  ||  CP6.1 local Git foundation
```

The following work is centralized and sequential after that wave:

```text
bridge interactive transport
  -> real OpenCode through bridge
  -> bridge Git protocol
  -> lane/worktree metadata contract and persistence
  -> extension provisioning and host wiring
  -> E8.2 lane-event ADR and end-to-end loop
```

CP6.1 can start in parallel with CP5.5 and CP5.7. CP6.2 lane binding cannot close until the
worktree metadata contract, bridge commands, API persistence, and extension provisioning are all
integrated and tested.

### 4.3 Per-task protocol

1. Read the task plan, authorities, ADRs, and owned files.
2. Add or extend the named focused test.
3. Run the test and observe the expected failure.
4. Implement the smallest complete change.
5. Run the focused test again.
6. Run Biome on owned files if needed.
7. Report the exact output and every touched file.
8. Stop after three attempts at the same failure.

## 5. Gate 0 — baseline and contract freeze

**Owner:** integration owner  
**Dependency:** none  
**Gate:** baseline is recorded and shared decisions are explicit before feature dispatch.

Run and record without secrets:

```bash
git rev-parse HEAD
git status --short
node --version
pnpm --version
git --version
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration
```

The documented Windows socket/POSIX failures, CRLF formatting limitation, database skips, and
display requirements are platform evidence, not reasons to weaken tests. Linux and CI are the
proving environments for bridge-dependent tests.

Before Wave 1, the integration owner must decide or record:

1. **OpenCode capability truth**

   ```text
   structuredEvents: true
   resume: true
   modelSelection: true
   approvals: false
   cancellation: false until exercised
   hooks: false
   transcriptExport: false
   memoryContext: false
   structuredMemoryProposals: false
   localOnly: contract-required true, semantic caveat recorded
   ```

2. **ACP transport boundary** — `packages/agent-core` consumes an injected provider-neutral
   process transport; the bridge remains the only process launcher.
3. **Worktree boundary** — the bridge is the local Git authority and managed worktrees stay within
   an approved root.
4. **Lane metadata boundary** — API persistence contains label, branch, base commit, and local
   state only; never an absolute local path.
5. **E8.2 boundary** — no lane-event route or durable normalized agent-event schema is added before
   its ADR.

## 6. ADR-0008 — local Git/worktree boundary

**Owner:** integration owner  
**File:** `docs/adr/ADR-0008-local-git-worktree-boundary.md`  
**Dependency:** Gate 0

Write this ADR before CP6.1 implementation. It must decide:

- the bridge is the sole local Git authority;
- every lane receives one managed worktree from a known base;
- the default checkout is never an agent working directory;
- worktree paths are local-only;
- the API stores only safe metadata;
- creation is fail-closed and never uses `--force`, stash, reset, discard, or silent branch reuse;
- uncertain filesystem/Git failures create a recovery-journal state;
- cleanup is explicit and never deletes an arbitrary path.

The ADR must name the conditions that would invalidate the decision and the later CP6 snapshot/apply
work that it does not cover.

## 7. Wave 1A — CP5.5 OpenCode ACP semantics

**Subagent:** Agent A  
**Parallel with:** Wave 1B and Wave 1C  
**Owned files:**

- `packages/agent-core/src/process.ts`
- `packages/agent-core/src/acp.ts`
- `packages/agent-core/src/opencode.ts`
- `packages/agent-core/test/process.test.ts`
- `packages/agent-core/test/acp.test.ts`
- `packages/agent-core/test/opencode.test.ts`

### Interfaces

The provider-neutral process port may expose:

```ts
export type AgentProcessLaunch = {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
};

export type AgentProcess = {
  readonly stdout: AsyncIterable<string>;
  readonly writeLine: (line: string) => Promise<void>;
  readonly wait: () => Promise<{ readonly exitCode: number | null; readonly signal: string | null }>;
  readonly stop: () => Promise<{ readonly exitCode: number | null; readonly signal: string | null }>;
};

export type AgentProcessPort = {
  readonly launch: (input: AgentProcessLaunch) => Promise<AgentProcess>;
};
```

The adapter must not receive a `ChildProcess`, bridge socket, raw bridge frame, provider secret,
or provider-specific session identifier outside the adapter.

### Required behavior

- resolve the documented OpenCode executable path;
- never launch a Windows `.cmd` shim or use `shell: true`;
- perform ACP JSON-RPC line framing and request correlation;
- run `initialize`, `session/new`, and text prompt delivery;
- map only normalized events;
- drop `agent_thought_chunk` completely;
- never forward raw ACP frames, tool output, usage values, prompt text, or transcript text;
- validate changed paths as repository-relative paths;
- refuse approval messages while `approvals: false`;
- implement `session/load` resume without exposing the provider session ID;
- terminate through the transport with `graceful: false` until cancellation is proven;
- represent disconnect failure as `session_error` without falsely emitting completion.

### Focused verification

```bash
node --test packages/agent-core/test/process.test.ts
node --test packages/agent-core/test/acp.test.ts
node --test packages/agent-core/test/opencode.test.ts
```

This gate proves adapter semantics over injected transport. It does not prove a real provider ran
through the bridge.

## 8. Wave 1B — CP5.7 lane presentation

**Subagent:** Agent B  
**Parallel with:** Wave 1A and Wave 1C  
**Owned files:**

- `apps/desktop-extension/src/session/mission-control.ts`
- `apps/desktop-extension/src/session/mission-control-wire.ts`
- new pure session presentation files, including `launch-approval.ts`
- focused Mission Control and approval tests

### Required behavior

- preserve and validate the full `AgentCapabilities` object from the wire response;
- show provider, owner, task, agent state, coordination state, worktree, snapshot status, and all
  capability flags;
- render denied capabilities as visibly unavailable, never as absent or inert controls;
- distinguish provider cancellation from bridge termination;
- prioritize interrupted or paused lanes over ordinary pending work;
- display the exact executable, ordered argv, and cwd as structured values;
- prove denial causes no bridge call;
- prove acceptance passes the exact displayed command to the bridge seam;
- do not display environment values, prompts, transcripts, source excerpts, or shell output.

### Integration-owner files

The integration owner, after reviewing the pure model, owns:

- `apps/desktop-extension/src/shell/host.ts`
- `apps/desktop-extension/src/shell/vscode-host.ts`
- `apps/desktop-extension/src/extension.ts`
- `apps/desktop-extension/package.json`
- editor-hosted tests

### Focused verification

```bash
node --test apps/desktop-extension/test/mission-control.test.ts
node --test apps/desktop-extension/test/control-plane.test.ts
node --test apps/desktop-extension/test/activate.test.ts
node --test apps/desktop-extension/test/launch-approval.test.ts
```

The gate proves presentation and local approval behavior. It does not prove a real agent run or a
provider approval round-trip.

## 9. Wave 1C — CP6.1 local Git/worktree foundation

**Subagent:** Agent C  
**Parallel with:** Wave 1A and Wave 1B  
**Owned files:**

- `packages/contracts/src/git.ts`
- required bridge schema/error additions and contract tests
- `apps/local-agent-bridge/src/commands/worktree.ts`
- `apps/local-agent-bridge/src/git-recovery-journal.ts`
- focused Git/worktree tests

### Safe metadata shapes

The API-facing lane metadata is limited to:

```ts
type LaneWorktreeMetadata = {
  readonly label: string;
  readonly branch: string;
  readonly baseCommit: string;
  readonly state: "ready" | "missing" | "cleanup_pending";
};
```

The absolute path may exist in a local bridge result but must not enter API payloads or logs.

### Required behavior

- add strict bridge commands for diff and worktree create/list/remove;
- use an injectable Git runner with `shell: false`;
- set `GIT_TERMINAL_PROMPT=0` for noninteractive operations;
- classify failures without returning stderr text;
- require a clean repository and known base commit;
- reject detached or unborn HEAD where lifecycle creation requires a branch;
- reject stale local HEAD and missing objects;
- derive deterministic managed branch/path names;
- reject existing unsafe paths or branches instead of overwriting;
- verify worktree state after creation;
- refuse dirty worktree removal;
- preserve a recovery journal on uncertain failure;
- write journal files atomically with restrictive permissions;
- never use `--force`, stash, reset, discard, or `rm -rf` cleanup.

### Focused verification

```bash
node --test packages/contracts/test/bridge.test.ts
node --test packages/contracts/test/git.test.ts
node --test apps/local-agent-bridge/test/git.test.ts
node --test apps/local-agent-bridge/test/worktree.test.ts
```

The gate proves local worktree safety. It does not prove API persistence or agent launch binding.

## 10. Wave 2 — integration-owner transport and bridge wiring

**Dependency:** Wave 1 focused gates pass  
**Owner:** integration owner, with fresh review subagents per task

### 10.1 Interactive process transport

Add the bridge-owned implementation for the process port:

- `apps/local-agent-bridge/src/agent-process.ts`;
- `apps/local-agent-bridge/test/agent-process.test.ts`;
- required `process-registry.ts` changes;
- exact package dependency/export wiring.

Prove stdin writes, ordered stdout delivery, stderr suppression, explicit environment, containment,
and existing SIGTERM/deadline/SIGKILL behavior.

### 10.2 Real OpenCode through the bridge

Use the resolved executable, `args: ["acp"]`, approved cwd, and explicit environment. A real smoke
test is separate from injected transport tests and must be unavailable or fail clearly when the
binary is absent; an implicit skip is not green evidence.

Prove detection, ACP start, normalized events, transcript exclusion, resume, and disconnect
behavior. Do not claim cancellation or approvals without a passing real test.

### 10.3 Bridge Git protocol

Add server/client dispatch for:

- `git.diff`;
- `git.worktree.create`;
- `git.worktree.list`;
- `git.worktree.remove`.

Every response is bounded metadata. Rejected paths, source, patches, stderr, and credentials never
reach the client response or logs.

## 11. Wave 3 — CP6.2 lane binding and metadata persistence

**Dependency:** ADR-0008, local worktree bridge commands, and Wave 2 transport/protocol gates

### API/database

Add only safe metadata fields and states. Do not add `worktree_path`.

Expected ownership:

- `packages/db/migrations/0014_lane_worktree.sql`;
- `apps/api/src/ports.ts`;
- memory and PostgreSQL session adapters;
- collaboration session service/routes;
- migration, service, route, and live Postgres tests.

Rules:

- lane owner authorization is checked against live membership;
- identical retries are idempotent;
- conflicting metadata returns a conflict;
- absolute paths and source payloads are rejected;
- metadata is workspace/session/lane scoped.

### Extension provisioning

Provision in this order:

1. obtain session base and lane ID;
2. create the local worktree through the bridge;
3. verify local branch/base/path;
4. attach only label/branch/base/state to the API;
5. allow agent launch only when state is `ready`;
6. retain failed local worktrees for explicit recovery/cleanup;
7. never fall back to the shared checkout.

## 12. Checkpoint evidence gates

Create one bundle per independently closable gate:

- `docs/evidence/2026-10-26-cp5.5-opencode-adapter.md`;
- `docs/evidence/2026-10-26-cp5.7-lane-surface.md`;
- `docs/evidence/2026-10-26-cp6.1-6.2-worktrees.md`.

Each bundle must contain:

1. source SHA and clean/dirty result;
2. OS, Node, pnpm, Git, and provider versions without secrets;
3. authority documents;
4. exact commands and actual output summary;
5. one row per done-when;
6. focused test names and counts;
7. privacy and redaction assertions;
8. Linux/Windows/CI limitations;
9. explicit stop conditions;
10. a **What this does not prove** section.

The final integration regression is not itself a replacement for these gate bundles.

## 13. Final verification ladder

After all integrations:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:integration
pnpm build
pnpm test:e2e
```

When a real database is available:

```bash
DATABASE_URL=... pnpm test
DATABASE_URL=... node --test "apps/api/test/adapters/*.test.ts"
```

When a real OpenCode installation is available, run a separately named live test that proves the
provider-through-bridge path. Do not convert an unavailable binary into a passing skip.

## 14. Roadmap after this wave

### E8.2 — the first product loop

Before code, write the lane-event ADR. Decide whether normalized events use a dedicated lane-event
route/table or the existing agent-status/activity path. Then implement:

- previewed `renderedInstructions` delivered to `AgentAdapter.start`;
- bridge command to start a lane;
- normalized events reaching the server;
- Mission Control running/finished/failed/cancelled states;
- distinct recovery behavior;
- privacy proof that the manifest and private transcript do not travel.

### CP5.6 and CP6.3–6.9

Run in parallel only after their contracts are separated:

- Codex/Claude compatibility matrices;
- immutable snapshot metadata;
- host transport;
- CAS/stale-base refusal;
- three-way apply;
- conflict preservation;
- interrupted-apply recovery;
- incoming-changes UI.

### CP7

Complete memory review, freshness/drift, overlap warnings, advisory leases, outbox consumption,
notifications, and accessibility on top of real lanes and Git.

### CP8

Complete production composition, packaging/signing/update, two isolated desktop clients, security
review, supported-platform matrix, and beta evidence.

## 15. Stop and re-plan conditions

Stop the affected checkpoint if:

- OpenCode behavior differs from `docs/compatibility/opencode-acp.md`;
- the adapter bypasses the bridge or inherits environment variables;
- transcript, prompt, source, tool output, stderr, or credentials enter shared events/logs;
- approval is simulated while the manifest denies it;
- cancellation or reconnect is claimed without a passing test;
- an agent can launch in the shared checkout;
- a dirty checkout or worktree can be overwritten or discarded;
- a missing/stale base is silently substituted;
- an existing branch/path/ref can be overwritten;
- an uncertain Git failure reports false success;
- a local absolute path reaches the API;
- a non-owner can attach lane metadata;
- a shared-file conflict makes the parallel ownership invalid;
- the same failure persists after three attempts.

## 16. Status update protocol

After a checkpoint gate passes, update in this order:

1. the relevant `docs/evidence/` bundle;
2. the corresponding checklist entries in `nextsteps.md`;
3. current claims and verification results in `progress.md`;
4. `docs/compatibility/opencode-acp.md` only with behavior actually exercised;
5. the active roadmap plan if its dependency state changed.

Do not rewrite historical progress diary sections, update superseded handoffs, or create a second
status document.
