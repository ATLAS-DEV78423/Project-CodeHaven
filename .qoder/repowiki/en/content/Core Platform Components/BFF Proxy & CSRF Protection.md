# BFF Proxy & CSRF Protection

<cite>
**Referenced Files in This Document**
- [package.json](file://apps/bff/package.json)
- [tsconfig.json](file://apps/bff/tsconfig.json)
- [index.ts](file://apps/bff/src/index.ts)
- [main.ts](file://apps/bff/src/main.ts)
- [server.ts](file://apps/bff/src/server.ts)
- [http.ts](file://apps/bff/src/http.ts)
- [identity.ts](file://apps/bff/src/identity.ts)
- [supabase.ts](file://apps/bff/src/supabase.ts)
- [static.ts](file://apps/bff/src/static.ts)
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
The `apps/bff` application is a new browser-facing edge service that did not exist in the previous architecture. It exists for three tightly coupled reasons:

- It serves the built single-page application from `apps/web/dist`.
- It proxies `/bff/api/*` to `apps/api`, rewriting the path to `/v1/*` so the SPA can call authenticated API endpoints without cross-origin browser restrictions.
- It holds authentication credentials in httpOnly cookies and enforces double-submit CSRF protection, while also bridging OAuth provider sign-in through Supabase GoTrue.

The BFF does not own accounts. Accounts live in `apps/api`. The BFF only acts as a client of `apps/api`'s identity routes and adds two browser-enforced security rules: session tokens must never be readable by JavaScript, and every state-changing request must prove it came from the same page by echoing a CSRF cookie into a header.

## Project Structure
The BFF is a small Node.js module with a single entry point and clearly separated concerns:

| File | Responsibility |
| --- | --- |
| [package.json](file://apps/bff/package.json) | Declares the package name, exports, TypeScript configuration, and the `start` script that loads `.env.local`. |
| [tsconfig.json](file://apps/bff/tsconfig.json) | Builds `src` into `dist` using the repository-wide base configuration. |
| [index.ts](file://apps/bff/src/index.ts) | Public library surface: re-exports identity, server, static, and Supabase types. |
| [main.ts](file://apps/bff/src/main.ts) | Reads environment variables, wires dependencies, creates the handler, and starts the HTTP server on loopback. |
| [server.ts](file://apps/bff/src/server.ts) | Route table, proxy, session resolution, CSRF checks, PKCE handling, and provider callback logic. |
| [http.ts](file://apps/bff/src/http.ts) | Cookie parsing, serialization, CSRF comparison, JSON body reading, and shared error helpers. |
| [identity.ts](file://apps/bff/src/identity.ts) | Client over `apps/api`'s `/v1/auth/*` identity routes. |
| [supabase.ts](file://apps/bff/src/supabase.ts) | Client over Supabase GoTrue used only for finishing OAuth exchanges. |
| [static.ts](file://apps/bff/src/static.ts) | Safe static file serving for the SPA, including history routing fallback. |

```mermaid
graph TB
  Browser["Browser"] --> BFF["BFF HTTP Server<br/>apps/bff/src/main.ts"]
  BFF --> Routes["Route Handler<br/>apps/bff/src/server.ts"]
  Routes --> Static["SPA Static Files<br/>apps/bff/src/static.ts"]
  Routes --> Identity["Identity Client<br/>apps/bff/src/identity.ts"]
  Routes --> Provider["OAuth Bridge<br/>apps/bff/src/supabase.ts"]
  Identity --> API["apps/api /v1/*"]
  Provider --> GoTrue["Supabase GoTrue"]
```

**Diagram sources**
- [main.ts:1-88](file://apps/bff/src/main.ts#L1-L88)
- [server.ts:1-200](file://apps/bff/src/server.ts#L1-L200)
- [static.ts:1-113](file://apps/bff/src/static.ts#L1-L113)
- [identity.ts:1-100](file://apps/bff/src/identity.ts#L1-L100)
- [supabase.ts:1-120](file://apps/bff/src/supabase.ts#L1-L120)

**Section sources**
- [package.json:1-13](file://apps/bff/package.json#L1-L13)
- [tsconfig.json:1-10](file://apps/bff/tsconfig.json#L1-L10)
- [index.ts:1-19](file://apps/bff/src/index.ts#L1-L19)

## Core Components
The BFF has five core components:

1. **HTTP primitives**: cookie names, parsing, serialization, CSRF matching, JSON body limits, and structured errors.
2. **Server router**: decides whether a request is SPA content, a health check, an auth endpoint, an OAuth step, or a proxy to `apps/api`.
3. **Identity client**: calls `apps/api`'s registration, sign-in, verification, refresh, profile, sign-out, resend, and federated session routes.
4. **OAuth bridge**: builds the GoTrue authorization URL, stores PKCE verifier state in a cookie, exchanges the code, extracts the confirmed email, and asks the identity client to mint an `apps/api` session.
5. **Static file server**: serves the SPA, sets safe response headers, and falls back to `index.html` for client-side routes.

**Section sources**
- [http.ts:1-143](file://apps/bff/src/http.ts#L1-L143)
- [server.ts:1-200](file://apps/bff/src/server.ts#L1-L200)
- [identity.ts:1-120](file://apps/bff/src/identity.ts#L1-L120)
- [supabase.ts:1-120](file://apps/bff/src/supabase.ts#L1-L120)
- [static.ts:1-113](file://apps/bff/src/static.ts#L1-L113)

## Architecture Overview
The BFF is the only route a browser may use to reach authenticated API functionality. `apps/api` deliberately sends no CORS headers, so the SPA cannot call it directly from the browser. Instead:

- The SPA loads assets from the BFF.
- The SPA reads the CSRF token from an httpOnly-unreadable cookie via the `/bff/auth/session` endpoint.
- The SPA echoes the CSRF token in the `x-csrf-token` header on mutating requests.
- The BFF validates the CSRF pair before forwarding writes to `apps/api`.
- Access and refresh tokens live only in httpOnly cookies.
- For OAuth sign-in, the BFF redirects to Supabase GoTrue, proves PKCE, receives an email assertion, and mints an `apps/api` session.

```mermaid
sequenceDiagram
    participant Browser as "Browser"
    participant BFF as "BFF Router<br/>server.ts"
    participant Identity as "Identity Client<br/>identity.ts"
    participant API as "apps/api"
    participant Provider as "GoTrue<br/>supabase.ts"

    Browser->>BFF: GET /bff/auth/session
    BFF->>Identity: me(access token)
    Identity->>API: GET /v1/me
    API-->>Identity: user id or 401
    Identity-->>BFF: userId or null
    BFF-->>Browser: {user} + CSRF cookie if missing

    Browser->>BFF: POST /bff/api/resource (CSRF header)
    BFF->>BFF: assertCsrf()
    BFF->>API: POST /v1/resource
    API-->>BFF: 200 or 401
    BFF-->>Browser: upstream response + rotated cookies
```

**Diagram sources**
- [server.ts:201-563](file://apps/bff/src/server.ts#L201-L563)
- [identity.ts:201-351](file://apps/bff/src/identity.ts#L201-L351)

## Detailed Component Analysis

### CSRF and Cookie Security
The CSRF implementation uses a double-submit pattern:

- A random CSRF value is stored in an httpOnly-unreadable cookie when `/bff/auth/session` is called.
- The SPA reads this value indirectly and includes it in the `x-csrf-token` header.
- Every non-GET/non-HEAD request through the proxy and every BFF auth mutation compares the header and cookie with constant-time comparison.
- If either value is missing, lengths differ, or bytes differ, the request is rejected as a failed CSRF check.

Cookie behavior:

| Cookie | Purpose | HttpOnly | Secure | Lifetime |
| --- | --- | ---: | ---: | --- |
| Access token | Short-lived bearer for `apps/api` | Yes | Depends on origin | Matches API access token lifetime |
| Refresh token | Long-lived rotation key | Yes | Depends on origin | 30 days |
| CSRF token | Double-submit challenge | No | Depends on origin | 30 days |
| PKCE verifier | OAuth round-trip state | Yes | Depends on origin | One exchange |

When secure cookies are enabled, all names switch to `__Host-*` prefixes, which require HTTPS, `Path=/`, and no domain.

```mermaid
flowchart TD
  Start(["Incoming Request"]) --> Method{"Method is GET or HEAD?"}
  Method -->|Yes| Allow["Skip CSRF Check"]
  Method -->|No| ReadCookies["Parse Cookies"]
  ReadCookies --> ReadHeader["Read x-csrf-token Header"]
  ReadHeader --> Compare["Compare Header and Cookie"]
  Compare --> Valid{"Values Match?"}
  Valid -->|No| Reject["Reject with CSRF Error"]
  Valid -->|Yes| Allow
  Allow --> End(["Continue Processing"])
  Reject --> End
```

**Diagram sources**
- [server.ts:1-200](file://apps/bff/src/server.ts#L1-L200)
- [http.ts:73-91](file://apps/bff/src/http.ts#L73-L91)

**Section sources**
- [http.ts:1-143](file://apps/bff/src/http.ts#L1-L143)
- [server.ts:1-200](file://apps/bff/src/server.ts#L1-L200)

### Session Resolution and Token Rotation
The BFF resolves a user in this order:

1. Try the access token cookie.
2. Validate it against `apps/api` rather than trusting its expiry.
3. If invalid, try the refresh token.
4. On success, rotate both access and refresh cookies.
5. On refusal, clear the cookies because the refresh token is dead.
6. On network failure, throw instead of treating it as logout.

This design keeps one truth: the API decides whether a token is valid. The BFF only rotates cookies when the API says so.

```mermaid
flowchart TD
  Start(["Resolve User"]) --> HasAccess{"Has access token?"}
  HasAccess -->|Yes| Validate["Call apps/api /v1/me"]
  Validate --> ValidToken{"Valid?"}
  ValidToken -->|Yes| ReturnUser["Return userId"]
  ValidToken -->|No| HasRefresh{"Has refresh token?"}
  HasAccess -->|No| HasRefresh
  HasRefresh -->|No| ClearSession["No session"]
  HasRefresh -->|Yes| Refresh["Call apps/api /v1/auth/refresh"]
  Refresh --> Refreshed{"Accepted?"}
  Refreshed -->|Yes| Rotate["Set rotated cookies"]
  Refreshed -->|No| ClearCookies["Clear cookies"]
  Rotate --> Done(["Done"])
  ClearCookies --> Done
  ClearSession --> Done
  ReturnUser --> Done
```

**Diagram sources**
- [server.ts:201-263](file://apps/bff/src/server.ts#L201-L263)
- [identity.ts:267-310](file://apps/bff/src/identity.ts#L267-L310)

**Section sources**
- [server.ts:201-263](file://apps/bff/src/server.ts#L201-L263)
- [identity.ts:267-310](file://apps/bff/src/identity.ts#L267-L310)

### Proxying `/bff/api/*` to `apps/api`
The proxy performs these steps:

1. Strip `/bff/api` and prepend `/v1`.
2. Preserve method, query, and original content type.
3. Enforce CSRF on all non-GET/non-HEAD requests.
4. Resolve or refresh the access token.
5. Forward the request to `apps/api`.
6. Retry once after refresh if the first response is 401.
7. Pass upstream status and content type back to the browser.
8. Rotate or clear cookies when needed.

If `apps/api` is unreachable, the proxy returns 502 with a machine-readable error instead of hiding the outage behind a generic 500.

```mermaid
sequenceDiagram
    participant Browser as "Browser"
    participant BFF as "Proxy<br/>server.ts"
    participant API as "apps/api"

    Browser->>BFF: PATCH /bff/api/something
    BFF->>BFF: CSRF check
    BFF->>BFF: resolve access or refresh token
    BFF->>API: PATCH /v1/something
    API-->>BFF: 401 Unauthorized
    BFF->>BFF: refresh token once
    BFF->>API: PATCH /v1/something again
    API-->>BFF: 200 OK
    BFF-->>Browser: 200 OK + rotated cookies
```

**Diagram sources**
- [server.ts:264-359](file://apps/bff/src/server.ts#L264-L359)
- [identity.ts:289-310](file://apps/bff/src/identity.ts#L289-L310)

**Section sources**
- [server.ts:264-359](file://apps/bff/src/server.ts#L264-L359)

### Identity Operations
The identity layer wraps `apps/api`'s `/v1/auth/*` endpoints:

| Operation | Upstream Path | Result |
| --- | --- | --- |
| Register | `POST /v1/auth/register` | Sends verification code; no session |
| Verify email | `POST /v1/auth/email/verify` | First session |
| Sign in | `POST /v1/auth/sign-in` | Session |
| Refresh | `POST /v1/auth/refresh` | New session or `null` |
| Me | `GET /v1/me` | User ID or `null` |
| Sign out | `POST /v1/auth/sign-out` | Device revocation |
| Resend verification | `POST /v1/auth/otp/request` | Rate-limited confirmation email |
| Federate | `POST /v1/auth/federated` | Session for provider-confirmed address |

The identity client translates ambiguous API refusals into caller-specific messages, such as distinguishing wrong credentials from expired codes. Network failures become 503 errors so they are not confused with bad passwords.

```mermaid
classDiagram
    class IdentityClient {
        +register(input)
        +verifyEmail(input)
        +signIn(input)
        +refresh(refreshToken)
        +me(accessToken)
        +signOut(accessToken)
        +resendVerification(email)
        +federate(input)
    }

    class ApiSession {
        +userId
        +accessToken
        +refreshToken
        +expiresAt
    }

    class IdentityError {
        +status
        +code
        +message
    }

    IdentityClient --> ApiSession : "creates"
    IdentityClient --> IdentityError : "throws"
```

**Diagram sources**
- [identity.ts:1-120](file://apps/bff/src/identity.ts#L1-L120)
- [identity.ts:201-351](file://apps/bff/src/identity.ts#L201-L351)

**Section sources**
- [identity.ts:1-351](file://apps/bff/src/identity.ts#L1-L351)

### OAuth Provider Hand-off Through GoTrue
Provider sign-in is intentionally narrow:

- The BFF does not store provider sessions.
- It redirects the browser to Supabase GoTrue with PKCE.
- It stores the PKCE verifier in an httpOnly cookie.
- GoTrue returns an authorization code and a temporary Supabase session.
- The BFF exchanges the code and verifier, extracts only the confirmed email, and discards the GoTrue session.
- It then asks `apps/api` to mint an account session using the shared federation key.
- A conflict means the address already has a password; the user should sign in with that credential instead.

```mermaid
sequenceDiagram
    participant Browser as "Browser"
    participant BFF as "BFF OAuth<br/>server.ts"
    participant Provider as "GoTrue<br/>supabase.ts"
    participant API as "apps/api"

    Browser->>BFF: GET /bff/auth/oauth/start?provider=github
    BFF->>BFF: generate PKCE verifier
    BFF->>Browser: 302 to GoTrue + PKCE cookie
    Browser->>Provider: authorize
    Provider->>Browser: redirect with code
    Browser->>BFF: GET /bff/auth/oauth/callback?code=...
    BFF->>Provider: exchangeCode(code, verifier)
    Provider-->>BFF: confirmed email
    BFF->>API: POST /v1/auth/federated
    API-->>BFF: session
    BFF->>Browser: 302 to "/" + session cookies
```

**Diagram sources**
- [server.ts:360-563](file://apps/bff/src/server.ts#L360-L563)
- [supabase.ts:1-235](file://apps/bff/src/supabase.ts#L1-L235)
- [identity.ts:311-351](file://apps/bff/src/identity.ts#L311-L351)

**Section sources**
- [server.ts:360-563](file://apps/bff/src/server.ts#L360-L563)
- [supabase.ts:1-235](file://apps/bff/src/supabase.ts#L1-L235)
- [identity.ts:311-351](file://apps/bff/src/identity.ts#L311-L351)

### Static SPA Serving
The static server:

- Decodes and normalizes requested paths.
- Prevents directory traversal by resolving against a configured root.
- Serves files with correct MIME types.
- Sets safe headers including `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.
- Caches hashed asset URLs aggressively.
- Falls back to `index.html` for non-asset paths so client-side routing works.

This is why the SPA can reload `/settings/members` and still receive the shell page.

**Section sources**
- [static.ts:1-113](file://apps/bff/src/static.ts#L1-L113)

### Entry Point and Configuration
The runtime entry point:

- Requires `API_ORIGIN` and optionally reads `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `CODEHAVEN_FEDERATION_KEY`, `WEB_DIST`, `BFF_ORIGIN`, and `BFF_PORT`.
- Disables secure cookies for non-HTTPS origins.
- Enables provider sign-in only when both the Supabase URL and publishable key are present.
- Disables federation only when the shared key is absent.
- Starts the server on `127.0.0.1` because the BFF itself is the browser-facing origin.

**Section sources**
- [main.ts:1-88](file://apps/bff/src/main.ts#L1-L88)
- [package.json:1-13](file://apps/bff/package.json#L1-L13)

## Dependency Analysis
The BFF has low internal coupling but meaningful external boundaries:

```mermaid
graph LR
  Main["main.ts"] --> Server["server.ts"]
  Server --> Http["http.ts"]
  Server --> Static["static.ts"]
  Server --> Identity["identity.ts"]
  Server --> Supabase["supabase.ts"]
  Index["index.ts"] --> Server
  Index --> Identity
  Index --> Supabase
  Index --> Static
```

**Diagram sources**
- [index.ts:1-19](file://apps/bff/src/index.ts#L1-L19)
- [main.ts:1-88](file://apps/bff/src/main.ts#L1-L88)
- [server.ts:1-60](file://apps/bff/src/server.ts#L1-L60)

Key dependency characteristics:

- `server.ts` depends on all other modules except `main.ts`.
- `identity.ts` and `supabase.ts` are pure clients; they do not import each other.
- `http.ts` is a leaf utility used by the server and identity layer.
- External dependencies are only `node:http`, `node:url`, `node:crypto`, `node:fs/promises`, and `node:path`.
- There are no circular imports between the source files.

**Section sources**
- [index.ts:1-19](file://apps/bff/src/index.ts#L1-L19)
- [server.ts:1-60](file://apps/bff/src/server.ts#L1-L60)
- [identity.ts:1-40](file://apps/bff/src/identity.ts#L1-L40)
- [supabase.ts:1-40](file://apps/bff/src/supabase.ts#L1-L40)
- [http.ts:1-20](file://apps/bff/src/http.ts#L1-L20)

## Performance Considerations
The current implementation favors correctness and clarity over high-throughput optimization:

- It reads raw request bodies incrementally with a fixed maximum size to avoid unbounded memory growth.
- It serializes cookies and responses directly without middleware chains.
- It avoids SDKs (`@supabase/supabase-js`) to prevent holding unnecessary provider sessions.
- It retries at most once after refreshing an expired access token.
- Static assets under `/assets/` use immutable cache headers.
- The SPA entry file is not cached indefinitely to avoid stale bundle references.

Potential future considerations include connection reuse for `apps/api`, rate-limit buffering around provider callbacks, and structured logging, but none of those are implemented here.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

| Symptom | Likely Cause | Recommended Action |
| --- | --- | --- |
| CSRF validation fails | Missing or mismatched `x-csrf-token` header | Ensure the SPA reads the CSRF cookie via `/bff/auth/session` and echoes it on mutations. |
| `API_ORIGIN` is missing | Environment configuration incomplete | Copy `.env.example` to `.env.local` and set required values. |
| Provider sign-in routes are unavailable | Supabase URL or publishable key missing | Configure both `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. |
| Federation returns unavailable | `CODEHAVEN_FEDERATION_KEY` missing | Add the shared key expected by `apps/api`'s federated endpoint. |
| Refresh succeeds but access token is still rejected | Stale access cookie | Let the BFF retry once after refresh; persistent 401 indicates the refresh token is dead. |
| `apps/api` is down | Network or deployment issue | Look for 502 `api_unreachable`; do not treat it as a user authentication failure. |
| GoTrue is unreachable | Identity provider outage | Look for 503 `identity_unreachable`; the error distinguishes provider failure from bad credentials. |
| Static SPA returns blank page | Wrong `WEB_DIST` or missing build | Verify the absolute path points to the built SPA directory. |
| Windows path resolution breaks | Backslash vs forward slash mismatch | Use `fileURLToPath(new URL(...))` as done by the entry point. |

**Section sources**
- [main.ts:1-88](file://apps/bff/src/main.ts#L1-L88)
- [server.ts:201-563](file://apps/bff/src/server.ts#L201-L563)
- [identity.ts:201-351](file://apps/bff/src/identity.ts#L201-L351)
- [supabase.ts:120-235](file://apps/bff/src/supabase.ts#L120-L235)
- [static.ts:60-113](file://apps/bff/src/static.ts#L60-L113)

## Conclusion
The `apps/bff` application introduces a deliberate boundary between the browser and `apps/api`. Its responsibilities are narrowly scoped: serve the SPA, proxy authenticated API calls, hold credentials in httpOnly cookies, enforce double-submit CSRF, and bridge OAuth provider sign-ins through Supabase GoTrue.

Its main architectural benefit is that `apps/api` remains a backend-only origin with no browser-facing CORS exposure. All browser-visible identity decisions — CSRF protection, cookie rotation, error messaging, and provider hand-off — happen in the BFF, while account data and session issuance remain owned by `apps/api`.