# Freshness Resolver

<cite>
**Referenced Files in This Document**
- [freshness.ts](file://packages/memory-core/src/freshness.ts)
- [workspace-state.ts](file://packages/memory-core/src/workspace-state.ts)
- [freshness.test.ts](file://packages/memory-core/test/freshness.test.ts)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
- [agent-start.ts](file://apps/desktop-extension/src/session/agent-start.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [server.ts](file://apps/api/src/server.ts)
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
The freshness resolver determines whether a memory item remains valid against the current local workspace state. It does this by comparing an item’s anchors—references to files, symbols, commits, tests, or sessions—with observable facts about the workspace. It never reads files directly, run Git commands itself, execute tests, or write state. Instead, it receives a precomputed snapshot of the workspace through a strict interface.

This design separates two concerns:
- **Observation:** collecting hashes, commit identifiers, changed paths, and index information from the filesystem and Git.
- **Resolution:** interpreting those observations as a bounded freshness verdict for each memory item.

The result is used by the desktop extension and API when preparing agent context, so that memories anchored to changed or missing sources are downgraded rather than silently trusted.

## Project Structure
The freshness logic lives in `packages/memory-core`, while the workspace observation implementation also lives there because the package owns both the types and the only producer. Applications import the resolver and the observed state shape from that package.

```mermaid
graph TB
  subgraph "memory-core"
    F["freshness.ts<br/>FreshnessState, AnchorResolver, createAnchorResolver"]
    W["workspace-state.ts<br/>collectLocalWorkspaceState, LocalWorkspaceState"]
    T["freshness.test.ts<br/>verifies downgrade ranking and reason codes"]
  end

  subgraph "desktop-extension"
    A["activate.ts<br/>consumes collectLocalWorkspaceState"]
    S["agent-start.ts<br/>resolves freshness for agent start"]
  end

  subgraph "api"
    CM["collaboration-memory.ts<br/>exposes FreshnessResult"]
    SV["server.ts<br/>includes freshness in responses"]
  end

  A --> W
  S --> F
  S --> W
  CM --> F
  SV --> CM
```

**Diagram sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [freshness.test.ts:1-251](file://packages/memory-core/test/freshness.test.ts#L1-L251)
- [activate.ts:1-100](file://apps/desktop-extension/src/shell/activate.ts#L1-L100)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [server.ts:1060-1105](file://apps/api/src/server.ts#L1060-L1105)

**Section sources**
- [freshness.ts:1-215](file://packages/memory-core/src/freshness.ts#L1-L215)
- [workspace-state.ts:1-231](file://packages/memory-core/src/workspace-state.ts#L1-L231)
- [activate.ts:1-100](file://apps/desktop-extension/src/shell/activate.ts#L1-L100)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [server.ts:1060-1105](file://apps/api/src/server.ts#L1060-L1105)

## Core Components
The core contract has three parts:
- The **freshness state hierarchy**, which ranks how confident the system should be about a memory item.
- The **observed workspace state interface**, which provides facts without exposing file access.
- The **anchor resolver contract**, which turns anchors and workspace facts into machine-readable results.

### Freshness State Hierarchy
`FreshnessState` is ordered by how far a memory has drifted from the checkout:

| State | Meaning | Ranking |
|---|---|---:|
| `fresh` | Anchors match the observed workspace; no doubt is raised. | 0 (best) |
| `unresolvable` | Evidence is insufficient to prove correctness, but not yet proven wrong. | 1 |
| `possibly_stale` | Something may have changed, but the evidence cannot confirm it. | 2 |
| `stale` | Evidence confirms the anchor no longer matches. | 3 (worst) |

The downgrade ranking is explicit in the resolver. When an item has multiple anchors, the worst anchor state wins. For example, one fresh anchor cannot make a stale anchor fresh.

```mermaid
flowchart TD
  Start(["Evaluate anchors"]) --> Collect["Collect per-anchor outcome"]
  Collect --> Worst{"Worst state so far?"}
  Worst -->|fresh| FreshNode["fresh"]
  Worst -->|unresolvable| UnresNode["unresolvable"]
  Worst -->|possibly_stale| MaybeNode["possibly_stale"]
  Worst -->|stale| StaleNode["stale"]
```

**Diagram sources**
- [freshness.ts:62-79](file://packages/memory-core/src/freshness.ts#L62-L79)
- [freshness.ts:158-175](file://packages/memory-core/src/freshness.ts#L158-L175)

**Section sources**
- [freshness.ts:10-25](file://packages/memory-core/src/freshness.ts#L10-L25)
- [freshness.ts:62-79](file://packages/memory-core/src/freshness.ts#L62-L79)
- [freshness.ts:158-175](file://packages/memory-core/src/freshness.ts#L158-L175)

### LocalWorkspaceState Interface
`LocalWorkspaceState` exposes only the facts needed for freshness assessment:

| Field | Type | Purpose |
|---|---|---|
| `headCommit` | string | Current repository HEAD commit identifier. |
| `baseCommit` | string or undefined | Optional merge-base with upstream; present only when available. |
| `fileHashes` | `ReadonlyMap<string, string>` | Relative path to SHA-256 content hash for tracked files. |
| `symbolHashes` | `ReadonlyMap<string, string>` or undefined | Symbol-level hashes keyed by `path#symbol`. Absent means symbol index data is unavailable. |
| `changedPaths` | readonly string[] | Paths reported as changed since HEAD. |

Notably, the resolver receives this interface but never opens files. That boundary is enforced by type ownership: the workspace observer produces this shape, and the resolver consumes it.

**Section sources**
- [freshness.ts:31-49](file://packages/memory-core/src/freshness.ts#L31-L49)
- [workspace-state.ts:1-60](file://packages/memory-core/src/workspace-state.ts#L1-L60)
- [workspace-state.ts:120-170](file://packages/memory-core/src/workspace-state.ts#L120-L170)
- [workspace-state.ts:201-231](file://packages/memory-core/src/workspace-state.ts#L201-L231)

### AnchorResolver Contract
`AnchorResolver` defines two methods:

| Method | Inputs | Output | Behavior |
|---|---|---|---|
| `resolve` | One `MemoryItem` and `LocalWorkspaceState` | `FreshnessResult` | Evaluates all anchors on the item and returns the combined freshness verdict. |
| `resolveMany` | Multiple `MemoryItem`s and `LocalWorkspaceState` | Array of `FreshnessResult` | Maps each item to its own result, preserving order. |

The default implementation is created by `createAnchorResolver`. It accepts an optional `now` function so tests can control timestamps.

**Section sources**
- [freshness.ts:51-60](file://packages/memory-core/src/freshness.ts#L51-L60)
- [freshness.ts:177-215](file://packages/memory-core/src/freshness.ts#L177-L215)
- [agent-start.ts:180-190](file://apps/desktop-extension/src/session/agent-start.ts#L180-L190)

## Architecture Overview
The system follows a clean separation between observation and resolution.

```mermaid
sequenceDiagram
  participant App as "Application"
  participant Observer as "Workspace Observer"
  participant FS as "Filesystem / Git"
  participant Resolver as "Anchor Resolver"
  participant Consumer as "Agent Context / API"

  App->>Observer: Request workspace state
  Observer->>FS: Read tracked files, run git commands
  FS-->>Observer: Commits, hashes, changed paths
  Observer-->>App: LocalWorkspaceState
  App->>Resolver: resolveMany(items, workspace)
  Resolver->>Resolver: Evaluate anchors against state
  Resolver-->>Consumer: FreshnessResult array
```

**Diagram sources**
- [workspace-state.ts:1-60](file://packages/memory-core/src/workspace-state.ts#L1-L60)
- [workspace-state.ts:62-170](file://packages/memory-core/src/workspace-state.ts#L62-L170)
- [workspace-state.ts:201-231](file://packages/memory-core/src/workspace-state.ts#L201-L231)
- [freshness.ts:177-215](file://packages/memory-core/src/freshness.ts#L177-L215)

The consumer side varies by application:
- The desktop extension collects workspace state and resolves freshness before launching agents.
- The API includes freshness results in memory projection responses.

**Section sources**
- [activate.ts:1-100](file://apps/desktop-extension/src/shell/activate.ts#L1-L100)
- [agent-start.ts:13-20](file://apps/desktop-extension/src/session/agent-start.ts#L13-L20)
- [agent-start.ts:180-190](file://apps/desktop-extension/src/session/agent-start.ts#L180-L190)
- [collaboration-memory.ts:130-140](file://apps/api/src/collaboration-memory.ts#L130-L140)
- [server.ts:1060-1105](file://apps/api/src/server.ts#L1060-L1105)

## Detailed Component Analysis

### Freshness Reason Codes
The resolver uses machine-readable reason codes instead of prose. Each code has a precise semantic meaning.

| Code | Semantic Meaning | Typical Trigger |
|---|---|---|
| `file_hash_changed` | The file exists but its current content hash differs from the anchor. | File was edited or moved within the same content identity. |
| `file_missing` | No tracked file hash matches the anchor path. | File was deleted, renamed, or not tracked. |
| `symbol_changed` | The file hash matched, but the symbol’s hash differs. | Symbol definition changed while file identity remained stable. |
| `symbol_missing` | File hash matched, but no symbol hash was observed. | Symbol index is unavailable or the symbol is not indexed. |
| `commit_mismatch` | Anchor commit differs from HEAD; possibly base commit. | Working tree is ahead of the commit the memory references. |
| `changed_path_overlap` | Missing file overlaps with a changed path. | Something touched the path, so absence is suspicious rather than benign. |
| `index_unavailable` | Resolver cannot evaluate the anchor kind. | Test anchor requires test execution or index data the resolver does not have. |
| `no_anchors` | Memory item has no anchors. | Treat as fresh with a diagnostic reason indicating lack of anchoring. |

These reasons appear in `FreshnessResult.reasons` and are intentionally serializable. Tests assert that results do not leak source contents, paths, hashes, or symbols beyond what is required to explain freshness.

**Section sources**
- [freshness.ts:27-49](file://packages/memory-core/src/freshness.ts#L27-L49)
- [freshness.ts:81-175](file://packages/memory-core/src/freshness.ts#L81-L175)
- [freshness.test.ts:186-215](file://packages/memory-core/test/freshness.test.ts#L186-L215)

### Anchor Evaluation Logic
Each anchor kind is evaluated independently and reduced using the downgrade ranking.

#### File Anchor
A file anchor compares the anchor’s expected content hash with the observed hash for the same relative path.

- If the path is absent from `fileHashes`, the resolver checks `changedPaths`:
  - If the path is listed as changed, the outcome is `possibly_stale` with `file_missing` and `changed_path_overlap`.
  - Otherwise, the outcome is `unresolvable` with `file_missing`.
- If the observed hash differs from the anchor hash, the outcome is `stale` with `file_hash_changed`.
- If they match, the outcome is `fresh`.

```mermaid
flowchart TD
  Entry(["File anchor"]) --> Lookup["Lookup path in fileHashes"]
  Lookup --> Found{"Hash found?"}
  Found -->|No| Changed{"Path in changedPaths?"}
  Changed -->|Yes| PossiblyStale["possibly_stale<br/>file_missing + changed_path_overlap"]
  Changed -->|No| Unresolvable["unresolvable<br/>file_missing"]
  Found -->|Yes| Match{"Hash matches anchor?"}
  Match -->|No| Stale["stale<br/>file_hash_changed"]
  Match -->|Yes| Fresh["fresh"]
```

**Diagram sources**
- [freshness.ts:81-118](file://packages/memory-core/src/freshness.ts#L81-L118)

#### Symbol Anchor
A symbol anchor first validates the containing file, then validates the symbol.

1. Look up the file hash.
2. If the file is missing, use the same missing-path logic as file anchors.
3. If the file hash changed, mark `possibly_stale` with `file_hash_changed`. The symbol cannot be trusted just because the file exists.
4. If the file hash matches, look up the symbol hash under the key `path#symbol`.
5. If the symbol hash is missing, return `unresolvable` with `symbol_missing`.
6. If the symbol hash differs, return `stale` with `symbol_changed`.
7. If both match, return `fresh`.

```mermaid
flowchart TD
  Entry(["Symbol anchor"]) --> FileLookup["Lookup file hash"]
  FileLookup --> FileMissing{"File hash present?"}
  FileMissing -->|No| MissingLogic["Use missing-path logic"]
  FileMissing -->|Yes| FileChanged{"File hash changed?"}
  FileChanged -->|Yes| SymbolPossibly["possibly_stale<br/>file_hash_changed"]
  FileChanged -->|No| SymbolLookup["Lookup symbol hash"]
  SymbolLookup --> SymMissing{"Symbol hash present?"}
  SymMissing -->|No| SymUnresolvable["unresolvable<br/>symbol_missing"]
  SymMissing -->|Yes| SymMatch{"Symbol hash matches?"}
  SymMatch -->|No| SymStale["stale<br/>symbol_changed"]
  SymMatch -->|Yes| SymFresh["fresh"]
```

**Diagram sources**
- [freshness.ts:120-155](file://packages/memory-core/src/freshness.ts#L120-L155)

#### Commit Anchor
A commit anchor compares the anchor commit with workspace commits.

- If it equals `headCommit`, the anchor is `fresh`.
- If it equals `baseCommit`, the anchor is `possibly_stale` with `commit_mismatch`.
- Otherwise, it is `stale` with `commit_mismatch`.

```mermaid
flowchart TD
  Entry(["Commit anchor"]) --> Head{"Equals headCommit?"}
  Head -->|Yes| Fresh["fresh"]
  Head -->|No| Base{"baseCommit present and equals anchor?"}
  Base -->|Yes| Possibly["possibly_stale<br/>commit_mismatch"]
  Base -->|No| Stale["stale<br/>commit_mismatch"]
```

**Diagram sources**
- [freshness.ts:157-175](file://packages/memory-core/src/freshness.ts#L157-L175)

#### Test and Session Anchors
- `test` anchors are always `unresolvable` with `index_unavailable`. The resolver deliberately does not run tests.
- `session` anchors are treated as `fresh`.

**Section sources**
- [freshness.ts:157-175](file://packages/memory-core/src/freshness.ts#L157-L175)
- [freshness.test.ts:160-185](file://packages/memory-core/test/freshness.test.ts#L160-L185)

### Resolution Result Shape
`FreshnessResult` carries:

| Field | Type | Meaning |
|---|---|---|
| `memoryId` | string | Identifier of the memory item being assessed. |
| `state` | `FreshnessState` | Combined freshness verdict across all anchors. |
| `reasons` | readonly array of reason codes | Machine-readable explanation of why the state was chosen. |
| `checkedAt` | string | Timestamp produced by the injected clock. |
| `observedCommit` | string or undefined | Observed HEAD commit included with the result. |

The result intentionally omits source excerpts, raw hashes, and other sensitive payload data beyond what is necessary for reasoning.

**Section sources**
- [freshness.ts:27-49](file://packages/memory-core/src/freshness.ts#L27-L49)
- [freshness.ts:177-215](file://packages/memory-core/src/freshness.ts#L177-L215)
- [freshness.test.ts:201-215](file://packages/memory-core/test/freshness.test.ts#L201-L215)

### Downgrade Ranking Semantics
The downgrade ranking is critical to multi-anchor behavior. Its ordering is:

1. `fresh`
2. `unresolvable`
3. `possibly_stale`
4. `stale`

This means:
- Missing evidence (`unresolvable`) is worse than proof (`fresh`).
- Suspicion (`possibly_stale`) is worse than missing evidence.
- Confirmed divergence (`stale`) is the strongest negative signal.
- An item with mixed anchors takes the worst anchor outcome.

```mermaid
flowchart TD
  Start(["Multiple anchors"]) --> A1["Anchor A: fresh"]
  Start --> A2["Anchor B: unresolvable"]
  Start --> A3["Anchor C: possibly_stale"]
  Start --> A4["Anchor D: stale"]
  A1 --> Reduce["Reduce with worse()"]
  A2 --> Reduce
  A3 --> Reduce
  A4 --> Reduce
  Reduce --> Final["Final state = worst anchor"]
```

**Diagram sources**
- [freshness.ts:62-79](file://packages/memory-core/src/freshness.ts#L62-L79)
- [freshness.test.ts:201-220](file://packages/memory-core/test/freshness.test.ts#L201-L220)

**Section sources**
- [freshness.ts:62-79](file://packages/memory-core/src/freshness.ts#L62-L79)
- [freshness.test.ts:201-220](file://packages/memory-core/test/freshness.test.ts#L201-L220)

### Workspace State Producer
The workspace state producer is responsible for gathering observable facts. It:
- Runs Git commands through a child process.
- Reads tracked files and computes SHA-256 hashes.
- Parses changed paths from `git status --porcelain -z`.
- Determines HEAD and optional upstream merge-base.
- Refuses symlinks that escape the resolved workspace root.
- Returns either a successful `LocalWorkspaceState` or a failure reason.

Failure reasons distinguish operational problems:
- `git_unavailable`: Git binary could not be executed.
- `not_a_repository`: The root is not a Git repository.
- `no_commits`: Repository exists but HEAD is unborn.

```mermaid
flowchart TD
  Start(["collectLocalWorkspaceState"]) --> TopLevel["Find repository top level"]
  TopLevel --> Head["Resolve HEAD"]
  Head --> Upstream["Resolve upstream and merge-base"]
  Upstream --> List["List tracked files"]
  List --> Status["Parse changed paths"]
  Status --> HashFiles["Hash tracked files safely"]
  HashFiles --> Outcome{"All steps succeed?"}
  Outcome -->|Yes| Ok["Return ok: true with LocalWorkspaceState"]
  Outcome -->|No| Fail["Return ok: false with failure reason"]
```

**Diagram sources**
- [workspace-state.ts:62-170](file://packages/memory-core/src/workspace-state.ts#L62-L170)
- [workspace-state.ts:201-231](file://packages/memory-core/src/workspace-state.ts#L201-L231)

**Section sources**
- [workspace-state.ts:1-60](file://packages/memory-core/src/workspace-state.ts#L1-L60)
- [workspace-state.ts:62-170](file://packages/memory-core/src/workspace-state.ts#L62-L170)
- [workspace-state.ts:201-231](file://packages/memory-core/src/workspace-state.ts#L201-L231)

### Security Boundary Design
The freshness resolver is intentionally read-only and isolated:

- It receives `LocalWorkspaceState`, not a filesystem handle.
- It opens no files, runs no Git commands, and starts no tests.
- It writes no state.
- Its time source is injectable, making behavior deterministic in tests.
- Workspace observation is separate and enforces path containment.
- The bridge environment allowlist prevents credential or command injection into launched processes.

This separation ensures that the resolver can be pure, testable, and auditable, while the producer holds the privileged boundary over the filesystem and Git.

**Section sources**
- [freshness.ts:31-49](file://packages/memory-core/src/freshness.ts#L31-L49)
- [freshness.ts:177-215](file://packages/memory-core/src/freshness.ts#L177-L215)
- [workspace-state.ts:1-60](file://packages/memory-core/src/workspace-state.ts#L1-L60)
- [workspace-state.ts:120-170](file://packages/memory-core/src/workspace-state.ts#L120-L170)
- [workspace-state.ts:201-231](file://packages/memory-core/src/workspace-state.ts#L201-L231)

### Examples of Using the Resolver

#### Interpreting a Fresh Memory
A memory anchored to a file whose hash matches the workspace state, and to a commit equal to HEAD, yields `fresh`. Reasons are empty unless another anchor introduces doubt.

**Section sources**
- [freshness.test.ts:70-95](file://packages/memory-core/test/freshness.test.ts#L70-L95)
- [freshness.test.ts:130-145](file://packages/memory-core/test/freshness.test.ts#L130-L145)

#### Interpreting a Stale Memory
A file anchor whose expected hash differs from the workspace hash produces `stale` with `file_hash_changed`. A symbol anchor whose file hash matches but symbol hash differs produces `stale` with `symbol_changed`.

**Section sources**
- [freshness.test.ts:97-115](file://packages/memory-core/test/freshness.test.ts#L97-L115)
- [freshness.test.ts:117-135](file://packages/memory-core/test/freshness.test.ts#L117-L135)

#### Interpreting an Unresolvable Memory
A missing file without changed-path overlap is `unresolvable` with `file_missing`. A symbol anchor with no symbol index data is `unresolvable` with `symbol_missing`. A test anchor is `unresolvable` with `index_unavailable`.

**Section sources**
- [freshness.test.ts:117-185](file://packages/memory-core/test/freshness.test.ts#L117-L185)

#### Handling Changed Paths Without Comparable Hashes
If a file is missing but appears in `changedPaths`, the resolver marks it `possibly_stale` with both `file_missing` and `changed_path_overlap`. This signals that something touched the path even though the resolver cannot prove the exact change.

**Section sources**
- [freshness.test.ts:187-200](file://packages/memory-core/test/freshness.test.ts#L187-L200)
- [freshness.ts:81-118](file://packages/memory-core/src/freshness.ts#L81-L118)

#### Implementing a Custom Resolver
To implement a custom `AnchorResolver`:
1. Implement `resolve(item, workspace)` to compute a `FreshnessResult`.
2. Optionally implement `resolveMany(items, workspace)` if you want batch semantics different from mapping single resolutions.
3. Use only the fields exposed by `LocalWorkspaceState`.
4. Return reason codes from the defined set.
5. Avoid accessing the filesystem, Git, or external services inside the resolver.

The existing `createAnchorResolver` is the reference implementation. Consumers such as the desktop extension use it to produce freshness arrays before launching agents.

**Section sources**
- [freshness.ts:51-60](file://packages/memory-core/src/freshness.ts#L51-L60)
- [freshness.ts:177-215](file://packages/memory-core/src/freshness.ts#L177-L215)
- [agent-start.ts:180-190](file://apps/desktop-extension/src/session/agent-start.ts#L180-L190)

## Dependency Analysis
The resolver depends only on:
- `MemoryItem` and `MemoryAnchor` types from the contracts layer.
- The `LocalWorkspaceState` interface.
- An optional injectable timestamp function.

The workspace state producer depends on Node.js primitives and Git. The applications depend on the resolver and the workspace state producer through the memory-core package.

```mermaid
graph LR
  Contracts["@codehaven/contracts<br/>MemoryItem, MemoryAnchor"] --> Freshness["memory-core<br/>freshness.ts"]
  Freshness --> Freshness["memory-core<br/>freshness.ts"]
  Workspace["memory-core<br/>workspace-state.ts"] --> Freshness
  Desktop["desktop-extension<br/>agent-start.ts"] --> Freshness
  Desktop --> Workspace
  API["api<br/>collaboration-memory.ts"] --> Freshness
```

**Diagram sources**
- [freshness.ts:1-10](file://packages/memory-core/src/freshness.ts#L1-L10)
- [workspace-state.ts:1-10](file://packages/memory-core/src/workspace-state.ts#L1-L10)
- [agent-start.ts:13-20](file://apps/desktop-extension/src/session/agent-start.ts#L13-L20)
- [collaboration-memory.ts:1-30](file://apps/api/src/collaboration-memory.ts#L1-L30)

**Section sources**
- [freshness.ts:1-10](file://packages/memory-core/src/freshness.ts#L1-L10)
- [workspace-state.ts:1-10](file://packages/memory-core/src/workspace-state.ts#L1-L10)
- [agent-start.ts:13-20](file://apps/desktop-extension/src/session/agent-start.ts#L13-L20)
- [collaboration-memory.ts:1-30](file://apps/api/src/collaboration-memory.ts#L1-L30)

## Performance Considerations
- The workspace state producer hashes every tracked file, giving O(worktree) I/O cost. This is acceptable for the first slice because each path is hashed at most once.
- Symbol hashes are not collected by the default producer; their absence is represented as `undefined`, which avoids falsely claiming every symbol is missing.
- The resolver itself is pure and linear in the number of anchors per item.
- `resolveMany` maps items without shared mutation, keeping batch evaluation straightforward.

Optimization opportunities include caching expensive workspace observations and deferring symbol index collection until anchors actually require it.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Why Is a Memory Possibly Stale?
Check for these conditions:
- A symbol anchor whose file hash changed but symbol hash is unavailable.
- A commit anchor matching `baseCommit` while `headCommit` is newer.
- A missing file that appears in `changedPaths`.

**Section sources**
- [freshness.ts:120-155](file://packages/memory-core/src/freshness.ts#L120-L155)
- [freshness.ts:157-175](file://packages/memory-core/src/freshness.ts#L157-L175)
- [freshness.ts:81-118](file://packages/memory-core/src/freshness.ts#L81-L118)

### Why Is a Memory Unresolvable?
Likely causes:
- A file anchor points to a path not present in `fileHashes`, and the path is not listed as changed.
- A symbol anchor lacks symbol index data.
- A test anchor is present but the resolver cannot run tests.

**Section sources**
- [freshness.ts:81-118](file://packages/memory-core/src/freshness.ts#L81-L118)
- [freshness.ts:120-155](file://packages/memory-core/src/freshness.ts#L120-L155)
- [freshness.ts:157-175](file://packages/memory-core/src/freshness.ts#L157-L175)

### Why Did Workspace Observation Fail?
Inspect the workspace state outcome:
- `git_unavailable`: the Git binary cannot be started.
- `not_a_repository`: the workspace root is not a Git repository.
- `no_commits`: the repository has no commits yet.

**Section sources**
- [workspace-state.ts:30-60](file://packages/memory-core/src/workspace-state.ts#L30-L60)
- [workspace-state.ts:62-110](file://packages/memory-core/src/workspace-state.ts#L62-L110)

### How Do I Interpret Freshness Results?
Use this decision guide:
1. Check `state`.
2. Read `reasons` for machine-readable cause codes.
3. Compare `observedCommit` with your expected commit.
4. Remember that `no_anchors` means the item was considered fresh but had no anchoring evidence.
5. Treat `unresolvable` as insufficient evidence, not confirmation of correctness.

**Section sources**
- [freshness.ts:27-49](file://packages/memory-core/src/freshness.ts#L27-L49)
- [freshness.test.ts:60-75](file://packages/memory-core/test/freshness.test.ts#L60-L75)

## Conclusion
The freshness resolver is a small, well-bounded component that converts workspace observations into actionable freshness verdicts. Its strength lies in separating observation from interpretation, enforcing a security boundary around filesystem and Git access, and providing a clear downgrade ranking for multi-anchor memories. Consumers can rely on its reason codes to decide whether to trust, refresh, or discard a memory anchor without needing direct access to the workspace.

[No sources needed since this section summarizes without analyzing specific files]