# Architecture Decision Records

<cite>
**Referenced Files in This Document**   
- [ADR-0001-off-roadmap-pure-domain-slices.md](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md)
- [ADR-0002-pre-membership-lookup-under-rls.md](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md)
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md)
- [ADR-0004-two-sequences-in-the-activity-log.md](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md)
- [ADR-0005-where-the-transaction-lives.md](file://docs/adr/ADR-0005-where-the-transaction-lives.md)
- [ADR-0006-local-index-text-boundary.md](file://docs/adr/ADR-0006-local-index-text-boundary.md)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md)
- [ADR-0008-local-git-worktree-boundary.md](file://docs/adr/ADR-0008-local-git-worktree-boundary.md)
- [ADR-0009-dedicated-durable-lane-events.md](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md)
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
This document explains CodeHaven's Architecture Decision Records (ADRs) and summarizes the nine ADRs that define key architectural boundaries for the current checkpoint-based development cycle.

An ADR in this project is a dated, accepted decision that records:
- The context that created the problem.
- The decision made.
- The consequences, costs, and maintenance obligations.
- Alternatives considered and rejected reasons.
- Any condition that would invalidate the decision.
- When relevant, how the decision relates to checkpoints, contracts, tests, or other ADRs.

The purpose is not to make every implementation detail permanent. It is to capture why a boundary was chosen, so future changes can be compared against the original rationale rather than rewritten as if the old option never existed.

## Project Structure
CodeHaven stores ADRs under `docs/adr/`. Each file follows the naming pattern `ADR-NNNN-short-slug.md`, where the number reflects acceptance order, not roadmap position. Early ADRs also explain whether they reserve a number for a future decision; later ADRs clarify that numbers are assigned only when accepted.

```mermaid
flowchart TD
    Root["Repository"] --> Docs["docs/"]
    Docs --> ADR["docs/adr/"]
    ADR --> ADR0001["ADR-0001<br/>Off-roadmap pure domain slices"]
    ADR --> ADR0002["ADR-0002<br/>Pre-membership lookup under RLS"]
    ADR --> ADR0003["ADR-0003<br/>Realtime criterion deferred to CP3"]
    ADR --> ADR0004["ADR-0004<br/>Two sequences in activity log"]
    ADR --> ADR0005["ADR-0005<br/>Where the transaction lives"]
    ADR --> ADR0006["ADR-0006<br/>Local index text boundary"]
    ADR --> ADR0007["ADR-0007<br/>Checkout observer package ownership"]
    ADR --> ADR0008["ADR-0008<br/>Local Git worktree boundary"]
    ADR --> ADR0009["ADR-0009<br/>Dedicated durable lane events"]
```

**Diagram sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:1-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L1-L125)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

**Section sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:96-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L96-L102)
- [ADR-0002-pre-membership-lookup-under-rls.md:108-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L108-L114)
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:119-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L119-L125)

## Core Components
These ADRs form the architectural backbone of the current codebase. They separate concerns across domain purity, authorization, persistence, indexing, process boundaries, and event streams.

| ADR | Topic | Boundary | Key Outcome |
|---|---|---|---|
| ADR-0001 | Off-roadmap pure-domain slices | Domain vs integration | Two tested, unintegrated slice packages stay in place until their owning checkpoints exist. |
| ADR-0002 | Pre-membership lookup under RLS | Database row-level security | Bootstrap lookups use narrow named policies keyed on settings instead of privileged functions. |
| ADR-0003 | Realtime revocation criterion | Checkpoint gate language | CP2 keeps what it can prove; the live-stream revocation requirement moves to CP3.4. |
| ADR-0004 | Activity log sequences | Durable ordering contract | The log carries both workspace and session sequences with paired nullability. |
| ADR-0005 | Transaction boundaries | Port responsibility | Atomicity decisions live at the adapter port, guided by domain predicates. |
| ADR-0006 | Local index text | Source visibility and prompt safety | The local index may hold screened text, but the agent prompt receives metadata, not excerpts. |
| ADR-0007 | Checkout observer ownership | Package vs app boundary | Workspace state observation belongs to `memory-core`, not an application process. |
| ADR-0008 | Local Git worktrees | Bridge authority | Managed worktrees are created, inspected, and removed through the authenticated bridge. |
| ADR-0009 | Durable lane events | Agent event stream | Normalized agent events go into a dedicated table with lane-scoped replay and lifecycle rules. |

**Section sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:1-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L1-L125)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Architecture Overview
The ADRs describe a layered architecture where each layer owns its data shape, transaction boundary, and failure semantics:

```mermaid
graph TB
    Client["Client / Mission Control"] --> API["API Server"]
    API --> Auth["Authorization and Membership"]
    API --> Coordination["Coordination Activity Log"]
    API --> LaneEvents["Lane Events"]
    API --> MemoryDomain["Pure Memory and Context Domain"]
    API --> Index["Local Index"]
    API --> Bridge["Local Agent Bridge"]
    Bridge --> Git["Managed Local Git Worktrees"]
    Coordination --> DB["PostgreSQL"]
    LaneEvents --> DB
    Index --> FS["Participant Checkout"]
```

**Diagram sources**
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

At a high level:
- The API authenticates requests and applies workspace, session, and lane membership.
- The coordination activity log preserves deterministic collaboration mutations.
- Lane events provide durable history for agent runs without mixing with coordination events.
- Pure domain packages preserve memory and coordination logic outside I/O.
- The local index screens and scopes source text.
- The bridge owns managed Git worktrees and prevents unsafe checkout access.

## Detailed Component Analysis

### ADR-0001: Off-Roadmap Pure-Domain Slices
This ADR addresses two large, tested, but unintegrated slices built ahead of their owning checkpoints:
- Safe Parallel Change coordination contracts and engine.
- Pure memory fabric and context packages.

The decision is to keep them as pure domain assets, do not integrate them prematurely, and route integration through the normal checkpoint order.

```mermaid
flowchart TD
    Start["Two pure slices implemented"] --> OwnedCheckpoints["Integration points owned by CP2–CP5"]
    OwnedCheckpoints --> NotReady{"Checkpoints started?"}
    NotReady -->|No| KeepPure["Keep slices pure and unintegrated"]
    NotReady -->|Yes| RoadmapOrder["Integrate through ordinary roadmap order"]
    KeepPure --> Tests["Keep all existing tests green"]
    RoadmapOrder -> End["Final integration under owning checkpoint"]
```

**Diagram sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)

Key implications:
- Completeness of pure logic is not product progress until it integrates with identity, persistence, realtime, indexing, adapters, and Git transport.
- Contracts are settled at schema version 1 so later checkpoints consume a fixed wire shape.
- Drift between the slices and later checkpoints is a maintenance obligation, not a reason to delete working domain logic.
- Integration must begin through the roadmap’s ordered checkpoints, not a parallel track.

**Section sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)

### ADR-0002: Pre-Membership Lookup Under Row-Level Security
This ADR resolves bootstrap authorization gaps under PostgreSQL row-level security. Two operations cannot supply workspace context:
- Listing workspaces or reading the caller.
- Previewing and accepting an invitation before membership exists.

Instead of a `security definer` function, the decision uses three narrowly scoped policies keyed on database settings such as user ID and invitation token hash.

```mermaid
flowchart TD
    Request["API request without workspace context"] --> PolicyLookup["Named policy keyed on setting"]
    PolicyLookup --> SelfRead{"Policy allows self read?"}
    SelfRead -->|Yes| Allow["Allow narrow lookup"]
    SelfRead -->|No| Deny["Deny under RLS"]
    PolicyLookup --> TokenPolicy{"Token policy matches invite?"}
    TokenPolicy -->|Yes| Allow
    TokenPolicy -->|No| Deny
```

**Diagram sources**
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

Important constraints:
- A `security definer` function does not bypass `force row level security` when the function owner is the same role as the caller.
- The solution avoids a second deployment identity or a `BYPASSRLS` role.
- The token-keyed exemption is intentional and strictly narrower than full workspace context.
- CI roles must not be superusers or `BYPASSRLS`, otherwise policy tests pass vacuously.

**Section sources**
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)

### ADR-0003: Realtime Revocation Criterion Deferred to CP3.4
CP2 requires that revoked members lose future API access and cannot continue receiving authorized realtime data after a short refresh boundary. The first half is provable without a live channel; the second half cannot be asserted without a transport.

The decision splits the gate:
- CP2 proves immediate API denial and ticket-time membership recheck.
- CP3.4 proves that a removed member stops receiving authorized realtime data within the configured refresh interval.

```mermaid
sequenceDiagram
    participant CP2 as "CP2 Gate"
    participant API as "API"
    participant Ticket as "Ticket Route"
    participant CP3 as "CP3.4 Gate"
    participant Stream as "Realtime Stream"

    CP2->>API: "Next request denied after removal"
    CP2->>Ticket: "Re-read membership at mint time"
    Ticket-->>CP2: "Refused for removed member"
    CP2-->>CP3: "Defer live-stream proof"
    CP3->>Stream: "Reauthorize on timer"
    Stream-->>CP3: "Close socket on removal"
```

**Diagram sources**
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:1-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L1-L125)

Discharge conditions matter:
- If any transport ships before CP3.4, the deferred criterion becomes immediately binding on that transport.
- The SSE transport satisfies the discharge condition because membership is rechecked periodically and removal closes the stream.
- Demotion is intentionally different from removal; demotion affects writes, not necessarily an existing stream.

**Section sources**
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:1-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L1-L125)

### ADR-0004: Two Sequences in the Activity Log
The coordination engine validates a per-session sequence, while reconnecting clients need a gapless per-workspace cursor. These are different invariants and cannot share one column safely.

The decision stores both:
- `workspace_sequence`: gapless per workspace, used by cursors.
- `session_sequence`: preserved verbatim for engine replay.
- A paired nullability check ensures session events carry the engine sequence and session-less events do not claim a position in a session log.

```mermaid
flowchart TD
    Event["Event append"] --> Scope{"Has session?"}
    Scope -->|Yes| AllocateBoth["Allocate workspace_sequence and session_sequence"]
    Scope -->|No| AllocateWorkspace["Allocate workspace_sequence only"]
    AllocateBoth --> Persist["Persist in one transaction"]
    AllocateWorkspace --> Persist
    Persist --> Cursor["Cursor reads workspace_sequence"]
    Persist --> Replay["Engine replays session_sequence"]
```

**Diagram sources**
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)

Constraints:
- Gaplessness is enforced by unique indexes and retry behavior, not merely by storage.
- Cursors must tolerate gaps caused by rolled-back transactions.
- Renumbering during replay would break the replay contract.
- Deriving workspace order from timestamps would not be total.

**Section sources**
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)

### ADR-0005: Where the Transaction Lives
The memory adapters deliberately expose atomic read-decide-write steps without internal awaits. The transaction boundary belongs to the port, while the domain supplies the rule.

Four atomicity problems were closed:
1. Workspace sequence allocation under concurrent appends.
2. Session creation writing both session and first participant.
3. Cycle detection for dependency edges.
4. Outbox queue shape for potential multi-process consumption.

```mermaid
flowchart TD
    Domain["Domain decides"] --> Port["Port enforces transaction"]
    Port --> Lock["Advisory lock or row lock"]
    Lock --> Read["Read"]
    Read --> Decide["Apply domain predicate"]
    Decide --> Write["Write atomically"]
    Write --> Commit["Commit releases lock"]
```

**Diagram sources**
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)

Key design notes:
- Per-workspace advisory locking serializes appends while preserving correctness.
- Cycle detection stays in TypeScript and is passed as a predicate rather than duplicated in SQL.
- The outbox has no claim protocol yet; the expected shape is documented for future consumers.
- A failing test on the Postgres adapter that passes on the memory adapter now signals a missing transaction.

**Section sources**
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)

### ADR-0006: Local Index Text Boundary
The local index may hold text, but retrieval must not turn unreviewed source into approved memory. The prompt receives path, range, hash, and reason—not the excerpt itself.

Rules:
- Text follows the read decision; ignore-listed files are not indexed.
- Non-UTF-8 bytes are refused.
- Chunks matching secret patterns are withheld, not redacted.
- Chunks are line ranges so hits remain human-inspectable.
- The FTS table holds tokens but not a second copy of text.
- The client merges hits into the manifest; the server prompt and its hash remain unchanged.

```mermaid
flowchart TD
    Scan["File scan"] --> IgnoreList{"Ignored?"}
    IgnoreList -->|Yes| Skip["Skip"]
    IgnoreList -->|No| UTF8{"Valid UTF-8?"}
    UTF8 -->|No| Refuse["Refuse file"]
    UTF8 -->|Yes| Chunk["Chunk by line range"]
    Chunk --> Secret{"Secret pattern?"}
    Secret -->|Yes| Withhold["Withhold chunk"]
    Secret -->|No| Store["Store chunk and tokens"]
    Store --> Query["FTS query returns path/range/hash/reason"]
    Query --> Manifest["Merge into manifest, not prompt"]
```

**Diagram sources**
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

Implications:
- The cache holds a second copy of source files.
- Withheld chunks reduce searchability but prevent secrets from entering searchable storage.
- Excerpts belong in the preview, not in rendered instructions or logs.
- The backend remains responsible for projection and policy; the client owns the checkout.

**Section sources**
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)

### ADR-0007: Checkout Observer Is a Package, Not an App
The producer of local workspace state moved from an application process into `memory-core`, where the type and freshness resolver already live.

Three alternatives were rejected:
- Borrowing across the app boundary creates a deployable-to-source dependency with no precedent.
- IPC over the bridge risks frame overflow and duplicates knowledge the extension already has.
- A second producer in another app would silently drift.

```mermaid
graph LR
    Extension["Desktop Extension"] --> MemoryCore["@codehaven/memory-core"]
    Bridge["Local Agent Bridge"] --> MemoryCore
    MemoryCore --> State["collectLocalWorkspaceState"]
    MemoryCore --> Resolver["createAnchorResolver"]
```

**Diagram sources**
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

Consequences:
- Both the extension and bridge import from the same package.
- The module carries its own private git runner.
- Freshness is observed per run, not cached.
- Observing without git remains a reportable failure.

**Section sources**
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

### ADR-0008: Local Git Worktree Boundary
The bridge owns managed local Git worktrees so lanes never write the same checkout. The API persists only opaque metadata; absolute paths and destructive recovery remain bridge-local.

Core rules:
- One managed worktree per lane.
- Creation validates repository root, clean default checkout, base commit, branch, path, and symlink escape.
- Removal refuses dirty worktrees and uses ordinary Git worktree removal.
- Recovery journal records identifiers and result codes only.
- Process launch is confined to approved roots.

```mermaid
flowchart TD
    Lane["Lane provisioning"] --> Bridge["Authenticated bridge"]
    Bridge --> Validate["Validate workspace, session, lane, base commit"]
    Validate --> Create["Create managed worktree"]
    Create --> Verify["Verify path, branch, HEAD, base"]
    Verify --> Persist["Persist opaque metadata only"]
    Persist --> Launch["Launch confined to approved root"]
```

**Diagram sources**
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)

Invalidating conditions include requiring source relay through the backend, silent ref overwrite, arbitrary path deletion, absolute path persistence, or allowing the shared checkout as an agent working directory.

**Section sources**
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)

### ADR-0009: Dedicated Durable Lane Events
Normalized agent events receive a dedicated append-only table and lane-scoped routes rather than being mixed into the coordination activity log or reduced to a current status projection.

Highlights:
- Separate tables: `lane_events` for normalized agent history, `activity_events` for coordination events.
- Idempotency by immutable event ID, with conflict detection for changed content.
- Lane-scoped replay using a server-assigned cursor.
- Run lifecycle derived from normalized states.
- Privacy applied before normalization and persistence.
- No exact-once network delivery; retries are idempotent.

```mermaid
sequenceDiagram
    participant Provider as "Agent Provider"
    participant Adapter as "AgentAdapter.events()"
    participant Service as "Lane Event Service"
    participant DB as "lane_events"
    participant Projection as "lanes.agent_status"
    participant Client as "Mission Control"

    Provider->>Adapter: "Normalized event"
    Adapter->>Service: "POST event envelope"
    Service->>DB: "Insert with idempotency and laneSequence"
    Service->>Projection: "Update current status"
    DB-->>Service: "Success or conflict"
    Service-->>Client: "Cursor and result"
    Client->>Service: "GET after=cursor"
    Service->>DB: "Replay lane events"
    DB-->>Client: "Ordered events"
```

**Diagram sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

Privacy boundaries are explicit: provider-native frames, prompts, transcripts, tool results, credentials, environment values, and provider session identifiers are dropped before normalization. Only the allowed event fields enter the durable lane-event stream.

**Section sources**
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Dependency Analysis
The ADRs show deliberate decoupling between domains, persistence, processes, and event streams.

```mermaid
graph TB
    Contracts["packages/contracts"] --> Collaboration["packages/collaboration-domain"]
    Contracts --> Memory["packages/memory-core"]
    Contracts --> Context["packages/context-core"]
    API["apps/api"] --> Collaboration
    API --> Memory
    API --> Context
    API --> LaneEvents["Lane events service"]
    API --> Activity["Activity log service"]
    API --> Index["Local index"]
    API --> Bridge["Local agent bridge"]
    Bridge --> Git["Managed Git worktrees"]
```

**Diagram sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

Coupling summary:
- Pure domain packages depend on contracts and Zod but perform no I/O.
- Authorization and membership gates are expressed as narrow policies rather than broad privilege escapes.
- Ordering responsibilities are split: workspace sequence for cursors, session sequence for replay, lane sequence for agent history.
- Local filesystem and Git access remain in the bridge or client, not in the API.

**Section sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Performance Considerations
These ADRs trade some performance complexity for clearer guarantees:

- Advisory locks serialize per-workspace appends and per-session edge writes. This is acceptable because the alternative is incorrect ordering or cycles.
- Storing both workspace and session sequences adds allocation overhead but preserves the replay contract.
- Holding a second copy of screened text in the local index improves searchability but increases cache size.
- Deduplicating agent events behind idempotency keys may repeat validation but avoids duplicate history.
- Deferring real-time streaming proof to CP3.4 avoided building a transport solely to satisfy a gate, reducing premature optimization.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
When diagnosing issues related to these decisions:

| Symptom | Likely ADR Area | What to Check |
|---|---|---|
| Unintegrated domain code cannot ship | ADR-0001 | Confirm the change does not create integration wiring before the owning checkpoint. |
| Bootstrap lookup fails under RLS | ADR-0002 | Verify the correct setting is set and the named policy still matches the intended row. |
| Realtime revocation is untested in early checkpoints | ADR-0003 | Confirm whether a transport exists; if so, the deferred criterion binds immediately. |
| Activity cursor skips or stalls | ADR-0004 | Check for gaps in `workspace_sequence` and verify `session_sequence` pairing. |
| Concurrent writes produce gaps or races | ADR-0005 | Inspect whether the port performs the read-decide-write atomically. |
| Secrets appear in search or prompts | ADR-0006 | Check ignore lists, UTF-8 handling, secret withholding, and prompt merging. |
| Checkout state differs between processes | ADR-0007 | Confirm both producers import from `memory-core`, not from an app-specific copy. |
| Worktree path leaks or checkout is unsafe | ADR-0008 | Ensure absolute paths are not persisted and launch confinement is active. |
| Agent events mix with coordination events | ADR-0009 | Use lane-event routes and cursors; do not write into `activity_events`. |

**Section sources**
- [ADR-0001-off-roadmap-pure-domain-slices.md:1-102](file://docs/adr/ADR-0001-off-roadmap-pure-domain-slices.md#L1-L102)
- [ADR-0002-pre-membership-lookup-under-rls.md:1-114](file://docs/adr/ADR-0002-pre-membership-lookup-under-rls.md#L1-L114)
- [ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md:1-125](file://docs/adr/ADR-0003-cp2-realtime-criterion-deferred-to-cp3.md#L1-L125)
- [ADR-0004-two-sequences-in-the-activity-log.md:1-104](file://docs/adr/ADR-0004-two-sequences-in-the-activity-log.md#L1-L104)
- [ADR-0005-where-the-transaction-lives.md:1-126](file://docs/adr/ADR-0005-where-the-transaction-lives.md#L1-L126)
- [ADR-0006-local-index-text-boundary.md:1-93](file://docs/adr/ADR-0006-local-index-text-boundary.md#L1-L93)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [ADR-0009-dedicated-durable-lane-events.md:1-200](file://docs/adr/ADR-0009-dedicated-durable-lane-events.md#L1-L200)

## Conclusion
CodeHaven’s ADRs document a careful separation between pure domain logic, authorization, persistence, local filesystem access, and event streams. The recurring pattern is to prefer narrow, auditable boundaries—pure packages, named policies, per-scope cursors, bridge-owned Git worktrees, and dedicated durable event tables—over broader convenience or premature integration.

When creating new ADRs:
- Create one when a choice affects contracts, security, persistence, process boundaries, event ordering, or checkpoint gates.
- Number ADRs by acceptance order, not by roadmap position.
- Record context, decision, consequences, alternatives, and invalidating conditions.
- Reference existing ADRs when a new decision depends on or changes an earlier boundary.
- Treat “green tests” as insufficient when they hide unprovable behavior, mocks, or placeholders.
- Defer integration to the owning checkpoint unless shipping something earlier makes the deferred obligation immediately binding.