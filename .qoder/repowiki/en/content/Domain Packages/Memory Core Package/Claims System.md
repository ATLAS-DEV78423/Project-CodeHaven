# Claims System

<cite>
**Referenced Files in This Document**
- [claims.ts](file://packages/memory-core/src/claims.ts)
- [claims.test.ts](file://packages/memory-core/test/claims.test.ts)
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [shared-memory-fabric.md](file://docs/architecture/shared-memory-fabric.md)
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
This document explains the claims system that represents structured knowledge as subject-predicate-object triples. It focuses on:

- The `CanonicalClaimTuple` representation.
- The `claimTuple` conversion utility.
- The stable identity function `claimTupleKey`.
- The `claimsConflict` algorithm for detecting competing active claims.
- Practical examples of creating claims, computing conflict tuples, and understanding when conflicts arise.
- How claims connect to the broader memory fabric, including conflict detection and graph projection.

The implementation is pure domain code inside the memory core package and operates over normalized triple-like representations derived from memory claims.

## Project Structure
The claims logic lives under `packages/memory-core/src`, with tests under `packages/memory-core/test`. The relevant files are:

- `claims.ts`: canonical tuple type, normalization, key generation, and pairwise conflict detection.
- `conflicts.ts`: grouping active claims into conflict sets.
- `graph-projector.ts`: projecting claims into a graph of entities and edges.
- `claims.test.ts`: behavioral verification of tuple normalization, keys, and conflict behavior.
- `shared-memory-fabric.md`: architectural context describing how claims, conflicts, and projections relate.

```mermaid
graph TB
  subgraph "memory-core"
    A["claims.ts"]
    B["conflicts.ts"]
    C["graph-projector.ts"]
    T["claims.test.ts"]
  end

  subgraph "Documentation"
    D["shared-memory-fabric.md"]
  end

  T --> A
  B --> A
  C --> A
  D --> A
  D --> B
  D --> C
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

## Core Components
The claims subsystem provides four primary capabilities:

| Capability | Purpose | Input | Output | Key Behavior |
|---|---|---|---|---|
| `CanonicalClaimTuple` | Stable triple representation | None (type) | `{ subject, predicate, object }` | All values are strings. |
| `claimTuple` | Normalize a claim to a triple | `MemoryClaim` | `CanonicalClaimTuple` | Extracts subject name, predicate, and object name or string value. |
| `claimTupleKey` | Generate stable identity for a triple | `CanonicalClaimTuple` | `string` | Joins subject, predicate, and object with pipe separators. |
| `claimsConflict` | Detect pairwise conflict between two claims | Two `MemoryClaim` objects | `boolean` | Only active claims with identical subject and predicate but different objects conflict. |

Practical usage patterns:

- Create a claim by supplying a subject reference, a relation/predicate, and an object that may be either a resource reference or a plain string.
- Convert it to a canonical triple using `claimTuple`.
- Compute a stable triple identifier using `claimTupleKey`.
- Compare two claims with `claimsConflict` to determine whether they compete for the same semantic slot.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)

## Architecture Overview
Claims sit at the boundary between raw memory records and higher-level systems:

- Conflict detection uses `claimTuple` to group active claims by subject and predicate.
- Graph projection uses both `claimTuple` and `claimTupleKey` to aggregate multiple claims into deterministic edges.
- The shared memory fabric documentation describes how claims feed replay, conflict sets, and snapshots.

```mermaid
flowchart TD
  Claim["MemoryClaim"] --> Normalize["claimTuple<br/>Normalize to CanonicalClaimTuple"]
  Normalize --> Key["claimTupleKey<br/>Stable triple identity"]
  Normalize --> Conflict["claimsConflict<br/>Pairwise active-triple comparison"]
  Normalize --> Grouping["Group active claims by<br/>subject and predicate"]
  Grouping --> Conflicts["detectConflicts<br/>Produce MemoryConflictSet"]
  Normalize --> Projection["projectGraph<br/>Build entities and edges"]
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

## Detailed Component Analysis

### CanonicalClaimTuple
`CanonicalClaimTuple` is a simple record containing three string fields:

- `subject`: the normalized subject name.
- `predicate`: the relation or predicate used by the claim.
- `object`: the normalized object name or value.

Its purpose is to remove structural variation from memory claims so that identity, comparison, and grouping can rely on stable string values.

Complexity:

- Space: constant per tuple.
- Comparison: constant-time equality per field.
- Hashing/keying: linear in the length of the joined key string.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

### claimTuple Conversion Utility
`claimTuple` converts a `MemoryClaim` into a `CanonicalClaimTuple`:

- Subject is taken from the subject reference’s name.
- Predicate is taken directly from the claim.
- Object is normalized to either its string value or the referenced entity’s name.

This normalization makes claims comparable even when one claim stores a bare object string and another stores a resource reference pointing to the same named entity.

Behavioral guarantees verified by tests:

- Normalized triples ignore differences between resource references and bare string objects when their names match.
- The resulting triple has predictable subject, predicate, and object values.

```mermaid
flowchart TD
  Start(["Receive MemoryClaim"]) --> ExtractSubject["Extract subject.name"]
  ExtractSubject --> ExtractPredicate["Extract predicate"]
  ExtractPredicate --> CheckObject{"Is object a string?"}
  CheckObject -->|Yes| UseString["Use object as-is"]
  CheckObject -->|No| UseName["Use object.name"]
  UseString --> BuildTuple["Build { subject, predicate, object }"]
  UseName --> BuildTuple
  BuildTuple --> End(["Return CanonicalClaimTuple"])
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)

### claimTupleKey Stable Identity
`claimTupleKey` generates a stable string identity for a canonical triple by joining its subject, predicate, and object with pipe characters.

Implications:

- Two triples with the same subject, predicate, and object always produce the same key.
- Keys are suitable for use as map identifiers, edge identifiers, or deduplication tokens.
- Ordering depends on lexicographic ordering of the full concatenated string, which is why downstream components often sort by additional fields when constructing deterministic outputs.

Test coverage confirms:

- The key for a normalized triple matches the expected subject-predicate-object format.
- Different input shapes producing the same normalized triple also produce the same key.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)

### claimsConflict Detection Algorithm
`claimsConflict` determines whether two claims compete:

1. Reject any pair where either claim is not active.
2. Normalize both claims to canonical triples.
3. Require identical subjects and predicates.
4. Require different objects.

Only when all conditions hold do the claims conflict.

```mermaid
flowchart TD
  Start(["claimsConflict(left, right)"]) --> ActiveCheck{"Both active?"}
  ActiveCheck -->|No| NoConflict["Return false"]
  ActiveCheck -->|Yes| LeftTuple["leftTuple = claimTuple(left)"]
  LeftTuple --> RightTuple["rightTuple = claimTuple(right)"]
  RightTuple --> MatchSubject{"Same subject?"}
  MatchSubject -->|No| NoConflict
  MatchSubject -->|Yes| MatchPredicate{"Same predicate?"}
  MatchPredicate -->|No| NoConflict
  MatchPredicate -->|Yes| DiffObject{"Different object?"}
  DiffObject -->|Yes| Conflict["Return true"]
  DiffObject -->|No| NoConflict
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)

Practical rules:

- A stale claim never conflicts with an active claim.
- Two active claims with the same subject, predicate, and object do not conflict.
- Two active claims with the same subject and predicate but different objects conflict, regardless of which memory produced them.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)

### Relationship to Conflict Detection
The pairwise `claimsConflict` function is complemented by `detectConflicts`, which groups active claims by subject and predicate and produces one conflict set whenever more than one distinct object appears.

Key behaviors:

- Only active claims participate.
- Groups are keyed by subject and predicate.
- Distinct object counts determine whether a group becomes a conflict set.
- Each conflict set receives a deterministic id based on workspace, subject, and predicate.
- Competing memory ids are sorted for determinism.

```mermaid
sequenceDiagram
  participant Claims as "Active MemoryClaims"
  participant Tuple as "claimTuple"
  participant Group as "groupCompetingClaims"
  participant Detector as "detectConflicts"
  participant Set as "MemoryConflictSet"

  Claims->>Tuple: normalize each claim
  Tuple-->>Group: subject|predicate triples
  Group->>Group: collect distinct objects per subject|predicate
  Group-->>Detector: groups with more than one object
  Detector->>Set: derive deterministic conflict id
  Detector-->>Set: include workspace, subject, predicate, sorted memoryIds
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

### Relationship to Graph Projection
Graph projection consumes claims and turns them into entities and edges:

- `claimTuple` normalizes each claim.
- `claimTupleKey` identifies equivalent triples across claims.
- Multiple claims mapping to the same triple are aggregated into one edge.
- Edge metadata includes claim ids, source memory ids, confidence, provenance, and current status.

```mermaid
flowchart TD
  ClaimA["Claim A"] --> TupleA["claimTuple"]
  ClaimB["Claim B"] --> TupleB["claimTuple"]
  TupleA --> KeyA["claimTupleKey"]
  TupleB --> KeyB["claimTupleKey"]
  KeyA --> Group["Aggregate by triple key"]
  KeyB --> Group
  Group --> Edge["MemoryGraphEdge"]
  Edge --> Snapshot["Projection snapshot"]
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

Important distinction:

- Graph projection aggregates claims by triple identity; it does not itself reject conflicting claims.
- Conflict detection is separate and reports competing active claims.
- The projector still includes multiple competing claims in the same edge when appropriate, while marking currentness and provenance based on item settlement and claim status.

**Section sources**
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

## Dependency Analysis
The claims module is intentionally small and focused. Its dependencies flow outward to consumers rather than inward through many collaborators.

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>MemoryClaim types"] --> Claims["claims.ts"]
  Claims --> Conflicts["conflicts.ts"]
  Claims --> Projector["graph-projector.ts"]
  Tests["claims.test.ts"] --> Claims
  FabricDoc["shared-memory-fabric.md"] --> Claims
  FabricDoc --> Conflicts
  FabricDoc --> Projector
```

**Diagram sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

Observations:

- `claims.ts` has no runtime dependency beyond the contract types imported from `@codehaven/contracts`.
- `conflicts.ts` depends on `claims.ts` and deterministic id derivation utilities.
- `graph-projector.ts` depends on `claims.ts` and id derivation utilities.
- Consumers read from these modules rather than introducing circular relationships.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)

## Performance Considerations
- `claimTuple` performs constant-time field extraction and normalization.
- `claimTupleKey` creates a new string whose cost is proportional to the combined length of subject, predicate, and object.
- `claimsConflict` performs constant-time checks after normalization.
- `detectConflicts` iterates active claims once and groups them by subject-predicate key, making it approximately linear in the number of active claims.
- `projectGraph` builds maps and groups by triple key, then sorts final entities and edges; its dominant costs are linear aggregation plus sorting.

Recommendations:

- Reuse canonical triples and keys when performing repeated comparisons.
- Avoid recomputing `claimTuple` for the same claim in hot paths if callers already hold the triple.
- Keep claim lists filtered to active claims before calling conflict detection to reduce unnecessary work.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

Common scenarios and interpretations:

| Scenario | Expected Result | Reason |
|---|---:|---|
| One claim is active and the other is stale | No conflict | `claimsConflict` requires both claims to be active. |
| Two active claims have the same subject, predicate, and object | No conflict | Objects must differ for a conflict. |
| Two active claims have the same subject and predicate but different objects | Conflict | This is the exact condition detected by `claimsConflict`. |
| Two claims map to the same triple key | Not automatically a conflict | They may represent the same fact from different memories; conflict detection only flags differing objects. |
| A conflict exists but the graph shows both claims | Normal | Graph projection aggregates claims into edges; conflict detection reports competition separately. |

Debugging steps:

1. Normalize both claims with `claimTuple`.
2. Compare subjects and predicates.
3. Compare objects.
4. Verify both claims have `active` status.
5. If building conflict sets, check the subject-predicate group for more than one distinct object.
6. If projecting graphs, confirm that triple keys are consistent and that edge provenance/currentness reflect item settlement and claim status.

**Section sources**
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [claims.test.ts:1-97](file://packages/memory-core/test/claims.test.ts#L1-L97)
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [graph-projector.ts:1-136](file://packages/memory-core/src/graph-projector.ts#L1-L136)
- [shared-memory-fabric.md:100-184](file://docs/architecture/shared-memory-fabric.md#L100-L184)

## Conclusion
The claims system provides a clean, stable representation of structured knowledge as triples. `CanonicalClaimTuple` captures the normalized shape, `claimTuple` derives it from memory claims, `claimTupleKey` gives a stable identity, and `claimsConflict` detects competing active facts. These primitives feed two important downstream systems:

- Conflict detection groups active claims by subject and predicate and emits deterministic conflict sets when competing objects appear.
- Graph projection aggregates claims into entities and edges while preserving provenance, confidence, and currentness.

Together, these pieces make claims the foundational layer for conflict-aware, deterministic reasoning over shared memory.

[No sources needed since this section summarizes without analyzing specific files]