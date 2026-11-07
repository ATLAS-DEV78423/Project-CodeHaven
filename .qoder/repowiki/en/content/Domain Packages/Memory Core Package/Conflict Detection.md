# Conflict Detection

<cite>
**Referenced Files in This Document**
- [conflicts.ts](file://packages/memory-core/src/conflicts.ts)
- [claims.ts](file://packages/memory-core/src/claims.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [index.ts](file://packages/memory-core/src/index.ts)
- [conflicts.test.ts](file://packages/memory-core/test/conflicts.test.ts)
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
This document explains the conflict detection system used by the memory core to identify and group competing memory claims. A conflict occurs when multiple active memories assert different objects for the same subject-predicate relationship within a workspace. The system groups those competing claims, assigns each group a deterministic conflict identifier, and integrates with the event-driven projection pipeline so conflicts can be opened, tracked, and resolved through approval-related events.

## Project Structure
The conflict detection logic lives in the `memory-core` package:

- `packages/memory-core/src/conflicts.ts` defines the conflict data model, grouping algorithm, and public conflict detector.
- `packages/memory-core/src/claims.ts` provides claim tuple helpers and pairwise conflict detection.
- `packages/memory-core/src/ids.ts` implements deterministic ID generation using SHA-256.
- `packages/memory-core/src/replay.ts` is the event projection engine that consumes conflicts during replay.
- `packages/memory-core/src/index.ts` re-exports the public API surface.
- `packages/memory-core/test/conflicts.test.ts` documents expected behavior through tests.

```mermaid
graph TB
  Conflicts["conflicts.ts<br/>MemoryConflictSet, detectConflicts"] --> Claims["claims.ts<br/>claimTuple, claimsConflict"]
  Conflicts --> Ids["ids.ts<br/>deriveDeterministicId"]
  Replay["replay.ts<br/>event projection"] --> Conflicts
  Index["index.ts<br/>public exports"] --> Conflicts
  Tests["conflicts.test.ts<br/>behavioral examples"] --> Conflicts
```

**Diagram sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [conflicts.test.ts:1-131](file://packages/memory-core/test/conflicts.test.ts#L1-L131)

**Section sources**
- [conflicts.ts:1-64](file://packages/memory-core/src/conflicts.ts#L1-L64)
- [claims.ts:1-23](file://packages/memory-core/src/claims.ts#L1-L23)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [replay.ts:1-501](file://packages/memory-core/src/replay.ts#L1-L501)
- [index.ts:1-63](file://packages/memory-core/src/index.ts#L1-L63)
- [conflicts.test.ts:1-131](file://packages/memory-core/test/conflicts.test.ts#L1-L131)

## Core Components

### MemoryConflictSet
A `MemoryConflictSet` represents one detected conflict between competing claims:

- `conflictSetId`: Deterministic identifier derived from the workspace and subject-predicate pair.
- `workspaceId`: Workspace where the conflict was detected.
- `subject`: Canonicalized subject string.
- `predicate`: Relationship predicate shared by competing claims.
- `memoryIds`: Sorted list of memory IDs whose active claims compete under this subject-predicate.
- `status`: Either `"open"` or `"resolved"`.
- `openedAt`: Timestamp recorded when the conflict became visible.
- `acceptedMemoryId`: Optional field populated when a conflict is resolved by accepting one memory.

```mermaid
classDiagram
  class MemoryConflictSet {
    +string conflictSetId
    +string workspaceId
    +string subject
    +string predicate
    +string[] memoryIds
    +string status
    +string openedAt
    +string acceptedMemoryId
  }
```

**Diagram sources**
- [conflicts.ts:5-16](file://packages/memory-core/src/conflicts.ts#L5-L16)

**Section sources**
- [conflicts.ts:5-16](file://packages/memory-core/src/conflicts.ts#L5-L16)

### Competing Group Representation
Internally, competing claims are grouped into a temporary structure:

- `subject`: Claim subject name.
- `predicate`: Claim predicate.
- `objects`: Set of distinct object values competing for the same subject-predicate.
- `memoryIds`: Set of memory IDs producing those competing objects.

Only groups with more than one distinct object are considered conflicting.

```mermaid
classDiagram
  class CompetingGroup {
    +string subject
    +string predicate
    +Set~string~ objects
    +Set~string~ memoryIds
  }
```

**Diagram sources**
- [conflicts.ts:18-23](file://packages/memory-core/src/conflicts.ts#L18-L23)

**Section sources**
- [conflicts.ts:18-23](file://packages/memory-core/src/conflicts.ts#L18-L23)

## Architecture Overview
The conflict detection system is part of an event-driven memory projection pipeline. Active claims are periodically scanned; competing relationships are clustered into conflict sets; and lifecycle events open or resolve those conflicts.

```mermaid
sequenceDiagram
  participant Consumer as "Caller"
  participant Detector as "detectConflicts"
  participant Groups as "groupCompetingClaims"
  participant Id as "deriveDeterministicId"
  participant Projection as "replay.ts applyConflict"
  
  Consumer->>Detector: Provide active MemoryClaim[] and workspace context
  Detector->>Groups: Cluster claims by subject|predicate
  Groups-->>Detector: Competing groups with >1 object
  Detector->>Id: Derive conflictSetId from workspace, subject, predicate
  Id-->>Detector: Deterministic conflictSetId
  Detector-->>Consumer: MemoryConflictSet[]
  Projection->>Detector: Recompute on conflict_opened / conflict_resolved
  Projection->>Projection: Persist conflict state in projection snapshot
```

**Diagram sources**
- [conflicts.ts:25-64](file://packages/memory-core/src/conflicts.ts#L25-L64)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)
- [replay.ts:300-360](file://packages/memory-core/src/replay.ts#L300-L360)

## Detailed Component Analysis

### Memory Conflict Model
The `MemoryConflictSet` is the stable record returned to callers and stored in the projection snapshot. It carries enough context to reconstruct why a conflict exists without keeping full claim payloads. Resolution may add `acceptedMemoryId`, allowing downstream systems to know which memory won.

Key behaviors validated by tests:

- Multiple active claims for the same subject and predicate but different objects produce one conflict set.
- Adding another competing claim preserves the same conflict identifier while expanding the competing memory ID list.
- The memory ID list is sorted deterministically.
- Distinct predicates do not create conflicts.
- Empty claim input produces no conflicts.

**Section sources**
- [conflicts.ts:5-16](file://packages/memory-core/src/conflicts.ts#L5-L16)
- [conflicts.test.ts:35-131](file://packages/memory-core/test/conflicts.test.ts#L35-L131)

### Grouping Logic: `groupCompetingClaims`
`groupCompetingClaims` performs the clustering step:

1. Iterate over all provided claims.
2. Skip claims that are not active.
3. Convert each claim into a canonical tuple using `claimTuple`.
4. Build a map keyed by `subject|predicate`.
5. Add the claim’s object and memory ID to the matching group.
6. Return only groups where more than one distinct object exists.

```mermaid
flowchart TD
  Start(["Start"]) --> Init["Initialize empty key-to-group map"]
  Init --> Loop{"For each claim"}
  Loop -->|Not active| NextClaim["Skip claim"]
  NextClaim --> Loop
  Loop -->|Active| Tuple["Create canonical subject|predicate|object tuple"]
  Tuple --> Key["Build key = subject|predicate"]
  Key --> Exists{"Group exists?"}
  Exists -->|Yes| Add["Add object and memoryId to group"]
  Add --> Loop
  Exists -->|No| Create["Create new group with object and memoryId"]
  Create --> Loop
  Loop -->|Done| Filter["Keep groups with >1 distinct object"]
  Filter --> End(["Return competing groups"])
```

**Diagram sources**
- [conflicts.ts:25-44](file://packages/memory-core/src/conflicts.ts#L25-L44)
- [claims.ts:3-12](file://packages/memory-core/src/claims.ts#L3-L12)

**Section sources**
- [conflicts.ts:25-44](file://packages/memory-core/src/conflicts.ts#L25-L44)
- [claims.ts:3-12](file://packages/memory-core/src/claims.ts#L3-L12)

### Deterministic Conflict Identifier Generation
Conflict identifiers are generated by `deriveDeterministicId`:

1. Canonicalize the input string as UTF-8.
2. Hash it with SHA-256.
3. Take the first 32 hexadecimal characters.
4. Split them into UUID-like segments and join with hyphens.

For a conflict set, the canonical input is constructed from the workspace ID, subject, and predicate. This ensures:

- The same subject-predicate in the same workspace always produces the same conflict ID.
- New competing memories extend the existing conflict rather than creating a duplicate.
- Conflicts across workspaces remain independent.

```mermaid
flowchart TD
  Input["Canonical string:<br/>workspaceId|subject|predicate"] --> Hash["SHA-256 hash"]
  Hash --> Slice["Take first 32 hex characters"]
  Slice --> Split["Split into UUID-style parts"]
  Split --> Join["Join with hyphens"]
  Join --> Output["ConflictSetId"]
```

**Diagram sources**
- [ids.ts:10-22](file://packages/memory-core/src/ids.ts#L10-L22)
- [conflicts.ts:52-56](file://packages/memory-core/src/conflicts.ts#L52-L56)

**Section sources**
- [ids.ts:10-22](file://packages/memory-core/src/ids.ts#L10-L22)
- [conflicts.ts:52-56](file://packages/memory-core/src/conflicts.ts#L52-L56)

### Public API: `detectConflicts`
`detectConflicts` is the main entry point for consumers who already have a list of claims. It:

- Accepts a readonly array of `MemoryClaim`.
- Accepts a context containing `workspaceId` and `openedAt`.
- Calls `groupCompetingClaims`.
- Maps each competing group to a `MemoryConflictSet`.
- Sorts the competing memory IDs.
- Marks every newly detected conflict as `"open"`.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant API as "detectConflicts"
  participant G as "groupCompetingClaims"
  participant D as "deriveDeterministicId"
  
  Caller->>API: claims, {workspaceId, openedAt}
  API->>G: cluster active claims
  G-->>API: competing groups
  loop For each competing group
    API->>D: derive conflictSetId
    D-->>API: deterministic id
    API-->>Caller: MemoryConflictSet
  end
```

**Diagram sources**
- [conflicts.ts:47-64](file://packages/memory-core/src/conflicts.ts#L47-L64)

**Section sources**
- [conflicts.ts:47-64](file://packages/memory-core/src/conflicts.ts#L47-L64)

### Integration with the Approval Workflow
The event projection layer owns the ongoing conflict lifecycle:

- Content events such as `memory.proposed`, `memory.approved`, `memory.edited`, and `memory.refreshed` update items and claims.
- Transition events such as `memory.conflict_opened` and `memory.conflict_resolved` update conflict state.
- On both `memory.conflict_opened` and `memory.conflict_resolved`, the projection recomputes competing claims using `detectConflicts`.
- For `memory.conflict_opened`, the projection stores the conflict in its internal map and attaches `conflictSetId` to the relevant item.
- For `memory.conflict_resolved`, the projection marks the conflict as `"resolved"` and optionally records `acceptedMemoryId`.

```mermaid
sequenceDiagram
  participant EventStream as "Event stream"
  participant Projection as "createMemoryProjection"
  participant Mutator as "mutate"
  participant ConflictHandler as "applyConflict"
  participant Detector as "detectConflicts"
  
  EventStream->>Projection: Apply event
  Projection->>Mutator: Route content or transition event
  alt conflict_opened or conflict_resolved
    Mutator->>ConflictHandler: Handle conflict event
    ConflictHandler->>Detector: Recompute active claim conflicts
    Detector-->>ConflictHandler: Current competing groups
    ConflictHandler->>Projection: Update conflict map and item
  end
```

**Diagram sources**
- [replay.ts:300-360](file://packages/memory-core/src/replay.ts#L300-L360)
- [replay.ts:362-388](file://packages/memory-core/src/replay.ts#L362-L388)
- [conflicts.ts:47-64](file://packages/memory-core/src/conflicts.ts#L47-L64)

**Section sources**
- [replay.ts:300-360](file://packages/memory-core/src/replay.ts#L300-L360)
- [replay.ts:362-388](file://packages/memory-core/src/replay.ts#L362-L388)

### Example Conflict Scenarios

#### Scenario 1: Two Memories Compete for One Relationship
Two active memories claim different resources for the same subject and predicate. The detector creates one conflict set containing both memory IDs.

Expected behavior:

- One conflict is produced.
- The subject and predicate match the competing claims.
- The status is `"open"`.
- Both competing memory IDs appear in `memoryIds`.

**Section sources**
- [conflicts.test.ts:35-63](file://packages/memory-core/test/conflicts.test.ts#L35-L63)

#### Scenario 2: A Third Memory Joins an Existing Conflict
Adding a third competing memory does not change the conflict identifier because it is derived from workspace, subject, and predicate. The existing conflict set grows to include the new memory ID.

Expected behavior:

- Conflict identifier remains stable.
- Competing memory ID count increases.

**Section sources**
- [conflicts.test.ts:65-83](file://packages/memory-core/test/conflicts.test.ts#L65-L83)

#### Scenario 3: Noncompeting Relationships
Claims with different predicates do not conflict, even if they share subject and object.

Expected behavior:

- No conflict sets are produced.

**Section sources**
- [conflicts.test.ts:111-131](file://packages/memory-core/test/conflicts.test.ts#L111-L131)

### Pairwise Conflict Helper
The helper `claimsConflict` checks whether two individual claims conflict. It returns false unless both claims are active and share the same subject and predicate while asserting different objects. This is useful for pairwise comparisons, whereas `groupCompetingClaims` clusters many claims efficiently.

**Section sources**
- [claims.ts:14-23](file://packages/memory-core/src/claims.ts#L14-L23)

## Dependency Analysis
The conflict detection module has minimal external dependencies and intentionally low coupling:

- `conflicts.ts` depends on `claims.ts` for canonical claim tuples.
- `conflicts.ts` depends on `ids.ts` for deterministic ID generation.
- `replay.ts` depends on `conflicts.ts` to recompute conflict state during conflict-related transitions.
- `index.ts` re-exports the public types and functions.

```mermaid
graph LR
  Ids["ids.ts"] --> Conflicts["conflicts.ts"]
  Claims["claims.ts"] --> Conflicts
  Conflicts --> Replay["replay.ts"]
  Conflicts --> Index["index.ts"]
```

**Diagram sources**
- [conflicts.ts:1-4](file://packages/memory-core/src/conflicts.ts#L1-L4)
- [replay.ts:1-15](file://packages/memory-core/src/replay.ts#L1-L15)
- [index.ts:14-20](file://packages/memory-core/src/index.ts#L14-L20)

**Section sources**
- [conflicts.ts:1-4](file://packages/memory-core/src/conflicts.ts#L1-L4)
- [replay.ts:1-15](file://packages/memory-core/src/replay.ts#L1-L15)
- [index.ts:14-20](file://packages/memory-core/src/index.ts#L14-L20)

## Performance Considerations
The implementation favors simplicity and deterministic behavior over aggressive optimization. Its performance characteristics are:

- Time complexity of `groupCompetingClaims`: approximately O(n) for iterating claims, plus hashing and insertion into a map. Sorting `memoryIds` adds O(k log k) per conflict group, where k is the number of competing memories in that group.
- Space complexity: proportional to the number of unique subject-predicate keys and competing memory IDs.
- Repeated invocation cost: `detectConflicts` recomputes from scratch each time it is called. In the projection layer, this happens whenever a conflict-related event arrives.
- Large numbers of competing claims:
  - Avoid calling `detectConflicts` unnecessarily.
  - Prefer batch updates where possible.
  - Keep claim lists scoped to the workspace and active claims before invoking the detector.
  - Be aware that sorting memory IDs guarantees stability but adds logarithmic overhead per conflict group.
- Deterministic ID generation uses SHA-256 and string construction. It is constant-time relative to input size but should not be called excessively in tight loops.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: No Conflicts Are Detected
Possible causes:

- All competing claims are not active. The detector skips non-active claims.
- Claims differ in predicate. Only identical subject-predicate pairs compete.
- Claims agree on the object. Different objects are required for a conflict.
- Empty or filtered claim input was passed.

Checklist:

- Verify claim status is `"active"`.
- Verify subject names match after canonicalization.
- Verify predicates match exactly.
- Verify object values differ.
- Confirm the input contains only the relevant active claims.

**Section sources**
- [conflicts.ts:25-44](file://packages/memory-core/src/conflicts.ts#L25-L44)
- [claims.ts:14-23](file://packages/memory-core/src/claims.ts#L14-L23)
- [conflicts.test.ts:111-131](file://packages/memory-core/test/conflicts.test.ts#L111-L131)

### Symptom: Conflict Identifier Changes Unexpectedly
Possible causes:

- The workspace ID changed between calls.
- The subject or predicate used to construct the canonical string changed.
- The caller is passing different inputs than expected.

Verification steps:

- Confirm the workspace ID is stable.
- Confirm subject and predicate values are consistent.
- Use the same claim inputs for the same logical conflict.

**Section sources**
- [conflicts.ts:52-56](file://packages/memory-core/src/conflicts.ts#L52-L56)
- [ids.ts:10-22](file://packages/memory-core/src/ids.ts#L10-L22)
- [conflicts.test.ts:65-83](file://packages/memory-core/test/conflicts.test.ts#L65-L83)

### Symptom: Conflict Is Not Resolved
Possible causes:

- The resolution event did not include a valid `conflictSetId`.
- The target conflict could not be found among competing groups.
- The projection state does not contain the expected conflict.

Resolution path:

- Ensure the conflict was previously opened and stored in projection state.
- Include the correct `conflictSetId` in the resolution event.
- If the ID is omitted, the projection searches the current competing groups for a group containing the target memory ID.

**Section sources**
- [replay.ts:300-360](file://packages/memory-core/src/replay.ts#L300-L360)

## Conclusion
The conflict detection system identifies competing memory claims by clustering active claims under the same subject-predicate pair and ensuring they assert different objects. Each competing group receives a deterministic conflict identifier derived from the workspace and relationship shape. The system integrates cleanly with the event-driven projection layer, enabling conflicts to be opened, observed, and resolved as part of the approval workflow. Its design prioritizes predictability and traceability, making it straightforward to reason about competing claims even as additional memories join an existing conflict.