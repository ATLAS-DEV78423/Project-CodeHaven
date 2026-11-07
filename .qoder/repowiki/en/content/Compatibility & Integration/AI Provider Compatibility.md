# AI Provider Compatibility

<cite>
**Referenced Files in This Document**
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [claude.ts](file://packages/agent-core/src/claude.ts)
- [codex.ts](file://packages/agent-core/src/codex.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [claude-code.md](file://docs/compatibility/claude-code.md)
- [codex-cli.md](file://docs/compatibility/codex-cli.md)
- [opencode-acp.md](file://docs/compatibility/opencode-acp.md)
- [process-registry.ts](file://apps/local-agent-bridge/src/process-registry.ts)
- [agent-process.ts](file://apps/local-agent-bridge/src/agent-process.ts)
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
This document explains how CodeHaven integrates three local agent providers: Claude Code, Codex CLI, and OpenCode ACP. It focuses on the pluggable adapter contract that makes them interchangeable, their supported capabilities, configuration requirements, authentication behavior, capability discovery, error handling, version compatibility, known limitations, and performance characteristics.

The adapter contract is intentionally thin: each provider declares what it can actually do through a capability manifest, rather than pretending every provider supports every feature. The bridge owns process lifecycle and environment isolation; adapters translate provider-specific protocols into a normalized event stream.

## Project Structure
The relevant code is split across three layers:

- `packages/agent-core`: the adapter contract, shared utilities, and three provider implementations.
- `apps/local-agent-bridge`: the process registry and port used to launch providers safely with an explicit environment allowlist.
- `docs/compatibility`: documented-only or observed compatibility matrices for each provider.
- `packages/contracts`: the shared schema for capabilities, states, events, and provider identifiers.

```mermaid
graph TB
  subgraph "Agent Core"
    AC["adapter.ts"]
    CL["claude.ts"]
    CD["codex.ts"]
    OC["opencode.ts"]
    PR["process.ts"]
    IDX["index.ts"]
    CAP["packages/contracts/src/capabilities.ts"]
  end

  subgraph "Local Agent Bridge"
    REG["process-registry.ts"]
    PORT["agent-process.ts"]
  end

  IDX --> AC
  IDX --> CL
  IDX --> CD
  IDX --> OC
  CL --> AC
  CD --> AC
  OC --> AC
  CL --> PR
  CD --> PR
  OC --> PR
  CL --> CAP
  CD --> CAP
  OC --> CAP
  PORT --> REG
```

**Diagram sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)

**Section sources**
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

## Core Components
The system revolves around one core abstraction: the `AgentAdapter`. Every provider implements the same six-method interface, but its actual abilities are declared by the capability manifest returned from `capabilities()`.

### Adapter Contract
| Member | Purpose |
|---|---|
| `providerId` | Stable identifier such as `opencode`, `codex`, or `claude-code`. |
| `detect()` | Checks whether the provider binary exists and, when possible, returns its version. |
| `capabilities()` | Returns the provider capability manifest, including `detectedAt`. |
| `start(input)` | Starts one lane run with rendered instructions, optional model, and optional resume handle. |
| `send(input)` | Sends text or approval messages while a run is active. |
| `stop(input)` | Stops a running run and reports whether it was graceful. |
| `events(run)` | Emits normalized events over the run’s lifetime. |

The contract also defines:

- `AgentRefusalReason`: `not_available`, `unsupported_capability`, `unknown_run`, `already_finished`, `invalid_input`.
- `REQUIRED_CAPABILITY`: maps optional inputs (`model`, `resume`, `approval`) to the capability flag required to accept them.
- `COARSE_EVENT_TYPES`: only `session_started`, `session_finished`, and `session_error` are allowed when `structuredEvents` is false.
- `eventAllowedBy`: rejects events not permitted by the current manifest.

```mermaid
classDiagram
  class AgentAdapter {
    +string providerId
    +detect() Promise~AgentDetection~
    +capabilities() Promise~AgentCapabilityManifest~
    +start(input) Promise~AgentOutcome~AgentRun~~
    +send(input) Promise~AgentOutcome~void~~
    +stop(input) Promise~AgentOutcome~AgentStopResult~~
    +events(run) AsyncIterable~AgentEvent~
  }

  class AgentDetection {
    +boolean available
    +string version
  }

  class AgentStartInput {
    +string laneId
    +string workspaceRoot
    +string instructions
    +string model
    +{fromRunId} resume
  }

  class AgentMessage {
    <<union>>
    +kind="text"
    +kind="approval"
  }

  class AgentCapabilities {
    +boolean structuredEvents
    +boolean approvals
    +boolean cancellation
    +boolean resume
    +boolean hooks
    +boolean modelSelection
    +boolean transcriptExport
    +boolean localOnly
    +boolean memoryContext
    +boolean structuredMemoryProposals
  }

  AgentAdapter --> AgentDetection : "returns"
  AgentAdapter --> AgentStartInput : "consumes"
  AgentAdapter --> AgentMessage : "consumes"
  AgentAdapter --> AgentCapabilities : "declares via manifest"
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Process Port
Adapters never spawn processes directly. They ask a bridge-owned `AgentProcessPort` to launch a child with an explicit `executable`, `args`, `cwd`, and `env`. The bridge’s `ProcessRegistry` enforces:

- No shell invocation.
- Explicit `env`; the default is empty so credentials are not inherited.
- Line-oriented stdout/stdin for interactive adapters.
- An `endInput` method to close stdin when the provider does not need more input.
- Graceful termination followed by forced kill after a timeout.

```mermaid
sequenceDiagram
  participant Adapter as "Provider Adapter"
  participant Port as "AgentProcessPort"
  participant Registry as "ProcessRegistry"
  participant Child as "Child Process"

  Adapter->>Port: "launch({ executable, args, cwd, env })"
  Port->>Registry: "launchInteractive(...)"
  Registry->>Child: "spawn(executable, args, { shell:false, env })"
  Child-->>Registry: "stdout/stdin pipes"
  Registry-->>Port: "InteractiveProcess"
  Port-->>Adapter: "AgentProcess"
```

**Diagram sources**
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)

## Architecture Overview
Each provider adapter follows the same lifecycle:

1. **Detect**: resolve the executable and optionally probe its version.
2. **Capabilities**: return a manifest declaring exactly which features are supported.
3. **Start**: launch the provider, initialize the session or command, emit `session_started`, and begin reading events.
4. **Send**: route user input or approval decisions if the manifest allows it.
5. **Stop**: cancel or terminate the run and report `graceful`.
6. **Events**: normalize provider output into a single `AgentEvent` stream.

```mermaid
flowchart TD
  Start([Caller calls start]) --> Detect["Resolve executable<br/>and detect version"]
  Detect --> Manifest["Return capability manifest"]
  Manifest --> Launch["Launch provider process"]
  Launch --> Initialize["Initialize session or command"]
  Initialize --> Events["Read provider output"]
  Events --> Normalized["Normalize to AgentEvent"]
  Normalized --> Send{"send() called?"}
  Send -->|Yes and allowed| Deliver["Deliver text or approval"]
  Send -->|No or denied| Continue["Continue reading events"]
  Deliver --> Continue
  Continue --> Stop{"stop() called?"}
  Stop -->|Graceful| Cancel["Cancel request accepted"]
  Stop -->|Not graceful| Terminate["SIGTERM then SIGKILL"]
  Cancel --> Finish(["session_finished"])
  Terminate --> Finish
  Events --> EndOfStream["Provider ends without clean finish"]
  EndOfStream --> Error(["session_error, no session_finished"])
```

**Diagram sources**
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

## Detailed Component Analysis

### Claude Code Adapter
Claude Code is integrated through its non-interactive `--print` mode. The adapter launches `claude --print --output-format stream-json --verbose` and reads newline-delimited JSON envelopes.

#### Supported Features
| Capability | Value | Basis |
|---|---:|---|
| `structuredEvents` | true | `stream-json` produces documented envelope types. |
| `approvals` | false | `-p` cannot approve tool calls; permission prompts fall back to denial. |
| `cancellation` | true | Process termination is supported, but not agreed by the provider; always `graceful: false`. |
| `resume` | true | `--resume <session-id>` is supported using the `system/init` session id. |
| `hooks` | false | No hook surface is wired. |
| `modelSelection` | true | `--model` is documented. |
| `transcriptExport` | false | Transcripts are stored locally; no export API is exposed. |
| `localOnly` | true with caveat | The process runs locally, but the model is hosted. |
| `memoryContext` | false | Memory context is rendered into instructions, not passed through the interface. |
| `structuredMemoryProposals` | false | Not part of the interface. |

#### Authentication and Environment
- Credentials come from Claude Code’s own state (for example, `~/.claude` and the system keychain).
- The adapter passes an empty environment by default. If credential lookup fails because of missing variables such as `HOME`, the fix is to add entries to the bridge’s closed allowlist, not merge the parent environment.
- Permission mode is set to `acceptEdits`; this is not a full bypass, and unapproved actions are denied.

#### Event Mapping Highlights
- `system/init` stores the provider session id.
- `assistant` tool-use blocks produce file-change paths for `Edit`, `Write`, and `NotebookEdit`.
- `permission_denied` becomes a status change with a fixed detail.
- Only a successful `result` envelope finishes the run cleanly.
- A stream ending without `result` is treated as a crash: `session_error` and no `session_finished`.

#### Version Compatibility
- Probed against Claude Code `2.1.309`.
- The adapter parses a semver-like token from `claude --version`.
- Some claims in the documentation matrix are documented-only until a live probe is run.

```mermaid
flowchart TD
  ReadLine["Read next JSON line"] --> Envelope{"type == 'system' ?"}
  Envelope -->|init| StoreSession["Store session_id"]
  Envelope -->|permission_denied| StatusDenied["status_changed('a tool call was denied')"]
  Envelope -->|assistant| ToolUse["Extract changedPaths from Write/Edit/NotebookEdit"]
  Envelope -->|result| Finish{"subtype == success and not error?"}
  Envelope -->|other| Ignore["Ignore undocumented envelope"]
  Finish -->|Yes| Completed["session_finished(completed)"]
  Finish -->|No| Failed["session_error then session_finished(failed)"]
  StreamEnd["Stdout ends without result"] --> Crash["session_error, no session_finished"]
```

**Diagram sources**
- [claude.ts:201-400](file://packages/agent-core/src/claude.ts#L201-L400)
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)

#### Setup and Configuration
- Ensure `claude` is discoverable on `PATH` or configure `CODEHAVEN_CLAUDE_EXECUTABLE` for live probes.
- Confirm Claude Code is signed in and reachable.
- For credential issues under a restricted environment, extend the bridge allowlist with variables needed by Claude Code’s own credential store.

#### Known Limitations
- No approval round trip.
- No mid-run streaming input through `--input-format stream-json`.
- Closing stdin avoids a documented three-second wait, but the claim that credentials work with `env: {}` is explicitly unobserved.
- `localOnly` is honest about the process location, not about repository content leaving the machine.

**Section sources**
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [claude.ts:201-400](file://packages/agent-core/src/claude.ts#L201-L400)
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)

### Codex CLI Adapter
Codex CLI is integrated through `codex exec --json`, which emits a JSON Lines stream of provider-defined events.

#### Supported Features
| Capability | Value | Basis |
|---|---:|---|
| `structuredEvents` | true | `exec --json` documents JSONL and eight `ThreadEvent` variants. |
| `approvals` | false | Non-interactive mode has no approval prompt. |
| `cancellation` | true | Cancellation is process termination; always `graceful: false`. |
| `resume` | true | `codex exec resume <SESSION_ID>` is documented. |
| `hooks` | false | No hook events are wired. |
| `modelSelection` | true | `-m/--model` is documented on both `exec` and `exec resume`. |
| `transcriptExport` | false | No transcript export flag exists. |
| `localOnly` | true with caveat | The process runs locally; the model may be hosted. |
| `memoryContext` | false | No memory package channel. |
| `structuredMemoryProposals` | false | `--output-schema` shapes final output, not a memory-write API. |

#### Authentication and Environment
- The adapter uses `workspace-write` sandbox mode as the least privilege that permits code changes.
- The adapter does not inherit the bridge’s environment; callers should declare secrets such as `CODEX_API_KEY` explicitly if the provider requires them.
- There is no approval prompt, so the sandbox is the primary safety boundary.

#### Event Mapping Highlights
- `thread.started` stores the internal thread id for resume.
- `turn.started` → `status_changed(running)`.
- File-change items become `files_changed` with defensively normalized paths.
- `turn.completed` alone does not finish the run; completion requires both the event and exit code `0`.
- `turn.failed` or top-level `error` → `session_error` with no `session_finished`.

```mermaid
flowchart TD
  Event["JSONL event"] --> Type{"event.type"}
  Type -->|thread.started| SaveId["Save thread_id"]
  Type -->|turn.started| Running["status_changed(running)"]
  Type -->|item.*| ItemKind{"item.type"}
  ItemKind -->|file_change| Changed["files_changed(normalized paths)"]
  ItemKind -->|agent_message| Progress["progress_summary(running)"]
  ItemKind -->|reasoning| Drop["Drop transcript"]
  Type -->|turn.completed| MarkDone["Mark turn completed"]
  Type -->|turn.failed| Fail["session_error(failed)"]
  Type -->|error| Fail
  Exit["Process exit"] --> Clean{"exitCode == 0 and turn.completed?"}
  Clean -->|Yes| Complete["session_finished(completed)"]
  Clean -->|No| Crash["session_error, no session_finished"]
```

**Diagram sources**
- [codex.ts:201-400](file://packages/agent-core/src/codex.ts#L201-L400)
- [codex-cli.md:1-200](file://docs/compatibility/codex-cli.md#L1-L200)

#### Setup and Configuration
- Install `codex-cli` so `codex` resolves on `PATH`.
- Configure the provider’s credentials according to its own installation mechanism.
- Use `workspace-write` sandbox semantics; avoid assuming full filesystem access.
- Close stdin immediately after launch to avoid the documented hang when a prompt is already provided as an argument.

#### Known Limitations
- No in-run cancel request; cancellation is termination.
- File-change path base is defensive: absolute, repo-relative, and `file://` forms are accepted, but the exact emitted form should be verified by a live run.
- No transcript export.
- No approval prompt.

**Section sources**
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [codex.ts:201-400](file://packages/agent-core/src/codex.ts#L201-L400)
- [codex-cli.md:1-200](file://docs/compatibility/codex-cli.md#L1-L200)

### OpenCode ACP Adapter
OpenCode is integrated through its ACP protocol over stdio, using JSON-RPC 2.0 frames.

#### Supported Features
| Capability | Value | Basis |
|---|---:|---|
| `structuredEvents` | true | Observed `session/update` kinds include tool calls, usage updates, and message chunks. |
| `approvals` | false | Default configuration did not send `session/request_permission`. |
| `cancellation` | true | `session/cancel` settles the pending prompt with `stopReason: "cancelled"`; graceful when acknowledged within the deadline. |
| `resume` | true | `session/load` replays a prior session in another process. |
| `hooks` | false | No hook surface appears in the handshake. |
| `modelSelection` | true | `configOptions` carries a `model` select. |
| `transcriptExport` | false | Session replay is not export. |
| `localOnly` | true with caveat | The agent process is local, but hosted models receive the prompt. |
| `memoryContext` | false | No memory package channel. |
| `structuredMemoryProposals` | false | Not present. |

#### Authentication and Environment
- The ACP handshake exposes `authMethods` listing an interactive login flow, not an API-key field.
- Credentials therefore live in OpenCode’s own state, created by running the provider’s login command.
- The adapter does not pass secrets through the environment, keeping the bridge’s closed allowlist viable.

#### Event Mapping Highlights
- `initialize` returns agent info and capabilities.
- `session/new` starts a run; `session/load` resumes it.
- `session/update` notifications are deduplicated and mapped to progress, status, and file-change events.
- `agent_thought_chunk` is dropped because it contains provider transcript text.
- `session/cancel` settles the prompt; if acknowledgment times out, the adapter terminates the process and reports `graceful: false`.

```mermaid
sequenceDiagram
  participant Caller as "Lane Controller"
  participant Adapter as "OpenCode Adapter"
  participant Client as "ACP Client"
  participant Server as "OpenCode ACP Server"

  Caller->>Adapter: "start({ workspaceRoot, instructions })"
  Adapter->>Client: "initialize"
  Client->>Server: "initialize"
  Server-->>Client: "agentInfo, authMethods, capabilities"
  Client-->>Adapter: "initialize result"
  Adapter->>Client: "session/new"
  Client->>Server: "session/new"
  Server-->>Client: "sessionId, configOptions"
  Client-->>Adapter: "sessionId"
  Adapter->>Client: "session/prompt"
  loop Updates
    Server-->>Client: "session/update"
    Client-->>Adapter: "notification"
    Adapter->>Adapter: "normalize to AgentEvent"
  end
  Caller->>Adapter: "stop()"
  Adapter->>Client: "session/cancel"
  Client->>Server: "session/cancel"
  Server-->>Client: "settles with stopReason"
  Client-->>Adapter: "cancelled or failed"
  Adapter-->>Caller: "graceful or terminated"
```

**Diagram sources**
- [opencode.ts:201-400](file://packages/agent-core/src/opencode.ts#L201-L400)
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)

#### Setup and Configuration
- Resolve the real OpenCode executable; the npm shim cannot be spawned directly on Windows.
- Run the provider’s interactive login once to create credentials.
- Model selection is configured through `session/set_config_option` using the `model` config id returned in `configOptions`.

#### Known Limitations
- Disconnect recovery is not exercised; a lost connection is reported as failure.
- Approval support depends on provider configuration; the default probe shows no approval request.
- `localOnly` describes the agent process location, not network privacy guarantees.

**Section sources**
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [opencode.ts:201-400](file://packages/agent-core/src/opencode.ts#L201-L400)
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)

### Capability Discovery Mechanism
Discovery happens per provider through `detect()`:

| Provider | Detection Behavior |
|---|---|
| Claude Code | Resolves `claude` or `claude.exe`, runs `--version`, waits up to five seconds for the first non-blank line, and parses a semver-like token. |
| Codex CLI | Resolves `codex` or `codex.exe`, runs `--version`, and accepts only output matching the expected prefix pattern. |
| OpenCode ACP | Resolves the real executable, skipping `.cmd` shims; version is later extracted from `initialize` agent info. |

All detection runs through the bridge’s process port with an explicit empty environment, so the executable must find itself through `PATH` or an explicit path.

```mermaid
flowchart TD
  Entry["detect()"] --> Resolve["Resolve executable"]
  Resolve --> Found{"Found?"}
  Found -->|No| Unavailable["{ available: false }"]
  Found -->|Yes| Probe["Run version probe"]
  Probe --> Parse["Parse provider-specific version"]
  Parse --> Success["{ available: true[, version] }"]
```

**Diagram sources**
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

**Section sources**
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

### Rate Limiting and Throughput Characteristics
Rate limiting is not implemented inside these adapters. Each adapter:

- Buffers normalized events in a pull-oriented queue so a fast provider does not block the caller.
- Reads provider output asynchronously and pushes events into the queue.
- Treats rate-limit errors from the provider as ordinary provider data unless the provider’s protocol explicitly marks the run as failed.

Operational implications:

- Claude Code: each run is a single-message invocation; long-running sessions rely on resume, not streaming input.
- Codex CLI: one `exec` run emits a bounded JSONL stream; there is no in-run messaging.
- OpenCode ACP: uses a persistent ACP session over stdio and can cancel mid-run.

If upstream providers enforce quotas, the calling layer should implement retries, backoff, and concurrency limits around adapter calls.

[No sources needed since this section provides general guidance based on adapter behavior described above]

### Error Handling Patterns
The adapters follow consistent rules:

| Situation | Behavior |
|---|---|
| Provider not found | `detect()` returns unavailable; `start()` returns `not_available`. |
| Input denied by manifest | `send()` or `start()` returns `unsupported_capability`. |
| Resume from unknown run | Returns `unknown_run`. |
| Provider emits failure | `session_error(failed)` is emitted. |
| Stream ends without clean finish | `session_error` and **no** `session_finished`. |
| Graceful cancel accepted | `session_finished(cancelled)` with `graceful: true`. |
| Cancel times out or process killed | `session_finished(cancelled)` with `graceful: false`, or `failed` depending on timing. |
| Provider transcript text | Never copied into `detail`; `detail` is a short status line. |
| File paths | Only repository-relative paths accepted by the contract schema are emitted, capped at 200. |

```mermaid
flowchart TD
  Error["Provider error or unexpected end"] --> State{"Clean finish reached?"}
  State -->|Yes| Finish["session_finished(state)"]
  State -->|No| ErrorEvent["session_error(failed)"]
  ErrorEvent --> Finished{"Also finished?"}
  Finished -->|No| Dead["No session_finished"]
  Finished -->|Yes| Done(["Lifecycle complete"])
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [claude.ts:201-400](file://packages/agent-core/src/claude.ts#L201-L400)
- [codex.ts:201-400](file://packages/agent-core/src/codex.ts#L201-L400)
- [opencode.ts:201-400](file://packages/agent-core/src/opencode.ts#L201-L400)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [claude.ts:201-400](file://packages/agent-core/src/claude.ts#L201-L400)
- [codex.ts:201-400](file://packages/agent-core/src/codex.ts#L201-L400)
- [opencode.ts:201-400](file://packages/agent-core/src/opencode.ts#L201-L400)

### Custom Provider Adapter Development
To add a new provider using `@codehaven/agent-core`:

1. **Create a new adapter module.** Export `create*Adapter(options)` returning an object implementing `AgentAdapter`.
2. **Resolve the executable.** Follow the existing pattern: skip `.cmd`/`.bat` shims, prefer an explicit path, otherwise search `PATH`.
3. **Implement `detect()`**. Launch the provider’s version probe through `options.process.launch` with an explicit environment.
4. **Implement `capabilities()`**. Return a manifest whose flags match only what the provider’s protocol can actually express.
5. **Implement `start()`**. Launch the process, initialize the session, emit `session_started`, and begin consuming events.
6. **Implement `send()`**. Refuse unsupported messages with `unsupported_capability`; only deliver approved input types.
7. **Implement `stop()`**. Prefer protocol cancellation when available; otherwise terminate through the process port and set `graceful` accordingly.
8. **Implement `events()`**. Push normalized events into a queue and close it when the provider exits.
9. **Normalize file paths**. Use the shared `repoRelativePathSchema` and cap results at 200.
10. **Avoid forwarding transcripts**. Put only status lines in `detail`.

The fake provider in the package demonstrates scripted control and conformance testing. New adapters should be tested against:

- A successful run.
- A failed run.
- A cancelled run.
- A resumed run where applicable.
- Unsupported capability refusals.
- Unknown run handles.
- Missing executables.

```mermaid
flowchart TD
  NewAdapter["New adapter module"] --> Contract["Implement AgentAdapter"]
  Contract --> Executable["resolveExecutable()"]
  Contract --> Detect["detect()"]
  Contract --> Capabilities["capabilities()"]
  Contract --> Start["start()"]
  Contract --> Send["send()"]
  Contract --> Stop["stop()"]
  Contract --> Events["events()"]
  Events --> Normalize["Normalize paths and events"]
  Normalize --> Test["Conformance tests"]
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

## Dependency Analysis
The adapters depend on:

- The shared `AgentAdapter` contract and refusal types.
- Shared schemas for capabilities, states, events, and repository-relative paths.
- The bridge’s `AgentProcessPort` for process lifecycle.
- Provider-specific transport logic:
  - Claude Code: NDJSON envelopes from `claude --print`.
  - Codex CLI: JSONL events from `codex exec --json`.
  - OpenCode ACP: JSON-RPC over stdio.

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Types["Capabilities, States, Events"]
  Types --> Claude["claude.ts"]
  Types --> Codex["codex.ts"]
  Types --> OpenCode["opencode.ts"]
  ProcessPort["process.ts"] --> Claude
  ProcessPort --> Codex
  ProcessPort --> OpenCode
  Index["index.ts"] --> Claude
  Index --> Codex
  Index --> OpenCode
```

**Diagram sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

## Performance Considerations
- **Event buffering:** All adapters use a buffered async iterator so consumers can read at their own pace.
- **Output limits:** Version probes and raw text readers use bounded reads to avoid unbounded memory growth.
- **File-change caps:** At most 200 paths per event.
- **Cancellation timeouts:** OpenCode gives up on graceful cancellation after a configurable deadline and falls back to process termination.
- **Process isolation:** The bridge spawns children without a shell and with an explicit environment, avoiding accidental credential leaks and shell injection.
- **No in-memory transcript copying:** Provider text is deliberately excluded from normalized events.

[No sources needed since this section provides general guidance derived from adapter implementation details already cited]

## Troubleshooting Guide

### Claude Code
| Symptom | Likely Cause | Resolution |
|---|---|---|
| `detect()` says not available | `claude` not found or blocked by platform checks | Verify `PATH` or provide `CODEHAVEN_CLAUDE_EXECUTABLE`. |
| Three-second delay before the prompt runs | Stdin pipe is open and waiting | Ensure the bridge closes stdin after launch. |
| Tool approvals fail | `-p` cannot approve in Manual mode | Use `acceptEdits` and accept automatic denial; do not expect `approvals: true`. |
| Credential lookup fails | Empty environment lacks variables like `HOME` | Add required variables to the bridge allowlist. |
| Stream ends without finish | Provider crashed or exited without a `result` envelope | Inspect provider logs; expect `session_error` with no `session_finished`. |

**Section sources**
- [claude-code.md:1-183](file://docs/compatibility/claude-code.md#L1-L183)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Codex CLI
| Symptom | Likely Cause | Resolution |
|---|---|---|
| `detect()` reports no version | Output does not match the expected pattern | Verify the installed CLI and its `--version` output. |
| Hang before processing | Stdin is kept open while a prompt is already an argument | Call `endInput` immediately after launch. |
| File paths missing | Path is outside workspace, absolute without workspace root, or rejected by schema | Normalize through `repoRelativePathSchema`; verify the provider’s path base with a live run. |
| Run finishes but no completion event | Process exited without `turn.completed` or with a non-zero exit code | Check provider logs; the adapter treats this as failure. |
| No approval prompt | `exec` is non-interactive | Rely on sandbox policy; do not implement client-side approvals. |

**Section sources**
- [codex-cli.md:1-200](file://docs/compatibility/codex-cli.md#L1-L200)
- [codex.ts:201-400](file://packages/agent-core/src/codex.ts#L201-L400)

### OpenCode ACP
| Symptom | Likely Cause | Resolution |
|---|---|---|
| `spawn` fails on Windows | Attempting to start the npm `.cmd` shim | Resolve the real `opencode.exe` under `%APPDATA%/npm/node_modules/@opencode/cli/bin/`. |
| No model picker visible | Model selected through ACP config options | Use `session/set_config_option` with the `model` config id. |
| Cancel not graceful | Acknowledgment did not settle within the deadline | Increase `cancelTimeoutMs` or treat it as termination. |
| Connection lost | Network or server disconnect | Current behavior reports failure; reconnect/restart the session. |
| No permission request | Default configuration does not gate tool calls | Verify provider permissions; do not assume `approvals: true`. |

**Section sources**
- [opencode-acp.md:1-134](file://docs/compatibility/opencode-acp.md#L1-L134)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [opencode.ts:201-400](file://packages/agent-core/src/opencode.ts#L201-L400)

## Conclusion
CodeHaven’s provider compatibility model is built around a strict adapter contract and conservative capability manifests. Claude Code, Codex CLI, and OpenCode ACP all expose different transports, but they share:

- A common `AgentAdapter` interface.
- A bridge-owned process port with explicit environment isolation.
- Normalized events that exclude provider transcripts.
- Defensive path normalization and bounded outputs.
- Clear separation between “the provider finished” and “the process died.”

Supported capabilities are intentionally limited to what each provider’s documented or observed interface supports. When adding a new provider, prioritize honesty in the manifest, precise protocol mapping, safe process isolation, and clear error reporting over pretending to support a feature the provider cannot express.