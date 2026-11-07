# Bridge Communication

<cite>
**Referenced Files in This Document**
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [main.ts](file://apps/local-agent-bridge/src/main.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [client.ts](file://apps/desktop-extension/src/bridge-client/client.ts)
- [errors.ts](file://apps/desktop-extension/src/bridge-client/errors.ts)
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
This document describes the bridge communication layer that connects the VS Code desktop extension to the local agent bridge process. The bridge is a separate Node.js process that owns workspace roots, child processes, Git worktrees, snapshots, and interactive agents. The extension talks to it over a Unix domain socket using a line-delimited JSON wire protocol.

The bridge has three main responsibilities:
- Process lifecycle management for launched processes and interactive agents.
- Connection management, including per-connection authentication and request ordering.
- Message routing between the extension’s typed API and local Git/workspace operations.

The client-side protocol is request/response with optional server-initiated events for interactive agent output and exit notifications. Errors are classified through a shared contract so callers can branch on error codes without relying on messages. Security is enforced by token-based handshake, an allowlist for child process environment variables, strict workspace approval, command-line argument parsing, and frame size limits.

## Project Structure
The bridge implementation is split into three cooperating layers:

| Layer | Location | Responsibility |
|---|---|---|
| Contracts | `packages/contracts/src/bridge.ts` | Protocol version, frame limits, commands, payload schemas, response schemas, session file schema, types, and constants. |
| Bridge server | `apps/local-agent-bridge/src/` | CLI entry point, server lifecycle, authentication, request routing, Git commands, process registry, and agent relay. |
| Extension client | `apps/desktop-extension/src/bridge-client/` | Session discovery, socket connection, handshake, request dispatch, event subscription, and typed result validation. |

```mermaid
graph TB
  subgraph "VS Code Desktop Extension"
    Client["BridgeClient<br/>connectBridge()"]
    Events["Agent Event Listener"]
  end

  subgraph "Local Agent Bridge Process"
    Main["main.ts<br/>CLI, session directory, socket cleanup"]
    Server["server.ts<br/>NDJSON server, handlers, managers"]
    Registry["ProcessRegistry<br/>child lifecycle"]
    Git["Git Managers<br/>worktree/snapshot/apply"]
  end

  subgraph "Contracts"
    BridgeSchema["bridge.ts<br/>schemas, commands, limits"]
    ErrorSchema["errors.ts<br/>error envelope, validator"]
  end

  Client -->|"Unix domain socket<br/>NDJSON frames"| Server
  Server --> Registry
  Server --> Git
  Client --> BridgeSchema
  Server --> BridgeSchema
  Client --> ErrorSchema
  Server --> ErrorSchema
  Main --> Server
```

**Diagram sources**
- [client.ts:1-120](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L120)
- [server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [main.ts:1-40](file://apps/local-agent-bridge/src/main.ts#L1-L40)
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)
- [errors.ts:1-30](file://packages/contracts/src/errors.ts#L1-L30)

**Section sources**
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)
- [main.ts:1-40](file://apps/local-agent-bridge/src/main.ts#L1-L40)
- [server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [client.ts:1-120](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L120)

## Core Components
The bridge layer consists of five core components:

| Component | Role | Key Behaviors |
|---|---|---|
| Contract definitions | Shared protocol model | Declares protocol version, message byte limit, command names, payloads, responses, session file shape, and error types. |
| Bridge CLI (`main.ts`) | Process bootstrap | Parses arguments, validates session directory and socket path, creates the server, writes the session file, handles signals, and cleans up stale sockets. |
| Bridge server (`server.ts`) | Request router and resource owner | Authenticates connections, routes commands, manages processes and agents, delegates Git operations, and enforces frame limits. |
| Extension client (`client.ts`) | Typed bridge API | Reads session metadata, connects, performs handshake, sends requests, tracks pending calls, subscribes to agent events, and validates results. |
| Client error wrapper (`errors.ts`) | User-facing failure model | Wraps bridge errors with a stable code, optional correlation ID, and bounded details. |

**Section sources**
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)
- [main.ts:41-120](file://apps/local-agent-bridge/src/main.ts#L41-L120)
- [server.ts:61-140](file://apps/local-agent-bridge/src/server.ts#L61-L140)
- [client.ts:121-220](file://apps/desktop-extension/src/bridge-client/client.ts#L121-L220)
- [errors.ts:1-31](file://apps/desktop-extension/src/bridge-client/errors.ts#L1-L31)

## Architecture Overview
The bridge uses a unidirectional control channel plus asynchronous push channels for interactive agents.

- Control channel: The extension opens one Unix domain socket per bridge instance and exchanges NDJSON frames. Every request carries a UUID; the matching response carries the same ID.
- Authentication: The first frame must be a `handshake` containing a token from the session file. Non-handshake frames before authentication are rejected.
- Commands: The extension invokes typed methods such as `launchProcess`, `gitStatus`, `createSnapshot`, or `launchAgent`. Each method serializes a request, waits for a response, and parses the result against the shared contract.
- Events: Interactive agents emit `agent.stdout` and `agent.exit` frames. These have no request ID and are delivered to registered listeners.
- Lifecycle: The bridge owns child processes and agents. When the connecting extension closes its socket, the bridge terminates agents created for that socket.

```mermaid
sequenceDiagram
  participant Ext as "Extension BridgeClient"
  participant Srv as "BridgeServer"
  participant Proc as "Child Process / Agent"

  Ext->>Srv: Connect Unix domain socket
  Ext->>Srv: Request "handshake" {token, protocolVersion, clientVersion}
  Srv-->>Ext: Response {status:"ok", workspaces, bridgeVersion}
  Ext->>Srv: Request "process.launch" or "agent.launch"
  Srv->>Proc: Spawn approved executable
  Proc-->>Srv: stdout lines (interactive agent only)
  Srv-->>Ext: Notification "agent.stdout"
  Ext->>Srv: Request "agent.stop"
  Srv->>Proc: Terminate agent
  Proc-->>Srv: Exit status
  Srv-->>Ext: Notification "agent.exit"
  Srv-->>Ext: Response {status:"ok", exitCode, signal}
```

**Diagram sources**
- [client.ts:220-360](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L360)
- [server.ts:500-700](file://apps/local-agent-bridge/src/server.ts#L500-L700)

## Detailed Component Analysis

### Bridge Manager and Process Lifecycle
The bridge manager is implemented by the CLI entry point and the server factory:

- The CLI resolves the session directory, rejects symbolic links and directories owned by another user, and requires the socket to live inside the session directory after real-path resolution.
- Before listening, it probes whether another bridge is already connected to the target socket path. If so, startup fails instead of taking over a live bridge.
- It removes any stale session file and socket file, then binds the server before writing the session file. This prevents clients from discovering a socket that does not yet exist.
- Signal handlers close the server, remove the session file, and remove the bound socket. Only the process that bound the socket removes it, preventing a failed second launch from deleting the live bridge’s socket.
- The server maintains a process registry, a map of running agents, and per-workspace Git managers. Closing the server destroys all open sockets and terminates all managed processes.

```mermaid
flowchart TD
  Start(["Bridge CLI start"]) --> ParseArgs["Parse --socket, --session-dir, --workspace"]
  ParseArgs --> ValidateDir{"Session directory valid?"}
  ValidateDir -->|No| FailDir["StartupError: invalid session directory"]
  ValidateDir --> CheckSocket["Probe existing socket"]
  CheckSocket --> SocketInUse{"Another bridge listening?"}
  SocketInUse -->|Yes| FailAlive["StartupError: another bridge is already listening"]
  SocketInUse -->|No| Cleanup["Remove stale socket and session file"]
  Cleanup --> Bind["Bind Unix domain socket"]
  Bind --> WriteSession["Write session.json with token, pid, workspaces"]
  WriteSession --> Ready(["Bridge ready"])
```

**Diagram sources**
- [main.ts:41-120](file://apps/local-agent-bridge/src/main.ts#L41-L120)
- [main.ts:121-276](file://apps/local-agent-bridge/src/main.ts#L121-L276)

**Section sources**
- [main.ts:41-120](file://apps/local-agent-bridge/src/main.ts#L41-L120)
- [main.ts:121-276](file://apps/local-agent-bridge/src/main.ts#L121-L276)
- [server.ts:700-886](file://apps/local-agent-bridge/src/server.ts#L700-L886)

### Connection Management and Message Routing
The bridge server implements a framed NDJSON protocol:

- Each incoming byte chunk is appended to a buffer. Lines ending with `\n` are parsed as complete frames.
- Frames longer than `BRIDGE_MAX_MESSAGE_BYTES` cause the connection to be refused.
- A per-connection queue ensures frames are processed in order.
- Unauthenticated frames receive an `unauthorized` refusal unless they are handshakes.
- Handshake validation checks the token and the protocol version. On success, the connection becomes authenticated and returns the list of approved workspaces.
- All other commands are dispatched by name. Unknown commands are refused rather than left hanging.
- Workspace-scoped commands require the workspace to be approved. Git operations use per-workspace managers.
- Interactive agents are tracked by agent ID and linked back to the originating socket. When that socket closes, the bridge stops the agent.

```mermaid
flowchart TD
  Frame["Incoming NDJSON frame"] --> SizeCheck{"Frame within BRIDGE_MAX_MESSAGE_BYTES?"}
  SizeCheck -->|No| RefuseSize["Refuse invalid_request, close"]
  SizeCheck --> Parse["JSON.parse"]
  Parse --> ValidShape{"Valid bridgeRequest schema?"}
  ValidShape -->|No| TokenCheck{"Is it a malformed handshake?"}
  TokenCheck -->|Wrong token| RefuseAuth["Refuse unauthorized, close"]
  TokenCheck -->|Not handshake| RefuseShape["Refuse invalid_request"]
  ValidShape --> AuthCheck{"Authenticated?"}
  AuthCheck -->|No and not handshake| RefuseAuth2["Refuse unauthorized, close"]
  AuthCheck --> Dispatch["Dispatch command handler"]
  Dispatch --> Result["Send ok or error response"]
```

**Diagram sources**
- [server.ts:200-360](file://apps/local-agent-bridge/src/server.ts#L200-L360)
- [server.ts:360-500](file://apps/local-agent-bridge/src/server.ts#L360-L500)
- [server.ts:500-700](file://apps/local-agent-bridge/src/server.ts#L500-L700)

**Section sources**
- [server.ts:200-360](file://apps/local-agent-bridge/src/server.ts#L200-L360)
- [server.ts:360-500](file://apps/local-agent-bridge/src/server.ts#L360-L500)
- [server.ts:500-700](file://apps/local-agent-bridge/src/server.ts#L500-L700)
- [server.ts:700-886](file://apps/local-agent-bridge/src/server.ts#L700-L886)

### Client-Side Protocol and Request/Response Flow
The extension’s `BridgeClient` provides a typed surface over the raw protocol:

- `connectBridge` reads the session file, connects to the socket, performs the handshake, and returns a client object.
- Each public method serializes a request with a unique ID, awaits a response with the same ID, and validates the result payload.
- Asynchronous agent output and exit frames are delivered through `onAgentEvent`.
- Connection closure rejects all pending requests and emits an `agent.exit` event with null values for every still-running agent.
- The client enforces the same frame-size limit as the server and refuses oversized outgoing requests immediately.

```mermaid
sequenceDiagram
  participant Caller as "Caller"
  participant Client as "BridgeClient"
  participant Socket as "Unix Socket"
  participant Server as "BridgeServer"

  Caller->>Client: connectBridge(options)
  Client->>Socket: connect(session.socketPath)
  Client->>Server: Request "handshake"
  Server-->>Client: Response {status:"ok"}
  Caller->>Client: launchAgent(input)
  Client->>Socket: Request "agent.launch"
  Server-->>Client: Response {agentId, pid, startedAt}
  Server-->>Client: Notification "agent.stdout"
  Client-->>Caller: listener(event)
  Caller->>Client: stopAgent(agentId)
  Client->>Socket: Request "agent.stop"
  Server-->>Client: Notification "agent.exit"
  Server-->>Client: Response {exitCode, signal}
```

**Diagram sources**
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)
- [server.ts:500-700](file://apps/local-agent-bridge/src/server.ts#L500-L700)

**Section sources**
- [client.ts:121-220](file://apps/desktop-extension/src/bridge-client/client.ts#L121-L220)
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)

### Error Classification System
Errors flow through a shared contract and a client wrapper:

| Layer | Classification | Behavior |
|---|---|---|
| Wire contract | `errorCodeSchema` | Enumerates generic error codes: `unauthorized`, `forbidden`, `not_found`, `invalid_request`, `conflict`, `rate_limited`, `unsupported`, `internal`. |
| Git contracts | `gitErrorCodeSchema` | Local Git-specific detail codes such as dirty, missing, stale, unsafe, and recovery-required. |
| Server mapping | Command handlers and helper functions | Maps Git manager failures to generic wire error codes and includes a `gitCode` detail where useful. |
| Client wrapper | `BridgeError` | Exposes the bridge’s error code, message, optional correlation ID, and bounded details. |
| Validation | `ContractValidationError` | Raised when received data does not match the schema; never leaks rejected payload content. |

Important properties:
- Messages are capped at 500 characters.
- Error details are limited to 32 keys and a serialized size of 4096 bytes.
- Validation failures throw `ContractValidationError`, which the client converts to `BridgeError("internal", ...)` rather than exposing schema issues directly.
- Git operation failures are translated to user-actionable codes like `conflict` or `invalid_request`, while unexpected failures become `internal`.

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [errors.ts:1-31](file://apps/desktop-extension/src/bridge-client/errors.ts#L1-L31)
- [server.ts:60-140](file://apps/local-agent-bridge/src/server.ts#L60-L140)
- [server.ts:700-886](file://apps/local-agent-bridge/src/server.ts#L700-L886)

### Retry Mechanisms and Connection Recovery
The current bridge client does not implement automatic retry:

- Timeouts are enforced per connection attempt and per request.
- A closed connection rejects all pending requests.
- A malformed frame or oversized frame destroys the socket.
- The caller is responsible for deciding whether to reconnect and retry based on the `BridgeError.code`.

Recommended caller-level behavior:
- Retry transient errors such as `internal` or network-related timeouts with bounded retries and exponential backoff.
- Do not retry permanent errors such as `unauthorized`, `not_found`, `invalid_request`, `conflict`, or `unsupported`.
- Reconnect by calling `connectBridge` again after the previous client is closed.

```mermaid
flowchart TD
  Call["Make bridge call"] --> Success{"Response ok?"}
  Success -->|Yes| Return["Return typed result"]
  Success -->|No| Classify["Classify BridgeError.code"]
  Classify --> Transient{"Transient error?"}
  Transient -->|Yes| Backoff["Exponential backoff + retry limit"]
  Backoff --> Retry["Retry call"]
  Retry --> Success
  Transient -->|No| Propagate["Propagate error to caller"]
```

[No sources needed since this diagram shows conceptual retry guidance, not actual retry implementation]

**Section sources**
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)

### Examples of Bridge Calls and Asynchronous Operations
Below are usage patterns derived from the client API. Replace placeholders with your own workspace IDs, approved commands, and paths.

- Listing workspaces:
  - Call `client.listWorkspaces()` after `connectBridge`.
  - Handle `BridgeError` and branch on `code`.
- Launching a non-interactive process:
  - Call `client.launchProcess({ workspaceId, executable, args, cwd, env })`.
  - Use `client.stopProcess(processId)` when the process should terminate.
- Reading repository state:
  - Call `client.gitStatus(workspaceId)` and `client.gitIdentity(workspaceId)`.
- Creating and applying lane snapshots:
  - Call `client.createSnapshot(snapshotPayload)`.
  - Call `client.applySnapshot(applyPayload)` and treat successful merge conflicts as application-level results rather than transport errors.
- Managing worktrees:
  - Call `client.createWorktree`, `client.listWorktrees`, and `client.removeWorktree`.
- Running an interactive agent:
  - Call `client.launchAgent(input)`.
  - Subscribe to events via `client.onAgentEvent(listener)`.
  - Send input via `client.writeAgent(agentId, line)`.
  - Close stdin via `client.endAgentInput(agentId)`.
  - Stop the agent via `client.stopAgent(agentId)`.
  - Observe `agent.stdout` and `agent.exit` events.

These examples follow the type signatures defined by the client interface and validated by the shared schemas.

**Section sources**
- [client.ts:121-220](file://apps/desktop-extension/src/bridge-client/client.ts#L121-L220)
- [client.ts:360-561](file://apps/desktop-extension/src/bridge-client/client.ts#L360-L561)
- [bridge.ts:180-494](file://packages/contracts/src/bridge.ts#L180-L494)

### Security Considerations, Allowlist Enforcement, and Process Isolation
Security boundaries are intentionally strict:

| Boundary | Mechanism | Rationale |
|---|---|---|
| Transport security | Token-based handshake over a Unix domain socket | Prevents unknown clients from reaching handlers. |
| Protocol safety | Zod schemas for every request, response, and event | Rejects malformed or malicious frames before handlers run. |
| Frame size | `BRIDGE_MAX_MESSAGE_BYTES` on both sides | Prevents unbounded memory growth and framing attacks. |
| Child environment | `LAUNCH_ENV_ALLOWLIST` and variable count/length caps | Avoids inheriting credentials and injection variables. |
| Approved command | `bridgeApprovalSchema` contains `executable`, `args`, and `cwd` | Ensures the command a person approves is exactly what the bridge runs. |
| Workspace isolation | Workspaces must be approved; `cwd` is resolved and checked against the real root | Symlinks cannot smuggle execution outside the approved workspace. |
| Session file security | Per-user directory under `os.tmpdir()` with mode `0o700`; socket must reside inside it | Limits access to the token and workspace list. |
| Process ownership | The bridge spawns children with the declared environment, not inherited process environment | Children do not inherit exported credentials from the bridge process. |
| Remote identity | `git.identity` returns canonicalized remote URLs | Credential-bearing remotes are not sent over the wire. |

Environment allowlist design highlights:
- Allowed variables include tool paths, home and temp locations, locale/time settings, provider config roots, and Windows system paths.
- Dangerous variables such as `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_*`, and credential-injecting variables are excluded.
- `GIT_*` variables are deliberately excluded because they could redirect repository operations.

**Section sources**
- [bridge.ts:41-180](file://packages/contracts/src/bridge.ts#L41-L180)
- [bridge.ts:360-494](file://packages/contracts/src/bridge.ts#L360-L494)
- [server.ts:240-360](file://apps/local-agent-bridge/src/server.ts#L240-L360)
- [server.ts:500-700](file://apps/local-agent-bridge/src/server.ts#L500-L700)
- [main.ts:41-120](file://apps/local-agent-bridge/src/main.ts#L41-L120)

### Debugging Bridge Communication Issues
Use these steps to diagnose problems:

1. Verify the session file:
   - Confirm the session file exists at the expected path.
   - Confirm it contains a socket path, token, protocol version, bridge version, PID, and workspaces.
2. Check bridge startup:
   - Look for `bridge.startup.failed` log entries.
   - Check whether another bridge is already listening on the socket.
   - Confirm the session directory is not a symlink and is owned by the current user.
3. Inspect handshake:
   - Ensure the client sends the token from the session file.
   - Ensure the client and bridge agree on `BRIDGE_PROTOCOL_VERSION`.
4. Inspect frames:
   - Confirm frames are newline-delimited JSON.
   - Confirm each request has a unique `id`.
   - Confirm responses carry the same `id`.
5. Monitor agent events:
   - Subscribe to `onAgentEvent`.
   - Expect `agent.stdout` for output and `agent.exit` for termination.
   - If the connection closes unexpectedly, expect an `agent.exit` with null exit code and signal.
6. Inspect errors:
   - Branch on `BridgeError.code`.
   - Use `correlationId` and `details` for diagnostics, but do not log sensitive payload values.
7. Review logs:
   - Bridge logs include `bridge.handshake.accepted`, `bridge.agent.launched`, `bridge.process.stopped`, `bridge.request.refused`, `bridge.request.failed`, `bridge.frame.failed`, and `bridge.server.error`.

**Section sources**
- [main.ts:201-276](file://apps/local-agent-bridge/src/main.ts#L201-L276)
- [server.ts:500-886](file://apps/local-agent-bridge/src/server.ts#L500-L886)
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)
- [errors.ts:1-31](file://apps/desktop-extension/src/bridge-client/errors.ts#L1-L31)

### Monitoring Connection Health
Health monitoring should cover both the socket and the logical protocol state:

- Socket health:
  - Detect `close` and `error` events on the underlying socket.
  - Treat abrupt closure as a signal to fail pending requests and clean up agent subscriptions.
- Protocol health:
  - Track pending request IDs and their timeouts.
  - Detect frames larger than the limit and destroy the connection immediately.
  - Detect contract validation failures and destroy the connection.
- Agent health:
  - Track active agent IDs.
  - Emit `agent.exit` for agents whose connection disappears.
  - Stop agents when the owning socket closes.
- Bridge availability:
  - On startup, check whether the session file exists and whether the socket responds.
  - If the socket is absent or unreachable, return a clear `not_found` or internal connection error.

```mermaid
stateDiagram-v2
  [*] --> Disconnected
  Disconnected --> Connecting : "connectBridge"
  Connecting --> Handshake : "socket connected"
  Handshake --> Connected : "handshake ok"
  Handshake --> Disconnected : "handshake failed"
  Connected --> Connected : "request/response"
  Connected --> Connected : "agent.stdout"
  Connected --> Connected : "agent.exit"
  Connected --> Disconnected : "socket close"
  Connected --> Disconnected : "frame error"
  Disconnected --> [*]
```

**Diagram sources**
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)
- [server.ts:700-886](file://apps/local-agent-bridge/src/server.ts#L700-L886)

**Section sources**
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)
- [server.ts:700-886](file://apps/local-agent-bridge/src/server.ts#L700-L886)

## Dependency Analysis
The bridge layer has clear directional dependencies:

- The extension client depends on the contracts for schemas, types, and constants.
- The bridge server depends on the contracts for request/response validation and error envelopes.
- The bridge CLI depends on the server and session/workspace utilities.
- The server depends on Git managers and the process registry, but those are internal to the bridge.
- The client wraps bridge errors but does not depend on bridge internals.

```mermaid
graph LR
  Client["extension/client.ts"] --> Contracts["contracts/bridge.ts"]
  Client --> ClientErrors["extension/errors.ts"]
  Server["local-agent-bridge/server.ts"] --> Contracts
  Server --> Internal["internal Git/process managers"]
  CLI["local-agent-bridge/main.ts"] --> Server
  CLI --> Contracts
```

**Diagram sources**
- [client.ts:1-120](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L120)
- [server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [main.ts:1-40](file://apps/local-agent-bridge/src/main.ts#L1-L40)
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)

**Section sources**
- [client.ts:1-120](file://apps/desktop-extension/src/bridge-client/client.ts#L1-L120)
- [server.ts:1-60](file://apps/local-agent-bridge/src/server.ts#L1-L60)
- [main.ts:1-40](file://apps/local-agent-bridge/src/main.ts#L1-L40)
- [bridge.ts:1-40](file://packages/contracts/src/bridge.ts#L1-L40)

## Performance Considerations
- Frame budget: Both sides enforce `BRIDGE_MAX_MESSAGE_BYTES`. Large payloads should be split or streamed at a higher level.
- Line budget: Interactive agent lines are capped at `AGENT_MAX_LINE_LENGTH`. Long lines terminate the agent rather than being truncated.
- Request queuing: The server processes frames in order per connection to preserve request-response pairing.
- Process lifetime: Agents and processes are owned by the bridge; closing the connection terminates associated agents.
- Memory safety: Contract validation rejects oversized or malformed data early, avoiding expensive processing of invalid frames.
- Startup safety: Socket probing prevents accidental takeover of a live bridge.

[No sources needed since this section provides general performance guidance grounded in previously analyzed files]

## Troubleshooting Guide
Common symptoms and resolutions:

| Symptom | Likely Cause | Resolution |
|---|---|---|
| Bridge refuses to start | Stale socket or another bridge listening | Stop the other bridge or choose a different socket path. |
| Bridge reports invalid session directory | Directory is a symlink, not owned by the user, or not a directory | Use a real directory owned by the current user. |
| Handshake fails | Wrong token or unsupported protocol version | Regenerate the session file or update the client/bridge versions. |
| Request rejected as unauthorized | Sent before handshake or wrong token | Ensure handshake succeeds before other requests. |
| Workspace not approved | Workspace ID not included in bridge startup | Add the workspace root when launching the bridge. |
| Git operation returns conflict | Dirty repository, stale base, or unsafe ref | Resolve conflicts or update the lane/worktree. |
| Agent exits with null values | Connection dropped before normal exit | Treat as transport failure, not a successful run. |
| Client throws internal error about frame size | Malformed or oversized bridge response | Investigate bridge logs and upgrade both sides if needed. |
| Pending requests never settle | Bridge crashed or socket closed | Reconnect and retry only for transient errors. |

**Section sources**
- [main.ts:41-120](file://apps/local-agent-bridge/src/main.ts#L41-L120)
- [server.ts:500-886](file://apps/local-agent-bridge/src/server.ts#L500-L886)
- [client.ts:220-561](file://apps/desktop-extension/src/bridge-client/client.ts#L220-L561)

## Conclusion
The bridge communication layer separates trusted local operations from the editor process. The contracts define a small, explicit set of commands and shapes. The server authenticates connections, validates every frame, isolates child processes, and enforces workspace and environment boundaries. The client exposes a stable, typed API, handles asynchronous agent events, and surfaces errors through a consistent classification.

For robust integration:
- Treat the bridge as an external process with a finite lifespan.
- Reconnect on transient failures and reject permanent errors.
- Respect workspace approvals, environment allowlists, and frame limits.
- Monitor socket health, pending requests, and agent lifecycles.
- Log diagnostic information without leaking tokens, paths, or secrets.

[No sources needed since this section summarizes without analyzing specific files]