# Adapter Contract

<cite>
**Referenced Files in This Document**
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts (agent-core)](file://packages/agent-core/src/index.ts)
- [fake-provider.ts](file://packages/agent-core/src/fake-provider.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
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
This document describes the agent adapter contract: the standardized interface that every AI provider adapter must implement so consumers can start runs, send messages, observe events, and manage lifecycle without depending on provider-specific protocols. The contract is intentionally thin. It defines six operations, a capability manifest for feature discovery, typed outcomes for refusal versus failure, and normalized event/state types shared with the rest of the system.

The design decision is explicit: adapters wrap different provider protocols, but the common interface cannot pretend they are equivalent. Instead, providers declare capabilities, and the contract refuses operations those capabilities do not permit. This prevents silent degradation, such as treating an unsupported approval request as a successful no-op.

## Project Structure
The adapter contract lives in `packages/agent-core`, while the shared data models live in `packages/contracts`.

```mermaid
graph TB
  subgraph "Agent Core"
    ACI["agent-core/index.ts"]
    ADA["agent-core/adapter.ts"]
    AFP["agent-core/fake-provider.ts"]
  end

  subgraph "Contracts"
    CAP["contracts/capabilities.ts"]
    ERR["contracts/errors.ts"]
  end

  ACI --> ADA
  AFP --> ADA
  AFP --> CAP
  ADA --> CAP
  ADA --> ERR
```

**Diagram sources**
- [index.ts (agent-core):1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [index.ts (agent-core):1-44](file://packages/agent-core/src/index.ts#L1-L44)

## Core Components
The contract centers on four concepts:

| Concept | Purpose | Key Type or Export |
|---|---|---|
| Provider implementation | A single adapter for one provider | `AgentAdapter` |
| Run handle | A provider-scoped identifier for one lane run | `AgentRun` |
| Input/output envelope | Typed success or refusal result | `AgentOutcome<T>` |
| Capability manifest | Declared features, version, and detection metadata | `AgentCapabilityManifest` |

### AgentAdapter
Every adapter implements this frozen interface:

| Member | Signature Summary | Responsibility |
|---|---|---|
| `providerId` | Read-only provider identifier | Identifies the underlying provider |
| `detect()` | Returns availability and optional version | Determines whether the provider can run locally |
| `capabilities()` | Returns the capability manifest | Answers what the provider supports |
| `start(input)` | Starts a run in a lane | Creates an `AgentRun` or refuses based on capability checks |
| `send(input)` | Sends a message to a running run | Sends text or an approval decision |
| `stop(input)` | Stops a running run | Returns terminal state and whether termination was graceful |
| `events(run)` | Returns an async iterable of normalized events | Streams events; never throws for provider failures |

The `events` method has special semantics: it throws only when the run handle does not belong to this adapter. Provider crashes produce a `session_error` event without necessarily producing `session_finished`; this distinction lets consumers tell “it failed” from “it died.”

### AgentOutcome and Refusal Reasons
Operations return `AgentOutcome<T>`, which is either `{ ok: true, value }` or `{ ok: false, reason }`. Refusal reasons include:

| Reason | Meaning |
|---|---|
| `not_available` | The provider is unavailable on this machine |
| `unsupported_capability` | The manifest denies the requested operation |
| `unknown_run` | The run handle does not belong to this adapter |
| `already_finished` | The run reached a terminal state |
| `invalid_input` | The input violates protocol rules, including capability constraints |

Refusals are part of the type-safe API; callers must branch on `ok`, rather than assuming success.

### Start, Send, Stop, and Events Inputs

| Input | Fields | Notes |
|---|---|---|
| `AgentStartInput` | `laneId`, `workspaceRoot`, `instructions`, optional `model`, optional `resume.fromRunId` | Instructions carry memory, not the context manifest |
| `AgentSendInput` | `run`, `message` | Messages are text or approval decisions |
| `AgentStopInput` | `run` | Stops the given run |
| `AgentStopResult` | `runId`, `state`, `graceful` | Gracefulness reflects whether the provider agreed to cancel |

### Messages
A message is either:

| Kind | Fields | Requirement |
|---|---|---|
| `text` | `text` | Normal instruction text |
| `approval` | `approvalId`, `decision` | Requires the `approvals` capability |

### Lifecycle States and Events
States are normalized through the contracts package: queued, running, waiting-approval, blocked, completed, failed, cancelled. Events include session start, status changes, progress summaries, approvals, file changes, session finish, and session error. Consumers must treat `cancelled` as its own terminal state, distinct from failure.

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

## Architecture Overview
The adapter contract separates three concerns:

1. **Contract definition**: the thin `AgentAdapter` interface, outcome types, capability constants, and event gating logic.
2. **Shared data models**: provider IDs, capabilities, states, events, and error envelopes defined in the contracts package.
3. **Implementation and conformance**: real adapters and a deterministic fake provider used as both test fixture and conformance baseline.

```mermaid
sequenceDiagram
  participant Consumer as "Lane or Shell"
  participant Registry as "Adapter Registry"
  participant Adapter as "AgentAdapter"
  participant Manifest as "Capability Manifest"
  participant Stream as "Event Stream"

  Consumer->>Registry: "Select provider"
  Registry->>Adapter: "detect()"
  Adapter-->>Registry: "{ available, version }"
  Registry->>Adapter: "capabilities()"
  Adapter-->>Registry: "{ providerId, providerVersion, capabilities, detectedAt }"
  Consumer->>Adapter: "start({ laneId, workspaceRoot, instructions, model?, resume? })"
  Adapter->>Manifest: "Check required capabilities"
  Manifest-->>Adapter: "Allowed or refused"
  Adapter-->>Consumer: "AgentOutcome<AgentRun>"
  Consumer->>Adapter: "send({ run, message })"
  Adapter-->>Consumer: "AgentOutcome<void>"
  Consumer->>Adapter: "events(run)"
  Adapter-->>Stream: "AsyncIterable<AgentEvent>"
  Consumer->>Adapter: "stop({ run })"
  Adapter-->>Consumer: "AgentOutcome<AgentStopResult>"
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)

## Detailed Component Analysis

### AgentAdapter Interface
The adapter interface is intentionally small: six methods plus a read-only identifier. New provider behavior must be expressed through the capability manifest or rejected by the contract. This keeps implementations focused on translating provider-native behavior into the normalized contract, rather than expanding the surface area.

Key responsibilities:

- `detect`: answers local feasibility.
- `capabilities`: returns a manifest validated against the contracts schema.
- `start`: performs capability checks before creating a run.
- `send`: validates the run handle, terminal state, and capability requirements.
- `stop`: transitions the run to cancellation and reports gracefulness.
- `events`: exposes a stable async iterable and treats unknown run handles as programming errors.

```mermaid
classDiagram
  class AgentAdapter {
    +providerId : string
    +detect() Promise~AgentDetection~
    +capabilities() Promise~AgentCapabilityManifest~
    +start(input) Promise~AgentOutcome~AgentRun~~
    +send(input) Promise~AgentOutcome~void~~
    +stop(input) Promise~AgentOutcome~AgentStopResult~~
    +events(run) AsyncIterable~AgentEvent~
  }

  class AgentDetection {
    +available : boolean
    +version : string
  }

  class AgentRun {
    +runId : string
  }

  class AgentOutcome {
    +ok : boolean
    +value : any
    +reason : string
  }

  class AgentStartInput {
    +laneId : string
    +workspaceRoot : string
    +instructions : string
    +model : string
    +resume : object
  }

  class AgentMessage {
    +kind : string
    +text : string
    +approvalId : string
    +decision : string
  }

  class AgentStopResult {
    +runId : string
    +state : string
    +graceful : boolean
  }

  AgentAdapter --> AgentDetection : "returns"
  AgentAdapter --> AgentRun : "creates"
  AgentAdapter --> AgentOutcome : "uses"
  AgentAdapter --> AgentStartInput : "consumes"
  AgentAdapter --> AgentMessage : "consumes"
  AgentAdapter --> AgentStopResult : "returns"
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Capability System
Capabilities are the feature gate between adapters and consumers. The manifest includes:

- `structuredEvents`: whether the provider emits normalized events.
- `approvals`: whether the provider can pause for human decisions.
- `cancellation`: whether the provider agrees to cancel gracefully.
- `resume`: whether the provider can continue a previous run.
- `hooks`: provider hooks support.
- `modelSelection`: whether the caller may select a model.
- `transcriptExport`: whether transcripts can be exported.
- `localOnly`: whether the provider runs locally.
- `memoryContext`: backward-compatible default for memory fabric integration.
- `structuredMemoryProposals`: structured memory proposal support.

Required capability mapping:

| Optional input | Required capability |
|---|---|
| `model` | `modelSelection` |
| `resume` | `resume` |
| `approval` | `approvals` |

Event gating follows this rule: if `structuredEvents` is false, only coarse events are allowed — session started, session finished, and session error. This prevents adapters from inventing structured facts about providers whose protocol is essentially a process with an exit code.

```mermaid
flowchart TD
  Start(["Operation Request"]) --> CheckCapability["Check capability manifest"]
  CheckCapability --> Allowed{"Capability present?"}
  Allowed -->|No| Refuse["Return unsupported_capability"]
  Allowed -->|Yes| CheckEvent["If sending events, check structuredEvents"]
  CheckEvent --> EventCoarse{"Is event coarse?"}
  EventCoarse -->|Yes| AllowEvent["Allow event"]
  EventCoarse -->|No| DenyEvent["Deny event"]
  Refuse --> End(["End"])
  AllowEvent --> End
  DenyEvent --> End
```

**Diagram sources**
- [adapter.ts:140-181](file://packages/agent-core/src/adapter.ts#L140-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [adapter.ts:140-181](file://packages/agent-core/src/adapter.ts#L140-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Error Handling Patterns
The contract uses several layers of error handling:

1. **Typed refusals**: Most adapter operations return `AgentOutcome`, allowing consumers to distinguish business-level refusal from unexpected exceptions.
2. **Normalized states**: States like `cancelled` and `waiting-approval` prevent consumers from misinterpreting control flow as failures.
3. **Contract validation**: The contracts package provides schemas and a `parseContract` helper that throws `ContractValidationError` on invalid payloads.
4. **Error envelopes**: Errors carry codes, messages, correlation identifiers, and bounded details to avoid leaking secrets or overflowing wire buffers.

Important guards:

- Unknown run handles in `events` throw because they represent a programming error, not a recoverable refusal.
- Validation failures reject rather than serialize unbounded details.
- Provider crashes emit `session_error` without guaranteeing `session_finished`, preserving the distinction between failure and death.

```mermaid
flowchart TD
  Entry(["Call adapter operation"]) --> TryOperation["Try provider call"]
  TryOperation --> Success{"Success?"}
  Success -->|Yes| ReturnOk["Return { ok: true, value }"]
  Success -->|No| Classify["Classify failure"]
  Classify --> Known{"Known refusal?"}
  Known -->|Yes| ReturnRefusal["Return { ok: false, reason }"]
  Known -->|No| ThrowOrWrap["Throw or wrap as contract error"]
  ReturnOk --> Exit(["Exit"])
  ReturnRefusal --> Exit
  ThrowOrWrap --> Exit
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Configuration and Validation
Configuration validation happens at two levels:

- **Runtime capability checks**: The adapter rejects inputs whose required capabilities are absent from the manifest.
- **Schema validation**: Shared types are validated against Zod schemas, including provider ID enumeration, event enums, state enums, timestamps, path arrays, and error envelopes.

Providers should expose their actual capabilities rather than overclaiming. The fake provider demonstrates this by starting from full support and letting scripts narrow capabilities where needed.

**Section sources**
- [adapter.ts:140-181](file://packages/agent-core/src/adapter.ts#L140-L181)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Minimal Implementation Example
A minimal adapter must export all members of `AgentAdapter`. The simplest viable implementation:

- Returns `available: false` from `detect` unless the provider is installed.
- Returns a manifest reflecting only supported features.
- Refuses `start` when required capabilities are missing.
- Refuses `send` when the run is unknown, finished, or unsupported.
- Refuses `stop` when the run is unknown or already finished.
- Returns an empty async iterable for `events` when no stream is expected.
- Throws when `events` is called with an unknown run handle.

The fake provider is the repository’s canonical reference implementation. It shows how capability checks, refusal reasons, event streaming, approval waits, crash semantics, and resume flows fit together.

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)

### Common Integration Patterns
Typical consumer patterns include:

- **Provider selection**: Call `detect` and `capabilities`, then choose an adapter based on availability and feature needs.
- **Feature gating**: Use `REQUIRED_CAPABILITY` and the manifest to disable UI controls for model selection, resuming, or approvals.
- **Safe start**: Branch on `AgentOutcome.ok`; show configuration errors for `invalid_input`, installation prompts for `not_available`, and feature notices for `unsupported_capability`.
- **Streaming events**: Iterate `events` asynchronously, normalize progress, render approval requests, and track terminal state.
- **Cancellation**: Call `stop` and honor `graceful`; do not treat cancellation as failure.
- **Resume**: If the provider declares `resume`, pass `fromRunId` from a previously observed run handle.
- **Conformance testing**: Use the fake provider and its predefined scripts to validate lane, shell, and CI behaviors deterministically.

```mermaid
sequenceDiagram
  participant UI as "User Interface"
  participant Lane as "Lane Controller"
  participant Adapter as "AgentAdapter"
  participant Events as "Event Stream"

  UI->>Lane: "Create agent run"
  Lane->>Adapter: "capabilities()"
  Adapter-->>Lane: "Manifest"
  Lane->>Lane: "Gate model/resume/approval"
  Lane->>Adapter: "start(startInput)"
  Adapter-->>Lane: "AgentOutcome<AgentRun>"
  Lane->>Adapter: "events(run)"
  Adapter-->>Events: "AsyncIterable<AgentEvent>"
  Events-->>UI: "Progress, approvals, files, completion"
  UI->>Lane: "Approve or deny"
  Lane->>Adapter: "send(approval message)"
  Lane->>Adapter: "stop(run)"
  Adapter-->>Lane: "AgentOutcome<AgentStopResult>"
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)

## Dependency Analysis
The adapter contract depends on the contracts package for shared types and validation. The fake provider depends on both the adapter contract and the contracts types.

```mermaid
graph LR
  ADAPTER["adapter.ts"] --> CAPS["capabilities.ts"]
  ADAPTER --> ERRORS["errors.ts"]
  FAKE["fake-provider.ts"] --> ADAPTER
  FAKE --> CAPS
  INDEX["agent-core/index.ts"] --> ADAPTER
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [index.ts (agent-core):1-44](file://packages/agent-core/src/index.ts#L1-L44)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [index.ts (agent-core):1-44](file://packages/agent-core/src/index.ts#L1-L44)

## Performance Considerations
- The interface is deliberately small to minimize abstraction overhead.
- Event streaming uses an async iterable, so consumers pull events only when ready.
- Capability checks are constant-time lookups against a manifest.
- Schema validation bounds payload size and detail fields to protect serialization paths.
- The fake provider buffers events so tests remain deterministic and independent of timing.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their likely causes:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `start` returns `not_available` | Provider is not installed or cannot run locally | Install or configure the provider |
| `start` returns `unsupported_capability` | The manifest lacks the required feature | Disable the corresponding UI option or use a capable provider |
| `send` returns `unknown_run` | The run handle belongs to another adapter | Re-fetch runs from the correct adapter |
| `send` returns `already_finished` | The run reached a terminal state | Do not send more messages after completion |
| `send` returns `invalid_input` | Approval message does not match a pending approval | Ensure the approval ID matches the latest wait |
| `events` throws | Unknown run handle passed to this adapter | Treat as a programming error; verify run ownership |
| No `session_finished` after `session_error` | Provider crashed instead of finishing normally | Handle crash separately from normal failure |
| Validation fails during transport | Payload exceeded schema limits or contained unsafe details | Inspect `ContractValidationError.issues` and reduce payload size |

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [fake-provider.ts:201-610](file://packages/agent-core/src/fake-provider.ts#L201-L610)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## Conclusion
The agent adapter contract defines a minimal, capability-gated interface for AI providers. Its strength lies in refusing unsupported behavior explicitly rather than pretending it works. Consumers gain type safety through `AgentOutcome`, normalized states, and shared schemas, while providers retain freedom to implement their native protocols. The fake provider and its scripts provide a repeatable baseline for conformance, ensuring that new adapters and consumers evolve against the same behavioral contract.

[No sources needed since this section summarizes without analyzing specific files]