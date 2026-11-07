# Developer Guides

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [CONTRIBUTING.md](file://CONTRIBUTING.md)
- [package.json](file://package.json)
- [pnpm-workspace.yaml](file://pnpm-workspace.yaml)
- [biome.json](file://biome.json)
- [tsconfig.base.json](file://tsconfig.base.json)
- [AGENTS.md](file://AGENTS.md)
- [CLAUDE.md](file://CLAUDE.md)
- [LOOPS.md](file://LOOPS.md)
- [nextsteps.md](file://nextsteps.md)
- [progress.md](file://progress.md)
- [docs/handoffs/README.md](file://docs/handoffs/README.md)
- [docs/handoffs/2026-10-28-e8.2-midpoint.md](file://docs/handoffs/2026-10-28-e8.2-midpoint.md)
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md)
- [docs/adr/ADR-0005-where-the-transaction-lives.md](file://docs/adr/ADR-0005-where-the-transaction-lives.md)
- [docs/adr/ADR-0006-local-index-text-boundary.md](file://docs/adr/ADR-0006-local-index-text-boundary.md)
- [docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md)
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
- [docs/evidence/2026-10-28-e8.2-gate-0.md](file://docs/evidence/2026-10-28-e8.2-gate-0.md)
- [docs/superpowers/plans/2026-10-30-cp6.3-6.9-git-loop.md](file://docs/superpowers/plans/2026-10-30-cp6.3-6.9-git-loop.md)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Conclusion](#conclusion)

## Introduction
CodeHaven is a VS Code-derived desktop IDE where people and their locally run coding agents collaborate in shared, Git-backed sessions. The backend coordinates identity, plans, memory, lanes, activity, and review state; it never receives repository source, prompts, transcripts, or provider credentials. Source moves through Git; coordination moves through durable events.

This repository is the platform monorepo. The editor's working tree under `vscode/` is vendored for reference only — do not import from it and do not patch the editor core here. Product behaviour belongs in `apps/`, `packages/`, and the first-party extension.

The authoritative status files are:
- `nextsteps.md`: what is proven, written, or open, with commands behind every tick.
- `progress.md`: the session-by-session implementation record, including what has never happened.
- `AGENTS.md`: the rules that must not be broken.
- `docs/handoffs/`: snapshots of individual sessions explaining how decisions were reached.

**Section sources**
- [README.md:1-40](file://README.md#L1-L40)
- [nextsteps.md:1-40](file://nextsteps.md#L1-L40)
- [progress.md:1-30](file://progress.md#L1-L30)
- [AGENTS.md:1-30](file://AGENTS.md#L1-L30)

## Project Structure
The workspace contains seven packages, three apps, an integration test suite, e2e smoke tests, and several documentation directories.

```mermaid
graph TB
    Root["Repository root<br/>pnpm workspace"] --> Apps["apps/*"]
    Root --> Packages["packages/*"]
    Root --> TestsIntegration["tests/integration"]
    Root --> TestsE2E["tests/e2e"]
    Root --> Docs["docs/*"]
    Root --> References["references and planning/*"]
    Root --> Vscode["vscode/ (vendored reference)"]

    subgraph "Apps"
        Api["apps/api<br/>Backend routes, PostgreSQL, RLS"]
        Bridge["apps/local-agent-bridge<br/>Local IPC, process launch, Git commands"]
        Extension["apps/desktop-extension<br/>First-party VS Code extension"]
    end

    subgraph "Packages"
        Contracts["packages/contracts<br/>Wire schemas (zod)"]
        Collaboration["packages/collaboration-domain<br/>Claims, handoffs, replay"]
        Memory["packages/memory-core<br/>Memory domain, anchors, agent-start package"]
        Context["packages/context-core<br/>Context selection, preview model, local merge"]
        Index["packages/index-core<br/>Scan, chunk, FTS5, retrieval"]
        Agent["packages/agent-core<br/>Adapter contract, fake provider"]
        DB["packages/db<br/>Migrations, SQL helpers"]
    end

    subgraph "Documentation"
        ADRs["docs/adr"]
        Evidence["docs/evidence"]
        Plans["docs/superpowers/plans"]
        Handoffs["docs/handoffs"]
    end

    Apps --> Packages
    TestsIntegration --> Packages
    TestsIntegration --> Apps
    TestsE2E --> Extension
    Extensions --> Vscode
    Docs --> References
```

**Diagram sources**
- [README.md:54-100](file://README.md#L54-L100)
- [CONTRIBUTING.md:60-105](file://CONTRIBUTING.md#L60-L105)
- [pnpm-workspace.yaml:1-8](file://pnpm-workspace.yaml#L1-L8)

### Workspace and Toolchain
- **Package manager:** pnpm 12.14.0, pinned by `packageManager`.
- **Node version:** `>=26.7.0`; CI runs Node 26 on Linux.
- **Workspace scope:** `packages/*`, `apps/*`, `tests/*`.
- **Build tooling:** TypeScript with ESM `nodenext`, Biome for linting and formatting, `node --test` as the only test runner.
- **VS Code tree:** Vendored under `vscode/`, outside the workspace, excluded from Biome, and never imported from.

| Command | Purpose |
|---|---|
| `pnpm install --frozen-lockfile` | Create workspace links; nothing under `node_modules/` is committed |
| `pnpm lint` | Biome check without formatter side effects |
| `pnpm format:check` | Biome format validation |
| `pnpm typecheck` | `tsc --build --force` plus the test program |
| `pnpm test` | Unit tests across packages and apps |
| `pnpm test:integration` | Real bridge process and real socket suites |
| `pnpm test:e2e` | Editor-hosted smoke tests requiring a display |
| `pnpm build` | Type emit via `tsc --build` |

**Section sources**
- [README.md:25-40](file://README.md#L25-L40)
- [README.md:42-75](file://README.md#L42-L75)
- [CONTRIBUTING.md:12-33](file://CONTRIBUTING.md#L12-L33)
- [CONTRIBUTING.md:35-58](file://CONTRIBUTING.md#L35-L58)
- [package.json:1-30](file://package.json#L1-L30)
- [pnpm-workspace.yaml:1-8](file://pnpm-workspace.yaml#L1-L8)
- [biome.json:1-22](file://biome.json#L1-L22)
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)

## Core Components
CodeHaven is organized around a small set of layered responsibilities:

| Layer | Responsibility | Key location |
|---|---|---|
| Wire contracts | Cross-process payload shapes validated at runtime | `packages/contracts` |
| Backend control plane | Identity, workspaces, invitations, roles, sessions, lanes, plan, activity, comments, presence, memory, agent-start, lane worktrees, lane events | `apps/api` |
| Local execution boundary | Authenticated IPC, process launch, cwd containment, closed environment allowlist, Git commands, recovery journaling | `apps/local-agent-bridge` |
| First-party UI | Activation, shell, Mission Control, context preview, collaboration view, lane start, bridge manager | `apps/desktop-extension` |
| Pure coordination | Claims, handoffs, checkpoints, resource overlap, deterministic replay | `packages/collaboration-domain` |
| Memory fabric | Memory domain, anchor freshness, MemPalace import/export, agent-start prompt package | `packages/memory-core` |
| Context assembly | Memory selection, index hits, preview model, local merge | `packages/context-core` |
| Local index | Bounded scan, sha256, incremental re-index against Git HEAD, FTS5 retrieval | `packages/index-core` |
| Adapter contract | Frozen six-method adapter interface, capability gate, deterministic fake provider | `packages/agent-core` |
| Database layer | Migrations and SQL helpers | `packages/db` |

Every cross-process payload is defined in `packages/contracts` and validated on both ends. The bridge is the local-execution boundary: processes are launched with argument arrays, approved workspaces, explicit environments, and approval records. Nothing sensitive reaches logs, backend payloads, or error messages.

**Section sources**
- [README.md:54-100](file://README.md#L54-L100)
- [CONTRIBUTING.md:60-105](file://CONTRIBUTING.md#L60-L105)
- [AGENTS.md:130-180](file://AGENTS.md#L130-L180)

## Architecture Overview
At a high level, the product loop connects a person, the editor extension, the local bridge, the backend API, PostgreSQL, and a locally run agent provider.

```mermaid
sequenceDiagram
    participant Person as "Person"
    participant Extension as "Desktop extension"
    participant Bridge as "Local agent bridge"
    participant OS as "Operating system"
    participant API as "Backend API"
    participant DB as "PostgreSQL"
    participant Provider as "Local agent provider"

    Person->>Extension: Start lane / sign in / open preview
    Extension->>API: HTTP requests with device token
    API->>DB: Apply migrations, read/write tenant tables under RLS
    Extension->>Bridge: NDJSON frames over Unix socket
    Bridge->>OS: Launch process with argv array, cwd, and declared environment
    Provider-->>Bridge: Normalized agent events
    Bridge->>API: POST normalized events to lane-event route
    API->>DB: Persist lane events and update projection atomically
    API-->>Extension: SSE / lane replay / current status
    Extension-->>Person: Lane row, progress, terminal outcome
```

**Diagram sources**
- [README.md:1-20](file://README.md#L1-L20)
- [nextsteps.md:100-160](file://nextsteps.md#L100-L160)
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md:1-80](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L80)

The most important architectural boundaries are:
- **Editor core stays upstream.** Changes belong in the extension or bridge.
- **Contracts package is the wire authority.** Schemas define every cross-process payload.
- **Bridge is the local-execution boundary.** No shell strings, no inherited environment, no unapproved workspace.
- **Source stays local.** The backend never holds repository source, prompts, transcripts, or credentials.
- **Durable lane events are separate from coordination activity.** Agent-run history uses its own append-only table and lifecycle.

**Section sources**
- [CONTRIBUTING.md:107-145](file://CONTRIBUTING.md#L107-L145)
- [AGENTS.md:140-200](file://AGENTS.md#L140-L200)
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md:1-120](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L120)

## Detailed Component Analysis

### Architecture Decision Records (ADRs)
ADRs document irreversible design choices and rejected alternatives. They are the place to consult before changing an area whose behavior was already decided.

| ADR | Topic | Why it matters to contributors |
|---|---|---|
| ADR-0001 | Off-roadmap pure-domain slices | Safe Parallel Change and the memory fabric were built ahead of their integration checkpoints and must remain green but unintegrated until CP2–CP5 exist. |
| ADR-0002 | Pre-membership lookup under RLS | Membership checks happen under Row Level Security; cached client roles cannot replace live authorization. |
| ADR-0003 | CP2 realtime criterion deferred to CP3 | Realtime was split so CP2 could exit while the realtime clause moved into CP3. |
| ADR-0004 | Two sequences in the activity log | Coordination sequence and agent-run sequence live in different durable histories. |
| ADR-0005 | Where the transaction lives | Atomicity belongs to the port; advisory locks serialize per workspace/session where reads and writes must be indivisible. |
| ADR-0006 | Local index text boundary | Retrieval tells the agent where to look, not what to read; excerpts reach the preview but not the agent prompt. |
| ADR-0007 | Checkout observer is a package, not an app | Freshness observation lives in `memory-core`; copying it between apps creates silent drift. |
| ADR-0008 | Local Git worktree boundary | Worktree operations stay in the bridge and extension; they do not leak source or mutate the main checkout without intent. |
| ADR-0009 | Dedicated durable lane events | Agent events use a new `lane_events` table, idempotent ingestion, lane-scoped replay, and a strict lifecycle. |

```mermaid
flowchart TD
    Start["New design decision"] --> Scope["Is it about persistence, authorization, transport, privacy, or a cross-process boundary?"]
    Scope -->|Yes| WriteADR["Write an ADR in docs/adr/<br/>with context, decision, consequences, alternatives"]
    Scope -->|No| ImplementDirectly["Implement directly and keep tests up to date"]
    WriteADR --> Accept["Accept and number sequentially"]
    Accept --> Consequences["Record what it buys, costs, and does not cover"]
    Consequences --> Alternatives["Document rejected alternatives"]
```

**Diagram sources**
- [docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md:1-40](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L40)
- [docs/adr/ADR-0005-where-the-transaction-lives.md:1-40](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L40)
- [docs/adr/ADR-0006-local-index-text-boundary.md:1-40](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L40)
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md:1-60](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L60)

#### ADR-0005: Transaction Ownership
Where a read and write must be atomic, the database port owns the transaction and passes domain predicates into it rather than rewriting the rule inside SQL.

Key implications:
- Append allocation uses an advisory lock per workspace to avoid gaps in a gapless sequence.
- Session creation writes the session and its creator together.
- Plan cycle detection keeps the cycle predicate in the domain module and serializes edge writes per session.
- The outbox has no claim protocol yet; the shape is recorded for when a consumer arrives.

**Section sources**
- [docs/adr/ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)

#### ADR-0006: Local Index Text Boundary
The index may hold text, but only under four rules:
1. Text follows the read decision.
2. Non-UTF-8 bytes are refused.
3. Chunks matching secret patterns are withheld, not redacted.
4. A chunk is a line range, never a split line.

Retrieval returns path, range, hash, and reason. Excerpts appear in the context preview, not in the agent prompt.

**Section sources**
- [docs/adr/ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

#### ADR-0007: Checkout Observer Location
Freshness observation was moved into `packages/memory-core` because borrowing across app boundaries or asking the bridge would either create an illegal dependency or overflow the frame limit. The producer now lives beside the type it produces, and a second producer is a defect.

**Section sources**
- [docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

#### ADR-0009: Durable Lane Events
Normalized agent events flow into a dedicated append-only table rather than being mixed into coordination activity or current-status projections.

Important invariants:
- One active run per lane.
- Idempotent ingestion by event ID.
- Server-assigned lane sequence cursor for replay.
- Strict lifecycle transitions from queued through terminal outcomes.
- Privacy enforced before persistence: no provider-native frames, prompts, transcripts, credentials, or raw source excerpts.

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Running : "session_started"
    Running --> WaitingApproval : "approval_waiting"
    Running --> Blocked : "blocked action"
    WaitingApproval --> Running : "approved"
    WaitingApproval --> Blocked : "denied"
    Running --> Completed : "session_finished(completed)"
    Running --> Failed : "session_finished(failed)"
    Running --> Cancelled : "session_finished(cancelled)"
    Running --> Interrupted : "disconnect or crash"
    Blocked --> Interrupted : "no recovery"
    Interrupted --> [*] : "explicit recovery or cleanup"
```

**Diagram sources**
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md:80-160](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L80-L160)

**Section sources**
- [docs/adr/ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

### Superpowers Planning Documents
Implementation plans under `docs/superpowers/plans/` describe increments, tasks, affected files, interfaces, and the narrow test each task must pass. They are the starting point before editing code.

Representative plans include:
- Foundation toolchain and contracts.
- Bridge handshake and extension shell.
- Shared-memory fabric and pure domain slice.
- Editor smoke tests.
- Checkpoint-based development.
- Identity in the editor.
- CP4 context preview.
- CP5 agent adapter contract.
- CP6 snapshot, diff, apply, conflict recovery.
- Phased execution to beta.
- CP7 realtime stream.
- Snapshot publish.
- The first watched run increment.

When contributing:
1. Read the plan for the increment you are touching.
2. Identify the exact task and its required test.
3. Write the test first, watch it fail, implement, watch it pass.
4. Run the full check set before committing.
5. Review the diff for secrets, uploads, authorization gaps, and unsafe process execution.

**Section sources**
- [CONTRIBUTING.md:118-145](file://CONTRIBUTING.md#L118-L145)
- [docs/superpowers/plans/2026-10-30-cp6.3-6.9-git-loop.md:1-80](file://docs/superpowers/plans/2026-10-30-cp6.3-6.9-git-loop.md#L1-L80)

### Handoff Documentation Patterns
A handoff is a snapshot of one session. It explains how a decision was reached, what was ruled, what could not be verified, and what the next person should do first. It is not the authority: `progress.md` is the record, `nextsteps.md` is the state, and `AGENTS.md` is the rules.

Current handoff pattern:
- Title includes date and topic.
- State the branch, commits, plan, record, and current state.
- List what was done and which gate each item closed.
- Record measured state with platform details.
- Document decisions and why, including the cost if wrong.
- Name what could not be verified.
- Provide the next person's first actions.
- Add the file to `docs/handoffs/README.md` and mark the previous entry superseded.

The current handoff points to the E8.2 midpoint, carrying the read order, environment traps, baseline, and the three things to do before any code.

```mermaid
flowchart TD
    Start["New session or handover"] --> CurrentHandoff["Read docs/handoffs/README.md"]
    CurrentHandoff --> Latest["Open the newest handoff"]
    Latest --> Record["Read progress.md and nextsteps.md for current state"]
    Latest --> Rules["Read AGENTS.md for non-negotiable rules"]
    Latest --> Plan["Open the relevant superpowers plan"]
    Rules --> NextActions["Identify the next actions and blockers"]
    Plan --> NextActions
    Record --> NextActions
    NextActions --> NewHandoff["If this session makes rulings, write a new handoff"]
    NewHandoff --> UpdateIndex["Update docs/handoffs/README.md"]
```

**Diagram sources**
- [docs/handoffs/README.md:1-33](file://docs/handoffs/README.md#L1-L33)
- [docs/handoffs/2026-10-28-e8.2-midpoint.md:1-60](file://docs/handoffs/2026-10-28-e8.2-midpoint.md#L1-L60)

**Section sources**
- [docs/handoffs/README.md:1-33](file://docs/handoffs/README.md#L1-L33)
- [docs/handoffs/2026-10-28-e8.2-midpoint.md:1-120](file://docs/handoffs/2026-10-28-e8.2-midpoint.md#L1-L120)

### Evidence Bundles
Evidence bundles close gates. Each bundle records:
- Source SHA and working-tree state.
- Platform, Node version, tools, and database state.
- Commands that ran.
- Results, including pass/fail counts.
- Failures encountered while closing the gate.
- Requirements checked row by row.
- Privacy notes.
- Limitations.
- Explicitly named limitations of what the bundle does not prove.

The E8.2 baseline bundle demonstrates the expected style: it verifies the ladder, records platform details, starts a live PostgreSQL instance, confirms the application role is not a superuser, runs the live adapter suites, and names Windows-specific limitations such as CRLF formatting and an unusable pnpm shim.

```mermaid
flowchart TD
    Gate["Checkpoint or gate"] --> Baseline["Record source, OS, Node, tools, DATABASE_URL"]
    Baseline --> Commands["Run the exact commands listed by the plan"]
    Commands --> Results["Record results with pass/fail/cancel/skip counts"]
    Results --> Issues{"Failures encountered?"}
    Issues -->|Yes| DocumentIssues["Document fixes and known issues"]
    Issues -->|No| Requirements["Check requirements row by row"]
    DocumentIssues --> Requirements
    Requirements --> Privacy["Confirm no source, prompt, transcript, credential, or path leaked"]
    Privacy --> Limitations["State what the bundle does not prove"]
    Limitations --> Bundle["Save under docs/evidence/"]
```

**Diagram sources**
- [docs/evidence/2026-10-28-e8.2-gate-0.md:1-92](file://docs/evidence/2026-10-28-e8.2-gate-0.md#L1-L92)
- [AGENTS.md:15-30](file://AGENTS.md#L15-L30)

**Section sources**
- [docs/evidence/2026-10-28-e8.2-gate-0.md:1-92](file://docs/evidence/2026-10-28-e8.2-gate-0.md#L1-L92)
- [AGENTS.md:15-30](file://AGENTS.md#L15-L30)

## Dependency Analysis
The workspace declares packages, apps, and tests. Only Biome, TypeScript, and `node --test` are added to the project toolchain. External dependencies are pinned exactly, and `node_modules/` is never committed.

```mermaid
graph LR
    Root["Root package.json<br/>scripts, engines, packageManager"] --> Biome["@biomejs/biome"]
    Root --> TS["typescript"]
    Root --> TypesNode["@types/node"]
    Root --> TestElectron["@vscode/test-electron"]
    Root --> EmbeddedPG["embedded-postgres"]

    Workspace["pnpm-workspace.yaml"] --> Packages["packages/*"]
    Workspace --> Apps["apps/*"]
    Workspace --> Tests["tests/*"]

    Packages --> Contracts["contracts"]
    Packages --> Collaboration["collaboration-domain"]
    Packages --> Memory["memory-core"]
    Packages --> Context["context-core"]
    Packages --> Index["index-core"]
    Packages --> Agent["agent-core"]
    Packages --> DB["db"]

    Apps --> API["api"]
    Apps --> Bridge["local-agent-bridge"]
    Apps --> Extension["desktop-extension"]
```

**Diagram sources**
- [package.json:1-30](file://package.json#L1-L30)
- [pnpm-workspace.yaml:1-8](file://pnpm-workspace.yaml#L1-L8)

### Contribution Guidelines
Contributions follow a bounded loop: plan, implement, review, verify.

| Area | Rule |
|---|---|
| **Code style** | Biome is the only linter and formatter. ESLint and Prettier are not added. |
| **TypeScript** | ESM with `nodenext`, strict compiler options, explicit `.ts` imports, composite builds, declarations, and source maps. |
| **Tests** | `node --test` is the only runner. Vitest, Jest, and Mocha are not added. |
| **Dependencies** | Every dependency is pinned exactly; bumps land in their own commit. |
| **Commits** | One task equals one branch equals one conventional commit. |
| **Definition of done** | The seven commands pass and the gate says what “done” means. |
| **Security review** | Review diffs for secrets, source uploads, authorization gaps, and unsafe process execution. |
| **Failure policy** | Stop after three attempts at the same failure and report the blocker instead of guessing. |

```mermaid
flowchart TD
    Pick["Pick one task from the plan"] --> TestFirst["Write the plan's narrow test first"]
    TestFirst --> WatchFail["Watch it fail"]
    WatchFail --> Implement["Implement the change"]
    Implement --> WatchPass["Watch it pass"]
    WatchPass --> FullSuite["Run all seven commands"]
    FullSuite --> Review["Review diff for security and correctness"]
    Review --> Commit["Commit with a conventional message"]
    Commit --> PR["Open PR and keep CI green"]
```

**Diagram sources**
- [CONTRIBUTING.md:118-173](file://CONTRIBUTING.md#L118-L173)
- [AGENTS.md:100-160](file://AGENTS.md#L100-L160)
- [LOOPS.md:1-8](file://LOOPS.md#L1-L8)

**Section sources**
- [CONTRIBUTING.md:35-58](file://CONTRIBUTING.md#L35-L58)
- [CONTRIBUTING.md:107-173](file://CONTRIBUTING.md#L107-L173)
- [AGENTS.md:80-160](file://AGENTS.md#L80-L160)
- [biome.json:1-22](file://biome.json#L1-L22)
- [tsconfig.base.json:1-24](file://tsconfig.base.json#L1-L24)

### Development Environment Setup
1. Install prerequisites: Node.js `>=26.7.0`, pnpm 12.14.0, and Git.
2. On Windows, enable Developer Mode before installing.
3. Clone the repository and run `pnpm install --frozen-lockfile`.
4. Confirm the baseline by running `pnpm typecheck && pnpm lint && pnpm test`.
5. For live database suites, start the embedded PostgreSQL server using `node scripts/live-db.mjs up`, then run the desired suite with `DATABASE_URL`.

Known expectations:
- `pnpm format:check` can fail on a Windows checkout due to CRLF.
- Some unit tests require a Unix domain socket and POSIX modes; they pass on Linux but fail on Windows.
- `pnpm test:e2e` needs a display; CI runs them under Xvfb.
- Do not use `pnpm run <script>` to fix manually created links; invoke the binary directly when diagnosing.

**Section sources**
- [README.md:25-40](file://README.md#L25-L40)
- [README.md:77-121](file://README.md#L77-L121)
- [CONTRIBUTING.md:12-33](file://CONTRIBUTING.md#L12-L33)
- [CONTRIBUTING.md:35-58](file://CONTRIBUTING.md#L35-L58)
- [AGENTS.md:180-246](file://AGENTS.md#L180-L246)

### Debugging Techniques
- Use the live database script to start and stop a PostgreSQL instance suitable for RLS testing.
- Run the narrowest failing test first, then expand to the full suite.
- Reproduce the documented baseline in `nextsteps.md` before changing anything.
- When numbers differ from the baseline, treat that as the first finding.
- Avoid fixed sleeps in tests; wait for the condition the assertion checks.
- Keep evidence in `docs/evidence/` rather than embedding results in status documents.

**Section sources**
- [CONTRIBUTING.md:35-58](file://CONTRIBUTING.md#L35-L58)
- [AGENTS.md:15-30](file://AGENTS.md#L15-L30)
- [AGENTS.md:160-200](file://AGENTS.md#L160-L200)

### Profiling Tools
The repository does not introduce a custom profiler. Performance investigation should use:
- Node.js profiling flags around the target script or test.
- The existing performance-oriented tooling vendored under `vscode/scripts/code-perf.js` as conceptual reference for perf workflows, while keeping product code out of the vendor tree.
- Careful measurement of the command-line suites rather than visual inspection alone.

No specific profiling command is prescribed by this repository’s top-level configuration.

[No sources needed since this section provides general guidance based on available tooling and repository constraints]

### Release Process, Versioning Strategy, and Compatibility Matrices
The repository does not define a public npm release process in the referenced files. Instead, it uses checkpoint-based development:
- Incremental plans under `docs/superpowers/plans/`.
- Gates closed by evidence bundles under `docs/evidence/`.
- Status tracked in `nextsteps.md` and `progress.md`.
- Compatibility matrices under `docs/compatibility/` documenting providers and editor/OS/Git combinations.

Versioning concerns covered by the repository materials:
- Node and pnpm versions are pinned by `engines` and `packageManager`.
- Dependencies are pinned exactly.
- The vendored editor tree corresponds to VS Code 1.143.0.
- Checkpoints and waves describe feature readiness rather than semantic versioning of published packages.

Compatibility examples:
- OpenCode ACP capabilities.
- Claude Code compatibility.
- Codex CLI compatibility.
- Editor, OS, and Git matrix documentation.

**Section sources**
- [CONTRIBUTING.md:145-173](file://CONTRIBUTING.md#L145-L173)
- [README.md:100-121](file://README.md#L100-L121)
- [nextsteps.md:1-40](file://nextsteps.md#L1-L40)

## Performance Considerations
- The backend uses PostgreSQL with Row Level Security on every tenant table; transactions are scoped to ports where atomicity is required.
- The local index scans safely with bounded walks, a closed ignore list, sha256 hashing, and a disposable SQLite cache with FTS5 retrieval.
- Agent events are persisted in a dedicated lane-event table with strict ordering and lifecycle rules.
- The bridge launches processes with argument arrays, cwd containment, and a closed environment allowlist.
- The memory fabric maintains a log-first store whose cache is a proven replay.
- Windows socket and POSIX-mode tests are known to fail locally; they are not regressions and must not be weakened.

[No sources needed since this section summarizes previously analyzed components]

## Troubleshooting Guide

### Windows Symlinks and pnpm
pnpm creates workspace links with symlinks. Without Developer Mode, Windows refuses them silently, leaving a `node_modules` that appears installed but resolves nothing.

Fix:
1. Enable Developer Mode.
2. Reinstall with `pnpm install --frozen-lockfile`.
3. If necessary, run the installer from an Administrator shell.
4. Diagnose link problems by invoking the binary directly rather than through `pnpm run`.

**Section sources**
- [README.md:25-40](file://README.md#L25-L40)
- [CONTRIBUTING.md:20-33](file://CONTRIBUTING.md#L20-L33)
- [AGENTS.md:180-200](file://AGENTS.md#L180-L200)

### Socket and POSIX Mode Failures
The bridge binds a Unix domain socket and asserts POSIX file modes. These tests pass on Linux but fail on Windows.

Rules:
- Do not weaken, skip, or delete these tests.
- Count grows with new socket tests; re-measure rather than quoting stale numbers.
- CI on Linux is the authority on whether the tree is sound.

**Section sources**
- [README.md:77-100](file://README.md#L77-L100)
- [AGENTS.md:160-200](file://AGENTS.md#L160-L200)

### CRLF Formatting
The index stores LF. On Windows with `core.autocrlf=true`, `pnpm format:check` reports the whole tree.

Fix:
- Set `core.autocrlf=input` and re-checkout, or
- Ignore `format:check` locally and trust CI.

Do not reformat the entire tree just to make a local Windows checkout green.

**Section sources**
- [README.md:77-100](file://README.md#L77-L100)
- [AGENTS.md:200-215](file://AGENTS.md#L200-L215)

### Live Database
Use the provided script to manage a development PostgreSQL instance.

Commands:
- `node scripts/live-db.mjs up` — start and supervise the server.
- `node scripts/live-db.mjs down` — stop it.
- Run suites with the printed `DATABASE_URL`.

The application role is created as non-superuser and non-RLS-bypass so Row Level Security tests remain meaningful.

**Section sources**
- [CONTRIBUTING.md:35-58](file://CONTRIBUTING.md#L35-L58)
- [docs/evidence/2026-10-28-e8.2-gate-0.md:40-92](file://docs/evidence/2026-10-28-e8.2-gate-0.md#L40-L92)

### Definition of Done Checklist
Before marking work complete:
- [ ] The plan states what “done” means.
- [ ] The narrow test fails before the implementation.
- [ ] The narrow test passes after the implementation.
- [ ] All seven commands pass.
- [ ] CI is green.
- [ ] An evidence bundle exists if the gate requires one.
- [ ] The bundle explicitly names what it does not prove.
- [ ] No secrets, source, prompts, transcripts, or credentials were uploaded or logged.

**Section sources**
- [AGENTS.md:15-30](file://AGENTS.md#L15-L30)
- [AGENTS.md:100-160](file://AGENTS.md#L100-L160)
- [LOOPS.md:1-8](file://LOOPS.md#L1-L8)

## Conclusion
Contributing to CodeHaven means following a disciplined loop: read the plan, reproduce the baseline, write the test first, implement narrowly, verify with the full check set, and close gates with evidence. ADRs capture irreversible decisions; handoffs explain how decisions were reached; evidence bundles prove what actually ran.

For everyday contributions:
- Treat `nextsteps.md` and `progress.md` as current state, not decoration.
- Treat `AGENTS.md` as the rules that win over other documents.
- Treat `docs/adr/` as the place to consult before contradicting past design choices.
- Treat `docs/superpowers/plans/` as the implementation contract for each increment.
- Treat `docs/evidence/` as the proof that “green” means more than “tests passed.”
- Treat `docs/handoffs/` as the human-readable story behind the code and decisions.

The product is mostly built but has never run end to end. The remaining critical path is the loop itself: a real provider, a real run, a person watching the surface, and durable lane events flowing from the bridge into the backend.

[No sources needed since this section summarizes without analyzing specific files]