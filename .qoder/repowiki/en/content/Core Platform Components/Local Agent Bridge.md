# Local Agent Bridge

<cite>
**Referenced Files in This Document**
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [endpoint.ts](file://apps/local-agent-bridge/src/endpoint.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [process-registry.ts](file://apps/local-agent-bridge/src/process-registry.ts)
- [agent-process.ts](file://apps/local-agent-bridge/src/agent-process.ts)
- [workspace.ts](file://apps/local-agent-bridge/src/workspace.ts)
- [auth.ts](file://apps/local-agent-bridge/src/auth.ts)
- [git.ts](file://apps/local-agent-bridge/src/commands/git.ts)
- [worktree.ts](file://apps/local-agent-bridge/src/commands/worktree.ts)
- [snapshot.ts](file://apps/local-agent-bridge/src/commands/snapshot.ts)
- [apply.ts](file://apps/local-agent-bridge/src/commands/apply.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [endpoint.test.ts](file://apps/local-agent-bridge/test/endpoint.test.ts)
- [main-endpoint.test.ts](file://apps/local-agent-bridge/test/main-endpoint.test.ts)
</cite>

## Update Summary
**Changes Made**
- Added the new `endpoint.ts` module to the referenced files and core architecture.
- Updated the project structure, startup flow, and socket lifecycle sections to document Windows named-pipe support.
- Added a dedicated endpoint addressing section explaining `bridgeEndpoint`, `isNamedPipe`, and three-state address probing.
- Revised startup security, cleanup, and test references so they reflect that all bridge suites now use `bridgeEndpoint` instead of hand-joined socket names.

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
The local agent bridge is a small, security-focused Node.js process that sits between the VS Code extension and user-installed local agent processes. It exposes a Unix domain socket IPC protocol on POSIX systems and a Windows named pipe on Windows: the extension connects to a session-scoped address, performs an authenticated handshake, and then sends NDJSON frames describing operations such as listing workspaces, launching background or interactive agents, inspecting Git state, managing lane worktrees, creating snapshots, and applying snapshot changes. The bridge never lets source code leave the machine; it only runs local commands inside explicitly approved workspaces and returns structured results or errors.

Its primary responsibilities are:
- Computing a platform-specific endpoint, binding a private per-user address, and writing a session file containing the connection token.
- Validating every incoming frame against shared Zod schemas.
- Enforcing workspace allowlists, cwd containment, and environment allowlists.
- Spawning, monitoring, and terminating agent processes.
- Delegating Git operations to local `git` through managers with strict safety checks.
- Returning typed responses or error envelopes, including asynchronous agent events.

## Project Structure
The bridge package is organized by responsibility rather than by layer:
- Entry point and startup validation live in the application entry file.
- Address construction and reachability probing live in a dedicated endpoint module.
- The server owns the socket, authentication, request dispatch, and lifecycle cleanup.
- Process management is separated into a registry and an agent-port adapter.
- Workspace allowlisting is its own module.
- Git-related operations are split into command modules for status/identity, worktrees, snapshots, and apply.
- Wire contracts live in the shared contracts package.

```mermaid
graph TB
  Client["VS Code Extension"] --> Endpoint["Platform-Specific Endpoint"]
  Endpoint --> Socket["Unix Domain Socket or Named Pipe"]
  Socket --> Server["Bridge Server"]
  Server --> Auth["Token Authentication"]
  Server --> Workspaces["Workspace Registry"]
  Server --> ProcessRegistry["Process Registry"]
  Server --> GitCommands["Git Command Modules"]
  ProcessRegistry --> ChildProcesses["Local Agent Processes"]
  GitCommands --> GitBinary["Local git"]
```

**Diagram sources**
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)

**Section sources**
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Core Components

### Bridge Protocol Contracts
The wire protocol is defined centrally in the contracts package. Key constants include:
- Protocol version: one agreed-upon value used during handshake.
- Maximum frame size: one line on the socket cannot exceed this limit.
- Maximum number of workspaces per frame.
- Maximum workspace root length.

The request schema is a discriminated union over explicit command strings. Responses are either successful payloads or error envelopes, never both.

| Category | Command | Purpose | Request Payload | Response or Event |
|---|---|---|---|---|
| Lifecycle | `handshake` | Authenticate and discover supported protocol/version and workspaces | Token, protocol version, client version | Bridge version, supported protocol version, workspace list |
| Discovery | `workspace.list` | List approved workspaces | Empty payload | Workspace list |
| Background process | `process.launch` | Start a non-interactive child process | Workspace ID, allowed environment, approval | Process ID, PID, start time |
| Background process | `process.stop` | Stop a tracked background process | Process ID | Exit code and signal |
| Git inspection | `git.status` | Read branch and HEAD for an approved workspace | Workspace ID | Repository root, branch, head |
| Git identity | `git.identity` | Read repository identity without exposing credentials | Workspace ID | Canonical remote URLs, branch, head |
| Git diff | `git.diff` | Describe lane changes without returning patch text | Workspace ID, session, lane, base commit, optional head commit | Changed paths, counts, result code |
| Worktree | `git.worktree.create` | Create a managed lane worktree | Workspace ID, session, lane, label, base commit | Metadata and path |
| Worktree | `git.worktree.list` | List managed lane worktrees | Workspace ID | Worktree entries |
| Worktree | `git.worktree.remove` | Remove a managed lane worktree | Workspace ID, session, lane | Result |
| Snapshot | `git.snapshot.create` | Commit lane worktree to an immutable local ref | Workspace ID, session, lane, snapshot ID, base commit | Ref, commit, tree, timestamp |
| Apply | `git.apply` | Merge a snapshot into another lane’s worktree | Workspace ID, session, source lane, target lane, base commit, snapshot commit | Success or conflicted paths |
| Interactive agent | `agent.launch` | Start an interactive agent with line-oriented stdin/stdout | Same as process launch | Agent ID, PID, start time |
| Interactive agent | `agent.write` | Write one line to an agent’s stdin | Agent ID, line | Empty success |
| Interactive agent | `agent.endInput` | Close the agent’s stdin | Agent ID | Empty success |
| Interactive agent | `agent.stop` | Stop an interactive agent | Agent ID | Exit code and signal |
| Agent events | None | Pushed asynchronously by the bridge | N/A | `agent.stdout` and `agent.exit` events |

Important contract constraints include:
- A launch approval contains exactly one executable, argument array, and working directory.
- Environment variables are names-only allowlisted values with caps on count and total length.
- Interactive agent lines have a maximum length shorter than the frame limit so they can be delivered reliably.
- Workspace IDs are assigned by the bridge, not supplied by the caller.
- Remote URLs in repository identity are canonicalized before validation.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [bridge.ts:200-494](file://packages/contracts/src/bridge.ts#L200-L494)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)

### Platform Endpoint Addressing
**Updated** All bridge suites and startup logic now go through the centralized `bridgeEndpoint` function rather than hand-joining socket names. The endpoint module defines one rule for how the bridge is reached:

- On POSIX, the endpoint is a Unix domain socket file named `bridge.sock` beside the session directory.
- On Windows, the endpoint is a named pipe under the `\\.\pipe\` prefix. Its name is `codehaven-` followed by the first 32 hex characters of an SHA-256 hash of the session directory’s real path.
- The helper `isNamedPipe` detects whether an endpoint string represents a Windows named pipe.
- `probeBridgeAddress` performs a bounded TCP connect to classify an address as answered, refused, or silent.

This design preserves the POSIX guarantee that one directory holds one socket while adding equivalent collision avoidance on Windows: two bridges on the same session directory derive the same stable pipe name, so the second bridge finds the address taken and refuses to start.

```mermaid
flowchart TD
  SessionDir["Session Directory"] --> Rule{"Platform?"}
  Rule -->|POSIX| SocketFile["bridge.sock beside session directory"]
  Rule -->|Windows| Hash["SHA-256(realpath(sessionDirectory))"]
  Hash --> PipeName["\\\\.\\pipe\\codehaven-<first 32 hex chars>"]
  SocketFile --> Endpoint["bridgeEndpoint()"]
  PipeName --> Endpoint
  Endpoint --> Probe["probeBridgeAddress()"]
  Probe --> Answered["answered"]
  Probe --> Refused["refused"]
  Probe --> Silent["silent"]
```

**Diagram sources**
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [endpoint.test.ts:1-88](file://apps/local-agent-bridge/test/endpoint.test.ts#L1-L88)

**Section sources**
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [endpoint.test.ts:1-88](file://apps/local-agent-bridge/test/endpoint.test.ts#L1-L88)

### Startup, Session Directory, and Socket Security
**Updated** The entry point validates CLI arguments directly from the argument array; no shell parsing occurs. It then:
1. Chooses a default per-user session directory under the system temporary directory.
2. Rejects symbolic links, non-directories, and directories owned by another user.
3. Creates and locks down the session directory with restrictive permissions.
4. Computes the endpoint through `bridgeEndpoint` when no explicit `--socket` is provided.
5. Accepts an explicit `--socket` only if it is already a named pipe or resolves inside the session directory.
6. Requires the socket path to resolve inside the real session directory on POSIX; named pipes bypass filesystem containment because their name is derived from the session directory hash.
7. Validates workspace roots exist, are directories, fit within frame limits, and do not exceed the maximum workspace count.
8. Generates a random session token and writes a session file containing the socket path, token, protocol version, bridge version, process ID, and workspaces.
9. Starts the bridge server and installs shutdown handling that closes the server, removes the session file, and terminates all tracked processes.

This design ensures:
- Only the current user can access the socket and session token.
- A symlink cannot redirect the socket outside the private directory on POSIX.
- A stale socket from a crashed bridge is detected by attempting a TCP connect before starting.
- A second bridge instance refuses instead of silently taking over a live socket.
- Windows named pipes are treated consistently with POSIX sockets for ownership and collision checks.

**Section sources**
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)

### Socket Server and Request Pipeline
The bridge server listens on the validated socket path and processes each incoming connection as an ordered queue of NDJSON frames. For every frame it:
1. Checks the byte length against the maximum message size.
2. Parses JSON.
3. Extracts a safe request ID.
4. Validates the full frame against the discriminated request schema.
5. Rejects unauthenticated requests except `handshake`.
6. Dispatches the command to the appropriate handler.
7. Wraps successful results through the shared contract parser.
8. Converts known Git operation errors into structured error envelopes.
9. Logs refused or failed requests with safe error classes and codes.

Authentication uses constant-time comparison of the presented token against the generated token. Handshake additionally rejects unsupported protocol versions. After a successful handshake, the connection becomes authenticated.

```mermaid
sequenceDiagram
    participant Client as "VS Code Extension"
    participant Endpoint as "Platform Endpoint"
    participant Socket as "Socket or Pipe"
    participant Server as "Bridge Server"
    participant Auth as "Auth Module"
    participant Handler as "Command Handler"

    Client->>Endpoint: "resolve bridgeEndpoint(sessionDirectory)"
    Endpoint-->>Client: "socket path or pipe name"
    Client->>Socket: "handshake frame"
    Socket->>Server: "frame data"
    Server->>Server: "validate frame size and JSON"
    Server->>Auth: "compare tokens"
    Auth-->>Server: "match result"
    Server->>Server: "check protocol version"
    Server->>Handler: "dispatch handshake"
    Handler-->>Client: "ok response with workspaces"
    Client->>Socket: "authorized command frame"
    Socket->>Server: "frame data"
    Server->>Server: "authenticate connection"
    Server->>Handler: "dispatch command"
    Handler-->>Client: "ok or error response"
```

**Diagram sources**
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)

**Section sources**
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [server.ts:632-886](file://apps/local-agent-bridge/src/server.ts#L632-L886)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)

### Workspace Allowlist and CWD Containment
The workspace registry converts CLI-provided workspace roots into internal workspace entries with generated IDs. During construction it validates:
- At least one root exists.
- The number of roots fits the frame limit.
- Each resolved root is a directory.
- Root lengths fit the wire limit.

For launches and Git operations, the registry resolves a candidate working directory relative to the workspace root and rejects any path that escapes via absolute paths or parent traversal. This containment rule applies before the command is launched, ensuring the approved executable cannot use a crafted cwd to escape its workspace.

```mermaid
flowchart TD
  Start["Resolve candidate cwd"] --> Relative["Resolve against workspace root"]
  Relative --> EscapeCheck{"Path escapes root?"}
  EscapeCheck -->|Yes| Reject["Reject as invalid_request"]
  EscapeCheck -->|No| ReturnCwd["Return absolute cwd"]
```

**Diagram sources**
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)

**Section sources**
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)

### Process Lifecycle Management
The process registry is the single owner of child processes. It supports two modes:
- Background launch: stdout and stderr are ignored; the process is tracked until exit.
- Interactive launch: stdin is piped for line-oriented input, stdout is exposed as an async iterable, and stderr is consumed.

Key behaviors:
- Spawn always passes `shell: false`, so arguments are never interpreted as commands.
- The child receives exactly the declared environment, never the bridge’s inherited environment.
- Spawn failures are reported through `waitForSpawn`, allowing a launch request to refuse a process that never started.
- Stop sends SIGTERM first and falls back to SIGKILL after a grace period.
- Termination records the final exit code and signal.
- All tracked processes are terminated when the server closes.

```mermaid
classDiagram
  class ProcessRegistry {
    +launch(input) LaunchedProcess
    +launchInteractive(input) InteractiveProcess
    +waitForSpawn(processId) Promise<void>
    +has(processId) boolean
    +stop(processId, timeoutMs) StoppedProcess
    +terminateAll() Promise<void>
  }

  class LaunchedProcess {
    +string processId
    +number pid
    +string startedAt
  }

  class InteractiveProcess {
    +AsyncIterable~string~ stdout
    +writeLine(line) Promise<void>
    +endInput() Promise<void>
    +wait() Promise~StoppedProcess~
    +stop() Promise~StoppedProcess~
  }

  class StoppedProcess {
    +string processId
    +number|null exitCode
    +string|null signal
  }

  class AgentProcessPort {
    +launch(input) Promise~AgentProcess~
  }

  ProcessRegistry --> LaunchedProcess : "returns"
  ProcessRegistry --> InteractiveProcess : "returns"
  ProcessRegistry --> StoppedProcess : "returns"
  AgentProcessPort --> ProcessRegistry : "uses"
```

**Diagram sources**
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [process-registry.ts:200-277](file://apps/local-agent-bridge/src/process-registry.ts#L200-L277)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)

**Section sources**
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [process-registry.ts:200-277](file://apps/local-agent-bridge/src/process-registry.ts#L200-L277)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)

### Interactive Agent Communication Pattern
An interactive agent is launched like a normal process but with line-oriented stdio. The bridge:
1. Validates the same approval contract as a background process.
2. Resolves and realpath-checks the cwd against the approved workspace.
3. Spawns the process through the registry.
4. Waits for spawn confirmation before responding.
5. Records the agent connection so output and exit events can be pushed to the correct socket.
6. Buffers stdout chunks, splits by newline, enforces the maximum line length, and pushes `agent.stdout` events.
7. Pushes `agent.exit` when the child exits.
8. Stops the agent when the client socket closes to prevent orphaned agents.

```mermaid
sequenceDiagram
    participant Client as "VS Code Extension"
    participant Server as "Bridge Server"
    participant Registry as "Process Registry"
    participant Agent as "Interactive Agent Process"

    Client->>Server: "agent.launch"
    Server->>Server: "validate approval and cwd"
    Server->>Registry: "launchInteractive"
    Registry-->>Server: "launched process"
    Server->>Registry: "waitForSpawn"
    Registry-->>Server: "spawn confirmed"
    Server-->>Client: "agentLaunchResult"
    Agent-->>Server: "stdout lines"
    Server-->>Client: "agent.stdout event"
    Client->>Server: "agent.write / agent.endInput / agent.stop"
    Agent-->>Server: "exit"
    Server-->>Client: "agent.exit event"
```

**Diagram sources**
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)

**Section sources**
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)

### Git Operation Delegation and Safety Boundaries
Git operations are delegated to local `git` processes spawned without a shell. The bridge distinguishes read-only metadata, controlled worktree management, immutable snapshots, and merge-based apply operations.

| Operation | Manager | Safety Boundary | Output Policy |
|---|---|---|---|
| `git.status` | Direct function | Runs only inside the approved workspace root | Branch and commit object IDs |
| `git.identity` | Direct function | Reads config and rev-parse only; canonicalizes remotes | No credential-bearing remote URL leaves the process |
| `git.diff` | Worktree manager | Uses lane worktree lookup and commit targets | Changed paths and counts, never patch text |
| `git.worktree.*` | Worktree manager | Managed paths, labels, branches, and refs are validated | Local paths are constrained and normalized |
| `git.snapshot.create` | Snapshot manager | Requires ancestor relationship, prevents empty snapshots, uses fixed identity | Immutable local ref, commit, tree, timestamp |
| `git.apply` | Apply manager | Ancestry checks, clean target check, merge without committing | Success or conflicted paths left for manual resolution |

The Git runner disables terminal prompts and sets a minimal environment. Path containment is enforced using resolved paths and parent-traversal checks. Commits use fixed author identity and skip hooks because workspace hooks are arbitrary executable code.

```mermaid
flowchart TD
  Input["Lane diff input"] --> Target{"Head commit present?"}
  Target -->|No| WorktreeTarget["Run diff against lane worktree"]
  Target -->|Yes| CommitTarget["Run diff against repository root and commits"]
  WorktreeTarget --> ObjectCheck["Validate base commit object"]
  CommitTarget --> ObjectCheck
  ObjectCheck --> Names["Read changed paths"]
  Names --> Counts["Count files, insertions, deletions, binaries"]
  Counts --> Result["Return structured diff result"]
```

**Diagram sources**
- [git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)

**Section sources**
- [git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)
- [snapshot.ts:1-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L200)
- [apply.ts:1-200](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L200)
- [git.ts:1-200](file://packages/contracts/src/git.ts#L1-L200)

### Environment Allowlist and Sandbox Semantics
The bridge does not sandbox child processes through OS-level containers. Instead, it uses a defense-in-depth approach:
- The child process is spawned with `shell: false`.
- Arguments are passed as arrays, never parsed by a shell.
- The environment is taken entirely from the caller-supplied allowlisted variables; nothing is inherited from the bridge process.
- Variable names must appear in the explicit allowlist.
- The number of variables and total encoded length are capped.
- Sensitive variables such as API keys, preload libraries, and `GIT_*` variables are excluded.
- Launch approvals name the executable, arguments, and cwd once, preventing drift between what a user approves and what the bridge runs.
- CWD resolution is performed against the approved workspace and validated through real filesystem paths.

This model confines execution to approved commands inside approved directories, but it is not a complete OS sandbox. Operators should treat the bridge as a trusted boundary that restricts scope, not as an isolated container.

**Section sources**
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)

## Architecture Overview
The bridge separates concerns clearly:

```mermaid
graph TB
  subgraph "Extension Side"
    Ext["VS Code Extension"]
  end

  subgraph "Bridge Process"
    Main["Startup and Session Management"]
    Endpoint["Endpoint Addressing"]
    Server["NDJSON Server"]
    Auth["Constant-Time Token Comparison"]
    WS["Workspace Registry"]
    PR["Process Registry"]
    GM["Git Managers"]
  end

  subgraph "Local System"
    Socket["Unix Domain Socket or Named Pipe"]
    Agents["Agent Processes"]
    Git["Local git Binary"]
    FS["Filesystem"]
  end

  Ext --> Endpoint
  Endpoint --> Socket
  Socket --> Server
  Server --> Auth
  Server --> WS
  Server --> PR
  Server --> GM
  PR --> Agents
  GM --> Git
  GM --> FS
  Main --> Endpoint
```

**Diagram sources**
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

## Detailed Component Analysis

### Endpoint Addressing and Reachability Probing
**New** The endpoint module centralizes how the bridge chooses its address and how callers determine whether it is ready.

- `bridgeEndpoint(sessionDirectory)` returns a POSIX socket path or a Windows named pipe name.
- `isNamedPipe(endpoint)` identifies pipe addresses without opening them.
- `probeBridgeAddress(endpoint, timeoutMs, open)` attempts a connection and returns one of three states:
  - `answered`: something accepted the connection.
  - `refused`: the platform immediately reports that nothing is there.
  - `silent`: a holder exists but neither accepts nor refuses within the timeout.

The probe is critical for startup safety. A named pipe is not a regular file, so filesystem existence checks cannot decide whether it is free. The only reliable question is whether a connection succeeds. The default two-second timeout prevents a broken holder from leaving the bridge startup promise pending.

Tests verify:
- One session directory always produces the same endpoint.
- Two different session directories produce different endpoints.
- POSIX endpoints are socket files beside the session directory.
- Windows endpoints are named pipes whose suffix is derived from the session directory’s real path.
- The probe distinguishes free, listening, and stuck addresses.

**Section sources**
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [endpoint.test.ts:1-88](file://apps/local-agent-bridge/test/endpoint.test.ts#L1-L88)
- [main-endpoint.test.ts:1-139](file://apps/local-agent-bridge/test/main-endpoint.test.ts#L1-L139)

### Bridge Server Command Handlers
The server maps each command to a handler:
- `handshake`: verifies token and protocol version, then returns bridge version and workspace list.
- `workspace.list`: returns the workspace registry contents.
- `process.launch`: validates approval, spawns a background process, waits for spawn confirmation, and returns process metadata.
- `process.stop`: stops a tracked process and returns its termination result.
- `git.status` and `git.identity`: read repository state inside the approved workspace.
- `git.diff`, `git.worktree.*`, `git.snapshot.create`, `git.apply`: delegate to managers and parse results through contract schemas.
- `agent.launch`, `agent.write`, `agent.endInput`, `agent.stop`: manage interactive agent lifecycles and push asynchronous events.
- Unknown commands are rejected as unsupported.

Unhandled exceptions from Git managers are converted into structured error envelopes with mapped codes such as conflict, invalid request, not found, or internal.

**Section sources**
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [server.ts:632-886](file://apps/local-agent-bridge/src/server.ts#L632-L886)

### Git Diff Implementation
The diff path avoids returning raw diffs. Instead, it asks Git for changed paths and computes counts. It supports two targets:
- A lane worktree when comparing against the working tree.
- Two commits when comparing against a published snapshot without a worktree.

Before reading paths, it validates that the base commit object exists. If the diff target is missing, it returns a failure code rather than guessing a directory.

**Section sources**
- [git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)

### Worktree Manager
The worktree manager creates, lists, and removes managed lane worktrees. It:
- Resolves a target path inside the repository’s `.git/codehaven/worktrees` directory.
- Normalizes paths returned by Git.
- Verifies that the expected branch matches the lane.
- Rejects unsafe paths or branches.
- Tracks managed metadata through Git-managed branches and refs.

**Section sources**
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)

### Snapshot Manager
The snapshot manager captures a lane worktree into an immutable local ref. Its safeguards include:
- Requiring the base commit to exist.
- Requiring the base commit to be an ancestor of HEAD.
- Rejecting empty snapshots.
- Using fixed author identity and disabling hooks.
- Writing recovery journal entries when atomic updates fail.
- Treating an existing unchanged snapshot as idempotent.

**Section sources**
- [snapshot.ts:1-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L200)

### Apply Manager
The apply manager merges a snapshot commit into another lane’s worktree without committing automatically. It:
- Validates source and target lane references.
- Checks ancestry before any write.
- Requires a clean target.
- Journals the merge attempt.
- Returns conflicted paths when Git reports a conflict, leaving merge markers on disk for manual resolution.
- Removes the journal record only when the merge succeeds.

**Section sources**
- [apply.ts:1-200](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L200)

## Dependency Analysis
The bridge has clear inbound and outbound dependencies:

```mermaid
graph LR
  Contracts["@codehaven/contracts"] --> Bridge["local-agent-bridge"]
  EndpointTS["endpoint.ts"] --> MainTS["main.ts"]
  MainTS --> ServerTS["server.ts"]
  ServerTS --> WorkspaceTS["workspace.ts"]
  ServerTS --> AuthTS["auth.ts"]
  ServerTS --> ProcessRegistryTS["process-registry.ts"]
  ServerTS --> GitCmd["commands/git.ts"]
  ServerTS --> WorktreeCmd["commands/worktree.ts"]
  ServerTS --> SnapshotCmd["commands/snapshot.ts"]
  ServerTS --> ApplyCmd["commands/apply.ts"]
  AgentProcessTS["agent-process.ts"] --> ProcessRegistryTS
```

**Diagram sources**
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [workspace.ts:1-81](file://apps/local-agent-bridge/src/workspace.ts#L1-L81)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [process-registry.ts:1-200](file://apps/local-agent-bridge/src/process-registry.ts#L1-L200)
- [agent-process.ts:1-61](file://apps/local-agent-bridge/src/agent-process.ts#L1-L61)
- [git.ts:1-200](file://apps/local-agent-bridge/src/commands/git.ts#L1-L200)
- [worktree.ts:1-200](file://apps/local-agent-bridge/src/commands/worktree.ts#L1-L200)
- [snapshot.ts:1-200](file://apps/local-agent-bridge/src/commands/snapshot.ts#L1-L200)
- [apply.ts:1-200](file://apps/local-agent-bridge/src/commands/apply.ts#L1-L200)

**Section sources**
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Performance Considerations
- Frame size limit: each NDJSON line is bounded to avoid oversized memory usage and ensure reliable transport.
- Line buffer for agent stdout: the server buffers partial lines and flushes complete lines up to the agent line limit.
- Asynchronous relay: agent output is streamed through an async iterator rather than loaded fully into memory.
- Per-connection request queue: frames are processed sequentially per socket to preserve ordering.
- Workspace registry cache: workspace roots are resolved once at startup.
- Manager reuse: worktree, snapshot, and apply managers are cached per workspace ID.
- Process termination: batch termination uses parallel settlement to avoid blocking shutdown while still reporting individual failures.
- Git subprocess I/O: output is collected incrementally and decoded as UTF-8 streams.
- Endpoint probing: the default two-second probe prevents startup from hanging behind a dead listener, while tests can inject a never-connecting socket to validate the `silent` case.

Recommendations:
- Monitor agent stdout buffering when long-running providers produce very large outputs.
- Avoid sending excessively large environment declarations.
- Keep the number of workspaces and managed worktrees within the documented frame limits.
- Use `agent.endInput` promptly to avoid waiting indefinitely for EOF in adapters that expect it.
- Treat `agent.stdout` line overflow as a transport failure rather than truncation; redesign the provider if it emits lines near the frame limit.
- When diagnosing startup issues, distinguish `refused` (no listener), `answered` (ready), and `silent` (holder exists but does not respond).

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Error Scenarios
| Symptom | Likely Cause | Bridge Behavior | Diagnostic Action |
|---|---|---|---|
| Connection rejected immediately | Wrong token or unsupported protocol version | Handshake fails with unauthorized or unsupported | Verify session file token and client protocol version |
| Invalid request after handshake | Malformed frame or unknown command | Refused with invalid_request | Inspect the NDJSON frame shape and command string |
| Process could not be started | Missing executable or spawn failure | Refused with not_found or internal | Check the approved executable path and operating system availability |
| Agent not accepting input | Agent already exited or stdin closed | Internal error | Restart the agent or send `agent.endInput` before closing |
| Agent exit event missing | Client socket closed without receiving event | Bridge stops agent and may drop queued event | Ensure the client reads events continuously |
| Git operation fails | Dirty worktree, detached HEAD, missing object, stale base, unsafe path | Structured error envelope with git code | Map the returned git code to the intended remediation |
| Socket cannot be created | Existing socket or permission issue | Startup fails | Remove stale sockets or verify ownership and permissions |
| Workspace root not usable | Not a directory or too many roots | Startup fails with safe message | Validate workspace arguments and limits |
| Another bridge is already listening | Address probed as answered or silent | Startup throws startup error | Find the existing bridge or use a different session directory |
| First-run bridge dies before binding | Fresh session directory did not exist before computing Windows pipe name | Startup fails before session file appears | Confirm the bridge creates the session directory before deriving the endpoint |

### Debugging IPC Issues
1. Confirm the session file exists and is readable by the current user.
2. Verify the socket path or pipe name written in the session file matches `bridgeEndpoint(sessionDirectory)`.
3. Test whether the address is reachable using a short probe: `answered` means ready, `refused` means free, and `silent` means a holder exists but does not accept connections.
4. On Windows, remember that `existsSync` cannot decide whether a named pipe is free; only a connect attempt can.
5. Inspect whether the frame exceeds `BRIDGE_MAX_MESSAGE_BYTES`.
6. Validate the frame against the discriminated request schema.
7. For interactive agents, confirm the client reads `agent.stdout` and `agent.exit` events.
8. For Git operations, check the workspace ID against the approved workspace list.
9. Look for log messages emitted by the bridge indicating refusal reasons or unexpected failures.

### Error Handling Patterns
- Startup errors are intentionally human-readable and do not echo filesystem paths.
- Spawn errors distinguish missing executables from other failures.
- Git managers throw domain-specific errors that the server converts to stable error envelopes.
- Unhandled exceptions become internal errors with logging, never leaking raw stack traces into responses.
- Connection errors destroy the socket; close handlers clean up agent connections and terminate associated agents.
- Cleanup removes only the socket file bound by the current process; named pipes are never removed because doing so would take a live bridge’s address.

**Section sources**
- [main.ts:180-320](file://apps/local-agent-bridge/src/main.ts#L180-L320)
- [endpoint.ts:1-78](file://apps/local-agent-bridge/src/endpoint.ts#L1-L78)
- [server.ts:200-631](file://apps/local-agent-bridge/src/server.ts#L200-L631)
- [server.ts:632-886](file://apps/local-agent-bridge/src/server.ts#L632-L886)
- [process-registry.ts:200-277](file://apps/local-agent-bridge/src/process-registry.ts#L200-L277)

## Conclusion
The local agent bridge is a tightly scoped IPC boundary. It trusts the VS Code extension enough to accept authenticated requests, but it does not trust callers to choose safe commands, directories, or environments. Every operation is validated against shared contracts, confined to approved workspaces, and executed locally. Source code remains on the user’s machine because the bridge delegates Git operations to the local binary, canonicalizes sensitive metadata, and returns only structured, bounded results.

The new endpoint module makes the bridge’s transport boundary explicit and portable: POSIX systems bind a Unix domain socket beside the session directory, while Windows derives a stable named pipe name from the session directory’s real path. In both cases, one bridge owns one address, stale listeners are detected through actual connection probes, and cleanup respects the difference between a removable socket file and a visible named pipe. Its security model relies on explicit allowlists, path containment, fixed identities, and careful error mapping rather than OS-level isolation. For operators, the most important boundaries are the session directory, the computed endpoint, the workspace roots, the launch approval, and the environment allowlist.