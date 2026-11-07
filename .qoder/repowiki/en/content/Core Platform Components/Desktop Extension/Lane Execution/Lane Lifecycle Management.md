# Lane Lifecycle Management

<cite>
**Referenced Files in This Document**
- [lane-start.ts](file://apps/desktop-extension/src/session/lane-start.ts)
- [lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts)
- [worktree-provisioning.ts](file://apps/desktop-extension/src/session/worktree-provisioning.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [ADR-0008-local-git-worktree-boundary.md](file://docs/adr/ADR-0008-local-git-worktree-boundary.md)
- [cp5.7-lane-surface.md](file://docs/evidence/2026-10-26-cp5.7-lane-surface.md)
- [cp6.1-6.2-worktrees.md](file://docs/evidence/2026-10-26-cp6.1-6.2-worktrees.md)
- [lane-start.test.ts](file://apps/desktop-extension/test/lane-start.test.ts)
- [lane-run.test.ts](file://apps/desktop-extension/test/lane-run.test.ts)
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
This document explains how lanes are created and executed through a strict two-phase lifecycle:

1. **Join the control plane:** authenticate, authorize workspace membership, and reserve a lane on the server before touching local disk.
2. **Provision local worktrees:** create and verify an isolated Git worktree through the bridge, then attach only safe metadata to the API.

The system separates lane creation from agent launch. A lane may be joined and provisioned without launching an agent, but a run always includes detection, join, provisioning, and launch. Failure is reported as a phase rather than a generic error, so callers can distinguish whether the problem occurred before or after any side effects were taken.

## Project Structure
Lane lifecycle management lives primarily in the desktop extension session layer, with contracts defining the bridge protocol used by the local Git authority.

```mermaid
graph TB
  Caller["Caller"] --> Start["startLane<br/>lane-start.ts"]
  Start --> Run["runLane<br/>lane-run.ts"]
  Start --> Provision["prepareLaneStart / provisionLaneWorktree<br/>worktree-provisioning.ts"]
  Provision --> Bridge["Local Agent Bridge<br/>bridge.ts"]
  Start --> ApiClient["Control Plane API Client"]
  Run --> Adapter["Agent Adapter"]
  Run --> Transport["Agent Transport Bridge"]
  Transport --> Bridge
```

**Diagram sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Core Components

### Lane Creation Phase
`startLane` performs lane creation in this order:

1. Join the lane through the authenticated API client.
2. Prepare lane start through the provisioning seam.
3. Return a handoff containing workspace identifiers, lane identifiers, safe metadata, and a bridge-local working directory.

The function explicitly does not implement a shared-checkout fallback. The only working directory it reports is one created and verified by the bridge.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

### Lane Execution Phase
`runLane` composes provider discovery, lane joining, worktree provisioning, agent launch, and durable event posting into one execution pipeline.

Its ordering rules are intentional:

| Step | Responsibility | Why it runs here |
|---|---|---|
| Detection | Ask the adapter whether its provider is available | Avoids creating a lane when no local provider exists |
| Capability discovery | Read the adapter's manifest | Ensures the lane is joined under the actual runtime capabilities |
| Join | Call `startLane` | Authorizes the lane before provisioning |
| Provision | Create and verify a worktree through the bridge | Isolates execution away from the shared checkout |
| Launch | Start the agent process | Only happens after approval and successful provisioning |
| Event stream | Post events durably | Becomes the single reader for the running lane |

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### Worktree Provisioning Seam
The provisioning seam owns the bridge calls that create and verify a managed worktree. It returns either:

- A ready handoff with safe metadata and a bridge-local path.
- A failure with a fixed phase: create, verification, or attachment.
- Retained worktree details when later recovery is required.

The API receives only label, branch, base commit, and state. Absolute paths never cross into API metadata.

**Section sources**
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Run as "runLane"
    participant Adapter as "Agent Adapter"
    participant Start as "startLane"
    participant Provision as "provisionLaneWorktree"
    participant Bridge as "Local Agent Bridge"
    participant Api as "Control Plane API"

    Caller->>Run: "RunLaneInput"
    Run->>Adapter: "detect()"
    Adapter-->>Run: "available or unavailable"
    Run->>Adapter: "capabilities()"
    Adapter-->>Run: "providerId + capabilities"
    Run->>Start: "join + prepare lane start"
    Start->>Api: "joinLane"
    Api-->>Start: "joined lane"
    Start->>Provision: "create worktree"
    Provision->>Bridge: "git.worktree.create"
    Bridge-->>Provision: "created result"
    Provision->>Bridge: "git.worktree.list"
    Bridge-->>Provision: "local listing"
    Provision->>Api: "attachLaneWorktree (metadata only)"
    Api-->>Provision: "attached"
    Start-->>Run: "handoff"
    Run->>Bridge: "launch agent process"
    Bridge-->>Run: "agent events"
    Run->>Api: "appendLaneEvent"
```

**Diagram sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Detailed Component Analysis

### LaneStartFailurePhase
`LaneStartFailurePhase` models every point where lane creation can fail:

| Phase | Meaning | Side effects before this phase |
|---|---|---|
| `join` | The control plane refused the lane request | No local resources created |
| `create` | The bridge could not create the worktree | Control plane join succeeded; no bridge work performed yet |
| `verification` | Local listing did not confirm the created worktree | Worktree was created and must be retained for recovery |
| `attachment` | Attaching lane metadata failed | Worktree exists locally and should be retained |

A failed join intentionally performs no bridge work. A failed provisioning does not join a second lane.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

### LaneRunFailurePhase
`LaneRunFailurePhase` extends the creation phases with execution-specific points:

| Phase | Meaning | Important behavior |
|---|---|---|
| `detection` | Provider availability check failed or threw | No lane or worktree created |
| `join` | Passed through from lane creation | Controlled by `LaneStartFailurePhase` |
| `create` | Passed through from lane creation | Controlled by `LaneStartFailurePhase` |
| `verification` | Passed through from lane creation | Controlled by `LaneStartFailurePhase` |
| `attachment` | Passed through from lane creation | Controlled by `LaneStartFailurePhase` |
| `launch` | Approval was denied, provider missing, capability unsupported, or another launch refusal occurred | No agent process started |

Detection comes before join because a failed detection has zero cleanup cost. Launch failures are mapped to fixed user-facing sentences rather than raw provider errors.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### StartLaneInput
`StartLaneInput` is the complete input needed to join a lane and prepare its worktree.

| Field | Purpose |
|---|---|
| `bridge` | Creates and lists managed worktrees |
| `client` | Joins the lane and attaches worktree metadata |
| `accessToken` | Authenticates control-plane requests |
| `workspaceId` | Scope for authorization and worktree ownership |
| `sessionId` | Associates the lane with a session |
| `laneId` | Identifies the lane requested by the caller |
| `label` | Human-readable worktree label |
| `baseCommit` | Base commit used to build the managed worktree |
| `providerId` | Provider selected by the caller |
| `capabilities` | Capability set declared by the adapter running in the lane |

The lane ID is the caller's requested identifier; the server's echoed lane ID determines what the worktree is built for.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

### RunLaneInput
`RunLaneInput` builds on `StartLaneInput` but adds execution responsibilities.

| Field | Purpose |
|---|---|
| `lane` | Reuses lane inputs while adding event-append capability and requiring a combined bridge |
| `package` | The reviewed memory package whose rendered instructions are passed to the adapter |
| `adapterFactory` | Constructs the adapter bound to the lane process port |
| `confirm` | Gains explicit human approval before launching the agent |
| `onFirstPost` | Optional callback invoked once after the first durable event is accepted |
| `hostEnv` | Optional host environment values forwarded to the transport |

The bridge is both the provisioning seam and the agent transport. This ensures the same connection creates and verifies the worktree and starts the process inside it.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### Dependency Order
The lifecycle enforces a strict dependency chain:

```mermaid
flowchart TD
  Detect["Detect provider availability"] --> Capabilities["Read adapter capabilities"]
  Capabilities --> Join["Join lane on control plane"]
  Join --> Create["Create worktree through bridge"]
  Create --> Verify["Verify worktree locally"]
  Verify --> Attach["Attach lane worktree metadata"]
  Attach --> Launch["Launch agent process"]
  Launch --> Stream["Stream and post lane events"]
```

**Diagram sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

### Worktree Provisioning Through the Bridge
The bridge is the local Git authority. Its protocol defines commands such as handshake, workspace listing, process launch, Git status, identity, diff, worktree create/list/remove, snapshot create, apply, and agent lifecycle operations.

For lane provisioning, the critical contract is:

| Command | Direction | Responsibility |
|---|---|---|
| `git.worktree.create` | Desktop extension → Bridge | Create a managed worktree from the known base commit |
| `git.worktree.list` | Desktop extension → Bridge | Confirm the created worktree locally |
| `process.launch` | Desktop extension → Bridge | Launch the approved agent process |
| `agent.*` | Desktop extension ↔ Bridge | Send input, end input, stop, and write agent data |

The bridge also constrains process environments to a closed allowlist and caps frame size, workspace count, and variable length. This prevents credential leakage and oversized messages.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)

### Relationship Between Lanes and Git Worktrees
The repository adopts one managed worktree per lane:

- A lane represents a logical execution context in the control plane.
- Each live lane gets one managed Git worktree.
- The default checkout is not the agent working directory once provisioning is active.
- Branch names, directory paths, and ownership are derived from validated workspace, session, and lane identifiers.
- The API stores only label, branch, base commit, and state.
- Absolute local paths remain bridge-local.

This separation lets the backend coordinate lane state without receiving source code, diffs, Git output, or absolute filesystem paths.

**Section sources**
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

### Error Handling Patterns
Error handling follows several consistent rules:

1. **Fail-fast before side effects.** A failed join does not call the bridge. A failed detection does not join or provision.
2. **Report phases, not internal stack traces.** Callers use the phase to determine whether resources exist.
3. **Retain created worktrees when possible.** Verification and attachment failures return retained worktree information for explicit cleanup or recovery.
4. **Keep user messages fixed and safe.** Refusals do not include provider text, absolute paths, tokens, or server bodies.
5. **Treat event-post failures as unrecoverable delivery failures.** A refused append or broken stream throws `LaneEventsUnreported`, which indicates the run's events were not fully recorded.
6. **Never fall back to shared checkout.** The only accepted working directory is the verified bridge-created worktree.

```mermaid
flowchart TD
  Start(["Lane operation"]) --> CheckSideEffects{"Any side effects taken?"}
  CheckSideEffects -->|No| CleanFailure["Return phase-only failure"]
  CheckSideEffects -->|Yes| Retain["Retain created resource"]
  Retain --> ReportPhase["Return phase and fixed message"]
  ReportPhase --> Recovery["Explicit cleanup or recovery action later"]
```

**Diagram sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

## Dependency Analysis

```mermaid
graph LR
  Contracts["Contracts<br/>bridge.ts"] --> Extension["Desktop Extension Session"]
  Extension --> LaneStart["lane-start.ts"]
  Extension --> LaneRun["lane-run.ts"]
  Extension --> Provision["worktree-provisioning.ts"]
  LaneRun --> LaneStart
  LaneStart --> Provision
  Provision --> Contracts
  LaneRun --> Adapter["Agent Adapter"]
  Provision --> Bridge["Local Agent Bridge"]
  LaneRun --> Bridge
```

**Diagram sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)

Key relationships:

- `lane-run.ts` depends on `lane-start.ts` to reuse lane creation logic.
- Both composition functions depend on `worktree-provisioning.ts` for bridge-scoped Git operations.
- `worktree-provisioning.ts` depends on `@codehaven/contracts` for worktree payload and result schemas.
- `bridge.ts` defines the wire-level command set and safety constraints consumed by both provisioning and agent transport.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Performance Considerations
The current design favors correctness over throughput:

- Events are posted one at a time, awaiting each acknowledgment before reading the next event. This preserves ordering but means a slow or failing route blocks further processing.
- `onFirstPost` is called inside the posting loop and must not throw or wait. It is intended as a lightweight UI update signal, not a blocking operation.
- Provider detection and capability discovery happen before network or disk side effects, avoiding unnecessary work.
- Worktree verification uses a bridge-local listing instead of retrying creation, reducing redundant Git operations.
- The bridge frames have bounded sizes, workspace counts, and environment budgets, preventing large payloads from degrading interprocess communication.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Failure Phases

| Symptom | Likely Phase | What to Inspect |
|---|---|---|
| User lacks permission to start the lane | `join` | Workspace membership and lane authorization |
| Bridge cannot create the worktree | `create` | Repository root, default checkout cleanliness, base commit, and bridge permissions |
| Created worktree is not confirmed locally | `verification` | Bridge listing response and matching lane/session identifiers |
| Metadata attachment fails | `attachment` | API authorization and existing conflicting metadata |
| Provider is not installed | `detection` | Local provider installation and executability |
| Person declined launch | `launch` | Launch approval presentation and refusal reason |
| Agent events disappear from the lane | `events` | Event envelope conversion and `appendLaneEvent` acknowledgments |

### Provider Capability Discovery
Provider capability discovery answers two questions:

1. Is the provider available on this machine?
2. What capabilities does the adapter actually declare?

If detection says the provider is unavailable, the run stops early. If detection throws, the run treats it as an unchecked provider rather than assuming unavailability, because a thrown error means the adapter itself failed, not that the provider is absent.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### Worktree Provisioning Failures
When provisioning fails after creation, the returned result contains retained worktree information. Do not silently delete it unless an explicit recovery action decides to. The documentation states that a created worktree is intentionally left in place when verification or metadata attachment fails, so recovery remains an explicit later operation.

**Section sources**
- [worktree-provisioning.ts:1-265](file://apps/desktop-extension/src/session/worktree-provisioning.ts#L1-L265)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)

### Event Posting Failures
A failed event append or a broken event stream throws `LaneEventsUnreported`. This does not mean the agent stopped successfully; it means the run could not guarantee that all events were recorded. Callers should treat the run as incomplete rather than successful.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

## Conclusion
Lane lifecycle management is defined by ordered phases rather than retries. Joining the control plane comes before provisioning local worktrees so unauthorized users cannot create local resources. Detection comes before join so a missing provider costs nothing. Provisioning comes before launch so an agent runs only inside a verified, isolated worktree.

The most important operational rule is phase discipline: a failure reports exactly where the operation stopped, avoids leaking secrets or paths, retains resources when recovery is possible, and never falls back to unsafe defaults such as the shared checkout. This makes lanes predictable even when the control plane, bridge, Git repository, or local provider fails independently.

[No sources needed since this section summarizes without analyzing specific files]