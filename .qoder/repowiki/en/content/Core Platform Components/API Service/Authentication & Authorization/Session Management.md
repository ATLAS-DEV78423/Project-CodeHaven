# Session Management

<cite>
**Referenced Files in This Document**
- [server.ts](file://apps/bff/src/server.ts)
- [identity.ts](file://apps/bff/src/identity.ts)
- [http.ts](file://apps/bff/src/http.ts)
- [supabase.ts](file://apps/bff/src/supabase.ts)
- [session.ts](file://design/studio/src/lib/session.ts)
- [api.ts](file://design/studio/src/lib/api.ts)
- [http.ts](file://design/studio/src/lib/http.ts)
- [server.ts](file://apps/api/src/server.ts)
</cite>

## Update Summary
**Changes Made**
- Replaced the previous bearer-token model with an HTTP-only cookie architecture managed by the BFF.
- Added documentation for the BFF as a same-origin identity proxy that holds API session cookies and exposes only a public user identity to the browser.
- Documented email code verification gating device and session creation.
- Updated authentication flow diagrams to show BFF-mediated cookie handling instead of direct browser-to-API token exchange.
- Added CSRF protection details for the BFF's double-submit pattern.
- Removed references to client-side token ownership since browsers no longer hold credentials directly.

## Table of Contents
1. [Introduction](#introduction)
2. [Project Structure](#project-structure)
3. [Core Components](#core-components)
4. [Architecture Overview](#architecture-overview)
5. [Detailed Component Analysis](#detailed-component-analysis)
6. [Dependency Analysis](#dependency-analysis)
7. [Performance Considerations](#performance-considerations)
8. [Troubleshooting Guide](#troubleshooting-guide)
9. [Security Considerations](#security-considerations)
10. [Conclusion](#conclusion)

## Introduction
This document explains the current session management system, which is split between two layers:

- The **BFF** (`apps/bff`) is the browser-facing edge. It holds `apps/api` access and refresh tokens in HTTP-only cookies so the page never sees credentials. It also issues a readable CSRF cookie, validates double-submit tokens on state-changing requests, proxies API calls, and exposes `/bff/auth/session`, `/bff/auth/sign-in`, `/bff/auth/sign-out`, `/bff/auth/verify-email`, `/bff/auth/resend`, provider hand-off routes, and a general `/bff/api/*` proxy.
- The **API** (`apps/api`) remains the authority for issuing user-scoped device sessions, verifying bearer tokens, refreshing single-use refresh tokens, signing out devices, and answering `/v1/me`.

The key architectural shift from earlier designs is that the browser no longer owns token lifetime. Instead, it owns only a non-scriptable cookie pair and a readable CSRF token; the server decides whether those cookies still correspond to a live API session.

## Project Structure
Session-related code now lives primarily in two packages:

| Layer | Responsibility | Key Files | Primary Outcomes |
|---|---|---|---|
| BFF server | Holds API session cookies, resolves current user, enforces CSRF, proxies authenticated API calls | [`server.ts`](file://apps/bff/src/server.ts), [`http.ts`](file://apps/bff/src/http.ts) | Cookie pairs, CSRF cookie, proxied responses, sign-in/sign-out/verification flows |
| BFF identity client | Calls `apps/api` endpoints and translates their envelope into BFF errors or `ApiSession` objects | [`identity.ts`](file://apps/bff/src/identity.ts) | `register`, `verifyEmail`, `signIn`, `refresh`, `me`, `signOut`, `resendVerification`, `federate` |
| Studio session helper | Determines signed-in status without holding credentials; reads `/bff/auth/session` | [`session.ts`](file://design/studio/src/lib/session.ts) | `currentUser()` returning `SessionUser | null` |
| Studio HTTP helpers | Attach `credentials: "same-origin"` so HTTP-only cookies travel, normalize errors | [`http.ts`](file://design/studio/src/lib/http.ts), [`api.ts`](file://design/studio/src/lib/api.ts) | Fetch wrappers that cannot leak tokens |
| API server | Issues user-scoped device sessions, verifies bearer tokens, answers `/v1/me`, handles refresh/sign-out | [`server.ts`](file://apps/api/src/server.ts) | `IssuedTokens`, session body, membership-aware authorization |

```mermaid
graph TB
  Browser["Browser SPA"] --> BFF["BFF Server<br/>holds httpOnly cookies + CSRF"]
  BFF --> APIServer["API Server<br/>bearer → actor/device"]
  BFF --> Provider["OAuth Provider<br/>Supabase bridge"]
  Browser -->|"GET /bff/auth/session"| BFF
  Browser -->|"POST /bff/auth/sign-in"| BFF
  Browser -->|"POST /bff/auth/sign-out"| BFF
  Browser -->|"POST /bff/auth/verify-email"| BFF
  Browser -->|"GET /bff/api/*"| BFF
  BFF -->|"Bearer token (from cookie)"| APIServer
```

**Diagram sources**
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [server.ts:3554-3562](file://apps/api/src/server.ts#L3554-L3562)

**Section sources**
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [session.ts:1-15](file://design/studio/src/lib/session.ts#L1-L15)
- [http.ts:3-11](file://design/studio/src/lib/http.ts#L3-L11)
- [server.ts:3554-3562](file://apps/api/src/server.ts#L3554-L3562)

## Core Components
The updated session system has five main layers:

| Layer | Responsibility | Key Types | Primary Outcomes |
|---|---|---|---|
| BFF cookie layer | Serializes HTTP-only access and refresh cookies, clears them on sign-out, sets SameSite/Lax | `serializeCookie`, `clearedCookie`, `cookieNames` | Secure cookie strings |
| BFF CSRF layer | Generates a readable CSRF cookie and enforces double-submit on every non-GET/HEAD request | `csrfMatches`, `assertCsrf` | CSRF validation or 403 |
| BFF identity client | Calls `apps/api` auth routes, wraps network failures as `IdentityError`, maps refusal codes | `IdentityPort`, `ApiSession`, `IdentityError` | Session object or error |
| BFF route handler | Resolves current user, holds tokens in cookies, proxies `/bff/api/*`, manages sign-in/sign-out/email verification | `createBffHandler` | JSON response or redirect with cookies |
| API bearer layer | Verifies access tokens, answers `/v1/me`, rotates refresh tokens, signs out devices | Authentication middleware, token service, session service | Actor/device or unauthorized |

**Section sources**
- [http.ts:43-58](file://apps/bff/src/http.ts#L43-L58)
- [server.ts:166-190](file://apps/bff/src/server.ts#L166-L190)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [server.ts:3522-3562](file://apps/api/src/server.ts#L3522-L3562)

## Architecture Overview
At runtime, the browser no longer stores bearer tokens. Instead:

1. On successful sign-in or email verification, the BFF receives an `ApiSession` from `apps/api` and writes two HTTP-only cookies: one for the short-lived access token and one for the long-lived refresh token.
2. For normal API calls under `/bff/api/*`, the BFF attaches the access token as a `Bearer` header when calling `apps/api`. If the API returns 401, the BFF attempts one refresh using the refresh cookie, then retries once.
3. The SPA checks its own login state by calling `GET /bff/auth/session`. That endpoint responds with `{ user: { id } }` when a valid session exists, or `401 { code: "no_session" }` otherwise.
4. The studio's `currentUser()` function calls that endpoint and treats 401 as unauthenticated.
5. All state-changing BFF routes require a matching CSRF token submitted via the `x-csrf-token` header, validated against the readable CSRF cookie.

```mermaid
sequenceDiagram
    participant Browser as "Browser SPA"
    participant BFF as "BFF Server"
    participant API as "API Server"

    Browser->>BFF: "POST /bff/auth/sign-in"
    BFF->>API: "POST /v1/auth/sign-in"
    API-->>BFF: "{ userId, accessToken, refreshToken, accessExpiresAt }"
    BFF-->>Browser: "Set-Cookie: ch_ac=..., ch_rt=..."

    Browser->>BFF: "GET /bff/auth/session"
    BFF->>API: "GET /v1/me (Bearer ch_ac)"
    API-->>BFF: "{ userId }"
    BFF-->>Browser: "200 { user: { id } }"

    Browser->>BFF: "POST /bff/api/* (with x-csrf-token)"
    BFF->>API: "POST /v1/* (Bearer ch_ac)"
    API-->>BFF: "response or 401"
    alt API returned 401
        BFF->>API: "POST /v1/auth/refresh (ch_rt)"
        API-->>BFF: "new token pair or null"
        BFF->>API: "retry with new token"
    end
```

**Diagram sources**
- [server.ts:399-413](file://apps/bff/src/server.ts#L399-L413)
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [identity.ts:224-275](file://apps/bff/src/identity.ts#L224-L275)
- [server.ts:3554-3562](file://apps/api/src/server.ts#L3554-L3562)

**Section sources**
- [server.ts:399-413](file://apps/bff/src/server.ts#L399-L413)
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [identity.ts:224-275](file://apps/bff/src/identity.ts#L224-L275)
- [session.ts:75-85](file://design/studio/src/lib/session.ts#L75-L85)

## Detailed Component Analysis

### BFF Cookie and CSRF Layer
The BFF serializes cookies through a small helper that always sets `Path=/` and `SameSite=Lax`, conditionally adds `HttpOnly`, optionally adds `Secure`, and supports `Max-Age`. Access and refresh cookies are marked `HttpOnly`; the CSRF cookie is intentionally readable by the page but not used as a credential.

CSRF protection uses double submit:

- A readable CSRF cookie is issued before resolving the session.
- Non-GET/HEAD requests must include `x-csrf-token`.
- The header value is compared first by length, then byte-by-byte against the cookie value.
- A mismatch throws a `BadRequest` with code `csrf_failed` and status 403.

```mermaid
flowchart TD
  Start(["Incoming Request"]) --> Method{"GET or HEAD?"}
  Method -->|Yes| SkipCSRF["Skip CSRF check"]
  Method -->|No| ReadCSRF["Read x-csrf-token header"]
  ReadCSRF --> Parse["Parse CSRF cookie"]
  Parse --> Compare["Compare header vs cookie"]
  Compare --> Valid{"Match?"}
  Valid -->|No| Forbidden["403 csrf_failed"]
  Valid -->|Yes| Proceed["Continue request"]
```

**Diagram sources**
- [http.ts:43-58](file://apps/bff/src/http.ts#L43-L58)
- [server.ts:166-190](file://apps/bff/src/server.ts#L166-L190)

**Section sources**
- [http.ts:43-58](file://apps/bff/src/http.ts#L43-L58)
- [server.ts:166-190](file://apps/bff/src/server.ts#L166-L190)

### BFF Identity Client
The identity client is a thin wrapper around `apps/api`'s own authentication endpoints. It does not implement password hashing, challenge generation, or token storage itself. Its responsibilities are:

- Converting `apps/api` responses into the internal `ApiSession` shape.
- Throwing `IdentityError` with explicit status, code, and message for network failures and refused requests.
- Treating a rejected refresh as a sign-out rather than a transient failure.
- Returning `null` from `me(accessToken)` when the API rejects the token, while preserving network errors.

Key operations:

| Operation | API Route | Behavior |
|---|---|---|
| `register` | `POST /v1/auth/register` | Creates unverified account; returns void |
| `verifyEmail` | `POST /v1/auth/email/verify` | Consumes email code and mints first session |
| `signIn` | `POST /v1/auth/sign-in` | Password-based sign-in; unknown/wrong/unverified all map to `invalid_credentials` |
| `refresh` | `POST /v1/auth/refresh` | Returns `null` on 401, throws on other errors |
| `me` | `GET /v1/me` | Returns user ID or `null` on 401 |
| `signOut` | `POST /v1/auth/sign-out` | Revokes device behind bearer |
| `resendVerification` | `POST /v1/auth/otp/request` | Purpose `email_verification` |
| `federate` | `POST /v1/auth/federated` | Uses federation key as bearer; BFF configuration, not caller input |

**Section sources**
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [identity.ts:200-351](file://apps/bff/src/identity.ts#L200-L351)

### BFF Route Handler
The BFF has two primary jobs: hold `apps/api` session cookies so no token is reachable from the page, and act as the same origin required for `apps/api` because the API sends no CORS headers.

Important behaviors:

- `/bff/auth/session` returns `200 { user: { id } }` when a valid session exists, or `401 { code: "no_session" }` when it does not.
- `/bff/auth/sign-in` requires CSRF, calls `identity.signIn`, and returns both the public user and HTTP-only session cookies.
- `/bff/auth/sign-out` requires CSRF, best-effort revokes the device, and clears both session cookies regardless of whether the API call succeeded.
- `/bff/auth/verify-email` requires CSRF, consumes the email code, and returns a session — confirming the address is treated as signing in.
- `/bff/auth/resend` requires CSRF, delegates rate limiting to the API, and returns `202 { sent: true }`.
- `/bff/api/*` proxies authenticated requests, enforcing CSRF on writes and retrying once after a forced refresh when the API returns 401.

```mermaid
flowchart TD
  Request["BFF Request"] --> Route{"Route"}
  Route -->|GET /bff/auth/session| Resolve["resolveUser()"]
  Route -->|POST /bff/auth/sign-in| SignIn["identity.signIn()"]
  Route -->|POST /bff/auth/sign-out| SignOut["identity.signOut() + clear cookies"]
  Route -->|POST /bff/auth/verify-email| Verify["identity.verifyEmail()"]
  Route -->|POST /bff/auth/resend| Resend["identity.resendVerification()"]
  Route -->|/bff/api/*| Proxy["proxy with CSRF + bearer retry"]
  Resolve --> Session{"userId present?"}
  Session -->|Yes| OK["200 { user: { id } }"]
  Session -->|No| NoSession["401 { code: no_session }"]
```

**Diagram sources**
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [server.ts:399-413](file://apps/bff/src/server.ts#L399-L413)
- [server.ts:400-546](file://apps/bff/src/server.ts#L400-L546)

**Section sources**
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [server.ts:399-413](file://apps/bff/src/server.ts#L399-L413)
- [server.ts:400-546](file://apps/bff/src/server.ts#L400-L546)

### Email Code Verification Gate
A critical security property is that device and session creation are gated by email code verification. Registration does not return a session: the API creates an unverified account, mails a six-digit challenge, and the BFF deliberately answers `"verification_required"` for both a fresh address and one that already has an account. Only after `POST /bff/auth/verify-email` succeeds does the BFF mint and deliver session cookies.

This prevents:

- An attacker from immediately obtaining a session after guessing or acquiring an email address.
- The registration route from becoming an account-existence oracle.
- A forgotten verification step from leaving an account usable without proof of email control.

```mermaid
stateDiagram-v2
  [*] --> Unregistered : "POST /bff/auth/sign-up"
  Unregistered --> VerificationRequired : "API created account"
  VerificationRequired --> SignedIn : "POST /bff/auth/verify-email"
  VerificationRequired --> VerificationRequired : "POST /bff/auth/resend"
  SignedIn --> SignedOut : "POST /bff/auth/sign-out"
  SignedOut --> VerificationRequired : "POST /bff/auth/sign-in"
```

**Diagram sources**
- [server.ts:362-413](file://apps/bff/src/server.ts#L362-L413)
- [identity.ts:200-246](file://apps/bff/src/identity.ts#L200-L246)

**Section sources**
- [server.ts:362-413](file://apps/bff/src/server.ts#L362-L413)
- [identity.ts:200-246](file://apps/bff/src/identity.ts#L200-L246)

### API Session Lifecycle
On the API side, the lifecycle remains centered on user-scoped device sessions:

- `issueUserSession(userId)` creates a user-scoped device with no workspace or role.
- `/v1/auth/sign-in`, `/v1/auth/email/verify`, federated sign-in, OTP confirmation, and password reset confirmation all produce the same session body shape.
- `/v1/auth/refresh` rotates single-use refresh tokens.
- `/v1/auth/sign-out` authenticates the request and revokes the calling device.
- `/v1/me` authenticates the request and returns the caller's user identity.

The session body includes `deviceId`, `userId`, and access/refresh token fields plus expiration metadata, ensuring the BFF can compute the correct cookie lifetime.

**Section sources**
- [server.ts:1347-1356](file://apps/api/src/server.ts#L1347-L1356)
- [server.ts:3073-3074](file://apps/api/src/server.ts#L3073-L3074)
- [server.ts:3191-3223](file://apps/api/src/server.ts#L3191-L3223)
- [server.ts:3522-3562](file://apps/api/src/server.ts#L3522-L3562)

### Browser-Side Session Check
The studio's session helper implements the principle that the page never holds a token. `currentUser()` calls `/bff/auth/session`, treats 401 as `null`, and throws on other transport or protocol failures. The underlying fetch helper always uses `credentials: "same-origin"` so the browser automatically attaches HTTP-only cookies even though the page cannot read them.

```mermaid
flowchart TD
  Call["currentUser()"] --> Fetch["GET /bff/auth/session"]
  Fetch --> Status{"Response status"}
  Status -->|401| Null["Return null"]
  Status -->|200| User["Return { id }"]
  Status -->|Other| Throw["Throw failure(response)"]
```

**Diagram sources**
- [session.ts:75-85](file://design/studio/src/lib/session.ts#L75-L85)
- [http.ts:75-81](file://design/studio/src/lib/http.ts#L75-L81)

**Section sources**
- [session.ts:75-85](file://design/studio/src/lib/session.ts#L75-L85)
- [http.ts:75-81](file://design/studio/src/lib/http.ts#L75-L81)
- [api.ts:8-12](file://design/studio/src/lib/api.ts#L8-L12)

## Dependency Analysis
The runtime dependency graph now centers on the BFF as the boundary between browser state and API identity:

```mermaid
graph LR
  Browser["Browser SPA"] --> BFFServer["bff/src/server.ts"]
  BFFServer --> BFFHTTP["bff/src/http.ts"]
  BFFServer --> BFFIdentity["bff/src/identity.ts"]
  BFFServer --> Supabase["bff/src/supabase.ts"]
  BFFIdentity --> APIServer["apps/api/src/server.ts"]
  Browser --> StudioSession["design/studio/src/lib/session.ts"]
  StudioSession --> StudioHTTP["design/studio/src/lib/http.ts"]
  StudioHTTP --> BFFServer
```

**Diagram sources**
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [session.ts:1-15](file://design/studio/src/lib/session.ts#L1-L15)
- [server.ts:3554-3562](file://apps/api/src/server.ts#L3554-L3562)

**Section sources**
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [session.ts:1-15](file://design/studio/src/lib/session.ts#L1-L15)

## Performance Considerations
- The BFF avoids sending bearer tokens to the SPA entirely, reducing exposure surface.
- `/bff/auth/session` performs at most one round trip to `/v1/me` per status check.
- The BFF caches the access token locally during a single request and retries exactly once after a forced refresh when the API returns 401.
- Refresh tokens remain single-use: a rejected refresh is treated as a definitive sign-out, not a retry candidate.
- CSRF validation compares header length first, then bytes, minimizing work on invalid requests.
- The SPA's `currentUser()` is a network operation by necessity because the browser cannot inspect HTTP-only cookies.

[No sources needed since this section provides general guidance derived from analyzed files]

## Troubleshooting Guide

### Common Failure Modes

| Symptom | Likely Cause | Expected Behavior | Where to Inspect |
|---|---|---|---|
| Browser reports no session | Missing or expired cookies, or API rejected the access token | `401 { code: "no_session" }` from `/bff/auth/session` | [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360) |
| State changes return 403 | Missing or mismatched CSRF token | `403 csrf_failed` | [server.ts:166-190](file://apps/bff/src/server.ts#L166-L190) |
| Sign-in always fails | Wrong password, unknown email, or unverified account | `401 invalid_credentials`; these cases are intentionally indistinguishable | [identity.ts:224-246](file://apps/bff/src/identity.ts#L224-L246) |
| Verification endpoint returns `invalid_code` | Wrong code, expired code, or malformed request | `400 invalid_code` with a human-readable message | [identity.ts:200-223](file://apps/bff/src/identity.ts#L200-L223) |
| Refresh loop or persistent sign-out | Refresh token spent, revoked, expired, or membership removed | BFF clears cookies and returns 401 | [identity.ts:248-262](file://apps/bff/src/identity.ts#L248-L262), [server.ts:216-231](file://apps/bff/src/server.ts#L216-L231) |
| API proxy returns 502 | `apps/api` unreachable | `502 api_unreachable` | [server.ts:460-478](file://apps/bff/src/server.ts#L460-L478) |
| OAuth callback redirects back to sign-in | Missing PKCE cookie, missing code, denied provider, or account takeover guard | Redirect with error query parameter | [server.ts:478-546](file://apps/bff/src/server.ts#L478-L546) |

### Expiration Handling
- Access cookies are set to the remaining lifetime of the API access token, floored at 30 seconds.
- Refresh cookies use a 30-day maximum age.
- When the API returns 401, the BFF attempts one refresh; if the refresh is rejected, cookies are cleared.
- A network failure during refresh is not treated as a sign-out; it throws so the caller does not accidentally log out a healthy user.

**Section sources**
- [server.ts:61-76](file://apps/bff/src/server.ts#L61-L76)
- [server.ts:113-130](file://apps/bff/src/server.ts#L113-L130)
- [server.ts:216-231](file://apps/bff/src/server.ts#L216-L231)
- [server.ts:437-458](file://apps/bff/src/server.ts#L437-L458)

### Concurrent Session Limits
The repository does not enforce a global limit on concurrent sessions per user. Instead:

- Each sign-in path produces a user-scoped device.
- Refresh rotation is single-use and compare-and-swap guarded at the API.
- Sign-out revokes the calling device.
- Membership-based denial makes removed members' tokens inactive.

There is no explicit concurrency cap enforced during sign-in or token issuance.

**Section sources**
- [identity.ts:248-262](file://apps/bff/src/identity.ts#L248-L262)
- [server.ts:3522-3551](file://apps/api/src/server.ts#L3522-L3551)

## Security Considerations

### HTTP-Only Cookie Boundary
The most important change is the separation of credential ownership:

- The browser holds `ch_ac` and `ch_rt`, both marked `HttpOnly`, `SameSite=Lax`, and optionally `Secure`.
- The page never reads these values; they are attached automatically by the browser.
- The BFF is the only component that constructs and inspects them.
- The SPA's `currentUser()` cannot infer session state from local storage; it asks the server.

This eliminates the old model where the browser owned token lifetime and could potentially expose bearer tokens through JavaScript, logs, history, or third-party scripts.

**Section sources**
- [server.ts:113-130](file://apps/bff/src/server.ts#L113-L130)
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [http.ts:43-58](file://apps/bff/src/http.ts#L43-L58)
- [api.ts:8-12](file://design/studio/src/lib/api.ts#L8-L12)

### CSRF Protection
The BFF enforces double-submit CSRF on every state-changing route:

- `/bff/auth/sign-in`
- `/bff/auth/sign-out`
- `/bff/auth/verify-email`
- `/bff/auth/resend`
- All non-GET/HEAD requests through `/bff/api/*`

The CSRF cookie is readable by the page by design, but it is not a credential. The actual secret is the matched pair of cookie and header.

**Section sources**
- [server.ts:166-190](file://apps/bff/src/server.ts#L166-L190)
- [server.ts:337-360](file://apps/bff/src/server.ts#L337-L360)
- [server.ts:362-413](file://apps/bff/src/server.ts#L362-L413)

### Email Code Verification Gate
Device and session creation are gated by email verification:

- Registration does not return a session.
- Both known and unknown addresses receive the same `"verification_required"` response.
- A verified code proves control of the email address and results in a session.
- The resend route is rate-limited by the API and does not reveal account existence.

**Section sources**
- [server.ts:362-413](file://apps/bff/src/server.ts#L362-L413)
- [identity.ts:200-246](file://apps/bff/src/identity.ts#L200-L246)

### Token Design and Storage
The API continues to issue opaque, hash-backed device tokens:

- Tokens are random base64url values.
- Only token hashes are persisted.
- Access tokens have a short lifetime.
- Refresh tokens are single-use through compare-and-swap rotation.
- Unknown, malformed, expired, revoked, removed, and replayed refresh tokens are indistinguishable to callers.

**Section sources**
- [server.ts:1347-1356](file://apps/api/src/server.ts#L1347-L1356)
- [server.ts:3522-3539](file://apps/api/src/server.ts#L3522-L3539)

### Authentication Pipeline
The pipeline now has two stages:

1. **BFF stage**: Validates CSRF, resolves cookies, optionally refreshes, and proxies to the API.
2. **API stage**: Authenticates bearer tokens, projects actor/device context, and performs authorization-sensitive operations.

The BFF does not add independent authentication rules beyond what the API enforces; it adds transport-level protections (cookies, CSRF, same-origin proxy) and user-facing error translation.

**Section sources**
- [server.ts:148-156](file://apps/bff/src/server.ts#L148-L156)
- [identity.ts:20-43](file://apps/bff/src/identity.ts#L20-L43)
- [server.ts:3554-3562](file://apps/api/src/server.ts#L3554-L3562)

### Authorization vs Authentication
Authentication proves identity via bearer tokens or verified cookies. Authorization-sensitive services continue to consult live membership rather than trusting cached roles. Collaboration session roles are resolved from live data, preventing stale tokens from granting elevated privileges after role changes.

**Section sources**
- [server.ts:3191-3223](file://apps/api/src/server.ts#L3191-L3223)
- [server.ts:3522-3562](file://apps/api/src/server.ts#L3522-L3562)

## Conclusion
The session management system has moved from a browser-held bearer-token model to a BFF-managed HTTP-only cookie model. The browser now owns only non-scriptable session cookies and a readable CSRF token; the BFF holds the actual API credentials and acts as a same-origin proxy. Device and session creation are gated by email code verification, preventing immediate use of unconfirmed accounts.

The API remains the authoritative source for token issuance, verification, refresh rotation, and sign-out. The BFF adds transport security (HTTP-only cookies, CSRF double-submit, same-origin proxying) and user-friendly error translation without duplicating identity policy. The studio's `currentUser()` function exemplifies the new boundary: it determines authentication state by asking the server, never by reading credentials from memory.

Implementers should ensure TLS is enabled for secure cookie transmission, keep CSRF enforcement active on all state-changing routes, avoid logging bearer tokens or refresh tokens, and rely on sign-out, email verification, and account reset flows for session termination.