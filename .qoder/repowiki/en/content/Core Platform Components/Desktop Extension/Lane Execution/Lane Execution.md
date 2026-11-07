# Lane Execution

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [nextsteps.md](file://nextsteps.md)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [process.ts](file://packages/agent-core/src/process.ts)
- [index.ts](file://packages/agent-core/src/index.ts)
- [lane-events.ts](file://packages/contracts/src/lane-events.ts)
- [lane-start.ts](file://apps/desktop-extension/src/session/lane-start.ts)
- [lane-run.ts](file://apps/desktop-extension/src/session/lane-run.ts)
- [agent-transport.ts](file://apps/desktop-extension/src/session/agent-transport.ts)
- [lane-events-producer.ts](file://apps/desktop-extension/src/session/lane-events-producer.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [process-registry.ts](file://apps/local-agent-bridge/src/process-registry.ts)
- [agent-process.ts](file://apps/local-agent-bridge/src/agent-process.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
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
This document explains the lane execution system that manages isolated agent workstreams. A lane is a person’s local agent run backed by a dedicated Git worktree, coordinated through a session and surfaced in Mission Control. The lifecycle covers:

- Agent startup and capability detection.
- Lane creation and local worktree provisioning.
- Agent launch inside an approved working directory with explicit human approval.
- Real-time event production, durable storage, and replay.
- Transport layer boundaries between the extension, bridge server, OS process registry, and adapters.
- Error handling, timeout management, and resource cleanup.

The repository README states that this monorepo contains the platform components; the `vscode/` tree is vendored reference material and must not be imported from here. The next-steps document records what is proven versus written for each increment and confirms that the bridge launches and stops real processes while the API owns sessions, lanes, and lane events.

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [nextsteps.md:1-200](file://nextsteps.md#L1-L200)

## Project Structure
Lane execution spans four layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Extension session layer | Composes lane start, lane run, transport, and event production | `lane-start.ts`, `lane-run.ts`, `agent-transport.ts`, `lane-events-producer.ts` |
| Local agent bridge | Authenticates NDJSON IPC, spawns processes, manages worktrees and snapshots | `server.ts`, `process-registry.ts`, `agent-process.ts` |
| Agent core | Defines the adapter contract, process port, and provider-neutral types | `adapter.ts`, `process.ts`, `index.ts` |
| API lane-event service | Validates, authorizes, stores, and replays durable lane events | `lane-events.ts` |
| Contracts | Zod schemas for lane-event envelopes, records, replays, and conflicts | `lane-events.ts` |

```mermaid
graph TB
  subgraph "Desktop Extension"
    LS["Lane Start<br/>lane-start.ts"]
    LR["Lane Run<br/>lane-run.ts"]
    AT["Agent Transport<br/>agent-transport.ts"]
    LEP["Event Producer<br/>lane-events-producer.ts"]
    MC["Mission Control Model<br/>mission-control.ts"]
  end

  subgraph "Local Agent Bridge"
    BS["Bridge Server<br/>server.ts"]
    PR["Process Registry<br/>process-registry.ts"]
    AP["Process Port Adapter<br/>agent-process.ts"]
  end

  subgraph "Agent Core"
    AC["Adapter Contract<br/>adapter.ts"]
    PP["Process Port Types<br/>process.ts"]
  end

  subgraph "API"
    LES["Lane Event Service<br/>lane-events.ts"]
  end

  subgraph "Contracts"
    CE["Lane Event Schemas<br/>lane-events.ts"]
  end

  LS --> LR
  LR --> AT
  LR --> LEP
  AT --> BS
  BS --> PR
  AP --> PR
  LR --> AC
  AC --> PP
  LEP --> CE
  LEP --> LES
  MC --> LES
```

**Diagram sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [process.ts:1-28](file://packages/agent-core/src/process.ts#L1-L28)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

## Core Components
The lane execution system is composed around six responsibilities:

| Component | Purpose | Important behavior |
|---|---|---|
| Lane start | Authorizes a lane join and provisions its local worktree | Joining occurs before any local filesystem work; failure phases are `join`, `create`, `verification`, `attachment`. |
| Lane run | Detects the provider, joins the lane, provisions the worktree, launches the agent, and posts events | Detection happens before joining; launch requires human approval; one `runId` per execution. |
| Agent transport | Bridges adapter calls to the bridge server | Filters environment variables against a closed allowlist; enforces confirmation before spawning. |
| Event producer | Maps normalized adapter events to durable lane-event envelopes | Preserves provider timestamps and assigns stable idempotency keys per retry. |
| Bridge process registry | Spawns child processes and manages their lifecycle | Uses argument arrays, cwd containment, explicit environment, SIGTERM then SIGKILL. |
| Lane-event service | Stores and replays agent activity | Separate from coordination activity; only the lane actor may append. |

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

## Architecture Overview
The lane lifecycle has two major flows: creation and execution.

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant LS as "Lane Start"
    participant LR as "Lane Run"
    participant AT as "Agent Transport"
    participant BS as "Bridge Server"
    participant PR as "Process Registry"
    participant AC as "Adapter"
    participant LES as "Lane Event Service"

    Caller->>LS: "Start lane"
    LS->>Caller: "Join lane via API"
    LS-->>LR: "Handoff with verified worktree"
    Caller->>LR: "Run lane with reviewed package"
    LR->>AC: "Detect provider"
    LR->>AT: "Create confirmed process port"
    AT->>BS: "Launch agent (approved cwd)"
    BS->>PR: "Spawn child process"
    PR-->>BS: "Process handle"
    BS-->>AT: "Agent ID and stdout stream"
    AT-->>LR: "Adapter start result"
    LR->>LES: "Post normalized event envelope"
    LES-->>LR: "Accepted record"
    Note over LR,LES: "One event at a time; first accepted post triggers UI update"
```

**Diagram sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

## Detailed Component Analysis

### Lane Creation Workflow
Lane creation is split into authorization and local provisioning:

1. The caller asks the API to join the lane under the requested provider and capabilities.
2. On success, the extension prepares the lane’s local worktree through the bridge.
3. The bridge creates and verifies the worktree.
4. The handoff returns the lane identifier, workspace root, and confirmed working directory.

Key rules:

- Joining precedes local work because it checks workspace permission and session membership.
- A failed join performs no bridge work.
- A failed provisioning does not rejoin the lane.
- The only working directory reported comes from the bridge’s verified handoff.

```mermaid
flowchart TD
  Start(["Start lane request"]) --> Join["Call joinLane on API client"]
  Join --> JoinOk{"Join succeeded?"}
  JoinOk -->|No| FailJoin["Return phase 'join'"]
  JoinOk -->|Yes| Provision["prepareLaneStart"]
  Provision --> ProvisionOk{"Provision succeeded?"}
  ProvisionOk -->|No| FailProvision["Return provision phase and message"]
  ProvisionOk -->|Yes| Handoff["Return ready handoff"]
```

**Diagram sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

### Agent Startup Process
Agent startup is intentionally strict about order, environment, and approval:

1. The lane run builds an adapter over a bridge-backed process port.
2. It asks the adapter to detect whether the provider exists and can run locally.
3. It requests the adapter’s capability manifest before joining the lane.
4. It joins the lane using the actual provider identity and declared capabilities.
5. It asks a human to approve the exact command before any child process starts.
6. It launches the adapter with rendered instructions and the verified worktree path.

Environment security:

- Environment names come from a closed allowlist.
- Values are taken from the host environment or an injected map.
- Adapter-provided values win within the allowed set.
- The bridge refuses any variable name not on the list.

```mermaid
flowchart TD
  BuildPort["Build confirmed process port"] --> Detect["Adapter.detect()"]
  Detect --> Available{"Provider available?"}
  Available -->|No| ProviderMissing["Return 'detection' failure"]
  Available -->|Yes| Capabilities["Adapter.capabilities()"]
  Capabilities --> Join["startLane with provider and capabilities"]
  Join --> Approved{"Human approved launch?"}
  Approved -->|No| ApprovalDenied["Return 'approval_denied'"]
  Approved -->|Yes| Launch["Adapter.start with reviewed instructions"]
```

**Diagram sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)

### Execution Lifecycle Management
Once the adapter starts successfully, the lane run owns a single event stream:

- A CodeHaven `runId` is minted once per execution.
- Each normalized event is wrapped in a lane-event envelope with a stable idempotency key and a producer-owned `runSequence`.
- Events are posted one at a time; the loop awaits each successful append before reading the next event.
- The first accepted event triggers the `onFirstPost` callback so the watching surface knows data is available.
- Any refusal or broken stream turns into an unreported-error outcome.

The adapter contract defines the event stream as non-throwing: provider failures become `session_finished(failed)`, and crashes emit `session_error` without necessarily emitting a finish.

```mermaid
flowchart TD
  StartStream["Start adapter event stream"] --> NextEvent["Read next normalized event"]
  NextEvent --> Envelope["Wrap in lane-event envelope"]
  Envelope --> Append["Append to lane-event service"]
  Append --> Ack{"Append accepted?"}
  Ack -->|No| Unreported["Throw LaneEventsUnreported"]
  Ack -->|Yes| Count["Increment delivered count"]
  Count --> First{"First accepted event?"}
  First -->|Yes| Notify["Invoke onFirstPost"]
  First -->|No| More{"More events?"}
  Notify --> More
  More -->|Yes| NextEvent
  More -->|No| Done["Resolve posted promise with delivered count"]
```

**Diagram sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Event Production System
The event production system separates three concerns:

1. **Normalization:** Adapters produce normalized `AgentEvent` values.
2. **Envelope construction:** The producer adds `eventId`, `runId`, and `runSequence` while preserving provider fields.
3. **Durable delivery:** The API validates ownership, scope, shape, and idempotency before storing.

Important properties:

- `eventId` is the immutable idempotency key.
- `runId` identifies the producer’s execution.
- `runSequence` is the producer’s ordered counter starting at 1 for each run.
- `occurredAt` remains the provider timestamp, not the producer clock.
- Rejected payloads are never echoed back to clients.

```mermaid
classDiagram
  class AgentEvent {
    +type
    +agentState
    +occurredAt
    +detail?
    +changedPaths?
  }

  class LaneEventEnvelope {
    +eventId
    +runId
    +runSequence
    +type
    +agentState
    +occurredAt
    +detail?
    +changedPaths?
  }

  class LaneEventRecord {
    +eventId
    +runId
    +runSequence
    +type
    +agentState
    +occurredAt
    +detail?
    +changedPaths?
    +laneSequence
    +recordedAt
  }

  AgentEvent <.. LaneEventEnvelope : "spread fields"
  LaneEventEnvelope <.. LaneEventRecord : "add server-side cursors"
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

### Transport Layer
The transport layer connects the extension’s adapters to the bridge server:

| Boundary | Direction | Mechanism | Security / Constraints |
|---|---:|---|---|
| Extension → Bridge | Request/response | NDJSON over a Unix socket | Handshake token required before handlers run |
| Bridge → OS | Child process | Node `spawn` with argument array | No shell, cwd resolved and checked inside approved workspace |
| Bridge → Extension | Push frames | `agent.stdout` and `agent.exit` events | Line length limit enforced; overflow stops the process |
| Extension → Adapter | Process port | `AgentProcessPort` interface | Environment filtered against closed allowlist |
| Adapter → Adapter stream | In-process | Async iterable | Non-throwing; termination is represented by events |

The bridge server owns launched processes and terminates them when the connection closes. Interactive agent output is relayed line-by-line, and excessively long lines cause the run to stop rather than silently truncate a structured message.

```mermaid
sequenceDiagram
  participant Ext as "Extension Adapter"
  participant Port as "AgentProcessPort"
  participant Bridge as "Bridge Server"
  participant Reg as "Process Registry"
  participant Child as "Agent Child Process"

  Ext->>Port: "launch(executable, args, cwd, env)"
  Port->>Bridge: "launchAgent(frame)"
  Bridge->>Reg: "launchInteractive"
  Reg->>Child: "spawn(args, cwd, env)"
  Child-->>Reg: "stdout pipe"
  Reg-->>Bridge: "process handle"
  Bridge-->>Ext: "agentId"
  Ext->>Port: "writeLine(line)"
  Port->>Bridge: "writeAgent(agentId, line)"
  Bridge->>Child: "stdin.write(line)"
  Child-->>Bridge: "stdout chunks"
  Bridge-->>Ext: "agent.stdout frames"
  Child-->>Bridge: "exit"
  Bridge-->>Ext: "agent.exit frame"
```

**Diagram sources**
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)

**Section sources**
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)

### Relationship Between Lanes, Agents, and Git Worktrees
A lane is a logical workstream. An agent is the concrete adapter running in that lane. A Git worktree provides isolation:

- The lane is joined on the server before local resources are created.
- The worktree is provisioned by the bridge after the lane join succeeds.
- The adapter runs inside the bridge-verified worktree path, not the shared checkout.
- The bridge’s worktree manager maps errors such as dirty state, detached HEAD, unsafe paths, stale bases, and recovery requirements to typed error envelopes.
- Mission Control surfaces worktree state as `ready`, `managed`, `shared-checkout`, `missing`, `cleanup_pending`, or `unknown`.

```mermaid
erDiagram
  SESSION ||--o{ LANE : "owns"
  LANE ||--|| WORKTREE : "has verified cwd"
  LANE ||--o{ AGENT_RUN : "executes"
  AGENT_RUN ||--o{ LANE_EVENT : "produces"

  SESSION {
    uuid sessionId PK
    string state
  }

  LANE {
    uuid laneId PK
    string actorId
    string providerId
  }

  WORKTREE {
    string cwd
    string branch
    string baseCommit
    enum state
  }

  AGENT_RUN {
    uuid runId PK
    string providerRunId
  }

  LANE_EVENT {
    uuid eventId PK
    uuid runId
    int runSequence
    int laneSequence
    enum type
    enum agentState
  }
```

**Diagram sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)

**Section sources**
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)

### Examples

#### Starting a Lane
To start a lane:

1. Resolve the adapter and its provider identity.
2. Call `startLane` with workspace, session, lane identifier, label, base commit, provider identifier, and capabilities.
3. If the join and provisioning succeed, use the returned handoff to launch the agent.
4. Use the context preview package’s rendered instructions as the agent’s instructions.

Failure should be treated as a fixed-phase message rather than parsed prose.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

#### Monitoring Execution Progress
Monitoring uses two channels:

- **Durable lane events:** Clients call the lane-event replay route with `after` and `limit`. The response includes events, a `nextCursor`, the lane’s latest sequence, and a `caughtUp` flag.
- **Mission Control model:** Presents lane status, last durable event, worktree state, snapshot status, and termination reason.

The replay cursor is based on `laneSequence`, which is assigned by the server after storage.

**Section sources**
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

#### Handling Lane Events
When consuming lane events:

- Treat `forbidden`, `not_found`, `invalid`, and `session_closed` as hard failures.
- Treat `conflict` responses according to the conflict reason:
  - `event_id_reused`: same idempotency key with different content.
  - `run_sequence_conflict`: wrong producer sequence.
  - `lane_left`: new event for a terminal lane.
- Do not retry blindly; inspect the conflict code.
- Use `caughtUp` to decide whether polling or streaming can stop.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

## Dependency Analysis
The following diagram shows how lane execution depends on contracts, adapters, bridge, and the API:

```mermaid
graph LR
  Contracts["Contracts<br/>lane-events.ts"] --> Producer["Event Producer<br/>lane-events-producer.ts"]
  Contracts --> AdapterContract["Adapter Contract<br/>adapter.ts"]
  AdapterContract --> LaneRun["Lane Run<br/>lane-run.ts"]
  LaneRun --> LaneStart["Lane Start<br/>lane-start.ts"]
  LaneRun --> Transport["Agent Transport<br/>agent-transport.ts"]
  Transport --> BridgeServer["Bridge Server<br/>server.ts"]
  BridgeServer --> ProcessRegistry["Process Registry<br/>process-registry.ts"]
  Producer --> ApiService["Lane Event Service<br/>lane-events.ts"]
```

**Diagram sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events-producer.ts:1-37](file://apps/desktop-extension/src/session/lane-events-producer.ts#L1-L37)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

Coupling notes:

- The lane run composes many seams but keeps failure phases explicit.
- The adapter contract is thin; provider-specific behavior lives in adapters, not in the lane runner.
- The bridge server owns OS-level process lifecycles and isolates them behind NDJSON frames.
- The lane-event service is decoupled from the coordination activity log.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

## Performance Considerations
- **One event at a time:** The lane run awaits each append before reading the next event, preserving server-side ordering and avoiding duplicate posting.
- **Bounded replay pages:** The lane-event replay limit prevents large page sizes from being accepted.
- **Line-oriented transport:** The bridge relays newline-delimited lines, matching adapters that consume line streams.
- **Process cleanup:** The registry tracks spawned children and removes them on exit; termination is parallelized across all tracked processes.
- **No source on the wire:** Context assembly avoids sending repository source to the backend; the agent receives only reviewed instructions.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Lane Start Fails Before Worktree Creation
Check whether the failure phase is `join`. This means the API rejected the lane join due to authorization, missing session, or invalid input. No bridge work was performed.

**Section sources**
- [lane-start.ts:1-98](file://apps/desktop-extension/src/session/lane-start.ts#L1-L98)

### Provider Is Missing or Cannot Be Detected
Detection failure means the adapter could not determine whether the provider is installed. The lane run returns a `detection` failure and does not create a lane row. Capability checking occurs before joining to avoid orphaned lanes.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)

### Launch Was Not Approved
If the human denies the launch presentation, the run returns `approval_denied`. No process starts, and no event stream begins.

**Section sources**
- [agent-transport.ts:1-272](file://apps/desktop-extension/src/session/agent-transport.ts#L1-L272)
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### Events Are Not Recorded
If the event producer throws `LaneEventsUnreported`, either the envelope mapping failed, the append was refused, or the stream broke. The run treats this as an unrecoverable delivery failure for that tail.

**Section sources**
- [lane-run.ts:1-300](file://apps/desktop-extension/src/session/lane-run.ts#L1-L300)

### Duplicate or Out-of-Order Events
Inspect the lane-event conflict:

- `event_id_reused`: reuse the original idempotency key only if the envelope content is identical.
- `run_sequence_conflict`: reset the producer sequence to the expected next value for that run.
- `lane_left`: do not send new events; a terminal lane accepts nothing new.

**Section sources**
- [lane-events.ts:1-114](file://packages/contracts/src/lane-events.ts#L1-L114)
- [lane-events.ts:1-309](file://apps/api/src/lane-events.ts#L1-L309)

### Child Process Hangs After Stop
The process registry sends SIGTERM first and waits up to the configured grace period before issuing SIGKILL. If the child cannot close, the stop settles with the signal sent.

**Section sources**
- [process-registry.ts:1-277](file://apps/local-agent-bridge/src/process-registry.ts#L1-L277)

### Worktree Errors During Lane Creation
Bridge worktree errors include dirty repositories, detached HEAD, unsafe paths, stale bases, missing objects, and recovery-required states. These are mapped to typed error envelopes rather than raw Git output.

**Section sources**
- [server.ts:1-450](file://apps/local-agent-bridge/src/server.ts#L1-L450)

## Conclusion
The lane execution system separates concerns cleanly:

- Lane start handles authorization and worktree provisioning.
- Lane run orchestrates detection, approval, launch, and durable event streaming.
- The transport layer isolates adapter calls from the bridge server.
- The bridge server owns OS process lifecycles with strict cwd and environment controls.
- The lane-event service provides durable, authorized, and replayable agent activity separate from coordination state.
- Mission Control presents derived lane status without carrying prompts, transcripts, or source text.

Together, these components provide isolated agent workstreams, secure process execution, and observable execution history tied to Git-backed lanes.

[No sources needed since this section summarizes without analyzing specific files]