# Approval Flows

<cite>
**Referenced Files in This Document**   
- [launch-approval.ts](file://apps/desktop-extension/src/session/launch-approval.ts)
- [launch-gate.ts](file://apps/desktop-extension/src/session/launch-gate.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [vscode-host.ts](file://apps/desktop-extension/src/shell/vscode-host.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [audit.ts](file://apps/api/src/audit.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [opencode-bridge-live.ts](file://apps/desktop-extension/test/opencode-bridge-live.ts)
- [launch-approval.test.ts](file://apps/desktop-extension/test/launch-approval.test.ts)
- [launch-gate.test.ts](file://apps/desktop-extension/test/launch-gate.test.ts)
- [2026-10-28-e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Approval Request Lifecycle](#approval-request-lifecycle)
7. [Approval Types and UI Patterns](#approval-types-and-ui-patterns)
8. [State Machine, Timeouts, and Cancellation](#state-machine-timeouts-and-cancellation)
9. [Security Considerations](#security-considerations)
10. [Audit Logging](#audit-logging)
11. [Workspace Collaboration](#workspace-collaboration)
12. [Performance Considerations](#performance-considerations)
13. [Troubleshooting Guide](#troubleshooting-guide)
14. [Conclusion](#conclusion)

## Introduction
This document explains the approval workflow used to require explicit user consent before starting potentially risky operations. In this repository, the primary implementation is an extension-side gate that prevents a local agent process from launching without a human decision. The design separates three concerns:

- What is presented to the user.
- How the editor host renders the prompt and returns the user’s answer.
- How the system turns that answer into either a launched process or a refusal.

The current codebase implements **local process approval** for agent execution. It does not yet implement broader categories such as file modification approvals or network-access approvals; those are discussed conceptually below based on the existing patterns.

## Project Structure
The approval flow lives across four layers:

| Layer | Responsibility | Representative files |
|---|---|---|
| Contracts | Defines the bridge protocol, allowed environment variables, and the single source of truth for what was approved. | `packages/contracts/src/bridge.ts` |
| Extension session logic | Builds the presentation, enforces the gate, constructs the port, and launches the lane adapter. | `apps/desktop-extension/src/session/launch-approval.ts`, `launch-gate.ts`, `agent-transport.ts`, `lane-run.ts` |
| Editor host seam | Declares the editor-independent interface and provides a VS Code modal warning. | `apps/desktop-extension/src/shell/host.ts`, `vscode-host.ts` |
| Evidence and tests | Prove denial behavior, frozen presentation semantics, and end-to-end wiring intent. | Test suites and evidence documents under `docs/evidence` |

```mermaid
graph TB
    User["User"]
    Host["VS Code Host"]
    Gate["Launch Gate"]
    Transport["Agent Transport"]
    Adapter["Agent Adapter"]
    Bridge["Bridge Protocol"]
    Child["Child Agent Process"]

    User --> Host
    Host --> Gate
    Gate --> Transport
    Transport --> Adapter
    Adapter --> Bridge
    Bridge --> Child
```

**Diagram sources**
- [vscode-host.ts:420-460](file://apps/desktop-extension/src/shell/vscode-host.ts#L420-L460)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [agent-transport.ts:200-272](file://apps/desktop-extension/src/session/agent-transport.ts#L200-L272)
- [bridge.ts:200-260](file://packages/contracts/src/bridge.ts#L200-L260)

**Section sources**
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)

## Core Components
The approval system is composed of small, testable units rather than one large controller.

| Component | Purpose | Key contract |
|---|---|---|
| `presentLaunchApproval` | Extracts the command and working directory into a safe display object. | `LaunchApprovalPresentation` |
| `isApprovedChoice` | Decides whether the user’s response means “run.” | Boolean function |
| `createConfirmedProcessPort` | Wraps the only launch point with a required confirmation callback. | `AgentProcessPort` |
| `createLaneAgentPort` | Wires bridge transport, environment allowlisting, and the gate together. | `AgentProcessPort` |
| `launchLaneAgent` | Starts the adapter through the gated port and converts refusal into a non-error result. | `LaneAgentLaunch` |
| `ShellHost.confirmLaunch` | Editor-independent interface for showing the prompt. | `boolean` promise |
| `VsCodeHost.confirmLaunch` | Modal warning using the shared approval label. | VS Code integration |
| Bridge approval schema | Holds the single authoritative copy of the approved executable, args, and cwd. | Zod schema |

**Section sources**
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [host.ts:80-134](file://apps/desktop-extension/src/shell/host.ts#L80-L134)
- [bridge.ts:120-260](file://packages/contracts/src/bridge.ts#L120-L260)

## Architecture Overview
The architecture uses dependency inversion around the editor API. Business logic never imports the editor directly. Instead, it depends on `ShellHost`, which has a single approval method called `confirmLaunch`. The VS Code implementation then calls `showWarningMessage` with the shared label `"Run"`.

```mermaid
sequenceDiagram
    participant Caller as "Lane Runner"
    participant Transport as "Agent Transport"
    participant Gate as "Launch Gate"
    participant Host as "Editor Host"
    participant Bridge as "Bridge Client"
    participant Child as "Agent Process"

    Caller->>Transport: "launchLaneAgent(handoff, instructions)"
    Transport->>Gate: "wrap port with confirm"
    Caller->>Gate: "port.launch(command)"
    Gate->>Gate: "freeze presentation"
    Gate->>Host: "confirmLaunch(presentation)"
    alt "User chooses Run"
        Host-->>Gate: "true"
        Gate->>Bridge: "launchAgent(approved command + allowed env)"
        Bridge->>Child: "start child process"
        Child-->>Bridge: "agent id"
        Bridge-->>Gate: "started"
        Gate-->>Caller: "process handle"
    else "Dismissed, Cancel, or any other value"
        Host-->>Gate: "false"
        Gate-->>Caller: "throw ApprovalDeniedError"
    end
```

**Diagram sources**
- [agent-transport.ts:200-272](file://apps/desktop-extension/src/session/agent-transport.ts#L200-L272)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [vscode-host.ts:420-460](file://apps/desktop-extension/src/shell/vscode-host.ts#L420-L460)
- [bridge.ts:200-260](file://packages/contracts/src/bridge.ts#L200-L260)

## Detailed Component Analysis

### Launch Approval Model
The approval model intentionally splits the full request from what the user sees.

| Field | Included in presentation? | Reason |
|---|---:|---|
| `executable` | Yes | The user must approve the exact binary. |
| `args` | Yes | Ordered arguments determine behavior. |
| `cwd` | Yes | The working directory is part of the operation scope. |
| `env` | No | Environment values can be credentials and are passed separately. |
| `workspaceId` | No | It identifies the workspace but is not the action itself. |

This separation is enforced by `presentLaunchApproval`, which validates the input and copies the argument array. Tests assert that `env` is absent from the serialized presentation and that the displayed command is not flattened into a shell string.

**Section sources**
- [launch-approval.ts:1-40](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L40)
- [launch-approval.ts:38-51](file://apps/desktop-extension/src/session/launch-approval.ts#L38-L51)
- [launch-approval.test.ts:1-34](file://apps/desktop-extension/test/launch-approval.test.ts#L1-L34)

### Decision Logic
The only value accepted as approval is the constant label `"Run"`. Any other value—including `undefined`, an empty string, or a future button label—is treated as denial. This makes dismissal safer than default-allow.

```mermaid
flowchart TD
    Start(["User Response"]) --> Check{"Is response exactly 'Run'?"}
    Check -->|Yes| Approve["Return true"]
    Check -->|No| Deny["Return false"]
    Approve --> End(["Launch Allowed"])
    Deny --> End
```

**Diagram sources**
- [launch-approval.ts:52-67](file://apps/desktop-extension/src/session/launch-approval.ts#L52-L67)
- [launch-approval.test.ts:91-97](file://apps/desktop-extension/test/launch-approval.test.ts#L91-L97)

**Section sources**
- [launch-approval.ts:52-67](file://apps/desktop-extension/src/session/launch-approval.ts#L52-L67)

### Launch Gate
The gate wraps the underlying `AgentProcessPort` so that every launch passes through a confirmation step. Its most important property is construction-based safety:

1. The incoming launch is copied and frozen into a presentation.
2. The presentation is shown to the user.
3. If denied, `ApprovalDeniedError` is thrown and the inner port is never called.
4. If approved, the launch is rebuilt from the frozen presentation.
5. The original `env` is forwarded unchanged because it was not part of the presentation.

```mermaid
classDiagram
    class LaunchGateRefusal {
        +boolean ok
        +string reason
    }

    class ApprovalDeniedError {
        +string message
        +string name
    }

    class ConfirmedProcessPort {
        -AgentProcessPort port
        -function confirm
        -LaunchGateRefusal lastRefusal
        +launch(launch) AgentProcess
        +lastRefusal() LaunchGateRefusal
    }

    ConfirmedProcessPort --> ApprovalDeniedError : "throws on denial"
    ConfirmedProcessPort --> LaunchGateRefusal : "records refusal"
```

**Diagram sources**
- [launch-gate.ts:5-23](file://apps/desktop-extension/src/session/launch-gate.ts#L5-L23)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-gate.test.ts:1-111](file://apps/desktop-extension/test/launch-gate.test.ts#L1-L111)

### Editor Host Integration
The editor-independent interface declares `confirmLaunch`, while the VS Code implementation shows a modal warning. The detail line lists the executable, each argument on its own indented JSON-formatted line, and the working directory. Only choosing `"Run"` counts as approval.

```mermaid
flowchart TD
    Input["LaunchApprovalPresentation"] --> Build["Build modal detail text"]
    Build --> Show["Show VS Code warning message"]
    Show --> Choice{"User choice"}
    Choice -->|"Run"| True["Return true"]
    Choice -->|Dismiss / Cancel / Other| False["Return false"]
```

**Diagram sources**
- [host.ts:100-134](file://apps/desktop-extension/src/shell/host.ts#L100-L134)
- [vscode-host.ts:420-460](file://apps/desktop-extension/src/shell/vscode-host.ts#L420-L460)
- [launch-approval.ts:52-67](file://apps/desktop-extension/src/session/launch-approval.ts#L52-L67)

**Section sources**
- [host.ts:80-134](file://apps/desktop-extension/src/shell/host.ts#L80-L134)
- [vscode-host.ts:420-460](file://apps/desktop-extension/src/shell/vscode-host.ts#L420-L460)

### Agent Transport and Lane Launch
The transport creates the bridge-backed process port, filters the environment against a closed allowlist, and applies the approval gate. `launchLaneAgent` starts the adapter through this port. A refusal is caught and returned as `{ ok: false, reason: "approval_denied" }`, not rethrown.

```mermaid
flowchart TD
    Start(["Adapter.start"]) --> Port["createLaneAgentPort"]
    Port --> Env["declareLaunchEnv(hostEnv)"]
    Env --> Gate["createConfirmedProcessPort"]
    Gate --> Launch["port.launch(command)"]
    Launch --> Decision{"Approved?"}
    Decision -->|No| Refuse["Return approval_denied"]
    Decision -->|Yes| AdapterStart["Adapter starts successfully"]
    AdapterStart --> Result["Return run and events"]
```

**Diagram sources**
- [agent-transport.ts:200-272](file://apps/desktop-extension/src/session/agent-transport.ts#L200-L272)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)

**Section sources**
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)

## Approval Request Lifecycle
The lifecycle has five phases:

| Phase | Actor | Behavior |
|---|---|---|
| Creation | Lane runner / adapter | Requests a launch with executable, args, cwd, and environment. |
| Presentation | Gate | Copies and freezes executable, args, and cwd into a presentation. |
| Notification | Editor host | Shows a modal warning containing the command and working directory. |
| Decision capture | User | Chooses `"Run"` or dismisses/cancels. |
| Result propagation | Gate and transport | Approved launches continue; denials throw `ApprovalDeniedError` and return `approval_denied` at the lane level. |

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Displaying : "presentation created"
    Displaying --> Approved : "user chose Run"
    Displaying --> Denied : "dismissal, cancel, or other value"
    Approved --> Running : "child process started"
    Denied --> Terminated : "no process started"
    Running --> Completed : "process exits normally"
    Running --> Failed : "process exits with error"
    Completed --> [*]
    Failed --> [*]
    Terminated --> [*]
```

**Diagram sources**
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [agent-transport.ts:249-272](file://apps/desktop-extension/src/session/agent-transport.ts#L249-L272)

**Section sources**
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [agent-transport.ts:200-272](file://apps/desktop-extension/src/session/agent-transport.ts#L200-L272)
- [2026-10-28-e8.2a-approval.md:120-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L120-L187)

## Approval Types and UI Patterns
The current implementation covers one concrete type:

| Approval Type | Current Status | Description |
|---|---|---|
| Dangerous commands | Implemented | Local agent processes require approval before launch. |
| File modifications | Not implemented here | Would follow the same pattern: present affected paths and diff metadata without sensitive content. |
| Network access | Not implemented here | Would present destination, headers, and payload summary, excluding secrets. |

The dangerous-command approval is the only production-ready flow in this branch. It focuses on **what runs**, not the surrounding environment. The UI pattern is a modal warning that lists the executable, ordered arguments, and working directory.

For future approval types, the recommended pattern is:

1. Define a narrow presentation type.
2. Exclude secrets and unnecessary context.
3. Require an explicit positive action.
4. Treat dismissal as denial.
5. Record only identifiers and outcome, not payloads.

[No sources needed since this section describes conceptual extensions beyond the current implementation]

## State Machine, Timeouts, and Cancellation
The current gate state machine is simple:

- **Pending:** No decision yet.
- **Displaying:** The presentation is shown.
- **Approved:** The user chose `"Run"`.
- **Denied:** The user dismissed or chose something other than `"Run"`.
- **Running:** A child process is alive.
- **Completed / Failed / Terminated:** Terminal states.

There is no built-in timeout in the approval gate itself. The gate waits indefinitely for the `confirm` callback to resolve. Timeouts should therefore be applied at the caller if required, but callers must ensure timeout behavior is still a denial rather than a default approval.

Cancellation maps to denial:

- Dismissed dialog → denial.
- `"Cancel"` → denial.
- Empty string → denial.
- Unknown future UI value → denial.

This is intentional. The documentation emphasizes that dismissal is not an error and never defaults to running.

```mermaid
flowchart TD
    Ask["Ask user"] --> Respond{"Response received?"}
    Respond -->|No| Timeout["Timeout"]
    Respond -->|Yes| Evaluate{"Is response 'Run'?"}
    Evaluate -->|Yes| Allow["Allow launch"]
    Evaluate -->|No| Deny["Deny launch"]
    Timeout --> Deny
```

**Diagram sources**
- [launch-approval.ts:52-67](file://apps/desktop-extension/src/session/launch-approval.ts#L52-L67)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)

**Section sources**
- [launch-approval.ts:52-67](file://apps/desktop-extension/src/session/launch-approval.ts#L52-L67)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [launch-approval.test.ts:89-97](file://apps/desktop-extension/test/launch-approval.test.ts#L89-L97)

## Security Considerations
The approval system includes several security properties:

| Property | Implementation |
|---|---|
| Single copy of the command | The bridge schema stores `executable`, `args`, and `cwd` once inside the approval object. |
| Frozen presentation | The gate freezes the presentation before asking the user. |
| Rebuilt launch | The inner launch is reconstructed from the frozen presentation, not from the caller’s mutable object. |
| Environment filtering | Only allowlisted variable names reach the child process. |
| No secret leakage in UI | `env` is excluded from the presentation. |
| No rejection echo | Refusals do not include the refused command or working directory. |
| Compile-time requirement | `confirm` is a required parameter, so unapproved compilation cannot bypass the seam. |

Important limitations remain:

- The extension fills `approvedBy: "user"` into frames, but the bridge side cannot independently verify that a real person approved the frame.
- The gate constrains the composition that uses `createConfirmedProcessPort`; exported helpers could still be misused by future code.
- The current approval flow does not persist denial decisions.

**Section sources**
- [bridge.ts:120-260](file://packages/contracts/src/bridge.ts#L120-L260)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [agent-transport.ts:1-80](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L80)
- [2026-10-28-e8.2a-approval.md:140-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L140-L187)

## Audit Logging
The API audit subsystem records access-affecting actions such as invitation changes, member changes, workspace creation, repository linking, session lifecycle, and snapshot review/application. It is modeled as a closed union of actions and targets, with identifiers and metadata only.

The current approval gate does not call this audit recorder. The evidence document explicitly notes that denial is recorded only in memory via `lastRefusal()` and is discarded when `launchLaneAgent` returns `approval_denied`. Therefore, the current flow does not provide durable audit logging of approval decisions.

If durable audit logging is added later, recommendations are:

- Log `action: "agent.approval"` or similar.
- Include workspace ID, lane ID, actor identity, timestamp, and outcome.
- Do not log the executable path, arguments, cwd, environment, prompts, transcripts, or credentials.
- Keep approval audit separate from lane activity, which is already destined for durable event storage.

**Section sources**
- [audit.ts:1-102](file://apps/api/src/audit.ts#L1-L102)
- [launch-gate.ts:24-61](file://apps/desktop-extension/src/session/launch-gate.ts#L24-L61)
- [2026-10-28-e8.2a-approval.md:170-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L170-L187)

## Workspace Collaboration
The collaboration domain models sessions, lanes, participants, roles, coordination state, snapshots, and durable lane events. Mission Control derives visible rows from these facts without exposing private agent content.

Approval, however, is currently a local extension decision. The bridge frame claims approval came from a user, but the current code does not enforce multi-user consensus before launching. Multiple collaborators can observe or participate in a lane, but the approval gate does not require multiple approvals.

For future multi-user approval workflows, consider:

- Adding an approval policy per workspace or lane.
- Requiring a configured number of approvals.
- Recording each collaborator’s decision separately.
- Showing pending approvals in Mission Control.
- Treating a missing approval as denial.
- Ensuring the server enforces the policy, not just the client.

```mermaid
graph TB
    Owner["Workspace Owner"]
    Reviewer["Collaborator"]
    Policy["Approval Policy"]
    Gate["Local Approval Gate"]
    Server["Control Plane"]
    Lane["Lane"]

    Owner --> Gate
    Reviewer --> Server
    Server --> Policy
    Policy --> Lane
    Gate --> Lane
```

[No diagram sources needed since this diagram shows a conceptual collaboration extension beyond the current implementation]

**Section sources**
- [mission-control.ts:1-120](file://apps/desktop-extension/src/session/mission-control.ts#L1-L120)
- [bridge.ts:200-260](file://packages/contracts/src/bridge.ts#L200-L260)

## Performance Considerations
The approval flow is intentionally synchronous from the caller’s perspective:

- Building the presentation is O(n) over the argument count.
- Freezing the presentation is O(1) after copying.
- Comparing the presentation to the requested command is O(n).
- Environment filtering is O(a) over the allowlist size.
- The UI prompt blocks the launch until the user responds.

These costs are small compared to process startup and agent execution. The main performance consideration is UX: long-running agents may leave users waiting for a modal decision. Timeouts should be configurable and clearly communicated, especially in automated or CI-like contexts where human intervention is expected.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Compilation fails because `confirm` is missing | The approval gate requires an explicit confirmation callback. | Provide a `confirm` function that asks the user and returns a boolean. |
| Child process never starts after approval | The presentation was mutated, rejected, or the bridge connection failed. | Verify the presentation is frozen and check bridge errors. |
| User sees environment variables in the prompt | Custom host implementation leaked `env`. | Use `presentLaunchApproval` or replicate its exclusion of `env`. |
| Dismissal causes an error instead of a clean refusal | Caller did not catch `ApprovalDeniedError`. | Catch the error and treat it as `approval_denied`. |
| No audit record of denial exists | Current implementation does not persist approval decisions. | Add audit recording if compliance requires durable denial logs. |
| Approval appears to bypass on the bridge side | Bridge cannot independently verify that a human approved the frame. | Extend verification at the bridge or control-plane boundary. |

**Section sources**
- [launch-approval.test.ts:35-97](file://apps/desktop-extension/test/launch-approval.test.ts#L35-L97)
- [launch-gate.test.ts:1-111](file://apps/desktop-extension/test/launch-gate.test.ts#L1-L111)
- [agent-transport.ts:249-272](file://apps/desktop-extension/src/session/agent-transport.ts#L249-L272)
- [2026-10-28-e8.2a-approval.md:140-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L140-L187)

## Conclusion
The current approval system is narrowly scoped but deliberately secure:

- It requires explicit user consent.
- It presents only the command and working directory.
- It excludes environment values from the UI.
- It freezes and rebuilds the launch from the presentation.
- It treats dismissal as denial.
- It refuses compilation when approval is omitted.

What it does not yet provide includes:

- Durable audit logging of approval decisions.
- Multi-user collaborative approval.
- Built-in approval timeouts.
- File-modification or network-access approval flows.

Future work should extend the same principles—narrow presentations, secret exclusion, single-copy authority, and deny-by-default—to any new approval categories.

[No sources needed since this section summarizes without analyzing specific files]