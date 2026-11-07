# Fake Provider

<cite>
**Referenced Files in This Document**
- [fake-provider.ts](file://packages/agent-core/src/fake-provider.ts)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [fake-provider.test.ts](file://packages/agent-core/test/fake-provider.test.ts)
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
The fake provider is a deterministic, script-driven implementation of the agent adapter contract used for testing and simulation. Instead of launching an external AI process or server, it executes a list of scripted steps that emit normalized agent events, pause on approvals or gates, simulate crashes, and terminate runs in clearly distinguishable terminal states. Its purpose is to make agent-consumer behavior repeatable: the same script and clock must produce the same event sequence every time, which makes it suitable for unit tests, conformance checks against the adapter contract, and CI lanes that cannot tolerate network or model variability.

It also serves as the first real implementation of the `AgentAdapter` interface, so capability declarations, refusal reasons, streaming semantics, and error handling are exercised by its own test suite rather than being assumed.

## Project Structure
The fake provider lives inside the `@codehaven/agent-core` package alongside the adapter contract and other adapters. Its public surface is exported from the package index so consumers can import both the contract types and the fake implementation from the same place.

```mermaid
graph TB
  Index["Package index<br/>exports adapter and fake"] --> Adapter["Adapter contract<br/>AgentAdapter interface"]
  Index --> FakeProvider["Fake provider<br/>createFakeAdapter, fakeScripts"]
  FakeProvider --> Contracts["Contracts<br/>AgentEvent, AgentState, AgentCapabilities"]
  Consumer["Test harness or consumer"] --> Index
```

**Diagram sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)

**Section sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)

## Core Components
The fake provider exposes three main concerns:

| Concern | Public type or function | Purpose |
|---|---|---|
| Script definition | `FakeScript`, `FakeStep` | Declares what the fake should emit, pause on, end with, or crash into. |
| Runtime control | `FakeControl` | Lets tests release gates, inspect pending waits, review sent messages, and enumerate active runs. |
| Factory | `createFakeAdapter` | Builds an `AgentAdapter` plus a `FakeControl` over one script. |
| Built-in fixtures | `fakeScripts` | Provides the roadmap scenarios: progress, approval, file changes, completion, failure, hang, duplicates, crash, cancel, resume. |

The adapter contract defines the six-method interface every local agent provider implements. The fake provider implements this interface while keeping its internal state hidden behind `control`. Consumers receive only `AgentAdapter`; tests additionally receive `FakeControl`.

Key responsibilities:

- **Deterministic time**: A default clock starts at a fixed epoch and advances one second per tick unless a custom `now` function is supplied.
- **Capability enforcement**: The manifest starts with full capabilities but can be narrowed by the script. Inputs requiring unsupported capabilities are refused.
- **Streaming safety**: Events go through an internal queue; the provider drives itself ahead of the consumer so approval waits and gate waits are meaningful even when no one is actively reading the stream.
- **Terminal-state clarity**: Completed, failed, crashed, and cancelled runs are distinguishable by their event sequences and outcomes.

**Section sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

## Architecture Overview
At runtime, a test constructs a fake provider with a script and calls `start`. The adapter creates a run handle, begins driving the script asynchronously, and returns an `AsyncIterable` of events. Tests use `send` to approve or deny waiting requests, and `control.release` to unblock gated steps.

```mermaid
sequenceDiagram
  participant Test as "Test"
  participant Provider as "FakeProvider"
  participant Adapter as "AgentAdapter"
  participant Queue as "EventQueue"
  participant Control as "FakeControl"

  Test->>Provider: createFakeAdapter({ script })
  Test->>Adapter: start(input)
  Adapter->>Queue: create event queue
  Adapter->>Adapter: drive(script)
  Note over Adapter,Queue: Drive loop runs independently of the consumer
  Adapter-->>Test: { ok: true, value: run }
  Adapter-->>Test: events(run)
  Test->>Queue: iterator.next()
  Queue-->>Test: session_started
  Adapter->>Queue: emit progress / approval_waiting
  Test->>Control: waiting()
  Control-->>Test: ["approval-1"]
  Test->>Adapter: send({ kind: "approval", ... })
  Adapter->>Adapter: resolve pending approval
  Adapter->>Queue: emit remaining events
  Queue-->>Test: session_finished
```

**Diagram sources**
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

## Detailed Component Analysis

### Script Model
A `FakeScript` contains ordered `FakeStep` values. Each step describes one atomic action:

| Step kind | Behavior |
|---|---|
| `emit` | Pushes a normalized `AgentEvent` into the run's queue. `at` overrides the clock for that event. |
| `awaitApproval` | Pauses the run until `send` delivers an approval message with the matching `approvalId`. |
| `awaitGate` | Pauses the run until `control.release(gateId)` is called. Useful for simulating hangs or cancellations. |
| `end` | Ends the script normally without emitting `session_finished`, representing a resumable session. |
| `crash` | Emits `session_error` with a failure state and closes the stream without `session_finished`. |

```mermaid
flowchart TD
  Start(["Start script"]) --> Emit{"Emit step?"}
  Emit -->|Yes| PushEvent["Push AgentEvent to queue"]
  PushEvent --> CheckFinish{"Is finish event?"}
  CheckFinish -->|Yes| MarkFinished["Mark run finished"]
  CheckFinish -->|No| NextStep["Advance step index"]
  Emit -->|No| AwaitApproval{"Await approval?"}
  AwaitApproval -->|Yes| ParkApproval["Park on approvalId"]
  AwaitApproval -->|No| AwaitGate{"Await gate?"}
  AwaitGate -->|Yes| ParkGate["Park on gateId"]
  AwaitGate -->|No| EndOrCrash{"End or crash?"}
  EndOrCrash -->|End| ReturnNormal["Return without finish"]
  EndOrCrash -->|Crash| EmitError["Emit session_error and close"]
  ParkApproval --> Decision{"Decision received?"}
  Decision -->|approve| Continue["Continue script"]
  Decision -->|deny| FinishBlocked["Finish as blocked"]
  Decision -->|cancelled| FinishCancelled["Finish as cancelled"]
  ParkGate --> Released{"Gate released?"}
  Released -->|Yes| Continue
  Continue --> NextStep
  MarkFinished --> CloseQueue["Close event queue"]
  ReturnNormal --> CloseQueue
  EmitError --> CloseQueue
```

**Diagram sources**
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)

**Section sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:400-610](file://packages/agent-core/src/fake-provider.ts#L400-L610)

### Streaming and Determinism
The fake provider deliberately does not wait for a consumer to poll events before advancing. Instead, it pushes events into an internal queue and parks on pauses. This matters because approval waits are not just “no next event yet”; they represent a real state where the provider is waiting for a decision outside the event stream.

Time is deterministic by default:

- A fixed epoch is used as the base timestamp.
- Each call to the clock advances by one second.
- An `emit` step may override `occurredAt` via `at`, allowing duplicate timestamps to simulate re-delivery.
- Tests can inject a custom `now` function to control timing precisely.

The event queue supports push-and-wait semantics:

- If a consumer is waiting for the next event, the queued event resolves immediately.
- If no consumer is waiting, the event is buffered.
- Closing the queue notifies any waiting iterator that iteration is complete.
- The iterator never throws; errors are represented by event sequences, not exceptions.

```mermaid
classDiagram
  class EventQueue {
    +push(event)
    +close()
    +events
  }

  class RunState {
    +runId
    +steps
    +queue
    +index
    +finished
    +stopped
    +pending
    +messages
  }

  class PendingWait {
    <<union>>
  }

  class FakeProvider {
    +adapter
    +control
  }

  EventQueue --> RunState : "owned by"
  RunState --> PendingWait : "waiting on"
  FakeProvider --> RunState : "manages multiple"
```

**Diagram sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:201-400](file://packages/agent-core/src/fake-provider.ts#L201-L400)

**Section sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:201-400](file://packages/agent-core/src/fake-provider.ts#L201-L400)

### Capability Enforcement and Configuration
Configuration comes from `FakeScript`:

| Option | Type | Default | Effect |
|---|---|---:|---|
| `steps` | `readonly FakeStep[]` | Required | Defines the scripted behavior. |
| `capabilities` | `Partial<AgentCapabilities>` | Full capabilities | Narrows what the provider declares. |
| `providerId` | `ProviderId` | `"generic"` | Identifies the fake provider. |
| `version` | `string` | `"fake/1.0.0"` | Reports a version in detection and manifest. |
| `available` | `boolean` | `true` | Controls whether `detect` reports the provider as installed. |

The manifest merges built-in full capabilities with script-provided overrides. When a script emits events or uses features not declared in its capabilities, `start` refuses with `invalid_input`. This ensures the fake proves refusal behavior rather than silently simulating unsupported behavior.

Supported capability checks include:

- `modelSelection`: required when `start` receives a model.
- `resume`: required when `start` resumes another run.
- `approvals`: required when the script contains `awaitApproval` or when `send` sends an approval message.
- `structuredEvents`: required when the script emits structured events such as `progress_summary` or `files_changed`.

**Section sources**
- [fake-provider.ts:201-400](file://packages/agent-core/src/fake-provider.ts#L201-L400)
- [adapter.ts:120-181](file://packages/agent-core/src/adapter.ts#L120-L181)

### Response Mocking Capabilities
The fake provider mocks AI-like responses by turning them into normalized agent events:

- **Progress**: Use `emit("progress_summary", "running", { detail })` to simulate planning, tool use, or editing phases.
- **File changes**: Use `emit("files_changed", "running", { changedPaths })` to report repository-relative paths.
- **Errors**: Use `emit("session_error", "failed", { detail })` followed by `session_finished(failed)`.
- **Crashes**: Use `kind: "crash"` to emit `session_error` without `session_finished`.
- **Approvals**: Use `emit("approval_waiting", ...)` followed by `awaitApproval` to simulate interactive decisions.
- **Resumability**: Use `end` instead of `session_finished` to simulate a session that can continue later.
- **Cancellation**: Pause on a gate, then call `stop` to observe cancellation behavior.

These behaviors are prepackaged in `fakeScripts`, but tests can also compose arbitrary scripts directly.

**Section sources**
- [fake-provider.ts:400-610](file://packages/agent-core/src/fake-provider.ts#L400-L610)

### Integration With the Test Harness
The test harness in `fake-provider.test.ts` demonstrates the canonical usage pattern:

1. Import `createFakeAdapter`, `FakeScript`, and `fakeScripts`.
2. Build a start input containing lane id, workspace root, and instructions.
3. Create a provider with a script.
4. Call `adapter.start` and assert success.
5. Collect events from `adapter.events(run)`.
6. Use `control.waiting()` to observe pending approvals or gates.
7. Use `control.release(gateId)` to unblock gated steps.
8. Use `control.messages(runId)` to verify inbound messages.
9. Assert terminal states: completed, failed, crashed, or cancelled.

```mermaid
sequenceDiagram
  participant Test as "Unit test"
  participant Harness as "Test helper"
  participant Provider as "FakeProvider"
  participant Adapter as "AgentAdapter"

  Test->>Harness: open(script)
  Harness->>Provider: createFakeAdapter({ script })
  Provider-->>Harness: { adapter, control }
  Harness->>Adapter: start(startInput)
  Adapter-->>Harness: { ok: true, value: run }
  Harness-->>Test: { provider, run, iterator }
  Test->>Adapter: collect events(iterator)
  Test->>Provider.control: waiting()
  Test->>Adapter: send(approval)
  Test->>Provider.control: messages(runId)
```

**Diagram sources**
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)
- [fake-provider.ts:201-400](file://packages/agent-core/src/fake-provider.ts#L201-L400)

**Section sources**
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)

### Example Usage Patterns

#### Basic Progress and Completion
Use `fakeScripts.progress()` to validate that a consumer processes two progress summaries and a final completion. This is useful for verifying event ordering, state transitions, and basic streaming consumption.

#### Approval Flow
Use `fakeScripts.approval()` to validate that:

- An `approval_waiting` event appears.
- The provider remains parked until a decision arrives.
- Approving continues the run.
- Denying finishes the run as blocked.
- Sent messages are recorded in order.

#### Error and Crash Scenarios
Use `fakeScripts.failure()` to validate failure reporting followed by a failed finish. Use `fakeScripts.crash()` to validate that a crash emits `session_error` but does not emit `session_finished`, and that stopping a crashed run returns `already_finished`.

#### Hanging and Cancellation
Use `fakeScripts.hang()` or `fakeScripts.cancel()` to validate that a provider can stay silent until a gate is released, and that `stop` produces a cancelled run with correct graceful semantics.

#### Duplicate Events
Use `fakeScripts.duplicates()` to validate that deduplication is not performed by the adapter; identical events with identical timestamps are delivered twice.

#### Resumable Sessions
Use `fakeScripts.resume()` to validate that resuming a previous run continues from the step after the earlier pause point.

**Section sources**
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)
- [fake-provider.ts:400-610](file://packages/agent-core/src/fake-provider.ts#L400-L610)

## Dependency Analysis
The fake provider depends on the adapter contract for shared types and capability rules, and on the contracts package for domain types such as `AgentEvent`, `AgentState`, and `ProviderId`. It is exported from the package index alongside other adapters.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Adapter["adapter.ts"]
  Adapter --> FakeProvider["fake-provider.ts"]
  FakeProvider --> Index["index.ts"]
  Test["fake-provider.test.ts"] --> Index
  Test --> FakeProvider
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

## Performance Considerations
The fake provider is intentionally lightweight:

- No external processes, HTTP clients, or network sockets are involved.
- Time is simulated, so tests do not depend on system clocks.
- Events are pushed synchronously into an internal queue; asynchronous delivery occurs only when the consumer iterates.
- The drive loop advances on microtasks until it parks or reaches the end.
- Multiple runs are tracked in a map keyed by generated run ids.

This design favors deterministic behavior over high throughput. For unit tests, that trade-off is appropriate because repeatability is more important than performance.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Refusal Reasons
When `start`, `send`, or `stop` returns `{ ok: false }`, the reason identifies the failure mode:

| Reason | Meaning | Typical fix |
|---|---|---|
| `not_available` | The script sets `available: false`. | Set `available: true` or adjust detection logic. |
| `unsupported_capability` | An input requires a capability not declared in the manifest. | Add the required capability to `script.capabilities`. |
| `unknown_run` | The run id was not issued by this adapter. | Ensure the same adapter instance owns the run. |
| `already_finished` | The run reached a terminal state before the operation. | Do not stop or send after completion/crash. |
| `invalid_input` | The script emits events or uses approvals not allowed by its capabilities. | Narrow or expand capabilities to match the script. |

### Terminal-State Confusion
- **Completed**: Normal finish with `session_finished(completed)`.
- **Failed**: Provider reported failure and finished normally.
- **Crashed**: `session_error` occurred, but no `session_finished` was emitted.
- **Cancelled**: `stop` was called; the run ends as cancelled.

A crashed run is different from a failed run because the latter explicitly finished; the former died without finishing.

### Approval and Gate Behavior
- Use `control.waiting()` to see which approval or gate ids are pending.
- Send an approval with the exact `approvalId`.
- Release a gate with `control.release(gateId)`.
- Sending an approval while the provider is waiting on a gate is invalid.
- Stopping a run waiting on an approval cancels it; stopping a run waiting on a gate releases it.

### Debugging Scripts
Use `control.runs()` to inspect each run’s current step index. Combine this with `control.messages(runId)` to confirm the order of inbound messages. These controls are only available through `FakeProvider.control`, not through `AgentAdapter`, so they should be used by tests, not production consumers.

**Section sources**
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)
- [adapter.ts:60-120](file://packages/agent-core/src/adapter.ts#L60-L120)

## Conclusion
The fake provider is a minimal, fully deterministic implementation of the agent adapter contract. It replaces unpredictable AI providers with scripted event sequences, making it possible to test approval flows, streaming behavior, capability enforcement, cancellation, failures, crashes, and resumability without external dependencies. Its configuration options, response-mocking primitives, and built-in fixtures form a small but complete test harness for validating adapter consumers and ensuring that agent behavior is observable, reproducible, and contract-compliant.