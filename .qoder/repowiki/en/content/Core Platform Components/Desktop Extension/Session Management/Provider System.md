# Provider System

<cite>
**Referenced Files in This Document**
- [packages/agent-core/src/index.ts](file://packages/agent-core/src/index.ts)
- [packages/agent-core/src/adapter.ts](file://packages/agent-core/src/adapter.ts)
- [packages/agent-core/src/process.ts](file://packages/agent-core/src/process.ts)
- [packages/agent-core/src/opencode.ts](file://packages/agent-core/src/opencode.ts)
- [packages/agent-core/src/codex.ts](file://packages/agent-core/src/codex.ts)
- [packages/agent-core/src/claude.ts](file://packages/agent-core/src/claude.ts)
- [apps/desktop-extension/src/session/providers.ts](file://apps/desktop-extension/src/session/providers.ts)
- [apps/desktop-extension/test/providers.test.ts](file://apps/desktop-extension/test/providers.test.ts)
- [packages/contracts/src/capabilities.ts](file://packages/contracts/src/capabilities.ts)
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
This document explains the provider system that lets the application run different AI agents — OpenCode, Codex, and Claude Code — through one shared interface. The design keeps three things separate:

- The **adapter contract**, which is the stable API callers use to start, send messages to, stop, and observe agent runs.
- The **provider implementations**, which wrap each external tool’s protocol.
- The **registry and factory layer**, which decides which adapter to build for a selected provider and falls back safely when the requested provider is unknown.

The system does not launch processes directly from adapters. Instead, adapters receive a process port so lifecycle control stays consistent across providers. Capability declarations are central: every optional feature (model selection, resume, approvals, structured events, etc.) is explicitly advertised by the provider, and callers must refuse or disable operations when capabilities are missing.

## Project Structure
The provider system spans two main packages and one desktop extension module:

| Area | Responsibility | Key files |
| --- | --- | --- |
| Contract package | Defines provider IDs, capability schemas, states, and events | `packages/contracts/src/capabilities.ts` |
| Agent core package | Exposes the common adapter contract, process abstraction, and real provider adapters | `packages/agent-core/src/adapter.ts`, `process.ts`, `opencode.ts`, `codex.ts`, `claude.ts`, `index.ts` |
| Desktop extension session layer | Builds the provider registry and maps a lane’s provider ID to an adapter factory | `apps/desktop-extension/src/session/providers.ts` |

```mermaid
graph TB
  Contracts["Contracts<br/>ProviderId, capabilities, events"] --> AdapterContract["Adapter contract<br/>AgentAdapter, outcomes, refusal reasons"]
  ProcessAbstraction["Process abstraction<br/>AgentProcess, AgentProcessPort"] --> OpenCodeAdapter["OpenCode adapter"]
  ProcessAbstraction --> CodexAdapter["Codex adapter"]
  ProcessAbstraction --> ClaudeAdapter["Claude adapter"]
  AdapterContract --> OpenCodeAdapter
  AdapterContract --> CodexAdapter
  AdapterContract --> ClaudeAdapter
  Registry["Provider registry<br/>createProviderRegistry"] --> OpenCodeAdapter
  Registry --> CodexAdapter
  Registry --> ClaudeAdapter
  Registry --> FactoryResolver["Factory resolver<br/>adapterFactoryFor"]
```

**Diagram sources**
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

**Section sources**
- [packages/agent-core/src/index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

## Core Components
The provider system is built around five core ideas:

1. **Common adapter contract**: Every provider exposes `detect`, `capabilities`, `start`, `send`, `stop`, and `events`.
2. **Outcome-based refusal**: Operations return either a successful value or a typed refusal reason such as `not_available`, `unsupported_capability`, `unknown_run`, `already_finished`, or `invalid_input`.
3. **Capability manifest**: Each provider advertises what it supports, including structured events, approvals, cancellation, resume, hooks, model selection, transcript export, memory context, and structured memory proposals.
4. **Process abstraction**: Adapters never own process launching; they receive a port that launches a child with executable, arguments, working directory, and environment.
5. **Registry and default fallback**: The registry maps provider IDs to adapter factories. Unknown IDs resolve to the default provider instead of failing silently.

Key responsibilities by file:

| File | Role |
| --- | --- |
| `packages/contracts/src/capabilities.ts` | Defines provider IDs, capability schema, capability manifest shape, agent state, and event types. |
| `packages/agent-core/src/adapter.ts` | Defines `AgentAdapter`, detection, outcomes, refusal reasons, start/send/stop inputs, required capabilities, coarse events, and event gating. |
| `packages/agent-core/src/process.ts` | Defines the process launch description, interactive process surface, and process port. |
| `packages/agent-core/src/opencode.ts` | Implements the OpenCode adapter using ACP JSON-RPC over stdio. |
| `packages/agent-core/src/codex.ts` | Implements the Codex adapter using line-delimited JSON from `codex exec --json`. |
| `packages/agent-core/src/claude.ts` | Implements the Claude Code adapter using line-delimited JSON from `claude --print`. |
| `apps/desktop-extension/src/session/providers.ts` | Creates the registry and provides the default provider and factory resolver. |

**Section sources**
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

## Architecture Overview
The architecture separates concerns between caller code, provider discovery, adapter construction, and runtime execution.

```mermaid
sequenceDiagram
  participant Caller as "Lane caller"
  participant Registry as "Provider registry"
  participant Factory as "Adapter factory"
  participant Adapter as "AgentAdapter"
  participant Port as "AgentProcessPort"
  participant Child as "Child process"

  Caller->>Registry: Select provider ID
  Registry-->>Caller: AdapterFactory
  Caller->>Factory: Build(port)
  Factory-->>Caller: AgentAdapter
  Caller->>Adapter: detect()
  Adapter->>Port: Launch version probe
  Port-->>Child: Start executable
  Child-->>Port: Version output
  Port-->>Adapter: Exit / version
  Adapter-->>Caller: AgentDetection

  Caller->>Adapter: capabilities()
  Adapter-->>Caller: AgentCapabilityManifest

  Caller->>Adapter: start(startInput)
  Adapter->>Port: Launch full run
  Port-->>Child: Start provider with args
  Child-->>Adapter: Structured events stream
  Adapter-->>Caller: AgentRun
```

**Diagram sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Provider Registration
Registration is explicit and build-time oriented. The registry factory creates a record mapping known provider IDs to adapter constructors. In this build, OpenCode is mandatory, while Codex and Claude Code are wired alongside it. Unknown provider IDs do not fail at registration time; instead, the factory resolver returns the default provider.

### Capability Discovery
Capability discovery happens through the adapter contract:

1. Callers invoke `detect()` to learn whether the provider is available and what version it reports.
2. Callers invoke `capabilities()` to obtain the capability manifest.
3. Optional features are gated by `REQUIRED_CAPABILITY`, which maps input kinds (`model`, `resume`, `approval`) to capability names.
4. Event emission is gated by `eventAllowedBy`, which allows only coarse events when structured events are disabled.

### Dynamic Loading Mechanism
Dynamic loading here means dynamic adapter construction, not runtime plugin discovery. The registry is created once with platform and environment information, and then adapters are constructed on demand when a lane selects a provider. Executable resolution consults platform-specific paths and the `PATH` environment variable without inheriting the host environment into the child unless the adapter explicitly declares it.

### Provider Selection Algorithm
The selection algorithm is intentionally simple:

- If the provider ID exists in the registry, use its factory.
- Otherwise, fall back to the default provider, which is OpenCode.
- The test suite verifies that both the legacy `generic` ID and arbitrary unknown IDs resolve to the default provider.

```mermaid
flowchart TD
  Start(["Select provider"]) --> Known{"ID in registry?"}
  Known -->|Yes| UseKnown["Use registered factory"]
  Known -->|No| UseDefault["Use default provider factory"]
  UseKnown --> Build["Build adapter with process port"]
  UseDefault --> Build
  Build --> Ready(["Adapter ready"])
```

**Diagram sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

## Detailed Component Analysis

### Common Adapter Contract
The adapter contract is deliberately thin. It defines six methods plus metadata fields, outcome types, refusal reasons, and capability gates. This prevents adapters from pretending to support features they cannot implement.

Important concepts:

- `detect()` returns availability and an optional version string.
- `capabilities()` returns a normalized capability manifest with a timestamp.
- `start()` accepts rendered instructions rather than raw context manifests.
- `send()` supports text and approval messages, gated by capabilities.
- `stop()` returns whether cancellation was graceful.
- `events()` returns an async iterable of normalized events and never throws; provider failures are represented as events.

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

  class AgentDetection {
    +available
    +version
  }

  class AgentCapabilityManifest {
    +providerId
    +providerVersion
    +capabilities
    +detectedAt
  }

  class AgentStartInput {
    +laneId
    +workspaceRoot
    +instructions
    +model
    +resume
  }

  class AgentSendInput {
    +run
    +message
  }

  class AgentStopInput {
    +run
  }

  class AgentStopResult {
    +runId
    +state
    +graceful
  }

  class AgentRefusalReason {
    +not_available
    +unsupported_capability
    +unknown_run
    +already_finished
    +invalid_input
  }

  AgentAdapter --> AgentDetection : "returns"
  AgentAdapter --> AgentCapabilityManifest : "returns"
  AgentAdapter --> AgentStartInput : "consumes"
  AgentAdapter --> AgentSendInput : "consumes"
  AgentAdapter --> AgentStopInput : "consumes"
  AgentAdapter --> AgentStopResult : "returns"
  AgentAdapter --> AgentRefusalReason : "refuses with"
```

**Diagram sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Process Abstraction
Adapters communicate with child processes through two layers:

- `AgentProcess`: the interactive surface exposing stdout, line writing, stdin closing, exit waiting, and stopping.
- `AgentProcessPort`: the bridge-owned launcher that turns a launch description into an `AgentProcess`.

This separation ensures adapters focus on protocol logic while the bridge owns process creation, sandboxing, and resource cleanup.

```mermaid
classDiagram
  class AgentProcessLaunch {
    +executable
    +args
    +cwd
    +env
  }

  class AgentProcess {
    +stdout
    +writeLine(line)
    +endInput()
    +wait()
    +stop()
  }

  class AgentProcessPort {
    +launch(input)
  }

  AgentProcessPort --> AgentProcess : "creates"
  AgentProcessPort --> AgentProcessLaunch : "accepts"
```

**Diagram sources**
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

**Section sources**
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

### Provider Implementations

#### OpenCode Adapter
OpenCode uses ACP JSON-RPC over stdio. Its notable characteristics include:

- ACP client integration for structured communication.
- Platform-aware executable resolution that avoids `.cmd` shims.
- Cancellation acknowledgment timeout.
- Normalized event queue for ordered event delivery.
- Default capabilities reflecting ACP behavior in this implementation.

#### Codex Adapter
Codex communicates through `codex exec --json`, producing one JSON object per line. Notable characteristics include:

- Line-delimited JSON parsing through a shared NDJSON reader.
- Explicit capability declaration matching documented Codex behavior.
- No approval support because `exec` is non-interactive.
- Resume support through stored thread identifiers.
- Sandbox mode set to workspace-write.
- Version probing through `codex --version`.

#### Claude Code Adapter
Claude Code communicates through `claude --print` with stream-json output. Notable characteristics include:

- Line-delimited JSON envelopes parsed with the same NDJSON reader.
- Clean finish semantics based on result envelopes.
- No approval support under headless `-p` runs.
- Resume support through documented session IDs.
- Tool path extraction for write tools.
- Version probing with a timeout.

```mermaid
classDiagram
  class OpenCodeAdapter {
    +providerId
    +detect()
    +capabilities()
    +start()
    +send()
    +stop()
    +events()
  }

  class CodexAdapter {
    +providerId
    +detect()
    +capabilities()
    +start()
    +send()
    +stop()
    +events()
  }

  class ClaudeAdapter {
    +providerId
    +detect()
    +capabilities()
    +start()
    +send()
    +stop()
    +events()
  }

  OpenCodeAdapter --|> AgentAdapter
  CodexAdapter --|> AgentAdapter
  ClaudeAdapter --|> AgentAdapter
```

**Diagram sources**
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

**Section sources**
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Capability Negotiation and Feature Gating
Capability negotiation is enforced at the contract level:

- `REQUIRED_CAPABILITY` maps optional inputs to capability names.
- `eventAllowedBy` permits only coarse events when structured events are disabled.
- Coarse events are limited to session start, session finish, and session error.
- Capability values come from the provider’s manifest and are validated against the contracts schema.

```mermaid
flowchart TD
  Start(["Optional operation requested"]) --> CheckCapability["Check REQUIRED_CAPABILITY"]
  CheckCapability --> HasCapability{"Capability present?"}
  HasCapability -->|No| Refuse["Return unsupported_capability refusal"]
  HasCapability -->|Yes| CheckEvents{"Event type allowed?"}
  CheckEvents -->|No| RejectEvent["Reject structured-only event"]
  CheckEvents -->|Yes| Proceed["Perform operation"]
  Refuse --> End(["Operation refused"])
  RejectEvent --> End
  Proceed --> End
```

**Diagram sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Lifecycle: Initialization, Health Checks, Cleanup
The lifecycle has three phases:

1. **Initialization**: The registry is created with platform and environment. Adapter factories are not executed until a lane selects a provider.
2. **Health checks**: `detect()` probes the provider’s presence and version. Each adapter resolves its executable before launching a full run.
3. **Cleanup**: Cleanup is delegated to the process abstraction. Adapters emit events for failures and terminal states; the bridge controls process termination and waits for exit codes or signals.

```mermaid
stateDiagram-v2
  [*] --> Registered
  Registered --> Detected : "detect()"
  Detected --> Running : "start()"
  Running --> WaitingApproval : "approval_waiting"
  WaitingApproval --> Running : "approved"
  WaitingApproval --> Cancelled : "denied"
  Running --> Completed : "session_finished"
  Running --> Failed : "session_error"
  Running --> Cancelled : "stop()"
  Cancelled --> [*]
  Completed --> [*]
  Failed --> [*]
```

**Diagram sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)

### Configuration Examples

#### Configuring Providers Through the Registry
The registry factory takes platform and environment, then returns a registry containing OpenCode, Codex, and Claude Code. OpenCode is the required key; other providers extend the record. The default provider ID is OpenCode.

Configuration guidance:

- Pass the Node.js platform so executable resolution matches Windows, Linux, or macOS.
- Pass `PATH` so executables can be discovered on the current machine.
- For Codex, avoid passing the whole host environment; pass only credentials the run needs.
- For Claude Code and OpenCode, pass environment variables only when needed for executable discovery.

#### Handling Provider-Specific Features
Feature handling should be driven by the capability manifest:

- Do not call `send` with an approval message unless `approvals` is true.
- Do not pass `model` unless `modelSelection` is true.
- Do not resume unless `resume` is true.
- Display progress details only if `structuredEvents` is true.
- Treat transcript export as unavailable unless `transcriptExport` is true.
- Do not assume memory context or structured memory proposals unless those flags are true.

#### Implementing a Custom Provider
To add a custom provider:

1. Define the provider ID according to the contracts schema.
2. Create an adapter implementing `AgentAdapter`.
3. Declare accurate capabilities; do not claim more than the protocol supports.
4. Resolve the executable safely and reject unsafe shims.
5. Use `AgentProcessPort` for launching and `AgentProcess` for I/O.
6. Emit normalized events according to the contract.
7. Wire the provider into the registry and update the default fallback strategy if needed.
8. Add tests verifying detection, capability gating, refusal reasons, and lifecycle transitions.

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Fallback Strategies When Providers Are Unavailable
There are two distinct fallback behaviors:

1. **Unknown provider ID fallback**: If a lane requests a provider ID not registered, the factory resolver returns the default provider. This prevents joining a lane under an ID with no adapter.
2. **Uninstalled or unhealthy provider fallback**: `detect()` returns `available: false` when the executable cannot be resolved. Callers should treat this as a readiness failure and may show an installation prompt or switch to another provider.

```mermaid
flowchart TD
  Requested["Requested provider"] --> Exists{"Registered?"}
  Exists -->|No| Default["Resolve default provider"]
  Exists -->|Yes| Probe["Probe executable and version"]
  Probe --> Healthy{"Available?"}
  Healthy -->|No| HandleUnavailable["Handle not_available"]
  Healthy -->|Yes| Run["Run with selected provider"]
  Default --> Run
```

**Diagram sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)

## Dependency Analysis
The dependency graph shows how contracts define the boundary, the adapter contract standardizes usage, and each provider implements that boundary using the process abstraction.

```mermaid
graph LR
  Contracts["packages/contracts/src/capabilities.ts"] --> Adapter["packages/agent-core/src/adapter.ts"]
  Adapter --> Process["packages/agent-core/src/process.ts"]
  Adapter --> OpenCode["packages/agent-core/src/opencode.ts"]
  Adapter --> Codex["packages/agent-core/src/codex.ts"]
  Adapter --> Claude["packages/agent-core/src/claude.ts"]
  Registry["apps/desktop-extension/src/session/providers.ts"] --> OpenCode
  Registry --> Codex
  Registry --> Claude
  Tests["apps/desktop-extension/test/providers.test.ts"] --> Registry
```

**Diagram sources**
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)

**Section sources**
- [packages/agent-core/src/index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

## Performance Considerations
- **Executable resolution cost**: Providers resolve executables during detection and launch. Cache results where appropriate, but recheck when environment changes.
- **Event queue buffering**: Each adapter maintains an event queue to handle fast providers ahead of slow readers. Keep consumers reading promptly to avoid unbounded growth.
- **Process startup latency**: Detect first, then start the full run. Avoid repeated version probes inside hot paths.
- **Structured vs coarse events**: Structured events carry richer data and may require more parsing. Consumers should still handle coarse events gracefully when structured events are disabled.
- **Cancellation timeouts**: OpenCode includes a cancellation acknowledgment timeout. Tune this only if provider behavior changes; do not remove it because abrupt termination loses distinction between agreement and forced kill.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Provider Is Reported as Unavailable
Likely causes:

- The executable name is wrong for the platform.
- The executable path points to a shell shim such as `.cmd` or `.bat`.
- `PATH` does not include the provider’s installation directory.
- The environment passed to the child lacks required credentials or home directories.

Actions:

1. Inspect `detect()` output.
2. Verify the resolved executable path.
3. Confirm the executable is not a shell wrapper.
4. Ensure the bridge passes only allowlisted environment variables.

**Section sources**
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Operation Returns `unsupported_capability`
Likely causes:

- The caller asked for model selection, resume, or approval messaging.
- The provider’s capability manifest denies the requested feature.
- The caller ignored the capability check and passed an unsupported input.

Actions:

1. Read the capability manifest before calling `start`, `send`, or resume-related logic.
2. Gate UI controls and configuration options by capability.
3. Prefer graceful degradation rather than retrying with unsupported inputs.

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/contracts/src/capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Unknown Provider ID Resolves to Default
This is expected behavior when the registry does not contain the requested ID. The factory resolver returns the default provider so lanes can still be joined. If this is unexpected, check:

- Whether the provider was added to the registry.
- Whether the provider ID matches exactly.
- Whether legacy or persisted settings contain `generic` or an unrecognized string.

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [apps/desktop-extension/test/providers.test.ts:1-57](file://apps/desktop-extension/test/providers.test.ts#L1-L57)

### Events Stop Without Session Finished
In providers like Claude Code, an end-of-stream without a clean result envelope indicates a crash rather than normal completion. The adapter emits `session_error` and leaves the “finished” fact separate from “died.” Callers should not infer success from exit codes alone.

**Section sources**
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

## Conclusion
The provider system abstracts OpenCode, Codex, and Claude Code behind a single adapter contract. Capability declarations replace implicit assumptions, refusal reasons make unsupported behavior explicit, and the registry plus factory pattern keeps provider selection predictable. Process lifecycle remains with the bridge, while adapters translate provider protocols into normalized runs, events, and outcomes. Adding a new provider requires implementing the contract accurately, declaring capabilities conservatively, wiring the registry, and testing detection, capability gating, and lifecycle behavior.

[No sources needed since this section summarizes without analyzing specific files]