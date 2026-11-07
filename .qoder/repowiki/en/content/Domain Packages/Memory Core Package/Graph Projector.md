# Graph Projector

<cite>
**Referenced Files in This Document **
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [memory.ts](file://packages/contracts/src/memory.ts)
- [graph-projector.test.ts](file://packages/memory-core/test/graph-projector.test.ts)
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
The graph projector is the transformation layer that converts memory claims into a navigable entity graph. Claims describe facts such as “a workspace works on a resource,” but consumers often need a structured view: entities with stable identifiers, directed edges representing relations, confidence scores, provenance information, and validity windows. The projector groups related claims into deterministic edges, derives minimal entity kinds, and exposes a stable API for traversal, filtering, and reasoning over memory-derived knowledge.

This document explains the core data structures, the projection algorithm, edge derivation and validity logic, provenance and confidence computation, and performance characteristics for large claim sets.

## Project Structure
The projector lives in the memory-core package and depends on shared contract types from the contracts package. Deterministic identifiers are produced by an ID helper. Tests under memory-core validate grouping, sorting, provenance, current-edge semantics, and multi-memory convergence.

```mermaid
graph TB
  subgraph "Memory Core"
    GP["graph-projector.ts"]
    IDS["ids.ts"]
    TEST["graph-projector.test.ts"]
  end

  subgraph "Contracts"
    MEM["memory.ts"]
  end

  GP --> IDS
  GP --> MEM
  TEST --> GP
```

**Diagram sources**
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [graph-projector.test.ts:1-213](file://packages/memory-core/test/graph-projector.test.ts#L1-L213)

**Section sources**
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [graph-projector.test.ts:1-213](file://packages/memory-core/test/graph-projector.test.ts#L1-L213)

## Core Components

### MemoryEntity
A `MemoryEntity` represents a node in the projected graph. It has:
- A stable `id` derived from its kind and name.
- A `kind` from the closed set of memory entity kinds.
- A human-readable `name`.
- An optional `label`, which can be used to surface a more descriptive or localized name without changing identity.

Entity identity is deterministic: the same `(kind, name)` pair always produces the same entity identifier. This enables consistent merging and deduplication across claims and sessions.

**Section sources**
- [graph-projector.ts:12-20](file://packages/memory-core/src/graph-projector.ts#L12-L20)
- [ids.ts:18-20](file://packages/memory-core/src/ids.ts#L18-L20)
- [memory.ts:68-87](file://packages/contracts/src/memory.ts#L68-L87)

### MemoryGraphEdge
A `MemoryGraphEdge` represents a directed relationship between two entities, backed by one or more claims. Its fields include:
- `id`: deterministic edge identifier derived from the normalized claim tuple.
- `from`: source entity identifier.
- `relation`: one of the closed vocabulary of memory relations.
- `to`: target entity identifier.
- `claimIds`: ordered list of backing claim identifiers.
- `memoryIds`: ordered list of unique memory identifiers that contributed this edge.
- `confidence`: maximum claim confidence supporting this edge.
- `provenance`: either `"confirmed"` when all backing memories are settled, or `"inferred"` otherwise.
- `current`: true if at least one active and settled claim supports the edge.
- `validFrom` / `validTo`: optional validity window derived from supported claims.

**Section sources**
- [graph-projector.ts:22-36](file://packages/memory-core/src/graph-projector.ts#L22-L36)
- [memory.ts:108-138](file://packages/contracts/src/memory.ts#L108-L138)

### Entity Kinds
Entity kinds are drawn from a closed schema. Examples include user, agent, device, lane, workspace, session, task, file, directory, symbol, commit, decision, memory, evidence, provider, test, handoff, and resource. Bare object references are mapped to the `resource` kind during projection.

**Section sources**
- [memory.ts:68-87](file://packages/contracts/src/memory.ts#L68-L87)
- [graph-projector.ts:38-39](file://packages/memory-core/src/graph-projector.ts#L38-L39)

### Relation Types
Relations form a closed vocabulary of predicates. Examples include owns, runs, participates_in, works_on, proposed, approved_by, derived_from, anchored_to, mentions, modified, depends_on, blocked_by, supersedes, validated_by, stale_when, concerns, and conflicts_with. Only recognized predicates are normalized into graph edges.

**Section sources**
- [memory.ts:108-138](file://packages/contracts/src/memory.ts#L108-L138)

## Architecture Overview
The projector takes two inputs:
- `claims`: a readonly list of memory claims.
- `items`: a readonly lookup table of memory items, indexed by their IDs.

It returns:
- `entities`: a sorted list of unique entities.
- `edges`: a sorted list of grouped, computed edges.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Projector as "projectGraph"
  participant Lookup as "itemById Map"
  participant Entities as "entities Map"
  participant Groups as "groups Map"
  participant Ids as "deriveEntityId / deriveEdgeId"

  Caller->>Projector: projectGraph(claims, items)
  Projector->>Lookup: build id → item map
  loop For each claim
    Projector->>Entities: add subject entity
    Projector->>Entities: add object entity (bare → resource)
    Projector->>Groups: group by normalized tuple key
  end
  Projector->>Ids: compute edge ids and entity ids
  Projector->>Projector: compute confidence, provenance, current, validFrom
  Projector-->>Caller: {entities, edges}
```

**Diagram sources**
- [graph-projector.ts:40-136](file://packages/memory-core/src/graph-projector.ts#L40-L136)
- [ids.ts:18-29](file://packages/memory-core/src/ids.ts#L18-L29)

## Detailed Component Analysis

### Data Structures and Grouping Strategy
The projector builds:
- An `itemById` map for fast status lookup.
- An `entities` map keyed by deterministic entity IDs.
- A `groups` map keyed by a normalized claim tuple, aggregating claims with the same effective relation and subjects.

Each claim contributes both its subject and object to the entity set. Objects may be full typed objects with a `kind`, or bare strings; bare objects are treated as `resource` entities. When multiple claims share the same tuple key, they are merged into one edge group. If different claims use different subject or object kinds for the same logical tuple, the projector minimizes the entity kind by selecting the lexicographically smaller kind.

**Section sources**
- [graph-projector.ts:40-79](file://packages/memory-core/src/graph-projector.ts#L40-L79)

### Edge Construction and Validity Periods
For each edge group:
- `id` is derived deterministically from the tuple key.
- `from` and `to` are derived from the minimized subject/object kinds and names.
- `claimIds` is the sorted list of backing claim IDs.
- `memoryIds` is the sorted set of unique memory IDs contributing to the edge.
- `confidence` is the maximum confidence among backing claims.
- `provenance` is `"confirmed"` only if every backing memory item is settled (`approved` or `refreshed`); otherwise it is `"inferred"`.
- `current` is true if any backing claim is `active` and its memory item is settled.
- `validFrom` is included only when at least one claim provides a start timestamp; it is the earliest such timestamp.

There is no explicit `validTo` assignment in the current implementation; when absent, the field is omitted from the output. Consumers should treat missing `validTo` as open-ended unless additional policy supplies an expiration.

```mermaid
flowchart TD
  Start(["Build edge from group"]) --> Ids["Compute deterministic id<br/>and entity ids"]
  Ids --> ClaimIds["Collect and sort claimIds"]
  ClaimIds --> MemoryIds["Collect unique memoryIds and sort"]
  MemoryIds --> Confidence["Aggregate max confidence"]
  Confidence --> Provenance["Determine provenance<br/>all settled ? confirmed : inferred"]
  Provenance --> Current{"Any active and settled claim?"}
  Current -->|Yes| MarkCurrent["Mark edge current"]
  Current -->|No| KeepNotCurrent["Keep edge not current"]
  MarkCurrent --> ValidFrom["Pick earliest validFrom if present"]
  KeepNotCurrent --> ValidFrom
  ValidFrom --> Output(["Return edge"])
```

**Diagram sources**
- [graph-projector.ts:81-113](file://packages/memory-core/src/graph-projector.ts#L81-L113)
- [ids.ts:22-29](file://packages/memory-core/src/ids.ts#L22-L29)

### Entity Derivation Rules
- Subject entities are added using the claim’s subject kind and name.
- Object entities are added using either the object’s declared kind or the default `resource` kind when the object is a bare string.
- Entity IDs are deterministic, so repeated addition is idempotent.

This design ensures that both sides of a relationship become first-class nodes in the graph, enabling traversal in either direction through external indexing.

**Section sources**
- [graph-projector.ts:44-79](file://packages/memory-core/src/graph-projector.ts#L44-L79)
- [ids.ts:18-20](file://packages/memory-core/src/ids.ts#L18-L20)

### Kind Minimization
When multiple claims support the same logical tuple but disagree on entity kinds, the projector chooses the lexicographically smaller kind. This reduces ambiguity while preserving enough specificity to distinguish entities. For example, if one claim treats an object as a specific type and another treats it as a generic resource, the projector may choose the more general kind depending on lexical ordering.

**Section sources**
- [graph-projector.ts:41-43](file://packages/memory-core/src/graph-projector.ts#L41-L43)
- [graph-projector.ts:61-69](file://packages/memory-core/src/graph-projector.ts#L61-L69)

### Example: Claim-to-Graph Transformation
Consider three claims:
1. Workspace `codehaven` works on resource `biome`.
2. Workspace `codehaven` depends on resource `node`.
3. Workspace `codehaven` depends on resource `pnpm`.

Expected results:
- Entities: workspace `codehaven`, resources `biome`, `node`, `pnpm`.
- Edges:
  - `depends_on(codehaven, node)`
  - `depends_on(codehaven, pnpm)`
  - `works_on(codehaven, biome)`

Edges are sorted by relation, then by source entity, then by target entity, then by edge id.

**Section sources**
- [graph-projector.test.ts:117-161](file://packages/memory-core/test/graph-projector.test.ts#L117-L161)
- [graph-projector.ts:115-136](file://packages/memory-core/src/graph-projector.ts#L115-L136)

### Example: Multi-Memory Convergence and Provenance
Two separate memories asserting the same tuple converge into one edge:
- The resulting edge carries both claim IDs and both memory IDs.
- If both memories are approved, provenance is `"confirmed"` and the edge is `current`.
- If a claim belongs to a proposed memory, provenance becomes `"inferred"` and the edge is not current.

**Section sources**
- [graph-projector.test.ts:66-115](file://packages/memory-core/test/graph-projector.test.ts#L66-L115)
- [graph-projector.test.ts:163-213](file://packages/memory-core/test/graph-projector.test.ts#L163-L213)
- [graph-projector.ts:81-113](file://packages/memory-core/src/graph-projector.ts#L81-L113)

### Traversal Patterns
Although the projector outputs lists rather than adjacency maps, consumers typically build indexes for efficient traversal:
- Outgoing neighbors: index edges by `from` and `relation`.
- Incoming neighbors: index edges by `to` and `relation`.
- Entity lookups: index entities by `id`.
- Temporal queries: filter edges by `current`, `provenance`, `validFrom`, and `validTo`.

Recommended access patterns:
- Retrieve all outgoing relationships for an entity.
- Resolve transitive dependencies by following `depends_on` edges.
- Filter to only current and confirmed edges for authoritative views.
- Merge multiple graphs by combining entities and edges, then re-resolving deterministic IDs.

[No sources needed since this section describes general traversal patterns]

## Dependency Analysis

```mermaid
classDiagram
  class MemoryClaim {
    +id
    +memoryId
    +subject
    +predicate
    +object
    +confidence
    +status
    +sourceRefs
  }

  class MemoryItem {
    +id
    +schemaVersion
    +workspaceId
    +scope
    +kind
    +statement
    +status
    +confidence
    +author
    +sourceRefs
    +anchors
    +createdAt
    +updatedAt
  }

  class MemoryEntity {
    +id
    +kind
    +name
    +label
  }

  class MemoryGraphEdge {
    +id
    +from
    +relation
    +to
    +claimIds
    +memoryIds
    +confidence
    +provenance
    +current
    +validFrom
    +validTo
  }

  class Projector {
    +projectGraph(claims, items)
  }

  Projector --> MemoryClaim : "reads"
  Projector --> MemoryItem : "reads"
  Projector --> MemoryEntity : "produces"
  Projector --> MemoryGraphEdge : "produces"
```

**Diagram sources**
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

**Section sources**
- [memory.ts:1-200](file://packages/contracts/src/memory.ts#L1-L200)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

## Performance Considerations

### Complexity
- Building the `itemById` lookup: O(I), where I is the number of memory items.
- Iterating claims and building entity and group maps: O(C), where C is the number of claims.
- Sorting entities: O(E log E), where E is the number of unique entities.
- Sorting edges: O(G log G), where G is the number of edge groups.
- Aggregating per-edge metadata: proportional to the total number of backing claims.

Overall complexity is approximately O(C + I + E log E + G log G).

### Optimizations Already Present
- Hash-map lookups for items, entities, and groups avoid quadratic behavior.
- Deterministic ID derivation avoids unnecessary UUID allocation and preserves stability.
- Minimal kind selection reduces entity duplication caused by inconsistent typing.
- Set construction for `memoryIds` prevents duplicate memory references.

### Recommendations for Large Claim Sets
- Batch graph projections instead of projecting per claim.
- Reuse the `itemById` map across multiple projections when the underlying memories have not changed.
- Cache entity and edge indexes after projection to avoid recomputation.
- Stream claims if they arrive incrementally and rebuild only affected groups.
- Avoid storing unbounded free-text content in entity names; prefer compact codes.

[No sources needed since this section provides general guidance based on observed implementation behavior]

## Troubleshooting Guide

### Symptom: No current edges despite having claims
Check whether:
- At least one backing claim has `status === "active"`.
- The corresponding memory item has a settled status (`approved` or `refreshed`).

If either condition fails, the edge will exist but `current` will be false.

**Section sources**
- [graph-projector.ts:97-110](file://packages/memory-core/src/graph-projector.ts#L97-L110)
- [graph-projector.test.ts:89-115](file://packages/memory-core/test/graph-projector.test.ts#L89-L115)

### Symptom: Provenance is always inferred
Verify that all backing memory items are settled. Any non-settled memory makes the entire edge `"inferred"`.

**Section sources**
- [graph-projector.ts:93-96](file://packages/memory-core/src/graph-projector.ts#L93-L96)
- [graph-projector.test.ts:66-88](file://packages/memory-core/test/graph-projector.test.ts#L66-L88)

### Symptom: Unexpected entity kinds
Bare object strings become `resource` entities. Also check kind minimization: if multiple claims assign different kinds to the same logical entity, the lexicographically smaller kind wins.

**Section sources**
- [graph-projector.ts:38-39](file://packages/memory-core/src/graph-projector.ts#L38-L39)
- [graph-projector.ts:61-69](file://packages/memory-core/src/graph-projector.ts#L61-L69)

### Symptom: Missing `validTo`
The current implementation does not compute a `validTo` value. If temporal correctness requires an end time, apply upstream policy or extend the projector to aggregate expiration signals.

**Section sources**
- [graph-projector.ts:81-92](file://packages/memory-core/src/graph-projector.ts#L81-L92)

## Conclusion
The graph projector transforms raw memory claims into a stable, navigable entity graph. It normalizes subjects and objects into deterministic entities, groups related claims into edges, computes confidence and provenance from backing memories, and marks edges current only when supported by active, settled claims. Its deterministic IDs and closed vocabularies make the graph reproducible and safe to consume. For large workloads, batching, caching, and careful indexing will keep traversal efficient.