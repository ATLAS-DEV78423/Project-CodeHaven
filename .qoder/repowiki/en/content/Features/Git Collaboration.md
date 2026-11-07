# Git Collaboration

<cite>
**Referenced Files in This Document**
- [README.md](file://README.md)
- [data-flow.md](file://docs/architecture/data-flow.md)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [auth.ts](file://apps/local-agent-bridge/src/auth.ts)
- [workspace.ts](file://apps/local-agent-bridge/src/workspace.ts)
- [session-file.ts](file://apps/local-agent-bridge/src/session-file.ts)
- [git-recovery-journal.ts](file://apps/local-agent-bridge/src/git-recovery-journal.ts)
- [commands/git.ts](file://apps/local-agent-bridge/src/commands/git.ts)
- [commands/worktree.ts](file://apps/local-agent-bridge/src/commands/worktree.ts)
- [commands/snapshot.ts](file://apps/local-agent-bridge/src/commands/snapshot.ts)
- [commands/apply.ts](file://apps/local-agent-bridge/src/commands/apply.ts)
- [bridge-manager.ts](file://apps/desktop-extension/src/shell/bridge-manager.ts)
- [client.ts](file://apps/desktop-extension/src/bridge-client/client.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [repository.ts](file://packages/contracts/src/repository.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [ids.ts](file://packages/contracts/src/ids.ts)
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
CodeHaven is a collaboration platform where people and locally run coding agents share state through Git-backed sessions without sending source code, prompts, transcripts, or provider credentials to the backend. The repository’s architecture keeps sensitive data on user machines: file changes remain local, Git operations run against the user’s selected Git host, and the platform receives only coordination metadata such as lane identifiers, commit SHAs, tree SHAs, author/device identity, timestamps, and review state.

The bridge process is the security boundary between the desktop extension and the local filesystem. It launches under the user’s account, binds a Unix socket inside a private session directory, authenticates each connection with a per-run token, validates every frame against strict contracts, resolves working directories into approved workspaces, and executes Git commands without using a shell. The VS Code extension integrates with this bridge to discover repositories, inspect status, manage lane worktrees, create snapshots, and apply reviewed changes.

This document explains the bridge IPC protocol, repository synchronization model, review workflow, REST API boundaries, security model, VS Code integration, example workflows, troubleshooting guidance, and performance characteristics for large repositories.

**Section sources**
- [README.md:1-20](file://README.md#L1-L20)
- [data-flow.md:1-40](file://docs/architecture/data-flow.md#L1-L40)

## Project Structure
The Git collaboration surface spans four layers:

| Layer | Responsibility | Key paths |
|---|---|---|
| Desktop extension | User interface, trust decisions, bridge lifecycle, editor integration | `apps/desktop-extension/src/shell/bridge-manager.ts`, `apps/desktop-extension/src/bridge-client/client.ts` |
| Local agent bridge | Unix socket server, request validation, workspace scoping, Git execution, process management | `apps/local-agent-bridge/src/server.ts`, `apps/local-agent-bridge/src/commands/*.ts` |
| Contracts | Zod schemas defining the IPC protocol, Git payloads, IDs, errors, and repository identity | `packages/contracts/src/bridge.ts`, `packages/contracts/src/git.ts`, `packages/contracts/src/repository.ts`, `packages/contracts/src/errors.ts`, `packages/contracts/src/ids.ts` |
| Supporting bridge modules | Session files, workspace registry, recovery journal, authentication helper | `apps/local-agent-bridge/src/session-file.ts`, `apps/local-agent-bridge/src/workspace.ts`, `apps/local-agent-bridge/src/git-recovery-journal.ts`, `apps/local-agent-bridge/src/auth.ts` |

```mermaid
graph TB
    Extension["VS Code Extension<br/>Bridge manager and client"] --> BridgeClient["IPC Client<br/>NDJSON over Unix socket"]
    BridgeClient --> BridgeServer["Local Agent Bridge Server<br/>Handshake, routing, workspace scoping"]
    BridgeServer --> WorkspaceRegistry["Workspace Registry<br/>Approved roots and cwd containment"]
    BridgeServer --> WorktreeManager["Git Worktree Manager"]
    BridgeServer --> SnapshotManager["Git Snapshot Manager"]
    BridgeServer --> ApplyManager["Git Apply Manager"]
    BridgeServer --> ProcessRegistry["Process Registry<br/>Agent and child processes"]
    Managers["Git Command Modules<br/>git.ts / worktree.ts / snapshot.ts / apply.ts"] --> GitProcess["Local git CLI<br/>No shell, no workspace config"]
    GitProcess --> LocalRepo["User's Local Git Repository"]
```

**Diagram sources**
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)
- [commands/worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)
- [commands/snapshot.ts:1-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L200)
- [commands/apply.ts:1-200](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L200)
- [commands/git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)

**Section sources**
- [README.md:45-70](file://README.md#L45-L70)
- [data-flow.md:41-90](file://docs/architecture/data-flow.md#L41-L90)

## Core Components
The Git collaboration system is built around five core components:

1. **Bridge IPC Protocol**: A versioned NDJSON protocol over a Unix socket. Every request carries an identifier, command name, and contract-validated payload. Responses carry either an OK payload or an error envelope. Only handshake frames are exempt from requiring prior authentication.
2. **Workspace Scoping**: Each bridge instance is started with approved workspace roots. All launched processes must have a working directory that resolves inside one of those roots; relative paths are resolved against the workspace root, not the bridge process directory.
3. **Lane Worktrees**: Per-lane managed Git worktrees live under `.git/codehaven/worktrees/<sessionId>/<laneId>` and track a managed branch named `codehaven/<sessionId>/<laneId>`. They isolate lane edits while sharing the same repository object store.
4. **Local Snapshots**: A lane worktree can be committed to a local-only ref under `refs/cosession/<sessionId>/<laneId>/<snapshotId>`. The snapshot is immutable once created and contains commit and tree hashes, not diff text or file contents.
5. **Apply Workflow**: A published snapshot can be merged into another lane’s worktree using `merge --no-commit`. Conflicts are surfaced as actionable paths rather than treated as failures.

**Section sources**
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)
- [commands/worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [commands/snapshot.ts:1-120](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L120)
- [commands/apply.ts:1-120](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L120)

## Architecture Overview
The end-to-end flow separates two transport surfaces:

- **Local IPC**: The desktop extension communicates with the local agent bridge over a Unix domain socket using NDJSON frames. Authentication happens through a handshake token stored in a per-user session file.
- **Network Boundary**: Source code never crosses to the platform. The platform receives only metadata about lanes, snapshots, plans, comments, activity, memory, and presence. Direct Git traffic goes between the desktop and the user-selected Git host.

```mermaid
sequenceDiagram
    participant Editor as "Editor UI"
    participant Extension as "Desktop Extension"
    participant Bridge as "Local Agent Bridge"
    participant Git as "Local git CLI"
    participant Repo as "Local Git Repository"
    participant Host as "Remote Git Host"
    participant Platform as "Platform Backend"

    Editor->>Extension: "Connect bridge"
    Extension->>Bridge: "handshake with session token"
    Bridge-->>Extension: "workspaces, versions"
    Extension->>Bridge: "git.status"
    Bridge->>Git: "rev-parse, symbolic-ref"
    Git->>Repo: "read HEAD and branch"
    Repo-->>Git: "local state"
    Git-->>Bridge: "status result"
    Bridge-->>Extension: "status response"
    Note over Extension,Bridge: "No source leaves the machine"

    Extension->>Bridge: "git.worktree.create"
    Bridge->>Git: "worktree add"
    Git->>Repo: "create managed worktree"
    Repo-->>Git: "branch and worktree"
    Git-->>Bridge: "worktree path"
    Bridge-->>Extension: "managed lane path"

    Extension->>Bridge: "git.snapshot.create"
    Bridge->>Git: "add, commit, update-ref"
    Git->>Repo: "create local snapshot ref"
    Repo-->>Git: "commit and tree"
    Git-->>Bridge: "snapshot metadata"
    Bridge-->>Extension: "local snapshot"

    Extension->>Platform: "publish snapshot metadata"
    Platform-->>Extension: "recorded snapshot"

    Extension->>Host: "push/pull refs and blobs"
    Host-->>Extension: "remote history"
```

**Diagram sources**
- [data-flow.md:1-40](file://docs/architecture/data-flow.md#L1-L40)
- [data-flow.md:41-90](file://docs/architecture/data-flow.md#L41-L90)
- [server.ts:140-220](file://apps/local-agent-bridge/src/server.ts#L140-L220)
- [commands/git.ts:1-120](file://apps/local-agent-bridge/src/commands/git.ts#L1-L120)
- [commands/worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [commands/snapshot.ts:120-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L120-L200)

**Section sources**
- [data-flow.md:1-40](file://docs/architecture/data-flow.md#L1-L40)
- [data-flow.md:91-134](file://docs/architecture/data-flow.md#L91-L134)

## Detailed Component Analysis

### Bridge IPC Protocol
The bridge protocol defines typed commands, payloads, results, events, and error envelopes. Every wire shape is validated by Zod schemas before being accepted or returned.

| Category | Purpose | Key behavior |
|---|---|---|
| Commands | Identify the operation | Handshake, workspace listing, process launch/stop, Git status/identity/diff, worktree create/list/remove, snapshot create, apply, agent lifecycle |
| Handshake | Authenticate and negotiate protocol version | Requires a random per-session token and the current protocol version |
| Requests | Carry scoped context | Include workspace, session, and lane identifiers where needed |
| Responses | Success or structured error | OK responses carry typed payloads; errors carry code, message, and bounded details |
| Agent events | Push notifications from children | Output and exit frames carry no request ID |

```mermaid
classDiagram
    class BridgeProtocol {
        +BRIDGE_PROTOCOL_VERSION
        +BRIDGE_MAX_MESSAGE_BYTES
        +bridgeCommandSchema
        +bridgeRequestSchema
        +bridgeResponseSchema
    }

    class GitContracts {
        +gitCommitSchema
        +gitDiffPayloadSchema
        +gitDiffResultSchema
        +worktreeCreatePayloadSchema
        +worktreeListResultSchema
        +snapshotCreatePayloadSchema
        +applyPayloadSchema
        +applyResultSchema
    }

    class ErrorContracts {
        +errorCodeSchema
        +gitErrorCodeSchema
        +errorEnvelopeSchema
        +parseContract()
    }

    class IdentityContracts {
        +repositoryIdentitySchema
        +proposeRepositoryIdentity()
        +canonicalizeRemoteUrl()
    }

    BridgeProtocol --> GitContracts : "validates"
    BridgeProtocol --> ErrorContracts : "uses"
    GitContracts --> ErrorContracts : "shares types"
    IdentityContracts --> ErrorContracts : "produces canonical values"
```

**Diagram sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)

Key protocol constraints include:

- Frame size limit: 65,536 bytes per line.
- Maximum 16 workspaces per frame.
- Maximum 16 variables per agent environment, with total length capped at 16,384 characters.
- Agent output lines are limited to 32,768 characters.
- Launch environments are explicitly allowlisted; no inherited environment, no `GIT_*` variables, no loader injection variables.
- The approved command exists exactly once inside the approval object so the thing approved and the thing executed cannot diverge.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [bridge.ts:201-494](file://packages/contracts/src/bridge.ts#L201-L494)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### Bridge Server Lifecycle and Security
The bridge server owns the Unix socket, active connections, launched processes, and per-workspace managers for worktrees, snapshots, and applies.

Startup flow:

1. Parse command-line arguments for socket path, optional session directory, and workspace roots.
2. Validate and create a private session directory owned by the current user.
3. Ensure the socket path lives inside the real session directory.
4. Build the workspace registry from approved roots.
5. Generate a random 32-byte hex token.
6. Create the bridge server and bind the socket.
7. Write the session file containing socket path, token, protocol version, bridge version, process ID, and workspaces.
8. Print the session file path to stdout.

```mermaid
flowchart TD
    Start["Bridge main"] --> ParseArgs["Parse argv"]
    ParseArgs --> ValidateSessionDir["Validate session directory"]
    ValidateSessionDir --> ValidateSocketPath["Validate socket path is inside session directory"]
    ValidateSocketPath --> BuildWorkspaces["Build workspace registry"]
    BuildWorkspaces --> GenerateToken["Generate random token"]
    GenerateToken --> BindSocket["Bind Unix socket"]
    BindSocket --> WriteSessionFile["Write session.json with token and workspaces"]
    WriteSessionFile --> Ready["Serve requests"]
```

**Diagram sources**
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)
- [session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)

Security properties:

- The session directory is mode `0700`; the session file is mode `0600`.
- Symlinked session directories and symlinked socket parents are rejected.
- The socket must reside inside the real session directory after path resolution.
- Connections are unauthenticated until handshake succeeds.
- Token comparison uses constant-time comparison to reduce timing side channels.
- Startup errors that expose system paths are logged but not printed; operator-facing messages are sanitized.
- On shutdown, the server closes sockets, terminates processes, removes the session file, and removes the bound socket only if the current process bound it.

**Section sources**
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)

### Request Routing and Workspace Scoping
After handshake, every request is parsed against the bridge request schema. Handlers then validate their specific payload through the corresponding contract.

Important routing rules:

- Non-handshake requests require a successful handshake.
- Handshake failures with a malformed frame still attempt token inspection so wrong tokens fail as unauthorized.
- Each handler resolves its workspace by ID and creates or reuses a manager for that workspace.
- Process and agent launches resolve `cwd` relative to the workspace root and reject paths that escape the approved root.
- Agent output is relayed line-by-line; oversized lines cause the agent process to be stopped rather than silently truncated.

```mermaid
flowchart TD
    Frame["Receive NDJSON frame"] --> SizeCheck{"Frame within BRIDGE_MAX_MESSAGE_BYTES?"}
    SizeCheck -->|No| RefuseSize["Refuse invalid_request"]
    SizeCheck -->|Yes| ParseFrame["Parse JSON"]
    ParseFrame --> SchemaCheck{"Valid bridge request?"}
    SchemaCheck -->|No| CheckToken["Inspect handshake token"]
    CheckToken --> MalformedAuth{"Wrong token?"}
    MalformedAuth -->|Yes| RefuseUnauthorized["Refuse unauthorized"]
    MalformedAuth -->|No| RefuseInvalid["Refuse invalid_request"]
    SchemaCheck -->|Yes| AuthCheck{"Authenticated?"}
    AuthCheck -->|No| RequireHandshake["Refuse unauthorized"]
    AuthCheck -->|Yes| Route["Dispatch command"]
    Route --> Handler["Handler-specific validation and execution"]
```

**Diagram sources**
- [server.ts:201-420](file://apps/local-agent-bridge/src/server.ts#L201-L420)
- [bridge.ts:201-494](file://packages/contracts/src/bridge.ts#L201-L494)

**Section sources**
- [server.ts:201-420](file://apps/local-agent-bridge/src/server.ts#L201-L420)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)

### Git Operations Through the Bridge
The bridge does not implement Git itself. It spawns `git` directly with an argument array, disables the shell, suppresses terminal prompts, and captures standard output and standard error.

Supported Git-oriented commands:

| Command | Input scope | Local effect | Network effect |
|---|---|---|---|
| `git.status` | Workspace | Reads HEAD and branch | None |
| `git.identity` | Workspace | Proposes repository identity from remotes and HEAD | None |
| `git.diff` | Workspace, session, lane, base commit, optional head commit | Computes changed paths and stats | None |
| `git.worktree.create` | Workspace, session, lane, base commit | Creates managed worktree and branch | None |
| `git.worktree.list` | Workspace | Lists managed worktrees | None |
| `git.worktree.remove` | Workspace, session, lane | Removes managed worktree | None |
| `git.snapshot.create` | Workspace, session, lane, snapshot id, base commit, author/device, idempotency key | Commits lane worktree to local ref | None |
| `git.apply` | Workspace, session, source lane, target lane, base commit, snapshot commit | Merges snapshot into target worktree | None |

```mermaid
flowchart TD
    Client["Extension client"] --> Bridge["Bridge server"]
    Bridge --> GitRunner["spawn('git', args, {shell:false})"]
    GitRunner --> GitCLI["Local git CLI"]
    GitCLI --> Repo["Local repository objects"]
    GitCLI --> Worktree["Managed worktree path"]
    GitCLI --> Index["Git index"]
```

**Diagram sources**
- [commands/git.ts:1-120](file://apps/local-agent-bridge/src/commands/git.ts#L1-L120)
- [commands/worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)

**Section sources**
- [commands/git.ts:1-232](file://apps/local-agent-bridge/src/commands/git.ts#L1-L232)
- [commands/worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

### Repository Synchronization Model
CodeHaven does not synchronize arbitrary branches across users through the platform. Instead, it uses:

- **Local checkout state**: `git.status` reports the checked-out branch and HEAD.
- **Repository identity proposal**: The bridge reads remote URLs and HEAD locally, canonicalizes remote URLs, removes credentials, and proposes a repository identity for human confirmation.
- **Managed lane branches**: Each lane has a managed branch under `codehaven/<sessionId>/<laneId>`.
- **Managed worktrees**: Lane edits live in `.git/codehaven/worktrees/<sessionId>/<laneId>`.
- **Local snapshot refs**: Published changes become immutable commits under `refs/cosession/<sessionId>/<laneId>/<snapshotId>`.
- **Remote push/pull**: The extension and platform design direct Git traffic to the user-selected Git host; the platform never holds source blobs.

```mermaid
stateDiagram-v2
    [*] --> NoRepository
    NoRepository --> HasCheckout : "open repository"
    HasCheckout --> DetachedHead : "HEAD not on branch"
    HasCheckout --> NoRemote : "no usable remote"
    HasRemote --> MultipleRemotes : "more than one distinct remote"
    HasRemote --> Ready : "one remote or origin chosen"
    MultipleRemotes --> Ready : "user confirms identity"
    Ready --> ManagedBranch : "lane worktree created"
    ManagedBranch --> Edited : "agent or user edits"
    Edited --> SnapshotLocal : "snapshot created"
    SnapshotLocal --> SnapshotPublished : "metadata recorded by platform"
    SnapshotPublished --> Applied : "apply into another lane"
    Applied --> Resolved : "conflicts resolved locally"
```

**Diagram sources**
- [repository.ts:201-401](file://packages/contracts/src/repository.ts#L201-L401)
- [commands/worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [commands/snapshot.ts:120-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L120-L200)
- [commands/apply.ts:120-200](file://apps/local-agent-bridge/src/commands/apply.ts#L120-L200)

**Section sources**
- [repository.ts:1-401](file://packages/contracts/src/repository.ts#L1-L401)
- [commands/worktree.ts:120-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L120-L200)
- [commands/snapshot.ts:120-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L120-L200)

### Review Workflow: From Change Proposal to Approval
The review workflow is split between local Git operations and platform metadata:

1. **Change proposal**: An agent or user edits a lane’s managed worktree.
2. **Snapshot creation**: The bridge commits the lane worktree to a local snapshot ref and returns metadata including commit SHA, tree SHA, ref, author, device, timestamp, and idempotency key.
3. **Publishing**: The desktop sends snapshot metadata to the platform. The platform records it and exposes it to peers.
4. **Review**: A peer fetches the snapshot ref directly from the Git host and reviews it locally.
5. **Application**: The peer calls `git.apply` to merge the snapshot into another lane’s worktree. The merge runs without committing, leaving conflicts staged for human resolution.
6. **Conflict resolution**: If the merge produces conflicts, the bridge returns conflicted paths. The user resolves them in the target worktree.
7. **Completion**: Once clean, the reviewer continues normal lane work.

```mermaid
sequenceDiagram
    participant Author as "Author Lane"
    participant Bridge as "Local Bridge"
    participant Platform as "Platform Metadata"
    participant Peer as "Peer Desktop"
    participant Target as "Target Lane"

    Author->>Bridge: "git.snapshot.create"
    Bridge-->>Author: "local snapshot metadata"
    Author->>Platform: "publish snapshot metadata"
    Platform-->>Peer: "snapshot list"
    Peer->>Peer: "fetch ref from Git host"
    Peer->>Bridge: "git.apply"
    Bridge->>Target: "merge --no-commit"
    alt Clean merge
        Bridge-->>Peer: "ok"
    else Conflicts
        Bridge-->>Peer: "conflicted paths"
        Peer->>Target: "resolve conflicts locally"
    end
```

**Diagram sources**
- [commands/snapshot.ts:120-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L120-L200)
- [commands/apply.ts:120-200](file://apps/local-agent-bridge/src/commands/apply.ts#L120-L200)
- [git.ts:201-367](file://packages/contracts/src/git.ts#L201-L367)
- [data-flow.md:91-134](file://docs/architecture/data-flow.md#L91-L134)

**Section sources**
- [commands/snapshot.ts:120-286](file://apps/local-agent-bridge/src/commands/snapshot.ts#L120-L286)
- [commands/apply.ts:120-228](file://apps/local-agent-bridge/src/commands/apply.ts#L120-L228)
- [git.ts:201-367](file://packages/contracts/src/git.ts#L201-L367)

### REST API for Git Operations
The repository README states that the backend provides routes and persistence, while the local agent bridge handles local IPC over a Unix socket. Within this working tree, the Git-related contracts and bridge implementation are present, but the platform monolith, PostgreSQL schema, realtime channels, and Git host adapter are marked as design artifacts.

Therefore, the documented Git collaboration surface consists of:

- **Local IPC endpoints** implemented in the bridge server and contracts.
- **REST API boundaries** described in the architecture data-flow document, but not yet implemented in the repository.
- **Direct Git host access** performed by the desktop extension and local Git process, outside the platform.

The most relevant REST API boundary statements are:

- The platform receives metadata only.
- Source code moves directly between desktop and Git host.
- Transcripts, prompts, shell output, and credentials never reach the platform.
- Snapshot publishing records metadata in the platform.
- Peer review and apply occur on the desktop, with the peer fetching refs from the Git host.

**Section sources**
- [README.md:45-70](file://README.md#L45-L70)
- [data-flow.md:91-134](file://docs/architecture/data-flow.md#L91-L134)

### Bridge IPC Protocol for Local Git Commands
The bridge IPC protocol exposes these Git-related commands:

| Command | Payload fields | Result fields | Notes |
|---|---|---|---|
| `git.status` | `workspaceId` | `workspaceId`, `repositoryRoot`, `branch`, `head` | Returns null when HEAD is detached or unborn |
| `git.identity` | `workspaceId` | `workspaceId`, `identity` | Proposes repository identity; credentials removed from URLs |
| `git.diff` | `workspaceId`, `sessionId`, `laneId`, `baseCommit`, optional `headCommit` | `changedPaths`, `fileCount`, `insertions`, `deletions`, `binaryFiles`, `resultCode` | Never returns patch text |
| `git.worktree.create` | `workspaceId`, `sessionId`, `laneId`, `label`, `baseCommit` | `metadata`, `path`, `resultCode` | Creates managed worktree and branch |
| `git.worktree.list` | `workspaceId` | `worktrees` | Filters to managed worktrees |
| `git.worktree.remove` | `workspaceId`, `sessionId`, `laneId` | `resultCode` | Fails if worktree is dirty |
| `git.snapshot.create` | `workspaceId`, `sessionId`, `laneId`, `snapshotId`, `baseCommit`, `authorId`, `deviceId`, `idempotencyKey` | `metadata`, `resultCode` | Creates immutable local ref |
| `git.apply` | `workspaceId`, `sessionId`, `sourceLaneId`, `targetLaneId`, `baseCommit`, `snapshotCommit` | `conflictedPaths`, `resultCode` | Uses `merge --no-commit` |

**Section sources**
- [bridge.ts:201-494](file://packages/contracts/src/bridge.ts#L201-L494)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)
- [git.ts:201-367](file://packages/contracts/src/git.ts#L201-L367)

### Security Model
The security model centers on keeping source code and secrets local while exposing only minimal, validated metadata.

| Threat | Control |
|---|---|
| Source code sent to backend | Invariant: only metadata travels to the platform |
| Credentials leaked through remotes | Remote URLs are canonicalized; userinfo is stripped; only canonical forms are accepted on the wire |
| Arbitrary process execution | Launch approvals name executable, arguments, and cwd exactly once; cwd is resolved and contained in an approved workspace |
| Environment leakage | Agent environments are allowlisted; no inherited environment |
| Path traversal | Workspace roots, managed worktree paths, and repository-relative paths are strictly validated |
| Untrusted workspace connecting to bridge | Extension refuses to connect unless the workspace is trusted |
| Stale or malicious session file | Session file is read, parsed, and validated against the bridge session schema |
| Oversized or malformed IPC frames | Frame length, schema, and error envelope sizes are bounded |
| Timing-based token attacks | Token comparison uses constant-time equality |

```mermaid
flowchart TD
    TrustBoundary["Trust boundary"] --> Local["Local filesystem, Git, agent processes"]
    TrustBoundary --> IPC["Unix socket IPC"]
    TrustBoundary --> Metadata["Platform metadata only"]
    Local --> Source["Source code stays local"]
    IPC --> Validation["Zod schemas, workspace scoping, approved command"]
    Metadata --> Identities["Canonical repository identity"]
```

**Diagram sources**
- [data-flow.md:91-134](file://docs/architecture/data-flow.md#L91-L134)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [data-flow.md:91-134](file://docs/architecture/data-flow.md#L91-L134)
- [repository.ts:1-200](file://packages/contracts/src/repository.ts#L1-L200)
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

### VS Code Extension Integration
The VS Code extension manages the bridge connection lifecycle, trust policy, and IPC client methods.

The bridge manager maintains a simple state machine:

| State | Meaning |
|---|---|
| `idle` | Bridge is not connected |
| `connecting` | Connection attempt in progress |
| `connected` | Bridge handshake succeeded |
| `failed` | Connection failed |
| `refused` | Workspace is not trusted |

The extension client wraps the Unix socket and provides typed methods for workspace listing, process launch, Git status, Git identity, Git diff, worktree management, snapshot creation, snapshot application, agent lifecycle, and agent event subscription.

```mermaid
flowchart TD
    ExtensionInit["Extension activation"] --> ReadSession["Read bridge session file"]
    ReadSession --> TrustCheck{"Workspace trusted?"}
    TrustCheck -->|No| Refused["Show refused state"]
    TrustCheck -->|Yes| Connect["Connect to Unix socket"]
    Connect --> Handshake["Send handshake"]
    Handshake --> Status{"Connection success?"}
    Status -->|No| Failed["Show failed state"]
    Status -->|Yes| Connected["Connected"]
```

**Diagram sources**
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

**Section sources**
- [bridge-manager.ts:1-139](file://apps/desktop-extension/src/shell/bridge-manager.ts#L1-L139)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

## Dependency Analysis
The bridge depends on contracts for all cross-process shapes, on Node’s process spawning for Git and agent execution, and on filesystem helpers for session isolation.

```mermaid
graph LR
    Contracts["@codehaven/contracts"] --> BridgeServer["Bridge server"]
    Contracts --> GitCommands["Git command modules"]
    Contracts --> ExtensionClient["Extension IPC client"]
    BridgeServer --> WorkspaceRegistry["Workspace registry"]
    BridgeServer --> RecoveryJournal["Recovery journal"]
    BridgeServer --> GitStatus["git.ts"]
    BridgeServer --> Worktree["worktree.ts"]
    BridgeServer --> Snapshot["snapshot.ts"]
    BridgeServer --> Apply["apply.ts"]
    GitStatus --> GitCLI["git CLI"]
    Worktree --> GitCLI
    Snapshot --> GitCLI
    Apply --> GitCLI
```

**Diagram sources**
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [commands/git.ts:1-120](file://apps/local-agent-bridge/src/commands/git.ts#L1-L120)
- [commands/worktree.ts:1-120](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L120)
- [commands/snapshot.ts:1-120](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L120)
- [commands/apply.ts:1-120](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L120)
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)

Coupling analysis:

- The bridge server imports command modules but not vice versa, keeping command logic reusable and testable.
- The `git.ts` module exports `GitDiffError` separately to avoid a circular import with `worktree.ts`.
- Managers share a common `GitRunner` abstraction, allowing tests to replace actual Git calls.
- The recovery journal is used by worktree, snapshot, and apply managers to persist partial operations.
- Contracts are the single authority for wire shapes, reducing drift between bridge and extension.

Potential risks:

- Heavy reliance on exact `git` output parsing makes the bridge sensitive to Git version differences.
- Path normalization and Windows drive handling appear in multiple modules; consistency checks should be maintained.
- The recovery journal is local-only and relies on filesystem atomicity via rename.

**Section sources**
- [commands/git.ts:120-232](file://apps/local-agent-bridge/src/commands/git.ts#L120-L232)
- [commands/worktree.ts:200-494](file://apps/local-agent-bridge/src/commands/worktree.ts#L200-L494)
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)

## Performance Considerations
For large repositories, the implementation already avoids several expensive operations:

- **No source transfer to the platform**: Only metadata crosses the network boundary.
- **No shell execution**: Git is spawned with an argument array, avoiding shell parsing overhead.
- **No patch text in diffs**: `git diff --name-only` and `--numstat` provide counts and paths, not unified diffs.
- **No packfile uploads**: Repository identity reads configuration and HEAD without reading packfiles.
- **Bounded frames**: Message size, workspace count, variable count, and environment size are capped.
- **Per-workspace managers**: Managers are cached per workspace, avoiding repeated setup.
- **Managed worktrees**: Lane worktrees share the repository object database instead of duplicating full clones.

Optimization opportunities:

- Batch multiple small Git queries where possible, though care is needed because some commands depend on intermediate state.
- Avoid unnecessary `git status` scans by caching recent worktree state where safe.
- Use Git’s porcelain output carefully; parsing stability matters more than speed in safety-critical paths.
- For very large repositories, prefer commit-to-commit diffs when the head commit is known, since they do not require a worktree.
- Limit snapshot pagination and list limits to prevent excessive JSON payloads.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Bridge Will Not Start
Common causes:

- Another bridge is already listening on the socket path.
- The session directory is a symlink, not a directory, or is owned by another user.
- The socket path is not inside the real session directory.
- A workspace root does not exist or is not a directory.
- Too many workspace roots were provided.

Actions:

- Kill stale bridge processes and remove leftover socket files.
- Ensure the session directory is owned by the current user and is not a symlink.
- Verify the socket path resolves inside the session directory.
- Validate workspace roots exist and are directories.
- Reduce the number of workspace roots to fit the frame budget.

**Section sources**
- [main.ts:1-200](file://apps/local-agent-bridge/src/main.ts#L1-L200)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)

### Handshake Fails
Likely causes:

- Wrong session token.
- Protocol version mismatch.
- Missing or unreadable session file.
- Socket connection timeout.

Actions:

- Restart the bridge to generate a fresh session file.
- Confirm the extension reads the correct session file path.
- Check that the bridge process is running and the socket exists.
- Inspect logs for `unauthorized`, `unsupported`, or internal connection errors.

**Section sources**
- [server.ts:201-420](file://apps/local-agent-bridge/src/server.ts#L201-L420)
- [client.ts:1-200](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L200)

### Git Operation Reports Conflict
Bridge-level conflict codes map to user actions:

| Git error code | Meaning | Resolution |
|---|---|---|
| `git_dirty` | Repository or worktree has uncommitted changes | Commit, stash, or discard changes |
| `git_stale` | Base commit moved past expected position | Refresh lane state and retry with the new base |
| `git_missing` | Git object not found | Fetch or recover the missing object |
| `git_unsafe` | Managed path, branch, or reference is unsafe | Re-create the managed worktree or ref |
| `git_recovery_required` | Partial operation left inconsistent state | Follow the recovery journal |

**Section sources**
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)

### Apply Leaves Lane Conflicted
A conflicted apply is not a failure in the protocol sense; it means the merge produced unresolved entries. The bridge returns the conflicted paths.

Resolution steps:

1. Open the target lane’s managed worktree.
2. Resolve conflicts in the listed files.
3. Stage resolved files.
4. Do not commit automatically; the apply intentionally does not commit.
5. Retry downstream operations only after the worktree is clean.

**Section sources**
- [commands/apply.ts:120-228](file://apps/local-agent-bridge/src/commands/apply.ts#L120-L228)
- [git.ts:201-367](file://packages/contracts/src/git.ts#L201-L367)

### Recovery Journal Indicates Recovery Required
The recovery journal records partial worktree creation, removal, snapshot verification, or apply merges that could not finalize cleanly.

Resolution steps:

1. List recovery journal records.
2. Inspect the affected lane branch and managed worktree path.
3. Determine whether the worktree was partially created or removed.
4. Restore or remove the managed worktree consistently.
5. Remove the journal record only after the state is coherent.

**Section sources**
- [git-recovery-journal.ts:1-105](file://apps/local-agent-bridge/src/git-recovery-journal.ts#L1-L105)
- [commands/worktree.ts:200-494](file://apps/local-agent-bridge/src/commands/worktree.ts#L200-L494)
- [commands/snapshot.ts:201-286](file://apps/local-agent-bridge/src/commands/snapshot.ts#L201-L286)
- [commands/apply.ts:120-228](file://apps/local-agent-bridge/src/commands/apply.ts#L120-L228)

## Conclusion
CodeHaven’s Git collaboration system is designed around a clear trust boundary: the local bridge controls filesystem and Git access, the desktop extension coordinates user interactions, and the platform stores only coordination metadata. The bridge’s Unix socket IPC enforces protocol versioning, token authentication, strict schema validation, workspace-scoped paths, and an allowlisted process environment.

Repository synchronization is anchored in local Git: managed branches, managed worktrees, immutable local snapshot refs, and direct desktop-to-host Git traffic. The review workflow separates publication from application, ensuring that a snapshot is first recorded as metadata and then merged locally by a reviewer, with conflicts exposed as actionable paths rather than hidden failures.

For production use, operators should monitor bridge startup failures, handshake mismatches, recovery journal entries, and stale-base conditions. For large repositories, the existing design avoids uploading source, avoids shell invocation, bounds IPC payloads, and prefers lightweight Git queries. The remaining platform-side services and Git host integration remain design targets in this repository, with the local bridge and contracts forming the concrete foundation.

[No sources needed since this section summarizes without analyzing specific files]