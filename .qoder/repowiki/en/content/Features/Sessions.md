# Sessions

<cite>
**Referenced Files in This Document**   
- [apps/api/src/auth/sessions.ts](file://apps/api/src/auth/sessions.ts)
- [packages/collaboration-domain/src/session.ts](file://packages/collaboration-domain/src/session.ts)
- [apps/api/src/collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [apps/api/src/invitations.ts](file://apps/api/src/invitations.ts)
- [packages/contracts/src/schemas.ts](file://packages/contracts/src/schemas.ts)
- [apps/desktop-extension/src/session/api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [apps/desktop-extension/src/session/mission-control.ts](file://apps/desktop-extension/src/session/mission-control.ts)
- [apps/local-agent-bridge/src/session-file.ts](file://apps/local-agent-bridge/src/session-file.ts)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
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
CodeHaven’s session is a workspace-scoped collaborative workspace container. It groups people, lanes, plans, activity logs, comments, and snapshots around one bounded goal and one base commit that all participating lanes start from. A session is not the same as a Git repository: it is the human-facing collaboration boundary, while repositories provide version control underneath.

At runtime, sessions are created through authenticated API routes, joined by authorized participants, and used to coordinate agent-driven lanes. At rest, sessions carry identity, membership, state, timestamps, and audit metadata. The VS Code extension integrates with this surface through an API client, a bridge-local session file, and a “Mission Control” model that derives user-visible next actions from server-confirmed state.

This document explains:
- What a session contains and how it relates to workspaces and Git.
- How sessions are created, joined, ended, and closed.
- Who can act (roles, permissions, invitations).
- How the desktop extension creates, joins, and navigates sessions.
- The data flows, error handling patterns, and best practices for organizing sessions.

## Project Structure
The session feature spans several layers:

| Layer | Responsibility | Key Files |
|---|---|---|
| Domain model | Session record shape, validation, lifecycle primitives | `packages/collaboration-domain/src/session.ts` |
| API service | Authorization, persistence orchestration, lane coordination | `apps/api/src/collaboration-sessions.ts` |
| Device auth | Device-to-workspace sign-in and token issuance | `apps/api/src/auth/sessions.ts` |
| Invitations | Invite minting, preview, accept, revoke, regenerate | `apps/api/src/invitations.ts` |
| Contracts | Shared role and ID schemas | `packages/contracts/src/schemas.ts` |
| Desktop extension | API client, mission control model, UI derivation | `apps/desktop-extension/src/session/api-client.ts`, `apps/desktop-extension/src/session/mission-control.ts` |
| Local bridge | Secure local session file for bridge processes | `apps/local-agent-bridge/src/session-file.ts` |
| HTTP wiring | Route definitions, messages, port wiring | `apps/api/src/server.ts` |

```mermaid
graph TB
  Client["VS Code Extension"] --> ApiClient["Session API Client"]
  ApiClient --> Server["API Server"]
  Server --> SessionService["Collaboration Session Service"]
  Server --> InvitationService["Invitation Service"]
  SessionService --> Domain["Domain Session Model"]
  SessionService --> Ports["Ports / Storage"]
  Server --> AuthSessions["Device Session Service"]
  Client --> Bridge["Local Agent Bridge"]
  Bridge --> SessionFile["Session File on Disk"]
```

**Diagram sources**
- [apps/desktop-extension/src/session/api-client.ts:1-120](file://apps/desktop-extension/src/session/api-client.ts#L1-L120)
- [apps/api/src/server.ts:1-250](file://apps/api/src/server.ts#L1-L250)
- [apps/api/src/collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)
- [packages/collaboration-domain/src/session.ts:1-60](file://packages/collaboration-domain/src/session.ts#L1-L60)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)

**Section sources**
- [apps/api/src/collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)
- [packages/collaboration-domain/src/session.ts:1-60](file://packages/collaboration-domain/src/session.ts#L1-L60)
- [apps/desktop-extension/src/session/api-client.ts:1-120](file://apps/desktop-extension/src/session/api-client.ts#L1-L120)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)

## Core Components

### Session Record and Lifecycle
A session record represents:
- Workspace scope.
- Session identifier.
- Bounded shared goal.
- One base commit shared by lanes.
- Principals (users and their roles at join time).
- State (`open` or `closed`).
- Creation timestamp.

The domain layer validates inputs in order: principal identity, no duplicates, goal length, and base commit format. Creation returns an `open` session; closing is idempotent and does not mutate the original record.

```mermaid
flowchart TD
  Start(["Create session input"]) --> ValidatePrincipals["Validate principals and IDs"]
  ValidatePrincipals --> CheckDuplicates{"Duplicate principal?"}
  CheckDuplicates -->|Yes| RejectInvalid["Reject: invalid-session or duplicate-principal"]
  CheckDuplicates -->|No| ValidateGoal["Validate goal length"]
  ValidateGoal --> GoalValid{"Goal valid?"}
  GoalValid -->|No| RejectGoal["Reject: invalid-goal"]
  GoalValid --> ValidateBaseCommit["Validate base commit"]
  ValidateBaseCommit --> BaseValid{"Base commit valid?"}
  BaseValid -->|No| RejectBase["Reject: invalid-base-commit"]
  BaseValid --> BuildRecord["Build SessionRecord"]
  BuildRecord --> SetOpen["Set state to open"]
  SetOpen --> Done(["Return SessionRecord"])
```

**Diagram sources**
- [packages/collaboration-domain/src/session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

**Section sources**
- [packages/collaboration-domain/src/session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)

### Collaboration Session Service
The API session service is the single place where sessions are created, listed, read, ended, participant-managed, and used to coordinate lanes. It enforces:
- Authorization against live workspace membership.
- Open-state checks before mutating.
- Participant existence and removal rules.
- Lane joining, leaving, status updates, and worktree attachment.
- Audit recording for important mutations.

Rejections include `forbidden`, `not_found`, `already_exists`, `conflict`, `invalid`, `session_closed`, and `not_a_participant`.

**Section sources**
- [apps/api/src/collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [apps/api/src/collaboration-sessions.ts:201-595](file://apps/api/src/collaboration-sessions.ts#L201-L595)

### Device Session Service
Device sessions bind a device, user, workspace, and role to short-lived access tokens and refresh tokens. Signing in authorizes only if the stored membership exists, is not removed, and matches the requested role. Signing out revokes a single device; revoking all devices for a user clears every active device.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Auth as "Device Session Service"
  participant Membership as "Membership Store"
  participant Tokens as "Token Service"

  Client->>Auth: signIn(deviceId, userId, workspaceId, role)
  Auth->>Membership: findMembership(userId, workspaceId)
  Membership-->>Auth: membership or undefined
  Auth->>Auth: reject if removed or role mismatch
  Auth->>Tokens: issue(deviceId, userId, workspaceId, role)
  Tokens-->>Auth: issued tokens
  Auth-->>Client: signed-in result
```

**Diagram sources**
- [apps/api/src/auth/sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)

**Section sources**
- [apps/api/src/auth/sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)

### Invitation Service
Invitations allow adding users to a workspace without exposing credentials. Each invitation has:
- A hashed token.
- Workspace scope.
- Role granted on accept.
- Expiry.
- Maximum uses.
- Use count.

Minting returns the raw token once; only its hash is persisted. Acceptance atomically consumes the token and adds a membership with the invited role. Preview hides unusable invites and may include linked repository information. Revoke and regenerate protect against cross-workspace enumeration and stale regeneration.

**Section sources**
- [apps/api/src/invitations.ts:1-200](file://apps/api/src/invitations.ts#L1-L200)
- [apps/api/src/invitations.ts:201-237](file://apps/api/src/invitations.ts#L201-L237)

### Workspace Roles
Workspace roles are canonical and schema-enforced:
- `owner`
- `editor`
- `commenter`
- `viewer`

These roles determine what a member can do at the workspace level. Session participant roles are derived from live membership, never supplied by the caller, so a session role cannot exceed workspace permission.

**Section sources**
- [packages/contracts/src/schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [apps/api/src/collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)

## Architecture Overview
The session architecture separates authentication, authorization, business logic, storage, and presentation:

```mermaid
classDiagram
  class SessionRecord {
    +workspaceId
    +sessionId
    +goal
    +baseCommit
    +principals
    +state
    +createdAt
  }

  class CollaborationSessionService {
    +createSession()
    +listSessions()
    +readSession()
    +endSession()
    +addParticipant()
    +removeParticipant()
    +joinLane()
    +leaveLane()
    +setAgentStatus()
    +attachLaneWorktree()
    +readLanes()
  }

  class DeviceSessionService {
    +signIn()
    +signOut()
    +revokeAllForUser()
  }

  class InvitationService {
    +create()
    +preview()
    +accept()
    +revoke()
    +regenerate()
  }

  class ApiClient {
    +signIn()
    +me()
    +selectWorkspace()
    +refresh()
    +signOut()
    +agentStart()
    +joinLane()
    +appendLaneEvent()
    +readLaneEvents()
    +mintRealtimeTicket()
    +openEventStream()
  }

  MissionControlModel <.. ApiClient : "derives presentation"
  CollaborationSessionService --> SessionRecord : "validates via domain"
  CollaborationSessionService --> DeviceSessionService : "uses auth"
  CollaborationSessionService --> InvitationService : "shares workspace membership"
```

**Diagram sources**
- [packages/collaboration-domain/src/session.ts:1-137](file://packages/collaboration-domain/src/session.ts#L1-L137)
- [apps/api/src/collaboration-sessions.ts:1-595](file://apps/api/src/collaboration-sessions.ts#L1-L595)
- [apps/api/src/auth/sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [apps/api/src/invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)
- [apps/desktop-extension/src/session/api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [apps/desktop-extension/src/session/mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

## Detailed Component Analysis

### Session Lifecycle
A session moves through these meaningful states and transitions:

| Transition | Trigger | Conditions | Result |
|---|---|---|---|
| Created | Authorized user calls session creation | Valid workspace membership, valid session ID, valid domain input | Open session with creator as first participant |
| Joined | Authorized participant attaches a lane | Session is open; actor is a participant | Lane registered with initial idle status |
| Left | Lane actor leaves | Lane belongs to session and actor owns lane | Lane marked left; idempotent |
| Ended | Authorized user ends session | Session is open | Session closed; existing lanes are not automatically released |
| Closed | Persistent state after end | Already closed or newly closed | No new plan work; durable events may still arrive |

```mermaid
stateDiagram-v2
  [*] --> Open : "createSession"
  Open --> Closed : "endSession"
  Closed --> Closed : "closeSession retry"
  note right of Open : "Participants can join lanes<br/>Plan work may proceed"
  note right of Closed : "Existing lanes remain readable<br/>New plan work is refused"
```

**Diagram sources**
- [packages/collaboration-domain/src/session.ts:100-137](file://packages/collaboration-domain/src/session.ts#L100-L137)
- [apps/api/src/collaboration-sessions.ts:201-360](file://apps/api/src/collaboration-sessions.ts#L201-L360)

**Section sources**
- [packages/collaboration-domain/src/session.ts:100-137](file://packages/collaboration-domain/src/session.ts#L100-L137)
- [apps/api/src/collaboration-sessions.ts:201-360](file://apps/api/src/collaboration-sessions.ts#L201-L360)

### Invitation Workflow
Invitations flow through mint → share → preview → accept → membership.

```mermaid
sequenceDiagram
  participant Owner as "Workspace Owner"
  participant InvitationService as "Invitation Service"
  participant Storage as "Invitation Store"
  participant Membership as "Membership Store"
  participant Recipient as "Recipient"

  Owner->>InvitationService: create(workspaceId, role, expiresAt, maxUses)
  InvitationService->>Storage: save hashed token
  InvitationService-->>Owner: return raw token once

  Recipient->>InvitationService: preview(token)
  InvitationService-->>Recipient: workspace info or none

  Recipient->>InvitationService: accept(token, userId)
  InvitationService->>Storage: atomic consume
  Storage-->>InvitationService: consumed invitation
  InvitationService->>Membership: addMembership(invited role)
  InvitationService-->>Recipient: success
```

**Diagram sources**
- [apps/api/src/invitations.ts:1-200](file://apps/api/src/invitations.ts#L1-L200)

**Section sources**
- [apps/api/src/invitations.ts:1-200](file://apps/api/src/invitations.ts#L1-L200)

### Permission Model
Permissions are layered:

1. **Authentication**: Device sign-in binds a device, user, workspace, and role to tokens.
2. **Workspace membership**: Live membership determines whether a user exists, is active, and holds a workspace role.
3. **Session authorization**: Operations check workspace-level actions such as `session.create`, `session.read`, `session.update`, and `session.end`.
4. **Session membership**: Joining a lane requires being a participant of that session.
5. **Lane ownership**: Only the lane actor can leave or update its agent status.
6. **Role ceiling**: Session participant roles are read from live membership; callers cannot elevate themselves.

The supported workspace roles are `owner`, `editor`, `commenter`, and `viewer`.

**Section sources**
- [apps/api/src/auth/sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [apps/api/src/collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [packages/contracts/src/schemas.ts:1-20](file://packages/contracts/src/schemas.ts#L1-L20)

### REST API Endpoints for Sessions
The session feature is exposed through the API server. Based on the service contracts and route wiring, the relevant endpoints are:

| Endpoint | Method | Purpose | Authentication | Authorization |
|---|---:|---|---|---|
| `/v1/auth/signin` | POST | Sign in a device and bind it to a workspace | None | Requires valid credentials; validates membership role |
| `/v1/auth/me` | GET | Read current user, selected workspace, and available workspaces | Access token | None beyond authentication |
| `/v1/auth/select-workspace` | POST | Bind the current device to another workspace | Access token | Requires membership in target workspace |
| `/v1/auth/refresh` | POST | Refresh access and refresh tokens | Refresh token | Validates token ownership |
| `/v1/auth/signout` | POST | Revoke the current device session | Access token | Matches device context |
| `/v1/collaboration/sessions` | POST | Create a session | Access token | `session.create` |
| `/v1/collaboration/sessions` | GET | List sessions in a workspace | Access token | `session.read` |
| `/v1/collaboration/sessions/:id` | GET | Read a session and its participants | Access token | `session.read` |
| `/v1/collaboration/sessions/:id/end` | POST | End a session | Access token | `session.end` |
| `/v1/collaboration/sessions/:id/participants` | POST | Add a participant | Access token | `session.update` |
| `/v1/collaboration/sessions/:id/participants/:userId` | DELETE | Remove a participant | Access token | `session.update` |
| `/v1/collaboration/sessions/:id/lane` | POST | Join a lane | Access token | `session.update`; must be a participant |
| `/v1/collaboration/sessions/:id/lane/:laneId/leave` | POST | Leave a lane | Access token | Lane owner and `session.update` |
| `/v1/collaboration/sessions/:id/lane/:laneId/status` | PUT | Update agent status | Access token | Lane owner and `session.update` |
| `/v1/collaboration/sessions/:id/lane/:laneId/worktree` | POST | Attach lane worktree metadata | Access token | Lane owner and `session.update` |
| `/v1/collaboration/sessions/:id/lanes` | GET | Read lanes in a session | Access token | `session.read` |

Response behavior follows the service rejections:
- `forbidden`: actor lacks workspace permission.
- `not_found`: session or resource unavailable.
- `already_exists`: session ID taken or lane claim conflict.
- `conflict`: stale operation or closed-state mutation.
- `invalid`: malformed input.
- `session_closed`: mutation attempted on a closed session.
- `not_a_participant`: lane action by non-participant.

Error messages are fixed and safe; they avoid leaking tokens, paths, prompts, transcripts, or environment values.

**Section sources**
- [apps/api/src/server.ts:1-250](file://apps/api/src/server.ts#L1-L250)
- [apps/api/src/collaboration-sessions.ts:1-595](file://apps/api/src/collaboration-sessions.ts#L1-L595)

### Invitation Management Endpoints
Invitation endpoints operate over workspace-scoped invite tokens:

| Endpoint | Method | Purpose | Authentication | Notes |
|---|---:|---|---|---|
| `/v1/invitation` | POST | Mint an invitation | Access token | Returns raw token once; stores only hash |
| `/v1/invitation/:token` | GET | Preview invitation | None | Unusable invites return no information |
| `/v1/invitation/:token/accept` | POST | Accept invitation | Access token | Atomic consume and membership grant |
| `/v1/invitation/:invitationId/revoke` | POST | Revoke invitation | Access token | Workspace-scoped ownership check |
| `/v1/invitation/:invitationId/regenerate` | POST | Regenerate invitation | Access token | Revokes old token, keeps scope |

Acceptance grants the exact role recorded in the invitation, never a caller-supplied role.

**Section sources**
- [apps/api/src/invitations.ts:1-237](file://apps/api/src/invitations.ts#L1-L237)

### VS Code Extension Integration
The desktop extension integrates with sessions through three layers:

1. **API client**: Network-bound, credential-safe client that talks to the server.
2. **Bridge session file**: Local secure file used by the bridge process.
3. **Mission Control model**: Pure model deriving UI rows and next actions from server state.

#### API Client Responsibilities
- Authenticate and select a workspace.
- Refresh credentials.
- Start an agent with a session goal and memory package.
- Join lanes, append durable events, replay events.
- Mint realtime tickets and open event streams.
- Enforce three security rules:
  - Token travels only in the `Authorization` header.
  - Paths resolve against the configured origin.
  - Failures are typed and safe to display.

#### Bridge Session File
The bridge writes a session file with restrictive permissions:
- Directory mode `0700`.
- File mode `0600`.
- Existing symlink replaced.
- Content validated against the contract schema.

#### Mission Control Model
Mission Control derives:
- Connection state.
- Session, participants, lanes, plan, activity, comments, presence.
- Next actionable recommendation.

It deliberately excludes private agent content such as prompts, transcripts, diffs, shell output, completions, source excerpts, and environment values.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Extension as "VS Code Extension"
  participant ApiClient as "Session API Client"
  participant Server as "API Server"
  participant Bridge as "Local Agent Bridge"
  participant MissionControl as "Mission Control Model"

  User->>Extension: Sign in and select workspace
  Extension->>ApiClient: signIn()
  ApiClient->>Server: POST /v1/auth/signin
  Server-->>ApiClient: ApiSession
  Extension->>ApiClient: selectWorkspace()
  ApiClient->>Server: POST /v1/auth/select-workspace
  Server-->>ApiClient: workspace binding

  User->>Extension: Create or join session
  Extension->>ApiClient: agentStart()
  ApiClient->>Server: POST /v1/agent-start
  Server-->>ApiClient: AgentStartMemoryPackage

  Extension->>Bridge: writeSessionFile(session)
  Bridge-->>Extension: session file path

  Extension->>MissionControl: buildSnapshot(server state)
  MissionControl-->>Extension: next action and sections
```

**Diagram sources**
- [apps/desktop-extension/src/session/api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [apps/desktop-extension/src/session/mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

**Section sources**
- [apps/desktop-extension/src/session/api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [apps/local-agent-bridge/src/session-file.ts:1-41](file://apps/local-agent-bridge/src/session-file.ts#L1-L41)
- [apps/desktop-extension/src/session/mission-control.ts:1-200](file://apps/desktop-extension/src/session/mission-control.ts#L1-L200)

### Relationship Between Sessions and Workspaces
A session always belongs to one workspace, but it is not a workspace:
- A workspace defines membership, roles, and repository linkage.
- A session defines a bounded collaborative task within that workspace.
- Multiple sessions can exist in one workspace.
- Invitations grant workspace membership; session participation is separate.
- Ending a session closes the collaboration container but does not delete the workspace or repository.

Best practice: use one session per bounded goal, even when multiple lanes collaborate. Keep goals concise and base commits explicit so collaborators understand the shared starting point.

**Section sources**
- [packages/collaboration-domain/src/session.ts:1-60](file://packages/collaboration-domain/src/session.ts#L1-L60)
- [apps/api/src/invitations.ts:1-120](file://apps/api/src/invitations.ts#L1-L120)

### Relationship Between Sessions and Git Repositories
A session anchors collaboration around a `baseCommit`. Lanes may attach worktree metadata describing branch, label, or checkout state, but the session itself does not own Git history. Version control remains the responsibility of the repository layer. Important boundaries:
- The session base commit is a shared reference point, not a mutable working tree.
- Lane worktree metadata is validated but kept separate from private agent payloads.
- Ending a session stops new session-level work; lane release or checkpoint behavior belongs to the coordination engine, not the session service.
- Snapshots and commits use the session ID for traceability, but the session is not a Git object.

**Section sources**
- [packages/collaboration-domain/src/session.ts:1-60](file://packages/collaboration-domain/src/session.ts#L1-L60)
- [apps/api/src/collaboration-sessions.ts:360-595](file://apps/api/src/collaboration-sessions.ts#L360-L595)

## Dependency Analysis
The session feature depends on stable contracts and clearly separated services:

```mermaid
graph LR
  Contracts["Contracts Schemas"] --> Domain["Domain Session Model"]
  Contracts --> ApiClient["Desktop API Client"]
  Contracts --> Server["API Server"]
  Auth["Device Session Service"] --> Server
  Invitation["Invitation Service"] --> Server
  SessionService["Collaboration Session Service"] --> Server
  Domain --> SessionService
  Server --> SessionService
  Server --> Invitation
```

**Diagram sources**
- [packages/contracts/src/schemas.ts:1-92](file://packages/contracts/src/schemas.ts#L1-L92)
- [apps/api/src/collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)
- [apps/api/src/invitations.ts:1-120](file://apps/api/src/invitations.ts#L1-L120)
- [apps/desktop-extension/src/session/api-client.ts:1-120](file://apps/desktop-extension/src/session/api-client.ts#L1-L120)

Key dependency properties:
- The domain model is pure and reusable by tests and services.
- The API service centralizes authorization instead of scattering it across routes.
- Workspace membership is consulted live, preventing stale token roles from granting excess power.
- The desktop client is isolated from bridge IPC, keeping network credentials separate from local Git/process transport.

**Section sources**
- [apps/api/src/collaboration-sessions.ts:1-120](file://apps/api/src/collaboration-sessions.ts#L1-L120)
- [apps/desktop-extension/src/session/api-client.ts:1-120](file://apps/desktop-extension/src/session/api-client.ts#L1-L120)

## Performance Considerations
- Live membership lookup occurs on each session operation. This costs an indexed lookup per call but ensures immediate effect of demotions and revocations.
- Session creation uses a single-port insert for session plus participant, avoiding race conditions between read and write.
- Lane join handles conflicts by returning the existing lane when appropriate, reducing unnecessary retries.
- The API client performs no retry, queue, or cache; those belong to higher-level credential or streaming clients.
- Mission Control builds presentations from immutable snapshots with deterministic ordering and bounded lists, limiting UI churn.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Errors and Resolutions
| Symptom | Likely Cause | Resolution |
|---|---|---|
| `not_found` when signing in | Workspace membership missing or removed | Verify account is still a member; ask workspace owner for access |
| `forbidden` when creating a session | Actor lacks `session.create` | Confirm workspace role permits creation |
| `session_closed` | Attempted mutation on a closed session | Open a new session; read-only history remains available |
| `already_exists` | Session ID reused or lane claim conflict | Pick another session ID or confirm lane ownership |
| `not_a_participant` | Lane action by someone not added to the session | Add the user as a participant first |
| Invitation preview returns nothing | Invitation expired, revoked, exhausted, or unknown | Treat as unknown; do not expose which condition failed |
| Bridge cannot read session file | Invalid JSON or wrong schema | Re-write using the bridge helper; verify contract schema |
| Realtime ticket unsupported | Deployment lacks signing key | Treat as unsupported; fall back to polling if required |

### Error Handling Patterns
- Fixed, user-facing messages replace internal details.
- Typed failures let callers distinguish authentication, authorization, availability, rate limits, validation, parsing, and unsupported features.
- Idempotent operations such as closing a session, leaving a lane, and accepting an invitation prevent double-submission from producing inconsistent state.
- Private payloads are rejected early in lane join to avoid logging or echoing secrets.

**Section sources**
- [apps/api/src/server.ts:1-250](file://apps/api/src/server.ts#L1-L250)
- [apps/desktop-extension/src/session/api-client.ts:120-200](file://apps/desktop-extension/src/session/api-client.ts#L120-L200)
- [apps/api/src/collaboration-sessions.ts:360-595](file://apps/api/src/collaboration-sessions.ts#L360-L595)

### Best Practices for Session Organization
- Give each session one clear, bounded goal.
- Choose a deliberate base commit that represents the shared starting point.
- Add only necessary participants; session roles mirror workspace roles.
- Prefer multiple focused sessions over one large session with many unrelated lanes.
- End sessions when the bounded goal is complete; keep lanes readable but stop new plan work.
- Use invitations with limited expiry and maximum uses.
- Treat closed sessions as historical artifacts, not development containers.
- Avoid storing sensitive prompts, transcripts, or environment values in session-related surfaces.

[No sources needed since this section provides general guidance]

## Conclusion
CodeHaven’s session is a workspace-scoped collaboration container that groups people, lanes, plans, activity, and version-tracked artifacts around a bounded goal and shared base commit. Its implementation emphasizes security and clarity:
- Domain validation is centralized.
- Authorization reads live membership.
- Secrets travel only in headers.
- Invitations grant workspace roles atomically.
- The desktop extension separates network credentials, local bridge files, and presentation logic.
- Error responses are typed, safe, and actionable.

Use sessions to represent discrete collaborative tasks, not entire repositories. Coordinate Git through lanes and worktree metadata, and rely on the session to provide the human-facing coordination boundary.