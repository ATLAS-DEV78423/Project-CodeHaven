# Authentication API

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/api/src/server.ts)
- [tokens.ts](file://apps/api/src/auth/tokens.ts)
- [main.ts](file://apps/api/src/main.ts)
- [accounts.ts](file://apps/api/src/credentials/accounts.ts)
</cite>

## Update Summary
**Changes Made**
- Updated RLS boot validation section to reflect superuser and bypassrls checks
- Updated fixture-session seam documentation to show forced closure in production
- Updated sign-in throttling documentation to specify (email, source_address) keying
- Updated realtime ticket documentation to reflect membership removal checks
- Added security considerations for database role enforcement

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
This document describes CodeHaven's authentication API surface exposed by the API server. It covers the complete identity lifecycle:

- Account creation with email and password.
- Credential-based sign-in.
- Email verification using a one-time code.
- OTP request and verify flows for email verification, password reset, step-up authentication, and passwordless login.
- Bearer token sessions scoped to a user without workspace binding until a workspace is selected.

All request bodies are validated through Zod-like parsers implemented in the API server. Responses use a uniform error envelope returned by the API's error helper. The implementation does not use JWTs; access and refresh tokens are opaque random values stored as hashes.

## Project Structure
The authentication endpoints are defined in the API server's HTTP router. Request validation is performed by local parsing functions that mirror the intended Zod schemas. Token issuance and rotation live in a dedicated token service module.

```mermaid
graph TB
    Client["Client"] --> Router["API Server Router<br/>apps/api/src/server.ts"]
    Router --> Parsers["Zod-style Parsers<br/>parseRegister / parseSignInCredentials / parseEmailCode / parseOtpRequest / parseOtpVerify"]
    Router --> RateLimiters["Rate Limiters"]
    Router --> AccountService["Account Service Ports"]
    Router --> ChallengePort["Challenge Port"]
    Router --> EmailPort["Email Delivery Port"]
    Router --> Tokens["Token Service<br/>apps/api/src/auth/tokens.ts"]
    Tokens --> Store["Device/Token Store"]
```

**Diagram sources**
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

**Section sources**
- [server.ts:240-560](file://apps/api/src/server.ts#L240-L560)
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

## Core Components

### Authentication Endpoints

| Endpoint | Method | URL Pattern | Auth Required | Purpose |
|---|---:|---|---:|---|
| Register | `POST` | `/v1/auth/register` | No | Create an unverified account from email and password. |
| Sign-in | `POST` | `/v1/auth/sign-in` | No | Authenticate with email and password. |
| Email verification | `POST` | `/v1/auth/email/verify` | No | Verify an email address using a one-time code. |
| OTP request | `POST` | `/v1/auth/otp/request` | No | Request an OTP for email verification, password reset, step-up, or login. |
| OTP verify | `POST` | `/v1/auth/otp/verify` | No | Consume an OTP and either prove control of an email or issue a session. |

All endpoints accept JSON bodies. Unknown keys are rejected by the bounded record parser, so clients should send only the documented fields.

**Section sources**
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)

### Request Validation Schemas

The server implements its own validators rather than importing external Zod packages. They behave like strict Zod schemas: required fields must be present, optional fields must be strings, and extra fields cause validation failure.

| Parser | Required Fields | Optional Fields | Validation Rules |
|---|---|---|---|
| `parseRegister` | `email`, `password` | `displayName`, `deviceLabel` | Email bounded to 254 characters; password bounded to 1024 characters; optional labels bounded to 120 characters. |
| `parseSignInCredentials` | `email`, `password` | None | Email bounded to 254 characters; password bounded to 1024 characters. |
| `parseEmailCode` | `email`, `code` | None | Email bounded to 254 characters; code must pass OTP code validation. |
| `parseOtpRequest` | `email`, `purpose` | None | Email bounded to 254 characters; purpose must be a closed set of OTP purposes. |
| `parseOtpVerify` | `email`, `code`, `purpose` | None | Email bounded to 254 characters; code must pass OTP code validation; purpose must be valid. |

The OTP purposes used by these parsers include `email_verification`, `password_reset`, `step_up`, and `login`.

**Section sources**
- [server.ts:602-690](file://apps/api/src/server.ts#L602-L690)

### Session Model

Successful registration verification, credential sign-in, and certain OTP verifications return a bearer-token session body. The session contains:

- `deviceId`: unique device identifier.
- `userId`: the authenticated user.
- `workspaceId`: null when no workspace has been selected.
- `role`: null when no workspace role has been bound.
- `accessToken`: short-lived bearer token.
- `refreshToken`: long-lived single-use refresh token.
- `accessExpiresAt`: ISO timestamp for access token expiry.
- `refreshExpiresAt`: ISO timestamp for refresh token expiry.

A user-scoped session is issued without workspace binding. Until `POST /v1/workspaces/:id/select` binds the device against a live membership, the session reports null workspace and role and fails closed on workspace-scoped actions.

Access tokens expire after 15 minutes. Refresh tokens expire after 30 days and rotate on each successful refresh. Tokens are opaque random bytes; their SHA-256 hashes are persisted, never the raw tokens.

```mermaid
classDiagram
    class IssuedTokens {
        +string accessToken
        +string refreshToken
        +string accessExpiresAt
        +string refreshExpiresAt
        +StoredDevice device
    }

    class StoredDevice {
        +string deviceId
        +string userId
        +string workspaceId
        +WorkspaceRole role
        +string tokenHash
        +string refreshHash
        +string accessExpiresAt
        +string refreshExpiresAt
    }

    class TokenService {
        +issue(input) IssuedTokens
        +verifyAccess(token) StoredDevice
        +refresh(refreshToken) IssuedTokens
        +revokeDevice(deviceId) void
    }

    IssuedTokens --> StoredDevice : "contains"
    TokenService --> IssuedTokens : "issues"
    TokenService --> StoredDevice : "verifies and rotates"
```

**Diagram sources**
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)
- [server.ts:1157-1168](file://apps/api/src/server.ts#L1157-L1168)

**Section sources**
- [server.ts:1157-1168](file://apps/api/src/server.ts#L1157-L1168)
- [server.ts:2600-2604](file://apps/api/src/server.ts#L2600-L2604)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

## Architecture Overview

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Router as "API Server Router"
    participant Parsers as "Validation Parsers"
    participant Account as "Account Service"
    participant Challenges as "Challenge Port"
    participant Email as "Email Port"
    participant Tokens as "Token Service"

    Client->>Router: "POST /v1/auth/register"
    Router->>Parsers: "parseRegister(body)"
    Parsers-->>Router: "validated email/password"
    Router->>Account: "register(email, password)"
    Account-->>Router: "success or rejection"
    Router-->>Client: "201 registered"

    Client->>Router: "POST /v1/auth/email/verify"
    Router->>Parsers: "parseEmailCode(body)"
    Router->>Account: "verifyEmail(email, code)"
    Account-->>Router: "account or rejection"
    Router->>Tokens: "issue user-scoped session"
    Tokens-->>Router: "IssuedTokens"
    Router-->>Client: "200 session body"
```

**Diagram sources**
- [server.ts:2648-2718](file://apps/api/src/server.ts#L2648-L2718)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

## Detailed Component Analysis

### POST /v1/auth/register

**Purpose:** Create an account from email and password. The account is created unverified.

**Authentication:** Not required.

**Rate limiting:** Per normalized email and client connection address. Default limit is five attempts per hour.

**Request schema:**

| Field | Type | Required | Description |
|---|---|---:|---|
| `email` | string | Yes | Normalized email address, up to 254 characters. |
| `password` | string | Yes | Password, up to 1024 characters. |
| `displayName` | string | No | Display name, up to 120 characters. |
| `deviceLabel` | string | No | Client label used during registration; it is accepted but deliberately dropped because the current device model has no label column. |

**Response:**

| Status | Body | Meaning |
|---:|---|---|
| `201` | `{ registered: true }` | Account creation succeeded, even if the email was already taken. |
| `400` | Error envelope | Invalid JSON or invalid request body. |
| `429` | Error envelope | Too many registration attempts. |
| `501` | Error envelope | Accounts are not available on this server. |

The endpoint collapses "already exists" into the same success response as a fresh registration. This prevents enumeration of existing emails.

```mermaid
flowchart TD
    Start(["POST /v1/auth/register"]) --> Parse["Parse and validate body"]
    Parse --> Valid{"Body valid?"}
    Valid -->|No| BadRequest["400 invalid_request"]
    Valid -->|Yes| CheckRate["Check rate limit"]
    CheckRate --> Limited{"Rate limited?"}
    Limited -->|Yes| TooMany["429 rate_limited"]
    Limited -->|No| Register["Call accountService.register"]
    Register --> Result{"Registration result"}
    Result -->|Rejected non-email-taken| InvalidRegistration["400 invalid_request"]
    Result -->|Success or email-taken| Created["201 registered"]
```

**Diagram sources**
- [server.ts:2648-2689](file://apps/api/src/server.ts#L2648-L2689)

**Section sources**
- [server.ts:369-401](file://apps/api/src/server.ts#L369-L401)
- [server.ts:602-622](file://apps/api/src/server.ts#L602-L622)
- [server.ts:2580-2689](file://apps/api/src/server.ts#L2580-L2689)

### POST /v1/auth/sign-in

**Purpose:** Authenticate with email and password and receive a user-scoped bearer token session.

**Authentication:** Not required.

**Rate limiting:** Throttling is keyed per `(email, source_address)` tuple. A flood aimed at a known address fills that attacker's budget rather than the account owner's, preventing denial-of-service against legitimate users. Absent a connection address, throttling falls back to email-only keying.

**Updated** Sign-in throttling now uses `(email, source_address)` keying to prevent attackers from blocking real users while targeting specific accounts.

**Request schema:**

| Field | Type | Required | Description |
|---|---|---:|---|
| `email` | string | Yes | Normalized email address, up to 254 characters. |
| `password` | string | Yes | Password, up to 1024 characters. |

**Response:**

| Status | Body | Meaning |
|---:|---|---|
| `200` | Session body | Successful authentication. |
| `401` | Error envelope | Unknown email, wrong password, unverified account, locked account, throttled address, or unsupported server. |
| `400` | Error envelope | Invalid JSON or invalid request body. |
| `501` | Error envelope | Accounts are not available on this server. |

The response shape includes null workspace and null role because sign-in issues a user-scoped session before any workspace selection.

```mermaid
sequenceDiagram
    participant Client as "Client"
    participant Router as "API Server Router"
    participant Account as "Account Service"
    participant Tokens as "Token Service"

    Client->>Router: "POST /v1/auth/sign-in"
    Router->>Router: "parseSignInCredentials"
    Router->>Account: "signIn(email, password, source_address)"
    Account-->>Router: "rejected with bounded delay"
    Router-->>Client: "401 unauthorized"

    Client->>Router: "POST /v1/auth/sign-in"
    Router->>Account: "signIn(email, password, source_address)"
    Account-->>Router: "success"
    Router->>Tokens: "issue user-scoped session"
    Tokens-->>Router: "IssuedTokens"
    Router-->>Client: "200 session body"
```

**Diagram sources**
- [server.ts:2720-2753](file://apps/api/src/server.ts#L2720-L2753)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

**Section sources**
- [server.ts:369-401](file://apps/api/src/server.ts#L369-L401)
- [server.ts:637-650](file://apps/api/src/server.ts#L637-L650)
- [server.ts:2720-2753](file://apps/api/src/server.ts#L2720-L2753)
- [accounts.ts:103-105](file://apps/api/src/credentials/accounts.ts#L103-L105)

### POST /v1/auth/email/verify

**Purpose:** Verify an email address using a one-time code sent during registration. On success, returns a user-scoped bearer token session.

**Authentication:** Not required.

**Rate limiting:** No explicit per-endpoint limiter is shown here; the OTP request side is separately rate-limited.

**Request schema:**

| Field | Type | Required | Description |
|---|---|---:|---|
| `email` | string | Yes | Normalized email address, up to 254 characters. |
| `code` | string | Yes | One-time verification code. |

**Response:**

| Status | Body | Meaning |
|---:|---|---|
| `200` | Session body | Email verified and user session issued. |
| `401` | Error envelope | Wrong, expired, reused, exhausted, or otherwise invalid code. |
| `400` | Error envelope | Invalid JSON or invalid request body. |
| `501` | Error envelope | Accounts are not available on this server. |

Verification failures do not reveal whether the email exists or which specific validation rule failed.

**Section sources**
- [server.ts:623-636](file://apps/api/src/server.ts#L623-L636)
- [server.ts:2691-2718](file://apps/api/src/server.ts#L2691-L2718)

### POST /v1/auth/otp/request

**Purpose:** Request an OTP for one of four purposes:

- `email_verification`: resend or initiate verification after registration.
- `password_reset`: trigger password reset through the account service.
- `step_up`: obtain a confirmation code for sensitive operations.
- `login`: obtain a passwordless sign-in code.

**Authentication:** Not required.

**Rate limiting:** Per normalized email and client connection address. Default limit is five requests per hour.

**Request schema:**

| Field | Type | Required | Description |
|---|---|---:|---|
| `email` | string | Yes | Normalized email address, up to 254 characters. |
| `purpose` | string | Yes | One of `email_verification`, `password_reset`, `step_up`, `login`. |

**Response:**

| Status | Body | Meaning |
|---:|---|---|
| `200` | `{ requested: true }` | Request accepted. |
| `400` | Error envelope | Invalid JSON or invalid request body. |
| `429` | Error envelope | Too many OTP request attempts. |
| `501` | Error envelope | Accounts or challenge delivery ports are unavailable. |

For `password_reset`, the account service owns issuing and delivering the reset challenge. For other purposes, the router looks up the account, issues a HMAC-protected challenge, and delivers an email containing the code. An unknown email produces the same response as a known email, preventing enumeration.

```mermaid
flowchart TD
    Start(["POST /v1/auth/otp/request"]) --> Parse["parseOtpRequest"]
    Parse --> Valid{"Valid?"}
    Valid -->|No| BadRequest["400 invalid_request"]
    Valid -->|Yes| Rate["Check OTP rate limit"]
    Rate --> Limited{"Limited?"}
    Limited -->|Yes| TooMany["429 rate_limited"]
    Limited -->|No| Purpose{"Purpose"}
    Purpose -->|password_reset| Reset["accountService.requestPasswordReset"]
    Purpose -->|other| Challenge["Issue HMAC challenge and send email"]
    Reset --> Ok["200 requested"]
    Challenge --> Ok
```

**Diagram sources**
- [server.ts:2755-2789](file://apps/api/src/server.ts#L2755-L2789)

**Section sources**
- [server.ts:652-665](file://apps/api/src/server.ts#L652-L665)
- [server.ts:2580-2600](file://apps/api/src/server.ts#L2580-L2600)
- [server.ts:2755-2789](file://apps/api/src/server.ts#L2755-L2789)

### POST /v1/auth/otp/verify

**Purpose:** Validate an OTP and take action depending on its purpose.

**Authentication:** Not required.

**Rate limiting:** No explicit per-endpoint limiter is shown.

**Request schema:**

| Field | Type | Required | Description |
|---|---|---:|---|
| `email` | string | Yes | Normalized email address, up to 254 characters. |
| `code` | string | Yes | One-time code. |
| `purpose` | string | Yes | One of `email_verification`, `password_reset`, `step_up`, `login`. |

**Response:**

| Status | Body | Meaning |
|---:|---|---|
| `200` | Session body | Email verification succeeded, or passwordless login succeeded. |
| `200` | `{ verified: true }` | OTP proved mailbox possession for `step_up` or another non-login purpose. |
| `401` | Error envelope | Wrong, expired, reused, exhausted, wrong-purpose, locked, or unverified account. |
| `400` | Error envelope | Invalid JSON or invalid request body. |
| `501` | Error envelope | Accounts or challenge ports are unavailable. |

Behavior by purpose:

- `email_verification`: calls the account service to consume the challenge and mark the address verified, then issues a user-scoped session.
- Other purposes: consumes the HMAC-protected challenge directly. If verification succeeds and the purpose is not `login`, the endpoint returns `{ verified: true }` without issuing a session.
- `login`: after consuming the challenge, checks that the account is verified and unlocked, then issues a user-scoped session.

```mermaid
flowchart TD
    Start(["POST /v1/auth/otp/verify"]) --> Parse["parseOtpVerify"]
    Parse --> Valid{"Valid?"}
    Valid -->|No| BadRequest["400 invalid_request"]
    Valid -->|Yes| Purpose{"Purpose"}
    Purpose -->|email_verification| VerifyEmail["accountService.verifyEmail"]
    VerifyEmail --> EmailOk{"Verified?"}
    EmailOk -->|No| Unauthorized["401 unauthorized"]
    EmailOk -->|Yes| IssueSession["Issue user session"]
    Purpose -->|other| ConsumeChallenge["Consume HMAC challenge"]
    ConsumeChallenge --> ChallengeOk{"Consumed?"}
    ChallengeOk -->|No| Unauthorized
    ChallengeOk -->|Yes| IsLogin{"Is login?"}
    IsLogin -->|No| Verified["200 verified"]
    IsLogin -->|Yes| LoginGate["Check account verified and unlocked"]
    LoginGate --> GateOk{"Allowed?"}
    GateOk -->|No| Unauthorized
    GateOk -->|Yes| IssueSession
```

**Diagram sources**
- [server.ts:2802-2866](file://apps/api/src/server.ts#L2802-L2866)

**Section sources**
- [server.ts:666-679](file://apps/api/src/server.ts#L666-L679)
- [server.ts:2802-2866](file://apps/api/src/server.ts#L2802-L2866)

### Practical curl Examples

These examples demonstrate typical client workflows. Replace placeholders such as `<BASE_URL>`, `<EMAIL>`, `<PASSWORD>`, and `<CODE>` with real values.

**Register an account**

```bash
curl -X POST "<BASE_URL>/v1/auth/register" \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","password":"<PASSWORD>"}'
```

Expected success response:

```json
{
  "registered": true
}
```

**Sign in**

```bash
curl -X POST "<BASE_URL>/v1/auth/sign-in" \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","password":"<PASSWORD>"}'
```

Expected success response:

```json
{
  "deviceId": "<DEVICE_ID>",
  "userId": "<USER_ID>",
  "workspaceId": null,
  "role": null,
  "accessToken": "<ACCESS_TOKEN>",
  "refreshToken": "<REFRESH_TOKEN>",
  "accessExpiresAt": "<ISO_TIMESTAMP>",
  "refreshExpiresAt": "<ISO_TIMESTAMP>"
}
```

**Verify email**

```bash
curl -X POST "<BASE_URL>/v1/auth/email/verify" \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","code":"<CODE>"}'
```

Expected success response: a session body identical to sign-in.

**Request OTP**

```bash
curl -X POST "<BASE_URL>/v1/auth/otp/request" \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","purpose":"email_verification"}'
```

Expected success response:

```json
{
  "requested": true
}
```

**Verify OTP**

```bash
curl -X POST "<BASE_URL>/v1/auth/otp/verify" \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","code":"<CODE>","purpose":"email_verification"}'
```

Expected success response: a session body for email verification or passwordless login, or `{ verified: true }` for step-up confirmation.

**Section sources**
- [server.ts:2648-2866](file://apps/api/src/server.ts#L2648-L2866)
- [server.ts:1157-1168](file://apps/api/src/server.ts#L1157-L1168)

## Dependency Analysis

```mermaid
graph LR
    Server["API Server<br/>apps/api/src/server.ts"] --> Parsers["Validators<br/>parseRegister / parseSignInCredentials / parseEmailCode / parseOtpRequest / parseOtpVerify"]
    Server --> RateLimit["createRateLimiter"]
    Server --> AccountPorts["AccountPorts"]
    Server --> ChallengePorts["Challenge Port"]
    Server --> EmailPorts["Email Port"]
    Server --> Tokens["Token Service<br/>apps/api/src/auth/tokens.ts"]
    Tokens --> Store["Token Store"]
```

**Diagram sources**
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

Key dependencies:

- The router depends on optional ports. If account-related ports are missing, routes return `unsupported` rather than partially accepting requests.
- Registration and sign-in delegate account state changes to the account service.
- Non-password-reset OTP flows depend on a challenge port and an email delivery port.
- All successful identity proofs eventually call the token service to issue a device-scoped session.

**Section sources**
- [server.ts:240-560](file://apps/api/src/server.ts#L240-L560)
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)

## Performance Considerations

- **Bounded progressive delays:** A refused credential sign-in sleeps a computed delay based on failure count, capped at two seconds. This reduces timing-based enumeration between wrong passwords and unknown addresses.
- **Rate limits:** Registration, OTP requests, and reset requests are rate-limited per email and client connection address. The default window is one hour with five attempts.
- **Body size cap:** Requests larger than 64 KiB are rejected as invalid JSON, reducing memory pressure from oversized payloads.
- **Token TTLs:** Access tokens expire after 15 minutes to limit exposure. Refresh tokens last 30 days but rotate on each use.
- **Opaque tokens:** Tokens are random bytes, not JWTs, avoiding signature verification overhead and claim trust assumptions. Only hashes are persisted.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Response | Action |
|---|---|---:|---|
| `400 invalid_request` | Missing required field, extra field, invalid email length, invalid OTP code, or invalid purpose. | Error envelope. | Validate the request body against the endpoint's schema. |
| `401 unauthorized` | Wrong password, unknown email, wrong/expired/reused/exhausted code, locked account, unverified account, or inactive session. | Error envelope. | Do not treat all 401 responses as equivalent; inspect the endpoint. Some endpoints intentionally collapse multiple failure causes. |
| `429 rate_limited` | Too many registration, OTP request, or reset attempts. | Error envelope. | Back off and retry later. |
| `501 unsupported` | The server lacks the required account, challenge, email, or token port. | Error envelope. | Confirm the deployment exposes the required ports. |
| Session shows null workspace and role | User-scoped session issued before workspace selection. | Session body with null fields. | Call `POST /v1/workspaces/:id/select` to bind the device. |
| Refresh fails repeatedly | Refresh token may have been rotated or revoked. | Error envelope. | Re-authenticate using sign-in or OTP login. |
| Server fails to start | Database role bypasses row-level security (superuser or BYPASSRLS). | Startup error. | Configure the database connection to use a role that enforces RLS. |
| Realtime tickets denied | Member removed before ticket request or user-scoped session without workspace binding. | Forbidden error. | Ensure the user has an active workspace membership and call workspace selection first. |

Security considerations:

- **Non-enumerating responses:** Registration, OTP request, and sign-in collapse distinct failure states so callers cannot determine whether an email exists.
- **HMAC-protected challenges:** OTP challenges issued outside the account service are signed with a deployment-specific HMAC key.
- **Password hashing:** The system uses Argon2id for password hashing. Weak passwords are rejected by the route-level password acceptability check.
- **Bearer tokens:** Clients must send the access token in the `Authorization: Bearer <token>` header for protected endpoints.
- **Session scope:** Before workspace selection, sessions have no workspace or role and fail closed on workspace-scoped operations.
- **Database role enforcement:** Production deployments refuse to boot if connected as a superuser or a role with BYPASSRLS, ensuring tenant isolation policies are always enforced.
- **Fixture seam closure:** The fixture-session seam is permanently closed in production regardless of environment flags, preventing unauthenticated access through test-only paths.
- **Sign-in throttling:** Throttling keys on `(email, source_address)` to prevent attackers from blocking legitimate users while targeting specific accounts.

**Section sources**
- [server.ts:240-560](file://apps/api/src/server.ts#L240-L560)
- [server.ts:2580-3010](file://apps/api/src/server.ts#L2580-L3010)
- [tokens.ts:1-170](file://apps/api/src/auth/tokens.ts#L1-L170)
- [main.ts:150-220](file://apps/api/src/main.ts#L150-L220)
- [accounts.ts:103-105](file://apps/api/src/credentials/accounts.ts#L103-L105)

## Conclusion
CodeHaven's authentication API provides a controlled identity lifecycle built around strict request validation, non-enumerating error behavior, bounded brute-force protection, HMAC-protected OTP challenges, and Argon2id password hashing. Successful identity proofs produce user-scoped bearer token sessions that remain workspace-unbound until the client explicitly selects a workspace. The system includes hardened startup checks that refuse to serve when the database role bypasses row-level security, permanently closes test seams in production, and implements sophisticated throttling that protects legitimate users from targeted attacks. Clients should handle both success and error envelopes carefully, avoid assuming uniqueness in error messages, and respect rate limits and token expiration semantics.

[No sources needed since this section summarizes without analyzing specific files]