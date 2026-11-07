# User Workflow

<cite>
**Referenced Files in This Document**
- [launch-gate.ts](file://apps/desktop-extension/src/session/launch-gate.ts)
- [launch-approval.ts](file://apps/desktop-extension/src/session/launch-approval.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [agent-start.ts](file://apps/desktop-extension/src/session/agent-start.ts)
- [mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [server.ts](file://apps/local-agent-bridge/src/server.ts)
- [auth.ts](file://apps/local-agent-bridge/src/auth.ts)
- [bridge.ts](file://packages/contracts/src/bridge.ts)
- [capabilities.ts](file://packages/contracts/src/capabilities.ts)
- [index.ts](file://packages/contracts/src/index.ts)
- [launch-gate.test.ts](file://apps/desktop-extension/test/launch-gate.test.ts)
- [launch-approval.test.ts](file://apps/desktop-extension/test/launch-approval.test.ts)
- [2026-10-28-e8.2a-approval.md](file://docs/evidence/2026-10-28-e8.2a-approval.md)
- [2026-10-28-e8.2-gate-0.md](file://docs/evidence/2026-10-28-e8.2-gate-0.md)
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
This document explains the user-facing workflow components that control whether and how agents run, how risky operations require explicit consent, how credentials are handled, and how accounts and workspace membership participate in the system. The key ideas are:

- **Launch gates** prevent any child process from starting unless a user has approved the exact command.
- **Approval flows** present only safe, non-sensitive information to the user and treat dismissal as denial.
- **Credential management** separates network authentication tokens from local bridge secrets and avoids logging or echoing sensitive values.
- **Account handling** uses device sessions, access tokens, refresh tokens, workspace binding, and role-based permissions.
- **Policy integration** is expressed through capability flags, launch environment allowlists, and structured approval contracts.

These components span the desktop extension (user experience and policy enforcement), the local agent bridge (local IPC and process execution), and shared contracts (types, schemas, and protocol rules).

## Project Structure
The relevant user workflow code lives across four layers:

| Layer | Responsibility | Key files |
|---|---|---|
| Desktop extension UI seam | Presents approvals, collects input, renders status and mission control | `host.ts`, `launch-approval.ts`, `launch-gate.ts` |
| Desktop session orchestration | Builds memory previews, starts lanes, and enforces launch gating | `agent-start.ts`, `mission-control.ts` |
| Local agent bridge | Authenticates IPC connections, validates requests, and launches processes | `server.ts`, `auth.ts` |
| Contracts | Defines shared types, validation schemas, environment policies, and agent capabilities | `bridge.ts`, `capabilities.ts`, `index.ts` |

```mermaid
graph TB
  subgraph "Desktop Extension"
    Host["ShellHost<br/>UI seams"]
    Approval["Launch Approval<br/>Presentation and Decision"]
    Gate["Launch Gate<br/>Confirmed Process Port"]
    Session["Session Orchestration<br/>Agent Start and Mission Control"]
  end

  subgraph "Local Agent Bridge"
    BridgeServer["Bridge Server<br/>IPC Handler"]
    BridgeAuth["Bridge Auth<br/>Token Comparison"]
  end

  subgraph "Contracts"
    BridgeContract["Bridge Protocol<br/>Schemas and Policies"]
    Capabilities["Agent Capabilities<br/>States and Events"]
  end

  Host --> Approval
  Approval --> Gate
  Session --> Gate
  Gate --> BridgeServer
  BridgeServer --> BridgeAuth
  BridgeServer --> BridgeContract
  Session --> BridgeContract
  Session --> Capabilities
```

**Diagram sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

## Core Components
This section summarizes the five primary user-workflow components and their responsibilities.

### Launch Gate
The launch gate is the single wrapper around launching an agent process. It prevents direct calls to the underlying port and forces every launch through user confirmation.

Key properties:
- A denied launch throws `ApprovalDeniedError`.
- A refusal is represented as `{ ok: false, reason: "approval_denied" }`.
- The presentation shown to the user is frozen and does not include environment variables.
- The actual launch is rebuilt from the frozen presentation, so tampering with the caller's original arguments cannot change what runs.
- The most recent refusal can be inspected via `lastRefusal()`.

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-gate.test.ts:1-111](file://apps/desktop-extension/test/launch-gate.test.ts#L1-L111)

### Approval Flow
The approval flow separates three concerns:

1. **Presentation:** `presentLaunchApproval` builds a safe view containing only executable, ordered args, and cwd. Environment values are intentionally excluded.
2. **Decision:** `isApprovedChoice` treats only the exact approval label as acceptance; everything else, including dismissal, is denial.
3. **Execution:** `approveLaunch` compares the displayed command with the original request and forwards the full launch request, including environment, to the bridge seam.

Denial is pure and never contacts the bridge.

**Section sources**
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-approval.test.ts:1-97](file://apps/desktop-extension/test/launch-approval.test.ts#L1-L97)

### Shell Host Seam
The shell host is the boundary between application logic and the editor. For user workflows it exposes:

- Workspace trust checks.
- Status bar and view rendering.
- Context preview rendering.
- Secret storage through a `SecretStore`.
- User inputs such as text prompts, pickers, and launch approvals.

For launch approvals, the host receives the same safe presentation used by the gate and returns `true` only when the user explicitly chooses to run.

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)

### API Client and Account Handling
The API client handles server communication and defines the account model:

- `ApiSession` carries device identity, user identity, workspace binding, roles, access token, refresh token, and expiration times.
- `ApiMe` reports the current user and available workspaces.
- `ApiWorkspace` reports workspace identity, name, and role.
- Authentication methods include sign-in, getting current user info, selecting a workspace, refreshing tokens, signing out, and authenticated GET requests.
- Realtime tickets are short-lived, workspace-scoped tokens minted immediately before connection.

Failure kinds distinguish authorization problems (`unauthorized`, `forbidden`) from availability or data problems (`unavailable`, `malformed`).

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)

### Local Agent Bridge Authentication
The bridge authenticates local IPC connections using constant-time token comparison. This avoids timing side channels while comparing the expected token presented by the client.

**Section sources**
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

## Architecture Overview
The complete user workflow for starting an agent involves account authentication, workspace selection, memory preview, user approval, and guarded process launch.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Host as "ShellHost"
  participant Session as "Session Orchestration"
  participant ApiClient as "ApiClient"
  participant Bridge as "Local Agent Bridge"
  participant Gate as "Launch Gate"
  participant Approval as "Approval Presentation"

  User->>Host: Sign in
  Host->>ApiClient: signIn(email, password)
  ApiClient-->>Host: ApiSession

  User->>Host: Select workspace
  Host->>ApiClient: selectWorkspace(accessToken, workspaceId)
  ApiClient-->>Host: WorkspaceRole

  User->>Session: Start lane
  Session->>ApiClient: get(memory), agentStart(...)
  ApiClient-->>Session: Memory and session result

  Session->>Approval: presentLaunchApproval(request)
  Approval-->>Host: Safe presentation without env
  Host->>User: Show approval dialog
  User->>Host: Confirm or dismiss
  Host->>Gate: confirm(presentation)

  alt Approved
    Gate->>Bridge: launchProcess(approved command)
    Bridge-->>Gate: Process handle
  else Denied
    Gate-->>Session: ApprovalDeniedError
  end
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)

## Detailed Component Analysis

### Launch Gate System
The launch gate ensures that no agent process can start without going through a user decision point. Its design choices are important:

| Concern | Implementation |
|---|---|
| Single entry point | `createConfirmedProcessPort` wraps `AgentProcessPort.launch`. |
| Denial semantics | Throws `ApprovalDeniedError`; callers must handle it as a decision, not a generic error. |
| Refusal tracking | `lastRefusal()` returns `{ ok: false, reason: "approval_denied" }`. |
| Command safety | The presentation is frozen and arguments are copied. |
| Environment separation | The user approves the command, not the environment. Environment is forwarded separately after approval. |
| Rebuild guarantee | The inner launch is rebuilt from the frozen presentation rather than reused directly. |

```mermaid
flowchart TD
  Start(["Create Confirmed Process Port"]) --> Wrap["Wrap AgentProcessPort.launch"]
  Wrap --> Call["Caller invokes launch"]
  Call --> Freeze["Freeze args and build presentation"]
  Freeze --> Confirm{"User approves?"}
  Confirm -->|No| RecordRefusal["Record approval_denied refusal"]
  RecordRefusal --> ThrowError["Throw ApprovalDeniedError"]
  Confirm -->|Yes| ClearRefusal["Clear last refusal"]
  ClearRefusal --> Rebuild["Rebuild launch from frozen presentation"]
  Rebuild --> Forward["Call inner port.launch with args, cwd, env"]
  ThrowError --> End(["Exit Without Launching"])
  Forward --> End
```

**Diagram sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-gate.test.ts:1-111](file://apps/desktop-extension/test/launch-gate.test.ts#L1-L111)
- [2026-10-28-e8.2a-approval.md:1-187](file://docs/evidence/2026-10-28-e8.2a-approval.md#L1-L187)

### Approval Workflow
The approval workflow is designed to minimize risk while giving users clear control.

#### Presentation Model
The presentation contains exactly what the user should approve:

| Field | Purpose | Security Note |
|---|---|---|
| `executable` | Binary or script path being launched | Shown because the user needs to know what program runs. |
| `args` | Ordered argument array | Never flattened into a shell string; preserves quoting and structure. |
| `cwd` | Working directory | Shows context but not credential paths inside environment. |
| `env` | Deliberately absent from presentation | Environment may contain secrets and is forwarded only after approval. |

#### Decision Model
- Only the exact approval label counts as approval.
- Dismissal, cancellation, empty responses, and unknown buttons are denials.
- Denial is pure and makes no network or bridge call.

#### Execution Contract
When approved, the implementation verifies that the displayed command matches the original request before forwarding it to the bridge. This adds defense in depth to the construction-by-freezing approach used by the gate.

```mermaid
classDiagram
  class LaunchApprovalRequest {
    +string workspaceId
    +string executable
    +string[] args
    +string cwd
    +Record~string,string~ env
  }

  class LaunchApprovalPresentation {
    +string executable
    +string[] args
    +string cwd
  }

  class LaunchApprovalBridge {
    +launchProcess(input) Promise
  }

  class LaunchApprovalDecision {
    +status
  }

  LaunchApprovalRequest --> LaunchApprovalPresentation : "presentLaunchApproval"
  LaunchApprovalPresentation --> LaunchApprovalBridge : "approveLaunch"
  LaunchApprovalPresentation --> LaunchApprovalDecision : "denyLaunch"
```

**Diagram sources**
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)

**Section sources**
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-approval.test.ts:1-97](file://apps/desktop-extension/test/launch-approval.test.ts#L1-L97)

### Credential Management
Credentials appear in two distinct contexts:

| Context | Credential Type | Storage and Handling |
|---|---|---|
| Network authentication | Access token and refresh token | Sent in the `Authorization` header only; failures carry fixed messages and kinds. |
| Local IPC bridge | Handshake token | Compared using constant-time equality. |
| Editor secrets | Long-lived secrets | Accessed through `ShellHost.secrets`, intended for OS keychain use. |
| Agent environment | Launch environment variables | Allowlisted names and bounded size; no credential injection through inheritance. |

#### Network Token Rules
The API client enforces:

- Tokens travel only in the `Authorization` header.
- Paths are resolved against a configured origin and reject cross-origin destinations.
- Failures do not include request bodies, tokens, or paths.
- Failure kinds let callers choose user-visible behavior.

#### Bridge Token Rules
The bridge compares handshake tokens with `tokensMatch`, which uses `timingSafeEqual` and rejects mismatched lengths without throwing.

#### Launch Environment Policy
The contract defines an allowlist of permitted environment variable names, a maximum number of variables, and a total byte budget. Variables outside the allowlist make the launch invalid rather than being silently dropped.

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

### Account Handling and Workspace Membership
Account state is separated from runtime session state.

#### Account Model
- `ApiSession` represents a signed-in device bound to a workspace.
- `ApiMe` lists available workspaces and the current workspace binding.
- Roles come from the contracts and determine what a user can do within a workspace.

#### Lifecycle
1. Sign in with email and password.
2. Retrieve current user information.
3. Select a workspace.
4. Use the access token for subsequent requests.
5. Refresh the session when needed.
6. Sign out on demand.

#### Mission Control Membership
Mission Control models participants by user ID, role, join time, and optional removal time. Access can be revoked mid-session, and the surface distinguishes `revoked` from other permission states.

```mermaid
stateDiagram-v2
  [*] --> Unauthenticated
  Unauthenticated --> SignedIn : "signIn"
  SignedIn --> WorkspaceBound : "selectWorkspace"
  WorkspaceBound --> Active : "use accessToken"
  Active --> Refreshing : "refresh"
  Refreshing --> Active : "token refreshed"
  Active --> SignedOut : "signOut"
  WorkspaceBound --> Revoked : "access revoked"
  Revoked --> WorkspaceBound : "re-authenticate"
```

**Diagram sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

**Section sources**
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

### Agent Start Flow and Error Handling
The agent start flow merges server-side memory policy with local repository state and surfaces typed errors instead of throwing arbitrary exceptions.

#### Flow Steps
1. Fetch memories for the session from the API.
2. Parse and validate memory items.
3. Resolve anchor freshness locally.
4. Request the agent start package.
5. Attach local index hits to the package.
6. Return either a preview/package result or a failure.

#### Failure Kinds
| API failure kind | Mapped kind | Typical meaning |
|---|---|---|
| `unauthorized` | `refused` | Credential missing or invalid. |
| `forbidden` | `refused` | Insufficient permissions. |
| `not_found` | `refused` | Missing resource. |
| `unavailable` | `unavailable` | Server down or rate-limited. |
| Other malformed response | `malformed` | Response shape cannot be read safely. |

```mermaid
flowchart TD
  Start(["runAgentStart"]) --> FetchMemories["Fetch session memories"]
  FetchMemories --> Parse{"Parse successful?"}
  Parse -->|No| Malformed["Return malformed failure"]
  Parse -->|Yes| Freshness["Resolve anchor freshness"]
  Freshness --> StartAgent["Request agent start"]
  StartAgent --> Started{"Start successful?"}
  Started -->|No| Failure["Map API failure to failure result"]
  Started -->|Yes| AttachHits["Attach local index hits"]
  AttachHits --> Preview["Build preview and package"]
  Malformed --> End(["Typed Failure Result"])
  Failure --> End
  Preview --> Success(["Preview and Package"])
```

**Diagram sources**
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

**Section sources**
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)

### Policy Integration
Policy appears throughout the workflow as constraints rather than ad hoc checks.

| Policy Area | Mechanism |
|---|---|
| Agent capabilities | `agentCapabilitiesSchema` declares supported features such as approvals, cancellation, resume, hooks, and memory context. |
| Agent state | `agentStateSchema` includes `waiting-approval` as a distinct state. |
| Launch environment | `launchEnvSchema` allows only whitelisted variable names, bounded counts, and bounded total length. |
| Bridge approval | `bridgeApprovalSchema` keeps one copy of the approved command to prevent approval/command mismatch. |
| Bridge frames | Frame-level limits cap message size, workspace count, and workspace root length. |

**Section sources**
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [index.ts:1-200](file://packages/contracts/src/index.ts#L1-L200)

## Dependency Analysis
The following diagram shows how user workflow modules depend on each other and on shared contracts.

```mermaid
graph LR
  Host["host.ts"] --> Approval["launch-approval.ts"]
  Host --> Gate["launch-gate.ts"]
  Session["agent-start.ts"] --> ApiClient["api-client.ts"]
  Session --> BridgeContract["bridge.ts"]
  Session --> Capabilities["capabilities.ts"]
  Gate --> Approval
  BridgeServer["server.ts"] --> BridgeAuth["auth.ts"]
  BridgeServer --> BridgeContract
  BridgeServer --> Gate
```

**Diagram sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)
- [capabilities.ts:1-69](file://packages/contracts/src/capabilities.ts#L1-L69)

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [agent-start.ts:1-200](file://apps/desktop-extension/src/session/agent-start.ts#L1-L200)
- [server.ts:1-200](file://apps/local-agent-bridge/src/server.ts#L1-L200)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Performance Considerations
- **Approval latency:** User approval is synchronous from the perspective of the launch pipeline. UI responsiveness depends on the editor host implementation, not on this module.
- **Memory preview cost:** Agent start fetches memory, resolves freshness, searches the local index, and merges results. Heavy indexing or large repositories may affect perceived startup time.
- **Network latency:** API calls are unidirectional and non-retrying by design; retry policy belongs to higher-level orchestration or credential lifecycle management.
- **Bridge IPC overhead:** The bridge caps frame sizes and workspace counts to keep IPC payloads bounded.
- **Token comparison:** Constant-time token comparison adds negligible CPU cost compared to IPC and process creation.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Launch Failures
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Launch is denied | User dismissed or canceled the approval dialog. | Explain what command was shown and why approval is required. |
| `ApprovalDeniedError` is thrown | The gate received a denial. | Treat it as a user decision, not a system error. |
| Approval presentation lacks environment values | Intentional security design. | Do not expect `env` in the presentation; it is forwarded separately. |
| Approval command mismatch error | Displayed command differs from the original request. | Ensure the presentation is built from the same request and not mutated. |
| API returns `unauthorized` | Missing, expired, or invalid access token. | Refresh or re-sign in. |
| API returns `forbidden` | User lacks permission for the requested workspace or resource. | Change workspace or request appropriate access. |
| API returns `unavailable` | Server unreachable or rate-limited. | Retry later or check service health. |
| Bridge handshake fails | Invalid or mismatched bridge token. | Verify bridge initialization and token exchange. |

### Security Best Practices
- Never show environment variables in approval dialogs.
- Never log tokens, prompts, transcripts, diffs, or credential paths.
- Always compare bridge tokens in constant time.
- Validate all bridge payloads against the contract schemas.
- Restrict launch environment to the allowlist.
- Map API failures to user-safe kinds and messages.
- Keep secret access through the editor's secure store interface.

### Error Handling Patterns
- Use typed failure results instead of throwing domain-specific exceptions where possible.
- Distinguish authorization failures from availability failures.
- Preserve the exact command shown to the user when validating approvals.
- Treat user dismissal as denial, not as an exceptional condition.
- Avoid collapsing all errors into generic strings.

**Section sources**
- [launch-gate.ts:1-61](file://apps/desktop-extension/src/session/launch-gate.ts#L1-L61)
- [launch-approval.ts:1-94](file://apps/desktop-extension/src/session/launch-approval.ts#L1-L94)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [auth.ts:1-13](file://apps/local-agent-bridge/src/auth.ts#L1-L13)
- [bridge.ts:1-200](file://packages/contracts/src/bridge.ts#L1-L200)

## Conclusion
The user workflow in this codebase is built around three guarantees:

1. **No launch without consent.** The launch gate is the only way to start an agent process, and denial throws a deliberate error rather than proceeding.
2. **Consent is informed and safe.** The approval presentation excludes environment variables, freezes commands, rebuilds launches from approved values, and treats dismissal as denial.
3. **Credentials are isolated and validated.** Network tokens travel only in headers, bridge tokens are compared securely, launch environments are strictly allowlisted, and API failures are typed for safe user feedback.

For multi-user scenarios, account state is separate from session state, workspace membership is role-aware, and mission control reflects both active participation and revocation. Together, these components provide a foundation for secure, policy-driven agent execution with clear user control.

[No sources needed since this section summarizes without analyzing specific files]