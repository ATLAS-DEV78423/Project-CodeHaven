# Token System

<cite>
**Referenced Files in This Document**
- [tokens.ts](file://apps/api/src/auth/tokens.ts)
- [sessions.ts](file://apps/api/src/auth/sessions.ts)
- [authenticate.ts](file://apps/api/src/middleware/authenticate.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [memory.ts](file://apps/api/src/adapters/memory.ts)
- [server.ts](file://apps/api/src/server.ts)
- [index.ts](file://apps/api/src/index.ts)
- [tokens.test.ts](file://apps/api/test/tokens.test.ts)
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
This document describes the API token system that issues, validates, rotates, and revokes access tokens for authenticated devices. The system is intentionally not a JWT implementation: tokens are opaque, random values whose authenticity is established by comparing stored cryptographic hashes with incoming requests. A device holds a short-lived access token and a longer-lived refresh token; refreshing replaces both tokens atomically so that a single refresh value cannot be used twice.

The token layer works with an adapter port abstraction, allowing in-memory and Postgres implementations to share the same issuance and validation logic. Requests authenticate through a middleware that extracts a `Bearer` token, verifies it against the token store, and returns an authorization actor without loading a full HTTP session.

## Project Structure
The token system lives inside the API application and is composed from several focused modules:

```mermaid
graph TB
  subgraph "API Server"
    Routes["HTTP routes<br/>server.ts"]
    Middleware["Authentication middleware<br/>authenticate.ts"]
    SessionService["Session service<br/>sessions.ts"]
  end

  subgraph "Token Layer"
    TokenService["Token service<br/>tokens.ts"]
    Port["TokenPort interface<br/>ports.ts"]
  end

  subgraph "Persistence"
    MemoryAdapter["Memory adapter<br/>adapters/memory.ts"]
  end

  Routes --> Middleware
  Routes --> SessionService
  SessionService --> TokenService
  Middleware --> TokenService
  TokenService --> Port
  MemoryAdapter --> Port
```

**Diagram sources**
- [server.ts:2224-3005](file://apps/api/src/server.ts#L2224-L3005)
- [authenticate.ts:71-88](file://apps/api/src/middleware/authenticate.ts#L71-L88)
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [tokens.ts:76-170](file://apps/api/src/auth/tokens.ts#L76-L170)
- [ports.ts:64-121](file://apps/api/src/ports.ts#L64-L121)
- [memory.ts:1-112](file://apps/api/src/adapters/memory.ts#L1-L112)

**Section sources**
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [ports.ts:64-121](file://apps/api/src/ports.ts#L64-L121)
- [memory.ts:1-112](file://apps/api/src/adapters/memory.ts#L1-L112)
- [server.ts:2224-3005](file://apps/api/src/server.ts#L2224-L3005)

## Core Components
- **Token service:** Generates random access and refresh tokens, persists only their SHA-256 hashes, validates expiration, supports single-use rotation, and revokes devices.
- **Stored device model:** Represents one device’s identity, optional workspace binding, token hashes, expiration timestamps, and lifecycle markers such as revocation or membership removal.
- **Token port:** Abstracts persistence for save, hash lookup, compare-and-swap rotation, revocation, device listing, and workspace binding.
- **Authentication middleware:** Parses the `Authorization` header, delegates to the token service, and converts a valid device into an authorization actor.
- **Session service:** Bridges credential sign-in with token issuance and provides sign-out and user-wide revocation helpers.
- **HTTP routes:** Issue tokens after successful authentication flows, expose refresh and sign-out endpoints, and require bearer tokens on protected routes.

**Section sources**
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)
- [ports.ts:21-121](file://apps/api/src/ports.ts#L21-L121)
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [index.ts:84-88](file://apps/api/src/index.ts#L84-L88)
- [index.ts:199-199](file://apps/api/src/index.ts#L199-L199)

## Architecture Overview
The token system separates policy from transport:

1. Clients authenticate through credential-based routes.
2. The server calls the session service, which checks membership and asks the token service to issue a token pair.
3. Protected routes call the authentication middleware, which validates the bearer token via the token service.
4. Refreshing a token performs a compare-and-swap rotation so only one client can successfully rotate a given refresh token.
5. Revoking a device invalidates its current access token and prevents future refreshes.

```mermaid
sequenceDiagram
  participant Client as "Client"
  participant Routes as "HTTP routes<br/>server.ts"
  participant Sessions as "Session service<br/>sessions.ts"
  participant Tokens as "Token service<br/>tokens.ts"
  participant Port as "TokenPort<br/>ports.ts"
  participant Adapter as "In-memory adapter<br/>adapters/memory.ts"

  Client->>Routes: "POST /v1/auth/sign-in"
  Routes->>Sessions: "signIn(deviceId, userId, workspaceId, role)"
  Sessions->>Port: "findMembership(userId, workspaceId)"
  Port-->>Sessions: "membership or undefined"
  Sessions->>Tokens: "issue({ deviceId, userId, workspaceId, role })"
  Tokens->>Port: "saveDevice(device with hashed tokens)"
  Port->>Adapter: "store device"
  Adapter-->>Port: "done"
  Port-->>Tokens: "device saved"
  Tokens-->>Sessions: "IssuedTokens"
  Sessions-->>Routes: "{ ok: true, issued }"
  Routes-->>Client: "{ accessToken, refreshToken, expirations, deviceId }"
```

**Diagram sources**
- [server.ts:2720-2755](file://apps/api/src/server.ts#L2720-L2755)
- [sessions.ts:39-61](file://apps/api/src/auth/sessions.ts#L39-L61)
- [tokens.ts:86-108](file://apps/api/src/auth/tokens.ts#L86-L108)
- [memory.ts:45-57](file://apps/api/src/adapters/memory.ts#L45-L57)

## Detailed Component Analysis

### Token Service
The token service is the central authority for token generation, verification, rotation, and revocation.

#### Token Generation Algorithm
- Access tokens and refresh tokens are generated from cryptographically random bytes using Node’s `randomBytes`.
- Each token is encoded as base64url and constrained to 32 bytes, producing 43-character strings with 256 bits of entropy.
- Tokens are never signed and never contain claims. Their validity depends entirely on whether the server recognizes their stored hash.

#### Payload Structure
A freshly issued token pair is represented as:

| Field | Meaning |
|---|---|
| `accessToken` | Short-lived bearer token presented on every request |
| `refreshToken` | Long-lived single-use token exchanged for a new pair |
| `accessExpiresAt` | ISO timestamp when the access token expires |
| `refreshExpiresAt` | ISO timestamp when the refresh token expires |
| `device` | Persisted device record including identifiers, workspace binding, and lifecycle state |

#### Expiration Policy
- Default access token lifetime: 15 minutes.
- Default refresh token lifetime: 30 days.
- Both lifetimes are configurable through the factory options.
- Expiration uses the injected `now` clock, making behavior deterministic in tests.

#### Cryptographic Storage
- Raw tokens are never persisted.
- The access token is hashed with SHA-256 and stored as `tokenHash`.
- The refresh token is hashed with SHA-256 and stored as `refreshHash`.
- Incoming tokens are hashed the same way before any database lookup.

#### Rotation Strategy
Refreshing a token does not extend the old pair:
1. Look up the device by the refresh token hash.
2. Reject inactive, unknown, or expired refresh tokens.
3. Generate a new access token and a new refresh token.
4. Update the device row with new hashes and refreshed expirations.
5. Use compare-and-swap on the original refresh hash so concurrent refreshes cannot both succeed.
6. If another caller rotated first, the method returns no result instead of issuing a second pair.

#### Revocation Strategy
Revoking a device sets a revocation marker. Any subsequent access-token check or refresh attempt sees the device as inactive and fails. Revocation is idempotent because adapters update only if the device is not already revoked.

```mermaid
flowchart TD
  Start(["Refresh called"]) --> Validate["Validate refresh token shape"]
  Validate --> Lookup["Find device by refresh hash"]
  Lookup --> Active{"Device active?"}
  Active -->|No| Fail["Return undefined"]
  Active -->|Yes| Expired{"Refresh token expired?"}
  Expired -->|Yes| Fail
  Expired -->|No| Rotate["Mint new access and refresh tokens"]
  Rotate --> CompareSwap["Compare-and-swap by original refresh hash"]
  CompareSwap --> Rotated{"Rotation succeeded?"}
  Rotated -->|No| Fail
  Rotated -->|Yes| Return["Return new IssuedTokens"]
```

**Diagram sources**
- [tokens.ts:124-163](file://apps/api/src/auth/tokens.ts#L124-L163)

**Section sources**
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)
- [tokens.test.ts:1-196](file://apps/api/test/tokens.test.ts#L1-L196)

### Stored Device Model
The `StoredDevice` type represents the persisted state backing one device session.

| Field | Type | Purpose |
|---|---|---|
| `deviceId` | Device ID | Stable identifier for the device session |
| `userId` | User ID | Identity owner of the session |
| `workspaceId` | Optional workspace ID | Workspace scope; absent on user-scoped devices |
| `role` | Optional workspace role | Role bound at sign-in |
| `tokenHash` | SHA-256 hex digest | Hashed access token |
| `refreshHash` | SHA-256 hex digest | Hashed refresh token |
| `accessExpiresAt` | ISO timestamp | Access token expiry |
| `refreshExpiresAt` | ISO timestamp | Refresh token expiry |
| `revokedAt` | Optional ISO timestamp | Device revocation time |
| `removedAt` | Optional ISO timestamp | Membership removal projected by adapter |

Key design points:
- Raw tokens never appear in this model.
- `workspaceId` and `role` may be absent for user-scoped devices issued before workspace selection.
- `removedAt` is not a device column; it is projected from membership state by the adapter.
- A device is considered inactive if either `revokedAt` or `removedAt` is present.

**Section sources**
- [ports.ts:21-63](file://apps/api/src/ports.ts#L21-L63)
- [memory.ts:26-44](file://apps/api/src/adapters/memory.ts#L26-L44)

### Authentication Middleware
The middleware converts an incoming HTTP request into an authorization actor without maintaining server-side sessions.

Processing steps:
1. Read the `Authorization` header.
2. Require the scheme to be `Bearer`, case-insensitively per RFC 7235.
3. Extract the token after exactly one space.
4. Reject missing, malformed, empty, or whitespace-only headers.
5. Call `verifyAccess` with the extracted token.
6. Map a valid device to an `AuthorizationActor`, preserving optional workspace and role.
7. Return a uniform failure response for all invalid cases.

All invalid-token paths return the same `unauthorized` envelope. There is no branch that distinguishes unknown, expired, revoked, malformed, or removed-membership tokens.

```mermaid
flowchart TD
  Request["Incoming HTTP request"] --> Header["Read Authorization header"]
  Header --> ValidScheme{"Header is 'Bearer <token>'?"}
  ValidScheme -->|No| Unauthorized["Return unauthorized"]
  ValidScheme -->|Yes| Verify["Call verifyAccess(token)"]
  Verify --> ValidDevice{"Device valid and active?"}
  ValidDevice -->|No| Unauthorized
  ValidDevice -->|Yes| Actor["Project AuthorizationActor"]
  Actor --> Success["Return authenticated result"]
```

**Diagram sources**
- [authenticate.ts:28-88](file://apps/api/src/middleware/authenticate.ts#L28-L88)

**Section sources**
- [authenticate.ts:1-88](file://apps/api/src/middleware/authenticate.ts#L1-L88)

### Session Service
The session service connects credential-based sign-in to token issuance.

Responsibilities:
- Validate that the requested workspace exists and that the user has a live membership.
- Enforce that the requested role matches the authoritative membership role.
- Delegate token creation to the token service.
- Revoke a specific device on sign-out.
- Revoke all live devices for a user during account-level security actions.

Important distinction:
- Sign-out targets one device, not the whole account.
- `revokeAllForUser` iterates over devices owned by the user and revokes each live device once.

**Section sources**
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)

### HTTP Route Integration
The API server wires everything together:

- Creates the token service with the configured device port and a controllable clock.
- Issues tokens after successful credential sign-in flows.
- Exposes `/v1/auth/refresh` for rotating token pairs.
- Exposes `/v1/auth/sign-out` for device-specific revocation.
- Uses the `authenticate` middleware on protected routes.
- Returns a consistent session body containing device identity, optional workspace binding, both tokens, and expiration timestamps.

Refresh route behavior:
- Validates the refresh payload.
- Calls the token service refresh method.
- Treats unknown, expired, revoked, and replayed refresh tokens as a generic invalid refresh.
- Returns the new token pair on success.

Protected route behavior:
- Calls `authenticate` before business logic.
- Uses the resulting actor for authorization decisions.
- Passes the device ID alongside the actor where sign-out or device-scoped operations need it.

**Section sources**
- [server.ts:2224-2224](file://apps/api/src/server.ts#L2224-L2224)
- [server.ts:2983-3005](file://apps/api/src/server.ts#L2983-L3005)
- [server.ts:3004-3016](file://apps/api/src/server.ts#L3004-L3016)
- [server.ts:1157-1169](file://apps/api/src/server.ts#L1157-L1169)

### Token Port and In-Memory Adapter
The token port defines the persistence contract for device records. The in-memory adapter implements it as a reference implementation and is also used by tests.

Contract highlights:
- `saveDevice`: Upserts a device by device ID.
- `findDeviceByAccessHash` / `findDeviceByRefreshHash`: Index-like equality lookups by stored hash.
- `rotateDevice`: Compare-and-swap keyed by device ID and expected refresh hash; returns boolean success.
- `revokeDevice`: Sets revocation timestamp idempotently.
- `bindDevice`: Records workspace and role for user-scoped devices.
- `listDevicesForUser`: Lists devices owned by a user.

The memory adapter also projects `removedAt` onto reads when a membership exists and is removed, simulating how the Postgres adapter joins device and membership state.

**Section sources**
- [ports.ts:64-121](file://apps/api/src/ports.ts#L64-L121)
- [memory.ts:1-112](file://apps/api/src/adapters/memory.ts#L1-L112)

## Dependency Analysis
The token system is intentionally layered to minimize coupling between HTTP concerns, business logic, and persistence.

```mermaid
graph LR
  Server["server.ts"] --> AuthMiddleware["authenticate.ts"]
  Server --> SessionService["sessions.ts"]
  SessionService --> TokenService["tokens.ts"]
  AuthMiddleware --> TokenService
  TokenService --> Ports["ports.ts"]
  MemoryAdapter["adapters/memory.ts"] --> Ports
  PublicExports["index.ts"] --> TokenService
  PublicExports --> AuthMiddleware
  PublicExports --> SessionService
```

**Diagram sources**
- [server.ts:2224-3005](file://apps/api/src/server.ts#L2224-L3005)
- [authenticate.ts:71-88](file://apps/api/src/middleware/authenticate.ts#L71-L88)
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [tokens.ts:76-170](file://apps/api/src/auth/tokens.ts#L76-L170)
- [ports.ts:64-121](file://apps/api/src/ports.ts#L64-L121)
- [memory.ts:1-112](file://apps/api/src/adapters/memory.ts#L1-L112)
- [index.ts:84-88](file://apps/api/src/index.ts#L84-L88)
- [index.ts:199-199](file://apps/api/src/index.ts#L199-L199)

Coupling notes:
- The token service depends only on the abstract port, not on HTTP, sessions, or storage technology.
- The session service depends on both the token port and membership port but not on HTTP.
- The authentication middleware depends on the token service but not on persistence directly.
- Tests use the in-memory adapter and a controlled clock to validate issuance, rotation, revocation, and concurrency behavior.

**Section sources**
- [tokens.ts:76-170](file://apps/api/src/auth/tokens.ts#L76-L170)
- [authenticate.ts:71-88](file://apps/api/src/middleware/authenticate.ts#L71-L88)
- [sessions.ts:1-77](file://apps/api/src/auth/sessions.ts#L1-L77)
- [index.ts:84-88](file://apps/api/src/index.ts#L84-L88)

## Performance Considerations
- Token validation avoids heavy cryptography: each request hashes the bearer token once and performs a direct hash lookup.
- Refresh rotation uses a compare-and-swap pattern to prevent double-spending while keeping the operation close to a single write.
- Access tokens are short-lived, reducing the window in which a stolen token remains useful.
- The in-memory adapter scans all devices for hash matching; production should rely on indexed database lookups for scalability.
- Membership removal is projected on read, meaning verification may perform a second membership lookup. The code comments explicitly acknowledge this tradeoff and explain why it cannot safely be collapsed into one statement under row-level security constraints.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Common Token Errors
| Symptom | Likely Cause | Resolution |
|---|---|---|
| Bearer token rejected | Missing, malformed, or wrong scheme in `Authorization` header | Send `Authorization: Bearer <token>` with exactly one space |
| Unknown token | Wrong token value or token was rotated or revoked | Obtain a fresh token through refresh or re-authentication |
| Expired access token | More than 15 minutes passed since issuance | Refresh the token pair |
| Invalid refresh token | Expired, revoked, unknown, or already spent | Retry with the latest refresh token returned by the most recent successful refresh |
| Concurrent refresh produces only one winner | Compare-and-swap rotation rejected duplicate refresh attempts | Use the newer token pair returned by the winning refresh |
| Token stopped working after sign-out | Device was revoked | Re-authenticate |
| Token stopped working after member removal | Membership removal projects `removedAt` and marks device inactive | Re-authenticate with current membership |

### Error Response Behavior
- All authentication failures return the same `unauthorized` error envelope.
- Refresh failures treat unknown, expired, revoked, and replayed refresh tokens uniformly.
- Clients must not inspect error messages to distinguish causes; they should treat them as retryable or redirect-to-login signals.

**Section sources**
- [authenticate.ts:28-88](file://apps/api/src/middleware/authenticate.ts#L28-L88)
- [server.ts:2983-3000](file://apps/api/src/server.ts#L2983-L3000)
- [tokens.test.ts:60-196](file://apps/api/test/tokens.test.ts#L60-L196)

## Conclusion
The token system implements a secure, simple, and testable approach to API authorization. By using opaque random tokens backed by stored SHA-256 hashes rather than self-contained JWT payloads, it centralizes trust in the server’s persistent device record. Short access tokens limit exposure, long refresh tokens reduce re-authentication frequency, and single-use compare-and-swap rotation prevents replay and concurrent minting. The port abstraction cleanly separates token logic from HTTP and storage details, while the authentication middleware keeps request authorization lightweight and uniform.

For clients, the practical model is:
- Store both `accessToken` and `refreshToken`.
- Send the access token as `Authorization: Bearer`.
- On refresh failures, fall back to re-authentication.
- Respect expiration timestamps.
- Prefer secure, platform-managed storage for tokens.
- Treat all authentication errors as non-recoverable without user interaction.

Security considerations covered by the implementation include:
- Randomness and entropy for token generation.
- No client-trustworthy claims in tokens.
- Server-side hash verification only.
- Short access token lifetime.
- Single-use refresh token rotation.
- Immediate invalidation through revocation.
- Membership removal rejection independent of token expiration.
- Uniform error responses to avoid leaking internal state.

[No sources needed since this section summarizes without analyzing specific files]