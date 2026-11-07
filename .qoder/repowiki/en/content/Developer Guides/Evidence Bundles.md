# Evidence Bundles

<cite>
**Referenced Files in This Document**
- [nextsteps.md](file://nextsteps.md)
- [progress.md](file://progress.md)
- [development-roadmap-and-checkpoints.md](file://references and planning/development-roadmap-and-checkpoints.md)
- [2026-10-24-cp2-proof-to-memory-persistence.md](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md)
- [2026-10-28-e8.2-gate-0.md](file://docs/evidence/2026-10-28-e8.2-gate-0.md)
- [2026-10-28-e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
- [2026-10-28-e8.2e-surface.md](file://docs/evidence/2026-10-28-e8.2e-surface.md)
- [2026-10-27-e8.2-the-first-watched-run.md](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md)
- [2026-11-01-lane-merge.md](file://docs/evidence/2026-11-01-lane-merge.md)
</cite>

## Update Summary
**Changes Made**
- Added a dedicated section documenting the lane merge evidence bundle as a canonical example of cross-lane integration validation.
- Updated the "Evidence Types Covered by the Repository" table to include lane merge bundles.
- Enhanced the "Successful Bundle Example" section with details from the 2026-11-01 lane merge bundle, including its approach to handling Postgres suite claims, format gate measurements, and per-file/per-cause failure analysis.
- Added guidance on documenting merge-specific concerns such as conflict resolution, lockfile changes, and CI coverage gaps.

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
An evidence bundle is a dated Markdown document that proves a gate, checkpoint, wave, or feature is not merely written but executed and evaluated against its acceptance criteria. In CodeHaven's development model, bundles sit beside plans, ADRs, handoffs, and roadmap checkpoints as the authoritative record that a change has been validated.

The repository's evidence directory contains one file per closed gate or milestone. Each bundle ties:
- The requirement or exit criterion it addresses
- The exact command(s) run
- The machine, branch, date, and baseline commit used
- The actual test output or result
- The tests, routes, tables, or artifacts carrying the claim
- Any known limitations and what the bundle explicitly does not prove

This makes evidence bundles suitable for release readiness checks, regression audits, and handing work to another person or session without guessing what was actually tested.

**Section sources**
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [progress.md:838-842](file://progress.md#L838-L842)

## Project Structure
Evidence bundles live under `docs/evidence`. They are named with a date prefix and a short semantic identifier, for example:
- CP gates: `2026-10-24-cp2-exit-gate.md`, `2026-10-24-cp3-exit-gate.md`
- Wave validations: `2026-10-24-wave-e-memory-persistence.md`, `2026-10-24-wave-f-cp4-index.md`
- Feature checkpoints: `2026-10-26-cp5.7-lane-surface.md`, `2026-10-30-cp7-realtime-stream.md`
- E8.2 milestones: `2026-10-28-e8.2-gate-0.md`, `2026-10-28-e8.2a-approval.md`, `2026-10-28-e8.2e-surface.md`
- Lane merges: `2026-11-01-lane-merge.md`

Related documentation lives nearby:
- `docs/handoffs/` — handoff notes between sessions or phases
- `docs/adr/` — architectural decisions that explain why a criterion was split, deferred, or scoped
- `docs/superpowers/plans/` — execution plans describing tasks such as creating an evidence bundle
- `docs/superpowers/specs/` — specifications that define requirements the evidence later validates
- `references and planning/development-roadmap-and-checkpoints.md` — the roadmap table linking each checkpoint to its evidence file

```mermaid
graph TB
  Plans["Plans<br/>docs/superpowers/plans"] --> Bundle["Evidence Bundle<br/>docs/evidence/<date>-<id>.md"]
  Specs["Specs<br/>docs/superpowers/specs"] --> Bundle
  ADRs["ADR<br/>docs/adr"] --> Bundle
  Roadmap["Roadmap & Checkpoints<br/>references and planning/development-roadmap-and-checkpoints.md"] --> Bundle
  Bundle --> Tests["Tests, Routes, Migrations, Artifacts"]
  Bundle --> CI["CI Runs and Logs"]
  Bundle --> Handoffs["Handoffs<br/>docs/handoffs"]
```

**Diagram sources**
- [development-roadmap-and-checkpoints.md:28-32](file://references and planning/development-roadmap-and-checkpoints.md#L28-L32)
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)

**Section sources**
- [development-roadmap-and-checkpoints.md:28-32](file://references and planning/development-roadmap-and-checkpoints.md#L28-L32)
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)

## Core Components
A well-formed CodeHaven evidence bundle should contain these components:

| Component | Purpose | What to Record |
|---|---|---|
| Title and date | Identifies the milestone and when it was produced | File name, "Written" date, revision/update history if re-run |
| Baseline | Anchors the bundle to a reproducible state | Branch, commit, platform, Node/runtime version, environment variables |
| Requirement reference | States what is being proved | Plan, spec, ADR, roadmap checkpoint, or exit criterion |
| Test commands | Makes the proof executable | Exact shell commands, flags, inputs, and expected behavior |
| Results | Proves execution rather than status | Pass/fail counts, logs, screenshots, API responses, database state |
| Coverage mapping | Links results back to requirements | Tests, routes, migrations, adapters, or UI flows carrying each claim |
| Interpretation | Explains whether acceptance criteria are met | Not just "tests passed," but what those passes mean |
| Stop conditions | Documents safety and failure boundaries | Conditions that would prevent release or require rollback |
| Known limitations | Prevents overclaiming | Platform constraints, skipped suites, unproven paths |
| Archival metadata | Supports auditing and search | Companion files, logs, hashes, related handoffs or ADRs |

The CP2 exit-gate bundle described in the project's plan illustrates this structure: one row per criterion, the command that ran, the result it produced, the tests carrying the claim, stop conditions checked, and things the bundle explicitly does not prove.

**Section sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:234-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L234-L238)
- [progress.md:838-842](file://progress.md#L838-L842)

## Architecture Overview
The evidence creation process is a loop from requirement through verification and archival. It is intentionally lightweight so it can be repeated for every major checkpoint.

```mermaid
flowchart TD
  Start(["Start a Milestone"]) --> Plan["Plan or Spec Defines Exit Criteria"]
  Plan --> ADR["ADR Records Decisions That Change Scope"]
  ADR --> Build["Implement Tests, Routes, Migrations, and Artifacts"]
  Build --> Execute["Run Commands on a Recorded Baseline"]
  Execute --> Capture["Capture Output, Logs, and State"]
  Capture --> Bundle["Write Evidence Bundle<br/>Command + Result + Coverage + Limitations"]
  Bundle --> Review["Peer or Session Review"]
  Review --> Gate{"All Acceptance Criteria Met?"}
  Gate -->|Yes| Archive["Archive Bundle and Link Roadmap"]
  Gate -->|No| Fix["Fix, Re-run, and Update Bundle"]
  Fix --> Execute
  Archive --> Release["Bundle Becomes Part of Release Readiness"]
```

**Diagram sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)
- [development-roadmap-and-checkpoints.md:28-32](file://references and planning/development-roadmap-and-checkpoints.md#L28-L32)

## Detailed Component Analysis

### Evidence Creation Workflow
The repository demonstrates a consistent pattern:
1. A plan task defines the deliverable, including creating the evidence file.
2. The developer runs the required commands against a real or recorded environment.
3. The bundle records the exact command, the baseline, the result, and the tests carrying the claim.
4. The bundle also states stop conditions and explicit non-proofs.
5. The roadmap and progress documents link to the bundle.

For CP2, the plan task labeled B3 required an evidence bundle with one command per exit-gate criterion, recorded results, stop conditions, and explicit non-proofs. The progress document confirms the CP2 exit gate was satisfied on 2026-10-24 and describes the bundle's one-row-per-criterion format.

```mermaid
sequenceDiagram
  participant Dev as "Developer"
  participant Plan as "Plan Task B3"
  participant Runner as "Test Runner / Live Adapter"
  participant Writer as "Bundle Author"
  participant Roadmap as "Roadmap / Progress"

  Dev->>Plan: "Create evidence bundle for CP2"
  Dev->>Runner: "Run exit-gate commands"
  Runner-->>Dev: "Pass/fail results and logs"
  Dev->>Writer: "Record command, result, coverage, limitations"
  Writer-->>Roadmap: "Link bundle and mark gate satisfied"
```

**Diagram sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)
- [progress.md:838-842](file://progress.md#L838-L842)

**Section sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)
- [progress.md:838-842](file://progress.md#L838-L842)

### Successful Bundle Example: CP2 Exit Gate
Although the CP2 bundle file itself could not be read during this analysis, the plan and progress documents describe its structure clearly enough to treat it as a canonical example.

Key characteristics:
- One row per exit-gate criterion.
- The criterion verbatim.
- The command that proved it.
- The actual result produced by that command.
- The tests carrying the claim.
- Five stop conditions checked.
- Two things the bundle explicitly does not prove.

This prevents a bundle from becoming a vague "all tests pass" summary. Instead, it forces traceability from requirement to command to test to conclusion.

**Section sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:234-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L234-L238)
- [progress.md:838-842](file://progress.md#L838-L842)

### Successful Bundle Example: E8.2 Checkpoint Gate
E8.2 uses multiple bundled checkpoints, including:
- `2026-10-28-e8.2-gate-0.md`: a baseline that a stranger can reproduce.
- `2026-10-28-e8.2a-approval.md`: evidence of a human approval step.
- `2026-10-28-e8.2e-surface.md`: surface-level validation where the gate may be marked NOT RUN so the checkpoint is not mistaken for closed.

This shows how evidence bundles can represent different stages of maturity:
- Reproducible baseline
- Human review
- Surface validation
- Explicitly open or not-run gates

**Updated** The E8.2 first-watched-run branch (`e8.2-first-watched-run`) was merged into `main` at commit `f51694cf`, closing 18 of 19 plan tasks. Only E.3 — a person watching a run — remains open and manual. Nothing on the code side blocks it: sign-in, the workspace, the session, one lane, and a replay page were proven over HTTP, but E.3 requires a display and a person, so no agent can close it. The plan defining the remaining manual gate is `docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`, whose Task E.3 instructs the next operator to run the runbook, record screenshots and deviations, and leave the gate open when no display is available.

**Section sources**
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [nextsteps.md:323-377](file://nextsteps.md#L323-L377)
- [nextsteps.md:456-502](file://nextsteps.md#L456-L502)
- [progress.md:1-10](file://progress.md#L1-L10)
- [progress.md:55-65](file://progress.md#L55-L65)
- [progress.md:139-140](file://progress.md#L139-L140)
- [progress.md:2559-2592](file://progress.md#L2559-L2592)
- [progress.md:3223-3264](file://progress.md#L3223-L3264)
- [2026-10-28-e8.2-gate-0.md](file://docs/evidence/2026-10-28-e8.2-gate-0.md)
- [2026-10-28-e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
- [2026-10-28-e8.2e-surface.md](file://docs/evidence/2026-10-28-e8.2e-surface.md)
- [2026-10-27-e8.2-the-first-watched-run.md:1418-1450](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1418-L1450)

### Successful Bundle Example: Lane Merge Integration
The lane merge bundle (`2026-11-01-lane-merge.md`) demonstrates how to validate the integration of two independent lanes (`main` and `ui/surface`) while maintaining rigorous documentation standards. Key patterns include:

**Merge Validation Approach:**
- Git-level verification: parents, merge base, and tree compilation
- Conflict set identification and resolution documentation
- Route authorization verification (ensuring all routes use live role authentication)
- Lockfile change analysis (empty importer block for dependency-free apps)

**Failure Analysis Methodology:**
- Per-file failure classification showing exactly which test files fail
- Per-cause categorization (Unix domain socket errors, POSIX file mode issues, signal escalation)
- Regression detection by comparing pre-merge and post-merge failure sets
- Documentation of stable vs. moving failure counts

**Format Gate Rigor:**
- Measurement on git blobs rather than working copy to handle CRLF differences
- Byte-identity verification against formatter output
- Clear distinction between CI measurement and local measurement
- Documentation of format-only changes with byte-identical comparisons

**Coverage Gap Documentation:**
- Explicit statement about Postgres suite execution status ("has never executed ON THIS BRANCH")
- CI coverage limitations (design studio and web front door outside CI gates)
- Platform-specific failures documented separately from correctness issues
- Manual verification steps for areas not covered by automated tests

**Section sources**
- [2026-11-01-lane-merge.md:1-550](file://docs/evidence/2026-11-01-lane-merge.md#L1-L550)

### Evidence Types Covered by the Repository
From the roadmap and progress records, evidence bundles cover more than unit tests:

| Evidence Type | Example in Repository | Validation Purpose |
|---|---|---|
| Exit gate | CP2 and CP3 exit-gate bundles | All required criteria are proven by recorded commands |
| Wave validation | Memory persistence and CP4 index bundles | A feature wave is complete and integrated |
| Preview integration | CP4 preview bundle | Local index hits reach context assembly and preview |
| Agent transport | E8.2 agent-transport bundle | End-to-end agent communication path exists |
| Approval artifact | E8.2a approval bundle | A human reviewed and approved a checkpoint |
| Surface validation | E8.2e surface bundle | User-facing surface is present; gate may be NOT RUN intentionally |
| Manual watched-run gate | E8.2 Task E.3 in `2026-10-27-e8.2-the-first-watched-run.md` | A person and display must observe the end-to-end loop; no agent can close it |
| Git loop and realtime stream | CP6.3–6.6 and CP7 bundles | Complex integration points have dedicated evidence |
| **Lane merge integration** | `2026-11-01-lane-merge.md` | Independent feature branches combine correctly with comprehensive failure analysis |

**Section sources**
- [development-roadmap-and-checkpoints.md:28-32](file://references and planning/development-roadmap-and-checkpoints.md#L28-L32)
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [2026-10-27-e8.2-the-first-watched-run.md:1418-1450](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1418-L1450)
- [2026-11-01-lane-merge.md:1-550](file://docs/evidence/2026-11-01-lane-merge.md#L1-L550)

## Dependency Analysis
Evidence bundles depend on code, tests, infrastructure, and earlier documentation. The strongest bundles avoid circular reasoning by pointing outward to executable artifacts rather than inward to other documents.

```mermaid
graph LR
  Spec["Spec / Requirement"] --> Criterion["Exit Criterion"]
  ADR["ADR"] --> Criterion
  Criterion --> Command["Recorded Command"]
  Command --> Runtime["Runtime / Database / CI"]
  Runtime --> Result["Result / Log / Artifact"]
  Result --> Bundle["Evidence Bundle"]
  Bundle --> Roadmap["Roadmap / Progress"]
```

**Diagram sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:200-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L200-L238)
- [progress.md:838-842](file://progress.md#L838-L842)

### Coupling and Cohesion
- Low coupling: each bundle focuses on one gate, wave, or feature.
- High cohesion: all rows in a bundle share one milestone and one baseline.
- Indirect dependencies: bundles reference ADRs and plans but do not replace them.
- External dependencies: databases, adapters, CI, OS socket behavior, and platform-specific runtime behavior.

**Section sources**
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [progress.md:838-842](file://progress.md#L838-L842)

## Performance Considerations
Evidence bundles themselves are small text artifacts, but they validate systems where performance matters. When writing evidence for performance-sensitive features, include:
- The benchmark or load command
- Environment size (CPU, memory, database size, dataset)
- Duration, throughput, latency percentiles, or resource usage
- Comparison to an acceptable threshold
- Whether the result is deterministic or noisy
- Any warm-up, cache, or background job state that affects the measurement

Do not record only "the test passed." For performance evidence, the metric and threshold are the acceptance criterion.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Bundle Problems
| Problem | Likely Cause | Resolution |
|---|---|---|
| The bundle says "all tests pass" without showing output | Missing captured result | Replace the summary with the exact command and its output |
| Another person cannot reproduce the run | Missing baseline | Add branch, commit, platform, runtime version, and environment |
| A criterion is claimed without a command | Vague assertion | Add one command per criterion and map it to tests |
| A gate is marked closed when it was never executed | Confusing existence with completion | Use NOT RUN explicitly, as in E8.2e surface |
| A platform limitation is treated as a bug | Misinterpreted cross-platform behavior | Document the known limitation and which platforms pass or fail |
| The bundle refers to another document as proof | Circular documentation | Point to tests, routes, logs, or database state instead |
| Merge failures are not properly categorized | Insufficient failure analysis | Use per-file and per-cause classification as shown in lane merge bundle |
| Format gate results are unreliable | Working copy vs. blob differences | Measure on git blobs, not working copy, to handle line ending differences |

### Platform-Specific Pitfalls
The repository explicitly documents Unix socket and POSIX limitations on Windows. Evidence must not hide platform failures by weakening tests. Instead:
- Record the failure class
- Show Linux passing
- Explain why the same test cannot pass on Windows
- Keep the test strict

This preserves security and correctness while remaining honest about platform differences.

**Section sources**
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [2026-10-28-e8.2e-surface.md](file://docs/evidence/2026-10-28-e8.2e-surface.md)

### Manual Gates Cannot Be Closed by Agents
E8.2 Task E.3 is a deliberate exception to the normal evidence workflow. It requires:
- A display
- A running API
- A real provider install
- A person observing the run go running and then reaching exactly one ending

When no display is available, the bundle must record that limitation and leave the gate open. This is important because it prevents automation from claiming the full loop is closed simply because the backend, producer, surface, and approval gate are implemented.

**Section sources**
- [2026-10-27-e8.2-the-first-watched-run.md:1418-1450](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1418-L1450)
- [progress.md:139-140](file://progress.md#L139-L140)
- [progress.md:2559-2592](file://progress.md#L2559-L2592)

## Conclusion
CodeHaven's evidence bundles turn development milestones into auditable proofs. A good bundle answers five questions:

1. Which requirement or exit criterion am I proving?
2. What exact command did I run?
3. What did the system actually return?
4. Which tests, routes, migrations, or artifacts carry this claim?
5. What did I not prove, and why?

When every gate is backed by a dated, reproducible bundle, the release process becomes less about trusting a status table and more about inspecting recorded execution. Bundles like CP2's exit gate and E8.2's checkpoint series show how to document scenarios, results, interpretation, acceptance criteria, known limitations, and intentional NOT RUN states.

**Updated** E8.2 now represents the clearest milestone boundary yet: 18 of 19 tasks are merged into `main` at `f51694cf`, while E.3 remains the only open task and the only one that requires a person and a display. That distinction is precisely what evidence bundles exist to preserve — the difference between code that is ready and a user loop that has actually run. The lane merge bundle further demonstrates how to handle complex integration scenarios with rigorous failure analysis, format gate validation, and explicit coverage gap documentation.

**Section sources**
- [2026-10-24-cp2-proof-to-memory-persistence.md:234-238](file://docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md#L234-L238)
- [progress.md:838-842](file://progress.md#L838-L842)
- [nextsteps.md:1-20](file://nextsteps.md#L1-L20)
- [nextsteps.md:323-377](file://nextsteps.md#L323-L377)
- [nextsteps.md:456-502](file://nextsteps.md#L456-L502)
- [progress.md:1-10](file://progress.md#L1-L10)
- [progress.md:55-65](file://progress.md#L55-L65)
- [progress.md:139-140](file://progress.md#L139-L140)
- [progress.md:2559-2592](file://progress.md#L2559-L2592)
- [progress.md:3223-3264](file://progress.md#L3223-L3264)
- [2026-10-27-e8.2-the-first-watched-run.md:1418-1450](file://docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md#L1418-L1450)
- [2026-11-01-lane-merge.md:1-550](file://docs/evidence/2026-11-01-lane-merge.md#L1-L550)