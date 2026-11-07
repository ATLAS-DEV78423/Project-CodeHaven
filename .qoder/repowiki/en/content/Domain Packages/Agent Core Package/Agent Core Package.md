# Agent Core Package

<cite>
**Referenced Files in This Document**
- [index.ts](file://packages/agent-core/src/index.ts)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [fake-provider.ts](file://packages/agent-core/src/fake-provider.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [claude.ts](file://packages/agent-core/src/claude.ts)
- [codex.ts](file://packages/agent-core/src/codex.ts)
- [ndjson.ts](file://packages/agent-core/src/ndjson.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [package.json](file://packages/agent-core/package.json)
- [adapter-contract.test.ts](file://packages/agent-core/test/adapter-contract.test.ts)
- [fake-provider.test.ts](file://packages/agent-core/test/fake-provider.test.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)
- [acp.test.ts](file://packages/agent-core/test/acp.test.ts)
- [ndjson.test.ts](file://packages/agent-core/test/ndjson.test.ts)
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
10. [Appendices](#appendices)

## Introduction
The agent core package defines the standardized adapter contract that lets different AI providers be treated uniformly by the rest of the system. It does not launch processes itself; launching is delegated to a provider-neutral process port. Instead, it provides:

- A thin `AgentAdapter` interface describing what every provider must expose.
- A capability manifest and feature-gating rules so unsupported operations are refused rather than silently ignored.
- A deterministic fake provider used as both a roadmap fixture and a conformance test for the contract.
- Three concrete adapters: OpenCode (ACP JSON-RPC), Claude Code (line-delimited JSON), and Codex CLI (line-delimited JSON).
- Shared transport helpers for ACP JSON-RPC and line-delimited JSON framing.

The package exports a single barrel index, but its real purpose is to keep the adapter surface stable while letting each provider implement its own protocol underneath.

**Section sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-33](file://packages/agent-core/src/adapter.ts#L1-L33)

## Project Structure
The package is organized around one stable contract, several provider implementations, and shared transport utilities.

```mermaid
graph TB
  Index["src/index.ts<br/>Public barrel"] --> Adapter["src/adapter.ts<br/>Adapter contract"]
  Index --> Fake["src/fake-provider.ts<br/>Fake provider"]
  Index --> OpenCode["src/opencode.ts<br/>OpenCode adapter"]
  Index --> Claude["src/claude.ts<br/>Claude adapter"]
  Index --> Codex["src/codex.ts<br/>Codex adapter"]
  Index --> Ndj["src/ndjson.ts<br/>Line-delimited JSON"]
  Index --> Process["src/process.ts<br/>Process port types"]
  OpenCode --> Acp["src/acp.ts<br/>ACP JSON-RPC client"]
  OpenCode --> Process
  Claude --> Ndj
  Claude --> Process
  Codex --> Ndj
  Codex --> Process
```

**Diagram sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [opencode.ts:1-60](file://packages/agent-core/src/opencode.ts#L1-L60)
- [acp.ts:1-60](file://packages/agent-core/src/acp.ts#L1-L60)
- [claude.ts:1-60](file://packages/agent-core/src/claude.ts#L1-L60)
- [codex.ts:1-60](file://packages/agent-core/src/codex.ts#L1-L60)
- [ndjson.ts:1-40](file://packages/agent-core/src/ndjson.ts#L1-L40)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

**Section sources**
- [package.json:1-13](file://packages/agent-core/package.json#L1-L13)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

## Core Components

### The Adapter Contract
The contract is intentionally small: six methods plus identifiers and outcome wrappers. This prevents an adapter from pretending to support a capability it cannot express through the common interface.

| Member | Purpose | Important Rules |
|---|---|---|
| `providerId` | Stable identity for this provider implementation | Used in manifests and logs |
| `detect()` | Reports whether the provider can run locally | Returns availability and optional version |
| `capabilities()` | Returns the provider's capability manifest | Must match actual behavior |
| `start(input)` | Starts a run in a lane with rendered instructions | Never receives the context manifest |
| `send(input)` | Sends text or approval decisions to a running run | Refuses unsupported messages |
| `stop(input)` | Stops a run gracefully when possible | Returns whether cancellation was graceful |
| `events(run)` | Normalized event stream for one run | Never throws for provider failures; throws for unknown runs |

Key design rules:

- `start` receives rendered instructions, not the internal context manifest. This enforces the reviewed channel boundary.
- `events` never throws because a provider failure is modeled as a failed session, not a programming error.
- Unknown run handles are programming errors and throw.
- Optional inputs (`model`, `resume`, approval messages) are gated by the capability manifest.
- Capability declarations include `structuredEvents`; if false, only coarse events like `session_started`, `session_finished`, and `session_error` are allowed.

**Section sources**
- [adapter.ts:18-181](file://packages/agent-core/src/adapter.ts#L18-L181)
- [adapter-contract.test.ts:1-165](file://packages/agent-core/test/adapter-contract.test.ts#L1-L165)

### Capability Discovery and Feature Gating
Capability discovery is split into two phases:

1. **Detection**: Can the provider executable run on this machine?
2. **Manifest declaration**: What features does this provider actually expose?

The adapter contract separates these concerns. Detection answers whether the provider exists and may report its version. The manifest declares capabilities such as structured events, approvals, cancellation, resume, hooks, model selection, transcript export, local-only execution, memory context, and structured memory proposals.

The required-capability table maps optional inputs to capability names:

| Input | Required capability |
|---|---|
| `model` | `modelSelection` |
| `resume` | `resume` |
| Approval message | `approvals` |

A capability gate refuses an input instead of simulating it. For example, starting with `modelSelection: false` rejects a request containing a model, and sending an approval when `approvals: false` returns `unsupported_capability`.

Event gating uses `eventAllowedBy`, which permits structured events when declared, or otherwise restricts the adapter to coarse event types.

```mermaid
flowchart TD
  Start(["Operation requested"]) --> CheckInput["Is the input optional?"]
  CheckInput -->|No| Proceed["Proceed normally"]
  CheckInput -->|Yes| Lookup["Look up required capability"]
  Lookup --> Manifest{"Does the manifest declare it?"}
  Manifest -->|Yes| Proceed
  Manifest -->|No| Refuse["Return unsupported_capability"]
  Proceed --> EventCheck{"Is the event type allowed?"}
  EventCheck -->|Yes| Emit["Emit normalized event"]
  EventCheck -->|No| CoarseOnly["Restrict to coarse events"]
```

**Diagram sources**
- [adapter.ts:105-181](file://packages/agent-core/src/adapter.ts#L105-L181)
- [fake-provider.ts:201-370](file://packages/agent-core/src/fake-provider.ts#L201-L370)
- [adapter-contract.test.ts:33-165](file://packages/agent-core/test/adapter-contract.test.ts#L33-L165)

**Section sources**
- [adapter.ts:34-181](file://packages/agent-core/src/adapter.ts#L34-L181)
- [adapter-contract.test.ts:33-165](file://packages/agent-core/test/adapter-contract.test.ts#L33-L165)

### The Fake Provider
The fake provider is a scripted, deterministic implementation of `AgentAdapter`. It exists for three reasons:

- Provide repeatable fixtures for the ten roadmap scenarios.
- Act as the conformance fixture for the adapter contract.
- Prove that capability gates refuse unsupported behavior rather than simulate it.

Its script model consists of steps:

| Step kind | Meaning |
|---|---|
| `emit` | Emit a normalized event with type, state, optional detail, optional changed paths, and optional timestamp |
| `awaitApproval` | Pause until an approval decision arrives |
| `awaitGate` | Pause until a test releases a named gate |
| `end` | End without a finish event, representing a resumable pause |
| `crash` | Emit `session_error` and end without `session_finished` |

The fake also exposes a `FakeControl` object so tests can release gates, inspect pending approvals, read sent messages, and observe run positions. Its default clock starts at a fixed epoch and advances deterministically, making CI lanes reproducible.

Important behaviors:

- A script that requires structured events but declares none refuses to start.
- A script that waits for approval but declares no approvals refuses to start.
- An unavailable provider returns `not_available`.
- Stopping a run reports `graceful` according to the `cancellation` capability.
- A crash emits `session_error` without `session_finished`.
- Duplicate events are delivered unchanged; deduplication belongs to consumers.

**Section sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)

### OpenCode Adapter
The OpenCode adapter implements the adapter contract over the ACP protocol. It launches the OpenCode CLI, negotiates an ACP session, converts provider notifications into normalized `AgentEvent` values, and manages lifecycle boundaries.

Key responsibilities:

- Resolve the OpenCode executable using platform logic and environment.
- Launch the process through the provider-neutral `AgentProcessPort`.
- Create an ACP client for JSON-RPC requests, notifications, and streaming notifications.
- Map ACP session updates to normalized events such as `files_changed`, `status_changed`, `progress_summary`, `session_started`, `session_finished`, and `session_error`.
- Handle resume by loading a previous session when available.
- Set the model through ACP configuration options when declared.
- Send follow-up prompts through `session/prompt`.
- Cancel through `session/cancel`, bounded by a configurable timeout.
- Distinguish between graceful cancellation and forced termination.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Adapter as "OpenCodeAdapter"
  participant Port as "AgentProcessPort"
  participant Process as "AgentProcess"
  participant Acp as "AcpClient"
  participant Provider as "OpenCode Provider"

  Caller->>Adapter: start({laneId, workspaceRoot, instructions})
  Adapter->>Port: launch({executable, args: ["acp"], cwd, env})
  Port-->>Adapter: AgentProcess
  Adapter->>Acp: initialize()
  Acp->>Provider: JSON-RPC initialize
  Provider-->>Acp: {agentInfo.version}
  Adapter->>Acp: session/new or session/load
  Acp->>Provider: JSON-RPC session/new or session/load
  Provider-->>Acp: {sessionId}
  Adapter->>Acp: session/prompt(text)
  Provider-->>Acp: notifications (stream)
  Adapter-->>Caller: {ok: true, value: {runId}}
  Provider-->>Adapter: session/update notifications
  Adapter-->>Caller: normalized events
```

**Diagram sources**
- [opencode.ts:60-200](file://packages/agent-core/src/opencode.ts#L60-L200)
- [opencode.ts:201-499](file://packages/agent-core/src/opencode.ts#L201-L499)
- [acp.ts:60-184](file://packages/agent-core/src/acp.ts#L60-L184)

**Section sources**
- [opencode.ts:1-499](file://packages/agent-core/src/opencode.ts#L1-L499)
- [opencode.test.ts:1-200](file://packages/agent-core/test/opencode.test.ts#L1-L200)

### ACP Transport Client
The ACP client implements JSON-RPC 2.0 over ACP's one-JSON-value-per-line transport. It exposes:

- `request(method, params)`: Correlated request returning a promise.
- `notify(method, params)`: Fire-and-forget notification without an id.
- `notifications`: Async iterable of incoming notifications.
- `close()`: Close the transport and reject pending requests.

The client parses lines from `process.stdout`, correlates responses by numeric `id`, pushes method/value notifications into a queue, and disconnects cleanly when the process ends or a malformed frame is received.

Important semantics:

- `session/cancel` is a notification; its acknowledgement is observed indirectly through the settled `session/prompt` response carrying `stopReason: "cancelled"`.
- Disconnection rejects all pending requests with a uniform disconnection error.
- Raw provider frames never leave the client; adapters translate them into normalized events.

**Section sources**
- [acp.ts:1-184](file://packages/agent-core/src/acp.ts#L1-L184)
- [acp.test.ts:1-103](file://packages/agent-core/test/acp.test.ts#L1-L103)

### Claude Adapter
The Claude adapter wraps Claude Code's non-interactive headless mode. Its stdout is line-delimited JSON when configured for stream output. The adapter reads that stream, maps documented envelopes to normalized events, and follows the same lifecycle rules as other adapters.

Declared capabilities reflect the documented CLI behavior:

- Structured events are supported through the documented stream format.
- Approvals are not supported in the tested mode.
- Cancellation is supported only as process termination, not as an agreed cancel.
- Resume is supported through a documented session identifier.
- Hooks, transcript export, and memory context are not exposed by this adapter.

**Section sources**
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Codex Adapter
The Codex adapter wraps `codex exec --json`, which prints one JSON object per line. It shares the NDJSON reader with the Claude adapter to avoid duplicating chunk-boundary handling.

Declared capabilities reflect the non-interactive CLI:

- Structured events are supported through the published JSONL schema.
- Approvals are not supported.
- Cancellation is supported only as process termination.
- Resume is supported by storing and reusing the thread id.
- Hooks, transcript export, and memory context are not exposed.

**Section sources**
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)

### Line-Delimited JSON Reader
The shared NDJSON reader handles a chunked async stream of strings and yields one parsed JSON value per line. It:

- Buffers partial lines across chunk boundaries.
- Skips blank lines.
- Rejects invalid JSON with `NdjsonError`.
- Rejects lines longer than `MAX_NDJSON_LINE` to prevent unbounded memory growth.
- Emits the final line even if it lacks a trailing newline.

This reader is shared by adapters that speak line-delimited JSON, reducing the risk of a framing bug being implemented differently in two places.

**Section sources**
- [ndjson.ts:1-91](file://packages/agent-core/src/ndjson.ts#L1-L91)
- [ndjson.test.ts:1-74](file://packages/agent-core/test/ndjson.test.ts#L1-L74)

### Process Port Types
The process layer is intentionally abstract. Adapters do not spawn children directly; they receive a `AgentProcessPort` that supplies a `launch` function. The launched `AgentProcess` exposes:

- `stdout`: Async iterable of string chunks.
- `writeLine`: Write a complete line.
- `endInput`: Close child stdin.
- `wait`: Wait for process exit code and signal.
- `stop`: Ask the bridge to stop the process.

`AgentProcessLaunch` carries the executable, arguments, working directory, and environment passed to the bridge.

**Section sources**
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [process.test.ts:1-45](file://packages/agent-core/test/process.test.ts#L1-L45)

## Architecture Overview
The adapter architecture separates three concerns:

1. **Contract**: The adapter interface and capability rules.
2. **Transport**: How the adapter communicates with the provider.
3. **Normalization**: How provider-specific output becomes `AgentEvent`.

```mermaid
classDiagram
  class AgentAdapter {
    +providerId
    +detect()
    +capabilities()
    +start(input)
    +send(input)
    +stop(input)
    +events(run)
  }

  class FakeProvider {
    +adapter
    +control
  }

  class OpenCodeAdapter {
    +providerId
    +detect()
    +capabilities()
    +start(input)
    +send(input)
    +stop(input)
    +events(run)
  }

  class ClaudeAdapter {
    +providerId
    +detect()
    +capabilities()
    +start(input)
    +send(input)
    +stop(input)
    +events(run)
  }

  class CodexAdapter {
    +providerId
    +detect()
    +capabilities()
    +start(input)
    +send(input)
    +stop(input)
    +events(run)
  }

  class AcpClient {
    +request(method, params)
    +notify(method, params)
    +notifications
    +close()
  }

  class NdjsonReader {
    +jsonLines(chunks)
  }

  class AgentProcessPort {
    +launch(launchSpec)
  }

  AgentAdapter <|.. FakeProvider
  AgentAdapter <|.. OpenCodeAdapter
  AgentAdapter <|.. ClaudeAdapter
  AgentAdapter <|.. CodexAdapter
  OpenCodeAdapter --> AcpClient : "uses"
  OpenCodeAdapter --> AgentProcessPort : "launches"
  ClaudeAdapter --> NdjsonReader : "reads"
  ClaudeAdapter --> AgentProcessPort : "launches"
  CodexAdapter --> NdjsonReader : "reads"
  CodexAdapter --> AgentProcessPort : "launches"
```

**Diagram sources**
- [adapter.ts:86-147](file://packages/agent-core/src/adapter.ts#L86-L147)
- [fake-provider.ts:201-280](file://packages/agent-core/src/fake-provider.ts#L201-L280)
- [opencode.ts:160-499](file://packages/agent-core/src/opencode.ts#L160-L499)
- [acp.ts:20-60](file://packages/agent-core/src/acp.ts#L20-L60)
- [ndjson.ts:35-91](file://packages/agent-core/src/ndjson.ts#L35-L91)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

## Detailed Component Analysis

### Adapter Lifecycle
Every adapter follows the same lifecycle, although the underlying transport differs.

```mermaid
stateDiagram-v2
  [*] --> NotStarted
  NotStarted --> Running : "start succeeds"
  NotStarted --> Failed : "start rejected"
  Running --> Completed : "session_finished completed"
  Running --> Blocked : "approval denied"
  Running --> Cancelled : "graceful cancel"
  Running --> Failed : "session_error"
  Running --> Crashed : "no finish after error"
  Cancelled --> [*]
  Completed --> [*]
  Blocked --> [*]
  Failed --> [*]
  Crashed --> [*]
```

**Diagram sources**
- [adapter.ts:86-147](file://packages/agent-core/src/adapter.ts#L86-L147)
- [fake-provider.ts:240-370](file://packages/agent-core/src/fake-provider.ts#L240-L370)
- [opencode.ts:300-499](file://packages/agent-core/src/opencode.ts#L300-L499)

#### Start
- Validates capability requirements before launching.
- Detects whether the provider is installed.
- Creates or loads a provider session.
- Pushes `session_started`.
- Begins consuming provider output asynchronously.
- Sends the initial instructions.

#### Send
- Looks up the run by handle.
- Refuses unknown or terminal runs.
- Refuses messages the provider did not declare.
- Translates messages into provider-specific calls.

#### Stop
- First asks the provider to cancel when it supports cancellation.
- If the provider acknowledges cancellation, returns `graceful: true`.
- Otherwise terminates the process and returns `graceful: false`.
- Preserves the already-recorded terminal state instead of relabeling it.

#### Events
- Returns an async iterable of normalized events.
- Never throws for provider failures.
- Throws for unknown run handles.
- Closes after terminal states or crashes.

**Section sources**
- [adapter.ts:86-181](file://packages/agent-core/src/adapter.ts#L86-L181)
- [opencode.ts:240-499](file://packages/agent-core/src/opencode.ts#L240-L499)
- [fake-provider.ts:240-430](file://packages/agent-core/src/fake-provider.ts#L240-L430)

### Streaming Response Handling
Streaming is handled differently depending on the provider protocol.

| Provider | Transport | Stream Source | Normalization |
|---|---|---|---|
| OpenCode | ACP JSON-RPC over stdio | `AcpClient.notifications` | Maps session updates to `files_changed`, `status_changed`, `progress_summary`, etc. |
| Claude | Line-delimited JSON | `jsonLines(stdout)` | Maps documented envelope shapes to normalized events |
| Codex | Line-delimited JSON | `jsonLines(stdout)` | Maps documented JSONL events to normalized events |
| Fake | In-memory script | Buffered event queue | Emits exactly the scripted events |

For OpenCode, cancellation relies on the provider acknowledging `session/cancel` by settling the pending prompt request with `stopReason: "cancelled"`. For Claude and Codex, cancellation is typically a process-level signal because those adapters document no in-run cancel request.

**Section sources**
- [acp.ts:60-184](file://packages/agent-core/src/acp.ts#L60-L184)
- [opencode.ts:201-499](file://packages/agent-core/src/opencode.ts#L201-L499)
- [ndjson.ts:1-91](file://packages/agent-core/src/ndjson.ts#L1-L91)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)

### Error Propagation
Errors are categorized carefully:

| Category | When | Result |
|---|---|---|
| `not_available` | Provider executable cannot be found or launched | Start fails early |
| `unsupported_capability` | Optional input is present but capability is false | Start or send refuses |
| `unknown_run` | Operation refers to a handle this adapter never issued | Start/send/stop refuse; events throws |
| `already_finished` | Run reached a terminal state | Stop/send refuse |
| `invalid_input` | Script asserts are violated or provider transport fails internally | Start/send/stop refuse |
| Provider failure | Provider emits `session_error` or crashes | Event stream records failure; finish may or may not follow |
| Transport disconnect | ACP connection closes unexpectedly | Pending requests reject; stream closes |

The contract deliberately avoids leaking raw provider error messages into common contracts. Provider-specific details stay inside adapters; callers decide how to present user-facing text.

**Section sources**
- [adapter.ts:56-85](file://packages/agent-core/src/adapter.ts#L56-L85)
- [opencode.ts:300-499](file://packages/agent-core/src/opencode.ts#L300-L499)
- [acp.ts:120-184](file://packages/agent-core/src/acp.ts#L120-L184)
- [ndjson.ts:40-91](file://packages/agent-core/src/ndjson.ts#L40-L91)

### Adding a New Provider
To integrate a new provider, follow this sequence:

1. Define the provider's transport.
   - Use `AcpClient` if the provider speaks ACP JSON-RPC.
   - Use `jsonLines` if the provider speaks line-delimited JSON.
   - Otherwise, wrap a new process-based protocol.
2. Implement `AgentAdapter`.
   - Export `providerId`.
   - Implement `detect` to locate the executable and optionally probe a version.
   - Implement `capabilities` with honest flags based on the provider's documented behavior.
   - Implement `start`, `send`, `stop`, and `events`.
   - Normalize provider output into `AgentEvent`.
   - Gate optional inputs using `REQUIRED_CAPABILITY`.
3. Add an executable resolver.
   - Follow the existing pattern for resolving platform-specific executables.
   - Avoid shims that cannot be spawned directly.
4. Add tests.
   - Test detection.
   - Test capability refusal.
   - Test start, send, stop, and event lifecycle.
   - Test cancellation and crash behavior.
   - Test resume if supported.
5. Export the adapter from the barrel index.

Example patterns to follow:

- OpenCode shows how to wrap a JSON-RPC server process.
- Claude and Codex show how to wrap a line-delimited CLI.
- The fake provider shows how to assert capability gates and lifecycle endings.

**Section sources**
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [adapter.ts:86-181](file://packages/agent-core/src/adapter.ts#L86-L181)

## Dependency Analysis
The package has clear layering.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Adapter["adapter.ts"]
  Contracts --> Fake["fake-provider.ts"]
  Contracts --> OpenCode["opencode.ts"]
  Contracts --> Claude["claude.ts"]
  Contracts --> Codex["codex.ts"]
  Process["process.ts"] --> OpenCode
  Process --> Claude
  Process --> Codex
  Acp["acp.ts"] --> OpenCode
  Ndj["ndjson.ts"] --> Claude
  Ndj --> Codex
  Index["index.ts"] --> Adapter
  Index --> Fake
  Index --> OpenCode
  Index --> Claude
  Index --> Codex
  Index --> Ndj
  Index --> Process
```

**Diagram sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-20](file://packages/agent-core/src/adapter.ts#L1-L20)
- [opencode.ts:1-25](file://packages/agent-core/src/opencode.ts#L1-L25)
- [claude.ts:1-25](file://packages/agent-core/src/claude.ts#L1-L25)
- [codex.ts:1-25](file://packages/agent-core/src/codex.ts#L1-L25)
- [acp.ts:1-5](file://packages/agent-core/src/acp.ts#L1-L5)
- [ndjson.ts:1-10](file://packages/agent-core/src/ndjson.ts#L1-L10)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

Coupling characteristics:

- Adapters depend on the contract and their chosen transport helper.
- Only OpenCode depends on ACP.
- Claude and Codex share NDJSON.
- All adapters depend on the process port abstraction, keeping OS process creation out of the adapter logic.
- No adapter imports another adapter.
- The fake provider depends only on the contract and adapter types, making it a pure conformance implementation.

Potential risks:

- Repeated event queue implementations exist in multiple adapters; a shared module would reduce duplication.
- Capability defaults are duplicated across adapters; a base builder could centralize them.
- Executable resolution logic is similar across adapters and could be extracted once more variants converge.

**Section sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [opencode.ts:1-60](file://packages/agent-core/src/opencode.ts#L1-L60)
- [claude.ts:1-60](file://packages/agent-core/src/claude.ts#L1-L60)
- [codex.ts:1-60](file://packages/agent-core/src/codex.ts#L1-L60)

## Performance Considerations
- NDJSON parsing buffers incomplete lines but refuses oversized lines, protecting against unbounded memory growth.
- ACP and event queues use buffered producers and pull-based consumers, allowing providers to emit faster than consumers drain.
- OpenCode cancellation uses a bounded timeout so a silent provider cannot hold the stop call forever.
- Version probing is isolated and short-lived where implemented.
- The fake provider uses microtask-driven simulation instead of timers, avoiding nondeterministic scheduling in tests.

Recommendations:

- Share the event queue implementation across adapters.
- Centralize capability defaults and validation.
- Add metrics around provider latency and event throughput in integration layers.
- Keep provider transcripts out of `AgentEvent.detail` to avoid copying large payloads unnecessarily.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Problems

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Start returns `not_available` | Provider executable not found or blocked by platform logic | Verify `executablePath`, PATH, or platform-specific name |
| Start returns `unsupported_capability` | Optional input present but capability false | Remove the input or enable the capability in the manifest |
| Send returns `unsupported_capability` | Message type not declared by the provider | Do not send approval messages unless `approvals` is true |
| Stop returns `graceful: false` | Provider terminated instead of agreeing to cancel | Treat as killed, not cancelled |
| Event stream ends without `session_finished` | Provider crashed or died | Record failure without claiming normal completion |
| ACP requests reject with disconnection | Underlying process closed or malformed frame appeared | Inspect provider logs; do not expose raw frames to callers |
| NDJSON reader throws | Provider emitted invalid JSON or an oversized line | Treat as provider protocol violation |

### Debugging Steps

1. Check `detect()` first.
2. Inspect `capabilities()` to verify declared features.
3. Confirm that optional inputs match capabilities.
4. Inspect the event stream order and terminal state.
5. Separate provider-reported failures from adapter-level failures.
6. For OpenCode, check ACP initialization, session creation/loading, and cancellation acknowledgment.
7. For Claude/Codex, validate NDJSON framing and envelope mapping.
8. For tests, use the fake provider scripts to reproduce exact sequences.

**Section sources**
- [adapter.ts:56-85](file://packages/agent-core/src/adapter.ts#L56-L85)
- [opencode.ts:300-499](file://packages/agent-core/src/opencode.ts#L300-L499)
- [acp.ts:120-184](file://packages/agent-core/src/acp.ts#L120-L184)
- [ndjson.ts:40-91](file://packages/agent-core/src/ndjson.ts#L40-L91)
- [fake-provider.test.ts:1-200](file://packages/agent-core/test/fake-provider.test.ts#L1-L200)

## Conclusion
The agent core package draws a hard boundary between provider protocols and the rest of the system. The adapter contract is intentionally thin so that heterogeneous providers can be composed behind a stable surface. Capability discovery and mandatory refusal rules ensure that missing features are visible rather than silently simulated. The fake provider guarantees repeatable behavior, while the OpenCode, Claude, and Codex adapters demonstrate concrete transport patterns. New providers should follow the same lifecycle, normalize outputs into `AgentEvent`, and declare only what they can actually do.

[No sources needed since this section summarizes without analyzing specific files]

## Appendices

### Public API Summary
The package's public surface includes:

- Adapter contract types and capability constants.
- Fake provider factory and predefined scripts.
- OpenCode adapter and executable resolver.
- Claude adapter and executable resolver.
- Codex adapter and executable resolver.
- NDJSON parser and error type.
- ACP client types and factory.
- Process port types.

Consumers should import from the package root rather than internal files.

**Section sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [package.json:1-13](file://packages/agent-core/package.json#L1-L13)