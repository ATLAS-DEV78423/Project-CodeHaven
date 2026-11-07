# Implementation Plans and Specifications

<cite>
**Referenced Files in This Document **
- [AGENTS.md](file://AGENTS.md)
- [CLAUDE.md](file://CLAUDE.md)
- [nextsteps.md](file://nextsteps.md)
- [progress.md](file://progress.md)
- [README.md](file://docs/handoffs/README.md)
- [2026-10-27-e8.2-the-first-watched-run.md](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md)
- [2026-10-30-phased-execution-to-beta.md](file://docs/superpowers/plans/2026-10-30-phased-execution-to-beta.md)
- [2026-10-30-cp7-realtime-stream.md](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md)
- [2026-10-24-first-party-auth-and-workspace-join.md](file://docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md)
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
This document explains how CodeHaven plans and specifies work under the superpowers framework. It focuses on:

- The planning methodology used to break complex features into phases, checkpoints, tasks, and gates.
- The structure and conventions of implementation plans.
- The relationship between technical specifications and implementation plans.
- How progress is tracked through evidence bundles, status documents, and handoffs.
- How plans coordinate across team members and evolving requirements.
- Examples drawn from completed or active plans, including E8.2 (the first watched run), phased execution toward beta, and the CP7 realtime lane stream.

The repository treats `AGENTS.md` as the authority for process rules. Other documents support it but do not override it; `docs/evidence/` records what actually ran.

**Section sources**
- [AGENTS.md:1-40](file://AGENTS.md#L1-L40)
- [CLAUDE.md:1-32](file://CLAUDE.md#L1-L32)

## Project Structure
CodeHaven’s planning artifacts live under `docs/superpowers/`:

| Area | Purpose | Example |
|---|---|---|
| `docs/superpowers/plans/` | Task-driven implementation plans with goals, constraints, checkpoints, file ownership, and gate commands. | E8.2, phased execution, CP7 stream plan. |
| `docs/superpowers/specs/` | Technical design proposals that define contracts, flows, security assumptions, data changes, and acceptance scenarios before implementation. | First-party auth and workspace join spec. |
| `docs/handoffs/` | Session snapshots explaining decisions, environment traps, baselines, and next actions. They are history, not state. | Current midpoint handoff for E8.2. |
| `docs/evidence/` | Command-backed bundles closing gates. A status table does not close a gate by itself. | Checkpoint A approval bundle, surface bundle, etc. |
| `nextsteps.md` | Live checklist of proven, written, and open items; the pick-up point for new work. | Ordered roadmap plus current left-to-build list. |
| `progress.md` | Consolidated implementation record: what exists, what is proven, what has never happened, and where the work goes next. | Honest MVP scope and checkpoint states. |

```mermaid
graph TB
  AGENTS["AGENTS.md<br/>Repository rules"] --> SUPERPOWERS_PLANS["Superpowers plans"]
  AGENTS --> HANDOFFS["Handoffs"]
  NEXTSTEPS["nextsteps.md<br/>Roadmap and checklist"] --> SUPERPOWERS_PLANS
  PROGRESS["progress.md<br/>Implementation record"] --> SUPERPOWERS_PLANS
  SPEC["Technical specs"] --> SUPERPOWERS_PLANS
  SUPERPOWERS_PLANS --> EVIDENCE["Evidence bundles"]
  HANDOFFS --> NEXTSTEPS
  EVIDENCE --> PROGRESS
```

**Diagram sources**
- [AGENTS.md:1-40](file://AGENTS.md#L1-L40)
- [nextsteps.md:1-40](file://nextsteps.md#L1-L40)
- [progress.md:1-40](file://progress.md#L1-L40)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

**Section sources**
- [AGENTS.md:1-40](file://AGENTS.md#L1-L40)
- [nextsteps.md:1-40](file://nextsteps.md#L1-L40)
- [progress.md:1-40](file://progress.md#L1-L40)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

## Core Components
CodeHaven’s planning system consists of five core components:

1. **Authority and rules**
   - `AGENTS.md` defines what “done” means, verification commands, platform rules, security rules, and non-negotiable toolchain constraints.
   - `CLAUDE.md` points agents to `AGENTS.md` rather than duplicating rules.

2. **State documents**
   - `nextsteps.md` is the authoritative checklist: proven, written, or open.
   - `progress.md` is the consolidated narrative record and audit trail.

3. **Specs**
   - Long-lived technical designs describing goals, flows, contracts, security invariants, data changes, rollout steps, and acceptance scenarios.
   - Specs are reviewed and approved before being decomposed into executable tasks.

4. **Plans**
   - Short-lived implementation plans tied to a feature, checkpoint, or slice.
   - Each plan lists global constraints, starting facts, files owned, checkpoints, tasks, dependencies, gates, and evidence bundles.

5. **Execution and review artifacts**
   - Handoffs capture session decisions, environment traps, baselines, and the next prompt for another agent or teammate.
   - Evidence bundles close gates with actual command output and explicit limitations.

**Section sources**
- [AGENTS.md:1-120](file://AGENTS.md#L1-L120)
- [CLAUDE.md:1-32](file://CLAUDE.md#L1-L32)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [progress.md:1-80](file://progress.md#L1-L80)

## Architecture Overview
The planning architecture connects people, documents, code, and tests in a closed feedback loop:

```mermaid
sequenceDiagram
    participant Person as "Person"
    participant Spec as "Technical spec"
    participant Plan as "Implementation plan"
    participant Agent as "Agent / Team member"
    participant Code as "Codebase"
    participant Tests as "Tests"
    participant Evidence as "Evidence bundle"
    participant State as "nextsteps.md / progress.md"

    Person->>Spec: "Propose goal, contract, risks, acceptance"
    Spec-->>Plan: "Approved design becomes input"
    Plan->>Agent: "Checkpoints, tasks, files, gates"
    Agent->>Code: "Implement one task at a time"
    Agent->>Tests: "Write failing test first"
    Tests-->>Agent: "Pass locally and on required platforms"
    Agent->>Evidence: "Record command, result, and limitation"
    Evidence-->>State: "Close gate without restating stale numbers"
    State-->>Plan: "Unblock dependent checkpoints"
```

**Diagram sources**
- [AGENTS.md:1-80](file://AGENTS.md#L1-L80)
- [nextsteps.md:1-60](file://nextsteps.md#L1-L60)
- [progress.md:1-60](file://progress.md#L1-L60)
- [2026-10-27-e8.2-the-first-watched-run.md:1-60](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L60)

## Detailed Component Analysis

### Planning Methodology
CodeHaven uses a layered approach:

| Layer | Artifact | Responsibility |
|---|---|---|
| Roadmap and state | `nextsteps.md`, `progress.md` | What is present, tested, connected, integrated, and what remains. |
| Design | `docs/superpowers/specs/*` | Technical contract, security model, data changes, rollout, acceptance. |
| Execution plan | `docs/superpowers/plans/*` | Tasks, files, checkpoints, dependencies, gates, evidence. |
| Session continuity | `docs/handoffs/*` | Decisions, environment traps, baseline, next action. |
| Proof | `docs/evidence/*` | Gate closure with command, result, and explicit limitation. |

Key principles:

- One task per commit.
- Write the failing test first, then implement, then watch it pass.
- Every number carries its platform and database state.
- A green local run is not evidence unless recorded.
- Review alone is not proof; every defect found against the live database was in code read twice.
- “Done” requires a gate checked and an evidence bundle.

```mermaid
flowchart TD
  Idea["Feature idea or requirement"] --> Spec["Technical spec"]
  Spec --> Review["Review and approval"]
  Review --> Plan["Implementation plan"]
  Plan --> Tasks["Tasks with tests and files"]
  Tasks --> Verify["Run gate commands"]
  Verify --> Evidence["Record evidence bundle"]
  Evidence --> State["Update nextsteps.md / progress.md"]
  State --> Next["Unblock dependent work"]
```

**Diagram sources**
- [AGENTS.md:1-80](file://AGENTS.md#L1-L80)
- [2026-10-27-e8.2-the-first-watched-run.md:1-60](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L60)

**Section sources**
- [AGENTS.md:1-120](file://AGENTS.md#L1-L120)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [progress.md:1-80](file://progress.md#L1-L80)

### Plan Structure
A CodeHaven implementation plan normally includes:

- Goal and architecture summary.
- Tech stack and authorities.
- Global constraints copied from `AGENTS.md`.
- Starting facts with exact paths and evidence.
- File structure showing responsibilities.
- Checkpoint map with dependencies, gates, and evidence filenames.
- Tasks grouped by checkpoint.
- Parallelism rules and sequencing constraints.
- Commands for the gate baseline and gate closure.

Example structure reference:
- [2026-10-27-e8.2-the-first-watched-run.md:1-60](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L60)
- [2026-10-30-cp7-realtime-stream.md:1-60](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L1-L60)

**Section sources**
- [2026-10-27-e8.2-the-first-watched-run.md:1-100](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L100)
- [2026-10-30-cp7-realtime-stream.md:1-100](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L1-L100)

### Checkpoints, Tasks, and Gates
A checkpoint is a milestone whose gate is closed only by a command-backed evidence bundle. Tasks are the smallest executable units inside a checkpoint.

E8.2 example checkpoints:

| Checkpoint | Dependency | Gate purpose | Evidence filename pattern |
|---|---|---|---|
| 0 · Baseline | None | Record a stranger-reproducible baseline with OS and database state. | `2026-10-28-e8.2-gate-0.md` |
| A · Approval | 0 | Denial starts no process; acceptance launches the displayed object. | `2026-10-28-e8.2a-approval.md` |
| B · Launch from handoff | A | Production composition calls launch with correct instructions and workspace root. | `2026-10-28-e8.2b-launch.md` |
| C · Producer | B | Normalized events arrive once and idempotently at the durable route. | `2026-10-28-e8.2c-producer.md` |
| D · Server entry point | 0 | Composition root applies schema, serves authenticated routes, refuses without a database. | `2026-10-28-e8.2d-composition.md` |
| E · Surface | C, D | Mission Control shows running state and four endings; replay reproduces rows. | `2026-10-28-e8.2e-surface.md` |
| X · Honesty | 0 | Fix known defects discovered while building the plan. | `2026-10-28-cp5.5-live.md` |

Sequencing rules matter:

- `A ∥ D` can start together because they share no files.
- `B → C → E` are sequential because they touch shared client seams.
- `X` runs in parallel because it touches different packages.

```mermaid
stateDiagram-v2
  [*] --> Baseline
  Baseline --> Approval
  Baseline --> ServerEntry
  Approval --> LaunchFromHandoff
  ServerEntry --> Producer
  LaunchFromHandoff --> Producer
  Producer --> Surface
  Surface --> [*]
```

**Diagram sources**
- [2026-10-27-e8.2-the-first-watched-run.md:100-180](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L100-L180)

**Section sources**
- [2026-10-27-e8.2-the-first-watched-run.md:100-200](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L100-L200)

### Relationship Between Plans and Specs
Specs describe the right problem and contract; plans describe how to implement it safely.

First-party authentication and workspace join spec:

- Defines account, device session, workspace membership, invitation, and realtime authorization concepts.
- Specifies flows for registration, login, email verification, invite acceptance, workspace selection, ticket minting, reconnect, and revocation.
- Lists security invariants, data changes, rollout steps, and acceptance scenarios.
- States gaps between proposal and implemented code.

The spec feeds later implementation planning by clarifying boundaries, failure modes, and security assumptions. It also shows how a spec can remain a proposal until implementation and evidence prove otherwise.

```mermaid
flowchart LR
  SpecGoal["Spec goal"] --> Flows["Auth, join, realtime flows"]
  Flows --> Security["Security and privacy invariants"]
  Security --> Data["Data and migration changes"]
  Data --> Rollout["Rollout plan"]
  Rollout --> Acceptance["Acceptance scenarios"]
  Acceptance --> Plan["Task decomposition in implementation plans"]
```

**Diagram sources**
- [2026-10-24-first-party-auth-and-workspace-join.md:1-139](file://docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md#L1-L139)

**Section sources**
- [2026-10-24-first-party-auth-and-workspace-join.md:1-139](file://docs/superpowers/specs/2026-10-24-first-party-auth-and-workspace-join.md#L1-L139)

### Phased Execution and Coordination
Phased execution splits remaining roadmap work into waves that can be executed in parallel when safe, while preserving real dependencies.

Phases from the phased execution plan:

| Phase | Scope | Gate | Key constraint |
|---|---|---|---|
| A | Close open seams of existing work | Refuse lanes for providers that cannot run before joining. | May collide with B on one file. |
| B | Snapshots, diffs, apply, conflict recovery | Diff applies; conflicts recover from journal. | Requires accepted design spec. |
| C | Routes, evidence, recovery tests | Snapshot crosses wire; recovery fails when journal is removed. | Depends on B contracts. |
| D | Realtime lane stream, memory queue, outbox consumer | Lane row moves when event lands. | Server seam precedes client streaming. |
| E | Packaging, signing, updates, two clients, security pass | Stranger can install. | Should follow D. |

Coordination rules:

- Each phase closes by running the repository’s own gate commands from the repo root.
- The failing-test set must match the baseline count exactly, with `not ok` lists diffed.
- Subagent-driven development assigns one agent per slice with disjoint file sets.
- Findings that contradict earlier assumptions are recorded explicitly rather than ignored.

```mermaid
flowchart TD
  A["Phase A<br/>Open seams"] --> B["Phase B<br/>Snapshot, diff, apply, recovery"]
  B --> C["Phase C<br/>Routes, evidence, recovery tests"]
  C --> D["Phase D<br/>Realtime stream, queue, outbox"]
  D --> E["Phase E<br/>Packaging, signing, update, security"]
  A -.->|"File collision possible"| B
```

**Diagram sources**
- [2026-10-30-phased-execution-to-beta.md:1-155](file://docs/superpowers/plans/2026-10-30-phased-execution-to-beta.md#L1-L155)

**Section sources**
- [2026-10-30-phased-execution-to-beta.md:1-155](file://docs/superpowers/plans/2026-10-30-phased-execution-to-beta.md#L1-L155)

### Completed Plan Example: E8.2 — The First Watched Run
E8.2 is the slice that makes the product loop demonstrable. It is not just another ladder checkpoint; it connects editor, bridge, API, adapter transport, durable lane events, server composition, and Mission Control.

Progression highlights:

1. **Audit the seams**
   - Identify unplugged seams with exact file paths.
   - Promote missing server entry point to a dedicated checkpoint because it blocks the whole roadmap.
   - Separate honest fixes (`X`) from the main sequence.

2. **Establish a baseline**
   - Measure unit tests, integration tests, lint, TypeScript checks, and database connectivity.
   - Record OS, Node version, and whether `DATABASE_URL` is set.
   - Do not copy numbers from stale documents.

3. **Build sequentially where needed**
   - Approval gate at the process port.
   - Production launch composition.
   - Pure producer mapping agent events to lane-event envelopes.
   - API composition root and migration path.
   - Surface reading durable lane events.

4. **Close each gate with evidence**
   - Each checkpoint has a specific gate condition and evidence bundle.
   - Limitations are stated explicitly.

```mermaid
sequenceDiagram
    participant Editor as "Editor"
    participant Bridge as "Bridge"
    participant Adapter as "Adapter transport"
    participant Producer as "Lane-event producer"
    participant API as "API"
    participant Stream as "Mission Control surface"

    Editor->>Bridge: "Start lane with handoff"
    Bridge->>Adapter: "Launch after person approves"
    Adapter-->>Producer: "Normalized agent events"
    Producer->>API: "Post durable lane events"
    API-->>Stream: "Replay and live lane frame"
    Stream-->>Editor: "Running state and ending"
```

**Diagram sources**
- [2026-10-27-e8.2-the-first-watched-run.md:1-120](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L120)

**Section sources**
- [2026-10-27-e8.2-the-first-watched-run.md:1-200](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L200)

### Evolving Plans When Requirements Change
Plans evolve through explicit findings rather than silent rewriting:

- The phased execution plan initially assumed some parallelism, then corrected it after implementing agents found file collisions.
- It recorded that `git.diff` was already wired end to end, changing what the next implementer should build.
- Contract mismatches such as missing schema fields or incompatible enums were treated as decisions, not paper-over gaps.
- Findings that changed dispatch were preserved so future planners do not repeat the same assumption.

Best practices shown by these examples:

- Keep plans small enough to verify.
- Name files explicitly.
- Declare dependencies and parallelism carefully.
- Record contradictions between plan and code.
- Preserve reasons for deliberate exclusions.

**Section sources**
- [2026-10-30-phased-execution-to-beta.md:60-155](file://docs/superpowers/plans/2026-10-30-phased-execution-to-beta.md#L60-L155)

### Review Process and Approval Workflow
Review and approval are document-backed, not verbal:

1. **Read the authority first**
   - New contributors and agents read `AGENTS.md`, then `nextsteps.md`, then relevant plans and ADRs.
   - Handoffs explain how a decision was reached; they are not the source of truth.

2. **Separate proven from written**
   - `[P]` means a command ran and produced evidence.
   - `[W]` means code exists and typechecks.
   - `[ ]` means open.

3. **Gate closure requires evidence**
   - A bundle contains the command, result, and what it does not prove.
   - Status tables close nothing.

4. **Handoffs carry context**
   - Current handoff points to the next prompt, baseline, environment traps, and order of remaining tasks.
   - Superseded handoffs are kept as history.

```mermaid
flowchart TD
  Start["Pick up next task"] --> ReadRules["Read AGENTS.md"]
  ReadRules --> ReadState["Read nextsteps.md and progress.md"]
  ReadState --> ReadPlan["Read the plan for the area"]
  ReadPlan --> ReadHandoff["Read current handoff if present"]
  ReadHandoff --> TestFail["Write failing test"]
  TestFail --> Implement["Implement one task"]
  Implement --> Gate["Run gate commands"]
  Gate --> Bundle["Create evidence bundle"]
  Bundle --> Update["Update nextsteps.md / progress.md"]
  Update --> Done["Gate closed"]
```

**Diagram sources**
- [AGENTS.md:1-80](file://AGENTS.md#L1-L80)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

**Section sources**
- [AGENTS.md:1-120](file://AGENTS.md#L1-L120)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

## Dependency Analysis
Planning dependencies form a layered graph:

```mermaid
graph TB
  Rules["AGENTS.md"] --> StateDocs["nextsteps.md / progress.md"]
  Rules --> Plans["Implementation plans"]
  Rules --> Handoffs["Handoffs"]
  Specs["Technical specs"] --> Plans
  StateDocs --> Plans
  Plans --> Evidence["Evidence bundles"]
  Evidence --> StateDocs
  Handoffs --> StateDocs
```

**Diagram sources**
- [AGENTS.md:1-80](file://AGENTS.md#L1-L80)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [progress.md:1-80](file://progress.md#L1-L80)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

Coupling observations:

- `AGENTS.md` is a high-cohesion rule layer; plans and handoffs depend on it but do not change it casually.
- `nextsteps.md` is the central coordination point; plans and evidence update it rather than duplicating status.
- Plans depend on specs when a contract or security model is already agreed.
- Evidence depends on plans and tests; it is not independent of implementation.
- Handoffs depend on state documents and are superseded as newer sessions land.

**Section sources**
- [AGENTS.md:1-120](file://AGENTS.md#L1-L120)
- [nextsteps.md:1-120](file://nextsteps.md#L1-L120)
- [progress.md:1-120](file://progress.md#L1-L120)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

## Performance Considerations
Planning performance matters as much as code performance:

- Small, focused plans reduce review cost and merge risk.
- Checkpoints should be independently closable when possible.
- Parallel phases must be validated for file overlap.
- Evidence should avoid re-running expensive operations unnecessarily but must reproduce the gate.
- Avoid fixed sleeps in tests; wait for conditions.
- Record platform and database state with every metric so maintenance work does not introduce regressions.

These rules come directly from repository process guidance and plan constraints.

**Section sources**
- [AGENTS.md:80-160](file://AGENTS.md#L80-L160)
- [2026-10-27-e8.2-the-first-watched-run.md:1-80](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1-L80)
- [2026-10-30-cp7-realtime-stream.md:1-80](file://docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md#L1-L80)

## Troubleshooting Guide
Common planning and execution problems and their documented resolutions:

| Problem | Resolution |
|---|---|
| A plan claims completion without evidence | Close the gate with a bundle containing command, result, and limitation. |
| Numbers disagree between documents | Re-measure from the baseline and update `nextsteps.md` and `progress.md`; do not copy stale counts. |
| A Windows test suite fails differently from Linux | Record both results; do not weaken or skip tests to make Windows green. |
| A handoff looks like the source of truth | Treat it as history; current state lives in `nextsteps.md` and `progress.md`. |
| A spec is confused with implementation | Check the spec’s status line; this project marks proposals separately from built code. |
| An agent reports “reviewed” as “proven” | Review alone is insufficient; evidence is required. |
| Parallel phases collide on one file | Sequence them or move the conflicting diff first. |

**Section sources**
- [AGENTS.md:40-120](file://AGENTS.md#L40-L120)
- [nextsteps.md:1-80](file://nextsteps.md#L1-L80)
- [progress.md:1-80](file://progress.md#L1-L80)
- [README.md:1-33](file://docs/handoffs/README.md#L1-L33)

## Conclusion
CodeHaven’s implementation plans and specifications form a disciplined pipeline:

- Specs define the contract and risks.
- Plans translate approved designs into tasks, files, checkpoints, and gates.
- Handoffs preserve human context and decisions.
- Evidence proves gates.
- `nextsteps.md` and `progress.md` keep the team aligned without becoming stale status copies.

The most important rule is repeated throughout the repository: “done” means a gate says so and a bundle records it. Plans succeed when they stay small, precise, dependency-aware, and grounded in runnable evidence rather than optimistic status tables.