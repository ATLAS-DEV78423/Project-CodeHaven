# Bare Remote Transport Layer

<cite>
**Referenced Files in This Document**
- [transport.ts](file://apps/local-agent-bridge/src/commands/transport.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [transport.test.ts](file://apps/local-agent-bridge/test/transport.test.ts)
- [s3a-transport.md](file://docs/evidence/2026-10-31-s3a-transport.md)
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
This document describes the bare remote transport layer introduced for snapshot push and fetch operations. It adds a `GitTransportManager` that moves one Git commit over an already configured remote, derives its destination ref from identifiers, detects conflicts through pre-checks, and refuses writes that would silently move another client's snapshot.

The feature is backed by contract schemas defining payloads, results, commit identifiers, remote names, and the derived snapshot ref. Tests exercise two clones sharing a real bare repository, while the evidence document records the gate criteria, test outcomes, and explicitly stated limitations.

## Project Structure
The implementation spans three layers:

| Layer | Responsibility | Repository location |
|---|---|---|
| Contract schema | Payloads, results, commit and remote-name validation, derived snapshot ref | `packages/contracts/src/git.ts` |
| Transport manager | Push/fetch control flow, stale-ref detection, Git command execution | `apps/local-agent-bridge/src/commands/transport.ts` |
| Tests | Real Git integration against a temporary bare repository | `apps/local-agent-bridge/test/transport.test.ts` |
| Evidence | Gate checklist, environment, known limitations, and rulings | `docs/evidence/2026-10-31-s3a-transport.md` |

```mermaid
graph TB
  Contracts["packages/contracts/src/git.ts<br/>schemas, types, snapshotRefFor"]
  Manager["apps/local-agent-bridge/src/commands/transport.ts<br/>GitTransportManager"]
  Tests["apps/local-agent-bridge/test/transport.test.ts<br/>bare-remote integration tests"]
  Evidence["docs/evidence/2026-10-31-s3a-transport.md<br/>gate evidence"]
  Git["System git process"]
  Remote["Bare remote repository"]

  Tests --> Manager
  Manager --> Contracts
  Manager --> Git
  Git --> Remote
  Evidence --> Tests
```

**Diagram sources**
- [git.ts:471-501](file://packages/contracts/src/git.ts#L471-L501)
- [transport.ts:1-177](file://apps/local-agent-bridge/src/commands/transport.ts#L1-L177)
- [transport.test.ts:1-197](file://apps/local-agent-bridge/test/transport.test.ts#L1-L197)
- [s3a-transport.md:1-115](file://docs/evidence/2026-10-31-s3a-transport.md#L1-L115)

**Section sources**
- [transport.ts:1-177](file://apps/local-agent-bridge/src/commands/transport.ts#L1-L177)
- [git.ts:471-501](file://packages/contracts/src/git.ts#L471-L501)
- [transport.test.ts:1-197](file://apps/local-agent-bridge/test/transport.test.ts#L1-L197)
- [s3a-transport.md:1-115](file://docs/evidence/2026-10-31-s3a-transport.md#L1-L115)

## Core Components

### `GitTransportManager`
The manager exposes two public operations:

| Operation | Purpose | Key behavior |
|---|---|---|
| `push` | Publish one snapshot to a configured remote | Derives the snapshot ref, validates the local commit, checks the remote, then performs a compare-and-swap push using `--force-with-lease=<ref>:` |
| `fetch` | Bring one snapshot ref and objects into the local repository | Validates the remote ref, ensures the local ref is absent or identical, then fetches without tags or checkout |

It throws `GitTransportError` with one of these codes:

| Code | Meaning | Typical trigger |
|---|---|---|
| `not_found` | A required object or configuration is missing | Local ref does not exist, remote is unconfigured, or the remote has no matching ref |
| `stale_ref` | A write would move another client's snapshot | Remote already names a different commit, or the local ref differs from the remote during fetch |
| `git_failed` | The underlying Git process failed | Non-zero exit code from `push`, `ls-remote`, or another Git call |

The constructor accepts:

| Option | Type | Default | Description |
|---|---|---|---|
| `root` | string | Required | Resolved path to the repository root |
| `runner` | `GitRunner` | `createGitRunner()` | Testable abstraction around the Git executable |

**Section sources**
- [transport.ts:17-177](file://apps/local-agent-bridge/src/commands/transport.ts#L17-L177)

### Contract Schemas
The contracts define the wire surface and safety rules:

| Schema or function | Role | Safety property |
|---|---|---|
| `gitCommitSchema` | Accepts lowercase SHA-1 strings | Rejects non-hex or wrong-length IDs |
| `gitRemoteNameSchema` | Accepts short alphanumeric remote names | Prevents URLs, paths, and argument-like values |
| `snapshotRefFor` | Derives `refs/cosession/{sessionId}/{laneId}/{snapshotId}` | Eliminates payload-driven ref injection |
| `snapshotPushPayloadSchema` | Defines inputs for pushing | Requires workspace, session, lane, snapshot, commit, and remote |
| `snapshotPushResultSchema` | Defines successful push output | Includes derived `ref`, resolved commit, and result code |
| `snapshotFetchPayloadSchema` | Defines inputs for fetching | Requires workspace, session, lane, snapshot, and remote name |
| `snapshotFetchResultSchema` | Reuses the push result shape | Keeps push and fetch results symmetric |

**Section sources**
- [git.ts:1-28](file://packages/contracts/src/git.ts#L1-L28)
- [git.ts:471-501](file://packages/contracts/src/git.ts#L471-L501)
- [git.ts:520-523](file://packages/contracts/src/git.ts#L520-L523)

## Architecture Overview

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Manager as "GitTransportManager"
  participant Runner as "GitRunner"
  participant Remote as "Bare Remote"

  Caller->>Manager: "push(payload)"
  Manager->>Manager: "parseContract(snapshotPushPayloadSchema)"
  Manager->>Runner: "rev-parse --show-toplevel"
  Runner-->>Manager: "repository root"
  Manager->>Runner: "remote get-url <remote>"
  Runner-->>Manager: "remote exists"
  Manager->>Manager: "snapshotRefFor(sessionId, laneId, snapshotId)"
  Manager->>Runner: "rev-parse --verify <ref>"
  Runner-->>Manager: "local commit or undefined"
  Manager->>Runner: "ls-remote <remote> <ref>"
  Runner-->>Manager: "remote commit or none"
  alt "remote has no ref"
    Manager->>Runner: "push --force-with-lease=<ref>: <remote> <commit>:<ref>"
    Runner-->>Manager: "success or failure"
  else "remote already has a different commit"
    Manager-->>Caller: "GitTransportError('stale_ref')"
  end
  Manager-->>Caller: "SnapshotPushResult"
```

**Diagram sources**
- [transport.ts:55-104](file://apps/local-agent-bridge/src/commands/transport.ts#L55-L104)
- [git.ts:471-479](file://packages/contracts/src/git.ts#L471-L479)
- [git.ts:15-24](file://packages/contracts/src/git.ts#L15-L24)

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Manager as "GitTransportManager"
  participant Runner as "GitRunner"
  participant Remote as "Bare Remote"

  Caller->>Manager: "fetch(payload)"
  Manager->>Manager: "parseContract(snapshotFetchPayloadSchema)"
  Manager->>Runner: "remote get-url <remote>"
  Runner-->>Manager: "remote exists"
  Manager->>Runner: "ls-remote <remote> <ref>"
  Runner-->>Manager: "remote commit or none"
  alt "no remote ref"
    Manager-->>Caller: "GitTransportError('not_found')"
  else "remote ref found"
    Manager->>Runner: "rev-parse --verify <ref>"
    Runner-->>Manager: "local commit or none"
    alt "local ref differs from remote"
      Manager-->>Caller: "GitTransportError('stale_ref')"
    else "local ref absent or identical"
      alt "local ref absent"
        Manager->>Runner: "fetch --no-tags <remote> <ref>:<ref>"
        Runner-->>Manager: "success or failure"
      end
      Manager-->>Caller: "SnapshotFetchResult"
    end
  end
```

**Diagram sources**
- [transport.ts:106-146](file://apps/local-agent-bridge/src/commands/transport.ts#L106-L146)
- [git.ts:492-501](file://packages/contracts/src/git.ts#L492-L501)

## Detailed Component Analysis

### Push Flow and Stale-Ref Detection
The push operation follows a deliberate order:

1. Parse and validate the input with `snapshotPushPayloadSchema`.
2. Resolve the repository root and verify it is still valid.
3. Confirm the named remote exists.
4. Derive the snapshot ref from the caller-supplied identifiers.
5. Read the local ref; if absent, throw `not_found`.
6. Compare the local ref with the supplied commit; if they differ, throw `stale_ref`.
7. Query the remote ref with `ls-remote`; if it names another commit, throw `stale_ref`.
8. If the remote has no ref, push with `--force-with-lease=<ref>:` so any concurrent writer is rejected.
9. Return a validated `SnapshotPushResult`.

```mermaid
flowchart TD
  Start(["push(input)"]) --> Validate["Validate payload schema"]
  Validate --> Root["Resolve and verify repository root"]
  Root --> RemoteCheck["Verify configured remote"]
  RemoteCheck --> Ref["Derive snapshot ref"]
  Ref --> LocalRead["Read local ref"]
  LocalRead --> LocalExists{"Local ref exists?"}
  LocalExists -->|No| NotFound["Throw 'not_found'"]
  LocalExists -->|Yes| LocalMatch{"Local ref matches commit?"}
  LocalMatch -->|No| StaleLocal["Throw 'stale_ref'"]
  LocalMatch -->|Yes| RemoteRead["Query remote ref"]
  RemoteRead --> RemoteExists{"Remote ref exists?"}
  RemoteExists -->|No| PushCompareSwap["Push with force-with-lease"]
  RemoteExists -->|Yes| RemoteDifferent{"Remote ref differs?"}
  RemoteDifferent -->|Yes| StaleRemote["Throw 'stale_ref'"]
  RemoteDifferent -->|No| Result["Return SnapshotPushResult"]
  PushCompareSwap --> PushSuccess{"Git succeeded?"}
  PushSuccess -->|No| GitFailed["Throw 'git_failed'"]
  PushSuccess -->|Yes| Result
  NotFound --> End(["Exit"])
  StaleLocal --> End
  StaleRemote --> End
  GitFailed --> End
  Result --> End
```

**Diagram sources**
- [transport.ts:55-104](file://apps/local-agent-bridge/src/commands/transport.ts#L55-L104)

**Section sources**
- [transport.ts:55-104](file://apps/local-agent-bridge/src/commands/transport.ts#L55-L104)

### Fetch Flow and Local Stale-Ref Protection
The fetch operation mirrors the safety goals in the opposite direction:

1. Parse and validate the input with `snapshotFetchPayloadSchema`.
2. Resolve the repository root and verify the remote.
3. Read the remote ref; if absent, throw `not_found`.
4. Read the local ref; if present but different from the remote, throw `stale_ref`.
5. If the local ref is absent, run `git fetch --no-tags <remote> <ref>:<ref>` to move only the ref and its objects.
6. Verify the settled local ref and return a validated `SnapshotFetchResult`.

```mermaid
flowchart TD
  Start(["fetch(input)"]) --> Validate["Validate payload schema"]
  Validate --> Root["Resolve and verify repository root"]
  Root --> RemoteCheck["Verify configured remote"]
  RemoteCheck --> RemoteRead["Query remote ref"]
  RemoteRead --> RemoteFound{"Remote ref exists?"}
  RemoteFound -->|No| NotFound["Throw 'not_found'"]
  RemoteFound -->|Yes| LocalRead["Read local ref"]
  LocalRead --> LocalPresent{"Local ref present?"}
  LocalPresent -->|Yes| LocalMatch{"Local ref equals remote?"}
  LocalMatch -->|No| StaleLocal["Throw 'stale_ref'"]
  LocalMatch -->|Yes| Result["Return SnapshotFetchResult"]
  LocalPresent -->|No| FetchOnly["Fetch ref and objects only"]
  FetchOnly --> FetchSuccess{"Git succeeded?"}
  FetchSuccess -->|No| GitFailed["Throw 'git_failed'"]
  FetchSuccess -->|Yes| Verify["Read settled local ref"]
  Verify --> Settle{"Settled ref exists?"}
  Settle -->|No| GitFailed
  Settle -->|Yes| Result
  NotFound --> End(["Exit"])
  StaleLocal --> End
  GitFailed --> End
  Result --> End
```

**Diagram sources**
- [transport.ts:106-146](file://apps/local-agent-bridge/src/commands/transport.ts#L106-L146)

**Section sources**
- [transport.ts:106-146](file://apps/local-agent-bridge/src/commands/transport.ts#L106-L146)

### Internal Helpers
The manager uses private helpers to keep Git interaction uniform:

| Helper | Input | Output | Failure behavior |
|---|---|---|---|
| `#repositoryRoot` | Initial root path | Verified absolute repository root | Throws `not_found` when Git cannot resolve or roots differ |
| `#requireRemote` | Repository root and remote name | `void` | Throws `not_found` when the remote URL query fails |
| `#refAt` | Repository root and ref | Commit SHA or `undefined` | Returns `undefined` for invalid or missing refs |
| `#remoteRefAt` | Repository root, remote name, and ref | Commit SHA or `undefined` | Throws `git_failed` on Git error; returns `undefined` when no line matches |

These helpers centralize Git command invocation, SHA-1 validation, and error mapping, making the public methods easier to reason about and test.

**Section sources**
- [transport.ts:148-177](file://apps/local-agent-bridge/src/commands/transport.ts#L148-L177)

### Class-Level View

```mermaid
classDiagram
  class GitTransportManager {
    -string #root
    -GitRunner #runner
    +constructor(options)
    +push(input) Promise~SnapshotPushResult~
    +fetch(input) Promise~SnapshotFetchResult~
    -#repositoryRoot() Promise~string~
    -#requireRemote(root, remote) Promise~void~
    -#refAt(root, ref) Promise~string | undefined~
    -#remoteRefAt(root, remote, ref) Promise~string | undefined~
  }

  class GitTransportError {
    +code : TransportFailureCode
    +constructor(code)
  }

  class TransportManagerOptions {
    +root : string
    +runner? : GitRunner
  }

  GitTransportManager --> GitTransportError : "throws"
  GitTransportManager --> TransportManagerOptions : "accepts"
```

**Diagram sources**
- [transport.ts:17-66](file://apps/local-agent-bridge/src/commands/transport.ts#L17-L66)
- [transport.ts:68-177](file://apps/local-agent-bridge/src/commands/transport.ts#L68-L177)

## Dependency Analysis

```mermaid
graph LR
  Transport["apps/local-agent-bridge/src/commands/transport.ts"]
  Worktree["apps/local-agent-bridge/src/commands/worktree.ts"]
  Contracts["packages/contracts/src/git.ts"]
  Tests["apps/local-agent-bridge/test/transport.test.ts"]

  Transport --> Worktree
  Transport --> Contracts
  Tests --> Transport
  Tests --> Contracts
```

**Diagram sources**
- [transport.ts:1-8](file://apps/local-agent-bridge/src/commands/transport.ts#L1-L8)
- [transport.ts:9-9](file://apps/local-agent-bridge/src/commands/transport.ts#L9-L9)
- [transport.test.ts:1-18](file://apps/local-agent-bridge/test/transport.test.ts#L1-L18)

Key relationships:

- `GitTransportManager` depends on `GitRunner` from `worktree.ts` to execute Git commands. In production, this calls the system Git; in tests, it can be replaced.
- All payloads and results are parsed through `parseContract` against schemas from `@codehaven/contracts`.
- The derived snapshot ref is created by `snapshotRefFor`, ensuring callers cannot choose arbitrary ref locations.
- Tests import both the manager and the contract ID schemas to build realistic scenarios.

**Section sources**
- [transport.ts:1-9](file://apps/local-agent-bridge/src/commands/transport.ts#L1-L9)
- [transport.test.ts:1-18](file://apps/local-agent-bridge/test/transport.test.ts#L1-L18)

## Performance Considerations
- Each operation invokes Git directly rather than maintaining a persistent Git process, which keeps resource usage predictable at the cost of repeated process startup.
- Push and fetch avoid unnecessary work:
  - Push skips the actual `git push` when the remote already has no ref for the snapshot.
  - Fetch skips `git fetch` when the local ref already exists and matches the remote.
- No tags are fetched (`--no-tags`), reducing network and object transfer size.
- No working-tree checkout occurs, avoiding expensive file system updates.
- Pre-checks with `rev-parse` and `ls-remote` provide early failure for common invalid states before invoking heavier operations.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely cause | Resolution |
|---|---|---|
| `GitTransportError("not_found")` during push | The local ref does not exist, the initial root is not a repository root, or the named remote is missing | Create the snapshot first, verify the repository root, and configure the remote name |
| `GitTransportError("not_found")` during fetch | The remote has no ref for the derived snapshot ref | Ensure another client successfully pushed the snapshot to that remote |
| `GitTransportError("stale_ref")` during push | The remote ref already names a different commit, or the local ref differs from the supplied commit | Investigate whether another writer published a different snapshot under the same identifier |
| `GitTransportError("stale_ref")` during fetch | The local ref already names a different commit than the remote | Inspect local state and decide whether to reset, discard, or re-examine the conflict |
| `GitTransportError("git_failed")` | The underlying Git process returned a non-zero exit code | Check Git logs, authentication, permissions, branch protection, or network access to the configured remote |

Important distinction: `not_found` means something required is absent, while `stale_ref` means something exists but disagrees with the expected state. `git_failed` is a transport-level failure and should not be treated as a business conflict.

**Section sources**
- [transport.ts:17-53](file://apps/local-agent-bridge/src/commands/transport.ts#L17-L53)
- [transport.ts:55-146](file://apps/local-agent-bridge/src/commands/transport.ts#L55-L146)

## Conclusion
The bare remote transport layer introduces a narrowly scoped, safety-first mechanism for moving one snapshot ref between Git repositories. Its main design decisions are:

- The destination is a derived ref under `refs/cosession/`, not a caller-controlled path or URL.
- The remote is a configured Git remote name, checked before use.
- Writes are create-only: existing conflicting commits produce `stale_ref`.
- Push uses `--force-with-lease=<ref>:` to reject concurrent writers.
- Fetch avoids checking out files and only moves the relevant ref and objects.
- Contracts validate every boundary between caller and manager.

The tests prove clean push/fetch, idempotent retries, stale-ref refusal, and separation between cloned repositories. The evidence document records the gate status, confirms that no host adapter exists yet, and lists open items such as credential handling, fault injection, and product integration.

[No sources needed since this section summarizes without analyzing specific files]