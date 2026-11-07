# OpenCode Adapter

<cite>
**Referenced Files in This Document**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)
- [opencode.json](file://opencode.json)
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
The OpenCode adapter is a concrete implementation of the platform’s agent adapter interface. It launches the OpenCode CLI over its Agent Communication Protocol (ACP), manages provider sessions, normalizes structured updates into platform events, and exposes lifecycle operations such as start, send, stop, and event consumption.

It intentionally does not expose provider secrets or raw ACP frames to consumers. Provider session identifiers remain internal, transcript-like data such as thought chunks and tool payloads are filtered out, and only validated file change locations are forwarded as normalized `files_changed` events. Authentication is handled outside the adapter: OpenCode’s ACP handshake reports an interactive login method, so credentials are expected to be established through the provider’s own login flow before the adapter starts a run.

This document explains connection setup, authentication expectations, message formatting, streaming response handling, configuration requirements, environment behavior, error handling patterns, and production-oriented performance guidance.

## Project Structure
The OpenCode adapter lives inside the `packages/agent-core` package and is part of a small runtime layer that also contains the ACP transport, process abstraction, and the adapter interface.

```mermaid
graph TB
  subgraph "Agent Core"
    Adapter["Adapter Interface<br/>adapter.ts"]
    AcpClient["ACP Transport Client<br/>acp.ts"]
    ProcessAbstraction["Process Abstraction<br/>process.ts"]
    OpenCodeAdapter["OpenCode Adapter<br/>opencode.ts"]
    PackageIndex["Package Entry Point<br/>index.ts"]
  end

  Consumer["Platform or Application Layer"]
  OpenCodeCli["OpenCode CLI<br/>executed with 'acp'"]

  Consumer --> PackageIndex
  PackageIndex --> OpenCodeAdapter
  OpenCodeAdapter --> Adapter
  OpenCodeAdapter --> AcpClient
  AcpClient --> ProcessAbstraction
  OpenCodeAdapter --> OpenCodeCli
```

**Diagram sources**
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [index.ts](file://packages/agent-core/src/index.ts)

The adapter is exported from the package entry point for use by higher layers such as the desktop extension or API integration points. Its responsibility is narrow: detect availability, negotiate ACP, manage runs, normalize events, and enforce capability boundaries.

**Section sources**
- [index.ts](file://packages/agent-core/src/index.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

## Core Components
The OpenCode adapter consists of four cooperating concerns:

| Concern | Responsibility | Key Implementation Location |
|---|---|---|
| Executable resolution | Finds the real OpenCode executable without selecting npm shims on Windows | [opencode.ts](file://packages/agent-core/src/opencode.ts) |
| ACP transport | JSON-RPC 2.0 client over one-JSON-value-per-line stdio | [acp.ts](file://packages/agent-core/src/acp.ts) |
| Run state machine | Tracks per-run lifecycle, terminal states, cancellation deadlines, and event queues | [opencode.ts](file://packages/agent-core/src/opencode.ts) |
| Event normalization | Converts provider notifications into stable platform events | [opencode.ts](file://packages/agent-core/src/opencode.ts) |

### Adapter Contract
The adapter implements the `AgentAdapter` contract. Consumers call `detect`, `capabilities`, `start`, `send`, `stop`, and subscribe to `events(run)`. The adapter returns structured outcomes rather than throwing for ordinary failure modes such as unknown runs, unsupported capabilities, or already-finished runs.

### Capability Manifest
The adapter declares these default capabilities:

| Capability | Value | Meaning |
|---|---:|---|
| `structuredEvents` | `true` | Normalized events are emitted as the run streams. |
| `approvals` | `false` | Approval messages are rejected. |
| `cancellation` | `true` | `session/cancel` can settle a prompt; termination falls back to process kill. |
| `resume` | `true` | A prior provider session can be loaded into a new process. |
| `hooks` | `false` | No hook surface is exposed. |
| `modelSelection` | `true` | Model selection is supported through `configOptions`. |
| `transcriptExport` | `false` | No transcript export endpoint exists. |
| `localOnly` | `true` | The agent process runs locally; hosted models may still leave the machine. |
| `memoryContext` | `false` | No memory package surface is observed. |
| `structuredMemoryProposals` | `false` | Not observed. |

These values are asserted and explained in compatibility documentation and tests.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)

## Architecture Overview
The OpenCode adapter sits between the application and a separate OpenCode CLI process. It does not embed the model logic; it orchestrates a provider-neutral run using ACP.

```mermaid
sequenceDiagram
  participant App as "Application"
  participant Adapter as "OpenCode Adapter"
  participant Transport as "ACP Client"
  participant Process as "Child Process"
  participant Cli as "OpenCode CLI"

  App->>Adapter: "createOpenCodeAdapter(options)"
  App->>Adapter: "start({ workspaceRoot, instructions })"
  Adapter->>Transport: "initialize"
  Transport->>Process: "writeLine(JSON-RPC initialize)"
  Process-->>Transport: "stdout line"
  Transport-->>Adapter: "protocol + agent info"
  Adapter->>Transport: "session/new or session/load"
  Transport->>Process: "writeLine(session request)"
  Process-->>Transport: "sessionId"
  Transport-->>Adapter: "sessionId"
  Adapter->>Transport: "session/prompt"
  Note over Adapter,Cli: "Provider sends session/update notifications"
  Transport-->>Adapter: "notifications stream"
  Adapter-->>App: "normalized events"
  App->>Adapter: "stop()"
  Adapter->>Transport: "notify session/cancel"
  Transport->>Process: "notification"
  Process-->>Transport: "prompt settles with cancelled"
  Transport-->>Adapter: "settled"
  Adapter-->>App: "graceful cancellation result"
```

**Diagram sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)

The architecture has several important design properties:

- **One adapter instance manages multiple runs.** Each run stores its own ACP client, child process handle, session identifier, event queue, and terminal state.
- **Provider identity is hidden.** The adapter maps the provider’s internal session ID to an opaque `runId` generated by the adapter.
- **Streaming is asynchronous and buffered.** Notifications arrive asynchronously and are pushed into an async iterator-backed queue until consumed.
- **Cancellation is deadline-bounded.** The adapter waits up to five seconds for the provider to acknowledge cancellation before terminating the process.

## Detailed Component Analysis

### Connection Setup and Executable Resolution
Connection setup begins with executable resolution. On non-Windows platforms, the adapter searches `PATH` for `opencode`. On Windows, it resolves the real `.exe` under `APPDATA/npm/node_modules/@opencode/cli/bin/` and deliberately rejects `.cmd` shims because they cannot be spawned directly.

When starting a run, the adapter:

1. Resolves the executable.
2. Launches the process with argument `acp`.
3. Sets `cwd` to the caller’s workspace root.
4. Passes an empty environment object to the child process.
5. Sends `initialize`.
6. Creates either a new session or loads a previous one.
7. Optionally sets the selected model through `session/set_config_option`.
8. Pushes `session_started`.
9. Starts consuming notifications.
10. Sends the initial prompt.

If any step fails after launch, the adapter closes the ACP client and stops the process before returning an outcome.

```mermaid
flowchart TD
  Start(["Start Run"]) --> Resolve["Resolve OpenCode Executable"]
  Resolve --> Found{"Executable Found?"}
  Found -->|No| NotFound["Return not_available"]
  Found -->|Yes| Launch["Launch Child Process with 'acp'"]
  Launch --> Initialize["Send initialize"]
  Initialize --> SessionChoice{"Resume Requested?"}
  SessionChoice -->|Yes| Load["session/load(previous sessionId)"]
  SessionChoice -->|No| New["session/new"]
  Load --> SetModel["Set model if provided"]
  New --> SetModel
  SetModel --> CreateRun["Create run state and event queue"]
  CreateRun --> EmitStarted["Emit session_started"]
  EmitStarted --> Prompt["Send initial session/prompt"]
  Prompt --> Done(["Return AgentRun"])
```

**Diagram sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

#### Configuration Inputs
The adapter accepts these options:

| Option | Type | Purpose |
|---|---|---|
| `platform` | String | Overrides detection platform; defaults to `linux`. |
| `env` | Record | Supplies environment used by executable resolution. |
| `executablePath` | String | Forces a specific OpenCode executable path. |
| `fileExists` | Function | Allows tests or custom filesystem checks. |
| `process` | `AgentProcessPort` | Provides process launching for the adapter. |
| `now` | Function | Injects timestamps for deterministic testing. |
| `cancelTimeoutMs` | Number | Overrides the five-second cancellation acknowledgment deadline. |

For production usage, callers typically supply `workspaceRoot`, `instructions`, and a process launcher. They do not pass secrets through `env`; authentication is external to this adapter.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)

### Authentication Flow
Authentication is not performed by the adapter. The compatibility probe shows that OpenCode’s `initialize` response includes `authMethods` whose name describes an interactive login command. There is no API-key method in the handshake, so credential establishment belongs to the provider’s own login flow.

The adapter therefore starts sessions without injecting tokens. A successful `session/new` or `session/load` indicates that the underlying OpenCode environment is ready to accept prompts. If authentication is required, the user must complete it before running the adapter.

```mermaid
flowchart TD
  User["User"] --> Login["Run OpenCode interactive login"]
  Login --> State["Credentials stored by OpenCode"]
  State --> AdapterStart["Adapter starts OpenCode via ACP"]
  AdapterStart --> Initialize["ACP initialize"]
  Initialize --> Session["session/new or session/load"]
  Session --> Ready["Adapter can send prompts"]
```

**Diagram sources**
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

### Message Formatting
The adapter formats messages according to ACP:

| Operation | Direction | Format |
|---|---|---|
| `initialize` | Client → Provider | JSON-RPC 2.0 request with protocol version and client capabilities. |
| `session/new` | Client → Provider | JSON-RPC 2.0 request with `cwd` and empty `mcpServers`. |
| `session/load` | Client → Provider | JSON-RPC 2.0 request with previous `sessionId`, `cwd`, and empty `mcpServers`. |
| `session/prompt` | Client → Provider | JSON-RPC 2.0 request containing a text prompt array. |
| `session/set_config_option` | Client → Provider | JSON-RPC 2.0 request setting the selected model. |
| `session/cancel` | Client → Provider | JSON-RPC 2.0 notification with no request ID. |
| `session/update` | Provider → Client | JSON-RPC 2.0 notification carrying update metadata. |
| `session/prompt` result | Provider → Client | JSON-RPC 2.0 response containing `stopReason`. |

The ACP client serializes each frame as one JSON value per line. It parses responses by correlating numeric request IDs and routes methods without IDs into the notification queue.

Important formatting constraints:

- The adapter passes `cwd` but never forwards sensitive environment variables.
- The adapter passes `mcpServers: []` when creating or loading sessions.
- The adapter sends prompts as arrays of text objects.
- Cancellation is a notification, not a request.

**Section sources**
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)

### Streaming Response Handling
Provider updates arrive as `session/update` notifications. The adapter extracts the update payload and ignores two kinds of provider transcript data:

- `agent_thought_chunk`: treated as private reasoning.
- `user_message_chunk`: treated as private replay content.

Other update kinds are mapped to normalized platform events:

| Provider Update Kind | Normalized Event | State |
|---|---|---|
| `available_commands_update` | `status_changed` | `running` |
| `tool_call_update` | `status_changed` | `running` |
| `usage_update` | `status_changed` | `running` |
| `tool_call` | `progress_summary` | `running` |
| `agent_message_chunk` | `progress_summary` | `running` |
| Any update with valid `locations` | `files_changed` | `running` |

File paths are validated against repository-relative path rules. Invalid or absolute paths are dropped, and duplicate paths within one update are deduplicated.

The event queue is an async iterable. Producers push events immediately; consumers iterate them until the queue is closed when the run reaches a terminal state or disconnects.

```mermaid
flowchart TD
  Notification["session/update notification"] --> Extract["Extract update payload"]
  Extract --> Transcript{"Is thought or user message chunk?"}
  Transcript -->|Yes| Drop["Drop — private provider content"]
  Transcript -->|No| HasPaths{"Has valid locations?"}
  HasPaths -->|Yes| FilesChanged["Emit files_changed with validated paths"]
  HasPaths -->|No| Kind{"Update kind"}
  Kind --> Status["Emit status_changed"]
  Kind --> Progress["Emit progress_summary"]
  Kind --> Unknown["Ignore unknown update kind"]
```

**Diagram sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

### Session Resume
Resume support lets a later run attach to a provider session created by an earlier run. The adapter stores the previous run’s state while it is alive. When resume is requested:

1. It looks up the original run by `fromRunId`.
2. It sends `session/load` with the provider’s internal `sessionId`.
3. It accepts either a new session identifier returned by the provider or the original one.
4. It emits `session_started` for the resumed run.
5. It does not expose the provider’s internal session ID to the consumer.

The live compatibility probe verifies that resuming replays prior session data through notifications, while the adapter filters out private content before emitting normalized events.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)

### Cancellation and Termination
Cancellation is the most complex lifecycle path because it combines protocol semantics with process safety.

```mermaid
flowchart TD
  StopCall["stop() called"] --> CancelNotify["Send session/cancel notification"]
  CancelNotify --> WaitAck["Wait for settled run state"]
  WaitAck --> Cancelled{"Ended as cancelled?"}
  Cancelled -->|Yes| Graceful["Return graceful=true"]
  Cancelled -->|No| Timeout{"Deadline reached?"}
  Timeout -->|Yes| Kill["Terminate child process"]
  Timeout -->|No| WaitAck
  Kill --> FinalState{"Did run already fail?"}
  FinalState -->|Yes| Failed["Return failed, graceful=false"]
  FinalState -->|No| Terminated["Return cancelled, graceful=false"]
```

**Diagram sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

Behavioral rules:

- Cancellation is attempted first.
- The adapter waits up to five seconds by default for the pending `session/prompt` to settle with `stopReason: "cancelled"`.
- If the provider acknowledges cancellation, the adapter returns `graceful: true`.
- If the write fails, the timeout fires, or the provider remains silent, the adapter terminates the child process.
- A run that fails while cancellation is in flight keeps its failed state rather than being relabeled cancelled.
- Once a run is terminal, subsequent calls return `already_finished`.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)

### Error Handling Patterns
The adapter distinguishes between ordinary operational failures and fatal transport failures:

| Situation | Behavior |
|---|---|
| Executable not found | `detect` returns unavailable; `start` returns `not_available`. |
| Unsupported capability sent | `send` returns `unsupported_capability`. |
| Unknown run ID | Operations return `unknown_run`. |
| Already finished run | Operations return `already_finished`. |
| ACP transport disconnects | Pending requests reject; the run ends as `failed` and emits `session_error`. |
| Generic ACP request error | The run ends as `failed` and emits `session_error`. |
| Cancellation write fails | The run ends as `failed` and the process is terminated. |
| Cancellation times out | The process is terminated; result is `cancelled` with `graceful: false`. |
| Provider rejects cancel with failure | The run keeps `failed` and `graceful: false`. |

Disconnect detection uses a specific transport error string produced by the ACP client. This prevents ordinary request errors from being misclassified as a lost connection.

**Section sources**
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)

### Initialization Example
A typical initialization supplies:

- A process launcher capable of spawning a child process and exposing stdout, stdin, and `writeLine`.
- Platform information.
- An executable path or `PATH` discovery.
- A timestamp function for deterministic tests.
- Optional cancellation timeout.

In production, callers should:

- Validate `workspaceRoot` before calling `start`.
- Ensure OpenCode authentication is completed externally.
- Wrap `start`, `send`, and `stop` in application-level retries where appropriate.
- Consume the event stream promptly to avoid unbounded buffering.

The test suite demonstrates a minimal adapter construction and validates launch arguments, event filtering, resume behavior, cancellation timing, and loss-of-connection behavior.

**Section sources**
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

## Dependency Analysis
The adapter depends on three lower-level modules:

```mermaid
graph LR
  Opencode["opencode.ts"] --> Acp["acp.ts"]
  Opencode --> AdapterInterface["adapter.ts"]
  Acp --> Process["process.ts"]
  Index["index.ts"] --> Opencode
```

**Diagram sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts](file://packages/agent-core/src/index.ts)

Coupling characteristics:

- The adapter owns the high-level protocol workflow: detect, initialize, create or load sessions, set model configuration, prompt, cancel, and terminate.
- The ACP client owns framing, JSON parsing, request correlation, and notification delivery.
- The process abstraction owns child-process I/O primitives.
- The adapter depends on the adapter interface contract but does not depend on application-specific UI or persistence code.

There are no circular imports among these modules. External dependencies are limited to Node.js built-ins such as `fs` and `path`, and the shared contracts package types imported at the adapter boundary.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [process.ts](file://packages/agent-core/src/process.ts)

## Performance Considerations
Several implementation choices favor low overhead and predictable resource cleanup:

1. **One child process per adapter invocation.** The adapter launches the OpenCode CLI once per run context and reuses the same ACP session across prompts.
2. **Async event queue with O(1) push and O(1) next.** Events are buffered in an array and served through an async iterator. Consumers should drain the iterator promptly.
3. **Notification queue decouples reading from processing.** The ACP reader reads lines continuously while the adapter processes updates asynchronously.
4. **Cancellation timer is unref’ed.** The deadline does not keep the Node.js event loop alive, preventing leaked timers from blocking process exit.
5. **Provider secrets are filtered.** Thought chunks, user message chunks, and raw tool input are dropped before events reach consumers.
6. **Empty environment passed to child process.** This avoids leaking host environment variables into the provider process.

Production recommendations:

- Set `cancelTimeoutMs` based on expected provider responsiveness. Five seconds is a safe default, but long-running prompts may need tuning.
- Monitor event queue backlog. If consumers fall behind, consider applying backpressure at the application level.
- Log adapter lifecycle events without logging prompt content, provider transcripts, or session identifiers.
- Prefer deterministic `now()` in automated tests to stabilize timestamps.
- Avoid restarting the adapter unnecessarily; reuse it for multiple runs when the process lifecycle permits.
- Treat `localOnly: true` carefully. The agent process is local, but hosted model prompts may leave the machine.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### OpenCode Is Not Detected
**Symptoms:**
- `detect` returns unavailable.
- `start` returns `not_available`.

**Likely Causes:**
- The executable is missing from `PATH`.
- On Windows, only the `.cmd` shim was found.
- A custom `fileExists` mock did not return true.
- `executablePath` points to a nonexistent file.

**Actions:**
- Install OpenCode so `opencode` is reachable.
- On Windows, ensure the real `.exe` is available under the expected `APPDATA/npm/node_modules/@opencode/cli/bin/` location.
- Use `executablePath` to point directly at the real binary during development or deployment.
- Verify `fileExists` in tests.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)

### Authentication Fails Before Prompts Work
**Symptoms:**
- The adapter starts successfully, but prompts are rejected by the provider.
- The provider expects login state.

**Likely Cause:**
- Credentials were not established through OpenCode’s interactive login flow.

**Actions:**
- Complete `opencode auth login` before starting the adapter.
- Do not try to inject API keys through the adapter; there is no ACP token exchange.
- Confirm the environment used by OpenCode has the expected logged-in state.

**Section sources**
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)

### Cancellation Does Not Finish Quickly
**Symptoms:**
- `stop()` takes longer than expected.
- The final result is `cancelled` with `graceful: false`.

**Likely Causes:**
- The provider ignored `session/cancel`.
- The provider stopped reading stdin.
- The cancellation deadline expired.

**Actions:**
- Increase `cancelTimeoutMs` if the provider needs more time to settle.
- Inspect whether the OpenCode CLI responds to cancellation in your configuration.
- Check logs around the ACP notification and the pending prompt settlement.
- Expect the adapter to terminate the process after the deadline.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.test.ts](file://packages/agent-core/test/opencode.test.ts)

### Lost Connection Emits Failure Instead of Auto-Recovery
**Symptoms:**
- The event stream ends with `session_error`.
- The run state becomes `failed`.

**Likely Cause:**
- ACP transport detected a disconnect or read failure.

**Actions:**
- Treat this as a transient failure if your application supports retrying or reconnecting.
- Be aware that the current adapter does not automatically reconnect; it reports a lost connection as a failure.
- Restart the adapter or run if recovery requires a fresh session.

**Section sources**
- [acp.ts](file://packages/agent-core/src/acp.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)

### Unexpected File Changes Appear in Events
**Symptoms:**
- `files_changed` events contain unexpected paths.

**Likely Cause:**
- Provider update contained `locations`, some of which passed validation.

**Actions:**
- Inspect provider update metadata.
- Remember that absolute paths and invalid repository-relative paths are filtered out.
- Deduplication applies per update, not globally.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)

### MCP Configuration in the Root Config File
The repository root contains an OpenCode configuration file declaring MCP servers. This is separate from the adapter’s ACP transport configuration. The adapter itself always passes an empty MCP server list when creating or loading sessions, so MCP server definitions in the project’s OpenCode config are not injected into the adapter’s ACP session requests.

**Section sources**
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [opencode.json](file://opencode.json)

## Conclusion
The OpenCode adapter is a focused, capability-aware bridge between the platform’s agent contract and the OpenCode CLI over ACP. It handles executable discovery, provider session management, structured streaming, privacy-preserving event normalization, and robust cancellation.

Its main strengths are clear separation of concerns, explicit capability declarations, strict filtering of provider transcript data, and bounded lifecycle control. Its limitations include no built-in authentication, no automatic reconnect, and no approval workflow. For production usage, operators should configure external authentication, tune cancellation timing, monitor event consumption, and treat lost connections as recoverable failures at the application layer.