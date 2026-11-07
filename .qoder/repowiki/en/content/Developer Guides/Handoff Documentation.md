# Handoff Documentation

<cite>
**Referenced Files in This Document**   
- [AGENTS.md](file://AGENTS.md)
- [progress.md](file://progress.md)
- [docs/docs/handoffs/README.md](file://docs/docs/handoffs/README.md)
- [docs/docs/handoffs/2026-10-20-cp1-session-handoff.md](file://docs/docs/handoffs/2026-10-20-cp1-session-handoff.md)
- [docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md](file://docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md)
- [docs/docs/handoffs/2026-10-22-repository-gap-audit.md](file://docs/docs/handoffs/2026-10-22-repository-gap-audit.md)
- [docs/docs/handoffs/2026-10-23-built-state.md](file://docs/docs/handoffs/2026-10-23-built-state.md)
- [docs/docs/handoffs/2026-10-23-unified-status-and-plan.md](file://docs/docs/handoffs/2026-10-23-unified-status-and-plan.md)
- [docs/docs/handoffs/2026-10-26-pick-up-here.md](file://docs/docs/handoffs/2026-10-26-pick-up-here.md)
- [docs/docs/handoffs/2026-10-28-e8.2-midpoint.md](file://docs/docs/handoffs/2026-10-28-e8.2-midpoint.md)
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
This document describes CodeHaven’s handoff documentation system: the purpose, format, naming conventions, content standards, types of handoffs, workflow, responsibilities, and integration with the broader development process. It is written for both new contributors and experienced collaborators who need to pick up work without re-discovering context.

CodeHaven uses handoffs as durable knowledge transfers between sessions and people. They are not status dashboards; they are instructions, evidence references, decisions, open questions, and next steps that let someone else continue work safely and efficiently.

## Project Structure
Handoff documents live under `docs/docs/handoffs/`. The directory contains one handoff per session or milestone, plus a README that identifies the current handoff and summarizes history.

```mermaid
graph TB
  Root["Repository root"] --> Docs["docs/"]
  Docs --> Handoffs["docs/docs/handoffs/"]
  Handoffs --> Readme["README.md<br/>Index and current handoff pointer"]
  Handoffs --> Session["Session handoff"]
  Handoffs --> Task["Task transition handoff"]
  Handoffs --> Audit["Repository audit handoff"]
  Handoffs --> State["Built state handoff"]
  Handoffs --> Status["Unified status and plan handoff"]
  Handoffs --> Pickup["Pick-up handoff"]
  Handoffs --> Midpoint["Midpoint checkpoint handoff"]
```

**Diagram sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

The repository’s top-level authority for agents and humans is `AGENTS.md`, which prescribes reading order and emphasizes that evidence wins over narrative. The consolidated progress record lives in `progress.md`; it explicitly points readers to the handoff index and current handoff when determining where work is today.

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

## Core Components
A CodeHaven handoff is a structured Markdown document intended to be read by a person or an agent before continuing work. Its core components are:

| Component | Purpose | Typical Location in a Handoff |
|---|---|---|
| Title and date | Identify the handoff and its time horizon | Top of the file |
| Current pick-up point | Tell the reader exactly what to do first | Early section |
| Scope and boundary | Explain what was done and what was intentionally left out | Context section |
| Evidence references | Point to commands, outputs, tests, or bundles that prove claims | Proven section |
| Open questions | Capture unresolved decisions, risks, and unknowns | Questions section |
| Next steps | Provide actionable follow-ups, owners, and dependencies | Next steps section |
| Integration pointers | Link to plans, ADRs, roadmap, evidence, and tracking files | Related documents section |

### Naming Conventions
Handoff filenames follow a consistent pattern:

- **Prefix**: An optional project identifier such as `cp1`, `e8.2`, or a feature name.
- **Date**: ISO-style date prefix so chronological scanning works (for example, `2026-10-20`).
- **Descriptor**: A concise phrase describing the handoff type and subject.
- **Suffix**: Usually `-handoff.md`; some handoffs use descriptive suffixes like `-midpoint.md` or `-pick-up-here.md`.

Examples from the repository include:
- `2026-10-20-cp1-session-handoff.md`
- `2026-10-21-safe-parallel-change-task-2-handoff.md`
- `2026-10-22-repository-gap-audit.md`
- `2026-10-23-built-state.md`
- `2026-10-23-unified-status-and-plan.md`
- `2026-10-26-pick-up-here.md`
- `2026-10-28-e8.2-midpoint.md`

These names encode the checkpoint or increment, the date, and the kind of handoff, making them sortable and searchable.

### Content Standards
A good handoff should answer these questions clearly:

1. **What changed?** Summarize the work scope and outcome.
2. **Why did it change?** Reference plans, ADRs, or constraints.
3. **What is proven?** Link to tests, evidence bundles, or command results.
4. **What is unproven?** List assumptions, skipped environments, or manual-only steps.
5. **What can go wrong?** Include known defects, platform traps, and rollback considerations.
6. **What comes next?** Provide concrete tasks, owners, and blocking dependencies.
7. **Where is the source of truth?** Point at `nextsteps.md`, `progress.md`, plans, ADRs, and evidence — never treat an older handoff as authoritative.

The repository treats older handoffs as snapshots. Their role is historical context, not current state. Current state should always be cross-checked against `nextsteps.md` and `progress.md`.

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

## Architecture Overview
The handoff system is lightweight and documentation-driven. It integrates with four other systems:

```mermaid
graph TB
  Handoffs["Handoff documents<br/>docs/docs/handoffs/"] --> AGENTS["AGENTS.md<br/>Reading order and rules"]
  Handoffs --> Progress["progress.md<br/>Consolidated status"]
  Handoffs --> Plans["Superpowers plans<br/>Incremental planning"]
  Handoffs --> Evidence["Evidence bundles<br/>docs/evidence/"]
  Plans --> Roadmap["Roadmap and checkpoints"]
  Evidence --> Tracking["Development process and gates"]
  AGENTS --> NewSession["New session or collaborator"]
  Progress --> NewSession
  Handoffs --> NewSession
```

**Diagram sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

Handoffs are not isolated narratives. They connect:
- **Planning** (`docs/superpowers/plans/`) through task boundaries and incremental goals.
- **Architecture decisions** (`docs/adr/`) through irreversible choices.
- **Evidence** (`docs/evidence/`) through recorded commands and gate bundles.
- **Tracking** (`nextsteps.md`, `progress.md`) through current state and next actions.

## Detailed Component Analysis

### Handoff Types

#### Session Handoffs
A session handoff captures the state of a single working session. It is useful when work is interrupted, handed to another person, or paused for review.

Typical sections:
- Date and author
- Goal of the session
- What was attempted
- What succeeded and how it was verified
- Environment notes
- Open questions
- Exact next step for the next session

Example path:  
[docs/docs/handoffs/2026-10-20-cp1-session-handoff.md](file://docs/docs/handoffs/2026-10-20-cp1-session-handoff.md)

#### Task Transition Handoffs
A task transition handoff bridges two related tasks, often within the same feature or checkpoint. It explains why one task ends and another begins, and what must remain consistent across the transition.

Typical sections:
- Source task and target task
- Shared assumptions
- Interface or contract changes
- Tests or verification that must survive the transition
- Risks if the receiver ignores the transition

Example path:  
[docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md](file://docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md)

#### Repository Audit Handoffs
An audit handoff records a review of code quality, test coverage, configuration, dependency hygiene, environment traps, or process compliance. It is especially important when no automated check exists.

Typical sections:
- Audit scope
- Criteria used
- Findings grouped by severity
- Commands run to reproduce findings
- Recommended fixes
- Links to affected files and plans

Example path:  
[docs/docs/handoffs/2026-10-22-repository-gap-audit.md](file://docs/docs/handoffs/2026-10-22-repository-gap-audit.md)

#### Built State Handoffs
A built state handoff documents what actually compiles, runs, or has been observed. It distinguishes “written” from “proven,” and avoids claiming completion based only on code existence.

Typical sections:
- Build baseline
- Test results
- Environment requirements
- Known failures and their cause
- Reproduction steps
- Confidence level

Example path:  
[docs/docs/handoffs/2026-10-23-built-state.md](file://docs/docs/handoffs/2026-10-23-built-state.md)

#### Unified Status and Plan Handoffs
A unified status and plan handoff consolidates multiple updates into one decision record. It is appropriate when several areas changed together and need a shared narrative.

Typical sections:
- Decision summary
- Changes by area
- Remaining work
- Blocking items
- Updated timeline
- References to individual handoffs and evidence

Example path:  
[docs/docs/handoffs/2026-10-23-unified-status-and-plan.md](file://docs/docs/handoffs/2026-10-23-unified-status-and-plan.md)

#### Pick-Up Handoffs
A pick-up handoff is a focused entry point for the next person or session. It answers “what should I do first?” and links to deeper context rather than duplicating it.

Typical sections:
- Immediate next action
- Required environment setup
- Minimal reproduction
- Where to find full context
- Who to ask about ambiguities

Example path:  
[docs/docs/handoffs/2026-10-26-pick-up-here.md](file://docs/docs/handoffs/2026-10-26-pick-up-here.md)

#### Checkpoint Summary or Midpoint Handoffs
A midpoint or checkpoint summary handoff documents progress toward a milestone. It should distinguish closed gates, partially completed criteria, and open risks.

Typical sections:
- Checkpoint identifier
- Closed criteria with evidence
- Open criteria with blockers
- Regression risks
- Revised expectations
- Final recommendation for continuation or pause

Example path:  
[docs/docs/handoffs/2026-10-28-e8.2-midpoint.md](file://docs/docs/handoffs/2026-10-28-e8.2-midpoint.md)

**Section sources**
- [docs/docs/handoffs/2026-10-20-cp1-session-handoff.md](file://docs/docs/handoffs/2026-10-20-cp1-session-handoff.md)
- [docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md](file://docs/docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md)
- [docs/docs/handoffs/2026-10-22-repository-gap-audit.md](file://docs/docs/handoffs/2026-10-22-repository-gap-audit.md)
- [docs/docs/handoffs/2026-10-23-built-state.md](file://docs/docs/handoffs/2026-10-23-built-state.md)
- [docs/docs/handoffs/2026-10-23-unified-status-and-plan.md](file://docs/docs/handoffs/2026-10-23-unified-status-and-plan.md)
- [docs/docs/handoffs/2026-10-26-pick-up-here.md](file://docs/docs/handoffs/2026-10-26-pick-up-here.md)
- [docs/docs/handoffs/2026-10-28-e8.2-midpoint.md](file://docs/docs/handoffs/2026-10-28-e8.2-midpoint.md)

### Handoff Workflow

```mermaid
flowchart TD
  Start["Work begins or continues"] --> Decide["Decide whether a handoff is needed"]
  Decide -->|Interruption| Create["Create or update handoff"]
  Decide -->|Checkpoint| Create
  Decide -->|No handover| Continue["Continue work without new handoff"]
  Create --> WriteContext["Write context, scope, and decisions"]
  WriteContext --> WriteEvidence["Record evidence references"]
  WriteEvidence --> WriteOpenQuestions["Capture open questions and risks"]
  WriteOpenQuestions --> WriteNextSteps["Specify next steps and owners"]
  WriteNextSteps --> Review["Review with relevant collaborators"]
  Review --> Publish["Commit handoff to docs/docs/handoffs/"]
  Publish --> UpdateIndex["Update README if this is the current handoff"]
  UpdateIndex --> Receive["Receiver reads AGENTS.md, progress.md, and current handoff"]
  Receive --> Validate["Validate environment and baseline"]
  Validate --> ContinueWork["Continue work from documented pick-up point"]
```

#### Responsibilities

| Role | Responsibilities |
|---|---|
| **Handing-off party** | - Write clear context and boundaries.<br/>- Record what is proven and what is not.<br/>- Link to evidence, plans, and ADRs.<br/>- List open questions and risks.<br/>- Specify exact next steps.<br/>- Avoid copying stale state into new documents. |
| **Receiving party** | - Follow the prescribed reading order.<br/>- Read the current handoff and its index.<br/>- Cross-check state with `nextsteps.md` and `progress.md`.<br/>- Reproduce the baseline before changing anything.<br/>- Ask questions about ambiguous or missing context.<br/>- Treat older handoffs as history, not truth. |
| **Reviewer** | - Verify that evidence is linked, not implied.<br/>- Check that open questions are visible.<br/>- Confirm next steps are actionable.<br/>- Ensure the document does not duplicate status already tracked elsewhere. |
| **Process owner** | - Maintain the handoff index.<br/>- Keep naming conventions consistent.<br/>- Encourage evidence-based writing.<br/>- Retire outdated handoffs without deleting useful history. |

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

### Writing Effective Handoffs

#### Capturing Critical Context
Include:
- The problem being solved.
- Constraints learned during implementation.
- Platform-specific behavior.
- Dependencies on external tools, providers, or services.
- The exact commit or branch that represents the starting state.

Avoid:
- Long prose without structure.
- Claims without evidence.
- Repeating status already maintained in `progress.md`.
- Treating a handoff as the source of truth for current state.

#### Capturing Open Questions
Every handoff should have explicit open questions. Examples:
- Which provider should be selected?
- Is a decision reversible?
- Does a fix require manual verification?
- Are there security or authorization implications?
- Will the change affect CI, Windows, or local development differently?

#### Capturing Next Steps
Next steps should be specific enough that another person can start without asking clarifying questions. Prefer:
- File paths.
- Command examples.
- Expected outcomes.
- Owners or reviewers.
- Dependencies and blockers.

#### Integrating with Broader Tracking Systems
Handoffs integrate with:
- **Plans**: Use `docs/superpowers/plans/` to explain why a task exists.
- **ADR**: Reference irreversible architecture decisions.
- **Evidence**: Point to `docs/evidence/` bundles for gates and recorded runs.
- **Progress tracking**: Refer to `nextsteps.md` and `progress.md` for current state.
- **Roadmap**: Connect handoffs to checkpoints and milestones.

```mermaid
sequenceDiagram
    participant Author as "Author"
    participant Handoff as "Handoff document"
    participant Index as "Handoff index"
    participant Tracker as "Tracking files"
    participant Receiver as "Receiver"

    Author->>Handoff: Write context, evidence, open questions, next steps
    Author->>Index: Update current handoff pointer
    Author->>Tracker: Reference plans, ADRs, evidence, progress
    Receiver->>Index: Find current handoff
    Receiver->>Tracker: Read reading order and current state
    Receiver->>Handoff: Read pick-up point and details
    Receiver->>Receiver: Validate environment and baseline
```

**Diagram sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

## Dependency Analysis
Handoffs depend on surrounding artifacts and lose value when those artifacts drift.

```mermaid
graph LR
  H["Handoff"] --> P["Plan"]
  H --> A["ADR"]
  H --> E["Evidence"]
  H --> N["nextsteps.md"]
  H --> R["progress.md"]
  P --> C["Checkpoints"]
  E --> G["Gates"]
  N --> S["Current state"]
  R --> S
```

Key relationships:
- **Handoff ↔ Plan**: The plan justifies scope; the handoff reports what happened against it.
- **Handoff ↔ ADR**: Decisions constrain implementation; handoffs may record deviations or consequences.
- **Handoff ↔ Evidence**: Evidence proves claims; handoffs summarize and link to it.
- **Handoff ↔ Tracking**: Tracking files provide canonical state; handoffs describe transitions around that state.

Potential circularity is minimal because handoffs are documents, not executable contracts. The main risk is stale references. Mitigation:
- Always point to the latest `progress.md` and `nextsteps.md`.
- Mark older handoffs as historical.
- Review handoffs when closing checkpoints.

**Diagram sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

## Performance Considerations
Handoff documentation is low overhead but high signal. To keep it efficient:

- **Keep handoffs readable.** A focused document is better than a sprawling narrative.
- **Link deeply, repeat little.** Pointers to plans, ADRs, evidence, and tracking reduce duplication and rot.
- **Update incrementally.** Add findings as they occur instead of rewriting everything later.
- **Separate proven from claimed.** This reduces false confidence and saves investigation time later.
- **Use dates and identifiers.** They make handoffs searchable and comparable.
- **Avoid embedding raw logs or screenshots unless necessary.** Prefer command references and file paths.

## Troubleshooting Guide

### Common Problems

| Problem | Likely Cause | Resolution |
|---|---|---|
| Receiver cannot find the current handoff | README or index not updated | Update `docs/docs/handoffs/README.md` and confirm it points to the active handoff. |
| Receiver follows outdated state | Older handoff treated as authoritative | Direct the receiver to `nextsteps.md` and `progress.md`; mark older handoffs as history. |
| Claims cannot be verified | Missing evidence references | Add links to tests, commands, or `docs/evidence/` bundles. |
| Work stalls after handoff | No explicit next step | Rewrite the pick-up section with exact commands, files, and expected outcomes. |
| Platform-specific failure surprises receiver | Missing environment trap | Document OS, Node version, database, display, or privilege requirements. |
| Duplicate status appears | Handoff copied tracking data | Remove duplicated status and point to existing tracking files. |

### Quick Checklist Before Publishing a Handoff
- [ ] Filename follows the date-prefix and descriptor convention.
- [ ] README points to the current handoff.
- [ ] First section tells the receiver what to do immediately.
- [ ] Evidence is linked, not summarized as proof.
- [ ] Open questions are explicit.
- [ ] Next steps name files, commands, owners, or blockers.
- [ ] Stale status is removed and replaced with pointers.
- [ ] Platform traps and environment requirements are included.

**Section sources**
- [AGENTS.md:1-20](file://AGENTS.md#L1-L20)
- [progress.md:1-30](file://progress.md#L1-L30)

## Conclusion
CodeHaven’s handoff documentation system turns collaborative development into a traceable conversation across sessions and people. The most important rule is simple: handoffs are bridges, not archives. They should be short enough to read, specific enough to act on, and linked enough to stay synchronized with plans, evidence, and tracking.

When writing a handoff, focus on what matters to the next person: where to start, what is real, what is uncertain, and what comes next. When reviewing one, look for missing evidence, vague next steps, and hidden assumptions. And when reading one, always verify current state against `nextsteps.md` and `progress.md` before trusting any snapshot.