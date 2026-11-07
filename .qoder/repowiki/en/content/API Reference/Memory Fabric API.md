# Memory Fabric API

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [postgres-memory-fabric.ts](file://apps/api/src/adapters/postgres-memory-fabric.ts)
- [memory-fabric.ts](file://apps/api/src/adapters/memory-fabric.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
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
CodeHaven’s memory fabric provides persistent knowledge anchors and a graph projection engine that turns memories, claims, entities, and anchors into structured relationships. Clients create knowledge proposals, settle their status through approvals or rejections, refresh them with superseding versions, list what is visible to them, and request an agent-start package that integrates approved memories into context selection for prompts.

The memory surface is workspace-scoped and protected by the `memoryCaller` middleware. It authenticates the caller, resolves the workspace identifier, and returns the shared collaboration service only when memory ports are available. Authorization is not part of the route: it delegates to role-based policy based on live membership.

This document focuses on the endpoints relevant to the memory anchor system and its integration with agent context. It also documents the conflict detection model, graph projection concepts, and the relationship between memories and context selection.

## Project Structure
Memory-related code spans three layers:

- **Route layer:** URL matching, authentication, body parsing, DTO conversion, and error mapping.
- **Service layer:** Policy checks, event drafting, state transitions, and context-package assembly.
- **Storage layer:** Event append, log replay, materialized projection, and anchor persistence.

```mermaid
graph TB
    Client["Client"]
    Server["HTTP Router<br/>URL matching & auth"]
    Caller["memoryCaller middleware"]
    Service["Collaboration Memory Service"]
    Store["Memory Port"]
    InMemoryFabric["In-memory Fabric Adapter"]
    PostgresFabric["Postgres Memory Fabric Adapter"]
    Contracts["Memory Domain Models"]

    Client --> Server
    Server --> Caller
    Caller --> Service
    Service --> Store
    Store --> InMemoryFabric
    Store --> PostgresFabric
    Service --> Contracts
    Store --> Contracts
```

**Diagram sources**
- [server.ts:2518-2544](file://apps/api/src/server.ts#L2518-L2544)
- [server.ts:4115-4276](file://apps/api/src/server.ts#L4115-L4276)
- [collaboration-memory.ts:1-493](file://apps/api/src/collaboration-memory.ts#L1-L493)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)
- [postgres-memory-fabric.ts:1-200](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L200)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

**Section sources**
- [server.ts:2518-2544](file://apps/api/src/server.ts#L2518-L2544)
- [collaboration-memory.ts:1-120](file://apps/api/src/collaboration-memory.ts#L1-L120)
- [postgres-memory-fabric.ts:1-60](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L60)

## Core Components
The memory domain models define the shapes used across routes, services, and storage:

| Model | Purpose | Key Fields | Constraints |
|---|---|---|---|
| `MemoryItem` | The durable unit of persistent knowledge | `id`, `workspaceId`, `sessionId`, `scope`, `kind`, `statement`, `status`, `confidence`, `author`, `anchors`, `sourceRefs`, `conflictSetId`, `supersedesMemoryId`, timestamps | Statement bounded; secrets screened; scope validated; settled items require source references; temporal ranges valid |
| `MemoryAnchor` | Evidence pointer without carrying source text | Discriminated union over `file`, `symbol`, `commit`, `test`, `session` | File/symbol anchors need path and content hash; commit anchors use a 40-character hex commit; test/session anchors carry stable identifiers |
| `MemoryClaimInput` | A triple linking subject, predicate, and object | `subject`, `predicate`, `object` | Subject/object are entity refs or codes; predicates are from a closed relation vocabulary |
| `MemoryManifestEntry` | Safe prompt-facing summary | `memoryId`, `scope`, `kind`, `status`, `statement`, `reason`, `anchors`, `approxBytes` | Free text is secret-screened; anchors are summaries only |
| `ExcludedContextEntry` | Records why a memory was left out of context | `memoryId`, `reason`, optional `detail` | Reasons include `not_approved`, `stale`, `scope_denied`, `rejected`, `archived`, `superseded`, `over_budget`, `redaction_required` |

Relevant constraints and schemas:

- **Scopes:** `agent_private`, `user_private`, `session_shared`, `workspace_shared`, `portable_user`.
- **Kinds:** `fact`, `decision`, `constraint`, `preference`, `handoff`, `lesson`, `episode`.
- **Statuses:** `proposed`, `approved`, `possibly_stale`, `stale`, `refreshed`, `superseded`, `rejected`, `archived`.
- **Relations:** Closed vocabulary including `owns`, `runs`, `participates_in`, `works_on`, `proposed`, `approved_by`, `derived_from`, `anchored_to`, `mentions`, `modified`, `depends_on`, `blocked_by`, `supersedes`, `validated_by`, `stale_when`, `concerns`, `conflicts_with`.

**Section sources**
- [memory.ts:1-120](file://packages/contracts/src/memory.ts#L1-L120)
- [memory.ts:200-360](file://packages/contracts/src/memory.ts#L200-L360)
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

## Architecture Overview
Memory operations flow through authentication, policy, event append, projection, and DTO serialization.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Router as "HTTP Router"
    participant Caller as "memoryCaller"
    participant Service as "Collaboration Memory Service"
    participant Store as "Memory Port"
    participant Projection as "Projection / Cache"

    Client->>Router: "POST /v1/workspaces/:id/memory"
    Router->>Caller: "Authenticate & resolve workspace"
    Caller-->>Router: "service + actorUserId + workspaceId"
    Router->>Service: "propose(content)"
    Service->>Store: "append(event draft)"
    Store->>Projection: "rebuild + persist"
    Projection-->>Store: "sequence / rejection"
    Store-->>Service: "appended or rejected"
    Service-->>Router: "MemoryItem or refusal"
    Router-->>Client: "201 + memoryDto"
```

**Diagram sources**
- [server.ts:4115-4142](file://apps/api/src/server.ts#L4115-L4142)
- [collaboration-memory.ts:120-210](file://apps/api/src/collaboration-memory.ts#L120-L210)
- [postgres-memory-fabric.ts:1-60](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L60)

### Authorization Model
Authorization is centralized around live membership and role-based policy:

- `memoryCaller` authenticates via bearer token and validates the workspace segment.
- The collaboration service resolves the live actor and builds a role memory policy.
- Private scopes are rejected at the service boundary because the store is workspace-scoped and replayable by every member.
- Read access filters visible memories after retrieval; write access uses `canPropose`, `canApprove`, or `canArchive`.

**Section sources**
- [server.ts:2518-2544](file://apps/api/src/server.ts#L2518-L2544)
- [collaboration-memory.ts:1-120](file://apps/api/src/collaboration-memory.ts#L1-L120)
- [collaboration-memory.ts:210-290](file://apps/api/src/collaboration-memory.ts#L210-L290)

## Detailed Component Analysis

### POST /v1/workspaces/:id/memory — Create Persistent Knowledge Anchor Proposal
Creates a proposed memory. Anchors attach evidence to statements without embedding source text.

| Field | Value |
|---|---|
| HTTP method | `POST` |
| URL pattern | `/v1/workspaces/:id/memory` |
| Path parameter | `id`: workspace UUID |
| Request headers | `Authorization: Bearer <token>` |
| Request body schema | `schemaVersion`, `workspaceId`, `sessionId` (optional), `scope`, `kind`, `statement`, `claims`, `anchors`, `sourceRefs`, `validFrom` (optional), `validTo` (optional), `confidence`, `idempotencyKey`, `expectedWorkspaceRevision` (optional) |
| Response body | `memoryId`, `schemaVersion`, `workspaceId`, `sessionId`, `scope`, `kind`, `statement`, `status`, `confidence`, `author`, `proposedBy`, `sourceRefs`, `anchors`, `basedOnCommit`, `validFrom`, `validTo`, `conflictSetId`, `supersedesMemoryId`, `createdAt`, `updatedAt` |
| Success status | `201 Created` |
| Error responses | `401 Unauthorized`, `403 Forbidden`, `422 Invalid request`, `501 Unsupported` |

Behavior:

1. `memoryCaller` authenticates and validates the workspace.
2. The route reads JSON and parses it with the memory content validator.
3. The service checks the caller’s live membership and role policy.
4. Only shared scopes are accepted: `workspace_shared` and `session_shared`.
5. A `memory.proposed` event is drafted and appended through the memory port.
6. The stored item is returned through the projection.

Anchors supported:

| Anchor kind | Required fields | Notes |
|---|---|---|
| `file` | `path`, `contentHash` | Points to repository file evidence |
| `symbol` | `path`, `symbol`, `contentHash` | Points to a symbol within a file |
| `commit` | `commit` | Captures read-at commit |
| `test` | `testId`, `resultCode` | Links test result evidence |
| `session` | `sessionId` | Links session evidence |

Conflict handling:

- Duplicate idempotency keys return a store refusal.
- Conflicting workspace revisions can be rejected if `expectedWorkspaceRevision` does not match.
- Reuse of an event id for a different event is refused.

**Section sources**
- [server.ts:4115-4142](file://apps/api/src/server.ts#L4115-L4142)
- [collaboration-memory.ts:120-210](file://apps/api/src/collaboration-memory.ts#L120-L210)
- [memory.ts:360-554](file://packages/contracts/src/memory.ts#L360-L554)

### GET /v1/workspaces/:id/memory — List Memory Entries
Lists memories visible to the authenticated actor in the requested workspace.

| Field | Value |
|---|---|
| HTTP method | `GET` |
| URL pattern | `/v1/workspaces/:id/memory` |
| Path parameter | `id`: workspace UUID |
| Query parameters | `sessionId` (optional): filter to session-scoped memories for this session |
| Request headers | `Authorization: Bearer <token>` |
| Response body | `{ memories: MemoryItem[] }` |
| Success status | `200 OK` |
| Error responses | `401 Unauthorized`, `403 Forbidden`, `501 Unsupported` |

Behavior:

1. `memoryCaller` authenticates and resolves the workspace.
2. The service retrieves all workspace memories from the store.
3. The role policy filters out entries the caller may not read.
4. If `sessionId` is present, only session-scoped memories for that session remain.
5. The response maps each `MemoryItem` to the wire DTO.

Important: there is no dedicated “get one memory” endpoint in the current router. Retrieval of a specific anchor happens through listing and client-side filtering by `memoryId`.

**Section sources**
- [server.ts:4260-4277](file://apps/api/src/server.ts#L4260-L4277)
- [collaboration-memory.ts:430-460](file://apps/api/src/collaboration-memory.ts#L430-L460)

### PATCH /v1/workspaces/:id/memory/:anchorId — Update Anchors
There is no PATCH endpoint for updating individual anchors in the current memory router.

The closest update operation is:

- **POST /v1/workspaces/:id/memory/:memoryId/refresh**: creates a new memory that supersedes an existing one.
- **POST /v1/workspaces/:id/memory/:memoryId/decision**: approves, rejects, or archives an existing memory.

If you need to change anchors, the supported approach is to propose a refreshed memory that carries the updated anchor set and explicitly names the memory being superseded.

**Section sources**
- [server.ts:4183-4256](file://apps/api/src/server.ts#L4183-L4256)
- [collaboration-memory.ts:330-430](file://apps/api/src/collaboration-memory.ts#L330-L430)

### DELETE /v1/workspaces/:id/memory/:anchorId — Remove Anchors
There is no DELETE endpoint for removing individual anchors in the current memory router.

Archival is modeled through settlement:

- `POST /v1/workspaces/:id/memory/:memoryId/decision` with decision `archive` marks a memory as archived.
- Archival requires approval authority because archival changes what agents receive next.
- Deletion of anchors is not exposed directly; the design prefers supersession and archival rather than mutating historical anchors.

**Section sources**
- [collaboration-memory.ts:210-330](file://apps/api/src/collaboration-memory.ts#L210-L330)
- [server.ts:4183-4216](file://apps/api/src/server.ts#L4183-L4216)

### Graph Projection Endpoints
There is no direct REST endpoint for querying arbitrary graph projections such as entity relationships or conflicts. The graph projection engine is used internally:

- The Postgres adapter rebuilds the projection from the event log and persists `memory_items` and `memory_anchors`.
- The in-memory adapter rebuilds items from events on every read.
- Claims, entities, relations, and anchors are derived from the event log by `createMemoryProjection`.
- Context selection consumes the projected items through the agent-start package.

To query relationships today, clients should:

1. List memories with `GET /v1/workspaces/:id/memory`.
2. Inspect `claims` and `anchors` on returned items.
3. Resolve entity relationships locally using the closed relation vocabulary.
4. Use the agent-start endpoint to obtain a rendered context package when the goal is prompt construction rather than raw graph traversal.

**Section sources**
- [postgres-memory-fabric.ts:1-120](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L120)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)
- [memory.ts:120-200](file://packages/contracts/src/memory.ts#L120-L200)

### Agent Start and Context Selection
Agent start is not a CRUD operation on a single memory; it is a context-selection operation that assembles approved, fresh, authorized memories into a prompt-friendly package.

| Field | Value |
|---|---|
| HTTP method | `POST` |
| URL pattern | `/v1/workspaces/:id/memory/agent-start` |
| Path parameter | `id`: workspace UUID |
| Request body schema | `sessionId`, `laneId`, `userPrompt`, `sessionGoal` (optional), `freshness`, `removedMemoryIds` (optional) |
| Response body | `promptVersion`, `renderedInstructions`, `approvedMemory`, `contextManifest`, `promptHash`, `excluded` |
| Success status | `200 OK` |
| Error responses | `401 Unauthorized`, `403 Forbidden`, `422 Invalid request`, `501 Unsupported` |

Behavior:

1. `memoryCaller` authenticates and resolves the workspace.
2. The service reads the workspace’s memory events and rebuilds the projection.
3. The role policy filters memories the caller may read.
4. `buildAgentStartMemoryPackage` renders the final context, including exclusions.
5. Freshness results supplied by the caller determine whether anchored memories are considered stale.

This endpoint is central to collaborative knowledge sharing: agents do not embed raw memory payloads in prompts; they receive a manifest that summarizes included memories and records why others were excluded.

**Section sources**
- [server.ts:4145-4180](file://apps/api/src/server.ts#L4145-L4180)
- [collaboration-memory.ts:460-493](file://apps/api/src/collaboration-memory.ts#L460-L493)

### Conflict Detection and Resolution Strategies
Conflict detection occurs at multiple layers:

| Layer | Conflict Type | Behavior |
|---|---|---|
| Route validation | Malformed body or invalid path | `invalid_request` |
| Contract validation | Secret-bearing statement, invalid scope, bad temporal range | `invalid_request` with contract message |
| Service authorization | Missing membership, wrong role, private scope | `forbidden` |
| Service business rules | Unknown memory, invalid refresh pairing | `not_found` or `invalid` |
| Store append | Duplicate id, duplicate idempotency key, sequence mismatch | `store_refused` with `MemoryStoreRejection` |
| Refresh semantics | Superseded version mismatch | Refused until the client resends with the correct `supersedesMemoryId` |

Refresh vs. conflict resolution:

- A refresh is intentional supersession: the client proposes a new memory and names the one it replaces.
- A conflict is a failed concurrent update: the server refuses and expects the client to retry after reading the latest state.
- The store distinguishes retries from conflicts by comparing event identity excluding sequence position.

Practical strategy:

1. On proposal, include `idempotencyKey`.
2. On refresh, include `supersedesMemoryId` from the latest known item.
3. On `store_refused`, re-list or re-read the affected memory and retry with current state.
4. For collaborative editing, prefer explicit refresh and settlement rather than optimistic updates without reconciliation.

**Section sources**
- [server.ts:226-236](file://apps/api/src/server.ts#L226-L236)
- [server.ts:1890-1928](file://apps/api/src/server.ts#L1890-L1928)
- [postgres-memory-fabric.ts:1-60](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L60)
- [collaboration-memory.ts:210-330](file://apps/api/src/collaboration-memory.ts#L210-L330)

### Practical Examples

#### Building a Knowledge Base
1. Propose a workspace-scoped fact with a statement, confidence, claim triples, and anchors.
2. Approve it through the decision endpoint so agents can consume it.
3. Add related decisions and constraints, linking them through claims such as `depends_on`, `approved_by`, or `concerns`.
4. Use `GET /v1/workspaces/:id/memory` to enumerate visible knowledge.
5. Use `POST /v1/workspaces/:id/memory/agent-start` to assemble an agent prompt grounded in the knowledge base.

#### Resolving Concurrent Edits
1. Read the current memory.
2. If editing content or anchors, call refresh with `supersedesMemoryId` pointing to the version you read.
3. If another writer wins, the store refuses with a store-level rejection.
4. Re-read the memory and resend the refresh with the winning revision.

#### Querying Memory Graphs
1. Retrieve memories through the list endpoint.
2. Inspect `claims.subject`, `claims.predicate`, and `claims.object`.
3. Build a local graph over entity codes and relations.
4. Use anchors to link claims to files, symbols, commits, tests, or sessions.
5. For prompt-ready output, use the agent-start endpoint instead of manually rendering raw memories.

```mermaid
flowchart TD
    Start(["Build Knowledge Base"]) --> Propose["Propose workspace-scoped memory"]
    Propose --> Settle{"Approved?"}
    Settle -->|No| Revise["Revise statement, claims, or anchors"]
    Revise --> Propose
    Settle -->|Yes| Link["Add related decisions and constraints"]
    Link --> Query["List visible memories"]
    Query --> Graph["Resolve claims into local graph"]
    Graph --> Context["Request agent-start context"]
    Context --> Prompt["Render agent prompt with approved memories"]
```

[No sources needed since this diagram shows conceptual workflow, not actual code structure]

## Dependency Analysis
The memory subsystem depends on contracts, collaboration policy, and storage adapters.

```mermaid
graph LR
    Contracts["@codehaven/contracts<br/>memory.ts"]
    CollaborationDomain["@codehaven/collaboration-domain<br/>role policy"]
    ContextCore["@codehaven/context-core<br/>agent start package"]
    Server["server.ts"]
    CollaborationMemory["collaboration-memory.ts"]
    PostgresFabric["postgres-memory-fabric.ts"]
    InMemoryFabric["memory-fabric.ts"]

    Server --> CollaborationMemory
    CollaborationMemory --> CollaborationDomain
    CollaborationMemory --> ContextCore
    CollaborationMemory --> Contracts
    PostgresFabric --> Contracts
    InMemoryFabric --> Contracts
    Server --> Contracts
```

**Diagram sources**
- [server.ts:1-60](file://apps/api/src/server.ts#L1-L60)
- [server.ts:2518-2544](file://apps/api/src/server.ts#L2518-L2544)
- [collaboration-memory.ts:1-120](file://apps/api/src/collaboration-memory.ts#L1-L120)
- [memory.ts:1-120](file://packages/contracts/src/memory.ts#L1-L120)
- [postgres-memory-fabric.ts:1-40](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L40)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)

**Section sources**
- [server.ts:2301-2304](file://apps/api/src/server.ts#L2301-L2304)
- [collaboration-memory.ts:1-60](file://apps/api/src/collaboration-memory.ts#L1-L60)
- [postgres-memory-fabric.ts:1-40](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L40)
- [memory-fabric.ts:1-40](file://apps/api/src/adapters/memory-fabric.ts#L1-L40)

## Performance Considerations
- **Append cost:** The Postgres adapter rebuilds the entire workspace memory projection on every append. This is O(n) over workspace events but avoids a second SQL implementation of the projection logic.
- **Read cost:** Listing calls `memory.items`, which triggers projection reconstruction. Filtering then applies the role policy and optional session filter.
- **Anchor persistence:** Anchors are persisted per item and ordinal; file and symbol anchors include path and content hash for drift detection.
- **Context assembly:** Agent start rebuilds the projection and runs context selection; it does not perform repository indexing.

Recommendations:

- Batch proposals where possible, but keep idempotency keys unique per logical operation.
- Avoid repeatedly refreshing without changing content.
- Prefer listing once and caching client-side unless real-time consistency is required.
- Use `sessionId` filtering when querying session-scoped memories to reduce payload size.

**Section sources**
- [postgres-memory-fabric.ts:1-60](file://apps/api/src/adapters/postgres-memory-fabric.ts#L1-L60)
- [collaboration-memory.ts:430-493](file://apps/api/src/collaboration-memory.ts#L430-L493)

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `unsupported` | Memory ports not provisioned | Ensure the server is configured with memory ports |
| `Unauthorized` | Missing or invalid bearer token | Authenticate before calling memory endpoints |
| `Forbidden` | Missing membership or insufficient role | Join the workspace with sufficient permissions |
| `Invalid request` | Bad JSON, invalid schema, secret-bearing statement, invalid scope or temporal range | Validate against the memory contract schemas |
| `not_found` | Unknown memory ID or missing last content event | List memories and use a valid `memoryId` |
| `store_refused` | Duplicate id, duplicate idempotency key, sequence mismatch, or revision conflict | Retry with corrected idempotency key or refreshed state |
| Stale context | Anchored memory has drifted or freshness check fails | Update anchors or provide updated freshness results |
| No PATCH/DELETE behavior | Not implemented for individual anchors | Use refresh to supersede or decision to archive |

Common error mapping:

- Contract validation errors retain the original contract message.
- Service refusals map to `forbidden`, `not_found`, or `invalid`.
- Store refusals expose `code` and `message` so clients can distinguish duplicates from sequence conflicts.

**Section sources**
- [server.ts:226-236](file://apps/api/src/server.ts#L226-L236)
- [server.ts:1890-1928](file://apps/api/src/server.ts#L1890-L1928)
- [collaboration-memory.ts:1-60](file://apps/api/src/collaboration-memory.ts#L1-L60)

## Conclusion
CodeHaven’s memory fabric treats persistent knowledge as a reviewable, event-driven artifact. Anchors point to evidence without embedding source text, claims describe entity relationships through a closed vocabulary, and the projection engine keeps the durable cache consistent with the log. The API exposes proposal, listing, settlement, refresh, and agent-start operations; it does not currently expose PATCH or DELETE for individual anchors.

For collaborative knowledge sharing, clients should:

- Propose workspace-scoped memories with clear statements, claims, and anchors.
- Settle memories through approvals or rejections.
- Refresh memories explicitly when content changes.
- Filter and render context through the agent-start endpoint.
- Treat store refusals as signals to reconcile state rather than silently retrying stale writes.