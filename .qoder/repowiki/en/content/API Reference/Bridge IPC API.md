# Bridge IPC API

<cite>
**Referenced Files in This Document**
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [git.ts](file://packages/contracts/src/git.ts)
- [errors.ts](file://packages/contracts/src/errors.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [server.test.ts](file://apps/local-agent-bridge/test/server.test.ts)
</cite>

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Transport and Framing](#transport-and-framing)
4. [Authentication and Handshake](#authentication-and-handshake)
5. [Message Envelopes](#message-envelopes)
6. [API Operations](#api-operations)
7. [Security Model](#security-model)
8. [Error Handling](#error-handling)
9. [Architecture Overview](#architecture-overview)
10. [Troubleshooting Guide](#troubleshooting-guide)
11. [Conclusion](#conclusion)

## Introduction
This document describes CodeHaven's local agent bridge IPC protocol. It is the JSON-over-Unix-domain-socket interface between the VS Code extension (or desktop client) and the local agent bridge process. The bridge is a trusted local service that executes approved commands, manages agent processes, inspects Git state, and streams agent output back to the caller.

The protocol is intentionally narrow: it does not expose a general shell or command execution primitive. Instead, every launch carries an explicit approval containing the executable, arguments, working directory, and timestamp. Environment variables are restricted by name through a closed allowlist, and workspace paths are validated before any Git or filesystem operation.

## Project Structure
The IPC contract is defined centrally in the contracts package and consumed by both the bridge server and the extension client.

```mermaid
graph TB
  Client["VS Code Extension"]
  Socket["Unix Domain Socket"]
  Bridge["Local Agent Bridge Server"]
  Contracts["@codehaven/contracts<br/>JSON Schema Definitions"]
  ProcessRegistry["Process Registry"]
  WorkspaceRegistry["Workspace Registry"]
  GitOps["Git Operations"]
  ChildProcess["Approved Child Process"]

  Client --> Socket
  Socket --> Bridge
  Bridge --> Contracts
  Bridge --> ProcessRegistry
  Bridge --> WorkspaceRegistry
  Bridge --> GitOps
  Bridge --> ChildProcess
```

**Diagram sources**
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [server.test.ts:110-188](file://apps/local-agent-bridge/test/server.test.ts#L110-L188)

**Section sources**
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [index.ts:1-80](file://packages/contracts/src/index.ts#L1-L80)
- [server.test.ts:110-188](file://apps/local-agent-bridge/test/server.test.ts#L110-L188)

## Transport and Framing
The bridge uses one JSON object per line over a Unix domain socket. Each frame is sent as `JSON.stringify(frame)` followed by a newline.

Key framing constraints:

| Constraint | Value | Purpose |
|---|---:|---|
| Maximum frame size | `BRIDGE_MAX_MESSAGE_BYTES` = 65,536 bytes | Prevents oversized messages from consuming memory |
| Maximum workspaces per frame | `BRIDGE_MAX_WORKSPACES` = 16 | Bounds handshake and workspace-list payloads |
| Maximum workspace root length | `BRIDGE_MAX_WORKSPACE_ROOT_LENGTH` = 1,024 characters | Ensures workspace paths fit inside frames |
| Maximum agent output line length | `AGENT_MAX_LINE_LENGTH` = 32,768 characters | Avoids silently truncating streaming lines |
| Maximum environment variable count | `LAUNCH_ENV_MAX_VARIABLES` = 32 | Limits environment complexity |
| Maximum total environment size | `LAUNCH_ENV_MAX_LENGTH` = 16,384 characters | Keeps launches within the frame budget |
| Session file path length | Up to 4,096 characters | Supports long platform-specific socket paths |

A client should never assume a large payload fits into one frame. For example, agent output larger than 32,768 characters is treated as a transport failure rather than being truncated.

```mermaid
flowchart TD
  Start["Client writes UTF-8 text to Unix socket"] --> LineSplit["Split on newline"]
  LineSplit --> Empty{"Line empty?"}
  Empty -->|Yes| Start
  Empty -->|No| Parse["Parse as JSON"]
  Parse --> Valid{"Valid frame?"}
  Valid -->|No| Reject["Reject or close connection"]
  Valid -->|Yes| Validate["Validate with Zod schema"]
  Validate --> SizeCheck{"Within BRIDGE_MAX_MESSAGE_BYTES?"}
  SizeCheck -->|No| Reject
  SizeCheck -->|Yes| Dispatch["Dispatch by command"]
  Dispatch --> Response["Send response or event"]
  Response --> Start
```

**Diagram sources**
- [bridge.ts:1-30](file://packages/contracts/src/bridge.ts#L1-L30)
- [bridge.ts:370-494](file://packages/contracts/src/bridge.ts#L370-L494)
- [server.test.ts:110-188](file://apps/local-agent-bridge/test/server.test.ts#L110-L188)

**Section sources**
- [bridge.ts:1-30](file://packages/contracts/src/bridge.ts#L1-L30)
- [bridge.ts:220-260](file://packages/contracts/src/bridge.ts#L220-L260)
- [bridge.ts:370-494](file://packages/contracts/src/bridge.ts#L370-L494)
- [server.test.ts:110-188](file://apps/local-agent-bridge/test/server.test.ts#L110-L188)

## Authentication and Handshake
Before any other request, the client must establish an authenticated session using the `handshake` command.

### Handshake Request
Field | Type | Validation | Notes
---|---|---|---
`id` | string | Required, 1–64 characters | Correlation identifier shared with the response
`command` | literal | Must be `"handshake"` | Identifies this request as the first handshake
`payload.token` | string | Required, 16–256 characters | Per-connection secret used by the bridge for authorization
`payload.protocolVersion` | number | Positive integer | Protocol version negotiated by the client
`payload.clientVersion` | string | Required, 1–64 characters | Caller version string

### Handshake Response
On success, the bridge returns an `ok` response with a `HandshakeResult`:

Field | Type | Validation | Notes
---|---|---|---
`id` | string | Required, 1–64 characters | Echoed from the request
`status` | literal | `"ok"` | Successful authentication
`payload.protocolVersion` | number | Literal `BRIDGE_PROTOCOL_VERSION` | Server-selected supported version
`payload.bridgeVersion` | string | Required, 1–64 characters | Bridge implementation version
`payload.workspaces` | array | Up to 16 items | Approved workspaces visible to this connection

If the token is wrong, the connection is refused. If the requested protocol version is unsupported, the bridge rejects the handshake as unsupported. A command sent before a successful handshake is rejected as unauthorized.

```mermaid
sequenceDiagram
  participant Client as "VS Code Extension"
  participant Socket as "Unix Socket"
  participant Bridge as "Bridge Server"
  participant Registry as "Workspace Registry"

  Client->>Socket: "Connect to session socket"
  Client->>Bridge: "{id, command: 'handshake', payload: {token, protocolVersion, clientVersion}}"
  Bridge->>Bridge: "Validate token"
  alt Token valid and version supported
    Bridge->>Registry: "List approved workspaces"
    Registry-->>Bridge: "Workspace list"
    Bridge-->>Client: "{status: 'ok', payload: {protocolVersion, bridgeVersion, workspaces}}"
  else Invalid token
    Bridge-->>Client: "Close connection"
  else Unsupported protocol version
    Bridge-->>Client: "{status: 'error', code: 'unsupported'}"
  end
```

**Diagram sources**
- [bridge.ts:120-170](file://packages/contracts/src/bridge.ts#L120-L170)
- [server.test.ts:189-360](file://apps/local-agent-bridge/test/server.test.ts#L189-L360)

**Section sources**
- [bridge.ts:120-170](file://packages/contracts/src/bridge.ts#L120-L170)
- [server.test.ts:189-360](file://apps/local-agent-bridge/test/server.test.ts#L189-L360)

## Message Envelopes
Every request and most responses share a common envelope shape.

### BridgeRequest
Field | Type | Validation | Meaning
---|---|---|---
`id` | string | Required, 1–64 characters | Request correlation ID
`command` | enum | One of the bridge commands | Operation to perform
`payload` | object | Command-specific schema | Request body; some commands use an empty object

Supported commands include:

Command | Payload | Result or Events
---|---|---
`handshake` | `HandshakePayload` | `HandshakeResult`
`workspace.list` | empty object | `WorkspaceListResult`
`process.launch` | `ProcessLaunchPayload` | `ProcessLaunchResult`
`process.stop` | `ProcessStopPayload` | `ProcessStopResult`
`agent.launch` | `AgentLaunchPayload` | `AgentLaunchResult`
`agent.write` | `AgentWritePayload` | No response
`agent.endInput` | `AgentEndInputPayload` | No response
`agent.stop` | `AgentStopPayload` | `AgentStopResult`
`git.status` | `GitStatusPayload` | `GitStatusResult`
`git.identity` | `GitIdentityPayload` | `GitIdentityResult`
`git.diff` | `GitDiffPayload` | `GitDiffResult`
`git.worktree.create` | Worktree create payload | Worktree create result
`git.worktree.list` | Worktree list payload | Worktree list result
`git.worktree.remove` | Worktree remove payload | Worktree remove result
`git.snapshot.create` | Snapshot create payload | Snapshot create result
`git.apply` | Apply payload | Apply result

### BridgeResponse
Field | Type | Validation | Meaning
---|---|---|---
`id` | string | Required, 1–64 characters | Matches the request
`status` | literal | `"ok"` or `"error"` | Overall response status
`payload` | object | Optional | Success data; may be omitted if unspecified
`error` | object | Optional | Present only when `status` is `"error"`

A response must satisfy the invariant that `status === "ok"` exactly when `error` is absent. An error response includes:

Field | Type | Validation | Meaning
---|---|---|---
`code` | enum | One of the error codes | Error category
`message` | string | Required, 1–500 characters | Human-readable description
`correlationId` | UUID | Optional | Tracing identifier
`details` | object | Optional, bounded | Structured error details

**Section sources**
- [bridge.ts:370-494](file://packages/contracts/src/bridge.ts#L370-L494)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## API Operations

### Workspace Listing
After handshake, the extension can enumerate approved workspaces.

- Request: `{ id, command: "workspace.list", payload: {} }`
- Response: `{ status: "ok", payload: { workspaces } }`
- Each workspace contains `workspaceId` and `root`, where `root` is capped at 1,024 characters.

This is useful when the extension discovers multiple repositories but needs to confirm which ones the bridge trusts.

**Section sources**
- [bridge.ts:150-170](file://packages/contracts/src/bridge.ts#L150-L170)
- [bridge.ts:370-410](file://packages/contracts/src/bridge.ts#L370-L410)

### Process Lifecycle: Launch and Stop
The `process.launch` and `process.stop` operations manage long-lived child processes.

#### Process Launch
- Request: `{ id, command: "process.launch", payload: { workspaceId, env, approval } }`
- Success response: `{ status: "ok", payload: { processId, pid, startedAt } }`

Validation rules:

Rule | Detail
---|---
Workspace identity | `workspaceId` must match an approved workspace
Environment names | Every key must be present in `LAUNCH_ENV_ALLOWLIST`
Environment count | At most 32 variables
Environment size | Total name-plus-value byte length at most 16,384
Approval executable | Required, 1–4,096 characters
Approval arguments | Array of strings, each up to 1,024 characters, maximum 32 items
Approval working directory | Required, 1–4,096 characters

#### Process Stop
- Request: `{ id, command: "process.stop", payload: { processId } }`
- Success response: `{ status: "ok", payload: { processId, exitCode, signal } }`

`exitCode` and `signal` are nullable integers/strings because termination may occur without a normal exit code.

```mermaid
sequenceDiagram
  participant Client as "Extension"
  participant Bridge as "Bridge Server"
  participant Registry as "Workspace Registry"
  participant Child as "Child Process"

  Client->>Bridge: "process.launch{workspaceId, env, approval}"
  Bridge->>Registry: "Verify workspaceId"
  Registry-->>Bridge: "Approved workspace"
  Bridge->>Bridge: "Validate env against allowlist"
  Bridge->>Bridge: "Validate approval"
  Bridge->>Child: "Spawn with allowed env and approval"
  Child-->>Bridge: "Process started"
  Bridge-->>Client: "{processId, pid, startedAt}"
  Client->>Bridge: "process.stop{processId}"
  Bridge->>Child: "Terminate process"
  Child-->>Bridge: "Exit code or signal"
  Bridge-->>Client: "{processId, exitCode?, signal?}"
```

**Diagram sources**
- [bridge.ts:200-260](file://packages/contracts/src/bridge.ts#L200-L260)
- [bridge.ts:370-430](file://packages/contracts/src/bridge.ts#L370-L430)
- [server.test.ts:432-637](file://apps/local-agent-bridge/test/server.test.ts#L432-L637)

**Section sources**
- [bridge.ts:200-260](file://packages/contracts/src/bridge.ts#L200-L260)
- [server.test.ts:432-637](file://apps/local-agent-bridge/test/server.test.ts#L432-L637)

### Agent Lifecycle and Streaming Output
An agent is launched like a process but receives interactive standard input/output. The bridge owns the stdio boundary.

#### Agent Launch
- Request: `{ id, command: "agent.launch", payload: { workspaceId, env, approval } }`
- Success response: `{ status: "ok", payload: { agentId, pid, startedAt } }`

The payload type is identical to `ProcessLaunchPayload`; the difference is how the bridge attaches the child's stdin/stdout.

#### Agent Write
- Request: `{ id, command: "agent.write", payload: { agentId, line } }`
- No response is expected.
- `line` is limited to 32,768 characters.

#### Agent End Input
- Request: `{ id, command: "agent.endInput", payload: { agentId } }`
- Signals that no more input will be sent. Useful for CLIs that wait for EOF.

#### Agent Stop
- Request: `{ id, command: "agent.stop", payload: { agentId } }`
- Success response: `{ status: "ok", payload: { agentId, exitCode, signal } }`

#### Agent Events
The bridge pushes events independently of requests:

Event | Fields | Meaning
---|---|---
`agent.stdout` | `event`, `agentId`, `line` | Standard output from the agent
`agent.exit` | `event`, `agentId`, `exitCode`, `signal` | Agent terminated

```mermaid
sequenceDiagram
  participant Client as "Extension"
  participant Bridge as "Bridge Server"
  participant Agent as "Agent Process"

  Client->>Bridge: "agent.launch{env, approval}"
  Bridge->>Agent: "Spawn with stdio"
  Agent-->>Bridge: "stdout line"
  Bridge-->>Client: "{event:'agent.stdout', agentId, line}"
  Client->>Bridge: "agent.write{agentId, line}"
  Client->>Bridge: "agent.endInput{agentId}"
  Agent-->>Bridge: "exit"
  Bridge-->>Client: "{event:'agent.exit', agentId, exitCode?, signal?}"
```

**Diagram sources**
- [bridge.ts:220-330](file://packages/contracts/src/bridge.ts#L220-L330)
- [server.test.ts:843-907](file://apps/local-agent-bridge/test/server.test.ts#L843-L907)

**Section sources**
- [bridge.ts:220-330](file://packages/contracts/src/bridge.ts#L220-L330)
- [server.test.ts:843-907](file://apps/local-agent-bridge/test/server.test.ts#L843-L907)

### Git Operations

#### Git Status
- Request: `{ id, command: "git.status", payload: { workspaceId } }`
- Success response: `{ status: "ok", payload: { workspaceId, repositoryRoot, branch, head } }`

`branch` and `head` may be null when the workspace is not a valid Git repository or cannot report its current state.

#### Git Identity
- Request: `{ id, command: "git.identity", payload: { workspaceId } }`
- Success response: `{ status: "ok", payload: { workspaceId, identity } }`

Unlike `git.status`, which reports checked-out state, `git.identity` answers which repository this is and whether it is sufficient for linking. Remote URLs returned here are canonical, because the bridge is the last place credential-bearing remotes exist.

#### Git Diff
- Request: `{ id, command: "git.diff", payload: { workspaceId, sessionId, laneId, baseCommit, headCommit? } }`
- Success response: `{ status: "ok", payload: { workspaceId, sessionId, laneId, baseCommit, changedPaths, fileCount, insertions, deletions, binaryFiles } }`

`headCommit` is optional. When absent, the diff compares against the working tree. When present, it compares two commits, which is important for published snapshots that may have no working tree.

```mermaid
flowchart TD
  Start["Receive git.status or git.identity"] --> ValidateWorkspace["Validate workspaceId"]
  ValidateWorkspace --> IsRepo{"Workspace is a Git repository?"}
  IsRepo -->|No| ReturnNull["Return null branch/head"]
  IsRepo -->|Yes| ReadState["Read Git state"]
  ReadState --> Status{"Operation"}
  Status -->|"git.status"| StatusResult["Return repositoryRoot, branch, head"]
  Status -->|"git.identity"| IdentityResult["Return canonical identity"]
  StatusResult --> Done["Respond ok"]
  IdentityResult --> Done
  ReturnNull --> Done
```

**Diagram sources**
- [bridge.ts:330-370](file://packages/contracts/src/bridge.ts#L330-L370)
- [git.ts:1-120](file://packages/contracts/src/git.ts#L1-L120)
- [server.test.ts:637-776](file://apps/local-agent-bridge/test/server.test.ts#L637-L776)

**Section sources**
- [bridge.ts:330-370](file://packages/contracts/src/bridge.ts#L330-L370)
- [git.ts:1-120](file://packages/contracts/src/git.ts#L1-L120)
- [server.test.ts:637-776](file://apps/local-agent-bridge/test/server.test.ts#L637-L776)

### Practical Connection Examples

#### Establishing a Bridge Connection
1. Read the bridge session file named `session.json`.
2. Extract `socketPath`, `token`, `protocolVersion`, `bridgeVersion`, and `workspaces`.
3. Connect to `socketPath` using a Unix domain socket.
4. Send a handshake request with the stored token and the desired `protocolVersion`.
5. Verify that the response's `payload.protocolVersion` equals the server-selected value.
6. Use the returned `workspaces` as the authoritative list of repositories this connection may access.

#### Launching an Agent Safely
1. Ask the user to approve the exact executable, arguments, and working directory.
2. Build an environment object containing only allowlisted keys such as `PATH`, `HOME`, `TMPDIR`, provider config roots, locale, and time zone.
3. Do not include secrets, credentials, `GIT_*` variables, or loader injection variables.
4. Send `agent.launch` with the same approval object that was shown to the user.
5. Stream `agent.write` calls until `agent.endInput` is sent.
6. Handle `agent.stdout` events and terminate with `agent.stop` when appropriate.

#### Executing Safe Git Operations
1. After handshake, call `git.status` with the selected `workspaceId`.
2. Use `repositoryRoot` only as context; do not construct arbitrary shell commands from it.
3. For diffs, prefer `git.diff` with explicit `baseCommit` and optional `headCommit`.
4. Treat non-`ok` results and null fields as signals to stop automated changes.

**Section sources**
- [bridge.ts:150-170](file://packages/contracts/src/bridge.ts#L150-L170)
- [bridge.ts:200-330](file://packages/contracts/src/bridge.ts#L200-L330)
- [bridge.ts:330-370](file://packages/contracts/src/bridge.ts#L330-L370)
- [server.test.ts:189-360](file://apps/local-agent-bridge/test/server.test.ts#L189-L360)
- [server.test.ts:432-637](file://apps/local-agent-bridge/test/server.test.ts#L432-L637)
- [server.test.ts:637-776](file://apps/local-agent-bridge/test/server.test.ts#L637-L776)

## Security Model

### Allowlisted Environment Variables
The bridge deliberately does not inherit the parent process environment. A launch declares its entire environment, and every variable name must appear in `LAUNCH_ENV_ALLOWLIST`.

Allowed categories include:

Category | Example Keys | Purpose
---|---|---
Executable search | `PATH`, `PATHEXT`, `COMSPEC` | Allows the system to find tools
Windows roots | `SYSTEMROOT`, `WINDIR` | Windows-specific tool discovery
Home and temporary space | `HOME`, `USERPROFILE`, `TMPDIR`, `TEMP`, `TMP` | Provider configuration and scratch files
Locale and time | `LANG`, `LC_ALL`, `TZ` | Controls textual output behavior
Provider config roots | `XDG_CONFIG_HOME`, `OPENCODE_CONFIG`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` | Lets providers locate their own configuration
Application data | `APPDATA`, `LOCALAPPDATA`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` | Non-secret application state

Variables considered unsafe or unnecessary are excluded, including credential-bearing variables, loader injection variables such as `NODE_OPTIONS` or dynamic loader preloads, and `GIT_*` variables that could redirect repository access.

### Approval Integrity
The executable, arguments, and working directory live once inside `approval`. This prevents the scenario where a caller approves one command but the bridge runs another.

### Workspace Containment
All workspace-scoped operations validate `workspaceId` against the registered set of approved workspaces. The bridge does not accept arbitrary filesystem paths from callers for Git operations.

### Frame Budgeting
The following limits ensure that validation failures remain small and do not themselves cause resource exhaustion:

Limit | Value | Applies To
---|---|---
Frame size | 65,536 bytes | All IPC frames
Workspace roots | 1,024 characters | `bridgeWorkspaceSchema.root`
Workspace list | 16 entries | Handshake and workspace-list results
Agent output line | 32,768 characters | `agentOutputEvent.line` and `agentWritePayload.line`
Environment variables | 32 | Launch environment
Environment total size | 16,384 characters | Name plus value lengths
Error detail keys | 32 | `errorEnvelope.details`
Error detail serialized size | 4,096 bytes | `errorEnvelope.details`
Error message length | 500 characters | `errorEnvelope.message`

```mermaid
flowchart TD
  Input["Incoming request or event"] --> FrameSize["Check BRIDGE_MAX_MESSAGE_BYTES"]
  FrameSize --> PayloadSchema["Validate Zod schema"]
  PayloadSchema --> EnvAllowlist{"Environment allowlist?"}
  EnvAllowlist -->|No| RejectEnv["Reject as invalid_request"]
  EnvAllowlist -->|Yes| ApprovalCheck["Check approval integrity"]
  ApprovalCheck --> WorkspaceCheck["Check workspaceId"]
  WorkspaceCheck --> AllowedOp{"Operation allowed?"}
  AllowedOp -->|No| Forbidden["Reject as forbidden or unauthorized"]
  AllowedOp -->|Yes| Execute["Execute safely"]
  Execute --> Response["Return ok or bounded error"]
```

**Diagram sources**
- [bridge.ts:30-120](file://packages/contracts/src/bridge.ts#L30-L120)
- [bridge.ts:200-330](file://packages/contracts/src/bridge.ts#L200-L330)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

**Section sources**
- [bridge.ts:30-120](file://packages/contracts/src/bridge.ts#L30-L120)
- [bridge.ts:200-330](file://packages/contracts/src/bridge.ts#L200-L330)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [server.test.ts:460-506](file://apps/local-agent-bridge/test/server.test.ts#L460-L506)

## Error Handling
Errors are returned through the standardized `errorEnvelope` shape.

### Error Codes
Code | Meaning
---|---
`unauthorized` | Missing or invalid authentication, such as a command before handshake
`forbidden` | Operation denied by policy
`not_found` | Request references something that does not exist
`invalid_request` | Payload failed schema validation
`conflict` | Request conflicts with current state
`rate_limited` | Rate limiting applies
`unsupported` | Protocol version or capability is not supported
`internal` | Unexpected server-side failure

### Git-Specific Errors
When Git operations fail, the bridge may return a generic error code and include structured information under `details`. Git-related classification codes include:

Code | Meaning
---|---
`git_dirty` | Repository has uncommitted changes
`git_missing` | Repository or required object is missing
`git_stale` | Expected base commit is stale
`git_unsafe` | Path or branch is unsafe
`git_recovery_required` | Recovery procedure is needed

### Validation Failures
Schema validation errors raise `ContractValidationError`, whose issues contain only the failing field path and the schema's static message. Rejected values, repository contents, prompts, and secrets are not included in these errors.

### Error Envelope Constraints
- `message` is bounded to 500 characters.
- `details` is bounded to 32 keys and 4,096 serialized bytes.
- If `details` cannot be serialized within those bounds, the envelope itself is rejected.

```mermaid
flowchart TD
  Handler["Bridge handler"] --> TryOp["Try operation"]
  TryOp --> Ok{"Success?"}
  Ok -->|Yes| OkResponse["Return {status: 'ok', payload}"]
  Ok -->|No| Classify["Classify error"]
  Classify --> Generic{"Known generic code?"}
  Generic -->|Yes| GenericErr["Map to ErrorCode"]
  Generic -->|No| Internal["Use internal"]
  GenericErr --> Details["Build bounded details"]
  Internal --> Details
  Details --> ErrResponse["Return {status: 'error', error}"]
```

**Diagram sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [bridge.ts:370-494](file://packages/contracts/src/bridge.ts#L370-L494)

**Section sources**
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)
- [bridge.ts:370-494](file://packages/contracts/src/bridge.ts#L370-L494)

## Architecture Overview
The bridge separates trust boundaries:

- The extension owns the user-facing approval UI and collects the approved command.
- The bridge owns process execution, stdio, workspace resolution, and Git access.
- The contracts package defines the immutable wire schema so both sides validate the same shapes.
- Tests exercise real Unix sockets, NDJSON framing, environment allowlists, and Git workflows.

```mermaid
graph TB
  subgraph "Trusted Client Boundary"
    Extension["VS Code Extension"]
  end

  subgraph "Bridge Boundary"
    Server["Bridge Server"]
    Contracts["Contracts"]
    WS["Workspace Registry"]
    PR["Process Registry"]
    GO["Git Operations"]
  end

  subgraph "System Boundary"
    Socket["Unix Socket"]
    OS["Operating System"]
    Git["Git"]
    Child["Approved Child Process"]
  end

  Extension --> Socket
  Socket --> Server
  Server --> Contracts
  Server --> WS
  Server --> PR
  Server --> GO
  Server --> Child
  GO --> Git
  Child --> OS
```

**Diagram sources**
- [bridge.ts:1-120](file://packages/contracts/src/bridge.ts#L1-L120)
- [server.test.ts:110-188](file://apps/local-agent-bridge/test/server.test.ts#L110-L188)

## Troubleshooting Guide

### Symptom: Connection Refused Immediately
Possible causes:
- Wrong `socketPath`.
- Bridge process is not running.
- Session file points to an old bridge.

Checks:
- Confirm `session.json` exists and is readable.
- Verify the bridge PID matches the running process.
- Confirm the extension and bridge run under the same user where applicable.

### Symptom: Handshake Fails with Unauthorized
Possible causes:
- Wrong token.
- Request sent before handshake.
- Stale session token.

Checks:
- Ensure the first frame is a `handshake` request.
- Compare the stored token with the bridge's configured token.
- Restart the bridge if the session file is stale.

### Symptom: Unsupported Protocol Version
Possible causes:
- Client and bridge disagree on `protocolVersion`.
- Client sends a newer version than the bridge supports.

Checks:
- Compare `payload.protocolVersion` with `BRIDGE_PROTOCOL_VERSION`.
- Update either the extension or the bridge to compatible versions.

### Symptom: Launch Rejected Because Environment Variable Is Not Allowlisted
Possible causes:
- Caller added a custom environment variable.
- Secret or credential leaked into the environment object.

Checks:
- Inspect every key in the launch environment.
- Remove variables not in `LAUNCH_ENV_ALLOWLIST`.
- Remember that unknown keys are rejected entirely rather than filtered.

### Symptom: Agent Output Stops Before Completion
Possible causes:
- Output line exceeds `AGENT_MAX_LINE_LENGTH`.
- Client did not send `agent.endInput` when the agent expects EOF.
- Agent exited unexpectedly.

Checks:
- Treat lines near 32,768 characters carefully.
- Send `agent.endInput` after all prompt input is written.
- Listen for `agent.exit` to detect unexpected termination.

### Symptom: Git Status Returns Null Branch or Head
Possible causes:
- Workspace is not a Git repository.
- Repository metadata is incomplete.

Checks:
- Confirm `workspaceId` maps to a Git-initialized directory.
- Treat null fields as read-only state, not as a reason to write.

### Debugging Techniques
- Log the raw NDJSON frames around failures, including request `id` and response `id`.
- Record whether the error is a contract validation failure or a business logic failure.
- Preserve `correlationId` when available.
- Keep logs free of payload secrets, repository content, and prompts.
- Reproduce with minimal environment variables to isolate allowlist problems.
- Use the test client pattern: connect to a real socket, split on newline, parse JSON, and assert response structure.

**Section sources**
- [server.test.ts:189-360](file://apps/local-agent-bridge/test/server.test.ts#L189-L360)
- [server.test.ts:460-506](file://apps/local-agent-bridge/test/server.test.ts#L460-L506)
- [server.test.ts:637-776](file://apps/local-agent-bridge/test/server.test.ts#L637-L776)
- [errors.ts:1-95](file://packages/contracts/src/errors.ts#L1-L95)

## Conclusion
CodeHaven's bridge IPC protocol is a constrained, schema-validated channel between the extension and a local bridge process. Its security model relies on explicit approvals, a closed environment allowlist, workspace containment, bounded frames, and strict Zod-based validation. Agents and processes are managed through typed lifecycle commands, while Git operations are exposed as read-only or controlled operations scoped to approved workspaces. Clients should treat validation failures, null fields, and non-`ok` results as signals to stop automation and surface meaningful information to the user.