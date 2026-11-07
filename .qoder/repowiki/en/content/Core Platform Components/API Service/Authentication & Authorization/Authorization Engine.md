# Authorization Engine

<cite>
**Referenced Files in This Document**
- [authorization.ts](file://apps/api/src/authorization.ts)
- [authorize.ts](file://packages/collaboration-domain/src/identity/authorize.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)
- [memory-policy.ts](file://packages/collaboration-domain/src/identity/memory-policy.ts)
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [errors.ts](file://apps/api/src/errors.ts)
- [audit.ts](file://apps/api/src/audit.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [server.ts](file://apps/api/src/server.ts)
- [collaboration-sessions.ts](file://apps/api/src/collaboration-sessions.ts)
- [collaboration-plan.ts](file://apps/api/src/collaboration-plan.ts)
- [collaboration-memory.ts](file://apps/api/src/collaboration-memory.ts)
- [collaboration-comments.ts](file://apps/api/src/collaboration-comments.ts)
- [lane-events.ts](file://apps/api/src/lane-events.ts)
- [authorize.test.ts](file://packages/collaboration-domain/test/authorize.test.ts)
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
This document describes the authorization engine that enforces workspace membership roles and resource-level permissions across the API layer. It explains:

- The role hierarchy and permission model.
- How authorization decisions are made during request processing.
- Workspace membership validation, including owner/administrator/user distinctions and cross-workspace access control.
- Where authorization checks occur in the API layer.
- How unauthorized access is handled uniformly.
- Role-based access control scenarios, permission-checking patterns, and error responses.
- Security considerations such as least privilege, permission inheritance, and audit logging.

The engine separates three concerns:

1. **Authentication**: proving who the caller is and which device/session they present.
2. **Authorization**: checking whether the caller’s live workspace membership permits a specific action on a resource.
3. **Audit**: recording access-affecting operations for compliance and incident response.

## Project Structure
The authorization logic is split between the API application package and the collaboration domain package:

| Layer | Responsibility | Key files |
|---|---|---|
| Authentication middleware | Parses bearer tokens, validates device sessions, produces an actor | `apps/api/src/middleware/authenticate.ts` |
| API authorization helpers | Resolves live membership and performs one-action-per-call checks | `apps/api/src/authorization.ts` |
| Domain policy core | Pure decision function, role/action matrix, resource kinds | `packages/collaboration-domain/src/identity/{authorize.ts, actions.ts}` |
| Memory-specific policy | Bridges workspace roles to memory scope rules | `packages/collaboration-domain/src/identity/memory-policy.ts` |
| Service layers | Apply authorization before reading or mutating resources | `apps/api/src/collaboration-{sessions,plan,memory,comments}.ts`, `apps/api/src/lane-events.ts` |
| HTTP routes | Authenticate first, then call services or perform direct workspace checks | `apps/api/src/server.ts` |
| Error formatting | Maps error codes to HTTP status envelopes | `apps/api/src/errors.ts` |
| Audit recorder | Records access-affecting events | `apps/api/src/audit.ts` |
| Ports | Typed persistence interfaces for devices, memberships, workspaces, etc. | `apps/api/src/ports.ts` |

```mermaid
graph TB
  Client["Client"] --> Auth["Authentication middleware"]
  Auth --> Actor["AuthorizationActor"]
  Actor --> Helper["API authorization helper"]
  Helper --> Membership["Membership port"]
  Helper --> Policy["Domain authorize function"]
  Policy --> Matrix["Role/action matrix"]
  Policy --> Resource["Resource kind + workspaceId"]
  Helper --> Service["Business service"]
  Service --> Store["Persistence store"]
  Service --> Audit["Audit recorder"]
```

**Diagram sources**
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Core Components

### Authentication Middleware
The authentication middleware converts an incoming HTTP request into an `AuthorizationActor`:

- It extracts the `Authorization` header.
- It requires exactly a case-insensitive `Bearer` scheme followed by a non-empty token.
- It verifies the token through the token service.
- It maps the stored device row to an actor carrying `userId`, `workspaceId`, and `role`.
- A user-scoped device (no workspace chosen yet) projects an absent `workspaceId`, causing every workspace-scoped authorization check to fail closed.

All authentication failures return the same envelope with code `unauthorized`.

**Security note:** The middleware does not decide whether a caller may access a particular workspace; it only proves identity and returns what the device session knows. Authorization happens afterward.

**Section sources**
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

### API Authorization Helper
The API authorization helper provides two functions:

| Function | Purpose |
|---|---|
| `resolveLiveActor` | Looks up the caller’s current membership row and projects it into the domain actor shape. Returns `undefined` when there is no membership, or an actor with `removedAt` when the membership has been revoked. |
| `allowedFor` | Resolves the live actor and asks the domain policy whether the requested action is allowed on the given resource kind. |

The design deliberately authorizes against live membership rather than the role cached on the device. This prevents a demoted member from retaining elevated permissions until their next sign-in, especially important for long-lived connections.

**Section sources**
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)

### Domain Authorization Decision
The domain authorization function is pure, synchronous, side-effect free, and central:

```mermaid
flowchart TD
  Start["authorize(actor, action, resource)"] --> Removed{"actor.removedAt set?"}
  Removed -->|Yes| DenyRemoved["Deny removed"]
  Removed -->|No| KnownKind{"resource.kind known?"}
  KnownKind -->|No| DenyUnknownResource["Deny unknown_resource"]
  KnownKind -->|Yes| TenantCheck{"actor.workspaceId == resource.workspaceId?"}
  TenantCheck -->|No| DenyCrossWorkspace["Deny cross_workspace"]
  TenantCheck -->|Yes| KnownAction{"action in matrix?"}
  KnownAction -->|No| DenyUnknownAction["Deny unknown_action"]
  KnownAction -->|Yes| RoleAllowed{"actor.role in allowed roles?"}
  RoleAllowed -->|Yes| Allow["Allow"]
  RoleAllowed -->|No| DenyInsufficient["Deny insufficient_role"]
```

**Diagram sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

The decision order is intentional policy:

1. Removal beats everything.
2. Unknown resource kinds are denied before any other check.
3. Cross-workspace requests are denied before looking up the action.
4. Unknown actions are denied rather than defaulted.
5. Only then is the actor’s role checked against the action’s allowed roles.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

### Role Hierarchy and Permission Model
The role vocabulary is closed:

| Role | Meaning |
|---|---|
| `owner` | Highest authority; controls workspace configuration, membership, invitations, approvals, and sensitive updates. |
| `editor` | Can create and update collaborative content such as sessions and plans; cannot change workspace settings or membership. |
| `commenter` | Can contribute comments and propose shared memory; cannot edit plans or sessions. |
| `viewer` | Read-only access to most workspace-scoped resources. |

There is no `admin` role in the workspace role matrix. Any external value not in `{owner, editor, commenter, viewer}` is treated as an unrecognized role and denied.

The role/action matrix is the single source of truth. Roles are not inferred from ordering; each action explicitly names the roles permitted to perform it.

| Category | Example actions | Allowed roles |
|---|---|---|
| Read-mostly | `workspace.read`, `member.read`, `session.read`, `plan.read`, `comment.read`, `memory.read`, `activity.read`, `snapshot.read` | All roles |
| Editor+ | `session.create`, `session.update`, `session.end`, `plan.update`, `snapshot.publish`, `snapshot.review`, `snapshot.apply` | Owner, editor |
| Not-viewer | `comment.create`, `memory.propose` | Owner, editor, commenter |
| Owner-only | `workspace.update`, `workspace.delete`, `invite.create`, `invite.revoke`, `member.remove`, `member.role.update`, `memory.approve`, `memory.archive` | Owner |

**Section sources**
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [authorize.test.ts:1-200](file://packages/collaboration-domain/test/authorize.test.ts#L1-L200)

### Resource Kinds and Tenancy
Every authorization decision names both:

- A **resource kind**, such as `workspace`, `invite`, `member`, `session`, `plan`, `comment`, `memory`, `activity`, or `snapshot`.
- A **workspace ID**, used to enforce tenant isolation.

A caller may not act on a resource belonging to another workspace, even if they hold a valid token. The check occurs before deeper data access so a foreign workspace learns nothing about its contents.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

### Memory-Specific Authorization
Memory authorization adds two extra layers:

1. **Scope ownership**: private scopes (`agent_private`, `user_private`, `portable_user`) are owned by a specific user; shared scopes (`workspace_shared`, `session_shared`) have no owner.
2. **Operation distinction**: proposing memory is authoring content; approving or archiving memory is settling shared state.

The memory policy delegates read/write scope decisions to a scope rule but still funnels settlement through the workspace role matrix. This ensures approval-shaped actions remain owner-only according to the matrix, resolving earlier ambiguity where a broader scope rule could have implied write authority over settlement.

Agents may propose memory, but only human actors may settle it. An agent reference is refused by the settlement path.

**Section sources**
- [memory-policy.ts:1-174](file://packages/collaboration-domain/src/identity/memory-policy.ts#L1-L174)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)

## Architecture Overview

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Route as "HTTP route"
  participant Auth as "Authentication middleware"
  participant Service as "Business service"
  participant Authz as "Authorization helper"
  participant Membership as "Membership port"
  participant Policy as "Domain authorize"
  participant Store as "Store"
  participant Audit as "Audit recorder"

  Client->>Route: HTTP request
  Route->>Auth: authenticate(request)
  Auth-->>Route: AuthenticationResult
  alt Unauthorized
    Route-->>Client: 401 unauthorized
  else Authorized
    Route->>Service: operation(input)
    Service->>Authz: allowedFor(memberships, actor, action, kind)
    Authz->>Membership: findMembership(userId, workspaceId)
    Membership-->>Authz: StoredMembership or undefined
    Authz->>Policy: authorize(resolvedActor, action, resource)
    Policy-->>Authz: AuthorizationDecision
    Authz-->>Service: boolean
    alt Denied
      Service-->>Route: rejection
      Route-->>Client: 403 forbidden
    else Allowed
      Service->>Store: mutate or read
      Service->>Audit: record access-affecting event
      Service-->>Route: success
      Route-->>Client: 2xx/201
    end
  end
```

**Diagram sources**
- [server.ts:3140-3182](file://apps/api/src/server.ts#L3140-L3182)
- [server.ts:3369-3375](file://apps/api/src/server.ts#L3369-L3375)
- [server.ts:4416-4422](file://apps/api/src/server.ts#L4416-L4422)
- [server.ts:4472-4504](file://apps/api/src/server.ts#L4472-L4504)
- [server.ts:4546-4552](file://apps/api/src/server.ts#L4546-L4552)
- [server.ts:4691-4697](file://apps/api/src/server.ts#L4691-L4697)
- [authentication.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

## Detailed Component Analysis

### Request Processing and Integration Points
The API server integrates authorization at two levels:

1. **Direct workspace routes**: Some routes call `authorize` directly because they operate on workspace-level resources and need an explicit resource kind and workspace ID. Examples include workspace read/update, member role updates, invitation creation, member listing, invitation revocation, and member removal.
2. **Service-layer authorization**: Routes delegate to business services. Each service resolves the caller’s live membership and checks the appropriate action before accessing stores. This avoids duplicating authorization rules in multiple entry points.

```mermaid
graph LR
  Server["HTTP routes<br/>server.ts"] --> DirectAuth["Direct workspace authorization"]
  Server --> SessionSvc["Session service"]
  Server --> PlanSvc["Plan service"]
  Server --> MemorySvc["Memory service"]
  Server --> CommentSvc["Comment service"]
  Server --> LaneSvc["Lane event service"]
  SessionSvc --> AuthHelper["allowedFor / resolveLiveActor"]
  PlanSvc --> AuthHelper
  MemorySvc --> AuthHelper
  CommentSvc --> AuthHelper
  LaneSvc --> AuthHelper
  AuthHelper --> Domain["authorize + matrix"]
```

**Diagram sources**
- [server.ts:3140-3182](file://apps/api/src/server.ts#L3140-L3182)
- [server.ts:3369-3375](file://apps/api/src/server.ts#L3369-L3375)
- [server.ts:4416-4422](file://apps/api/src/server.ts#L4416-L4422)
- [server.ts:4472-4504](file://apps/api/src/server.ts#L4472-L4504)
- [server.ts:4546-4552](file://apps/api/src/server.ts#L4546-L4552)
- [server.ts:4691-4697](file://apps/api/src/server.ts#L4691-L4697)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)
- [collaboration-plan.ts:1-200](file://apps/api/src/collaboration-plan.ts#L1-L200)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [collaboration-comments.ts:1-200](file://apps/api/src/collaboration-comments.ts#L1-L200)
- [lane-events.ts:1-200](file://apps/api/src/lane-events.ts#L1-L200)

**Section sources**
- [server.ts:3140-3182](file://apps/api/src/server.ts#L3140-L3182)
- [server.ts:3369-3375](file://apps/api/src/server.ts#L3369-L3375)
- [server.ts:4416-4422](file://apps/api/src/server.ts#L4416-L4422)
- [server.ts:4472-4504](file://apps/api/src/server.ts#L4472-L4504)
- [server.ts:4546-4552](file://apps/api/src/server.ts#L4546-L4552)
- [server.ts:4691-4697](file://apps/api/src/server.ts#L4691-L4697)

### Workspace Membership Validation
The membership model distinguishes:

- **Presence**: Is the user a member of the workspace?
- **Role**: What role does the membership carry?
- **Removal state**: Has the membership been revoked, and when?

The membership port exposes:

| Interface | Purpose |
|---|---|
| `findMembership` | Reads a live `(userId, workspaceId)` membership row. |
| `addMembership` | Adds a new membership, typically after accepting an invitation. |
| `removeMembership` | Marks a membership as removed at a timestamp. |

The `StoredDevice` type also carries `removedAt` because the token adapter must detect revoked membership even when the device token has not expired.

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)

### Role Distinctions and Cross-Workspace Controls
| Scenario | Behavior |
|---|---|
| No membership | Live actor resolution returns `undefined`; `allowedFor` returns false. |
| Removed membership | Actor carries `removedAt`; `authorize` denies immediately with `removed`. |
| Wrong workspace | `authorize` denies with `cross_workspace`. |
| Unknown resource kind | `authorize` denies with `unknown_resource`. |
| Unknown action | `authorize` denies with `unknown_action`. |
| Insufficient role | `authorize` denies with `insufficient_role`. |
| User-scoped device acting on workspace resource | Absent `workspaceId` differs from every resource workspace ID; denial is `cross_workspace`. |

The engine intentionally does not expose different denial reasons to clients. All authorization denials map to a uniform `forbidden` response so the client cannot learn whether the workspace exists, whether the user is a member, or which part of the policy failed.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

### Service-Level Authorization Patterns

#### Collaboration Sessions
The session service authorizes itself before performing mutations:

- Creating, updating, and ending sessions require `session.create` or `session.update`/`session.end`, mapped to owner/editor roles.
- Reading sessions uses `session.read`, available to all roles.
- Participants are added using their live membership role; callers cannot inject a higher session role.

**Section sources**
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)

#### Collaboration Plans
Plan operations distinguish read from update:

- Reading plan steps and dependencies uses `plan.read`.
- Creating, updating steps, and adding/removing dependencies use `plan.update`.
- Cycle detection is enforced before insertion, and stale writes are rejected with the winning row.

**Section sources**
- [collaboration-plan.ts:1-200](file://apps/api/src/collaboration-plan.ts#L1-L200)

#### Collaboration Comments
Comments use:

- `comment.create` for writing remarks.
- `comment.read` for listing remarks.
- Additional anchor validation to ensure a comment targets a step, activity, or path within the correct session boundary.

**Section sources**
- [collaboration-comments.ts:1-200](file://apps/api/src/collaboration-comments.ts#L1-L200)

#### Lane Events
Lane events have stricter authorization than ordinary reads:

- Appending lane events requires `session.update` AND the caller must be the lane’s actor AND a live participant. Being an editor alone is insufficient.
- Reading lane events requires `session.read`.

**Section sources**
- [lane-events.ts:1-200](file://apps/api/src/lane-events.ts#L1-L200)

#### Memory Operations
Memory operations combine workspace roles and memory scope rules:

- Proposing memory requires the caller’s workspace role to permit write access in the target scope.
- Approving or archiving memory requires owner-level authority under the workspace role matrix and a human actor reference.
- Private memory is governed by ownership; shared memory is governed by workspace role policy.

**Section sources**
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)
- [memory-policy.ts:1-174](file://packages/collaboration-domain/src/identity/memory-policy.ts#L1-L174)

### Error Responses for Denied Requests
The API normalizes error responses through a small envelope:

| Contract code | HTTP status | Typical meaning |
|---|---:|---|
| `unauthorized` | 401 | Missing, malformed, expired, revoked, or invalid token. |
| `forbidden` | 403 | The authenticated actor is not allowed to perform this action. |
| `not_found` | 404 | The requested resource is not available. |
| `invalid_request` | 400 | Invalid input or payload. |
| `conflict` | 409 | State conflict, such as a stale optimistic write. |
| `rate_limited` | 429 | Too many attempts. |
| `unsupported` | 501 | Capability known but not implemented. |
| `internal` | 500 | Unexpected server failure. |

Unauthorized and forbidden messages are fixed strings. Details are omitted unless machine-readable context is needed, such as the winning row in an optimistic concurrency conflict.

**Section sources**
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

## Dependency Analysis

```mermaid
classDiagram
  class AuthenticationMiddleware {
    +authenticate(request, options) AuthenticationResult
    -bearerToken(request) string
    -actorFor(device) AuthorizationActor
  }

  class ApiAuthorizationHelper {
    +resolveLiveActor(memberships, actor) AuthorizationActor
    +allowedFor(memberships, actor, action, kind) boolean
  }

  class DomainAuthorize {
    +authorize(actor, action, resource) AuthorizationDecision
  }

  class ActionMatrix {
    +WORKSPACE_ACTION_MATRIX
    +AUTHORIZABLE_RESOURCE_KINDS
  }

  class MembershipPort {
    +findMembership(userId, workspaceId) StoredMembership
  }

  class Services {
    +sessionService()
    +planService()
    +memoryService()
    +commentService()
    +laneEventService()
  }

  class AuditRecorder {
    +record(input) void
  }

  AuthenticationMiddleware --> ApiAuthorizationHelper : "produces actor"
  ApiAuthorizationHelper --> MembershipPort : "reads live role"
  ApiAuthorizationHelper --> DomainAuthorize : "evaluates policy"
  DomainAuthorize --> ActionMatrix : "role/action table"
  Services --> ApiAuthorizationHelper : "uses allowedFor"
  Services --> AuditRecorder : "records access-affecting actions"
```

**Diagram sources**
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [audit.ts:1-99](file://apps/api/src/audit.ts#L1-L99)

### Coupling and Cohesion
- The domain authorization function has no I/O and depends only on the action matrix and typed inputs. This makes it easy to test and hard to drift from the intended policy.
- The API helper isolates live membership resolution from the pure decision function.
- Business services depend on the helper rather than reimplementing the matrix.
- The HTTP route layer remains thin: it authenticates, shapes input, calls services, and maps rejections to HTTP responses.

### External Dependencies
- Contracts provide shared types such as `UserId`, `WorkspaceId`, `WorkspaceRole`, and error envelopes.
- The collaboration domain package owns the canonical policy.
- Persistence is abstracted behind ports, allowing memory and Postgres implementations to be swapped without changing authorization logic.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

## Performance Considerations
- Every authorized mutation performs one indexed lookup into the membership store to obtain the live role. This is intentional: it guarantees that a demotion or removal takes effect immediately, even on long-lived streams.
- The domain decision function is synchronous and constant-time relative to the number of allowed roles for an action.
- Cross-workspace checks occur early, preventing unnecessary storage reads for foreign tenants.
- Authorization decisions are not cached in process state because membership can change independently of device tokens.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: A Member Can Still Perform an Action After Demotion
Check whether the request is using live membership authorization. If the implementation consulted the device-cached role instead of calling `resolveLiveActor`, the old role would persist until token refresh. The production pattern resolves membership per call.

**Section sources**
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [collaboration-sessions.ts:1-200](file://apps/api/src/collaboration-sessions.ts#L1-L200)

### Symptom: A Removed Member Can Still Use an Active Token
Check the token adapter and membership removal path. A removed member should be denied even if the access token has not expired. The membership port and stored device type both carry `removedAt`, and the domain authorization function treats any removed actor as denied.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

### Symptom: A Caller Learns Whether a Workspace Exists
Verify that workspace existence is not exposed through authorization failures. The API intentionally maps missing memberships and unknown workspaces to indistinguishable `not_found` or `forbidden` responses depending on the route. Authorization should run before expensive data access so foreign tenants do not learn internal facts.

**Section sources**
- [authorization.ts:1-84](file://apps/api/src/authorization.ts#L1-L84)
- [errors.ts:1-53](file://apps/api/src/errors.ts#L1-L53)

### Symptom: An Unknown Role Is Treated as Viewer
Confirm that the role comes from the closed `WorkspaceRole` union. Unrecognized roles should be denied rather than falling back to the lowest role. The tests assert that an unknown role such as `admin` is denied.

**Section sources**
- [authorize.test.ts:1-200](file://packages/collaboration-domain/test/authorize.test.ts#L1-L200)

### Symptom: An Agent Can Settle Shared Memory
Check the memory policy settlement path. Human ownership is required; agent references are refused. Approval and archive actions must go through the workspace role matrix.

**Section sources**
- [memory-policy.ts:1-174](file://packages/collaboration-domain/src/identity/memory-policy.ts#L1-L174)
- [collaboration-memory.ts:1-200](file://apps/api/src/collaboration-memory.ts#L1-L200)

## Conclusion
The authorization engine enforces workspace membership roles through a clean separation of concerns:

- Authentication establishes identity and device context.
- Live membership resolution prevents stale permissions.
- The domain authorization function provides a single, testable decision point with a fixed policy order.
- The role/action matrix defines permissions explicitly, avoiding implicit inheritance assumptions.
- Business services own authorization for their resources, reducing duplication and risk.
- Errors are normalized so clients receive actionable outcomes without leaking security-sensitive details.
- Audit logging records access-affecting decisions for accountability.

Future changes should preserve these principles: keep the action matrix closed, always resolve live membership for mutable operations, treat unknown roles and actions as denied, and avoid exposing denial reasons beyond “the actor is not allowed.”