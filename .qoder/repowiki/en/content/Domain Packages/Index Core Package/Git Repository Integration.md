# Git Repository Integration

<cite>
**Referenced Files in This Document **
- [git.ts](file://packages/index-core/src/git.ts)
- [reindex.ts](file://packages/index-core/src/reindex.ts)
- [scan.ts](file://packages/index-core/src/scan.ts)
- [store.ts](file://packages/index-core/src/store.ts)
- [context.ts](file://packages/index-core/src/context.ts)
- [git.ts](file://apps/local-agent-bridge/src/commands/git.ts)
- [worktree.ts](file://apps/local-agent-bridge/src/commands/worktree.ts)
- [snapshot.ts](file://apps/local-agent-bridge/src/commands/snapshot.ts)
- [apply.ts](file://apps/local-agent-bridge/src/commands/apply.ts)
- [git-recovery-journal.ts](file://apps/local-agent-bridge/src/git-recovery-journal.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [ADR-0008-local-git-worktree-boundary.md](file://docs/adr/ADR-0008-local-git-worktree-boundary.md)
- [2026-10-26-cp6.1-6.2-worktrees.md](file://docs/evidence/2026-10-26-cp6.1-6.2-worktrees.md)
- [2026-10-30-cp6.3-6.6-git-loop.md](file://docs/evidence/2026-10-30-cp6.3-6.6-git-loop.md)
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
This document explains how the repository integrates with Git to support working trees, branch-specific indexing, and awareness of repository state. It covers two cooperating layers:

- The local bridge owns Git operations for managed worktrees, snapshots, conflict resolution, and recovery. It is the only place that executes Git commands against workspace code.
- The index core walks the current checkout, hashes files, builds searchable chunks, and skips work when Git proves nothing changed.

The integration deliberately separates concerns: the bridge handles repository navigation, worktrees, and merge outcomes; the index handles scanning, hashing, chunking, and search storage. They communicate through a small Git interface so the index can be tested without a real repository.

## Project Structure
At a high level, the Git-aware system spans three areas:

| Area | Responsibility | Key files |
|---|---|---|
| Index core | Detects unchanged state, scans files, stores chunks and symbols | `packages/index-core/src/git.ts`, `packages/index-core/src/reindex.ts`, `packages/index-core/src/scan.ts`, `packages/index-core/src/store.ts` |
| Local bridge | Manages one managed worktree per lane, creates snapshots, applies diffs, and records recovery | `apps/local-agent-bridge/src/commands/worktree.ts`, `snapshot.ts`, `apply.ts`, `git-recovery-journal.ts` |
| Contracts and architecture | Defines safe Git identifiers, worktree metadata, result codes, and boundary rules | `packages/contracts/src/git.ts`, `docs/adr/ADR-0008-local-git-worktree-boundary.md` |

```mermaid
graph TB
    Caller["Lane caller"] --> Bridge["Local bridge"]
    Bridge --> Worktree["GitWorktreeManager"]
    Bridge --> Snapshot["GitSnapshotManager"]
    Bridge --> Apply["GitApplyManager"]
    Bridge --> Journal["GitRecoveryJournal"]
    Bridge --> GitProcess["git process"]
    Caller --> Index["Index core"]
    Index --> GitPort["GitPort"]
    Index --> Scanner["File scanner"]
    Index --> Store["SQLite store"]
```

**Diagram sources **
- [worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [snapshot.ts:1-80](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L80)
- [apply.ts:1-70](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L70)
- [git-recovery-journal.ts:1-60](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L60)
- [git.ts:1-60](file://packages/index-core/src/git.ts#L1-L60)
- [reindex.ts:1-60](file://packages/index-core/src/reindex.ts#L1-L60)

**Section sources**
- [ADR-0008-local-git-worktree-boundary.md:1-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L1-L101)
- [worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [reindex.ts:1-60](file://packages/index-core/src/reindex.ts#L1-L60)

## Core Components
The Git integration has five primary responsibilities:

1. **Repository discovery and safety:** Confirm the requested path is inside the repository root and refuse symlink escapes.
2. **Worktree lifecycle:** Create one managed worktree per lane, list existing worktrees, and remove them safely.
3. **Branch-specific state:** Use a deterministic managed branch per session and lane, and track base commits.
4. **Index skip logic:** Skip scanning when HEAD is unchanged and the tree is clean.
5. **Conflict and recovery:** Record apply attempts, preserve conflict markers, and allow later recovery.

The index layer uses a Git interface with three cheap queries: HEAD commit, working-tree cleanliness, and changed paths between commits. The bridge layer spawns `git` directly with an argument array, never through a shell, so paths cannot be interpreted as command arguments.

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [ADR-0008-local-git-worktree-boundary.md:20-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L20-L101)

## Architecture Overview
The system separates repository access from indexing.

```mermaid
sequenceDiagram
    participant Caller as "Lane caller"
    participant Bridge as "Local bridge"
    participant Worktree as "GitWorktreeManager"
    participant Snapshot as "GitSnapshotManager"
    participant Apply as "GitApplyManager"
    participant Journal as "GitRecoveryJournal"
    participant Git as "git process"
    participant Index as "Index core"
    participant Store as "SQLite store"

    Caller->>Bridge: Start lane with base commit
    Bridge->>Worktree: create(sessionId, laneId, baseCommit)
    Worktree->>Git: worktree list, show-ref, add, verify
    Git-->>Worktree: managed branch and path
    Worktree-->>Bridge: worktree ready

    Caller->>Index: Reindex(root, store, git)
    Index->>Git: rev-parse HEAD
    Index->>Store: read last indexed head
    alt Head unchanged and clean
        Index-->>Caller: skipped
    else Changed or dirty
        Index->>Index: scanRepository()
        Index->>Store: upsert + replaceChunks
        Index-->>Caller: scanned plan
    end

    Caller->>Bridge: Create snapshot
    Bridge->>Snapshot: create(lane, base, snapshotId)
    Snapshot->>Git: status, add, commit, update-ref
    Snapshot-->>Caller: immutable ref

    Caller->>Bridge: Apply snapshot into target lane
    Bridge->>Apply: apply(source, target, base, snapshot)
    Apply->>Journal: record(apply_merge)
    Apply->>Git: merge --no-commit
    Git-->>Apply: ok or conflicted
    Apply-->>Caller: ok or conflicted paths
```

**Diagram sources **
- [worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [snapshot.ts:80-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L80-L200)
- [apply.ts:70-200](file://apps/local-agent-bridge/src/commands/apply.ts#L70-L200)
- [git-recovery-journal.ts:60-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L60-L105)
- [reindex.ts:60-182](file://packages/index-core/src/reindex.ts#L60-L182)

## Detailed Component Analysis

### Git Port for the Index
The index does not call Git itself. Instead, it depends on a `GitPort` interface with three methods:

| Method | Purpose | Important behavior |
|---|---|---|
| `head(root)` | Returns the checked-out commit | Returns `undefined` when there is no repository; this makes non-Git directories fall back to full scanning. |
| `isClean(root)` | Reports whether the working tree matches HEAD | A non-Git directory is treated as dirty so the caller must scan rather than skip. |
| `changedBetween(root, from, to)` | Returns repository-relative paths that differ between two commits | Returns `undefined` for unknown commits, shallow clones, or non-repositories; callers must treat this as “could not ask,” not “nothing changed.” |

The default implementation spawns `git` with `shell: false`, collects stdout, and treats process errors as failed commands rather than exceptions. This keeps the index usable in directories without Git installed.

```mermaid
flowchart TD
    Start(["reindex entry"]) --> GetHead["Call git.head(root)"]
    GetHead --> CheckHead{"Has stored HEAD?"}
    CheckHead -->|No| Scan["Scan repository"]
    CheckHead -->|Yes| CompareHead["Compare with INDEXED_HEAD_KEY"]
    CompareHead -->|Different| Scan
    CompareHead -->|Same| IsClean["Call git.isClean(root)"]
    IsClean -->|Yes| Skip["Return skipped"]
    IsClean -->|No| Scan
    Scan --> BuildPlan["Build reconcile plan"]
    BuildPlan --> WriteText["Read and chunk changed files"]
    WriteText --> PersistRows["Upsert rows and delete missing"]
    PersistRows --> PersistChunks["Delete removed chunks and prune orphans"]
    PersistChunks --> SaveHead["Save new HEAD if known"]
    SaveHead --> End(["Return scanned result"])
```

**Diagram sources **
- [reindex.ts:60-182](file://packages/index-core/src/reindex.ts#L60-L182)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:60-182](file://packages/index-core/src/reindex.ts#L60-L182)

### File Scanning and Branch-Specific Index State
The scanner performs a bounded, deterministic walk of the checkout:

- It resolves the absolute root and visits directories in sorted order.
- It rejects symbolic links before resolving them, preventing a link inside the checkout from escaping the repository boundary.
- It reports every skipped path with a reason instead of silently omitting it.
- It stops at `maxFiles` and marks the scan truncated.
- It hashes file contents and records size and modification time.
- It ignores directories and files using a closed ignore policy rather than parsing `.gitignore`.

The reindex loop stores the last indexed commit under a metadata key. If HEAD equals that value and the tree is clean, it returns immediately. If HEAD changed, it rescans and writes only what moved.

```mermaid
classDiagram
    class Reindex {
        +reindex(options) SearchableSummary
        -sha256(bytes) string
    }
    class GitPort {
        <<interface>>
        +head(root) string|undefined
        +isClean(root) boolean
        +changedBetween(root, from, to) string[]|undefined
    }
    class Scanner {
        +scanRepository(options) ScanResult
    }
    class Store {
        +upsert(files) void
        +removeMissing(paths) number
        +replaceChunks(path, hash, chunks, symbols) void
        +deleteChunks(paths) number
        +pruneOrphans() number
        +meta(key) string|undefined
        +setMeta(key, value) void
    }

    Reindex --> GitPort : "queries"
    Reindex --> Scanner : "walks checkout"
    Reindex --> Store : "persists rows and chunks"
```

**Diagram sources **
- [reindex.ts:1-182](file://packages/index-core/src/reindex.ts#L1-L182)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

**Section sources**
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)
- [reindex.ts:60-182](file://packages/index-core/src/reindex.ts#L60-L182)
- [store.ts:1-200](file://packages/index-core/src/store.ts#L1-L200)

### Managed Worktrees and Branch Naming
Each live lane receives one managed worktree. The bridge derives its identity from validated identifiers:

- Managed label: derived from the lane identifier.
- Managed branch: `codehaven/<sessionId>/<laneId>`.
- Managed path: `<repository>/.git/codehaven/worktrees/<sessionId>/<laneId>`.

Creation checks are strict:

1. Resolve the repository root.
2. Validate the target path stays inside both the repository and the managed directory.
3. Preflight the base commit.
4. Find an existing worktree with the expected branch and base.
5. Refuse an unrelated existing branch or path.
6. Create the worktree without force flags.
7. Verify path, branch, HEAD, and base after creation.

Listing parses porcelain output and normalizes Windows-style paths so lookups agree across calls. Removal refuses a dirty worktree and uses ordinary Git removal rather than recursive deletion.

```mermaid
flowchart TD
    Start(["Create managed worktree"]) --> ResolveRoot["Resolve repository root"]
    ResolveRoot --> ValidateTarget["Validate target inside repository and managed directory"]
    ValidateTarget --> PreflightBase["Verify base commit exists and matches local HEAD"]
    PreflightBase --> ExistingCheck{"Existing worktree with expected branch and base?"}
    ExistingCheck -->|Yes| Idempotent["Return existing worktree"]
    ExistingCheck -->|No| BranchExists{"Managed branch already exists?"}
    BranchExists -->|Yes| UnsafeBranch["Refuse unsafe_branch"]
    BranchExists -->|No| PathExists{"Target path exists?"}
    PathExists -->|Yes| UnsafePath["Refuse unsafe_path"]
    PathExists -->|No| Create["git worktree add"]
    Create --> Verify["Verify path, branch, HEAD, base"]
    Verify --> Ready["Return worktree path and metadata"]
```

**Diagram sources **
- [worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)

**Section sources**
- [worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [ADR-0008-local-git-worktree-boundary.md:20-60](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L20-L60)

### Snapshots and Detached HEAD Handling
A snapshot captures a lane’s worktree into an immutable local reference:

- The snapshot ref format is `refs/cosession/<sessionId>/<laneId>/<snapshotId>`.
- Creation requires the lane’s managed worktree.
- It verifies the base commit exists.
- It verifies the base commit is an ancestor of HEAD, returning `stale_base` otherwise.
- It refuses an unchanged worktree because a snapshot must capture real changes.
- It adds all changes, commits with a fixed identity and message, and updates the ref with a zero OID precondition so a second identical retry is idempotent but a conflicting move is refused.

Detached HEAD states are handled by requiring a base commit and ancestry check rather than relying on a branch name. The bridge’s preflight requirements also require a non-detached, committed HEAD where a lifecycle needs a branch.

```mermaid
sequenceDiagram
    participant Caller as "Lane caller"
    participant Snapshot as "GitSnapshotManager"
    participant Git as "git process"

    Caller->>Snapshot: create(snapshotId, baseCommit)
    Snapshot->>Git: show-toplevel (validate root)
    Snapshot->>Git: resolve lane worktree
    Snapshot->>Git: cat-file base commit
    Snapshot->>Git: merge-base base vs HEAD
    Snapshot->>Git: status and diff HEAD
    alt No changes
        Snapshot-->>Caller: empty_snapshot
    else Changes exist
        Snapshot->>Git: add -A
        Snapshot->>Git: commit with fixed identity
        Snapshot->>Git: update-ref with zero OID precondition
        alt Ref already exists with same tree
            Snapshot-->>Caller: idempotent result
        else New ref created
            Snapshot-->>Caller: snapshot commit and tree
        end
    end
```

**Diagram sources **
- [snapshot.ts:80-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L80-L200)

**Section sources**
- [snapshot.ts:1-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L200)
- [ADR-0008-local-git-worktree-boundary.md:40-60](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L40-L60)

### Apply Conflicts and Recovery
Applying a snapshot into another lane is a staged merge, not an automatic commit:

1. Resolve only the target lane’s worktree.
2. Verify both the snapshot and base commits exist.
3. Verify both are ancestors of the target HEAD.
4. Require a clean target.
5. Record an apply journal entry before running the merge.
6. Run `merge --no-commit --no-ff`.
7. Remove the journal entry on success.
8. Return conflicted paths on failure; keep the journal entry so later recovery knows the target is mid-merge.

The recovery journal is local-only, metadata-only, and atomic. Each record contains identifiers, operation, stage, branch, base commit, snapshot commit, local path, timestamp, and result code. It deliberately excludes source, diffs, stderr, prompts, credentials, and shell output.

```mermaid
stateDiagram-v2
    [*] --> Preparing
    Preparing --> Merging : "record apply_merge"
    Merging --> Clean : "merge succeeds"
    Merging --> Conflicted : "merge fails with conflicts"
    Merging --> Recovery : "unexpected error"
    Clean --> [*]
    Conflicted --> [*]
    Recovery --> [*]
```

**Diagram sources **
- [apply.ts:70-200](file://apps/local-agent-bridge/src/commands/apply.ts#L70-L200)
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)

**Section sources**
- [apply.ts:1-200](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L200)
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)

### Git Hooks and Automatic Re-indexing
The implementation does not install or execute workspace Git hooks. There are two reasons:

- The bridge runs Git with `shell: false` and does not execute workspace code.
- Snapshot creation explicitly uses `--no-verify`, so a commit hook cannot interfere with bridge operations.

Automatic re-indexing is therefore driven by the application that owns the indexer, not by Git hooks. The index’s own design minimizes hook-like overhead by skipping work when HEAD and the tree are unchanged.

**Section sources**
- [snapshot.ts:160-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L160-L200)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)

### Subrepositories and Repository Discovery
The bridge discovers the repository root by asking Git for `show-toplevel` and then verifying the returned path equals the resolved input root. This prevents traversal into a different repository reachable through symlinks or nested roots.

The index scanner walks the filesystem directly rather than querying Git for tracked files. It does not parse `.gitignore`; it uses a closed ignore policy. Therefore, subrepositories are treated like ordinary directories unless they match the ignore policy. There is no special subrepository traversal algorithm in the analyzed code.

**Section sources**
- [snapshot.ts:100-140](file://apps/local-agent-bridge/src/commands/snapshot.ts#L100-L140)
- [scan.ts:1-182](file://packages/index-core/src/scan.ts#L1-L182)

### Git Status and Indexing Decisions
Git status affects two distinct flows:

| Flow | How status is used | Decision |
|---|---|---|
| Index reindex | `git status --porcelain` via `isClean` | Skips scanning only when HEAD is unchanged and the tree is clean. |
| Snapshot creation | `status --porcelain=v1 --untracked-files=all` plus `diff --quiet HEAD` | Refuses an unchanged worktree; snapshot must represent real changes. |
| Apply | `status --porcelain=v1 --untracked-files=all` | Refuses a dirty target so uncommitted work is not overwritten. |

**Section sources**
- [git.ts:60-94](file://packages/index-core/src/git.ts#L60-L94)
- [snapshot.ts:140-180](file://apps/local-agent-bridge/src/commands/snapshot.ts#L140-L180)
- [apply.ts:140-180](file://apps/local-agent-bridge/src/commands/apply.ts#L140-L180)

## Dependency Analysis
The main dependency relationships are:

```mermaid
graph LR
    Contracts["@codehaven/contracts"] --> BridgeWorktree["worktree.ts"]
    Contracts --> BridgeSnapshot["snapshot.ts"]
    Contracts --> BridgeApply["apply.ts"]
    Contracts --> BridgeJournal["git-recovery-journal.ts"]
    BridgeWorktree --> BridgeSnapshot
    BridgeWorktree --> BridgeApply
    BridgeSnapshot --> BridgeJournal
    BridgeApply --> BridgeJournal
    BridgeWorktree --> GitProcess["git subprocess"]
    BridgeSnapshot --> GitProcess
    BridgeApply --> GitProcess
    IndexGit["index git.ts"] --> IndexReindex["reindex.ts"]
    IndexReindex --> IndexScan["scan.ts"]
    IndexReindex --> IndexStore["store.ts"]
```

**Diagram sources **
- [worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [snapshot.ts:1-80](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L80)
- [apply.ts:1-70](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L70)
- [git-recovery-journal.ts:1-60](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L60)
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:1-60](file://packages/index-core/src/reindex.ts#L1-L60)

Key coupling observations:

- The bridge owns Git execution; the index owns scanning and search persistence.
- Both layers validate contracts through Zod schemas before operating.
- The bridge isolates absolute worktree paths from API metadata.
- The index avoids expensive work by comparing HEAD and content hashes.
- The recovery journal is shared by snapshot and apply operations.

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [reindex.ts:1-60](file://packages/index-core/src/reindex.ts#L1-L60)
- [worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)

## Performance Considerations
For large repositories and histories, the design emphasizes minimal work:

| Optimization | How it works |
|---|---|
| HEAD skip | If the last indexed commit equals HEAD and the tree is clean, scanning is skipped entirely. |
| Dirty-tree guard | An unchanged HEAD still triggers a scan when the tree is dirty, avoiding stale excerpts. |
| Content-hash diffing | The reconcile step compares file hashes, so identical content is not rewritten. |
| Incremental writes | Only added, modified, and removed files affect the store. |
| Bounded scan | `maxFiles` caps the walk and marks the result truncated. |
| Bounded file size | `maxFileBytes` filters oversized files during scanning. |
| Contentless FTS | The full-text search table stores tokens without duplicating the original text. |
| Schema-version rebuild | A schema mismatch drops and rebuilds the cache instead of migrating old data. |
| No hook execution | Workspace hooks are not executed, avoiding arbitrary external costs. |

Recommended strategies:

- Trigger reindex only on meaningful events: HEAD movement, checkout change, or explicit refresh.
- Avoid frequent forced rescans; use `force` only when necessary.
- Keep `maxFiles` and `maxFileBytes` tuned to the repository size.
- Prefer commit-to-commit diffs when possible; the bridge’s diff contract supports comparing two commits without a worktree.
- For very large histories, avoid repeated full scans by relying on HEAD tracking and incremental reconciliation.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Failure Codes

| Code | Meaning | Likely cause | Recommended action |
|---|---|---|---|
| `not_found` | Not a valid repository or worktree | Wrong root, missing object, or wrong lane identity | Verify the repository root and lane identifiers. |
| `dirty` | Working tree has changes | Uncommitted edits or untracked files | Commit, discard, or stage changes before the required operation. |
| `detached` | HEAD is detached where a branch is required | Manual checkout or inspection mode | Checkout a branch before creating or provisioning work. |
| `missing_object` | Required commit does not exist locally | Shallow clone or incomplete fetch | Fetch the missing object or use a complete clone. |
| `stale_base` | Base commit is not an ancestor of HEAD | Branch diverged or base moved | Refresh the base from the current lane head. |
| `unsafe_path` | Target path escapes allowed root or managed directory | Invalid path, symlink escape, or unexpected layout | Check realpath containment and managed directory structure. |
| `unsafe_branch` | Managed branch already exists or differs from expectations | Stale metadata or manual branch change | Inspect `refs/heads/codehaven/<sessionId>/<laneId>` and repair metadata. |
| `git_failed` | Underlying `git` command failed | Missing binary, network issue, or malformed output | Check Git availability, permissions, and logs. |
| `empty_snapshot` | Snapshot would commit nothing | Worktree unchanged | Make changes before creating a snapshot. |
| `dirty_target` | Target worktree has uncommitted changes | Local edits in the target lane | Commit or stash local changes before applying. |
| `recovery_required` | Operation left intermediate state | Crash, interrupted merge, or unexpected Git response | Inspect the recovery journal and finish the merge manually. |

### Repository Access Issues
- **Git is not installed:** The index port treats a spawn error as a failed command and returns undefined for HEAD and false for cleanliness. The index will rescan instead of crashing.
- **Not a repository:** `rev-parse` or other Git commands fail; the bridge maps this to `not_found` or `git_failed`.
- **Permissions:** A directory that cannot be listed is reported as skipped during scanning rather than failing the whole index.
- **Windows sockets:** Wire tests that depend on Unix sockets fail on Windows by platform; CI on Linux is the arbiter.

### Detached HEAD States
- Snapshot creation requires a base commit and ancestry verification.
- Where a lifecycle needs a branch, creation requires a non-detached, committed HEAD.
- If the base moves, operations return `stale_base` rather than silently computing a different merge.

### Cleanup of Stale References
- Managed branches follow the pattern `codehaven/<sessionId>/<laneId>`.
- Worktree metadata persisted by the API includes label, branch, base commit, and state (`ready`, `missing`, `cleanup_pending`).
- Removal refuses a dirty worktree and relies on Git’s ordinary removal.
- A failed or uncertain operation leaves a recovery-journal entry instead of silently repairing state.

**Section sources**
- [git.ts:1-94](file://packages/index-core/src/git.ts#L1-L94)
- [worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [snapshot.ts:80-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L80-L200)
- [apply.ts:70-200](file://apps/local-agent-bridge/src/commands/apply.ts#L70-L200)
- [git-recovery-journal.ts:60-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L60-L105)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [ADR-0008-local-git-worktree-boundary.md:40-101](file://docs/adr/ADR-0008-local-git-worktree-boundary.md#L40-L101)

## Conclusion
The Git integration is split cleanly between a local bridge that owns repository state and an index that owns searchable content. The bridge enforces strict boundaries around managed worktrees, branch naming, base commits, and recovery. The index minimizes work by skipping unchanged HEAD-and-clean trees and writing only what changed. Together, they support branch-specific lanes, conflict preservation, and safe recovery without executing workspace hooks or exposing sensitive repository details to the control plane.

[No sources needed since this section summarizes without analyzing specific files]