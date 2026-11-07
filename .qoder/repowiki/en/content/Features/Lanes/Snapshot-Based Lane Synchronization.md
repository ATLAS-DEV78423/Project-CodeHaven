# Snapshot-Based Lane Synchronization

<cite>
**Referenced Files in This Document**
- [snapshots.ts](file://apps/api/src/snapshots.ts)
- [0016_snapshots.sql](file://packages/db/migrations/0016_snapshots.sql)
- [apply.ts](file://apps/local-agent-bridge/src/commands/apply.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [audit.ts](file://apps/api/src/audit.ts)
- [postgres-snapshots-live.test.ts](file://apps/api/test/adapters/postgres-snapshots-live.test.ts)
- [2026-10-31-cp6.7-6.9-snapshot-publish.md](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md)
</cite>

## Update Summary
**Changes Made**
- Updated Database State Machine section to document the new CHECK constraint enforcing published-state integrity
- Added Defense-in-Depth Testing subsection documenting the live adapter test for database-level enforcement
- Enhanced Database Schema and Constraints section with detailed explanation of the published-state validation
- Updated Architecture Overview diagram to reflect defense-in-depth approach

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
This document explains the CP6.7–6.9 snapshot-based lane synchronization feature. It introduces a complete publish/review/apply state machine for lane snapshots, durable storage in PostgreSQL with row-level security and CHECK constraints, and local recovery journal support that distinguishes a mid-merge target from ordinary uncommitted work. The implementation spans the API service layer, the database migration, and the local agent bridge apply command.

The system stores only snapshot metadata — identifiers, three commit hashes, a ref, author/device identity, an idempotency key, timestamps, and a state — not repository source content. Source material remains on the machine that created the commit; the backend never receives paths, diffs, prompts, transcripts, or credentials.

## Project Structure
The feature is implemented across three primary layers:

| Layer | File | Responsibility |
|---|---|---|
| API service | `apps/api/src/snapshots.ts` | Authorization, input validation, state transitions, audit recording, and outcome mapping |
| Persistence | `packages/db/migrations/0016_snapshots.sql` | `snapshots` table, CHECK constraints, unique idempotency rule, RLS policies, and index |
| Local apply | `apps/local-agent-bridge/src/commands/apply.ts` | Git preflight checks, recovery journal write/read/remove, merge execution, conflict path extraction |
| Port contract | `apps/api/src/ports.ts` | `SnapshotPort`, store/review/apply result variants, and port interfaces |
| Audit surface | `apps/api/src/audit.ts` | Adds `snapshot.review` and `snapshot.apply` to the audit action set |
| Evidence plan | `docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md` | Gate results, environment, privacy assertions, and done-when verification |

```mermaid
graph TB
    Client["Client"] --> API["API Service<br/>publish/list/review/recordApply"]
    API --> Ports["SnapshotPort<br/>memory / Postgres adapters"]
    Ports --> DB["PostgreSQL<br/>snapshots table + RLS"]
    Bridge["Local Agent Bridge<br/>GitApplyManager"] --> Journal["Recovery Journal<br/>.git/codehaven/recovery"]
    Bridge --> Git["Git Worktree<br/>target lane"]
    Bridge --> API
```

**Diagram sources**
- [snapshots.ts:150-361](file://apps/api/src/snapshots.ts#L150-L361)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [apply.ts:1-278](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L278)
- [ports.ts:1379-1456](file://apps/api/src/ports.ts#L1379-L1456)

**Section sources**
- [snapshots.ts:1-361](file://apps/api/src/snapshots.ts#L1-L361)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [apply.ts:1-278](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L278)
- [ports.ts:1379-1456](file://apps/api/src/ports.ts#L1379-L1456)
- [audit.ts:23-27](file://apps/api/src/audit.ts#L23-L27)
- [2026-10-31-cp6.7-6.9-snapshot-publish.md:1-200](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md#L1-L200)

## Core Components

### Snapshot Service
The snapshot service owns authorization, scope validation, payload parsing, adapter calls, audit recording, and outcome settlement. It exposes four operations:

| Operation | Input Contract | Main Checks | Transition / Result |
|---|---|---|---|
| `publish` | Workspace, session, lane, device, snapshot metadata | Caller has `snapshot.publish`; caller is lane actor; body `authorId`/`deviceId` match caller; valid session/lane scope | Stores metadata with state `published`; retries return duplicate when identical |
| `list` | Workspace, session, lane, limit | Caller has `snapshot.read`; valid scope; positive integer limit clamped by page limit | Returns newest-first snapshot metadata rows |
| `review` | Workspace, session, lane, snapshot ID, reviewer | Caller has `snapshot.review`; snapshot exists; reviewer is not author | Transitions `published → reviewed`; records audit event once |
| `recordApply` | Workspace, session, source lane, snapshot ID, target lane, result | Caller has `snapshot.apply`; source lane exists and belongs to caller; target lane differs from source, exists, belongs to same session, and is owned by caller | Transitions `reviewed → applied` or `reviewed → conflicted`; records audit event once |

Outcome values are uniformly modeled as `ok`, `forbidden`, `not_found`, `invalid`, or `conflict` with a closed reason.

**Section sources**
- [snapshots.ts:19-149](file://apps/api/src/snapshots.ts#L19-L149)
- [snapshots.ts:150-361](file://apps/api/src/snapshots.ts#L150-L361)

### Database State Machine
Migration 0016 defines the `snapshots` table as the structural declaration of the state machine, now strengthened with explicit CHECK constraints that provide defense-in-depth beyond application logic:

| State | Required Fields | Meaning |
|---|---|---|
| `published` | None of `reviewed_at`, `applied_at`, `applied_lane_id`, `applied_result` | A published snapshot waiting for review |
| `reviewed` | `reviewed_at` is set | A human or authorized process approved the snapshot |
| `applied` | `applied_at`, `applied_lane_id`, `applied_result = ok` | Review succeeded and was applied successfully |
| `conflicted` | `applied_at`, `applied_lane_id`, `applied_result = conflicted` | Apply reached the target but left conflicts |
| `merged` | Same evidence as `applied` plus the merged relationship | Reserved state; not reachable in this slice |

Key persistence rules include:

- Three 40-hex commit fields (`base_commit`, `commit_sha`, `tree_sha`) and bounded `ref`.
- `unique (lane_id, idempotency_key)` enforces retry deduplication per lane.
- Row-level security policies confine reads, appends, and updates to the current workspace.
- An index on `(lane_id, created_at desc, id desc)` supports newest-first listing with deterministic tie-breaking.
- `applied_lane_id` uses `on delete no action`, so evidence of where a snapshot was applied outlives the referenced lane row.

**Updated** The published-state constraint now explicitly validates that all apply evidence columns (`applied_lane_id`, `applied_result`, `applied_at`, `reviewed_at`) must be null when `state = 'published'`. This CHECK constraint prevents direct database manipulation from corrupting the state machine, providing defense-in-depth beyond the adapter's conditional UPDATE logic.

**Section sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Local Apply Manager and Recovery Journal
The local apply manager merges one lane's snapshot commit into another lane's worktree without committing. Its main responsibilities are:

1. Validate the repository root and target worktree.
2. Verify both base and snapshot commits exist.
3. Check ancestry so the merge matches what a reviewer saw.
4. Require a clean target, distinguishing mid-merge recovery from unrelated dirt.
5. Write a recovery journal record before attempting the merge.
6. Run `merge --no-commit --no-ff`.
7. Remove the journal record on success; keep it on conflict.
8. Extract validated repository-relative conflicted paths.

```mermaid
flowchart TD
    Start(["Apply Entry"]) --> Parse["Parse Apply Payload"]
    Parse --> Root["Resolve Repository Root"]
    Root --> Target["Resolve Target Worktree"]
    Target --> Objects["Verify Base and Snapshot Commits Exist"]
    Objects --> Ancestry["Check Ancestor Relationships"]
    Ancestry --> Clean["Check Target Cleanliness"]
    Clean --> Record["Write Recovery Journal Record"]
    Record --> Merge["Run Git Merge --no-commit --no-ff"]
    Merge --> Success{"Merge Exit Code 0?"}
    Success -->|Yes| Remove["Remove Journal Record"]
    Success -->|No| Conflicts["Extract Conflicted Paths"]
    Conflicts --> ConflictResult["Return conflicted with conflictedPaths"]
    Remove --> OkResult["Return ok with empty conflictedPaths"]
```

**Diagram sources**
- [apply.ts:52-160](file://apps/local-agent-bridge/src/commands/apply.ts#L52-L160)
- [apply.ts:201-278](file://apps/local-agent-bridge/src/commands/apply.ts#L201-L278)

**Section sources**
- [apply.ts:1-278](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L278)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant API as "SnapshotService"
    participant Adapter as "SnapshotPort Adapter"
    participant DB as "PostgreSQL"
    participant Audit as "AuditRecorder"
    participant Bridge as "GitApplyManager"
    participant Journal as "Recovery Journal"
    participant Git as "Git Worktree"

    Client->>API: Publish snapshot metadata
    API->>Adapter: Store with state published
    Adapter->>DB: Insert snapshots row
    DB-->>Adapter: stored or duplicate
    Adapter-->>API: SnapshotMetadata
    API-->>Client: { ok, value }

    Client->>API: Review snapshot
    API->>Adapter: Update reviewed_at
    Adapter->>DB: Conditional update where state = published
    DB-->>Adapter: reviewed or conflict
    Adapter-->>API: SnapshotMetadata
    API->>Audit: Record snapshot.review
    API-->>Client: { ok, value }

    Client->>Bridge: Apply snapshot to target lane
    Bridge->>Journal: Record apply_merge
    Bridge->>Git: merge --no-commit --no-ff
    Git-->>Bridge: exit code
    Bridge->>Journal: Remove on success
    Bridge-->>Client: ok or conflicted
    Client->>API: Record apply result
    API->>Adapter: Update applied_at/applied_lane_id/applied_result
    Adapter->>DB: Conditional update where state = reviewed
    DB-->>Adapter: recorded or conflict
    Adapter-->>API: SnapshotMetadata
    API->>Audit: Record snapshot.apply
    API-->>Client: { ok, value }
```

**Diagram sources**
- [snapshots.ts:190-361](file://apps/api/src/snapshots.ts#L190-L361)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [apply.ts:52-278](file://apps/local-agent-bridge/src/commands/apply.ts#L52-L278)
- [audit.ts:23-27](file://apps/api/src/audit.ts#L23-L27)

## Detailed Component Analysis

### Snapshot Service Implementation
The service composes external ports through dependency injection:

- `snapshots`: persistent snapshot adapter.
- `sessions` and `lanes`: scope validation against workspace/session/lane ownership.
- `memberships`: authorization via `allowedFor`.
- `audit`: access-affecting decision logging.

Authorization rules:

| Action | Required Permission | Additional Rule |
|---|---|---|
| `snapshot.publish` | Caller must have permission | Caller must be lane actor; body author/device must belong to caller |
| `snapshot.read` | Every role may read | Any lane in the session |
| `snapshot.review` | Caller must have permission | Reviewer cannot be snapshot author |
| `snapshot.apply` | Caller must have permission | Caller must own target lane; target must differ from source lane |

The service normalizes adapter outcomes through a shared `settle` helper, converting undefined rows to `not_found`, conflict status to a structured conflict outcome, and successful rows to `ok`.

Idempotency is enforced by comparing all relevant metadata except `state`. This ensures retries after review still return the current row rather than treating it as new content.

```mermaid
classDiagram
    class SnapshotService {
        +publish(input) Promise~SnapshotOutcome~
        +list(input) Promise~SnapshotOutcome~
        +review(input) Promise~SnapshotOutcome~
        +recordApply(input) Promise~SnapshotOutcome~
        -allowed(input, action) boolean
        -openScope(input) object?
        -settle(result) SnapshotOutcome
    }

    class SnapshotPort {
        <<interface>>
        +publish(metadata)
        +find(input)
        +list(input)
        +review(input)
        +recordApply(input)
    }

    class AuditRecorder {
        <<interface>>
        +record(event)
    }

    SnapshotService --> SnapshotPort : "uses"
    SnapshotService --> AuditRecorder : "records review and apply"
```

**Diagram sources**
- [snapshots.ts:150-361](file://apps/api/src/snapshots.ts#L150-L361)
- [ports.ts:1421-1456](file://apps/api/src/ports.ts#L1421-L1456)

**Section sources**
- [snapshots.ts:19-149](file://apps/api/src/snapshots.ts#L19-L149)
- [snapshots.ts:150-361](file://apps/api/src/snapshots.ts#L150-L361)
- [ports.ts:1379-1456](file://apps/api/src/ports.ts#L1379-L1456)

### Database Schema and Constraints
The migration implements a structural state machine with defense-in-depth protection rather than relying solely on application advice. Each transition is guarded by a conditional update matching the current state, while CHECK constraints refuse invalid hand-written updates at the database level.

Important schema properties:

| Property | Purpose |
|---|---|
| `id uuid primary key` | Global snapshot identifier |
| `workspace_id`, `session_id`, `lane_id` | Tenant and lane scoping |
| `base_commit`, `commit_sha`, `tree_sha` | Three commit hashes representing the snapshot baseline, source commit, and tree |
| `ref` | Reference name associated with the snapshot |
| `author_id`, `device_id` | Immutable attribution |
| `idempotency_key` | Retry-safe publication identity per lane |
| `created_at`, `published_at` | Publication timing |
| `reviewed_at`, `reviewed_by` | Review evidence |
| `applied_at`, `applied_lane_id`, `applied_result` | Apply evidence |
| `unique (lane_id, idempotency_key)` | Deduplicates retries with the same key |
| `index (lane_id, created_at desc, id desc)` | Supports newest-first pagination |
| RLS policies | Confine access to the current workspace |

**Updated** The published-state CHECK constraint explicitly validates that when `state = 'published'`, all apply evidence columns (`applied_lane_id`, `applied_result`, `applied_at`, `reviewed_at`) must be null. This prevents any direct database manipulation from creating a published row with apply evidence, providing database-level enforcement beyond the adapter's conditional UPDATE logic.

The `applied_lane_id` reference intentionally does not cascade deletes. Evidence of where a snapshot was applied survives even if the referenced lane is removed, preventing orphaned application records.

**Section sources**
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)

### Defense-in-Depth Testing
The live adapter test suite includes a dedicated test case that proves database-level enforcement of the published-state constraint. This test directly attempts to UPDATE a published snapshot row with apply evidence and asserts that PostgreSQL returns error code 23514 (check_violation), demonstrating that the database itself refuses the corruption attempt.

The defense-in-depth approach works as follows:

1. **Application Layer**: The adapter performs conditional UPDATEs that only modify rows matching the expected current state.
2. **Database Layer**: CHECK constraints reject any direct SQL manipulation that violates the state machine rules.
3. **Test Coverage**: Live adapter tests verify both application-layer behavior and database-level enforcement.

This dual protection ensures that even if the application logic were bypassed or modified incorrectly, the database would still maintain state machine integrity.

**Section sources**
- [postgres-snapshots-live.test.ts:575-594](file://apps/api/test/adapters/postgres-snapshots-live.test.ts#L575-L594)

### Local Apply Manager Behavior
The apply manager is designed around durability and recoverability. Before any merge runs, it writes a journal record describing the workspace, session, lanes, branches, commits, worktree path, operation, stage, and result code. If the process dies during the merge, the record persists and can be recovered later.

Recovery logic:

- A record whose merge is still on disk means the target is mid-merge and requires human repair.
- A record whose merge is no longer on disk is stale and is removed.
- Unrelated dirty work with no active merge is reported as ordinary dirt, not recovery.
- Conflicted Git output produces a `conflicted` result with validated repository-relative paths.
- Successful merges remove the journal record and return `ok`.

```mermaid
flowchart TD
    Start(["Clean Check"]) --> Status["Read Git Status"]
    Status --> HasRecord{"Recovery Record Exists?"}
    HasRecord -->|No| HasDirt{"Working Tree Dirty?"}
    HasRecord -->|Yes| MergeActive{"Merge In Progress?"}
    MergeActive -->|Yes| Recovery["Return recovery_required"]
    MergeActive -->|No| RemoveStale["Remove Stale Record"]
    RemoveStale --> HasDirt
    HasDirt -->|Yes| Dirt["Return dirty_target"]
    HasDirt -->|No| Clean["Allow Apply"]
```

**Diagram sources**
- [apply.ts:201-278](file://apps/local-agent-bridge/src/commands/apply.ts#L201-L278)

**Section sources**
- [apply.ts:1-278](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L278)

### Audit Integration
Review and apply are access-affecting decisions and are audited. Publishing is not audited because it is treated as an ordinary authorized write rather than a gate decision. The audit recorder receives workspace-scoped user IDs and minimal metadata such as resulting state and target lane; it does not receive paths, source content, or sensitive request bodies.

**Section sources**
- [audit.ts:23-27](file://apps/api/src/audit.ts#L23-L27)
- [snapshots.ts:287-295](file://apps/api/src/snapshots.ts#L287-L295)
- [snapshots.ts:347-355](file://apps/api/src/snapshots.ts#L347-L355)

## Dependency Analysis

```mermaid
graph LR
    Contracts["@codehaven/contracts"] --> API["API Service<br/>snapshots.ts"]
    Domain["Collaboration Domain<br/>authorization matrix"] --> API
    API --> Ports["SnapshotPort<br/>ports.ts"]
    Ports --> Memory["Memory Adapter"]
    Ports --> Postgres["Postgres Adapter"]
    Postgres --> Migration["Migration 0016"]
    API --> Audit["Audit Recorder"]
    Bridge["Local Agent Bridge<br/>apply.ts"] --> API
    Bridge --> Journal["Recovery Journal"]
    Bridge --> Git["Git Runner"]
```

**Diagram sources**
- [snapshots.ts:1-149](file://apps/api/src/snapshots.ts#L1-L149)
- [ports.ts:1379-1456](file://apps/api/src/ports.ts#L1379-L1456)
- [0016_snapshots.sql:1-106](file://packages/db/migrations/0016_snapshots.sql#L1-L106)
- [apply.ts:1-278](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L278)

### Coupling and Cohesion
- The snapshot service is cohesive around lane snapshot lifecycle management and delegates persistence to the `SnapshotPort` abstraction.
- The service couples to sessions, lanes, memberships, and audit services only through typed ports, preserving testability.
- The database migration encapsulates invariants in SQL, reducing drift between application logic and persistence behavior.
- The local apply manager is decoupled from the API service; it communicates through its own result envelope and recovery journal.

### External Dependencies
- PostgreSQL 16 is required for live adapter testing.
- Git is required for local apply, including commit existence checks, ancestry checks, merge execution, and conflict detection.
- Node.js HTTP is used for route tests.
- Biome and TypeScript are used for linting and type checking.

**Section sources**
- [2026-10-31-cp6.7-6.9-snapshot-publish.md:1-120](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md#L1-L120)

## Performance Considerations
- Listing snapshots uses a composite index ordered by lane, creation time, and ID, giving efficient newest-first queries with deterministic pagination.
- Idempotent publish avoids duplicate rows through a unique constraint on `(lane_id, idempotency_key)`.
- State transitions use conditional updates, allowing the database to reject concurrent conflicting changes atomically.
- The apply manager validates commits and ancestry before writing anything to the worktree, avoiding unnecessary merge attempts.
- Conflict path extraction filters through a schema validator, rejecting unexpected output early and keeping the result safe.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Failure Modes

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Publish returns `forbidden` | Caller is not lane actor, or body author/device does not match caller | Confirm authentication, lane ownership, and payload attribution |
| Publish returns `invalid` | Invalid session/lane IDs or malformed payload | Validate inputs against contracts |
| Publish returns `duplicate` | Retry with same lane and idempotency key and identical metadata | Treat as success and use existing row |
| Review returns `forbidden` | Author attempted to review their own snapshot | Use a different reviewer |
| Review returns `already_reviewed` | Duplicate review by the same person | Treat as success |
| Apply returns `recovery_required` | Target worktree is mid-merge for this snapshot | Let a human resolve conflicts or abort the merge |
| Apply returns `dirty_target` | Target has unrelated uncommitted work | Commit, stash, or discard unrelated changes before applying |
| Apply returns `missing_object` | Snapshot or base commit missing from repository | Fetch objects or recreate the snapshot |
| Apply returns `stale_base` | Base commit is no longer ancestor of HEAD or snapshot | Refresh target and retry with updated base |
| Apply returns `unsafe_path` | Target worktree path is unsafe or invalid | Correct the lane worktree configuration |
| Route returns `501 unsupported` | Snapshot group is not wired | Wire the snapshot ports in the composition root |
| Direct database UPDATE fails with 23514 | Attempted to add apply evidence to a published row | This is expected defensive behavior from CHECK constraints |

### Recovery Procedure
When the local apply reports `recovery_required`:

1. Inspect the recovery journal under `.git/codehaven/recovery`.
2. Open the target worktree and inspect merge state.
3. Resolve conflict markers manually or abort the merge.
4. Re-run the apply; a stale record without an active merge is removed automatically.
5. Once resolved, call the server's record-apply endpoint with the final result.

### Evidence and Testing Notes
The evidence bundle confirms:

- The server learns a snapshot and restart recovery naming works.
- The local gate passes 14/14 checks, including clean apply, conflict preservation, journal presence, and recovery refusal.
- Live adapter tests pass against PostgreSQL 16 when `DATABASE_URL` is set.
- Without `DATABASE_URL`, live adapter cases are skipped rather than falsely passing.
- Windows socket tests fail with platform-specific errors and are expected to pass in CI.
- A published row cannot carry apply evidence, verified by direct UPDATE attempts returning PostgreSQL error code 23514 (check_violation).

**Section sources**
- [2026-10-31-cp6.7-6.9-snapshot-publish.md:1-200](file://docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md#L1-L200)
- [postgres-snapshots-live.test.ts:575-594](file://apps/api/test/adapters/postgres-snapshots-live.test.ts#L575-L594)

## Conclusion
CP6.7–6.9 introduces a durable, authorized snapshot synchronization flow between lanes. The API service enforces ownership, prevents self-review, and coordinates state transitions. PostgreSQL encodes the state machine structurally through CHECK constraints, uniqueness, and row-level security, with explicit validation that published rows cannot carry apply evidence. The defense-in-depth approach combines application-layer conditional updates with database-level CHECK constraints, verified by live adapter tests that assert PostgreSQL error code 23514 when attempting to violate the published-state constraint. The local agent bridge makes apply robust by separating mid-merge recovery from ordinary dirty work and persisting intent in a recovery journal. Together, these components provide a clear boundary between automated automation and human resolution points while keeping only metadata off-machine.