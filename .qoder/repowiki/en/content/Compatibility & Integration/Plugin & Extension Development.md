# Plugin & Extension Development

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [packages/agent-core/src/index.ts](file://packages/agent-core/src/index.ts)
- [packages/agent-core/src/adapter.ts](file://packages/agent-core/src/adapter.ts)
- [packages/agent-core/src/fake-provider.ts](file://packages/agent-core/src/fake-provider.ts)
- [packages/agent-core/src/acp.ts](file://packages/agent-core/src/acp.ts)
- [packages/agent-core/src/opencode.ts](file://packages/agent-core/src/opencode.ts)
- [packages/agent-core/src/claude.ts](file://packages/agent-core/src/claude.ts)
- [packages/agent-core/src/codex.ts](file://packages/agent-core/src/codex.ts)
- [packages/agent-core/src/process.ts](file://packages/agent-core/src/process.ts)
- [packages/agent-core/src/ndjson.ts](file://packages/agent-core/src/ndjson.ts)
- [apps/local-agent-bridge/src/server.ts](file://apps/local-agent-bridge/src/server.ts)
- [apps/local-agent-bridge/src/main.ts](file://apps/local-agent-bridge/src/main.ts)
- [apps/local-agent-bridge/src/process-registry.ts](file://apps/local-agent-bridge/src/process-registry.ts)
- [apps/local-agent-bridge/src/agent-process.ts](file://apps/local-agent-bridge/src/agent-process.ts)
- [apps/desktop-extension/src/extension.ts](file://apps/desktop-extension/src/extension.ts)
- [apps/desktop-extension/src/shell/activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [apps/desktop-extension/src/shell/commands.ts](file://apps/desktop-extension/src/shell/commands.ts)
- [apps/desktop-extension/src/shell/model.ts](file://apps/desktop-extension/src/shell/model.ts)
- [apps/desktop-extension/src/session/providers.ts](file://apps/desktop-extension/src/session/providers.ts)
- [apps/desktop-extension/src/session/mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [apps/desktop-extension/src/session/agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [apps/desktop-extension/src/session/api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [packages/memory-core/src/index.ts](file://packages/memory-core/src/index.ts)
- [packages/memory-core/src/claims.ts](file://packages/memory-core/src/claims.ts)
- [packages/memory-core/src/workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [packages/memory-core/src/graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [packages/memory-core/src/replay.ts](file://packages/memory-core/src/replay.ts)
- [packages/memory-core/src/conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [packages/memory-core/src/export.ts](file://packages/memory-core/src/export.ts)
- [packages/memory-core/src/freshness.ts](file://packages/memory-core/src/freshness.ts)
- [packages/memory-core/src/import-mempalace.ts](file://packages/memory-core/src/import-mempalace.ts)
- [packages/db/src/index.ts](file://packages/db/src/index.ts)
- [packages/db/migrations/0013_memory.sql](file://packages/db/migrations/0013_memory.sql)
- [packages/db/migrations/0015_lane_events.sql](file://packages/db/migrations/0015_lane_events.sql)
- [packages/db/migrations/0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Agent Adapter Contract](#agent-adapter-contract)
4. [Extension Development Framework](#extension-development-framework)
5. [Memory Core Extensions](#memory-core-extensions)
6. [Database Migration and Data Access Extensions](#database-migration-and-data-access-extensions)
7. [Testing Frameworks for Plugins](#testing-frameworks-for-plugins)
8. [Step-by-Step Extension Scenarios](#step-by-step-extension-scenarios)
9. [Debugging Techniques](#debugging-techniques)
10. [Deployment Strategies](#deployment-strategies)
11. [Conclusion](#conclusion)

## Introduction

CodeHaven is a VS Code-derived desktop IDE where people and locally run coding agents collaborate through shared, Git-backed lanes. The platform monorepo separates the vendored editor tree from the application code: `apps` contain the runtime components, `packages` contain reusable domain logic, and `vscode/` is reference material that must not be imported directly.

The repository’s extension surface has three primary concerns:

| Area | What an extension developer implements | Where to look |
|---|---|---|
| Agent adapter | A custom AI provider integration that conforms to `AgentAdapter` | `packages/agent-core` |
| VS Code extension | Command handlers, view model, bridge client, and lane orchestration | `apps/desktop-extension` |
| Memory core | Custom knowledge representation, workspace state observation, and context selection | `packages/memory-core`, `packages/context-core` |
| Database | Migration authoring and data access layer extensions | `packages/db` |

The README explains that the product loop is mostly built but not yet fully demonstrated end-to-end; contributors should consult `nextsteps.md`, `progress.md`, and the `docs/evidence` bundles before making changes. Commands such as `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm test:integration` are the authority on whether a change is ready.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)

## Project Structure

The plugin-relevant layout can be understood as four layers:

```mermaid
graph TB
  subgraph "VS Code Extension"
    EXT["apps/desktop-extension<br/>entry, shell, session, transport"]
    SHELL["Shell commands and models"]
    SESSION["Lane orchestration and mission control"]
  end

  subgraph "Local Agent Bridge"
    BRIDGE_MAIN["apps/local-agent-bridge<br/>server, main, registry"]
    AGENT_PROC["Agent process port"]
  end

  subgraph "Agent Core"
    ADAPTER["AgentAdapter contract"]
    PROVIDERS["OpenCode, Codex, Claude adapters"]
    TRANSPORT["ACP JSON-RPC, NDJSON framing"]
  end

  subgraph "Domain Packages"
    MEMORY["Memory core"]
    CONTRACTS["Contracts and schemas"]
    DB["Migrations and database helpers"]
  end

  EXT --> SHELL
  EXT --> SESSION
  EXT --> BRIDGE_MAIN
  BRIDGE_MAIN --> AGENT_PROC
  AGENT_PROC --> ADAPTER
  ADAPTER --> PROVIDERS
  PROVIDERS --> TRANSPORT
  EXT --> MEMORY
  MEMORY --> CONTRACTS
  DB --> CONTRACTS
```

**Diagram sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [packages/agent-core/src/index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/memory-core/src/index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [packages/db/src/index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

Key responsibilities:

- **`packages/agent-core`**: Defines the agent adapter contract, capability manifest enforcement, deterministic fake provider, and concrete adapters for OpenCode (ACP), Codex, and Claude Code (line-delimited JSON). It does not start processes itself; launching is delegated to the bridge.
- **`apps/local-agent-bridge`**: Local IPC server over a Unix socket. It authenticates clients, manages workspaces, launches agent processes safely, and exposes command handlers for Git operations, snapshots, worktrees, and agent lifecycle.
- **`apps/desktop-extension`**: First-party VS Code extension. It activates a shell, connects to the local bridge, wires providers, drives lane starts, streams agent events, and renders Mission Control and context previews.
- **`packages/memory-core`**: Memory projection, replay, freshness checking, conflict detection, graph projection, import/export, and workspace state observation.
- **`packages/db`**: Migration executor, PostgreSQL driver, and SQL migrations that encode append-only logs, row-level security, and state machines.

**Section sources**
- [packages/agent-core/src/index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [packages/memory-core/src/index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [packages/db/src/index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

## Agent Adapter Contract

### Contract Overview

The agent adapter contract is intentionally thin: every local agent provider implements six methods plus a capability manifest. The interface is not a universal protocol because providers differ — some expose structured events, others are CLI processes whose only structured signal is their exit code. Honesty comes from the capability manifest rather than pretending capabilities exist.

| Method or value | Purpose | Important rule |
|---|---|---|
| `providerId` | Identifies the provider implementation | Stable per adapter |
| `detect()` | Reports availability and optional version | Must not assume installed |
| `capabilities()` | Declares supported features | Caller refuses unsupported inputs |
| `start()` | Starts a lane-scoped run | Receives rendered instructions, never the raw context manifest |
| `send()` | Sends text or approval decisions | Capability-gated |
| `stop()` | Cancels or terminates a run | Distinguishes graceful cancellation from termination |
| `events()` | Streams normalized `AgentEvent`s | Never throws; provider failure becomes a failed event |

The contract also defines refusal reasons:

| Reason | Meaning |
|---|---|
| `not_available` | Provider cannot run on this machine |
| `unsupported_capability` | Manifest denies the requested feature |
| `unknown_run` | Run handle was not issued by this adapter |
| `already_finished` | Run reached a terminal state |
| `invalid_input` | Input violates the adapter's declared capabilities |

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

  class AgentRun {
    +runId
  }

  class AgentOutcome {
    +ok
    +value
    +reason
  }

  class AgentStartInput {
    +laneId
    +workspaceRoot
    +instructions
    +model
    +resume
  }

  class AgentMessage {
    +kind
    +text
    +approvalId
    +decision
  }

  class AgentStopResult {
    +runId
    +state
    +graceful
  }

  AgentAdapter --> AgentDetection : "returns"
  AgentAdapter --> AgentRun : "creates"
  AgentAdapter --> AgentOutcome : "wraps"
  AgentAdapter --> AgentStartInput : "consumes"
  AgentAdapter --> AgentMessage : "consumes"
  AgentAdapter --> AgentStopResult : "returns"
```

**Diagram sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Capability Registration

Capability registration is not a dynamic registry of arbitrary flags. Each optional input maps to a specific capability:

| Input | Required capability |
|---|---|
| `model` | `modelSelection` |
| `resume` | `resume` |
| `approval` | `approvals` |

There is also a coarse event set for providers without structured events: `session_started`, `session_finished`, and `session_error`. If `structuredEvents` is false, the adapter may not invent intermediate progress events.

Each concrete adapter declares its own default capabilities based on documented provider behavior:

| Adapter | Structured events | Approvals | Cancellation | Resume | Notes |
|---|---:|---:|---:|---:|---|
| OpenCode | true | false | true | true | ACP JSON-RPC over stdio |
| Codex | true | false | true | true | Non-interactive `exec --json`; no approval round trip |
| Claude Code | true | false | true | true | Line-delimited JSON; one-turn mode in this adapter |

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)

### Message Handling

Message handling follows three rules:

1. **Instructions are pre-rendered.** `start()` receives memory-only instructions, not the full context package. This prevents an adapter from injecting the unreviewed manifest into the prompt.
2. **Inbound messages are typed.** A message is either text or an approval decision. Approval messages require the `approvals` capability.
3. **Outbound events are normalized.** Raw provider frames are converted into `AgentEvent` values inside the adapter. For example, the ACP client translates JSON-RPC notifications into structured events, while Claude and Codex adapters parse line-delimited JSON into normalized events.

```mermaid
sequenceDiagram
  participant Surface as "Lane runner"
  participant Adapter as "AgentAdapter"
  participant Transport as "Provider transport"
  participant Process as "Provider process"

  Surface->>Adapter: "start(laneId, instructions)"
  Adapter->>Transport: "initialize"
  Transport->>Process: "spawn"
  Process-->>Transport: "stdout stream"
  Transport-->>Adapter: "normalized events"
  Adapter-->>Surface: "AgentRun"
  Surface->>Adapter: "send(text or approval)"
  Adapter->>Transport: "forward message"
  Surface->>Adapter: "events(run)"
  Adapter-->>Surface: "AsyncIterable<AgentEvent>"
  Surface->>Adapter: "stop()"
  Adapter->>Transport: "cancel or terminate"
  Transport-->>Adapter: "exit result"
  Adapter-->>Surface: "AgentStopResult"
```

**Diagram sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/acp.ts:1-184](file://packages/agent-core/src/acp.ts#L1-L184)
- [packages/agent-core/src/ndjson.ts:1-91](file://packages/agent-core/src/ndjson.ts#L1-L91)
- [apps/desktop-extension/src/session/agent-transport.ts:1-200](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L200)

### Lifecycle Management

A provider run has these lifecycle stages:

1. **Detection:** The host calls `detect()` before exposing launch controls.
2. **Capability check:** Before starting, sending, or resuming, the caller checks the manifest.
3. **Start:** The adapter creates a run handle and begins streaming events.
4. **Send:** Optional mid-run messages arrive through `send()`.
5. **Events:** Consumers read `events()` until the stream ends.
6. **Stop:** Either graceful cancellation or termination.
7. **Terminal state:** `session_finished` means completion; missing `session_finished` after `session_error` means crash.

The contract distinguishes “finished” from “died.” A provider failure ends the event stream with a failed event; a crash ends it after `session_error` without `session_finished`. This distinction is important because a successful operation and a dead process are different facts.

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/opencode.ts:1-200](file://packages/agent-core/src/opencode.ts#L1-L200)
- [packages/agent-core/src/claude.ts:1-200](file://packages/agent-core/src/claude.ts#L1-L200)
- [packages/agent-core/src/codex.ts:1-200](file://packages/agent-core/src/codex.ts#L1-L200)

### Built-in Adapters

| Adapter | Transport | Entry point |
|---|---|---|
| OpenCode | ACP JSON-RPC over stdio | `createOpenCodeAdapter`, `resolveOpenCodeExecutable` |
| Codex | Line-delimited JSON from `codex exec --json` | `createCodexAdapter`, `resolveCodexExecutable` |
| Claude Code | Line-delimited JSON from `claude --print` | `createClaudeAdapter`, `resolveClaudeExecutable` |
| Fake provider | Scripted steps | `createFakeAdapter`, `fakeScripts` |

The fake provider is a scripted fixture, not a real process. It emits deterministic events, supports approval gates, crash simulation, resume, and capability denial so conformance tests do not depend on network, models, or timing.

**Section sources**
- [packages/agent-core/src/index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)
- [packages/agent-core/src/fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)

## Extension Development Framework

### Extension Entry Point

The desktop extension entry point reads configuration, optionally creates an API client, activates the shell, and subscribes the shell controller and VS Code host to the extension context. Activation itself is lazy: it paints the workspace and idle bridge state, then connects to the local bridge when the user asks.

Key behaviors:

- Default bridge session path is per-user under the system temp directory.
- Provider selection comes from `codehaven.provider`.
- API base URL is optional; malformed URLs show a warning rather than crashing activation.
- The shell is disposed before VS Code editor objects.

**Section sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)

### Shell Command Handlers

The shell contributes a fixed set of commands:

| Command ID | Purpose |
|---|---|
| `codehaven.connectBridge` | Connect to the local bridge |
| `codehaven.disconnectBridge` | Disconnect from the local bridge |
| `codehaven.signIn` | Sign in to the control plane |
| `codehaven.signOut` | Sign out of the control plane |
| `codehaven.openMissionControl` | Open the session overview |
| `codehaven.openContextPreview` | Preview what the agent will see |
| `codehaven.toggleContextExclusion` | Toggle files from the agent's context |
| `codehaven.startLane` | Start an agent lane |

The command IDs are declared once and reused by both the manifest and the shell, preventing palette entries from running unregistered actions.

**Section sources**
- [apps/desktop-extension/src/shell/commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)

### View Components and State Model

The shell model derives UI state from VS Code workspace state and bridge status. It defines:

- `ShellState`: workspace kind, label, detail, trust state, bridge status, and bridge detail.
- `ShellViewItem`: rows shown in the collaboration view.
- `StatusBarPresentation`: icon, tooltip, text, and theme color for the status bar.

View derivation is pure: it transforms editor state into view items. This makes the next action testable independently from rendering.

```mermaid
flowchart TD
  VSCode["VS Code workspace state"] --> Derive["deriveShellState"]
  BridgeStatus["Bridge connection state"] --> Derive
  Derive --> Items["shellViewItems"]
  Items --> UI["Collaboration view rows"]
```

**Diagram sources**
- [apps/desktop-extension/src/shell/model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)

**Section sources**
- [apps/desktop-extension/src/shell/model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)

### Session Orchestration

The shell orchestrates several pieces:

1. **Bridge connection:** Opens or closes the local IPC channel.
2. **Account state:** Signs in/out and tracks workspace role.
3. **Workspace observation:** Collects local Git state for context previews.
4. **Local index:** Opens the search index used by context preview.
5. **Provider registry:** Resolves the selected provider's adapter factory.
6. **Lane start:** Validates preview, requests a worktree, starts the agent, and records durable events.
7. **Lane stream:** Reads agent events from the server and updates Mission Control.

The shell owns the bridge handle, which doubles as the worktree provisioning bridge and the agent transport bridge. This avoids creating separate transports for Git and agent lifecycle.

**Section sources**
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

### Provider Registry

The extension builds a provider registry once at startup using the current platform and environment. The registry maps provider IDs to factories that take an `AgentProcessPort`. The default provider is `opencode`, and unknown IDs fall back to the default instead of failing.

This design keeps two important invariants:

- Executable resolution happens once, not per lane.
- The only place that can build an adapter is the place that owns the gated process port.

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

### Mission Control

Mission Control is a pure data model representing the session overview, lanes, plan steps, agent state, worktree metadata, and last durable lane event. Its documentation explicitly lists what it must not carry: prompts, transcripts, diffs, shell output, source excerpts, or environment values. Only shared free text — goal, plan title, bounded comment excerpt — is allowed.

This is a strong privacy boundary for the extension UI.

**Section sources**
- [apps/desktop-extension/src/session/mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

## Memory Core Extensions

### Extension Surface

The memory core exports types and functions for:

- Canonical claim tuples and conflict detection.
- Workspace state collection.
- Freshness resolution against file, symbol, commit, test, and session anchors.
- Graph projection into entities and edges.
- Event replay and snapshot construction.
- Import from MemPalace triples.
- Export of approved memory.

There is deliberately no default memory policy in this package. The authorization seam lives in `@codehaven/contracts`, and the production role-aware policy lives in `@codehaven/collaboration-domain`.

**Section sources**
- [packages/memory-core/src/index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

### Custom Knowledge Representation

Knowledge in CodeHaven is expressed as claims about subjects and objects. A canonical tuple normalizes a claim into subject, predicate, and object values. Conflict detection identifies active claims with the same subject and predicate but different objects.

For custom knowledge representation:

1. Define new entity kinds or predicates in the contract layer.
2. Use `claimTuple` and `claimTupleKey` to normalize identity.
3. Use `detectConflicts` to find competing active claims.
4. Use `projectGraph` to render entities and edges for presentation.
5. Use `exportApprovedMemory` to export only settled items.

```mermaid
flowchart TD
  Claims["MemoryClaim[]"] --> Tuple["claimTuple / claimTupleKey"]
  Claims --> Conflicts["detectConflicts"]
  Claims --> Graph["projectGraph"]
  Graph --> Entities["entities"]
  Graph --> Edges["edges"]
  Claims --> Export["exportApprovedMemory"]
```

**Diagram sources**
- [packages/memory-core/src/claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [packages/memory-core/src/conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [packages/memory-core/src/graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [packages/memory-core/src/export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)

**Section sources**
- [packages/memory-core/src/claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [packages/memory-core/src/conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [packages/memory-core/src/graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [packages/memory-core/src/export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)

### Context Selection Strategies

Context selection has three major parts:

| Layer | Responsibility |
|---|---|
| Workspace state observer | Produces head commit, base commit, file hashes, changed paths, and optional symbol hashes |
| Freshness resolver | Compares memory anchors against observed workspace state |
| Context preview | Builds a preview model the human reviews before the agent runs |

The workspace state producer is intentionally single-source: it was moved from the bridge into `memory-core` so both the bridge and the extension observe the checkout through one implementation. The producer runs Git and hashes tracked files; it does not send source code off the machine.

The freshness resolver is a pure function over `LocalWorkspaceState`. It never opens files or run Git commands. It assigns one of:

| State | Meaning |
|---|---|
| `fresh` | Anchors match observed state |
| `unresolvable` | Anchor cannot be checked |
| `possibly_stale` | Evidence is incomplete or shifted |
| `stale` | Anchor disagrees with current state |

```mermaid
flowchart TD
  Observer["collectLocalWorkspaceState"] --> State["LocalWorkspaceState"]
  Item["MemoryItem"] --> Resolver["createAnchorResolver"]
  State --> Resolver
  Resolver --> Result["FreshnessResult"]
```

**Diagram sources**
- [packages/memory-core/src/workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [packages/memory-core/src/freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

**Section sources**
- [packages/memory-core/src/workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [packages/memory-core/src/freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

### Event Replay and Snapshot Construction

The replay engine maintains:

- Items map.
- Claims map.
- Conflicts map.
- Event log.
- Event ID index.
- Last sequence number.
- Acknowledged sequence.

It rejects duplicate events, reused IDs, gaps, out-of-order events, and private scope events in shared projections. The projection rebuilds materialized tables from the durable log, keeping the cache honest.

```mermaid
flowchart TD
  Events["MemoryEvent[]"] --> Projection["createMemoryProjection"]
  Projection --> Validate["Reject duplicates, gaps, private scope"]
  Validate --> Apply["Apply content or transition event"]
  Apply --> Snapshot["snapshot()"]
  Snapshot --> Output["MemorySnapshot"]
```

**Diagram sources**
- [packages/memory-core/src/replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

**Section sources**
- [packages/memory-core/src/replay.ts:1-200](file://packages/memory-core/src/replay.ts#L1-L200)

### Import and Export

MemPalace import converts triples into `MemoryProposal` values. It validates:

- Entity codes.
- Credential-shaped secrets.
- Supported predicates.
- Confidence range.
- Temporal ranges.
- Scope requirements.
- Final schema validity.

Export filters to approved or refreshed items, includes only mentioned entities, and records excluded items with their reason.

**Section sources**
- [packages/memory-core/src/import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [packages/memory-core/src/export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)

## Database Migration and Data Access Extensions

### Migration Executor and Driver

The database package exposes:

- `applyMigrations`: applies migrations through a migration executor.
- `MigrationExecutor`: executes ordered migrations.
- `MigrationLedgerReader`: reads applied migrations.
- `AppliedMigration` and `MigrationResult`: typed results.
- `createPsqlDriver`: PostgreSQL driver abstraction.

When adding a migration, authors extend the schema through SQL and ensure the adapter layer uses the new shape through the data access layer.

**Section sources**
- [packages/db/src/index.ts:1-8](file://packages/db/src/index.ts#L1-L8)

### Append-Only Lane Events

Lane events are an append-only durable log per lane. They are separate from coordination activity events because they have different producers, cursors, and authorization. Invariants include:

- Unique `(lane_id, lane_sequence)`.
- Unique `(lane_id, event_id)`.
- Unique `(run_id, run_sequence)`.
- Sequences start at 1.
- No update or delete policy.
- Row-level security enabled and forced.

The table encodes the allowed event types and agent states structurally so projection switches cannot silently ignore unknown values.

**Section sources**
- [packages/db/migrations/0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)

### Memory Persistence Schema

Memory persistence uses three tables:

| Table | Role |
|---|---|
| `memory_events` | Durable per-workspace event log |
| `memory_items` | Materialized projection of the log |
| `memory_anchors` | Queryable evidence half of an item |

Important rules:

- The log is append-only.
- Items and anchors are a cache, not a second source of truth.
- Sequence numbers are assigned under an advisory lock per workspace.
- Private scopes are rejected by both application logic and SQL constraints.
- Anchors are indexed by path and content hash for freshness queries.

**Section sources**
- [packages/db/migrations/0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)

### Published Snapshots Schema

Published snapshots store metadata about committed work, not the work itself. The state machine is encoded in CHECK constraints:

| State | Evidence required |
|---|---|
| `published` | No reviewed or applied fields |
| `reviewed` | `reviewed_at` set |
| `applied` | `applied_at`, target lane, and `applied_result = 'ok'` |
| `conflicted` | `applied_at`, target lane, and `applied_result = 'conflicted'` |
| `merged` | Same as applied plus evidence of merge |

The unique `(lane_id, idempotency_key)` constraint supports retry-safe publishing.

**Section sources**
- [packages/db/migrations/0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Data Access Layer Extension Patterns

When extending the data access layer:

1. Add a migration with a stable schema version.
2. Encode structural invariants in SQL constraints where possible.
3. Keep append-only logs immutable; corrections become new events.
4. Use row-level security for workspace isolation.
5. Keep query keys separate from whole-record storage to preserve forward compatibility.
6. Test migrations verbatim where comments assert exact CHECK text.

**Section sources**
- [packages/db/migrations/0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [packages/db/migrations/0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [packages/db/migrations/0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Testing Frameworks for Plugins

### Unit Testing with Node Test Runner

The repository uses `node --test` as the only test runner. Linters and formatters use Biome. Tests are located alongside packages and apps, typically under `test/`.

For plugins:

- Use ESM with `nodenext`.
- Prefer deterministic assertions over time-based ones.
- Inject clocks, workspace state, and adapters where the default requires a real checkout.
- Keep transport and adapter tests separate from process launch tests.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)

### Mock Providers

The fake provider is the central mock implementation for agent adapter testing. It supports:

- Deterministic event scripts.
- Approval waiting gates.
- Crash simulation.
- Resume support.
- Capability denial.
- Deterministic clock injection.
- Controls for inspecting delivered messages and run positions.

Use it when you need a repeatable lane scenario: progress, approval, file changes, completion, failure, hang, duplicates, crash, cancel, or resume.

**Section sources**
- [packages/agent-core/src/fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)

### Integration Test Utilities

Integration tests cover cross-package flows. The repository includes:

- `tests/integration`: cross-package suites.
- `tests/e2e`: editor-hosted smoke tests.
- `apps/local-agent-bridge/test`: bridge-specific tests.
- Package-level tests under each `packages/*/test`.

Integration tests validate real bridge processes, sockets, and cross-boundary contracts. On Windows, some tests fail because Unix domain sockets and POSIX modes are asserted; the README marks this as expected and instructs contributors not to weaken them.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)

### Adapter Conformance Pattern

Conformance tests should exercise:

1. Detection when unavailable.
2. Capability refusal for unsupported inputs.
3. Normalized event ordering.
4. Graceful vs non-graceful stop.
5. Terminal state semantics.
6. Unknown run handling.
7. Already-finished run handling.

The fake provider exists specifically so these behaviors are proven against the contract, not against a provider's undocumented behavior.

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)

## Step-by-Step Extension Scenarios

### Scenario 1: Implement a Custom Agent Adapter

Goal: integrate a new CLI or server-based AI provider.

Steps:

1. Create a new adapter module under `packages/agent-core/src`.
2. Implement `AgentAdapter` with the six required methods.
3. Declare accurate capabilities based on the provider's documented behavior.
4. Resolve the executable through `PATH` or an explicit path, rejecting unsafe shims.
5. Map provider frames to normalized `AgentEvent` values.
6. Handle structured or coarse events honestly: do not invent structured events if `structuredEvents` is false.
7. Export `createXxxAdapter` and `resolveXxxExecutable`.
8. Register the adapter in the desktop extension's provider registry.
9. Add capability tests using the fake provider pattern.

Common pitfalls:

- Pretending approvals exist when the provider has no approval round trip.
- Treating stdout closure as success when it lacks `session_finished`.
- Inheriting the parent process environment wholesale.
- Exposing transcript text in common event shapes.

**Section sources**
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [packages/agent-core/src/ndjson.ts:1-91](file://packages/agent-core/src/ndjson.ts#L1-L91)
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)

### Scenario 2: Add a New VS Code Command

Goal: add a command visible in the palette and usable by views.

Steps:

1. Add the command ID to `COMMAND_IDS`.
2. Register the handler in the shell activation wiring.
3. Ensure the manifest registers the same ID.
4. Update view items to reference the command.
5. Add a user-facing message for error cases.
6. Test the command through the shell model and integration suite.

Rules:

- Do not hard-code command strings elsewhere.
- Do not throw during activation for bad configuration.
- Keep UI prose out of the contract layer.

**Section sources**
- [apps/desktop-extension/src/shell/commands.ts:1-17](file://apps/desktop-extension/src/shell/commands.ts#L1-L17)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

### Scenario 3: Extend Memory Context Selection

Goal: make a new source of workspace facts available to memory anchors or context previews.

Steps:

1. Decide whether the fact belongs in workspace state, anchors, proposals, or the projection.
2. If it is filesystem-related, extend `collectLocalWorkspaceState` or its injected producer.
3. If it is anchor validation, extend `createAnchorResolver`.
4. If it is proposal transformation, use the import pipeline or a dedicated transformer.
5. Keep the observer and resolver separate: the observer touches files and Git; the resolver is pure.
6. Add tests with injected workspace state and deterministic clocks.

**Section sources**
- [packages/memory-core/src/workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [packages/memory-core/src/freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)
- [apps/desktop-extension/src/shell/activate.ts:1-200](file://apps/desktop-extension/src/shell/activate.ts#L1-L200)

### Scenario 4: Author a Database Migration

Goal: add or evolve persistent schema.

Steps:

1. Create a numbered migration SQL file under `packages/db/migrations`.
2. Include schema-version and purpose comments.
3. Encode invariants as CHECK constraints where branching depends on closed sets.
4. Enable and force row-level security when appropriate.
5. Add indexes only for identified read patterns.
6. Update the adapter/data access layer to consume the new shape.
7. Test migration constraints and RLS policies.

**Section sources**
- [packages/db/migrations/0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [packages/db/migrations/0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [packages/db/migrations/0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Debugging Techniques

### Debugging Agent Adapters

Use the fake provider to reproduce issues without a real provider:

1. Write a script with steps that emit the failing event sequence.
2. Inject a deterministic clock if timestamps matter.
3. Drive approvals through `awaitApproval` steps.
4. Inspect delivered messages through `FakeControl.messages`.
5. Assert the final run state and terminal event ordering.

For real adapters:

- Verify executable resolution before spawning.
- Check capability denial before start/send/resume.
- Watch normalized events, not raw provider output.
- Treat stdout closure without `session_finished` as a crash.

**Section sources**
- [packages/agent-core/src/fake-provider.ts:1-200](file://packages/agent-core/src/fake-provider.ts#L1-L200)
- [packages/agent-core/src/acp.ts:1-184](file://packages/agent-core/src/acp.ts#L1-L184)
- [packages/agent-core/src/ndjson.ts:1-91](file://packages/agent-core/src/ndjson.ts#L1-L91)

### Debugging the Local Bridge

The bridge runs as a separate process behind a Unix socket. Useful checks:

- Confirm the session directory is owned by the current user.
- Confirm the socket path is inside the session directory.
- Check whether another bridge is already listening.
- Review bridge stderr for logged process lifecycle events.
- Verify the allowlisted environment variables reach the child.

Startup errors are designed to be printed without leaking paths.

**Section sources**
- [apps/local-agent-bridge/src/main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [apps/local-agent-bridge/src/process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)

### Debugging VS Code Extension State

Use the shell model to verify derived state:

1. Inspect `deriveShellState` output for workspace and bridge status.
2. Check `shellViewItems` for correct rows and warnings.
3. Confirm command IDs match between manifest and shell.
4. Freeze time for presence expiry and Mission Control derivations.
5. Use the account client wrapper to avoid mixing credentials into logs.

**Section sources**
- [apps/desktop-extension/src/shell/model.ts:1-200](file://apps/desktop-extension/src/shell/model.ts#L1-L200)
- [apps/desktop-extension/src/session/api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

### Debugging Memory Freshness

Use the pure resolver with injected workspace state:

1. Build `LocalWorkspaceState` from observed Git and index facts.
2. Pass memory items with anchors.
3. Assert `FreshnessResult.state` and `reasons`.
4. Separate observer bugs (wrong hashes or paths) from resolver bugs (wrong downgrade logic).
5. Treat `unresolvable` differently from `stale`: absence of proof is not proof of staleness.

**Section sources**
- [packages/memory-core/src/workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [packages/memory-core/src/freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

## Deployment Strategies

### Publishing a VS Code Extension

The desktop extension is a first-party app under `apps/desktop-extension`. When packaging or distributing:

- Keep configuration values small and typed.
- Avoid embedding secrets in the bundle.
- Fail gracefully when optional services like the API are unavailable.
- Dispose shell and host resources in reverse order.
- Publish only public identifiers, not prompts, transcripts, or environment values.

**Section sources**
- [apps/desktop-extension/src/extension.ts:1-80](file://apps/desktop-extension/src/extension.ts#L1-L80)
- [apps/desktop-extension/src/session/mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

### Packaging a Custom Adapter

A custom adapter is usually consumed through the desktop extension's provider registry. To publish it:

1. Publish the adapter package.
2. Add it to the extension's dependency list.
3. Register a factory mapping the provider ID to `createXxxAdapter`.
4. Document the required executable and environment.
5. Ship capability declarations that match actual behavior.
6. Provide unit tests using the fake provider pattern.

Do not ship a generic adapter that pretends all capabilities exist.

**Section sources**
- [apps/desktop-extension/src/session/providers.ts:1-75](file://apps/desktop-extension/src/session/providers.ts#L1-L75)
- [packages/agent-core/src/adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Deploying Memory Extensions

Memory extensions should be deployed as pure transformations or observers:

- Workspace observers run locally and produce hashes and paths.
- Freshness resolvers run locally and compare anchors to observed state.
- Proposal transformers validate and sanitize input.
- Projections remain the single source of truth; caches are rebuilt from the log.

Avoid shipping secret-bearing triples. The MemPalace importer already excludes credential-shaped subjects and objects.

**Section sources**
- [packages/memory-core/src/import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [packages/memory-core/src/workspace-state.ts:1-200](file://packages/memory-core/src/workspace-state.ts#L1-L200)
- [packages/memory-core/src/freshness.ts:1-200](file://packages/memory-core/src/freshness.ts#L1-L200)

### Deploying Database Changes

Database migrations are shipped as SQL and applied by the migration executor. Best practices:

- Make migrations additive where possible.
- Use CHECK constraints to encode business invariants.
- Keep event schemas open and closed sets closed.
- Preserve auditability: corrections become new events.
- Test RLS policies and cascade behavior.
- Version migrations consistently with schema expectations.

**Section sources**
- [packages/db/migrations/0013_memory.sql:1-190](file://packages/db/migrations/0013_memory.sql#L1-L190)
- [packages/db/migrations/0015_lane_events.sql:1-68](file://packages/db/migrations/0015_lane_events.sql#L1-L68)
- [packages/db/migrations/0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

## Conclusion

CodeHaven’s plugin and extension model is built around narrow, testable contracts:

- The agent adapter contract separates provider protocols from lane orchestration through six methods and a capability manifest.
- The VS Code extension framework separates shell state, view derivation, bridge transport, and mission control from provider details.
- The memory core separates workspace observation, anchor freshness, projection, and persistence into distinct layers.
- Database migrations encode structural invariants and append-only semantics so history remains auditable.

The strongest guidance in this codebase is honesty: adapters declare what they can do, refusals are explicit, events distinguish finish from crash, workspace observation stays local, and UI models exclude sensitive agent content. Extending any of these layers is safest when the extension preserves those boundaries rather than bypassing them.