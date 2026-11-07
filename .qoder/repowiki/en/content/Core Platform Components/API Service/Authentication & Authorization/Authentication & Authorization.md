# Authentication & Authorization

<cite>
**Referenced Files in This Document**   
- [authorization.ts](file://apps/api/src/authorization.ts)
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [identity.ts](file://apps/api/src/identity.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [postgres-credentials.ts](file://apps/api/src/adapters/postgres-credentials.ts)
- [memory-credentials.ts](file://apps/api/src/adapters/memory-credentials.ts)
- [authorize.ts](file://packages/collaboration-domain/src/identity/authorize.ts)
- [actions.ts](file://packages/collaboration-domain/src/identity/actions.ts)
- [index.ts (contracts)](file://packages/contracts/src/index.ts)
- [server.ts](file://apps/api/src/server.ts)
- [bff identity.ts](file://apps/bff/src/identity.ts)
- [bff server.ts](file://apps/bff/src/server.ts)
</cite>

## Update Summary
**Changes Made**   
- Updated architecture overview to reflect the split between BFF and API authentication responsibilities
- Added new BFF session management section documenting token storage, CSRF handling, and cookie lifecycle
- Updated boundary description to show BFF as a client of API's identity surface rather than containing identity logic
- Enhanced middleware documentation to clarify live membership resolution occurs at the API layer
- Added BFF-specific security considerations for token handling and CSRF protection

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Security Evidence and Vulnerability Fix](#security-evidence-and-vulnerability-fix)
9. [Troubleshooting Guide](#troubleshooting-guide)
10. [Conclusion](#conclusion)

## Introduction
This document describes the authentication and authorization subsystem for CodeHaven, which is now split between two distinct servers:

- **BFF (Backend For Frontend)**: Handles browser-facing concerns including token storage in httpOnly cookies, CSRF protection, session lifecycle management, and acting as a client to the API's identity endpoints.
- **API**: Contains the actual identity logic including account creation, GoTrue calls, email verification, OTP support, session minting, and workspace membership resolution.

The implementation covers:

- Session-based authentication flow across the BFF-API boundary
- Token management with refresh rotation and revocation
- The middleware authentication pipeline with live membership resolution
- The authorization system for workspace membership roles and resource-level permissions
- Implementation details of credential storage, password policies, and email delivery
- Security considerations including CSRF protection, cookie security, and credential protection

## Project Structure
Authentication and authorization are now implemented across two separate applications with clear boundaries:

| Layer | Responsibility | Representative files |
|---|---|---|
| BFF Identity Client | Browser-facing session management, CSRF, cookie handling | `apps/bff/src/identity.ts`, `apps/bff/src/server.ts` |
| Domain authorization | Role/action matrix, decision engine, denial codes | `packages/collaboration-domain/src/identity/actions.ts`, `packages/collaboration-domain/src/identity/authorize.ts` |
| Identity configuration | Wiring of accounts, credentials, challenges, and email; environment validation | `apps/api/src/identity.ts` |
| Ports | Contracts for tokens, memberships, accounts, credentials, and challenges | `apps/api/src/ports.ts` |
| Credential adapters | In-memory and Postgres implementations of account, credential, and challenge stores | `apps/api/src/adapters/memory-credentials.ts`, `apps/api/src/adapters/postgres-credentials.ts` |
| Service authorization helper | Live membership resolution and workspace-scoped permission checks | `apps/api/src/authorization.ts` |
| Middleware authentication | Request validation with live actor resolution | `apps/api/src/middleware/authenticate.ts` |
| Contract types | Shared identifiers, roles, and schemas consumed by domain and services | `packages/contracts/src/index.ts` |

```mermaid
graph TB
  subgraph "Browser"
    SPA["SPA Application"]
  end

  subgraph "BFF Layer"
    BFFServer["BFF Server<br/>Cookie Management, CSRF"]
    BFFIdentity["BFF Identity Client<br/>API Calls"]
  end

  subgraph "API Layer"
    AuthRoutes["Auth Routes"]
    Middleware["Request Middleware<br/>Live Actor Resolution"]
    ServiceAuthorization["Service Authorization Helper"]
  end

  subgraph "Domain Layer"
    ActionMatrix["Workspace Action Matrix"]
    AuthorizeEngine["Authorize Engine"]
  end

  subgraph "Persistence Ports"
    TokenPort["Token Port"]
    MembershipPort["Membership Port<br/>Live Resolution"]
    AccountPort["Account Port"]
    CredentialPort["Credential Port"]
    ChallengePort["Challenge Port"]
  end

  subgraph "Adapters"
    MemoryAdapter["Memory Adapters"]
    PostgresAdapter["Postgres Adapters"]
  end

  SPA --> BFFServer
  BFFServer --> BFFIdentity
  BFFIdentity --> AuthRoutes
  AuthRoutes --> ServiceAuthorization
  Middleware --> TokenPort
  Middleware --> MembershipPort
  ServiceAuthorization --> MembershipPort
  ServiceAuthorization --> AuthorizeEngine
  AuthorizeEngine --> ActionMatrix
  AuthRoutes --> AccountPort
  AuthRoutes --> CredentialPort
  AuthRoutes --> ChallengePort
  AccountPort --> MemoryAdapter
  CredentialPort --> MemoryAdapter
  ChallengePort --> MemoryAdapter
  AccountPort --> PostgresAdapter
  CredentialPort --> PostgresAdapter
  ChallengePort --> PostgresAdapter
```

**Diagram sources**
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Core Components
This section summarizes the core components relevant to authentication and authorization, now split between BFF and API layers.

### BFF Identity Client
The BFF acts as a thin client to the API's identity surface. It holds no credential of its own, adds no rule the API does not already enforce, and turns the API's terse unauthorized responses into user-friendly messages.

Key responsibilities:

- **Session interface**: Defines `ApiSession` with userId, accessToken, refreshToken, and expiresAt
- **Error handling**: Translates API errors into user-friendly `IdentityError` instances
- **HTTP client**: Makes direct calls to API routes like `/v1/auth/register`, `/v1/auth/sign-in`, etc.
- **Boundary enforcement**: The BFF is explicitly documented as "a client of those routes and nothing more"

**Section sources**
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)

### BFF Session Management
The BFF manages the complete browser-facing session lifecycle through httpOnly cookies and CSRF protection.

Critical design points:

- **Token storage**: Access tokens (15-minute lifetime) and refresh tokens (30-day lifetime) stored in httpOnly cookies
- **CSRF protection**: Double-submit cookie pattern with X-CSRF-Token header validation
- **Automatic refresh**: Transparent refresh token rotation when access tokens expire
- **Provider handoff**: OAuth integration with Supabase for federated sign-in

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)

### Workspace Authorization Engine
The authorization engine is a pure function that evaluates whether an actor may perform an action on a resource. It enforces a fixed policy order:

1. A removed membership always denies access.
2. Unknown resource kinds deny access.
3. Cross-workspace access denies access.
4. Unknown actions deny access.
5. Missing role denies access.

The only allowed outcome is `{ allowed: true }`; every denial carries a stable code such as `removed`, `cross_workspace`, `unknown_action`, `unknown_resource`, or `insufficient_role`.

**Security implication:** Denial reasons are explicit internally but should be normalized to a single forbidden response at the route layer so attackers cannot learn whether a user exists, belongs to a workspace, or has a valid role.

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

### Service Authorization Helper
The service helper resolves the caller's live membership and authorizes one action against one resource kind. It deliberately reads the current membership rather than trusting the authenticated actor's stored role. This prevents a demoted member from retaining elevated privileges on long-lived operations until they reauthenticate.

Key behaviors:

- Returns `undefined` when there is no membership.
- Preserves `removedAt` when a membership has been revoked.
- Performs a workspace check before reading any resource row.
- Collapses all denial cases into one forbidden response at the caller.

**Updated** The service helper now serves as the single source of truth for live membership resolution, preventing the stale role vulnerability where device snapshots would retain old permissions.

**Section sources**
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)

### Identity Configuration
The identity configuration builds the account-side surface only when deployment requirements are satisfied:

- An HMAC key must be present under the `CODEHAVEN_AUTH_HMAC_KEY` environment variable.
- The HMAC key must be at least 32 bytes.
- The recording email port is rejected in production because it would return success without actually delivering OTP codes.

When these requirements are missing, the identity group remains undefined, and auth routes respond as unsupported rather than partially registering credentials.

**Section sources**
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)

### Persistence Ports
The ports define the contracts used by both in-memory and Postgres implementations.

| Port | Purpose | Important fields or behavior |
|---|---|---|
| `StoredDevice` | Persisted API token state | Hashes for access and refresh tokens, expiration times, optional workspace binding, revocation and removal state |
| `TokenPort` | Device/token persistence | Save, find by hash, rotate with compare-and-swap, revoke, bind to workspace, list by user |
| `StoredMembership` | Workspace membership fact | User, workspace, role, optional removal timestamp |
| `MembershipPort` | Read-only membership lookup | Used during authentication and authorization |
| `AccountPort` | Account persistence | Find by normalized email, create account, mark email verified |
| `CredentialPort` | Password and lockout persistence | Save credential, find credential, record failed attempts, lock account, clear attempts |
| `ChallengePort` | OTP challenge persistence | Issue and consume one-time codes with HMAC hashes |

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Architecture Overview
The overall authentication and authorization architecture now spans two servers with clear separation of concerns:

1. **BFF Layer**: Browser-facing session management, token storage, CSRF protection, and API client
2. **API Layer**: Identity logic, workspace membership, authorization decisions, and persistence
3. **Domain Layer**: Pure authorization logic independent of HTTP concerns
4. **Persistence Layer**: Database-backed storage for accounts, credentials, and sessions

```mermaid
sequenceDiagram
  participant Browser as "Browser"
  participant BFF as "BFF Server"
  participant API as "API Server"
  participant Tokens as "Token Port"
  participant Memberships as "Membership Port"
  participant Authorizer as "Authorize Engine"

  Browser->>BFF: "HTTP Request With Cookies"
  BFF->>BFF: "Validate CSRF + Resolve Session"
  alt Has Valid Access Token
    BFF->>API: "Forward Request With Bearer Token"
    API->>Tokens: "Validate Access Token"
    Tokens-->>API: "Device Record"
    API->>Memberships: "Resolve LIVE Membership"
    Memberships-->>API: "Current Role, removedAt"
    API->>Authorizer: "Check Action + Resource"
    Authorizer-->>API: "Allowed or denial code"
    API-->>BFF: "Success or forbidden"
    BFF-->>Browser: "Response With Optional Cookie Rotation"
  else No Valid Session
    BFF->>BFF: "Clear Cookies / Redirect"
    BFF-->>Browser: "401 Unauthorized"
  end
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

## Detailed Component Analysis

### BFF-Boundary Authentication Flow
The BFF handles the browser-facing authentication flow while delegating identity logic to the API.

#### High-Level Flow
1. Browser submits credentials to BFF endpoints (`/bff/auth/sign-up`, `/bff/auth/sign-in`)
2. BFF validates CSRF and forwards to API identity endpoints
3. API creates/validates account and mints session tokens
4. BFF stores tokens in httpOnly cookies and returns user context
5. Subsequent requests include cookies; BFF transparently handles token refresh

```mermaid
flowchart TD
  Start(["Browser Request"]) --> CheckCSRF["BFF Validates CSRF"]
  CheckCSRF --> HasCookies{"Has Session Cookies?"}
  HasCookies -->|No| BFFAuth["BFF Auth Endpoint"]
  HasCookies -->|Yes| ValidateToken["BFF Validates Access Token via API"]
  ValidateToken --> TokenValid{"Token Valid?"}
  TokenValid -->|No| RefreshToken["BFF Refreshes Token"]
  RefreshToken --> TokenValid
  TokenValid -->|Yes| ForwardToAPI["Forward to API"]
  BFFAuth --> CallAPI["Call API Identity Endpoint"]
  CallAPI --> StoreCookies["Store httpOnly Cookies"]
  StoreCookies --> ReturnUser["Return User Context"]
  ForwardToAPI --> APIAuth["API Authenticates + Authorizes"]
  APIAuth --> HandleRequest["Handle Request"]
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)

#### Key Design Points
- **Separation of concerns**: BFF handles browser security, API handles identity logic
- **Token ownership**: Raw tokens never reach the browser; only httpOnly cookies exist
- **CSRF protection**: Every state-changing request requires a CSRF token
- **Transparent refresh**: Token rotation happens automatically without user intervention
- **Clean boundaries**: BFF makes no authorization decisions beyond CSRF and cookie management

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)

### Session-Based Authentication Flow
Session-based authentication revolves around devices, memberships, and live authorization across the BFF-API boundary.

#### High-Level Flow
1. The client authenticates using an account credential through the BFF.
2. The API creates or updates a device record containing hashed access and refresh tokens.
3. The device may initially be user-scoped; later it can be bound to a workspace and role.
4. The BFF stores tokens in httpOnly cookies for subsequent requests.
5. Every subsequent request presents the access token through the BFF.
6. The API validates the token hash, resolves the live membership, and evaluates the requested action.

```mermaid
flowchart TD
  Start(["Request Received"]) --> BFFLayer["BFF Layer"]
  BFFLayer --> ValidateToken["Validate Access Token"]
  ValidateToken --> TokenValid{"Token Valid?"}
  TokenValid -->|No| ClearCookies["Clear Invalid Cookies"]
  TokenValid -->|Yes| APIAuth["API Authentication"]
  APIAuth --> ResolveMembership["Resolve LIVE Membership"]
  ResolveMembership --> CheckRemoved{"Membership Removed?"}
  CheckRemoved -->|Yes| Forbidden["Return Forbidden"]
  CheckRemoved -->|No| EvaluateAction["Evaluate Action Against Resource"]
  EvaluateAction --> Allowed{"Authorized?"}
  Allowed -->|No| Forbidden
  Allowed -->|Yes| Handle["Handle Request With Actor Context"]
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

#### Key Design Points
- Tokens are stored as hashes; raw values exist only in the issuing response.
- Refresh token rotation uses compare-and-swap semantics to prevent replay.
- Membership removal invalidates access even if the token has not expired.
- Workspace scoping is enforced before reading resource rows.
- **Critical:** Live membership resolution prevents stale role snapshots from granting elevated permissions.
- **New:** BFF manages cookie lifecycle and CSRF protection independently of API authorization.

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)

### Account Creation and Email Verification
Account creation and email verification flow through the BFF to the API.

- Accounts are looked up by normalized email.
- Registration creates an account row and writes a credential row.
- Email verification marks the account as verified after consuming a valid challenge.
- The adapter normalizes email addresses and relies on database indexes for case-insensitive uniqueness.

```mermaid
flowchart TD
  Register["Create Account via BFF"] --> NormalizeEmail["Normalize Email"]
  NormalizeEmail --> InsertAccount["Insert Account Row"]
  InsertAccount --> StoreCredential["Store Password Hash"]
  StoreCredential --> IssueChallenge["Issue Email Challenge"]
  IssueChallenge --> DeliverEmail["Deliver Email via Provider"]
  DeliverEmail --> VerifyCode["Verify OTP Code"]
  VerifyCode --> MarkVerified["Mark Account Verified"]
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)

### Password Hashing and Lockout Policy
Password handling is implemented through the credential ports and their adapters.

- Credentials include a password hash, last change timestamp, failed attempt count, and optional lockout time.
- Registration and password reset write a fresh credential with zero failed attempts.
- Failed login attempts increment failure counts and can trigger account lockout.
- Successful authentication clears failures.

Important notes about hashing:

- The repository documents credential storage and lockout behavior through the ports and adapters.
- The documentation objective mentions Argon2, but the analyzed files do not explicitly implement Argon2.
- Therefore, this documentation describes the observable contract: passwords are never stored in plaintext; the store contains a hash, and comparison happens through the credential port.

```mermaid
flowchart TD
  LoginStart["Login Attempt via BFF"] --> BFFCSRF["BFF Validates CSRF"]
  BFFCSRF --> FindCredential["Find Stored Credential"]
  FindCredential --> Exists{"Credential Exists?"}
  Exists -->|No| FailClosed["Fail Closed With Empty Hash"]
  Exists -->|Yes| CheckLock{"Account Locked?"}
  CheckLock -->|Yes| ReturnLocked["Return Locked"]
  CheckLock -->|No| CompareHash["Compare Provided Password With Stored Hash"]
  CompareHash --> Match{"Match?"}
  Match -->|No| RecordFailure["Record Failed Attempt"]
  RecordFailure --> MaybeLock{"Attempts Exceeded?"}
  MaybeLock -->|Yes| LockAccount["Lock Account"]
  MaybeLock -->|No| ReturnInvalid["Return Invalid Credentials"]
  Match -->|Yes| ClearFailures["Clear Failed Attempts"]
  ClearFailures --> Success["Allow Authentication"]
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

### OTP Support and Email Delivery
OTP support is modeled as challenges with HMAC-protected code hashes.

- Each challenge stores a hashed code, expiration time, purpose, and attempt metadata.
- Issuing a challenge invalidates older active challenges for the same email and purpose.
- Consuming a challenge is atomic in the memory adapter and guarded in the Postgres adapter.
- The HMAC key is required by the identity configuration and is never echoed into logs or responses.

```mermaid
sequenceDiagram
  participant Service as "Identity Service"
  participant ChallengePort as "Challenge Port"
  participant EmailProvider as "Email Provider"
  participant Client as "Client"

  Service->>ChallengePort: "Issue challenge"
  ChallengePort-->>Service: "Challenge ID, expires at"
  Service->>EmailProvider: "Send code"
  EmailProvider-->>Service: "Delivery result"
  Service-->>Client: "Challenge accepted"

  Client->>Service: "Submit code"
  Service->>ChallengePort: "Consume challenge"
  ChallengePort-->>Service: "Accepted or rejected"
  Service-->>Client: "Verification result"
```

**Diagram sources**
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)

**Section sources**
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)

### Token Management for API Access
Token management is defined by the `TokenPort` and its `StoredDevice` shape, with the BFF managing the browser-facing token lifecycle.

#### Issuance
- A successful authentication flow produces a device record.
- The device stores hashed access and refresh tokens.
- Expiration times are recorded for both token types.
- The device may be user-scoped until bound to a workspace.
- **New:** BFF stores tokens in httpOnly cookies with appropriate security flags.

#### Validation
- Requests present the access token through BFF cookies.
- The BFF validates the token hash by calling the API's `/v1/me` endpoint.
- If found, the server resolves the live membership and performs authorization.

#### Refresh Rotation
- The refresh token is rotated using compare-and-swap semantics keyed by the previous refresh hash.
- Concurrent refresh attempts with the same refresh token fail after the first succeeds.
- This prevents a stolen refresh token from being replayed indefinitely.
- **New:** BFF automatically rotates refresh tokens and updates cookies transparently.

#### Revocation and Binding
- Devices can be revoked individually.
- All devices for a user can be revoked during membership removal.
- A user-scoped device can later be bound to a workspace and role.
- **New:** BFF clears cookies on sign-out and handles token revocation gracefully.

```mermaid
flowchart TD
  Authenticate["Authenticate via BFF"] --> CreateDevice["Create Device With Hashed Tokens"]
  CreateDevice --> StoreCookies["BFF Stores httpOnly Cookies"]
  StoreCookies --> BindOrUse["Bind To Workspace Or Use As User-Scoped"]
  BindOrUse --> PresentAccess["Present Access Token via BFF Cookies"]
  PresentAccess --> ValidateAccess["Validate Access Token Hash"]
  ValidateAccess --> ResolveLive["Resolve LIVE Membership"]
  ResolveLive --> RotateRefresh["Rotate Refresh Token"]
  RotateRefresh --> Revoke["Revoke When Needed"]
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)

### Middleware Authentication Pipeline
The middleware pipeline validates incoming requests and extracts actor context through live membership resolution. Its responsibilities are:

1. Extract the bearer token from the request.
2. Look up the device by the access token hash.
3. Reject unknown, expired, or revoked devices.
4. **Resolve the live membership** for the requested workspace through `resolveLiveActor`.
5. Attach actor information to the request context.
6. Route handlers then use the authorization helper to check workspace-scoped permissions.

**Updated** The middleware no longer trusts stale `device.role` snapshots. Instead, it calls `resolveLiveActor` for every request, ensuring that demotions take effect immediately on the next request without requiring reauthentication.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant BFF as "BFF Server"
  participant Middleware as "API Authentication Middleware"
  participant Tokens as "Token Port"
  participant Memberships as "Membership Port"
  participant Handler as "Route Handler"

  Client->>BFF: "HTTP Request With Cookies"
  BFF->>Middleware: "Forward Request With Bearer Token"
  Middleware->>Tokens: "Find Device By Access Hash"
  Tokens-->>Middleware: "Device Record"
  Middleware->>Memberships: "Resolve LIVE Membership"
  Memberships-->>Middleware: "Current Role, removedAt"
  Middleware-->>Handler: "Authenticated Context"
  Handler->>Handler: "Call allowedFor() For Required Action"
```

**Diagram sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

### Authorization System for Workspace Roles and Resources
Authorization is driven by two domain artifacts:

- `WorkspaceAction`: a closed union of allowed operations.
- `WORKSPACE_ACTION_MATRIX`: a mapping from each action to the roles permitted to perform it.

Roles include owner, editor, commenter, and viewer. The matrix expresses exact permissions rather than minimum-role assumptions. Examples:

- Reading workspaces, sessions, plans, comments, memories, activities, and snapshots is available to all roles.
- Updating or deleting workspaces is owner-only.
- Creating or reviting invitations is owner-only.
- Managing members is owner-only.
- Sessions and plans allow owners and editors to update them.
- Memory proposals and comments allow non-viewers.
- Memory approval and archiving are owner-only.
- Snapshot publishing, review, and application are owner-or-editor.

```mermaid
classDiagram
  class AuthorizationActor {
    +userId
    +workspaceId
    +role
    +removedAt
  }

  class AuthorizationResource {
    +kind
    +workspaceId
  }

  class AuthorizationDecision {
    +allowed
    +code
  }

  class WorkspaceAction {
    <<union>>
  }

  class WorkspaceRole {
    <<enum>>
  }

  AuthorizationActor --> WorkspaceRole : "has"
  AuthorizationResource --> WorkspaceRole : "scoped by"
  AuthorizationDecision --> AuthorizationActor : "evaluates"
```

**Diagram sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

**Section sources**
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [actions.ts:1-114](file://packages/collaboration-domain/src/identity/actions.ts#L1-L114)

### Implementation Details of Credential Storage
The Postgres credential adapter models three primary tables conceptually:

| Conceptual table | Stored data | Security note |
|---|---|---|
| `users` | Account identifier, normalized email, display name, verification timestamp, creation timestamp | Address normalization ensures case-insensitive uniqueness |
| `account_credentials` | User ID, password hash, change timestamp, failed attempts, lockout time | No row-level security; access controlled by service-layer authentication |
| `email_challenges` | Challenge ID, user ID, normalized email, purpose, code hash, expiration, consumption timestamp, attempt count, creation timestamp | Only HMAC hash is persisted; raw OTP code is transient |

Important design constraints:

- These authentication-related tables are not workspace-scoped because sign-in occurs before workspace selection.
- Atomicity matters for challenge issuance and consumption.
- The in-memory adapter mirrors this behavior synchronously so tests can assert concurrency properties.

**Section sources**
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

### Email Delivery Ports
Email delivery is abstracted behind a port. The identity configuration rejects the recording email port in production because it would falsely report successful OTP delivery.

Deployment guidance derived from the implementation:

- Configure a real email provider in production.
- Ensure the HMAC key is configured before enabling identity features.
- Never log or expose the HMAC key.

**Section sources**
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)

### Example Scenarios

#### Scenario 1: New User Registration
1. Client submits a new account with email and password to BFF.
2. BFF validates CSRF and forwards to API.
3. API normalizes the email and creates the account.
4. API stores a hashed password and resets failure counters.
5. API issues an email challenge and sends a one-time code.
6. Client verifies the code; the account becomes verified.

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)

#### Scenario 2: Login and API Access
1. Client submits email and password to BFF.
2. BFF validates CSRF and calls API sign-in endpoint.
3. API verifies the credential and creates or updates a device.
4. BFF receives tokens and stores them in httpOnly cookies.
5. Client includes cookies in future requests; BFF forwards with bearer token.
6. Middleware validates the token and resolves workspace membership through live resolution.
7. Authorization checks the requested action against the role matrix.

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

#### Scenario 3: Refresh Token Rotation
1. Client presents a refresh token via BFF cookies.
2. Server compares the stored refresh hash.
3. Server replaces the old access and refresh tokens only once.
4. A second concurrent refresh with the same refresh token fails.
5. **New:** BFF transparently updates cookies without user intervention.

**Section sources**
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

#### Scenario 4: Member Demotion
1. Owner changes a member's role or removes them.
2. Long-lived streams still resolve the live membership.
3. A removed member is denied regardless of token validity.
4. Existing tokens remain invalidatable through revocation.
5. **Critical:** Demotions take effect immediately on the next request, not on the next sign-in.

**Section sources**
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)

## Dependency Analysis
The authentication and authorization subsystem depends on shared contract types for identifiers and roles.

```mermaid
graph LR
  Contracts["Contracts Types<br/>UserId, WorkspaceId, WorkspaceRole"] --> Domain["Domain Authorization"]
  Contracts --> Services["Service Ports"]
  Services --> Adapters["In-Memory Adapters"]
  Services --> Postgres["Postgres Adapters"]
  Domain --> Api["API Authorization Helper"]
  BFF["BFF Identity Client"] --> Api
```

**Diagram sources**
- [index.ts (contracts):201-374](file://packages/contracts/src/index.ts#L201-L374)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

**Section sources**
- [index.ts (contracts):201-374](file://packages/contracts/src/index.ts#L201-L374)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)
- [authorize.ts:1-87](file://packages/collaboration-domain/src/identity/authorize.ts#L1-L87)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)

## Performance Considerations
Several performance characteristics are visible in the implementation:

- Live membership resolution adds one indexed lookup per authorized operation.
- The design prefers correctness over caching stale roles, especially for long-lived streams.
- Token validation requires a hash lookup followed by a membership lookup.
- OTP consumption is designed to be atomic in the in-memory adapter and guarded in Postgres to avoid race conditions.
- Password hashing cost is part of the credential port contract; the analyzed files do not specify Argon2 parameters directly.
- **New:** BFF adds minimal overhead by validating tokens and managing cookies transparently.

Optimization opportunities:

- Cache membership lookups within a bounded request scope where safe.
- Avoid logging sensitive token material.
- Monitor OTP challenge TTL and cleanup strategies.
- Profile password hashing latency under load.
- **New:** Consider connection pooling between BFF and API for improved performance.

[No sources needed since this section provides general guidance]

## Security Evidence and Vulnerability Fix

### Critical Security Fix: Live Membership Resolution

**Updated** A critical security vulnerability was identified and fixed where the middleware trusted stale `device.role` snapshots instead of resolving live membership for every request. This vulnerability allowed demoted members to retain elevated permissions until they signed in again.

#### The Vulnerability
The device row's `role` column was written when the device was bound to the workspace and never moved. Authorizing from this snapshot meant that a member demoted from editor to viewer would keep their old permissions until they signed in again — and on a long-lived stream they might never sign in again.

#### The Fix
The middleware now calls `resolveLiveActor` for every request, which queries the current membership row through the membership port. This ensures that:

1. **Immediate enforcement:** Demotions take effect on the next request, not the next sign-in.
2. **Single source of truth:** Both middleware and services read the same membership row through the same code path.
3. **Consistent behavior:** No route or service can drift from the live membership rule.
4. **Graceful handling:** Absent or removed memberships resolve to `undefined`, which becomes unauthorized.

#### Evidence and Testing
The fix has been validated through multiple test suites:

- **Unit tests:** Verify that a demoted member loses permissions on the next request with the same access token.
- **Integration tests:** Confirm behavior against a real PostgreSQL database.
- **Regression tests:** Ensure workspace routes properly deny demoted owners.
- **Realtime tests:** Validate that removed members are refused at authentication (401) and membership changes between authentication and request execution are handled correctly (403).

```mermaid
sequenceDiagram
  participant Admin as "Admin"
  participant DB as "Database"
  participant Client as "Demoted Client"
  participant API as "API Server"

  Admin->>DB: "Change role from 'editor' to 'viewer'"
  Note over DB: "Device still shows 'editor'<br/>Membership shows 'viewer'"
  
  Client->>API: "Request with old access token"
  API->>DB: "Query LIVE membership"
  DB-->>API: "Returns 'viewer' role"
  API->>API: "Deny editor-only action"
  API-->>Client: "403 Forbidden"
  
  Note over Client,API: "Same token, different permissions<br/>No re-authentication required"
```

**Diagram sources**
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)

#### Implementation Details
The `actorFor` function in the middleware handles two cases:

1. **User-scoped devices:** Devices without a workspace (`device.workspaceId === undefined`) project `undefined` for both workspace and role, causing workspace-scoped actions to fail through the matrix's `cross_workspace` denial.

2. **Workspace-scoped devices:** Devices with a workspace call `resolveLiveActor`, which queries the current membership. If the membership is absent or removed, the function returns `undefined`, which the caller converts to the same `unauthorized` envelope as other unusable sessions.

#### Security Implications
This fix eliminates a significant security gap where:

- Long-running operations could continue with elevated permissions after demotion.
- WebSocket connections and streaming APIs could bypass role changes.
- The security model relied on clients re-authenticating to enforce policy changes.
- Attackers could potentially exploit the window between role changes and client re-authentication.

**Section sources**
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [server.ts:2432-2436](file://apps/api/src/server.ts#L2432-L2436)

## Troubleshooting Guide

### Common Issues
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Identity routes return unsupported | Missing or short HMAC key | Set `CODEHAVEN_AUTH_HMAC_KEY` to at least 32 characters |
| OTP appears accepted but never delivered | Recording email port used in production | Configure a real email provider |
| Demoted member retains access temporarily | Authorization trusts stale actor role instead of live membership | Ensure authorization goes through the live membership helper |
| Refresh token works repeatedly | Rotation did not occur or tokens were not replaced | Verify compare-and-swap rotation logic and client refresh flow |
| Login fails even though account exists | Normalized email mismatch or missing credential | Confirm email normalization and credential creation path |
| Demotion not taking effect | Middleware not using live membership resolution | Verify middleware calls `resolveLiveActor` instead of using device role snapshot |
| CSRF errors on form submissions | Missing or invalid CSRF token | Ensure BFF sets CSRF cookie and client includes X-CSRF-Token header |
| Tokens not persisting between tabs | Incorrect cookie security settings | Verify httpOnly, secure, and SameSite cookie attributes |
| BFF cannot reach API | Network connectivity or CORS issues | Check API origin configuration and network routing |

### Debugging Steps
1. Verify environment variables for HMAC key and email provider.
2. Inspect device records for token expiration, revocation, and workspace binding.
3. Check membership status for the user and workspace combination.
4. Review OTP challenge state: existence, expiration, consumption, and attempt count.
5. Confirm that all denial paths return indistinguishable forbidden responses at the API boundary.
6. **Critical:** Verify that the middleware resolves live membership through `resolveLiveActor` rather than trusting `device.role` snapshots.
7. **New:** Check BFF cookie configuration and CSRF token handling.
8. **New:** Verify BFF can reach the API and that CORS settings are correct.

**Section sources**
- [identity.ts:1-140](file://apps/api/src/identity.ts#L1-L140)
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [authorization.ts:1-87](file://apps/api/src/authorization.ts#L1-L87)
- [authenticate.ts:1-131](file://apps/api/src/middleware/authenticate.ts#L1-L131)
- [bff server.ts:1-597](file://apps/bff/src/server.ts#L1-L597)
- [bff identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)

## Conclusion
The CodeHaven authentication and authorization subsystem emphasizes safety over convenience across the BFF-API boundary:

- **BFF Layer**: Handles browser security including httpOnly cookie management, CSRF protection, and transparent token refresh
- **API Layer**: Manages identity logic, workspace membership, and authorization decisions
- Authorization is policy-driven, explicit, and workspace-scoped.
- Live membership is preferred over cached actor roles, preventing stale permission grants.
- Credentials are stored as hashes, with lockout and failure tracking.
- OTP codes are protected by HMAC and constrained by TTL and attempt limits.
- Tokens are hashed, rotatable, revocable, and membership-aware.
- Identity configuration refuses unsafe development shortcuts in production.
- **Critical security fix:** The middleware resolves live membership for every request, ensuring demotions take effect immediately without requiring reauthentication.
- **New boundary clarity**: The BFF is explicitly a client of the API's identity surface, holding no credentials of its own and adding no authorization rules beyond browser security requirements.

For secure operation, deployments must configure a strong HMAC key, a real email provider, and appropriate password hashing parameters consistent with the credential port contract. Authorization decisions should remain centralized in the domain engine, while API routes normalize denials to protect operational security. The live membership resolution pattern ensures that role changes propagate immediately across all active sessions and long-running operations. The BFF-API boundary ensures clean separation between browser-facing security concerns and backend identity logic.