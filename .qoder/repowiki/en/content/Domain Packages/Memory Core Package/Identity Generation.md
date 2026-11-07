# Identity Generation

<cite>
**Referenced Files in This Document**   
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [import-mempalace.ts](file://packages/memory-core/src/import-mempalace.ts)
- [export.ts](file://packages/memory-core/src/export.ts)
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
This document explains the deterministic identity generation system used throughout the memory core. Its purpose is to produce stable, reproducible identifiers for entities, edges, claims, and conflict sets so that memory state can be reconciled across processes, snapshots, exports, imports, and event replays without relying on random allocation.

Deterministic IDs are especially important for:
- Event sourcing: the same input must always yield the same identity.
- State reconciliation: different replicas or replay runs should agree on entity and edge identities.
- Deduplication: identical semantic inputs should not create duplicate graph elements.
- Auditing and reproducibility: an identifier can be traced back to its canonical input.

The system centers on one hashing primitive, `deriveDeterministicId`, and three domain-specific wrappers: `deriveEntityId`, `deriveClaimId`, and `deriveEdgeId`.

## Project Structure
The identity logic lives in a small, focused module and is re-exported by the memory core package. Consumers use it when projecting graphs, importing legacy data, detecting conflicts, and exporting approved memory.

```mermaid
graph TB
    ids_ts["packages/memory-core/src/ids.ts"]
    index_ts["packages/memory-core/src/index.ts"]
    projector_ts["packages/memory-core/src/graph-projector.ts"]
    conflicts_ts["packages/memory-core/src/conflicts.ts"]
    import_ts["packages/memory-core/src/import-mempalace.ts"]
    export_ts["packages/memory-core/src/export.ts"]
    contracts_ts["packages/contracts/src/memory.ts"]

    index_ts --> ids_ts
    projector_ts --> ids_ts
    conflicts_ts --> ids_ts
    import_ts --> ids_ts
    export_ts --> ids_ts
    projector_ts --> contracts_ts
    conflicts_ts --> contracts_ts
    import_ts --> contracts_ts
    export_ts --> contracts_ts
```

**Diagram sources**
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

**Section sources**
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Core Components
The identity subsystem exposes four functions:

| Function | Input | Output | Purpose |
|---|---|---|---|
| `deriveDeterministicId` | A canonical string | A 32-character lowercase hexadecimal identifier formatted as five groups separated by hyphens | Hashes a normalized string into a stable, compact identifier |
| `deriveEntityId` | An object with `kind` and `name` | A typed `MemoryEntityId` | Produces a stable identity for a memory entity based on its kind and code-shaped name |
| `deriveClaimId` | A `MemoryId` and a tuple key | A typed `MemoryClaimId` | Produces a stable identity for a claim within a specific memory |
| `deriveEdgeId` | A tuple key describing a triple | A string identifier | Produces a stable identity for a graph edge derived from claims |

### Deterministic ID Algorithm
`deriveDeterministicId` computes a SHA-256 hash over a UTF-8 canonical string and returns the first 32 hex characters arranged as a UUID-like group layout. It does not add prefixes, separators, or version tags beyond the canonical input itself.

```mermaid
flowchart TD
    Start(["Canonical String"]) --> Hash["Compute SHA-256"]
    Hash --> Slice["Take First 32 Hex Characters"]
    Slice --> Group["Split Into Five Groups"]
    Group --> Join["Join With Hyphens"]
    Join --> End(["Stable Identifier"])
```

**Diagram sources**
- [ids.ts:10-18](file://packages/memory-core/src/ids.ts#L10-L18)

### Naming Conventions
Each wrapper function encodes its role through the canonical string:

| Wrapper | Canonical Format | Example Meaning |
|---|---|---|
| `deriveEntityId` | `entity\|{kind}\|{name}` | Stable identity for a named entity of a known kind |
| `deriveClaimId` | `claim\|{memoryId}\|{tupleKey}` | Stable identity for a claim inside one memory |
| `deriveEdgeId` | `edge\|{tupleKey}` | Stable identity for a projected graph edge |

The canonical strings are intentionally code-shaped and separator-delimited. This makes them:
- Human-readable enough to debug.
- Machine-parseable.
- Unlikely to collide with unrelated identifiers because the prefix and delimiter structure differ by function.

**Section sources**
- [ids.ts:10-29](file://packages/memory-core/src/ids.ts#L10-L29)

## Architecture Overview
The identity generators are low-level primitives. Higher-level components consume them to ensure that every durable or queryable identity derives from stable inputs.

```mermaid
graph TB
    subgraph "Identity Layer"
        deriveDeterministicId["deriveDeterministicId(canonical)"]
        deriveEntityId["deriveEntityId({kind,name})"]
        deriveClaimId["deriveClaimId(memoryId,tupleKey)"]
        deriveEdgeId["deriveEdgeId(tupleKey)"]
    end

    subgraph "Consumers"
        graph_projector["Graph Projector<br/>projectGraph()"]
        conflicts_module["Conflict Detection<br/>detectConflicts()"]
        mempalace_import["MemPalace Import<br/>importMemPalace()"]
        export_module["Export Approved Memory<br/>exportApprovedMemory()"]
    end

    subgraph "Contracts"
        memory_types["Typed Memory Types<br/>MemoryId, MemoryEntityId,<br/>MemoryClaimId, MemoryEntityKind"]
    end

    deriveEntityId --> graph_projector
    deriveEdgeId --> graph_projector
    deriveDeterministicId --> conflicts_module
    deriveDeterministicId --> mempalace_import
    deriveEntityId --> export_module

    graph_projector --> memory_types
    conflicts_module --> memory_types
    mempalace_import --> memory_types
    export_module --> memory_types
```

**Diagram sources**
- [ids.ts:10-29](file://packages/memory-core/src/ids.ts#L10-L29)
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

## Detailed Component Analysis

### `deriveDeterministicId`
This is the foundation of the system. It takes a single canonical string and produces a fixed-length hexadecimal identifier.

Key properties:
- Deterministic: the same input always yields the same output.
- Fixed size: always 32 lowercase hexadecimal characters grouped with hyphens.
- One-way: no meaningful information about the input can be recovered from the identifier.
- Domain-scoped by input: the caller must encode the domain, type, and relevant fields into the canonical string.

Complexity:
- Time complexity: proportional to the length of the canonical string due to hashing.
- Space complexity: constant additional memory for the hash buffer and result groups.

Collision avoidance strategy:
- Relies on SHA-256 collision resistance.
- Uses explicit canonical formatting per wrapper to avoid accidental collisions between different identity types.

**Section sources**
- [ids.ts:10-18](file://packages/memory-core/src/ids.ts#L10-L18)

### `deriveEntityId`
`deriveEntityId` creates a stable identity for a memory entity.

Input contract:
- `kind`: one of the defined `MemoryEntityKind` values such as `user`, `agent`, `lane`, `workspace`, `session`, `task`, `file`, `directory`, `symbol`, `commit`, `decision`, `memory`, `evidence`, `provider`, `test`, `handoff`, or `resource`.
- `name`: a lowercase code-shaped name constrained by the contracts layer.

Output:
- A strongly branded `MemoryEntityId`.

Naming convention:
- The canonical string begins with `entity`, followed by the entity kind and the entity name.
- This ensures that two entities with the same name but different kinds receive different identifiers.

Example scenarios:
- Entity kind `user` with name `alice` → stable entity ID derived from `entity|user|alice`.
- Entity kind `file` with name `src/main.ts` → stable entity ID derived from `entity|file|src/main.ts`.
- Entity kind `memory` with name `shared-context-note` → stable entity ID derived from `entity|memory|shared-context-note`.

Relationship to the CodeHaven ID system:
- `MemoryEntityId` is a branded UUID-style type in the contracts layer, even though this implementation produces a deterministic hex string.
- The branding keeps TypeScript callers aware that the value represents a memory entity identity rather than an arbitrary string.

**Section sources**
- [ids.ts:20-21](file://packages/memory-core/src/ids.ts#L20-L21)
- [memory.ts:100-120](file://packages/contracts/src/memory.ts#L100-L120)
- [memory.ts:300-330](file://packages/contracts/src/memory.ts#L300-L330)
- [memory.ts:500-554](file://packages/contracts/src/memory.ts#L500-L554)

### `deriveClaimId`
`deriveClaimId` creates a stable identity for a claim within a particular memory.

Input contract:
- `memoryId`: the `MemoryId` identifying the memory containing the claim.
- `tupleKey`: a stable representation of the claim’s triple shape, typically produced by `claimTupleKey`.

Output:
- A strongly branded `MemoryClaimId`.

Why both `memoryId` and `tupleKey` matter:
- A claim is scoped to a memory, so the same subject-predicate-object combination may exist in multiple memories.
- Including `memoryId` prevents cross-memory collision while still allowing deterministic reconstruction.

Example scenario:
- Claim in memory `a1b2c3d4...` whose tuple key represents `(subject=user|alice, predicate=owns, object=file|main.ts)` → stable claim ID derived from `claim|a1b2c3d4...|...`.

**Section sources**
- [ids.ts:23-24](file://packages/memory-core/src/ids.ts#L23-L24)
- [memory.ts:280-330](file://packages/contracts/src/memory.ts#L280-L330)

### `deriveEdgeId`
`deriveEdgeId` creates a stable identity for a graph edge produced by projecting claims into a knowledge graph.

Input contract:
- `tupleKey`: a canonical representation of the triple grouping used by the graph projector.

Output:
- A plain string identifier.

Role in the graph:
- Multiple claims may project onto the same logical edge.
- The edge ID is derived from the grouped triple, not from individual claim IDs.
- Edge construction also aggregates claim IDs, memory IDs, confidence, provenance, validity windows, and current status.

Example scenario:
- All claims asserting that `user|alice` owns `file|main.ts` under relation `owns` → one edge with ID derived from `edge|...` using the grouped tuple key.

**Section sources**
- [ids.ts:26-27](file://packages/memory-core/src/ids.ts#L26-L27)
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)

### Consumer Usage Patterns

#### Graph Projection
The graph projector uses `deriveEntityId` to normalize entities and `deriveEdgeId` to normalize edges. It also groups claims by their canonical tuple key before computing edge attributes.

```mermaid
sequenceDiagram
    participant Claims as "Claims"
    participant Projector as "projectGraph()"
    participant Ids as "ids.ts"
    participant Entities as "Entity Map"
    participant Edges as "Edge Map"

    Claims->>Projector: "Iterable claims"
    Projector->>Ids: "deriveEntityId(subject)"
    Ids-->>Projector: "Entity ID"
    Projector->>Entities: "Store entity"
    Projector->>Ids: "deriveEntityId(object)"
    Ids-->>Projector: "Entity ID"
    Projector->>Edges: "Group by tuple key"
    Projector->>Ids: "deriveEdgeId(tupleKey)"
    Ids-->>Projector: "Edge ID"
    Projector-->>Claims: "Sorted entities and edges"
```

**Diagram sources**
- [graph-projector.ts:24-136](file://packages/memory-core/src/graph-projector.ts#L24-L136)
- [ids.ts:20-27](file://packages/memory-core/src/ids.ts#L20-L27)

**Section sources**
- [graph-projector.ts:12-136](file://packages/memory-core/src/graph-projector.ts#L12-L136)

#### Conflict Detection
Conflict detection groups competing active claims by subject and predicate. Each conflict set receives a deterministic ID derived from the workspace, subject, and predicate.

```mermaid
flowchart TD
    Start(["Active Claims"]) --> Group["Group by Subject and Predicate"]
    Group --> Check{"Multiple Objects?"}
    Check -->|No| Skip["Not a Conflict"]
    Check -->|Yes| BuildKey["Build Conflict Key"]
    BuildKey --> Hash["deriveDeterministicId(conflict|workspace|subject|predicate)"]
    Hash --> Result["Conflict Set with Stable ID"]
    Skip --> End(["Done"])
    Result --> End
```

**Diagram sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [ids.ts:10-18](file://packages/memory-core/src/ids.ts#L10-L18)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

#### MemPalace Import
The importer uses `deriveDeterministicId` for several purposes:
- Generating content-based reference IDs for triples without explicit source IDs.
- Generating idempotency keys for imported proposals.
- Normalizing raw ref IDs into bounded identifiers when needed.

```mermaid
flowchart TD
    Start(["Raw Triple"]) --> Validate["Validate Kind, Relation, Confidence, Temporal Range"]
    Validate --> RefId{"Has Explicit Source ID?"}
    RefId -->|Yes| UseRef["Use Provided Ref ID"]
    RefId -->|No| ContentKey["deriveDeterministicId(ref|subject|predicate|object)"]
    UseRef --> Proposal["Build MemoryProposal"]
    ContentKey --> Proposal
    Proposal --> Idempotency["deriveDeterministicId(triple|refId|relation|object)"]
    Idempotency --> Result["Validated Proposal"]
```

**Diagram sources**
- [import-mempalace.ts:54-198](file://packages/memory-core/src/import-mempalace.ts#L54-L198)
- [ids.ts:10-18](file://packages/memory-core/src/ids.ts#L10-L18)

**Section sources**
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)

#### Export
The export module uses `deriveEntityId` to compute which entities are referenced by approved items and claims. It then filters and sorts the exported snapshot deterministically.

```mermaid
flowchart TD
    Snapshot["Approved Snapshot"] --> FilterItems["Filter Approved Items"]
    FilterItems --> FilterClaims["Filter Claims by Item IDs"]
    FilterClaims --> ComputeIds["deriveEntityId(subject, object)"]
    ComputeIds --> MentionSet["Collect Mentioned Entity IDs"]
    MentionSet --> FilterEntities["Filter Entities by Mentioned IDs"]
    FilterEntities --> Sort["Sort Items, Claims, Entities"]
    Sort --> Export["Return MemoryExport"]
```

**Diagram sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [ids.ts:20-21](file://packages/memory-core/src/ids.ts#L20-L21)

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)

## Dependency Analysis
The identity layer has minimal internal dependencies and strong outward-facing usage:

- `ids.ts` depends only on Node’s cryptographic hash primitive and the contract types.
- `graph-projector.ts`, `conflicts.ts`, `import-mempalace.ts`, and `export.ts` depend on `ids.ts`.
- `index.ts` re-exports the identity functions, making them part of the public surface.
- The contracts layer defines the typed identity brands and entity vocabulary consumed by all consumers.

```mermaid
graph LR
    crypto["node:crypto"]
    ids_ts["ids.ts"]
    projector_ts["graph-projector.ts"]
    conflicts_ts["conflicts.ts"]
    import_ts["import-mempalace.ts"]
    export_ts["export.ts"]
    index_ts["index.ts"]
    contracts_ts["memory.ts"]

    crypto --> ids_ts
    contracts_ts --> ids_ts
    ids_ts --> projector_ts
    ids_ts --> conflicts_ts
    ids_ts --> import_ts
    ids_ts --> export_ts
    ids_ts --> index_ts
    contracts_ts --> projector_ts
    contracts_ts --> conflicts_ts
    contracts_ts --> import_ts
    contracts_ts --> export_ts
```

**Diagram sources**
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [memory.ts:1-554](file://packages/contracts/src/memory.ts#L1-L554)

**Section sources**
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)

## Performance Considerations
- Hashing cost is dominated by SHA-256 computation over short canonical strings. For typical entity names, claim tuples, and tuple keys, this is negligible.
- The main performance-sensitive paths are those that repeatedly call identity functions during bulk operations such as graph projection, conflict detection, and import.
- Consumers already cache results where appropriate:
  - The graph projector caches entities and edge groups.
  - The exporter builds sets of mentioned IDs.
  - Conflict detection uses maps and sets to group competing claims.
- Recommended practice:
  - Avoid recomputing the same canonical string unnecessarily.
  - Prefer stable tuple keys and precomputed references when processing large claim sets.
  - Keep canonical inputs small and structured to minimize hashing work.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: Two entities with the same name collide
Likely cause:
- The entity kind differs unexpectedly, or the wrong wrapper is used.
- Verify that `deriveEntityId` is called with the correct `kind` and that the name conforms to the contracts’ lowercase code rule.

Checklist:
- Confirm the entity kind matches `memoryEntityKindSchema`.
- Confirm the entity name passes `memoryCodeSchema`.
- Compare the canonical strings conceptually: `entity|kind|name`.

**Section sources**
- [ids.ts:20-21](file://packages/memory-core/src/ids.ts#L20-L21)
- [memory.ts:100-120](file://packages/contracts/src/memory.ts#L100-L120)

### Symptom: Claim IDs change between runs
Likely cause:
- The `memoryId` or tuple key changed.
- The tuple key derivation is not stable.

Checklist:
- Ensure `memoryId` comes from the intended memory.
- Ensure `claimTupleKey` produces the same ordering and representation for equivalent claims.

**Section sources**
- [ids.ts:23-24](file://packages/memory-core/src/ids.ts#L23-L24)
- [memory.ts:280-330](file://packages/contracts/src/memory.ts#L280-L330)

### Symptom: Edge IDs appear unstable
Likely cause:
- The tuple key used for edge grouping changed order or format.
- Different claim groupings are being produced.

Checklist:
- Verify that the projector groups claims by the same canonical tuple key.
- Confirm that subject and object normalization are consistent.

**Section sources**
- [graph-projector.ts:24-136](file://packages/memory-core/src/graph-projector.ts#L24-L136)
- [ids.ts:26-27](file://packages/memory-core/src/ids.ts#L26-L27)

### Symptom: Imported MemPalace triples do not deduplicate
Likely cause:
- Raw triple order changed and no explicit source ID was provided.
- The content-based reference ID depends on subject, predicate, and object order.

Checklist:
- Provide stable explicit source IDs when possible.
- Preserve triple order during import if relying on content-based IDs.
- Inspect whether excluded entries indicate non-code entities, unsupported predicates, or invalid temporal ranges.

**Section sources**
- [import-mempalace.ts:54-198](file://packages/memory-core/src/import-mempalace.ts#L54-L198)

### Symptom: Conflict set IDs change
Likely cause:
- Workspace ID, subject, or predicate changed.
- The grouping key passed to `deriveDeterministicId` is not stable.

Checklist:
- Confirm workspace context.
- Confirm subject and predicate normalization.
- Ensure only active claims participate in conflict grouping.

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [ids.ts:10-18](file://packages/memory-core/src/ids.ts#L10-L18)

## Conclusion
The deterministic identity generation system is intentionally small and explicit. Its stability comes from:
- A single well-defined hashing primitive.
- Clear canonical string conventions per identity type.
- Tight coupling with validated, code-shaped contract types.
- Consistent usage across graph projection, conflict detection, import, and export.

For event sourcing and state reconciliation, this design means that:
- Replaying the same events reconstructs the same entities, edges, claims, and conflict sets.
- Snapshots and exports remain comparable across runs.
- Collisions are avoided by combining domain context, type prefixes, and stable tuple representations.
- Debugging remains feasible because identifiers trace back to readable canonical inputs.

When extending the system, preserve these principles: keep canonical inputs explicit, prefer deterministic construction over randomness, validate inputs through the contracts layer, and document any new identity wrapper’s canonical format.

[No sources needed since this section summarizes without analyzing specific files]