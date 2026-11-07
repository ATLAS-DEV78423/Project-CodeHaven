# Workspace State Observer

<cite>
**Referenced Files in This Document**   
- [workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [workspace-state.test.ts](file://packages/memory-core/test/workspace-state.test.ts)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md)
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
The workspace state observer is the package-level producer that captures a Git repository checkout as immutable, machine-readable facts. It answers one question: given a directory, what is the current commit, which tracked files are modified, and what is each tracked file’s content hash?

Its output is not just application state; it is an input contract for the memory freshness resolver. The consumer must distinguish “clean” from “unobservable”, so failure is modeled as a typed outcome rather than thrown exceptions. The observer centralizes Git command execution, path safety, hashing, and change detection so applications do not duplicate this logic.

## Project Structure
The observer lives in `packages/memory-core`, alongside the freshness model and anchor resolver. Its responsibilities are intentionally narrow:

| File | Responsibility |
|---|---|
| `packages/memory-core/src/workspace-state.ts` | Produces `WorkspaceStateOutcome` by running Git, listing tracked paths, detecting changes, and hashing file contents. |
| `packages/memory-core/src/freshness.ts` | Defines `LocalWorkspaceState` and consumes it through `createAnchorResolver`. |
| `packages/memory-core/test/workspace-state.test.ts` | Tests clean repositories, changed paths, untracked files, deleted files, ignored files, relative paths, missing repositories, unborn repositories, nested directories, upstream merge-base, and cross-repository hash stability. |
| `docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md` | Documents why the producer belongs to the package, not an app or IPC layer. |

```mermaid
graph TB
    App["Application"]
    Bridge["Bridge (not involved with observation)"]
    MemoryCore["@codehaven/memory-core"]
    Observer["collectLocalWorkspaceState<br/>workspace-state.ts"]
    Freshness["LocalWorkspaceState + createAnchorResolver<br/>freshness.ts"]
    Git["git CLI"]
    FS["Filesystem"]

    App --> MemoryCore
    MemoryCore --> Observer
    Observer --> Git
    Observer --> FS
    MemoryCore --> Freshness
    Freshness --> MemoryCore
```

**Diagram sources**
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)

**Section sources**
- [workspace-state.ts:1-40](file://packages/memory-core/src/workspace-state.ts#L1-L40)
- [freshness.ts:1-60](file://packages/memory-core/src/freshness.ts#L1-L60)
- [workspace-state.test.ts:1-40](file://packages/memory-core/test/workspace-state.test.ts#L1-L40)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

## Core Components

### WorkspaceStateOutcome
`WorkspaceStateOutcome` is a discriminated union representing two mutually exclusive results:

| Outcome | Meaning |
|---|---|
| `{ ok: true; state: LocalWorkspaceState }` | Observation succeeded. The caller receives the observed head commit, optional base commit, file hashes, and changed paths. |
| `{ ok: false; reason: WorkspaceStateFailureReason }` | Observation failed for a known reason. The caller must treat this differently from a clean but observable workspace. |

The three failure reasons are:

| Reason | When it occurs |
|---|---|
| `git_unavailable` | The `git` binary cannot be spawned or the process errors before completion. |
| `not_a_repository` | `git rev-parse --show-toplevel` exits non-zero at the candidate root. |
| `no_commits` | `HEAD` does not resolve to a real commit (for example, a freshly initialized repository). |

This type is important because “unobservable” is not equivalent to “clean”. A directory without Git may still be valid workspace data, but its anchors cannot be verified.

**Section sources**
- [workspace-state.ts:42-80](file://packages/memory-core/src/workspace-state.ts#L42-L80)

### LocalWorkspaceState
`LocalWorkspaceState` is the pure data shape passed into the freshness resolver:

| Field | Type | Meaning |
|---|---|---|
| `headCommit` | `string` | The resolved HEAD commit SHA. |
| `baseCommit?` | `string \| undefined` | Merge-base with the configured upstream branch when present. Absent when there is no upstream. |
| `fileHashes` | `ReadonlyMap<string, string>` | Repository-relative path to SHA-256 digest for every successfully read tracked file. |
| `symbolHashes?` | `ReadonlyMap<string, string> \| undefined` | Deliberately absent here; symbol freshness is handled elsewhere. |
| `changedPaths` | `readonly string[]` | Repo-relative paths differing from HEAD, including renamed/copy origins. |

The field layout separates observation from interpretation: the observer gathers facts, and the resolver computes freshness.

**Section sources**
- [freshness.ts:28-60](file://packages/memory-core/src/freshness.ts#L28-L60)
- [workspace-state.ts:160-231](file://packages/memory-core/src/workspace-state.ts#L160-L231)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Caller as "Caller"
    participant Observer as "collectLocalWorkspaceState"
    participant Git as "git CLI"
    participant FS as "Filesystem"
    participant Resolver as "createAnchorResolver"

    Caller->>Observer: "collectLocalWorkspaceState(workspaceRoot)"
    Observer->>Git: "rev-parse --show-toplevel"
    Git-->>Observer: "toplevel or error"
    alt "git unavailable"
        Observer-->>Caller: "{ ok: false, reason: git_unavailable }"
    else "not a repository"
        Observer-->>Caller: "{ ok: false, reason: not_a_repository }"
    else "repository exists"
        Observer->>Git: "rev-parse HEAD"
        Git-->>Observer: "commit or unborn"
        alt "no commits"
            Observer-->>Caller: "{ ok: false, reason: no_commits }"
        else "valid HEAD"
            Observer->>Git: "rev-parse @{upstream}"
            Observer->>Git: "merge-base HEAD upstream"
            Observer->>Git: "ls-files -z"
            Observer->>Git: "status --porcelain -z --untracked-files=all"
            Observer->>FS: "hash every tracked file inside root"
            Observer-->>Caller: "{ ok: true, state }"
            Caller->>Resolver: "resolve(memoryItem, state)"
            Resolver-->>Caller: "FreshnessResult"
        end
    end
```

**Diagram sources**
- [workspace-state.ts:80-231](file://packages/memory-core/src/workspace-state.ts#L80-L231)
- [freshness.ts:60-215](file://packages/memory-core/src/freshness.ts#L60-L215)

## Detailed Component Analysis

### Git Command Execution Pattern
The observer uses `node:child_process.spawn` to run `git` directly, never through a shell. Each call returns a small result containing either an exit code or `null` when the process cannot start.

Key commands:

| Command | Purpose | Failure behavior |
|---|---|---|
| `rev-parse --show-toplevel` | Confirms the directory is a repository and finds its root. | `null` becomes `git_unavailable`; non-zero becomes `not_a_repository`. |
| `rev-parse HEAD` | Reads the current commit. | `null` becomes `git_unavailable`; empty/unresolvable becomes `no_commits`. |
| `rev-parse @{upstream}` | Detects whether the branch tracks a remote branch. | Missing upstream is silently ignored; it does not fail the observation. |
| `merge-base HEAD @{upstream}` | Computes the optional base commit used by commit anchor semantics. | Empty result means no base commit is recorded. |
| `ls-files -z` | Lists every index entry using null-separated records. | Used to enumerate tracked files. |
| `status --porcelain -z --untracked-files=all` | Reports paths differing from HEAD. | Parsed into `changedPaths`. |

The private runner isolates these questions from other parts of the system. The architectural decision is deliberate: sharing a generic Git runner would create a package built around fifteen lines of command construction.

```mermaid
flowchart TD
    Start(["Run git(args, cwd)"]) --> Spawn["Spawn child process"]
    Spawn --> Stream["Attach UTF-8 stdout stream"]
    Stream --> Error{"Process error?"}
    Error -->|Yes| NullCode["Resolve { code: null, stdout: '' }"]
    Error -->|No| Close{"Process closed"}
    Close --> Code{"Exit code available?"}
    Code -->|Yes| Success["Resolve { code, stdout }"]
    Code -->|No| NullCode
```

**Diagram sources**
- [workspace-state.ts:80-110](file://packages/memory-core/src/workspace-state.ts#L80-L110)

**Section sources**
- [workspace-state.ts:80-160](file://packages/memory-core/src/workspace-state.ts#L80-L160)
- [workspace-state.test.ts:1-20](file://packages/memory-core/test/workspace-state.test.ts#L1-L20)

### Hash Computation for File Integrity
Every tracked file is hashed with SHA-256 through a streaming reader. Streaming avoids loading entire files into memory and keeps hashing proportional to file size.

Important properties:

- Each tracked path is hashed at most once.
- Symlinks are resolved with `realpathSync`, but only if they remain inside the resolved workspace root.
- Read failures return `null` instead of throwing; a missing proof is not a crash.
- Keys are repository-relative paths, not absolute paths.
- Identical bytes across repositories produce identical hashes, making hashes content-addressed.

```mermaid
flowchart TD
    Entry(["hashFile(absolutePath)"]) --> Create["Create SHA-256 hasher"]
    Create --> Open["Open readable stream"]
    Open --> Loop{"Stream chunk?"}
    Loop -->|Yes| Update["Update hasher with chunk"]
    Update --> Loop
    Loop -->|No| Digest["Return hex digest"]
    Open --> Catch["Catch read error"]
    Catch --> Null["Return null"]
```

**Diagram sources**
- [workspace-state.ts:120-140](file://packages/memory-core/src/workspace-state.ts#L120-L140)

**Section sources**
- [workspace-state.ts:120-160](file://packages/memory-core/src/workspace-state.ts#L120-L160)
- [workspace-state.test.ts:80-115](file://packages/memory-core/test/workspace-state.test.ts#L80-L115)

### Path Comparison and Change Detection
Change detection uses `git status --porcelain -z`. Porcelain entries are null-delimited records whose first two characters encode status. The parser handles:

- Modified, added, deleted, copied, and unmerged entries.
- Renamed entries, where the next record contains the origin path. Both origin and target appear in `changedPaths` because the original no longer matches HEAD.
- Untracked-but-not-ignored files, because the command includes `--untracked-files=all`.
- Ignored files, which porcelain deliberately omits.

Path comparison also enforces workspace boundaries:

- The workspace root is resolved to a real path.
- Every tracked file is resolved to a real path.
- Paths outside the real root are skipped, preventing symlink escapes.
- Tracked paths come from `ls-files`, so `.git` is excluded naturally.

```mermaid
flowchart TD
    Status["Parse porcelain status"] --> Split["Split on null terminator"]
    Split --> ForEach["For each record"]
    ForEach --> Decode["Decode status prefix and target"]
    Decode --> Rename{"Renamed or copied?"}
    Rename -->|Yes| Origin["Consume next record as origin"]
    Origin --> AddOrigin["Add origin to changedPaths"]
    Rename -->|No| TargetOnly["Skip extra record"]
    AddOrigin --> AddTarget["Add target to changedPaths"]
    TargetOnly --> AddTarget
    AddTarget --> Next["Next record"]
```

**Diagram sources**
- [workspace-state.ts:110-120](file://packages/memory-core/src/workspace-state.ts#L110-L120)

**Section sources**
- [workspace-state.ts:110-160](file://packages/memory-core/src/workspace-state.ts#L110-L160)
- [workspace-state.test.ts:116-175](file://packages/memory-core/test/workspace-state.test.ts#L116-L175)

### Integration with the Freshness Resolver
The observer produces `LocalWorkspaceState`, which `createAnchorResolver` consumes as immutable evidence. The resolver decides whether a memory item is fresh, possibly stale, stale, or unresolvable based on:

- Whether the anchor path exists in `fileHashes`.
- Whether the observed hash matches the anchor’s expected content hash.
- Whether the path appears in `changedPaths`.
- Whether the anchor references `headCommit` or `baseCommit`.
- Whether symbol hashes are present.

```mermaid
flowchart TD
    Anchor["MemoryAnchor"] --> Kind{"Kind?"}
    Kind -->|file| FileCheck["Look up path in fileHashes"]
    FileCheck --> Found{"Found?"}
    Found -->|No| Missing["Unresolvable or possibly stale"]
    Found -->|Yes| Match{"Hash matches?"}
    Match -->|No| Stale["Stale"]
    Match -->|Yes| Fresh["Fresh"]
    Kind -->|symbol| SymbolFlow["Same path check, then symbolHashes"]
    SymbolFlow --> SymFound{"Symbol found?"}
    SymFound -->|No| SymMissing["Unresolvable"]
    SymFound -->|Yes| SymMatch{"Symbol hash matches?"}
    SymMatch -->|No| SymStale["Stale"]
    SymMatch -->|Yes| Fresh
    Kind -->|commit| CommitCheck["Compare headCommit or baseCommit"]
    CommitCheck --> CommitFresh["Fresh or stale or possibly stale"]
```

**Diagram sources**
- [freshness.ts:60-200](file://packages/memory-core/src/freshness.ts#L60-L200)

The resolver is deliberately pure: it opens no files, runs no Git commands, and writes nothing. It turns observed state into a bounded freshness verdict.

**Section sources**
- [freshness.ts:60-215](file://packages/memory-core/src/freshness.ts#L60-L215)

### Example: Successful Workspace Observation
A typical successful observation follows this sequence:

1. Resolve the repository root.
2. Resolve HEAD.
3. Optionally compute merge-base with the upstream branch.
4. List tracked files.
5. Compute changed paths.
6. Hash every tracked file inside the workspace root.
7. Return `{ ok: true, state }`.

Tests cover:

- Clean repositories reporting correct HEAD, no changed paths, and one hash per tracked file.
- Modified tracked files appearing in `changedPaths` with updated hashes.
- New untracked files appearing in `changedPaths` but not hashed.
- Deleted tracked files appearing in `changedPaths` and being skipped safely.
- Gitignored files excluded from both changed paths and hashes.
- Base commit matching the upstream merge-base after push.

**Section sources**
- [workspace-state.test.ts:41-115](file://packages/memory-core/test/workspace-state.test.ts#L41-L115)
- [workspace-state.test.ts:176-193](file://packages/memory-core/test/workspace-state.test.ts#L176-L193)

### Example: Error Handling for Missing Git Binaries
When `git` cannot be executed, the observer returns `git_unavailable`. In tests, this is validated indirectly through failure outcomes such as a plain directory returning `not_a_repository`. The implementation treats a process error as `code: null`, distinguishing a missing or failing binary from a normal non-zero Git exit code.

Practical handling:

- Do not throw.
- Treat `git_unavailable` as a reportable condition.
- Allow callers to fall back to degraded behavior, such as marking memories as unresolvable.
- Log enough context for operators to diagnose environment setup problems.

**Section sources**
- [workspace-state.ts:80-110](file://packages/memory-core/src/workspace-state.ts#L80-L110)
- [workspace-state.test.ts:144-160](file://packages/memory-core/test/workspace-state.test.ts#L144-L160)

## Dependency Analysis

```mermaid
graph LR
    Contracts["@codehaven/contracts"]
    Freshness["freshness.ts"]
    Observer["workspace-state.ts"]
    Test["workspace-state.test.ts"]
    ADR["ADR-0007"]

    Contracts --> Freshness
    Freshness --> Observer
    Observer --> Freshness
    Test --> Observer
    ADR --> Observer
    ADR --> Freshness
```

**Diagram sources**
- [workspace-state.ts:1-20](file://packages/memory-core/src/workspace-state.ts#L1-L20)
- [freshness.ts:1-10](file://packages/memory-core/src/freshness.ts#L1-L10)
- [workspace-state.test.ts:1-10](file://packages/memory-core/test/workspace-state.test.ts#L1-L10)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

Key relationships:

- `workspace-state.ts` imports `LocalWorkspaceState` from `freshness.ts`, keeping the producer close to its data contract.
- `freshness.ts` depends only on the observed state, not on Git or the filesystem.
- Tests import both the outcome type and the producer.
- The ADR documents the architectural boundary and rejects duplication.

**Section sources**
- [workspace-state.ts:1-20](file://packages/memory-core/src/workspace-state.ts#L1-L20)
- [freshness.ts:1-20](file://packages/memory-core/src/freshness.ts#L1-L20)
- [workspace-state.test.ts:1-10](file://packages/memory-core/test/workspace-state.test.ts#L1-L10)
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)

## Performance Considerations

### Time Complexity
- Listing tracked files: O(n) over tracked entries.
- Parsing changed paths: O(m) over porcelain status records.
- Hashing files: O(k × f), where k is the number of successfully read tracked files and f is their average size.
- Overall complexity is linear in worktree size for the initial slice.

### Space Complexity
- Tracked path list: O(n).
- Changed path list: O(m).
- File hash map: O(k) keys plus total byte-size content consumed by the streaming hasher.
- Output state grows with the number of tracked files.

### Large Repository Guidance
- Expect full traversal of tracked files during observation.
- Avoid caching the result between events unless the caller can prove the checkout did not change.
- Prefer incremental consumers downstream if possible, although the current observer already streams individual file reads.
- Be mindful of very large binaries; they contribute directly to hashing cost.
- Do not add another Git process per file; reuse the design pattern of one command per logical Git question.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Failure Modes

| Symptom | Likely cause | Recommended action |
|---|---|---|
| `git_unavailable` | `git` is missing, not executable, or the child process cannot start. | Install or expose `git` in the runtime environment. Check PATH and container configuration. |
| `not_a_repository` | The supplied root has no `.git` metadata. | Verify the caller resolved the correct workspace root. |
| `no_commits` | HEAD is unborn after `git init`. | Create an initial commit before observing. |
| Changed paths include unexpected entries | Renames/copies emit both origin and target. | Understand that both paths differ from HEAD. |
| Some tracked files are missing from `fileHashes` | File vanished, permission denied, symlink escaped, or read failed. | Inspect permissions, symlinks, and race conditions. Missing proof is tolerated. |
| Symbols always resolve as unresolvable | `symbolHashes` is absent by design. | Populate symbol information through the appropriate later slice. |

### Debugging Anchors
When an anchor is stale or unresolvable:

1. Inspect the returned `reasons`.
2. Compare the anchor’s expected hash with the corresponding value in `state.fileHashes`.
3. Check whether the path appears in `changedPaths`.
4. For commit anchors, compare against `headCommit` and `baseCommit`.
5. Remember that absence of `symbolHashes` yields `symbol_missing`, not a guess.

**Section sources**
- [workspace-state.ts:80-231](file://packages/memory-core/src/workspace-state.ts#L80-L231)
- [freshness.ts:60-215](file://packages/memory-core/src/freshness.ts#L60-L215)

## Conclusion
The workspace state observer is a focused, package-scoped producer that converts a Git checkout into a stable, hash-backed fact set. Its design choices are deliberate:

- Failures are typed outcomes, allowing callers to distinguish unobservable workspaces from clean ones.
- Git commands are private and narrowly scoped, avoiding shared abstraction for simple calls.
- File integrity uses streaming SHA-256 hashing.
- Changed-path detection honors Git porcelain semantics and workspace boundaries.
- The observed state flows unchanged into the purity-preserving freshness resolver.
- Centralizing the observer prevents silent divergence between application implementations.

The architectural decision documented in ADR-0007 makes this package the single source of truth for workspace observation. Applications consume it through `@codehaven/memory-core`, preserving one producer, one contract, and one test suite.

**Section sources**
- [ADR-0007-the-checkout-observer-is-a-package-not-an-app.md:1-59](file://docs/adr/ADR-0007-the-checkout-observer-is-a-package-not-an-app.md#L1-L59)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)