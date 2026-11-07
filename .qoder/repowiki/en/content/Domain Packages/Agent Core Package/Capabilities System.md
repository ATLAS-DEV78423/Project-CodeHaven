# Capabilities System

<cite>
**Referenced Files in This Document**
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [capabilities.test.ts](file://packages/contracts/test/capabilities.test.ts)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [fake-provider.ts](file://packages/agent-core/src/fake-provider.ts)
- [opencode.ts](file://packages/agent-core/src/opencode.ts)
- [codex.ts](file://packages/agent-core/src/codex.ts)
- [claude.ts](file://packages/agent-core/src/claude.ts)
- [providers.ts](file://apps/desktop-extension/src/session/providers.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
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
9. [Migration Strategies](#migration-strategies)
10. [Conclusion](#conclusion)

## Introduction
The capabilities system is the contract between agent adapters and their consumers. It answers one question before any feature is used: what can this provider actually do? Instead of pretending that every provider supports every operation, providers declare a capability manifest; consumers validate it at runtime; and optional features are gated behind those declarations.

This document explains how capabilities are modeled, validated, checked, and surfaced to users. It also covers versioning, graceful degradation, custom capability definitions, conditional usage, and migration strategies for evolving capability sets.

## Project Structure
The capability system spans three layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Contract layer | Declares the canonical schema, types, state values, and event vocabulary | `packages/contracts/src/capabilities.ts` |
| Adapter layer | Defines the thin adapter interface, required-capability map, and event allowance rule | `packages/agent-core/src/adapter.ts` |
| Provider implementations | Each real or fake adapter declares its own defaults and enforces them | `packages/agent-core/src/opencode.ts`, `codex.ts`, `claude.ts`, `fake-provider.ts` |
| Host wiring | Builds providers from process ports and exposes capability rows to the UI | `apps/desktop-extension/src/session/providers.ts`, `apps/desktop-extension/src/session/mission-control.ts` |

```mermaid
graph TB
  Contracts["Contract<br/>capability schemas and types"]
  Adapter["Adapter contract<br/>interface, refusal reasons,<br/>required-capability map"]
  Providers["Provider adapters<br/>OpenCode, Codex, Claude"]
  Fake["Fake provider<br/>test bench and conformance fixture"]
  Registry["Provider registry<br/>factory by provider id"]
  Surface["Mission control surface<br/>capability rows"]

  Contracts --> Adapter
  Adapter --> Providers
  Adapter --> Fake
  Providers --> Registry
  Registry --> Surface
  Contracts --> Surface
```

**Diagram sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

## Core Components
The capability system has five core concepts:

1. **Provider identity** — a closed set of known provider ids.
2. **Capability flags** — boolean features such as structured events, approvals, cancellation, resume, hooks, model selection, transcript export, local-only execution, memory context, and structured memory proposals.
3. **Capability manifest** — a validated object pairing provider identity, version, detection timestamp, and capability flags.
4. **Adapter interface** — the six-method boundary every provider implements.
5. **Required-capability mapping** — a central record linking optional inputs to the capability flag they require.

### Capability Model
The contract defines the provider id enum, the capability object schema, and the manifest schema. The capability object uses strict validation so unknown fields are rejected. Some newer capability flags default to `false` when absent, allowing older manifests to parse without breaking consumers.

| Capability | Meaning |
|---|---|
| `structuredEvents` | Provider emits normalized structured events rather than only process lifecycle signals. |
| `approvals` | Provider can pause on human approval and accept approve/deny decisions through `send`. |
| `cancellation` | Provider cooperates with stop/cancel requests. |
| `resume` | Provider can continue an earlier run by identifier. |
| `hooks` | Provider exposes hook-style integrations. |
| `modelSelection` | Provider accepts a requested model through start input. |
| `transcriptExport` | Provider exports a transcript. |
| `localOnly` | Process runs locally (does not imply the remote model stays local). |
| `memoryContext` | Provider receives a memory context package. |
| `structuredMemoryProposals` | Provider proposes structured memory writes. |

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [capabilities.test.ts:1-146](file://packages/contracts/test/capabilities.test.ts#L1-L146)

### Runtime Validation
All capability data flows through Zod schemas. Tests assert that:

- Known provider ids are accepted.
- Unknown provider ids are rejected.
- A complete capability set parses correctly.
- Missing memory-related flags default to `false`.
- Enabling memory-related flags is supported.
- Non-local agents are rejected because `localOnly` is a literal `true`.
- Manifests require a non-empty provider version.
- Normalized agent states include the additive `cancelled` terminal state.
- Event types are enumerated.
- Changed paths must be repository-relative.

This means capability validation is both compile-time (via inferred TypeScript types) and runtime (via schema parsing).

**Section sources**
- [capabilities.test.ts:1-146](file://packages/contracts/test/capabilities.test.ts#L1-L146)

## Architecture Overview
A provider goes through four capability-related phases:

1. **Detection** — determine whether the executable exists and can report a version.
2. **Manifest publication** — return a validated capability manifest.
3. **Feature gating** — refuse optional operations when the manifest denies the corresponding capability.
4. **Event gating** — emit only event types allowed by the declared capabilities.

```mermaid
sequenceDiagram
    participant Host as "Host"
    participant Registry as "Provider registry"
    participant Adapter as "Agent adapter"
    participant Consumer as "Lane consumer"
    participant Surface as "Mission control"

    Host->>Registry: "Create adapter factory"
    Registry-->>Host: "Adapter instance"
    Host->>Adapter: "detect()"
    Adapter-->>Host: "{ available, version }"
    Host->>Adapter: "capabilities()"
    Adapter-->>Host: "{ providerId, providerVersion, capabilities, detectedAt }"
    Host->>Consumer: "Expose validated manifest"
    Consumer->>Adapter: "start({ model | resume })"
    Adapter->>Adapter: "Check REQUIRED_CAPABILITY"
    Adapter-->>Consumer: "{ ok, reason }"
    Consumer->>Adapter: "events(run)"
    Adapter->>Adapter: "eventAllowedBy(capabilities, type)"
    Adapter-->>Consumer: "Structured or coarse events"
    Surface->>Consumer: "Render capability rows"
```

**Diagram sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [adapter.ts:120-181](file://packages/agent-core/src/adapter.ts#L120-L181)
- [fake-provider.ts:200-430](file://packages/agent-core/src/fake-provider.ts#L200-L430)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

## Detailed Component Analysis

### Contract: Capability Schemas and Types
The contract package owns the source of truth. It exports:

- `providerIdSchema` — closed enum of supported providers.
- `agentCapabilitiesSchema` — strict capability object with defaults for backward-compatible memory fields.
- `agentCapabilityManifestSchema` — immutable manifest including provider identity, version, capabilities, and detection timestamp.
- `agentStateSchema` — normalized states including the additive `cancelled` terminal state.
- `agentEventSchema` — normalized event envelope with type, state, timestamp, bounded detail, and repository-relative changed paths.

The use of `z.strictObject` ensures extra capability fields are rejected. Defaults allow old manifests missing newer flags to still parse while keeping those flags disabled.

```mermaid
classDiagram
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

    class AgentCapabilityManifest {
        +string providerId
        +string providerVersion
        +AgentCapabilities capabilities
        +string detectedAt
    }

    class AgentState {
        <<enum>>
        "queued"
        "running"
        "waiting-approval"
        "blocked"
        "completed"
        "failed"
        "cancelled"
    }

    class AgentEvent {
        +string type
        +AgentState agentState
        +string occurredAt
        +string detail
        +string[] changedPaths
    }

    AgentCapabilityManifest --> AgentCapabilities : "contains"
    AgentEvent --> AgentState : "references"
```

**Diagram sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

### Adapter Contract: Refusals and Required Capabilities
The adapter contract is intentionally thin. It does not pretend two different provider protocols are equivalent. Instead, it exposes six methods plus a capability manifest. Optional behavior is expressed through `REQUIRED_CAPABILITY`, which maps each optional input to the corresponding capability flag.

| Input | Required capability |
|---|---|
| `model` | `modelSelection` |
| `resume` | `resume` |
| Approval message | `approvals` |

The `AgentOutcome<T>` union returns either success or a refusal reason. Refusal reasons include:

- `not_available` — provider not installed or unable to run.
- `unsupported_capability` — manifest denies the requested feature.
- `unknown_run` — handle does not belong to this adapter.
- `already_finished` — run reached a terminal state.
- `invalid_input` — request contradicts the manifest or script.

The `eventAllowedBy` helper enforces that providers without `structuredEvents` may only emit coarse events: session start, finish, and error.

```mermaid
flowchart TD
    Start(["Operation request"]) --> CheckAvailable{"Provider available?"}
    CheckAvailable -->|No| NotAvailable["Return 'not_available'"]
    CheckAvailable -->|Yes| CheckCapability{"Requested capability declared?"}
    CheckCapability -->|No| Unsupported["Return 'unsupported_capability'"]
    CheckCapability -->|Yes| ValidateInput{"Input valid?"}
    ValidateInput -->|No| Invalid["Return 'invalid_input'"]
    ValidateInput -->|Yes| Execute["Execute operation"]
    Execute --> Done(["Return result"])
```

**Diagram sources**
- [adapter.ts:120-181](file://packages/agent-core/src/adapter.ts#L120-L181)
- [fake-provider.ts:340-430](file://packages/agent-core/src/fake-provider.ts#L340-L430)

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Provider Adapters: OpenCode, Codex, Claude
Each real adapter defines a default capability set grounded in the provider’s documented interface. None of these files claim capabilities merely because a roadmap promises them.

| Adapter | Structured events | Approvals | Cancellation | Resume | Model selection | Notes |
|---|---:|---:|---:|---:|---:|---|
| OpenCode | Yes | No | Yes | Yes | Yes | Uses ACP JSON-RPC over stdio. |
| Codex | Yes | No | Yes | Yes | Yes | Non-interactive CLI; no approval prompt. |
| Claude Code | Yes | No | Yes | Yes | Yes | Headless single-turn mode; approvals denied by default. |

All three adapters return a manifest containing their provider id, detected or unknown version, capability flags, and detection timestamp. They also normalize provider-specific output into the shared `AgentEvent` shape, preserving only safe metadata such as repository-relative file paths.

**Section sources**
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Fake Provider: Conformance Fixture and Test Bench
The fake provider is a deterministic script, not a process. It exists so tests can assert behavior across scenarios such as progress, approval waiting, file changes, completion, failure, crash, cancel, duplicates, and resume. It also serves as the conformance fixture for the adapter contract.

Its key capability behaviors are:

- All capabilities are enabled by default unless overridden by the script.
- `detect()` reports availability and optional version.
- `capabilities()` returns a manifest with the effective capability set.
- `start()` refuses unsupported model or resume requests.
- `start()` rejects scripts that emit events disallowed by `structuredEvents`.
- `send()` refuses approval messages when `approvals` is false.
- Crashes emit `session_error` without `session_finished`, preserving the distinction between failure and death.

```mermaid
sequenceDiagram
    participant Test as "Test"
    participant Fake as "Fake provider"
    participant Stream as "Event stream"

    Test->>Fake: "createFakeAdapter(script)"
    Fake-->>Test: "{ adapter, control }"
    Test->>Fake: "detect()"
    Fake-->>Test: "{ available, version }"
    Test->>Fake: "capabilities()"
    Fake-->>Test: "manifest with effective capabilities"
    Test->>Fake: "start(input)"
    Fake->>Fake: "Validate model, resume, events, approvals"
    Fake-->>Test: "{ ok, value | reason }"
    Test->>Stream: "events(run)"
    Fake->>Stream: "Emit scripted steps"
    Stream-->>Test: "Normalized events"
```

**Diagram sources**
- [fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [fake-provider.ts:200-430](file://packages/agent-core/src/fake-provider.ts#L200-L430)

**Section sources**
- [fake-provider.ts:1-430](file://packages/agent-core/src/fake-provider.ts#L1-L430)

### Host Wiring: Provider Registry and UI Surface
The desktop extension builds a provider registry keyed by provider id. It deliberately excludes `generic` because that id represents a lane whose adapter was never wired in; mapping it would falsely advertise capabilities.

The registry creates adapters only after the host has constructed the gated process port. This ordering matters: the port is the boundary where capabilities become observable.

The mission control surface renders capability rows per lane:

- If no validated manifest is available, it shows a warning row indicating capabilities are unavailable.
- Otherwise, it lists every capability as available or unavailable based on the manifest.
- Disabled capabilities are surfaced as controls that must remain unavailable.

```mermaid
flowchart TD
    BuildRegistry["Build provider registry"] --> Detect["Detect provider executables"]
    Detect --> CreateAdapters["Create adapters through process port"]
    CreateAdapters --> FetchManifest["Call adapter.capabilities()"]
    FetchManifest --> ValidateManifest["Parse with zod schema"]
    ValidateManifest --> RenderRows["Render capability rows"]
    RenderRows --> Available["Enabled capability"]
    RenderRows --> Unavailable["Disabled capability"]
    RenderRows --> Missing["No manifest available"]
```

**Diagram sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

## Dependency Analysis
The capability system follows a clear dependency direction:

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>schemas and types"]
  AdapterCore["@codehaven/agent-core<br/>adapter contract"]
  Adapters["Concrete adapters<br/>opencode, codex, claude"]
  DesktopExtension["Desktop extension<br/>registry and surface"]

  Contracts --> AdapterCore
  AdapterCore --> Adapters
  AdapterCore --> DesktopExtension
  Contracts --> DesktopExtension
```

**Diagram sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

Key coupling observations:

- Consumers depend on the contract package, not on concrete adapters.
- Concrete adapters depend on the adapter contract for the shared interface and refusal semantics.
- The fake provider depends on both the contract types and the adapter contract utilities.
- The desktop extension depends on both the contract types and the adapter factories.
- There is no circular dependency between contracts and adapters.

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

## Performance Considerations
Capability checks are lightweight:

- Schema validation happens once per manifest.
- Capability lookup is a property check against a small boolean object.
- `eventAllowedBy` is a constant-time check against a fixed list of coarse event types.
- Detection and manifest retrieval happen during adapter construction or lane setup, not on every event.

The main performance concern is avoiding redundant capability checks. The current design encourages checking once at startup and reusing the validated manifest for subsequent feature gates.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: A feature is always unavailable
**Likely cause:** The provider’s manifest does not declare the corresponding capability.

**What to check:**
1. Confirm the provider is installed (`detect()` returns `available`).
2. Inspect the manifest returned by `capabilities()`.
3. Verify the relevant flag is `true`.
4. Confirm the UI shows the capability as available.

**Relevant implementation:**
- Real adapters define explicit defaults grounded in provider documentation.
- The UI marks capabilities as unavailable when the manifest lacks them.

**Section sources**
- [opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

### Symptom: Starting a run fails with `unsupported_capability`
**Likely cause:** The request includes `model`, `resume`, or an approval, but the manifest denies the matching capability.

**What to check:**
1. Identify which optional input triggered the call.
2. Map it to `REQUIRED_CAPABILITY`.
3. Verify the manifest declares that capability.
4. Ensure the caller does not send unsupported inputs.

**Section sources**
- [adapter.ts:154-181](file://packages/agent-core/src/adapter.ts#L154-L181)
- [fake-provider.ts:340-430](file://packages/agent-core/src/fake-provider.ts#L340-L430)

### Symptom: A test emits unexpected events or crashes unexpectedly
**Likely cause:** The fake script emits events not allowed by its effective capability set.

**What to check:**
1. Inspect the script’s `capabilities` override.
2. Use `eventAllowedBy` to verify each emitted event.
3. Remember that without `structuredEvents`, only session start, finish, and error are permitted.

**Section sources**
- [adapter.ts:172-181](file://packages/agent-core/src/adapter.ts#L172-L181)
- [fake-provider.ts:300-430](file://packages/agent-core/src/fake-provider.ts#L300-L430)

### Symptom: The UI says capabilities are unavailable
**Likely cause:** No validated capability manifest is present for the lane.

**What to check:**
1. Confirm the provider registry created the adapter.
2. Confirm `detect()` succeeded.
3. Confirm `capabilities()` returned a parsed manifest.
4. Check the warning row produced by `capabilityRows`.

**Section sources**
- [providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

## Migration Strategies

### Evolving Capability Sets
New capability flags should follow these rules:

1. Add the field to the contract schema.
2. Provide a sensible default when the field is absent.
3. Keep existing provider defaults conservative.
4. Gate new optional inputs behind the new capability.
5. Update tests to assert both presence and absence of the field.

The memory-related fields illustrate this pattern: older manifests without `memoryContext` or `structuredMemoryProposals` still parse, with both flags defaulting to `false`.

**Section sources**
- [capabilities.ts:10-26](file://packages/contracts/src/capabilities.ts#L10-L26)
- [capabilities.test.ts:29-54](file://packages/contracts/test/capabilities.test.ts#L29-L54)

### Adding a New Optional Feature
To add a new optional feature:

1. Define the new capability flag in the contract.
2. Add a mapping in `REQUIRED_CAPABILITY` if the feature is an optional input.
3. Implement the gate in every adapter that supports the feature.
4. Default providers conservatively unless the provider explicitly supports it.
5. Add UI handling so consumers can detect the missing capability gracefully.
6. Add tests for supported and unsupported cases.

**Section sources**
- [adapter.ts:154-181](file://packages/agent-core/src/adapter.ts#L154-L181)

### Deprecating a Capability
Do not remove a capability flag abruptly. Prefer:

1. Mark the flag as deprecated in documentation.
2. Keep it in the schema with backward-compatible defaults.
3. Stop enabling it in new providers.
4. Warn consumers when it is true.
5. In a future major version, remove the flag only after consumers have migrated.

This avoids breaking older manifests and prevents consumers from assuming a missing field means “supported.”

### Handling Missing Features Gracefully
Graceful degradation means the system remains usable even when a provider cannot perform a feature:

- Hide or disable the feature in the UI.
- Return a refusal instead of silently ignoring the request.
- Explain the limitation using provider identity and capability status.
- Preserve the distinction between “not supported” and “error.”

The mission control surface already follows this pattern: disabled capabilities appear as unavailable controls, and a missing manifest produces a warning row rather than crashing the view.

**Section sources**
- [mission-control.ts:700-770](file://apps/desktop-extension/src/session/mission-control.ts#L700-L770)

## Conclusion
The capabilities system replaces implicit assumptions about provider behavior with an explicit, validated contract. Providers declare what they can do, consumers enforce those declarations, and the user interface surfaces availability clearly. The design favors honesty over convenience: a missing capability is a refusal, not a silent fallback.

This approach enables safe evolution. New capabilities can be added with defaults, old providers remain compatible, and consumers can conditionally use advanced features without breaking on simpler implementations. The fake provider and schema tests ensure that capability enforcement is not just documentation—it is enforced behavior.