# Launch Gates

<cite>
**Referenced Files in This Document**
- [launch-gate.ts](file://apps/desktop-extension/src/session/launch-gate.ts)
- [launch-gate.test.ts](file://apps/desktop-extension/test/launch-gate.test.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [agent-transport.test.ts](file://apps/desktop-extension/test/agent-transport.test.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
- [e8.2e-surface.md](file://docs/evidence/2026-10-28-e8.2e-surface.md)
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
This document describes the launch gate system that controls when agents can execute. The current implementation is an approval-based gate: before any child process is started by the extension, a human must approve the executable, arguments, and working directory. It is not yet a full policy engine with pluggable gate types such as time-based restrictions or capability requirements; those are design directions rather than implemented features.

The gate exists around the only place the extension starts a child process through the bridge. Its main properties are:

- A denial throws a decision error and never reaches the underlying transport.
- An acceptance launches a fresh copy of the exact presentation shown to the user.
- Environment variables are excluded from the approval presentation but forwarded separately after filtering.
- The adapter receives `ApprovalDeniedError` when a person refuses, so refusal is modeled as a decision, not a runtime failure.
- The approved command is frozen before confirmation and rebuilt after confirmation, preventing the confirm handler from mutating what runs.

## Project Structure
The launch gate spans several small files in the desktop extension and contracts package:

```mermaid
graph TB
  Client["Lane run caller"] --> Activate["activate.ts<br/>composes shell flow"]
  Activate --> Host["host.ts<br/>ShellHost.confirmLaunch"]
  Activate --> Transport["agent-transport.ts<br/>createLaneAgentPort, launchLaneAgent"]
  Transport --> Gate["launch-gate.ts<br/>createConfirmedProcessPort"]
  Gate --> Port["Bridge-backed AgentProcessPort"]
  Port --> Bridge["Bridge launchAgent call"]
  Contracts["contracts/src/bridge.ts<br/>LAUNCH_ENV_ALLOWLIST, launchEnvSchema"] --> Transport
```

**Diagram sources**
- [activate.ts:1041-1046](file://apps/desktop-extension/src/shell/activate.ts#L1041-L1046)
- [host.ts:128-133](file://apps/desktop-extension/src/shell/host.ts#L128-L133)
- [agent-transport.ts:201-272](file://apps/desktop-extension/src/session/agent-transport.ts#L201-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [bridge.ts:85-148](file://packages/contracts/src/bridge.ts#L85-L148)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [host.ts:31-133](file://apps/desktop-extension/src/shell/host.ts#L31-L133)
- [activate.ts:1041-1046](file://apps/desktop-extension/src/shell/activate.ts#L1041-L1046)
- [bridge.ts:85-148](file://packages/contracts/src/bridge.ts#L85-L148)

## Core Components
| Component | Responsibility | Current Behavior |
|---|---|---|
| `createConfirmedProcessPort` | Wraps an `AgentProcessPort.launch` behind user approval. | Builds a frozen presentation, asks the caller's `confirm`, throws `ApprovalDeniedError` on refusal, and rebuilds the launch from the presentation on approval. |
| `ApprovalDeniedError` | Represents a human denial without treating it as a generic exception. | Carries a constant message and is caught by the lane agent launcher to return `{ ok: false, reason: "approval_denied" }`. |
| `LaunchGateRefusal` | Typed refusal result returned by higher-level launch functions. | Currently has one variant: `reason: "approval_denied"`. |
| `createLaneAgentPort` | Creates the port an adapter uses to start its child process. | Merges declared host environment with adapter-provided environment, then wraps the port with the approval gate. |
| `declareLaunchEnv` | Filters the host environment to allowed names. | Keeps only names present in `LAUNCH_ENV_ALLOWLIST`. |
| `launchLaneAgent` | Starts the adapter in the verified handoff worktree. | Converts `ApprovalDeniedError` into a non-failure launch refusal. |
| `ShellHost.confirmLaunch` | Editor-specific seam for presenting the approval UI. | Returns whether the user chose to run the command. |

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-transport.ts:45-73](file://apps/desktop-extension/src/session/agent-transport.ts#L45-L73)
- [agent-transport.ts:201-272](file://apps/desktop-extension/src/session/agent-transport.ts#L201-L272)
- [host.ts:128-133](file://apps/desktop-extension/src/shell/host.ts#L128-L133)

## Architecture Overview
The gate sits at the boundary between user intent and child process creation. It does not inspect workspace policies directly; instead, it enforces the policy boundary by requiring explicit human approval for every launch.

```mermaid
sequenceDiagram
    participant Caller as "Lane run caller"
    participant Adapter as "AgentAdapter.start"
    participant Port as "AgentProcessPort"
    participant Gate as "createConfirmedProcessPort"
    participant Presenter as "ShellHost.confirmLaunch"
    participant Bridge as "AgentTransportBridge"

    Caller->>Adapter: start(handoff, instructions)
    Adapter->>Port: launch({executable, args, cwd, env})
    Port->>Gate: launch(presentation)
    Gate->>Presenter: ask about executable, args, cwd
    Presenter-->>Gate: true or false
    alt Approved
        Gate->>Bridge: launchAgent(approved command + filtered env)
        Bridge-->>Caller: AgentLaunchResult
    else Denied
        Gate-->>Port: throw ApprovalDeniedError
        Port-->>Adapter: ApprovalDeniedError
        Adapter-->>Caller: {ok: false, reason: "approval_denied"}
    end
```

**Diagram sources**
- [agent-transport.ts:201-272](file://apps/desktop-extension/src/session/agent-transport.ts#L201-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [host.ts:128-133](file://apps/desktop-extension/src/shell/host.ts#L128-L133)

## Detailed Component Analysis

### Approval Gate Wrapper
`createConfirmedProcessPort` is the security-critical wrapper. It accepts an inner `AgentProcessPort` and a `confirm` function, and returns a new port whose `launch` method:

1. Copies and freezes the incoming launch arguments.
2. Builds a presentation containing only `executable`, `args`, and `cwd`.
3. Calls `confirm`.
4. Records a refusal if denied.
5. Throws `ApprovalDeniedError` when denied.
6. Rebuilds the launch from the frozen presentation when approved.
7. Adds the filtered environment back before delegating to the inner port.

```mermaid
flowchart TD
    Start(["port.launch called"]) --> FreezeArgs["Copy and freeze launch.args"]
    FreezeArgs --> BuildPresentation["Build frozen presentation<br/>with executable, args, cwd"]
    BuildPresentation --> AskConfirm["Call confirm(presentation)"]
    AskConfirm --> Approved{"Approved?"}
    Approved -->|No| RecordRefusal["Set lastRefusal to approval_denied"]
    RecordRefusal --> ThrowError["Throw ApprovalDeniedError"]
    Approved -->|Yes| ClearRefusal["Clear lastRefusal"]
    ClearRefusal --> RebuildLaunch["Rebuild launch from frozen presentation"]
    RebuildLaunch --> MergeEnv["Merge declared host env with launch.env"]
    MergeEnv --> Delegate["Delegate to inner port.launch"]
    Delegate --> End(["Return AgentProcess"])
```

**Diagram sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-gate.test.ts:1-111](file://apps/desktop-extension/test/launch-gate.test.ts#L1-L111)

### Lane Agent Port and Environment Allowlist
`createLaneAgentPort` composes three concerns:

- Bridge transport construction.
- Environment allowlisting.
- User approval wrapping.

It reads allowed environment variables from the provided host environment, merges them with environment values supplied by the adapter, and then passes the merged value through the approval gate.

```mermaid
classDiagram
    class AgentTransportBridge {
        +launchAgent(input) Promise~AgentLaunchResult~
        +writeAgent(agentId, line) Promise~void~
        +endAgentInput(agentId) Promise~void~
        +stopAgent(agentId) Promise~AgentStopResult~
        +onAgentEvent(listener) Function
    }

    class AgentProcessPort {
        +launch(launch) Promise~AgentProcess~
    }

    class LaneAgentPort {
        -transport : AgentProcessPort
        -declared : Record<string,string>
        +launch(launch) Promise~AgentProcess~
    }

    class LaunchApprovalPresentation {
        +executable : string
        +args : string[]
        +cwd : string
    }

    AgentTransportBridge <.. LaneAgentPort : "used by"
    AgentProcessPort <|-- LaneAgentPort : "wrapped by approval gate"
    LaneAgentPort --> LaunchApprovalPresentation : "presents"
```

**Diagram sources**
- [agent-transport.ts:19-272](file://apps/desktop-extension/src/session/agent-transport.ts#L19-L272)

Environment filtering is enforced by two layers:

| Layer | What it checks | Where |
|---|---|---|
| Extension-side declaration | Only names in `LAUNCH_ENV_ALLOWLIST` are copied from the host environment. | `declareLaunchEnv` |
| Bridge-side validation | The entire launch payload validates against `launchEnvSchema`, which rejects unknown variable names. | `packages/contracts/src/bridge.ts` |

**Section sources**
- [agent-transport.ts:45-73](file://apps/desktop-extension/src/session/agent-transport.ts#L45-L73)
- [agent-transport.ts:201-238](file://apps/desktop-extension/src/session/agent-transport.ts#L201-L238)
- [bridge.ts:85-148](file://packages/contracts/src/bridge.ts#L85-L148)
- [index.ts:66-69](file://packages/contracts/src/index.ts#L66-L69)

### Lane Agent Launcher
`launchLaneAgent` is the higher-level entry point used by the lane execution path. It:

1. Calls `adapter.start` with lane metadata, worktree root, and rendered instructions.
2. Catches `ApprovalDeniedError` and converts it to `{ ok: false, reason: "approval_denied" }`.
3. Propagates other errors from adapter startup.
4. Returns the adapter's successful run and event stream when approval succeeds.

```mermaid
flowchart TD
    Start(["launchLaneAgent"]) --> StartAdapter["adapter.start(handoff, instructions)"]
    StartAdapter --> Approved{"Adapter started?"}
    Approved -->|No| ReturnAdapterFailure["Return adapter failure"]
    Approved -->|Yes| Success["Return {ok:true, run, events}"]
    StartAdapter --> Error{"Caught ApprovalDeniedError?"}
    Error -->|Yes| ReturnRefusal["Return {ok:false, reason:'approval_denied'}"]
    Error -->|No| Rethrow["Rethrow error"]
```

**Diagram sources**
- [agent-transport.ts:240-272](file://apps/desktop-extension/src/session/agent-transport.ts#L240-L272)

**Section sources**
- [agent-transport.ts:240-272](file://apps/desktop-extension/src/session/agent-transport.ts#L240-L272)
- [agent-transport.test.ts:357-403](file://apps/desktop-extension/test/agent-transport.test.ts#L357-L403)

### Shell Integration
The shell composes the approval gate by wiring `host.confirmLaunch` into the lane agent port. The `ShellHost` interface exposes `confirmLaunch` as the editor integration point. Tests model this as a `confirmLaunch` host action carrying the same `LaunchApprovalPresentation`.

```mermaid
sequenceDiagram
    participant UI as "Editor UI"
    participant Shell as "activate.ts"
    participant Host as "ShellHost"
    participant Port as "createLaneAgentPort"

    UI->>Shell: Start lane
    Shell->>Host: confirmLaunch(presentation)
    Host-->>Shell: boolean
    Shell->>Port: createLaneAgentPort with confirm = host.confirmLaunch
    Port-->>Shell: AgentProcessPort
```

**Diagram sources**
- [activate.ts:1041-1046](file://apps/desktop-extension/src/shell/activate.ts#L1041-L1046)
- [host.ts:128-133](file://apps/desktop-extension/src/shell/host.ts#L128-L133)
- [agent-transport.ts:201-238](file://apps/desktop-extension/src/session/agent-transport.ts#L201-L238)

**Section sources**
- [activate.ts:1041-1046](file://apps/desktop-extension/src/shell/activate.ts#L1041-L1046)
- [host.ts:31-133](file://apps/desktop-extension/src/shell/host.ts#L31-L133)
- [agent-transport.test.ts:329-370](file://apps/desktop-extension/test/agent-transport.test.ts#L329-L370)

## Dependency Analysis
The gate depends on contracts for environment policy, on the shell host for user interaction, and on the bridge for process creation.

```mermaid
graph LR
  Activate["activate.ts"] --> Host["host.ts"]
  Activate --> Transport["agent-transport.ts"]
  Transport --> Gate["launch-gate.ts"]
  Transport --> Contracts["contracts/src/bridge.ts"]
  Contracts --> Index["contracts/src/index.ts"]
```

**Diagram sources**
- [activate.ts:1041-1046](file://apps/desktop-extension/src/shell/activate.ts#L1041-L1046)
- [host.ts:128-133](file://apps/desktop-extension/src/shell/host.ts#L128-L133)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [bridge.ts:85-148](file://packages/contracts/src/bridge.ts#L85-L148)
- [index.ts:66-69](file://packages/contracts/src/index.ts#L66-L69)

Coupling observations:

- The gate itself is independent of the editor: it only knows about `AgentProcessPort` and a `confirm` callback.
- The editor integration lives in `ShellHost.confirmLaunch`; tests replace this with a fake host.
- Environment policy is centralized in `@codehaven/contracts`, keeping extension and bridge behavior aligned.
- Refusals propagate as typed decisions (`ApprovalDeniedError` → `LaunchGateRefusal`) rather than generic exceptions.

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [bridge.ts:85-148](file://packages/contracts/src/bridge.ts#L85-L148)

## Performance Considerations
The current gate is intentionally lightweight:

- Approval happens synchronously per launch attempt.
- No caching layer exists for gate decisions.
- The presentation is frozen once per launch attempt.
- Environment filtering iterates over the fixed allowlist, which is small.
- Refusal state is held in memory by the confirmed port wrapper and cleared on the next successful launch.

Because the gate waits for a human decision, its performance characteristics are dominated by user interaction latency, not computation. There is no background evaluation pipeline, no policy cache, and no pre-execution check queue.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Launch Behaviors
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Child process never starts | User dismissed the approval dialog. | Confirm the launch in the editor. Check `lastRefusal()` for the recorded refusal. |
| Adapter receives an error immediately | `adapter.start` threw `ApprovalDeniedError`. | Treat this as a refused launch, not a runtime crash. Inspect the upstream refusal result. |
| Environment variable is missing from the child | Variable name is not in `LAUNCH_ENV_ALLOWLIST`. | Add the required variable name to the allowlist or move the value into the adapter configuration. |
| Bridge rejects the launch environment | The launch payload contains a disallowed environment variable. | Validate the environment through `launchEnvSchema` before sending it across the bridge. |
| Approval UI shows unexpected arguments | The caller mutated the original launch object before approval. | Use `createLaneAgentPort` or wrap the port with `createConfirmedProcessPort`, which freezes and rebuilds the launch. |

### Error Handling Semantics
- `ApprovalDeniedError` is a domain decision, not a system error.
- `launchLaneAgent` catches it and returns `{ ok: false, reason: "approval_denied" }`.
- `LaunchGateRefusal` is the stable type returned by launch compositions.
- No sensitive command data is included in the denial error or refusal reason.

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-transport.ts:240-272](file://apps/desktop-extension/src/session/agent-transport.ts#L240-L272)
- [launch-gate.test.ts:23-48](file://apps/desktop-extension/test/launch-gate.test.ts#L23-L48)
- [agent-transport.test.ts:372-403](file://apps/desktop-extension/test/agent-transport.test.ts#L372-L403)

## Conclusion
The current launch gate is a minimal but strong approval boundary. It prevents unapproved child processes from starting, presents only executable, arguments, and working directory to the user, excludes environment variables from the approval view, and models refusals as typed decisions. It does not yet implement a configurable policy engine with multiple gate types, workspace policy integration, user permission checks, or environmental condition evaluation.

For future extensions:

- A gate evaluator could compose multiple gates (approval, policy, capability, time, path).
- Workspace policies and user permissions should be evaluated before or alongside approval, depending on whether they are administrative constraints or user-facing choices.
- Environmental conditions should be read-only inputs to gate decisions.
- Gate results could be cached when inputs are immutable, but approval gates should remain uncached unless explicitly designed as cached policy checks.
- Custom gates should expose a clear decision type, support cancellation, and preserve meaningful feedback without leaking secrets.

**Section sources**
- [e8.2a-approval.md:1-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L1-L187)
- [e8.2e-surface.md:1-179](file://docs/evidence/2026-10-28-e8.2e-surface.md#L1-L179)