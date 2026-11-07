# Agent Transport Layer

<cite>
**Referenced Files in This Document**
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [launch-gate.ts](file://apps/desktop-extension/src/session/launch-gate.ts)
- [launch-approval.ts](file://apps/desktop-extension/src/session/launch-approval.ts)
- [lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts)
- [agent-transport.test.ts](file://apps/desktop-extension/test/agent-transport.test.ts)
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
This document describes the agent transport layer that manages communication between the desktop extension and external agent processes. The layer is intentionally narrow: it does not spawn agents directly, does not expose raw IPC internals to callers, and enforces a closed allowlist for environment variables before any child process can start.

The main responsibilities are:
- Exposing `AgentTransportBridge` as the bridge-facing contract for launching and controlling an agent over the bridge protocol.
- Implementing `createBridgeAgentProcessPort`, which turns that bridge into an `AgentProcessPort`.
- Filtering declared environment variables through `LAUNCH_ENV_ALLOWLIST`.
- Streaming agent stdout as an `AsyncIterable<string>` with line-based framing.
- Handling one-shot agent lifecycle events, including exit codes, signals, connection loss, stdin closure, and explicit stop.
- Integrating human approval through `LaunchGateRefusal` and `ApprovalDeniedError`.
- Composing adapter startup, worktree context, and lane event delivery through `launchLaneAgent` and `runLane`.

## Project Structure
The agent transport spans three layers:

| Layer | Responsibility | Key Files |
|---|---|---|
| Contracts | Wire shapes, command enum, environment allowlist, launch approvals, agent events | [packages/contracts/src/bridge.ts](file://packages/contracts/src/bridge.ts) |
| Extension Transport | Bridge-backed process port, environment filtering, lane launch composition | [apps/desktop-extension/src/session/agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts) |
| Approval Gate | Human approval wrapper and refusal type | [apps/desktop-extension/src/session/launch-gate.ts](file://apps/desktop-extension/src/session/launch-gate.ts), [apps/desktop-extension/src/session/launch-approval.ts](file://apps/desktop-extension/src/session/launch-approval.ts) |
| Lane Orchestration | Provider detection, worktree join, agent launch, event posting | [apps/desktop-extension/src/session/lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts) |
| Tests | Behavior verification for environment filtering, streaming, approval, and lane composition | [apps/desktop-extension/test/agent-transport.test.ts](file://apps/desktop-extension/test/agent-transport.test.ts) |

```mermaid
graph TB
  Contracts["Contracts<br/>bridge.ts"]
  Transport["Extension Transport<br/>agent-transport.ts"]
  Gate["Approval Gate<br/>launch-gate.ts"]
  ApprovalUI["Approval Presentation<br/>launch-approval.ts"]
  LaneRun["Lane Orchestration<br/>lane-run.ts"]
  Tests["Tests<br/>agent-transport.test.ts"]

  LaneRun --> Transport
  Transport --> Contracts
  Transport --> Gate
  Gate --> ApprovalUI
  Tests --> Transport
  Tests --> Gate
```

**Diagram sources**
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)
- [agent-transport.test.ts:1-428](file://apps/desktop-extension/test/agent-transport.test.ts#L1-L428)

**Section sources**
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)
- [agent-transport.test.ts:1-428](file://apps/desktop-extension/test/agent-transport.test.ts#L1-L428)

## Core Components

### AgentTransportBridge
`AgentTransportBridge` is the minimal interface the extension uses to communicate with the bridge about an agent:

| Member | Purpose |
|---|---|
| `launchAgent` | Starts an approved agent and returns its identifier, PID, and start time. |
| `writeAgent` | Sends one line of input to a running agent. |
| `endAgentInput` | Signals EOF on the agent’s stdin. |
| `stopAgent` | Requests termination and returns the observed exit code or signal. |
| `onAgentEvent` | Subscribes to stdout lines and exit events; returns an unsubscribe function. |

This interface abstracts the underlying IPC mechanism. Callers never see sockets, frames, tokens, or bridge protocol details. They only see structured agent operations.

**Section sources**
- [agent-transport.ts:17-42](file://apps/desktop-extension/src/session/agent-transport.ts#L17-L42)
- [bridge.ts:236-343](file://packages/contracts/src/bridge.ts#L236-L343)

### Environment Allowlist Security Model
The security model rejects wholesale environment inheritance. A child process must receive only explicitly allowed variables.

Key constants and rules from the contracts:

| Constant | Meaning |
|---|---|
| `LAUNCH_ENV_ALLOWLIST` | Closed list of permitted environment variable names. |
| `LAUNCH_ENV_MAX_VARIABLES` | Maximum number of variables a launch may declare. |
| `LAUNCH_ENV_MAX_LENGTH` | Maximum combined size of names and values. |
| `launchEnvSchema` | Zod schema enforcing the allowlist, count, and length limits. |

The allowlist includes tool paths, platform-specific path variables, user directories, locale/timezone settings, XDG configuration directories, Windows application data locations, and provider config roots. It deliberately excludes credential-bearing variables, dynamic loader injection variables such as `NODE_OPTIONS`, `LD_PRELOAD`, or `DYLD_*`, and repository-redirection variables such as `GIT_*`.

The extension-side `declareLaunchEnv` helper filters the host environment by iterating only over the allowlist and copying present values. Any variable not on the list is dropped before reaching the bridge. The bridge still validates the same constraints, so a caller cannot bypass the filter by sending extra variables.

```mermaid
flowchart TD
  Start(["Host environment"]) --> Iterate["Iterate LAUNCH_ENV_ALLOWLIST"]
  Iterate --> HasValue{"Variable present?"}
  HasValue -->|No| NextVar["Next allowed variable"]
  HasValue -->|Yes| Copy["Copy name and value"]
  Copy --> Build["Build declared environment"]
  NextVar --> Iterate
  Build --> Validate["Validate against schemas:<br/>max variables, max length, allowlist"]
  Validate --> Allowed{"Valid?"}
  Allowed -->|Yes| Send["Send to bridge"]
  Allowed -->|No| Reject["Reject launch"]
```

**Diagram sources**
- [bridge.ts:61-145](file://packages/contracts/src/bridge.ts#L61-L145)
- [agent-transport.ts:44-67](file://apps/desktop-extension/src/session/agent-transport.ts#L44-L67)

**Section sources**
- [bridge.ts:61-145](file://packages/contracts/src/bridge.ts#L61-L145)
- [agent-transport.ts:44-67](file://apps/desktop-extension/src/session/agent-transport.ts#L44-L67)
- [agent-transport.test.ts:201-216](file://apps/desktop-extension/test/agent-transport.test.ts#L201-L216)

### createBridgeAgentProcessPort and One-Shot Lifecycle Design
`createBridgeAgentProcessPort` returns an `AgentProcessPort`. Each call to `port.launch` creates a new agent run with its own:

- Line buffer
- Iterator waiter queue
- Exit promise
- Event listener subscription
- End-of-output state
- Stop request coordination

The design is one-shot per run but reusable per port: a single port can launch multiple agents sequentially, while each launched agent has independent lifecycle state. This avoids sharing waiters or exit promises across runs.

Important behaviors:
- The returned `stdout` is an `AsyncIterable<string>` whose chunks include a newline delimiter, so downstream consumers can safely reassemble lines.
- Events for other agent IDs are ignored.
- An `agent.exit` event settles the exit promise, ends the stream, detaches the listener, and prevents duplicate settlement.
- If the bridge stops emitting events (connection loss), the exit settles with `null` exit code and `null` signal rather than pretending the process exited cleanly.
- `stop` sends a bridge stop request if the run has not already settled.
- `writeLine` and `endInput` forward to the bridge using the agent ID returned by launch.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Port as "AgentProcessPort"
  participant Bridge as "AgentTransportBridge"
  participant Stream as "stdout AsyncIterable"
  participant Waiter as "exit Promise"

  Caller->>Port: "launch(executable, args, cwd, env)"
  Port->>Bridge: "launchAgent(workspaceId, executable, args, cwd, env)"
  Bridge-->>Port: "{ agentId, pid, startedAt }"
  Port->>Bridge: "onAgentEvent(listener)"
  Note over Port: "Buffer, waiters, exit state created"
  Caller->>Stream: "for await (line of stdout)"
  Stream->>Port: "next()"
  alt Line available
    Port-->>Stream: "{ value: line + '\\n', done: false }"
  else No line yet
    Stream->>Port: "register waiter"
    Bridge-->>Port: "agent.stdout"
    Port-->>Stream: "{ value: line + '\\n', done: false }"
  end
  Bridge-->>Port: "agent.exit"
  Port->>Waiter: "settle(exitCode, signal)"
  Port->>Stream: "end iterator"
  Port->>Bridge: "unsubscribe"
```

**Diagram sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)
- [bridge.ts:276-343](file://packages/contracts/src/bridge.ts#L276-L343)

**Section sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

### Stdout Streaming, Line-Based Protocol, and Exit Code Handling
The stdout stream is implemented as an `AsyncIterable` backed by:
- A FIFO buffer for lines that arrive before iteration begins.
- A queue of pending `next()` promises.
- An `ended` flag set when the agent exits.
- A `settled` flag preventing duplicate exit settlement.

Each incoming `agent.stdout` event is pushed as a chunk ending with `\n`. This preserves framing semantics required by consumers that split output on newlines.

Exit handling covers several cases:
- Normal exit: the bridge emits `agent.exit` with an exit code and optional signal.
- Connection loss: the bridge emits no further events; the exit settles as unknown (`null`, `null`).
- Explicit stop: the port sends `stopAgent`, then settles the same result returned by the bridge.
- Already settled exit: subsequent waits return the stored result without another bridge request.

The maximum line length is defined by `AGENT_MAX_LINE_LENGTH` in the contracts. Lines near the frame limit are treated as transport failures rather than silently truncated, because partial JSON messages are worse than missing ones.

**Section sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)
- [bridge.ts:247-343](file://packages/contracts/src/bridge.ts#L247-L343)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

### LaunchGateRefusal and Approval Workflow Integration
Human approval is enforced at the process-port boundary, not just in UI code.

Key types and behavior:
- `ApprovalDeniedError`: thrown when a person denies the launch. It is not a generic error; it represents a deliberate decision.
- `LaunchGateRefusal`: a plain `{ ok: false, reason: "approval_denied" }` type used by higher-level composition functions.
- `createConfirmedProcessPort`: wraps an inner `AgentProcessPort` so that every launch first presents the exact command to the user.
- `presentLaunchApproval`: builds a presentation containing executable, frozen arguments, and working directory. Environment values are excluded.
- `approveLaunch`: verifies that the displayed command matches the requested command before forwarding it to the bridge seam.

The guard ensures “launched without asking” is unrepresentable: the presentation is built from the launch, frozen, shown to the user, and then rebuilt into the forwarded launch.

```mermaid
flowchart TD
  Request["Adapter calls port.launch"] --> Freeze["Freeze executable, args, cwd"]
  Freeze --> Present["Present LaunchApprovalPresentation"]
  Present --> Confirm{"User approves?"}
  Confirm -->|No| Throw["Throw ApprovalDeniedError"]
  Throw --> Refuse["Return LaunchGateRefusal"]
  Confirm -->|Yes| Forward["Forward exact command to inner port"]
  Forward --> Launch["Start agent through bridge"]
```

**Diagram sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [agent-transport.test.ts:332-376](file://apps/desktop-extension/test/agent-transport.test.ts#L332-L376)

### Lane Agent Composition
`createLaneAgentPort` composes:
1. A bridge-backed transport port.
2. Environment filtering from `hostEnv`.
3. Human approval via `confirm`.
4. Adapter construction and startup.

`launchLaneAgent`:
- Calls `adapter.start` with the handoff’s worktree directory, lane ID, and rendered instructions.
- Converts `ApprovalDeniedError` into `{ ok: false, reason: "approval_denied" }`.
- Returns the adapter’s run and event stream when successful.
- Treats adapter refusal and approval denial as normal outcomes, not crashes.

`runLane` orchestrates detection, joining, provisioning, and launch. It uses the lane’s bridge for both worktree provisioning and agent launch, ensuring the process starts on the verified connection and in the verified worktree.

**Section sources**
- [agent-transport.ts:187-272](file://apps/desktop-extension/src/session/agent-transport.ts#L187-L272)
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)
- [agent-transport.test.ts:288-428](file://apps/desktop-extension/test/agent-transport.test.ts#L288-L428)

## Architecture Overview
The transport layer sits between the extension’s high-level lane orchestration and the bridge protocol.

```mermaid
graph LR
  LaneOrchestrator["Lane Run<br/>lane-run.ts"] --> LanePort["Lane Agent Port<br/>createLaneAgentPort"]
  LanePort --> Gate["Approval Gate<br/>createConfirmedProcessPort"]
  Gate --> TransportPort["Bridge Process Port<br/>createBridgeAgentProcessPort"]
  TransportPort --> BridgeInterface["AgentTransportBridge"]
  BridgeInterface --> Bridge["Bridge IPC / Session"]
  Bridge --> AgentProcess["External Agent Process"]
```

- **Lane Run**: Detects providers, joins lanes, provisions worktrees, and launches agents.
- **Lane Agent Port**: Adds environment filtering and human approval around a bridge-backed port.
- **Approval Gate**: Ensures the displayed command equals the executed command.
- **Bridge Process Port**: Manages stdout streaming, stdin, stop, and exit resolution.
- **AgentTransportBridge**: Encapsulates bridge commands and events.
- **Agent Process**: External CLI or agent implementation receiving allowed environment variables.

**Diagram sources**
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)

## Detailed Component Analysis

### AgentTransportBridge Interface
`AgentTransportBridge` is intentionally small:
- It does not expose socket handles, session files, tokens, or protocol versions.
- It exposes only launch, write, end-input, stop, and event subscription.
- Its event model supports push-style stdout and exit notifications without requiring a request-per-line protocol.

This makes the extension safe to test with a fake bridge that records calls, emits events, and simulates connection behavior.

**Section sources**
- [agent-transport.ts:17-42](file://apps/desktop-extension/src/session/agent-transport.ts#L17-L42)
- [agent-transport.test.ts:37-96](file://apps/desktop-extension/test/agent-transport.test.ts#L37-L96)

### Environment Filtering Implementation
`declareLaunchEnv` iterates over `LAUNCH_ENV_ALLOWLIST` and copies only present values. This is stricter than dropping unknown keys after copying everything: unknown keys never enter the object at all.

In `createLaneAgentPort`, the filtered host environment is merged with the adapter-provided environment. Adapter-provided values win within the allowlist, but the bridge still rejects names outside the allowlist.

```mermaid
flowchart TD
  HostEnv["Host environment"] --> Filter["Filter by LAUNCH_ENV_ALLOWLIST"]
  AdapterEnv["Adapter environment"] --> Merge["Merge adapter values"]
  Filter --> Merge
  Merge --> Final["Final declared environment"]
  Final --> BridgeValidation["Bridge validates count, length, allowlist"]
```

**Diagram sources**
- [agent-transport.ts:44-67](file://apps/desktop-extension/src/session/agent-transport.ts#L44-L67)
- [agent-transport.ts:187-207](file://apps/desktop-extension/src/session/agent-transport.ts#L187-L207)
- [bridge.ts:61-145](file://packages/contracts/src/bridge.ts#L61-L145)

**Section sources**
- [agent-transport.ts:44-67](file://apps/desktop-extension/src/session/agent-transport.ts#L44-L67)
- [agent-transport.ts:187-207](file://apps/desktop-extension/src/session/agent-transport.ts#L187-L207)
- [agent-transport.test.ts:201-216](file://apps/desktop-extension/test/agent-transport.test.ts#L201-L216)

### One-Shot Agent Process Port
The one-shot pattern applies per agent run, not per port:
- A port can be reused for multiple launches.
- Each launch creates fresh buffers, listeners, and promises.
- The port’s `stop` method is idempotent in the sense that it returns the stored exit result if the run already ended.

Resource cleanup is automatic:
- When an exit event arrives, the listener is unsubscribed.
- The iterator is marked ended.
- Pending `next()` calls resolve with completion.
- Repeated iteration after end yields no values.

**Section sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

### Approval Gate and Refusal Flow
The approval gate separates user intent from execution:
- `ApprovalDeniedError` indicates a user decision.
- `LaunchGateRefusal` is a serializable refusal shape for higher layers.
- `createConfirmedProcessPort` freezes the presented command and forwards a fresh copy to the inner port.
- `launchLaneAgent` converts approval errors into a non-crashing refusal result.

```mermaid
sequenceDiagram
  participant Adapter as "Adapter"
  participant ConfirmedPort as "Confirmed Process Port"
  participant User as "User"
  participant InnerPort as "Inner AgentProcessPort"

  Adapter->>ConfirmedPort: "launch(command)"
  ConfirmedPort->>User: "presentLaunchApproval(command)"
  User-->>ConfirmedPort: "approve or deny"
  alt Deny
    ConfirmedPort->>Adapter: "throw ApprovalDeniedError"
  else Approve
    ConfirmedPort->>InnerPort: "launch(command)"
    InnerPort-->>Adapter: "AgentProcess"
  end
```

**Diagram sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [agent-transport.ts:187-272](file://apps/desktop-extension/src/session/agent-transport.ts#L187-L272)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [agent-transport.ts:187-272](file://apps/desktop-extension/src/session/agent-transport.ts#L187-L272)
- [agent-transport.test.ts:332-428](file://apps/desktop-extension/test/agent-transport.test.ts#L332-L428)

### Example Usage Patterns

#### Launching an Agent Through the Bridge
Typical flow:
1. Create a bridge-backed port with `createBridgeAgentProcessPort`.
2. Call `port.launch` with executable, arguments, working directory, and environment.
3. Use `process.writeLine` to send input.
4. Iterate `process.stdout` to consume output.
5. Call `process.endInput` when no more input will follow.
6. Await `process.wait` to observe the final exit code and signal.
7. Optionally call `process.stop` to terminate the agent.

Relevant test coverage confirms that:
- The bridge receives the workspace ID, executable, arguments, working directory, and filtered environment.
- Output lines preserve newline delimiters.
- Exit events settle the wait promise.
- Listeners are removed after exit.

**Section sources**
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)

#### Handling Process Output Streams
Recommended approach:
```text
for await (const line of process.stdout) {
  // Append to buffer, update UI, parse JSON fragments, etc.
}
// After loop completes, await process.wait() for final status.
```

Important notes:
- Each yielded string ends with `\n`.
- If the bridge stops emitting events, the iterator ends and the exit resolves as unknown.
- Iterating after end is safe and yields no additional values.

**Section sources**
- [agent-transport.ts:120-166](file://apps/desktop-extension/src/session/agent-transport.ts#L120-L166)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

#### Managing Concurrent Runs
A single `AgentProcessPort` can launch multiple agents sequentially. Each launch returns a separate `AgentProcess` with:
- Independent stdout iteration.
- Independent `wait` promise.
- Independent bridge listener.

Concurrent usage should respect these boundaries:
- Do not share `AgentProcess` instances.
- Do not share stdout iterators.
- Do not assume one agent’s exit settles another agent’s exit.
- Always await `stop` or `wait` during cleanup.

**Section sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)

#### Proper Resource Cleanup on Termination
Cleanup checklist:
- Stop listening to agent events when the process ends or the connection closes.
- Close stdin using `endInput` when the adapter has no more input.
- Call `stop` when cancellation is needed.
- Await `wait` to observe final state.
- Convert `ApprovalDeniedError` into a refusal result rather than propagating it as a crash.

The implementation guarantees listener detachment on exit events and idempotent exit settlement.

**Section sources**
- [agent-transport.ts:69-185](file://apps/desktop-extension/src/session/agent-transport.ts#L69-L185)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

## Dependency Analysis
The transport layer depends on contracts for wire safety and on the approval gate for launch policy.

```mermaid
graph TD
  Contracts["@codehaven/contracts<br/>bridge.ts"]
  AgentCore["@codehaven/agent-core<br/>AgentProcessPort types"]
  Transport["agent-transport.ts"]
  Gate["launch-gate.ts"]
  Approval["launch-approval.ts"]
  LaneRun["lane-run.ts"]
  Tests["agent-transport.test.ts"]

  Transport --> Contracts
  Transport --> AgentCore
  Transport --> Gate
  Gate --> Approval
  LaneRun --> Transport
  Tests --> Transport
  Tests --> Gate
```

**Diagram sources**
- [bridge.ts:1-494](file://packages/contracts/src/bridge.ts#L1-L494)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)
- [agent-transport.test.ts:1-428](file://apps/desktop-extension/test/agent-transport.test.ts#L1-L428)

**Section sources**
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [lane-run.ts:1-200](file://apps/desktop-extension/src/session/lane-run.ts#L1-L200)

## Performance Considerations
- Frame budget: `BRIDGE_MAX_MESSAGE_BYTES` bounds each wire frame. Payload schemas add workspace root, argument, and workspace count caps so legal payloads fit inside frames.
- Line budget: `AGENT_MAX_LINE_LENGTH` prevents oversized agent output lines from being silently truncated.
- Environment budget: `LAUNCH_ENV_MAX_VARIABLES` and `LAUNCH_ENV_MAX_LENGTH` prevent large or excessive environments.
- Streaming overhead: The port buffers lines until consumed. For long-running agents, consumers should iterate promptly to avoid growing memory use.
- Listener management: Each agent run installs exactly one bridge event listener and removes it on exit, reducing event dispatch overhead.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### No Output Arrives from stdout
Check:
- Whether the bridge emitted an `agent.stdout` event for the correct `agentId`.
- Whether the consumer is iterating `process.stdout`.
- Whether the bridge stopped emitting events, indicating connection loss.
- Whether the iterator was already ended by a previous exit event.

Likely causes:
- Wrong agent ID.
- Consumer not consuming the async iterable.
- Bridge connection failure.

**Section sources**
- [agent-transport.ts:120-166](file://apps/desktop-extension/src/session/agent-transport.ts#L120-L166)
- [agent-transport.test.ts:218-286](file://apps/desktop-extension/test/agent-transport.test.ts#L218-L286)

### Exit Code Is Unknown
An unknown exit means the client could no longer observe the agent’s final state. This is expected when the bridge connection terminates before a clean exit event arrives.

Expected behavior:
- `process.wait()` resolves with `exitCode: null` and `signal: null`.
- The stream ends.
- The listener is detached.

**Section sources**
- [agent-transport.ts:120-185](file://apps/desktop-extension/src/session/agent-transport.ts#L120-L185)
- [agent-transport.test.ts:278-286](file://apps/desktop-extension/test/agent-transport.test.ts#L278-L286)

### Launch Was Not Approved
`ApprovalDeniedError` is thrown by the approval gate when the user denies the launch. Higher-level code should treat this as a refusal, not a crash.

Resolution steps:
- Inspect the `LaunchApprovalPresentation` shown to the user.
- Ensure the displayed executable, arguments, and working directory match expectations.
- Remember that environment values are not part of the presentation.
- Return `{ ok: false, reason: "approval_denied" }` instead of propagating the error.

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [agent-transport.test.ts:332-376](file://apps/desktop-extension/test/agent-transport.test.ts#L332-L376)

### Environment Variable Did Not Reach the Child
Only variables in `LAUNCH_ENV_ALLOWLIST` are copied. Variables such as credentials, loader injection variables, or repository redirection variables are rejected.

Resolution steps:
- Verify the variable name is in `LAUNCH_ENV_ALLOWLIST`.
- Provide the value through `hostEnv` or adapter-provided environment.
- Avoid relying on inherited environment.
- Check bridge validation errors for variable count, length, or allowlist violations.

**Section sources**
- [bridge.ts:61-145](file://packages/contracts/src/bridge.ts#L61-L145)
- [agent-transport.ts:44-67](file://apps/desktop-extension/src/session/agent-transport.ts#L44-L67)
- [agent-transport.test.ts:201-216](file://apps/desktop-extension/test/agent-transport.test.ts#L201-L216)

### Agent Input Cannot Be Closed
`endInput` forwards to the bridge. If the bridge fails, the error propagates to the caller.

Resolution steps:
- Catch errors from `process.endInput`.
- Determine whether the failure is transient or permanent.
- Continue reading stdout and waiting for exit even if closing stdin failed.

**Section sources**
- [agent-transport.ts:167-185](file://apps/desktop-extension/src/session/agent-transport.ts#L167-L185)
- [agent-transport.test.ts:288-300](file://apps/desktop-extension/test/agent-transport.test.ts#L288-L300)

## Conclusion
The agent transport layer is a carefully bounded seam between the extension and external agent processes. It hides IPC details behind `AgentTransportBridge`, enforces a closed environment allowlist, streams output with stable line framing, and integrates human approval before any child process can start.

Its most important design properties are:
- Least privilege: only whitelisted environment variables reach children.
- Single source of truth: the approved command is the executed command.
- Predictable lifecycle: one agent run owns its stream, exit promise, and listener.
- Honest failure: lost connections produce unknown exit states rather than false success.
- Safe composition: lane runs combine detection, worktree verification, approval, and agent launch without leaking secrets or protocol internals.