# Resource Overlap Detection

<cite>
**Referenced Files in This Document**
- [resource-overlap.ts](file://packages/collaboration-domain/src/resource-overlap.ts)
- [coordination.ts](file://packages/contracts/src/coordination.ts)
- [engine.ts](file://packages/collaboration-domain/src/engine.ts)
- [resource-overlap.test.ts](file://packages/collaboration-domain/test/resource-overlap.test.ts)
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
This document explains the resource overlap detection utilities used by the coordination engine to determine whether concurrent agent operations conflict. The module defines a stable canonical representation for resources and provides three core helpers:

- `canonicalResourceKey`: normalizes a resource into a stable equality surface.
- `resourcesOverlap`: determines whether two resources target the same logical scope.
- `operationsConflict`: determines whether two overlapping resources are incompatible based on their operation and mode.
- `resourcesConflict`: combines overlap and operation-mode checks into a single conflict decision.

These helpers do not enforce policy, negotiate ownership, or decide handoffs. They only report whether two resources overlap and whether their requested operations can coexist. The coordination engine consumes these results when resolving claims, evaluating waiting requests, and deciding whether a handoff is safe.

## Project Structure
The overlap logic lives in the collaboration domain package and depends on shared contract types from the contracts package. The coordination engine imports the overlap helpers and uses them throughout claim resolution and handoff processing.

```mermaid
graph TB
  Contracts["Contracts<br/>coordination.ts"]
  Overlap["Overlap Helpers<br/>resource-overlap.ts"]
  Engine["Coordination Engine<br/>engine.ts"]
  Tests["Overlap Tests<br/>resource-overlap.test.ts"]

  Contracts --> Overlap
  Overlap --> Engine
  Tests --> Overlap
```

**Diagram sources**
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [engine.ts:1-30](file://packages/collaboration-domain/src/engine.ts#L1-L30)
- [resource-overlap.test.ts:1-77](file://packages/collaboration-domain/test/resource-overlap.test.ts#L1-L77)

**Section sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [engine.ts:1-30](file://packages/collaboration-domain/src/engine.ts#L1-L30)

## Core Components
The resource model is defined by the coordination contract and used uniformly across overlap detection and the engine.

| Field | Meaning | Notes |
|---|---|---|
| `kind` | Logical resource category | Includes file, directory, symbol, check, process, port, dependency, config, git, and memory. |
| `key` | Stable identifier for the resource | File/directory keys must be repository-relative paths; other kinds use opaque identifiers. |
| `operation` | Intended action | Includes read, write, execute, publish, and review. |
| `mode` | Claim behavior | Includes shared, exclusive, and approval. |

A canonical resource key joins kind and key with a colon separator. For files and directories, this produces strings such as `file:src/index.ts` or `directory:src`. This normalized form is what the engine uses for indexing, comparison, event payloads, and claim lookup.

The overlap helpers operate on typed `CoordinationResource` objects rather than raw strings. Canonical keys are used primarily for identity and persistence surfaces; overlap logic still inspects `kind`, `key`, `operation`, and `mode`.

**Section sources**
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [engine.ts:350-380](file://packages/collaboration-domain/src/engine.ts#L350-L380)

## Architecture Overview
The overlap module is intentionally narrow. It computes properties of two resources without holding state. The coordination engine owns state—intents, claims, handoffs, checkpoints—and calls the overlap helpers during mutation steps.

```mermaid
sequenceDiagram
    participant Caller as "Engine caller"
    participant Engine as "Coordination engine"
    participant Overlap as "Overlap helpers"
    participant Claims as "Engine claim state"

    Caller->>Engine: "requestResources(resources)"
    Engine->>Claims: "inspect active and waiting claims"
    Engine->>Overlap: "resourcesOverlap(existing, candidate)"
    Overlap-->>Engine: "overlap result"
    Engine->>Overlap: "operationsConflict(existing, candidate)"
    Overlap-->>Engine: "conflict result"
    Engine->>Engine: "grant / wait / reject"
    Engine-->>Caller: "ClaimDecision or error"
```

**Diagram sources**
- [engine.ts:480-530](file://packages/collaboration-domain/src/engine.ts#L480-L530)
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

The engine also uses `canonicalResourceKey` to build durable event records, index claims by stable keys, and match claims during releases, pauses, approvals, transfers, and handoffs.

**Section sources**
- [engine.ts:350-380](file://packages/collaboration-domain/src/engine.ts#L350-L380)
- [engine.ts:650-720](file://packages/collaboration-domain/src/engine.ts#L650-L720)
- [engine.ts:1560-1670](file://packages/collaboration-domain/src/engine.ts#L1560-L1670)

## Detailed Component Analysis

### Resource Model
The resource model is the foundation for all overlap decisions.

- **Kind**: Determines which equality rule applies. Path-like kinds (`file`, `directory`) support ancestor relationships. Memory resources require exact key equality. Other kinds require both kind and key to match.
- **Key**: Must be valid for its kind. File and directory keys are repository-relative paths; other kinds are opaque identifiers.
- **Operation**: Describes intent. Read is treated specially so that multiple shared reads can coexist.
- **Mode**: Describes claim semantics. Approval-mode claims always conflict with any other claim because they require human authorization before execution. Shared mode allows concurrent readers; exclusive and approval modes are more restrictive.

```mermaid
flowchart TD
  Start(["Two CoordinationResource values"]) --> CheckMemory{"Either is memory?"}
  CheckMemory -->|Yes| MemoryRule["Require equal kind and equal key"]
  CheckMemory -->|No| CheckPath{"Either is file or directory?"}
  CheckPath -->|Yes| PathRule["Apply path ancestor or exact-key rule"]
  CheckPath -->|No| ExactRule["Require equal kind and equal key"]
  MemoryRule --> End(["Overlap decision"])
  PathRule --> End
  ExactRule --> End
```

**Diagram sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)

#### Examples
- Same file read and write: overlap is true because both refer to the same path.
- Parent directory and descendant file: overlap is true because the directory is an ancestor of the file.
- Two different files under the same parent: overlap is false.
- Two memory resources: overlap is true only if both kind and key are identical.
- Process and port with the same key: overlap is false because their kinds differ.

**Section sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [resource-overlap.test.ts:1-77](file://packages/collaboration-domain/test/resource-overlap.test.ts#L1-L77)

### Canonical Resource Key Normalization
`canonicalResourceKey` delegates to the contract’s formatter and returns a string composed of the resource’s kind and key. This value is used where the engine needs a stable, serializable identifier for a resource.

Important distinctions:
- `canonicalResourceKey` normalizes identity but does not compute overlap.
- Two resources may have different canonical keys yet still overlap when one is a directory ancestor of another.
- The engine uses canonical keys for event payloads, indexes, and matching claims by stable identity.

```mermaid
flowchart TD
  Input["CoordinationResource { kind, key }"] --> Format["formatCanonicalResourceKey"]
  Format --> Output["'kind:key' string"]
  Output --> EngineUse["Engine indexes, events, and lookups"]
```

**Diagram sources**
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [resource-overlap.ts:1-20](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L20)
- [engine.ts:350-380](file://packages/collaboration-domain/src/engine.ts#L350-L380)

**Section sources**
- [resource-overlap.ts:1-20](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L20)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [engine.ts:350-380](file://packages/collaboration-domain/src/engine.ts#L350-L380)

### Operations Conflict Comparison
`operationsConflict` decides whether two overlapping resources are incompatible. Its rules are:

1. If either resource has mode `approval`, the pair conflicts.
2. If both resources are read operations on shared-mode resources, they do not conflict.
3. Otherwise, they conflict.

This means:
- A write or execute against a read resource conflicts.
- A shared read against a shared read does not conflict.
- Any non-read operation conflicts with a read unless special engine-level policy overrides it.
- Approval-mode acts as a hard conflict gate because such claims require explicit authorization.

```mermaid
flowchart TD
  Start(["left, right"]) --> Approval{"Either mode is 'approval'?"}
  Approval -->|Yes| Conflict["Return conflict"]
  Approval -->|No| BothSharedRead{"Both operation is 'read'<br/>and both mode is 'shared'?"}
  BothSharedRead -->|Yes| NoConflict["Return no conflict"]
  BothSharedRead -->|No| Conflict
```

**Diagram sources**
- [resource-overlap.ts:22-45](file://packages/collaboration-domain/src/resource-overlap.ts#L22-L45)

**Section sources**
- [resource-overlap.ts:22-45](file://packages/collaboration-domain/src/resource-overlap.ts#L22-L45)
- [resource-overlap.test.ts:50-77](file://packages/collaboration-domain/test/resource-overlap.test.ts#L50-L77)

### Resources Overlap Detection
`resourcesOverlap` answers whether two resources target the same logical scope.

Rules:
- Memory resources overlap only when both kind and key are equal.
- Path resources (file or directory) follow ancestor-aware rules:
  - A directory overlaps with itself, any descendant file, or any descendant directory.
  - A file overlaps with another file only when their keys are exactly equal.
  - A file does not overlap with a directory whose key equals the file’s path unless the directory is explicitly a parent path.
- Non-path resources overlap only when both kind and key are equal.

Edge cases covered by tests:
- `file("src/index.ts")` overlaps itself.
- Different files under the same parent do not overlap.
- `directory("src")` overlaps a file under `src`.
- `directory("src")` overlaps a nested directory under `src`.
- `directory("src")` does not overlap `test/index.ts`.
- A file named like a directory does not make them overlap unless their keys are equal.

```mermaid
flowchart TD
  Start(["left, right"]) --> Memory{"memory or memory?"}
  Memory -->|Yes| MemEqual{"kind equal and key equal?"}
  MemEqual -->|Yes| OverlapTrue["Overlap"]
  MemEqual -->|No| OverlapFalse["No overlap"]
  Memory -->|No| Path{"file or directory?"}
  Path -->|Yes| DirCheck{"Is left or right a directory?"}
  DirCheck -->|Yes| Ancestor["Directory is ancestor or equal to child?"]
  DirCheck -->|No| FileExact["Keys must be equal"]
  Path -->|No| KindKey{"kind equal and key equal?"}
  KindKey -->|Yes| OverlapTrue
  KindKey -->|No| OverlapFalse
```

**Diagram sources**
- [resource-overlap.ts:1-21](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L21)
- [resource-overlap.test.ts:20-49](file://packages/collaboration-domain/test/resource-overlap.test.ts#L20-L49)

**Section sources**
- [resource-overlap.ts:1-21](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L21)
- [resource-overlap.test.ts:20-49](file://packages/collaboration-domain/test/resource-overlap.test.ts#L20-L49)

### Resources Conflict Determination
`resourcesConflict` combines overlap and operation-mode logic:

```
resourcesConflict(left, right) = resourcesOverlap(left, right) AND operationsConflict(left, right)
```

This makes conflict detection two-stage:
1. Do the resources target the same scope?
2. Can their operations and modes coexist?

If either stage fails, there is no conflict. If both succeed, the engine treats the pair as conflicting.

```mermaid
flowchart TD
  Start(["left, right"]) --> Overlap["resourcesOverlap"]
  Overlap -->|false| NoConflict["No conflict"]
  Overlap -->|true| OpConflict["operationsConflict"]
  OpConflict -->|true| Conflict["Conflict"]
  OpConflict -->|false| NoConflict
```

**Diagram sources**
- [resource-overlap.ts:47-51](file://packages/collaboration-domain/src/resource-overlap.ts#L47-L51)

**Section sources**
- [resource-overlap.ts:47-51](file://packages/collaboration-domain/src/resource-overlap.ts#L47-L51)

## Dependency Analysis
The overlap module has minimal dependencies:

- It imports the `CoordinationResource` type and `formatCanonicalResourceKey` from the contracts package.
- It exports pure functions with no internal state.
- The coordination engine imports `canonicalResourceKey`, `resourcesConflict`, and `resourcesOverlap`.
- Tests import the exported helpers directly.

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>coordination.ts"] --> Overlap["resource-overlap.ts"]
  Overlap --> Engine["engine.ts"]
  Tests["resource-overlap.test.ts"] --> Overlap
```

**Diagram sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [engine.ts:1-30](file://packages/collaboration-domain/src/engine.ts#L1-L30)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)
- [resource-overlap.test.ts:1-77](file://packages/collaboration-domain/test/resource-overlap.test.ts#L1-L77)

**Section sources**
- [resource-overlap.ts:1-51](file://packages/collaboration-domain/src/resource-overlap.ts#L1-L51)
- [engine.ts:1-30](file://packages/collaboration-domain/src/engine.ts#L1-L30)
- [coordination.ts:1-200](file://packages/contracts/src/coordination.ts#L1-L200)

## Performance Considerations
- Each helper runs in constant time relative to its inputs: string comparisons, prefix checks, and simple boolean logic.
- `resourcesOverlap` performs at most one ancestor check per directory operand.
- `operationsConflict` performs a small fixed set of property checks.
- `resourcesConflict` composes both helpers and remains cheap.
- The engine calls these helpers inside loops over existing claims and waiting requests, so total cost grows with claim count.
- Using canonical keys for indexing reduces repeated object comparison work elsewhere in the engine.

There are no allocations beyond primitive comparisons in the helpers themselves. Heavywork belongs to the engine’s claim scanning and event replay logic, not to the overlap module.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide
Common confusion points and how to diagnose them:

| Symptom | Likely Cause | What to Inspect |
|---|---|---|
| Two agents editing different files under the same folder are blocked unexpectedly | One side may be claiming a directory instead of a file, or using a broader operation/mode | Compare `kind`, `key`, `operation`, and `mode`; verify whether a directory ancestor is involved |
| Two reads block each other | At least one resource is not a shared read, or one has approval mode | Check whether both are `operation: "read"` and `mode: "shared"` |
| Memory resources collide unexpectedly | Two memory resources share the same kind and key | Inspect the memory resource key and ensure unique identities |
| A file and a similarly named directory do not conflict | Their keys are not equal and neither is an ancestor of the other | Verify exact path equality and parent-child relationship |
| Handoff or release cannot find a claim | Canonical key mismatch between stored and requested resource | Compare `canonicalResourceKey(claim.resource)` with the requested key |

Recommended debugging steps:
1. Print the two `CoordinationResource` values being compared.
2. Compute `canonicalResourceKey` for each and compare those strings.
3. Run `resourcesOverlap` first to confirm scope overlap.
4. Run `operationsConflict` second to confirm operation-mode compatibility.
5. Use the existing test patterns as reference for expected behavior.

**Section sources**
- [resource-overlap.test.ts:1-77](file://packages/collaboration-domain/test/resource-overlap.test.ts#L1-L77)
- [engine.ts:480-530](file://packages/collaboration-domain/src/engine.ts#L480-L530)

## Conclusion
The resource overlap detection module provides a clean separation between scope overlap and operation compatibility. Its responsibilities are narrow and precise:

- Normalize resource identity through canonical keys.
- Detect overlap across file, directory, memory, and opaque resource kinds.
- Determine whether overlapping operations can coexist.
- Expose a combined conflict predicate for the coordination engine.

What it does not do:
- It does not enforce authorization, ownership, or business policy.
- It does not resolve contention by choosing winners.
- It does not perform handoffs, approvals, retries, or scheduling.
- It does not mutate engine state.

The coordination engine consumes these results to decide whether a claim should be granted, placed in a waiting queue, rejected, or eligible for transfer. Policy, governance, and user-facing decisions remain outside this module.

[No sources needed since this section summarizes without analyzing specific files]