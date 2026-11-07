# Data Export & Import

<cite>
**Referenced Files in This Document**
- [export.ts](file://packages/memory-core/src/export.ts)
- [import-mempalace.ts](file://packages/memory-core/src/import-mempalace.ts)
- [replay.ts](file://packages/memory-core/src/replay.ts)
- [graph-projector.ts](file://packages/memory-core/src/graph-projector.ts)
- [ids.ts](file://packages/memory-core/src/ids.ts)
- [export.test.ts](file://packages/memory-core/test/export.test.ts)
- [import-mempalace.test.ts](file://packages/memory-core/test/import-mempalace.test.ts)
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
This document explains the memory core’s data export and import capabilities:

- **Export**: `exportApprovedMemory` produces a controlled `MemoryExport` containing only approved or refreshed memory items, their claims, and the entities those claims mention. It intentionally excludes non-approved items while recording why they were excluded.
- **Import**: The MemPalace import system converts triples from external triple formats into internal `MemoryProposal` records. It supports drawer-based sources, exclusion reasons, confidence and temporal metadata, scope control, and deterministic idempotency keys.

These features are designed for safe migration, snapshot sharing, and ingestion of external structured knowledge without leaking secrets or unapproved content.

## Project Structure
The relevant code lives in the memory core package:

```mermaid
graph TB
  subgraph "memory-core"
    Export["export.ts"]
    MemPalace["import-mempalace.ts"]
    Replay["replay.ts"]
    Graph["graph-projector.ts"]
    Ids["ids.ts"]
  end

  Export --> Replay
  Export --> Graph
  Export --> Ids
  MemPalace --> Ids
```

**Diagram sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [replay.ts:1-40](file://packages/memory-core/src/replay.ts#L1-L40)
- [graph-projector.ts:1-30](file://packages/memory-core/src/graph-projector.ts#L1-L30)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [replay.ts:1-40](file://packages/memory-core/src/replay.ts#L1-L40)
- [graph-projector.ts:1-30](file://packages/memory-core/src/graph-projector.ts#L1-L30)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

## Core Components

### Memory Export
- `MemoryExport` carries:
  - `schemaVersion`: fixed at `1`.
  - `exportedAt`: timestamp supplied by the caller or generated at call time.
  - `workspaceId`: optional label attached to the export; it does not act as a filter.
  - `items`: only items with status `approved` or `refreshed`, sorted by id.
  - `claims`: only claims whose `memoryId` is among exported items, sorted by id.
  - `entities`: only entities mentioned by exported claims, sorted by id.
  - `excluded`: every non-exported item mapped to its reason (its status), sorted by memory id.

Key behaviors:
- Exporting is a projection over an existing `MemorySnapshot`; it does not mutate state.
- Deterministic ordering makes repeated exports of the same snapshot stable.
- Sensitive transcript/prompt fields are absent because the exported structures use the public `MemoryItem` and `MemoryClaim` types.

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [export.test.ts:1-171](file://packages/memory-core/test/export.test.ts#L1-L171)

### MemPalace Import
The MemPalace subsystem accepts three input shapes:

| Input | Purpose |
|---|---|
| `MemPalaceEntity[]` | Maps entity names to kinds so subject entities can be typed when possible. |
| `MemPalaceTriple[]` | Primary triple records converted into proposals. |
| `MemPalaceDrawer[]` | Named groups of triples whose source ref identifies the drawer. |

Important types:

| Type | Meaning |
|---|---|
| `MemPalaceTriple` | Triple with subject, predicate, object, optional confidence, validFrom, validTo, and source. |
| `MemPalaceDrawer` | Drawer id plus ordered triples. |
| `MemPalaceImportOptions` | Optional `scope`, `now`, and other options. |
| `MemPalaceImportExclusionReason` | One of seven documented rejection reasons. |
| `MemPalaceImportResult` | Successful `proposals` and per-triple `excluded` entries. |

Validation and conversion rules:
- Subject and object must pass the contract’s code schema; otherwise the triple is excluded as `non_code_entity`.
- If either side looks like a credential, the triple is excluded as `credential_shaped`.
- Predicate must be a known relation; otherwise it is excluded as `unsupported_predicate`.
- Confidence defaults to `0.5` and must be within `[0, 1]`.
- Temporal range must parse as ISO timestamps and satisfy `validFrom < validTo`.
- Shared scopes (`workspace_shared`, `session_shared`) require a workspace identifier; if none is available, the triple is excluded as `workspace_id_required`.
- Every accepted triple becomes a `MemoryProposal` with kind `fact`, default scope `agent_private`, one claim derived from the triple, and a deterministic `idempotencyKey`.
- A final contract validation step ensures no malformed proposal escapes; failures are recorded as `invalid_proposal`.

**Section sources**
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)
- [import-mempalace.test.ts:1-342](file://packages/memory-core/test/import-mempalace.test.ts#L1-L342)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Exporter as "exportApprovedMemory"
    participant Snapshot as "MemorySnapshot"
    participant Graph as "projectGraph"
    participant Ids as "deriveEntityId"

    Caller->>Exporter: "Provide snapshot and options"
    Exporter->>Snapshot: "Filter approved/refreshed items"
    Exporter->>Snapshot: "Select claims for exported items"
    Exporter->>Graph: "Collect mentioned entities"
    Graph->>Ids: "Compute entity ids"
    Ids-->>Graph: "Deterministic entity ids"
    Graph-->>Exporter: "Relevant entities"
    Exporter-->>Caller: "MemoryExport"
```

**Diagram sources**
- [export.ts:18-64](file://packages/memory-core/src/export.ts#L18-L64)
- [graph-projector.ts:18-136](file://packages/memory-core/src/graph-projector.ts#L18-L136)
- [ids.ts:14-29](file://packages/memory-core/src/ids.ts#L14-L29)

```mermaid
flowchart TD
  Start(["Start importMemPalace"]) --> Collect["Collect drawers then top-level triples"]
  Collect --> RefId["Derive bounded refId or deterministic fallback"]
  RefId --> CodeCheck{"Subject/object are code?"}
  CodeCheck -->|No| ExcludeNonCode["Exclude as non_code_entity"]
  CodeCheck -->|Yes| SecretCheck{"Credential-shaped?"}
  SecretCheck -->|Yes| ExcludeSecret["Exclude as credential_shaped"]
  SecretCheck -->|No| RelationCheck{"Known relation?"}
  RelationCheck -->|No| ExcludePredicate["Exclude as unsupported_predicate"]
  RelationCheck -->|Yes| ConfidenceCheck{"Confidence in [0,1]?"}
  ConfidenceCheck -->|No| ExcludeConfidence["Exclude as invalid_confidence"]
  ConfidenceCheck -->|Yes| TimeCheck{"Valid ISO range?"}
  TimeCheck -->|No| ExcludeTime["Exclude as invalid_temporal_range"]
  TimeCheck -->|Yes| ScopeCheck{"Shared scope needs workspace?"}
  ScopeCheck -->|Yes| ExcludeWorkspace["Exclude as workspace_id_required"]
  ScopeCheck -->|No| BuildProposal["Build MemoryProposal"]
  BuildProposal --> ValidateProposal{"Contract parses?"}
  ValidateProposal -->|No| ExcludeInvalid["Exclude as invalid_proposal"]
  ValidateProposal -->|Yes| Append["Append to proposals"]
  Append --> Next["Next triple"]
  ExcludeNonCode --> Next
  ExcludeSecret --> Next
  ExcludePredicate --> Next
  ExcludeConfidence --> Next
  ExcludeTime --> Next
  ExcludeWorkspace --> Next
  ExcludeInvalid --> Next
  Next --> End(["Return proposals and exclusions"])
```

**Diagram sources**
- [import-mempalace.ts:40-198](file://packages/memory-core/src/import-mempalace.ts#L40-L198)

## Detailed Component Analysis

### Exported Data Model

| Field | Type | Behavior |
|---|---|---|
| `schemaVersion` | `1` | Fixed export format version. |
| `exportedAt` | ISO string | Timestamp provided by options or current time. |
| `workspaceId` | Optional string | Optional label copied from options; not a filter. |
| `items` | Readonly array of `MemoryItem` | Only `approved` or `refreshed` items. |
| `claims` | Readonly array of `MemoryClaim` | Claims tied to exported items. |
| `entities` | Readonly array of `MemoryEntity` | Entities referenced by exported claims. |
| `excluded` | Readonly array of `{ memoryId, reason }` | Non-exported items with their status as reason. |

Complexity:
- Filtering items: O(n).
- Selecting claims: O(m) where m is number of claims.
- Building entity set: O(c) where c is number of claims.
- Sorting all outputs: O(k log k) where k is output size.

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [export.test.ts:28-171](file://packages/memory-core/test/export.test.ts#L28-L171)

### MemPalace Data Model

| Field | Type | Notes |
|---|---|---|
| `MemPalaceEntity.id` | string | Stable identity used by callers; not directly part of proposal. |
| `MemPalaceEntity.name` | string | Used to map to a memory entity kind. |
| `MemPalaceEntity.type` | Optional string | Accepted only if it matches a known `MemoryEntityKind`; otherwise treated as generic memory. |
| `MemPalaceTriple.subject` | string | Must be a valid code reference. |
| `MemPalaceTriple.predicate` | string | Must be a supported memory relation. |
| `MemPalaceTriple.object` | string | Must be a valid code reference. |
| `MemPalaceTriple.confidence` | Optional number | Defaults to `0.5`; must be between `0` and `1`. |
| `MemPalaceTriple.validFrom` | Optional ISO timestamp | Validated together with `validTo`. |
| `MemPalaceTriple.validTo` | Optional ISO timestamp | Must be later than `validFrom` when both are present. |
| `MemPalaceTriple.source` | Optional string | Determines the proposal’s `sourceRefs.refId`. |
| `MemPalaceDrawer.id` | string | Identifies a drawer group; triples from drawers inherit this ref id. |

Exclusion reasons:

| Reason | Trigger |
|---|---|
| `non_code_entity` | Subject or object fails the code schema. |
| `credential_shaped` | Subject or object resembles a secret pattern. |
| `unsupported_predicate` | Predicate is not a recognized relation. |
| `invalid_temporal_range` | Invalid ISO timestamp or `validFrom >= validTo`. |
| `invalid_confidence` | Confidence outside `[0, 1]`. |
| `workspace_id_required` | Shared scope selected but no workspace context is available. |
| `invalid_proposal` | Final contract validation rejects the built proposal. |

**Section sources**
- [import-mempalace.ts:12-60](file://packages/memory-core/src/import-mempalace.ts#L12-L60)
- [import-mempalace.ts:62-198](file://packages/memory-core/src/import-mempalace.ts#L62-L198)
- [import-mempalace.test.ts:1-342](file://packages/memory-core/test/import-mempalace.test.ts#L1-L342)

### Data Flows

#### Export Flow
1. Filter `MemorySnapshot.items` to approved or refreshed statuses.
2. Sort exported items by id.
3. Select claims whose `memoryId` appears in exported items.
4. Derive entity ids from subjects and objects of exported claims.
5. Filter snapshot entities to those mentioned.
6. Record excluded items with their status.
7. Return a deterministic `MemoryExport`.

```mermaid
flowchart TD
  In["MemorySnapshot"] --> FilterItems["Filter approved/refreshed items"]
  FilterItems --> SortItems["Sort items by id"]
  SortItems --> SelectClaims["Select claims for exported items"]
  SelectClaims --> EntityIds["Derive entity ids from claims"]
  EntityIds --> FilterEntities["Filter mentioned entities"]
  FilterEntities --> Excluded["Map non-exported items to exclusion records"]
  Excluded --> Out["MemoryExport"]
```

**Diagram sources**
- [export.ts:18-64](file://packages/memory-core/src/export.ts#L18-L64)

#### Import Flow
1. Capture `capturedAt` using options or current time.
2. Default scope to `agent_private`.
3. Map entity names to kinds based on allowed entity kinds.
4. Collect drawer triples before top-level triples.
5. Determine each entry’s `refId`.
6. Validate subject/object, credentials, predicate, confidence, temporal range, and shared-scope requirements.
7. Build a `MemoryProposal` and validate it against the contract schema.
8. Return successful proposals and per-entry exclusions.

**Section sources**
- [import-mempalace.ts:62-198](file://packages/memory-core/src/import-mempalace.ts#L62-L198)

## Dependency Analysis

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Export["export.ts"]
  Contracts --> MemPalace["import-mempalace.ts"]
  Replay["replay.ts"] --> Export
  Graph["graph-projector.ts"] --> Export
  Ids["ids.ts"] --> Export
  Ids --> MemPalace
```

Coupling observations:
- `export.ts` depends on `replay.ts` for the snapshot type and on `graph-projector.ts` for entity shape and projection logic.
- `import-mempalace.ts` depends on contracts for schemas and on `ids.ts` for deterministic identifiers.
- Both modules are relatively cohesive: export focuses on filtering and projection, import focuses on validation and proposal construction.
- There is no circular dependency between export and import.

**Diagram sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-20](file://packages/memory-core/src/import-mempalace.ts#L1-L20)
- [replay.ts:1-40](file://packages/memory-core/src/replay.ts#L1-L40)
- [graph-projector.ts:1-30](file://packages/memory-core/src/graph-projector.ts#L1-L30)
- [ids.ts:1-29](file://packages/memory-core/src/ids.ts#L1-L29)

**Section sources**
- [export.ts:1-64](file://packages/memory-core/src/export.ts#L1-L64)
- [import-mempalace.ts:1-198](file://packages/memory-core/src/import-mempalace.ts#L1-L198)

## Performance Considerations
- Export filters and sorts linearly relative to items, claims, and entities. For large snapshots, the dominant cost is sorting and building the entity set.
- Import processes each triple once and performs lightweight validations; most operations are constant-time lookups or simple comparisons.
- Deterministic hashing is used for ids; this adds small CPU overhead but guarantees stability across runs.
- Export should be considered read-only and suitable for serialization after the snapshot is ready.
- Import should batch triples through a single call to avoid repeated scope and clock setup.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Export Issues
- **Missing items**: Check whether the snapshot contains `approved` or `refreshed` items. Proposed, rejected, archived, or stale items are intentionally excluded.
- **Missing claims**: Ensure the claim’s `memoryId` refers to an exported item.
- **Missing entities**: Ensure the entity is referenced by at least one exported claim, either as subject or object.
- **Nondeterministic results**: Verify that the snapshot and options are identical; export uses deterministic sorting and timestamps.

**Section sources**
- [export.ts:18-64](file://packages/memory-core/src/export.ts#L18-L64)
- [export.test.ts:86-171](file://packages/memory-core/test/export.test.ts#L86-L171)

### Import Issues
- **Empty proposals**: Inspect `excluded` to identify the first failing check:
  - `non_code_entity`: subject or object is not a valid code reference.
  - `credential_shaped`: subject or object matches a secret-like pattern.
  - `unsupported_predicate`: predicate is not a known relation.
  - `invalid_confidence`: confidence is outside `[0, 1]`.
  - `invalid_temporal_range`: timestamps are invalid or out of order.
  - `workspace_id_required`: shared scope was requested without workspace context.
  - `invalid_proposal`: the built proposal failed contract validation.
- **Unexpected scope**: Confirm the `scope` option; the default is `agent_private`.
- **Provenance missing**: Ensure `source` is provided for top-level triples or use drawers so `refId` is meaningful.
- **Duplicate imports**: Use the returned `idempotencyKey` to deduplicate at the storage layer.

**Section sources**
- [import-mempalace.ts:62-198](file://packages/memory-core/src/import-mempalace.ts#L62-L198)
- [import-mempalace.test.ts:1-342](file://packages/memory-core/test/import-mempalace.test.ts#L1-L342)

## Conclusion
The memory core’s export and import systems provide controlled, deterministic boundaries around memory data:

- `exportApprovedMemory` exposes only approved knowledge, preserving provenance through claims and entities while recording excluded items.
- `importMemPalace` converts external triples into validated `MemoryProposal` records, protecting against invalid structure, secrets, unsafe scopes, and malformed temporal data.

For migrations:
- Export approved snapshots to share or back up curated knowledge.
- Import trusted triple sources as proposals, inspect exclusions, and persist them through the normal proposal pipeline.
- Treat export and import as compatible but distinct surfaces: export is a filtered view, while import is a guarded ingestion path.

[No sources needed since this section summarizes without analyzing specific files]