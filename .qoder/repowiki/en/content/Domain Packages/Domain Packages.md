# Domain Packages

<cite>
**Referenced Files in This Document**   
- [README.md](file://README.md)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [adapter.ts](file://packages/agent-core/src/adapter.ts)
- [index.ts (agent-core)](file://packages/agent-core/src/index.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [lanes.ts](file://packages/collaboration-domain/src/lanes.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [session-start.ts](file://packages/context-core/src/session-start.ts)
- [memory-context.ts](file://packages/context-core/src/memory-context.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [search.ts](file://packages/index-core/src/search.ts)
- [migrate.ts](file://packages/db/src/migrate.ts)
- [psql.ts](file://packages/db/src/psql.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Pure Domain Package Philosophy](#pure-domain-package-philosophy)
4. [Core Components](#core-components)
5. [Architecture Overview](#architecture-overview)
6. [Detailed Component Analysis](#detailed-component-analysis)
7. [Dependency Analysis](#dependency-analysis)
8. [Performance Considerations](#performance-considerations)
9. [Troubleshooting Guide](#troubleshooting-guide)
10. [Conclusion](#conclusion)

## Introduction
CodeHaven is a VS Code-derived desktop IDE where people and locally run coding agents collaborate in shared, Git-backed sessions. The platform's design separates coordination from data: the backend coordinates claims, handoffs, plans, memory metadata, and review state, but it never receives repository source code, prompts, transcripts, or provider credentials. Source moves through Git; coordination moves through durable events.

The `packages/` directory holds reusable domain packages that can be composed into higher-level services such as the local agent bridge, the editor extension, and the eventual platform backend. Each package owns one slice of responsibility and exposes stable interfaces rather than coupling to filesystems, databases, networks, or process launchers. This makes them testable, replaceable, and portable across application layers.

## Project Structure
At the heart of this documentation are six domain packages plus supporting architecture documents:

| Package | Responsibility | I/O Boundary |
|---|---|---|
| `collaboration-domain` | Coordination engine, lanes, resource overlap, handoffs, checkpoints | Pure domain; mutation returns events |
| `memory-core` | Event replay, persistent knowledge anchors, conflict detection, graph projection | Pure domain; depends only on contracts and crypto |
| `context-core` | Intelligent context selection, preview assembly, agent-start package | Pure domain; composes memory and index results |
| `index-core` | Local file scanning, chunking, FTS5 search, store interface | Bridges to Node filesystem and SQL via typed adapters |
| `agent-core` | Agent adapter contract, capability discovery, fake provider, transport helpers | Contracts only; does not start processes |
| `db` | Versioned migrations and Postgres helper driver | Bridges to filesystem and `psql` |

```mermaid
graph TB
  subgraph "Domain Packages"
    CD["collaboration-domain<br/>coordination engine"]
    MC["memory-core<br/>event replay & conflicts"]
    CC["context-core<br/>context selection & preview"]
    IC["index-core<br/>scan, chunk, FTS5"]
    AC["agent-core<br/>adapter contract"]
    DB["db<br/>migrations & psql"]
  end

  subgraph "Contracts"
    CT["@codehaven/contracts<br/>shared types & schemas"]
  end

  subgraph "Applications"
    API["apps/api"]
    BRIDGE["apps/local-agent-bridge"]
    EXT["apps/desktop-extension"]
  end

  CT --> CD
  CT --> MC
  CT --> CC
  CT --> IC
  CT --> AC

  CD --> CC
  MC --> CC
  IC --> CC

  CC --> AC
  CC --> DB

  API --> CD
  API --> MC
  API --> CC
  API --> DB

  BRIDGE --> AC
  BRIDGE --> IC
  BRIDGE --> CC
```

**Diagram sources**
- [README.md:1-121](file://README.md#L1-L121)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Pure Domain Package Philosophy
A pure domain package contains business logic without owning infrastructure concerns:

- It does not open sockets, read configuration files, or connect directly to PostgreSQL unless it is explicitly the database package.
- It does not decide which agent provider to launch; it describes what providers can do.
- It does not assume how events are persisted; it emits structured events and snapshots.
- It rejects invalid inputs with explicit codes instead of throwing for expected failures.
- It is deterministic when given deterministic inputs: time, IDs, and randomness come from injected factories.

This separation has three practical benefits:

1. **Testability:** Tests can supply fake engines, stores, drivers, and providers without mocking global state.
2. **Reusability:** The same memory replay logic can be used by the bridge, the extension, and the platform.
3. **Safety:** Sensitive boundaries—source code, transcripts, credentials, and provider tokens—stay at application edges.

The data flow document reinforces this boundary: the platform receives workspace, session, plan, comment, memory, activity, snapshot, and Git metadata, but not repository source, prompts, transcripts, shell output, or credentials.

**Section sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)

## Core Components
Each package contributes a well-defined component to the system:

| Package | Key Types / Interfaces | Primary Outcome |
|---|---|---|
| `collaboration-domain` | `CoordinationEngine`, `LaneRegistry`, `IntentInput`, `ResourceRequest`, `HandoffInput`, `CheckpointDecisionInput` | Events, lane membership, and resource coordination |
| `memory-core` | `MemoryProjection`, `MemorySnapshot`, `detectConflicts` | Deterministic replay of memory events and conflict sets |
| `context-core` | `buildAgentStartMemoryPackage`, `attachLocalContext`, `rankMemory`, `MEMORY_PROMPT_SECTIONS` | A bounded, reviewed prompt package and context manifest |
| `index-core` | `scanRepository`, search options, `IndexStore`, `IndexChunk` | Safe file enumeration and ranked retrieval results |
| `agent-core` | `AgentAdapter`, `AgentDetection`, `AgentRun`, `AgentOutcome`, `fakeScripts` | Provider-agnostic agent lifecycle and capability enforcement |
| `db` | `applyMigrations`, `createPsqlDriver`, `MigrationExecutor`, `PsqlDriver` | Versioned schema evolution and atomic migration execution |

**Section sources**
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [memory-context.ts:1-200](file://packages/context-core/src/memory-context.ts#L1-L200)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

## Architecture Overview
The packages compose into higher-level services along trust and I/O boundaries:

```mermaid
sequenceDiagram
    participant User as "User"
    participant Extension as "Desktop Extension"
    participant Bridge as "Local Agent Bridge"
    participant Context as "Context-Core"
    participant Memory as "Memory-Core"
    participant Index as "Index-Core"
    participant Coord as "Collaboration-Domain"
    participant Adapter as "Agent-Core Adapter"
    participant DB as "DB Migrations"

    User->>Extension: Start agent for a lane
    Extension->>Bridge: Launch approved agent process
    Bridge->>Index: Scan and search local checkout
    Index-->>Bridge: Indexed files and hits
    Bridge->>Memory: Replay memory events
    Memory-->>Bridge: Snapshot, freshness, conflicts
    Bridge->>Context: Select memory + build preview
    Context-->>Bridge: Agent-start memory package
    Bridge->>Coord: Publish intent / claim resources
    Coord-->>Bridge: Events and lane state
    Bridge->>Adapter: Start with rendered instructions
    Adapter-->>Bridge: Run handle, normalized events
    Bridge->>DB: Apply migrations (platform bootstrap)
    DB-->>Bridge: Applied versions
```

**Diagram sources**
- [data-flow.md:1-134](file://docs/architecture/data-flow.md#L1-L134)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

## Detailed Component Analysis

### Collaboration Domain: Coordination Engine and Handoffs
The collaboration domain package models who wants to change what, who controls it, and how work moves between lanes. Its main surface is the `CoordinationEngine`, which accepts intents, resource requests, handoffs, pauses, checkpoint decisions, and durable event streams.

Key responsibilities:
- Convert user or agent intentions into immutable coordination events.
- Enforce resource overlap rules so two actors cannot silently overwrite each other's work.
- Track lane membership and per-lane agent status separately from coordination state.
- Produce snapshots and event tails for persistence and replay.

```mermaid
classDiagram
    class CoordinationEngine {
        +publishIntent(input) CoordinationResult
        +requestResources(input) CoordinationResult
        +releaseClaim(claimId, laneId) CoordinationResult
        +approveClaim(claimId, laneId, approverId) CoordinationResult
        +publishHandoff(input) CoordinationResult
        +pauseLane(input) CoordinationResult
        +decideCheckpoint(input) CoordinationResult
        +applyEvents(events) CoordinationResult
        +snapshot() CoordinationSnapshot
        +eventsAfter(sequence) readonly CoordinationEvent[]
    }

    class LaneRegistry {
        +join(input) LaneResult
        +leave(laneId) LaneResult
        +setAgentStatus(laneId, status) LaneResult
        +lane(laneId) LaneRecord
        +lanes() readonly LaneRecord[]
    }

    class IntentInput {
        +actorId
        +laneId
        +resources
        +expectedChecks
    }

    class ResourceRequest {
        +intentId
        +actorId
        +laneId
        +resources
    }

    class HandoffInput {
        +fromLaneId
        +toLaneId
        +resourceKeys
        +checks
        +unresolvedCodes
    }

    CoordinationEngine --> IntentInput : "consumes"
    CoordinationEngine --> ResourceRequest : "consumes"
    CoordinationEngine --> HandoffInput : "consumes"
    LaneRegistry ..> CoordinationEngine : "membership seam"
```

**Diagram sources**
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

Usage pattern:
1. An actor publishes an `IntentInput` describing desired resources.
2. Another actor requests those resources; overlapping keys become claims.
3. Approvals move waiting claims to granted state.
4. Handoffs transfer control between lanes while preserving checks.
5. Checkpoints pause work with evidence and later resume after decision.
6. The engine never mutates caller input; internal cloning prevents accidental aliasing.

Error handling:
- Mutations return `ok`, `rejected`, `conflict`, or `waiting` results instead of throwing for expected conditions.
- Private payloads are rejected before validation, protecting sensitive fields.
- Authorization beyond actor identity and lane ownership remains in higher layers.

**Section sources**
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)

### Memory Core: Persistent Knowledge Anchors and Conflict Detection
Memory core turns a stream of validated memory events into a deterministic projection of items, claims, entities, edges, and conflicts. It is intentionally free of network, database, and filesystem access.

Key responsibilities:
- Enforce strict event sequencing: duplicates are ignored, gaps and out-of-order events are rejected.
- Build claims from proposed, approved, edited, refreshed, superseded, stale, archived, and conflict events.
- Detect competing claims with the same subject and predicate but different objects.
- Project a rebuildable memory graph from items and claims.
- Compute freshness against workspace state such as head commit, file hashes, and changed paths.

```mermaid
flowchart TD
  Start(["Apply Memory Event"]) --> ValidateScope["Reject private or scoped memory outside allowed scope"]
  ValidateScope --> ValidateSequence["Check eventId and sequence number"]
  ValidateSequence --> IsContent{"Content-changing event?"}
  IsContent -->|Yes| UpdateItem["Update or create MemoryItem"]
  IsContent -->|No| Transition["Apply transition: reject, supersede, refresh,<br/>stale, conflict, archive"]
  UpdateItem --> RebuildClaims["Replace claims derived from the item"]
  Transition --> RebuildClaims
  RebuildClaims --> DetectConflicts["Group active claims by subject and predicate"]
  DetectConflicts --> CreateSets["Create MemoryConflictSet for competing objects"]
  CreateSets --> Snapshot(["Return ProjectionResult"])
```

**Diagram sources**
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

Data model highlights:
- `MemorySnapshot` includes items, claims, entities, edges, conflicts, and sequence cursors.
- `ProjectionResult` uses explicit rejection codes such as `duplicate_event`, `event_id_reuse`, `sequence_gap`, `out_of_order`, and `private_scope`.
- Conflict sets group competing active claims and carry deterministic identifiers based on workspace, subject, and predicate.

Complexity considerations:
- Scanning active claims to detect conflicts is linear in the number of active claims.
- Claim key derivation and map-based storage make lookup and replacement operations close to constant time.
- Graph projection is recomputed on demand rather than persisted, keeping authority in the event log.

**Section sources**
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

### Context Core: Intelligent Context Selection and Preview Assembly
Context core builds the artifact sent to an agent at the start of a run: rendered instructions, approved memory, a context manifest, and a reproducible prompt hash. It composes memory selection with local index hits and preview removals.

Key responsibilities:
- Rank and select memory items using scope precedence, kind precedence, anchor overlap, confidence, recency, and deterministic ID ordering.
- Render a fixed-memory operating prompt that treats memory as evidence, not unquestionable authority.
- Assemble a context manifest that names where local index hits came from without pasting source excerpts into the prompt.
- Support server-built packages with client-side attachment of local index hits.
- Keep excluded entries traceable so users understand why memory was withheld.

```mermaid
flowchart TD
  Options(["AgentStartOptions"]) --> SelectMemory["Select memory by policy, scope, rank, and freshness"]
  SelectMemory --> BuildPreview["Build context preview with memory and index hits"]
  BuildPreview --> ApplyRemovals["Apply removed memory IDs and hit IDs"]
  ApplyRemovals --> ApprovedMemory["Build approved memory manifest"]
  ApprovedMemory --> RenderPrompt["Render memory instructions"]
  RenderPrompt --> Manifest["Build context manifest from kept hits"]
  Manifest --> Hash["Hash rendered instructions"]
  Hash --> Package(["AgentStartMemoryPackage"])
```

**Diagram sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [memory-context.ts:1-200](file://packages/context-core/src/memory-context.ts#L1-L200)

Important design constraints:
- The prompt is the memory channel; source text excerpts belong in the context preview, not the prompt.
- Memory proposals must remain evidence-shaped and unapproved until authorized.
- The prompt version, maximum items, and maximum bytes are pinned constants.
- Scope policy is required; callers cannot fall back to granting everything.

**Section sources**
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [memory-context.ts:1-200](file://packages/context-core/src/memory-context.ts#L1-L200)

### Index Core: Local File Scanning and FTS5 Search
Index core provides safe local indexing and retrieval. It does not parse `.gitignore`; ignoring is a closed policy. It does not extract symbols itself; symbol support is part of the store interface. It bounds every scan and every excerpt.

Key responsibilities:
- Walk a repository root without following symlinks.
- Report skipped paths with reasons rather than failing silently.
- Hash file contents and record size and modification time.
- Parse queries safely into FTS5 expressions.
- Rank hits by exact path, symbol, name match, full-text search, and recent session.
- Return bounded excerpts with accurate line ranges.

```mermaid
flowchart TD
  Root(["Scan root"]) --> List["Read directory entries"]
  List --> Filter["Skip non-regular files and ignored directories"]
  Filter --> Limit{"Under max files?"}
  Limit -->|No| Truncated["Mark truncated and stop walk"]
  Limit -->|Yes| Stat["Stat file and apply ignore policy"]
  Stat --> Read["Read file bytes"]
  Read --> Hash["Compute sha256 content hash"]
  Hash --> AddFile["Append IndexedFile"]
  AddFile --> Next["Continue walk"]
  Truncated --> Result(["ScanResult"])
  Next --> Result
```

**Diagram sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

Search behavior:
- Queries are tokenized and rebuilt into safe FTS5 terms.
- Path-shaped queries prioritize files named by the user.
- Symbol matches outrank generic name matches because they point to lines.
- Excerpts are limited both by surrounding lines and by a hard character cap.
- Hit IDs stay readable when possible and fall back to a short hash for deep paths.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [search.ts:1-200](file://packages/index-core/src/search.ts#L1-L200)

### Agent Core: Provider Adapter Contracts and Capability Discovery
Agent core defines the common contract between CodeHaven and local agent providers. It exports the adapter interface, capability enforcement, normalized events, a JSON-lines transport helper, and concrete adapters for OpenCode, Codex, and Claude Code, plus a deterministic fake provider for tests.

Key responsibilities:
- Define `AgentAdapter` with detection, capabilities, start, send, stop, and events.
- Enforce optional features through a capability manifest: model selection, resuming runs, approvals, and structured events.
- Distinguish provider failure from normal cancellation.
- Prevent adapters from inventing capabilities or events they did not declare.
- Keep process launching separate from the adapter contract.

```mermaid
classDiagram
    class AgentAdapter {
        +providerId
        +detect() Promise~AgentDetection~
        +capabilities() Promise~AgentCapabilityManifest~
        +start(input) Promise~AgentOutcome~AgentRun~~
        +send(input) Promise~AgentOutcome~void~~
        +stop(input) Promise~AgentOutcome~AgentStopResult~~
        +events(run) AsyncIterable~AgentEvent~
    }

    class AgentDetection {
        +available
        +version
    }

    class AgentRun {
        +runId
    }

    class AgentOutcome~T~ {
        +ok
        +value
        +reason
    }

    class FakeProvider {
        +scripted responses
        +test fixtures
    }

    AgentAdapter <.. FakeProvider : "reference implementation"
```

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

Capability enforcement:
- Required capabilities map optional inputs like model, resume, and approval to declared provider abilities.
- Events emitted by coarse providers are restricted to session start, finish, and error.
- Refusal reasons are machine-readable codes, not provider-specific messages.

**Section sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [index.ts:1-44](file://packages/agent-core/src/index.ts#L1-L44)

### DB: Migrations and SQL Helpers
The `db` package owns schema evolution and a minimal Postgres driver used by migration tooling. It does not implement application query logic.

Key responsibilities:
- Discover migration files matching a versioned naming convention.
- Reject malformed or duplicate migration versions before running anything.
- Execute each migration and its ledger entry atomically.
- Provide a `PsqlDriver` that shells out to `psql` in single-transaction mode.

```mermaid
flowchart TD
  Start(["Apply Migrations"]) --> ReadFiles["Read migration files"]
  ReadFiles --> ValidateNames["Validate NNNN_name.sql format"]
  ValidateNames --> Deduplicate{"Duplicate version?"}
  Deduplicate -->|Yes| Error["Throw duplicate version error"]
  Deduplicate -->|No| Sort["Sort by version ascending"]
  Sort --> EnsureLedger["Create schema_migrations table"]
  EnsureLedger --> LoadApplied["Load already applied versions"]
  LoadApplied --> ForEach{"Pending migration?"}
  ForEach -->|Yes| Execute["Execute migration + ledger row"]
  Execute --> Record["Record applied migration"]
  Record --> ForEach
  ForEach -->|No| Result(["MigrationResult"])
```

**Diagram sources**
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

**Section sources**
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)
- [psql.ts:1-92](file://packages/db/src/psql.ts#L1-L92)

## Dependency Analysis
The packages form a layered dependency graph:

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Collaboration["collaboration-domain"]
  Contracts --> Memory["memory-core"]
  Contracts --> Context["context-core"]
  Contracts --> Index["index-core"]
  Contracts --> Agent["agent-core"]

  Collaboration --> Context
  Memory --> Context
  Index --> Context

  Context --> Agent
  Context --> DB["db"]
```

Observations:
- `@codehaven/contracts` is the shared shape authority for cross-process payloads and domain types.
- `collaboration-domain` has no runtime dependency on `memory-core` or `index-core`; composition happens at higher layers.
- `context-core` composes multiple domains but remains pure.
- `index-core` depends on contracts for `IndexHit` and related shapes.
- `agent-core` depends only on contracts for provider types and does not launch processes.
- `db` depends only on Node filesystem APIs and the `psql` binary.

Potential circular dependencies:
- None appear among the core domain packages; imports flow downward from composition layers (`context-core`) into primitives (`memory-core`, `index-core`, `agent-core`).

External integration points:
- `index-core`: Node filesystem, FTS5-capable SQL store.
- `agent-core`: Provider executables and transports implemented by adapters.
- `db`: `psql` executable and a transactional executor.

**Diagram sources**
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

**Section sources**
- [README.md:1-121](file://README.md#L1-L121)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [session-start.ts:1-170](file://packages/context-core/src/session-start.ts#L1-L170)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

## Performance Considerations
- **Bounded scans:** Repository walks stop at a configurable file limit and report truncation instead of returning partial indexes silently.
- **Bounded prompts:** Memory selection caps items and bytes; session text is length-limited to prevent large prompts from crowding out memory.
- **Bounded excerpts:** Search results limit surrounding lines and total character count.
- **Deterministic ranking:** Memory and search use fixed comparators so identical inputs produce identical outputs.
- **Rebuildable projections:** Memory graphs are computed on demand from events, avoiding stale cache consistency problems.
- **Atomic migrations:** Each migration and its ledger entry execute in one call, minimizing partial-schema risk.

Optimization opportunities:
- Cache scanned file metadata if the same repository is re-indexed frequently.
- Avoid rebuilding previews when no exclusions changed.
- Batch memory events through `applyBatch` when replaying historical streams.
- Defer heavy graph projection until it is needed by UI surfaces.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common issues and their package boundaries:

| Symptom | Likely Package | Diagnostic Steps |
|---|---|---|
| A scan misses files | `index-core` | Inspect `ScanResult.skipped` and verify ignore policy and symlink handling. |
| A scan reports truncated results | `index-core` | Increase `maxFiles` and decide whether to retry or warn the user. |
| Memory events are rejected | `memory-core` | Check event sequence, event ID reuse, and scope policies. |
| Competing memories appear unresolved | `memory-core` | Inspect conflict sets and resolve accepted memory. |
| Agent starts with unexpected capabilities | `agent-core` | Compare `AgentCapabilityManifest` with requested inputs and refusal reasons. |
| An agent run refuses an action | `agent-core` | Map refusal reason to user-facing explanation; do not swallow provider errors. |
| Coordination mutations fail unexpectedly | `collaboration-domain` | Inspect result status, code, and the event tail produced by the operation. |
| Lanes cannot join or leave | `collaboration-domain` | Verify session state, actor authorization, lane existence, and payload safety. |
| Schema migrations fail | `db` | Confirm migration filename format, avoid duplicate versions, and inspect `psql` output. |

Best practices:
- Prefer result codes over exceptions for expected domain failures.
- Never expose raw provider errors, prompts, transcripts, or source text through domain contracts.
- Treat truncation and skipped paths as information, not silent success.
- Use the fake provider and deterministic clocks in tests to reproduce agent behavior.
- Apply migrations inside transactions so a failed migration leaves the schema unchanged.

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [replay.ts:1-120](file://packages/memory-core/src/replay.ts#L1-L120)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [adapter.ts:1-181](file://packages/agent-core/src/adapter.ts#L1-L181)
- [engine.ts:1-180](file://packages/collaboration-domain/src/engine.ts#L1-L180)
- [lanes.ts:1-139](file://packages/collaboration-domain/src/lanes.ts#L1-L139)
- [migrate.ts:1-114](file://packages/db/src/migrate.ts#L1-L114)

## Conclusion
CodeHaven's domain packages separate business logic from I/O so that coordination, memory, context, indexing, agent adaptation, and schema evolution can be tested and reused independently. The collaboration domain owns durable coordination; memory core owns event-driven knowledge anchors; context core composes memory and index results into a bounded agent prompt; index core safely enumerates and searches local files; agent core defines provider contracts and capability enforcement; and the db package manages versioned migrations.

Higher-level services compose these packages at the right trust boundaries: the bridge handles process launch and transport, the extension handles UI and commands, and the platform eventually persists coordination and memory metadata without ever receiving source, prompts, transcripts, or credentials. This structure makes the system safer, more testable, and easier to evolve as new providers, indices, and collaboration flows are added.

[No sources needed since this section summarizes without analyzing specific files]