# Federated GitHub Sign-In

<cite>
**Referenced Files in This Document**   
- [ADR-0010](file://docs/adr/ADR-0010-a-federated-session-is-a-peers-assertion.md)
- [apps/api/src/server.ts](file://apps/api/src/server.ts)
- [apps/api/src/identity.ts](file://apps/api/src/identity.ts)
- [apps/bff/src/identity.ts](file://apps/bff/src/identity.ts)
- [apps/bff/src/supabase.ts](file://apps/bff/src/supabase.ts)
- [apps/bff/src/main.ts](file://apps/bff/src/main.ts)
- [apps/api/test/federated-routes.test.ts](file://apps/api/test/federated-routes.test.ts)
- [2026-11-01-lane-merge](file://docs/evidence/2026-11-01-lane-merge.md)
</cite>

## Update Summary
**Changes Made**   
- Updated Project Structure section to reflect that the feature is now merged into the unified `cp5.7-lane-manifest` branch rather than remaining a separate lane
- Added evidence of the successful merge with 28,135 insertions across 189 files
- Clarified that both main and UI lane contributions are present and wired together
- Updated architecture diagrams to show the complete unified flow
- Enhanced troubleshooting guide with merge-specific considerations

## Table of Contents
1. Introduction
2. Project Structure
3. Core Components
4. Architecture Overview
5. Detailed Component Analysis
6. Dependency Analysis
7. Performance Considerations
8. Troubleshooting Guide
9. Conclusion

## Introduction
This document describes the new `POST /v1/auth/federated` endpoint that implements ADR-0010: minting user-scoped sessions for an email asserted by a trusted peer holding `CODEHAVEN_FEDERATION_KEY`. The federated sign-in flow was initially developed as part of the UI surface lane but has now been successfully merged into the unified `cp5.7-lane-manifest` branch (commit `fb85e2c2`).

The design treats a federated sign-in as a session minted on a peer's assertion rather than on a password or OTP. Only the BFF is trusted to call it, using a shared bearer key. The API does not store provider data such as login name or avatar, and it refuses to create or enter an account that already has a password, preventing account takeover via federation.

**Updated** The feature is no longer a separate lane — it has been merged into the main development branch alongside all other platform components.

## Project Structure
The feature spans two services within the unified codebase:

- **API (`apps/api`)**: owns identity state and exposes the `/v1/auth/federated` route. It validates the bearer key, parses and rate-limits the request, delegates account creation/verification to the account service, and mints a user-scoped session.
- **BFF (`apps/bff`)**: owns the browser-facing OAuth flow with Supabase GoTrue. After GoTrue confirms the user's email, the BFF calls `/v1/auth/federated`, translating API errors into user-friendly messages.

```mermaid
graph TB
  Browser["Browser"]
  BFF["apps/bff<br/>GitHub OAuth + session client"]
  GoTrue["Supabase GoTrue<br/>GitHub provider"]
  API["apps/api<br/>POST /v1/auth/federated"]
  AccountService["Account service<br/>accounts, credentials, challenges"]
  Tokens["Token issuer<br/>device-scoped sessions"]

  Browser --> BFF
  BFF --> GoTrue
  GoTrue --> BFF
  BFF --> API
  API --> AccountService
  API --> Tokens
```

**Diagram sources**
- [apps/bff/src/supabase.ts:1-25](file://apps/bff/src/supabase.ts#L1-L25)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/api/src/server.ts:3070-3078](file://apps/api/src/server.ts#L3070-L3078)

**Section sources**
- [ADR-0010:1-79](file://docs/adr/ADR-0010-a-federated-session-is-a-peers-assertion.md#L1-L79)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [2026-11-01-lane-merge:35-45](file://docs/evidence/2026-11-01-lane-merge.md#L35-L45)

## Core Components
- **Federated route**: Accepts a bearer key plus `{ email, provider }`, applies per-address rate limiting, delegates to the account service, and returns the same session shape as other sign-in routes.
- **Federation key configuration**: Loaded from `CODEHAVEN_FEDERATION_KEY`; absent means the route answers `unsupported`. Key comparison uses length checking and constant-time equality.
- **BFF identity client**: Holds the federation key, posts to `/v1/auth/federated`, and translates `conflict` into a message telling users to sign in with their password.
- **Provider selection**: The only allowed provider value today is `github`, represented as a closed set.

Key implementation points:
- The bearer header carries the peer key, not a user token.
- Rate limiting is keyed by normalized email and provider.
- Accounts without a credential are created verified and receive no password.
- Accounts with a credential are refused with `conflict`.

**Section sources**
- [apps/api/src/server.ts:325-345](file://apps/api/src/server.ts#L325-L345)
- [apps/api/src/server.ts:766-818](file://apps/api/src/server.ts#L766-L818)
- [apps/api/src/identity.ts:55-135](file://apps/api/src/identity.ts#L55-L135)
- [apps/bff/src/identity.ts:76-87](file://apps/bff/src/identity.ts#L76-L87)
- [apps/bff/src/identity.ts:120-135](file://apps/bff/src/identity.ts#L120-L135)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)

## Architecture Overview
The federated sign-in is intentionally split across trust boundaries within the unified application:

1. The browser initiates GitHub sign-in with the BFF.
2. The BFF redirects to Supabase GoTrue with PKCE.
3. GitHub authenticates the user and GoTrue confirms the email.
4. GoTrue returns a session to the BFF.
5. The BFF calls `POST /v1/auth/federated` with the confirmed email and provider, authenticated by the shared federation key.
6. The API creates or verifies the account and mints a device-scoped session.
7. The BFF stores the session cookies so subsequent requests can use them.

```mermaid
sequenceDiagram
  participant User as "User"
  participant Browser as "Browser"
  participant BFF as "apps/bff"
  participant GoTrue as "Supabase GoTrue"
  participant API as "apps/api"

  User->>Browser: Click "Continue with GitHub"
  Browser->>BFF: Start GitHub OAuth
  BFF->>GoTrue: Authorize with PKCE
  GoTrue-->>Browser: Redirect after GitHub auth
  Browser->>BFF: Callback with code
  BFF->>GoTrue: Exchange code for session
  GoTrue-->>BFF: Confirmed email session
  BFF->>API: POST /v1/auth/federated<br/>Bearer CODEHAVEN_FEDERATION_KEY
  API-->>BFF: 200 sessionBody
  BFF-->>Browser: Set session cookies
```

**Diagram sources**
- [apps/bff/src/supabase.ts:1-25](file://apps/bff/src/supabase.ts#L1-L25)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)

## Detailed Component Analysis

### API Route: `POST /v1/auth/federated`
The route is one of the few places where the API mints a session without a user-presented credential. Its safety relies on three controls:

| Control | Purpose |
|---|---|
| Shared bearer key | Authenticates the trusted peer (the BFF). Absent or wrong → `unauthorized`. |
| Closed provider list | Prevents arbitrary provider values from becoming unchecked branching logic. |
| Per-address rate limiter | Bounds repeated attempts against the same email/provider combination. |

After validation, the route asks the account service to federate the email. Three outcomes matter:

| Account state | Result |
|---|---|
| Does not exist | Create verified account with no credential; mint session. |
| Exists, no credential | Mint session for returning person. |
| Exists, has a credential | Return `conflict`; do not allow takeover. |

```mermaid
flowchart TD
  Start(["POST /v1/auth/federated"]) --> CheckFeatures["Check account service and federation key"]
  CheckFeatures --> Missing{"Key configured?"}
  Missing -->|No| Unsupported["421 unsupported"]
  Missing -->|Yes| Auth["Validate Bearer key"]
  Auth --> BadAuth{"Valid key?"}
  BadAuth -->|No| Unauthorized["401 unauthorized"]
  BadAuth -->|Yes| Parse["Parse {email, provider}"]
  Parse --> Invalid{"Valid body?"}
  Invalid -->|No| InvalidRequest["400 invalid_request"]
  Invalid -->|Yes| RateLimit["Rate-limit by email + provider"]
  RateLimit --> Throttled{"Within limit?"}
  Throttled -->|No| RateLimited["429 rate_limited"]
  Throttled -->|Yes| Federate["Account service federate(email)"]
  Federate --> Conflict{"credential-exists?"}
  Conflict -->|Yes| ConflictResponse["409 conflict"]
  Conflict -->|No| Session["Mint user session and return sessionBody"]
```

**Diagram sources**
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/api/src/server.ts:766-818](file://apps/api/src/server.ts#L766-L818)
- [apps/api/src/server.ts:325-345](file://apps/api/src/server.ts#L325-L345)

**Section sources**
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/api/src/server.ts:766-818](file://apps/api/src/server.ts#L766-L818)
- [apps/api/src/server.ts:325-345](file://apps/api/src/server.ts#L325-L345)

### Federation Key Configuration
The federation key is loaded from the environment variable `CODEHAVEN_FEDERATION_KEY`. Its rules mirror those of the HMAC key:

- Blank or missing → treated as absent.
- Shorter than 32 characters → rejected during configuration, not silently accepted.
- Compared using length check plus constant-time equality.
- Never echoed in responses.
- If absent, the route answers `unsupported`, following the project convention of disabling half-features rather than exposing a default secret.

```mermaid
flowchart TD
  Env["Read CODEHAVEN_FEDERATION_KEY"] --> Empty{"Present and non-blank?"}
  Empty -->|No| Undefined["federationKey = undefined"]
  Empty -->|Yes| Length{"At least 32 characters?"}
  Length -->|No| Reject["Throw configuration refusal"]
  Length -->|Yes| Store["Store expected key"]
```

**Diagram sources**
- [apps/api/src/identity.ts:55-135](file://apps/api/src/identity.ts#L55-L135)

**Section sources**
- [apps/api/src/identity.ts:55-135](file://apps/api/src/identity.ts#L55-L135)
- [apps/api/src/server.ts:799-818](file://apps/api/src/server.ts#L799-L818)

### BFF Identity Client and GitHub Flow
The BFF is the only party that should hold `CODEHAVEN_FEDERATION_KEY`. Its identity port exposes a `federate` method that:

1. Refuses early if the deployment has no federation key.
2. Posts `{ email, provider }` to `/v1/auth/federated`.
3. Sends the federation key as the `Authorization: Bearer` header.
4. Converts API error codes into user-facing messages.
5. Returns a session object compatible with the cookie layer.

The GitHub OAuth path lives in the BFF's Supabase helper. It builds the authorization URL with provider, redirect target, and PKCE challenge.

```mermaid
classDiagram
  class ApiIdentity {
    +register(input) Promise~void~
    +verifyEmail(input) Promise~ApiSession~
    +signIn(input) Promise~ApiSession~
    +refresh(refreshToken) Promise~ApiSession|null~
    +me(accessToken) Promise~string|null~
    +signOut(accessToken) Promise~void~
    +resendVerification(email) Promise~void~
    +federate(input) Promise~ApiSession~
  }

  class SupabaseHelper {
    +authorizeUrl(options) string
  }

  ApiIdentity --> SupabaseHelper : "used for GitHub OAuth"
```

**Diagram sources**
- [apps/bff/src/identity.ts:1-135](file://apps/bff/src/identity.ts#L1-L135)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/bff/src/supabase.ts:1-25](file://apps/bff/src/supabase.ts#L1-L25)

**Section sources**
- [apps/bff/src/identity.ts:1-135](file://apps/bff/src/identity.ts#L1-L135)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/bff/src/supabase.ts:1-25](file://apps/bff/src/supabase.ts#L1-L25)

### Request Contract
| Field | Type | Required | Meaning |
|---|---:|---:|---|
| `email` | string | Yes | Email whose control was proved by the provider. |
| `provider` | string | Yes | Provider name; currently only `"github"` is accepted. |
| Authorization | string | Yes | `Bearer CODEHAVEN_FEDERATION_KEY`. |

Responses:

| Status | Code | Meaning |
|---:|---|---|
| 421 | `unsupported` | Federation key is not configured. |
| 401 | `unauthorized` | Missing, empty, short, or wrong bearer key. |
| 400 | `invalid_request` | Malformed JSON or invalid body. |
| 429 | `rate_limited` | Too many attempts for this email/provider window. |
| 409 | `conflict` | Address already has a password; sign in with it. |
| 200 | — | Successful session mint. Same shape as other sign-in responses. |

**Section sources**
- [apps/api/src/server.ts:766-818](file://apps/api/src/server.ts#L766-L818)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/api/test/federated-routes.test.ts:15-55](file://apps/api/test/federated-routes.test.ts#L15-L55)

### Security Properties
- **Peer trust boundary**: The BFF is trusted for identity. Compromise of the BFF can mint sessions for any address, but this does not widen the blast radius beyond what the BFF already controls.
- **No provider data stored**: No GitHub login, avatar, access token, or display name is persisted by this flow.
- **Email is the identity link**: Two GitHub accounts sharing an address map to one CodeHaven account; they are not merged because merging would introduce its own verification problem.
- **Credential guard**: An existing password blocks federation for that address, preventing account takeover.
- **No oracle behavior**: Authentication failures and malformed inputs generally collapse into neutral error envelopes where possible.

**Section sources**
- [ADR-0010:12-79](file://docs/adr/ADR-0010-a-federated-session-is-a-peers-assertion.md#L12-L79)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)

## Dependency Analysis
The federated flow connects four layers within the unified application:

```mermaid
graph LR
  BFFIdentity["bff/identity.ts<br/>IdentityPort.federate"] --> APIServer["api/server.ts<br/>POST /v1/auth/federated"]
  APIServer --> AccountService["api/account service<br/>federate(email)"]
  APIServer --> TokenIssuer["api/token issuer<br/>issue({ deviceId, userId })"]
  BFFSupabase["bff/supabase.ts<br/>authorizeUrl"] --> BFFIdentity
```

Coupling summary:

- The BFF depends on the API surface contract for both normal authentication and federation.
- The API depends on the account service for account existence and verification state.
- The token issuer is used only after the account decision succeeds.
- The provider enum is internal to the API route parser; the BFF sends the provider string but does not branch on it.

**Diagram sources**
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/api/src/server.ts:3070-3078](file://apps/api/src/server.ts#L3070-L3078)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)

**Section sources**
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/api/src/server.ts:3070-3078](file://apps/api/src/server.ts#L3070-L3078)
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)

## Performance Considerations
- **Per-address rate limiting**: The federated limiter keys by normalized email and provider with a 60-second window and a default limit of 20. This bounds loops in the trusted peer and prevents unlimited device minting for one address.
- **Constant-time key comparison**: The bearer key is compared after length validation to avoid timing-based enumeration of whether a deployment has a key.
- **Minimal persistence work**: Federated accounts have no credential, reducing write overhead compared with registration flows.
- **Short-circuit failures**: Missing features, bad keys, and malformed bodies fail before calling the account service.

## Troubleshooting Guide

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `unsupported` when calling `/v1/auth/federated` | `CODEHAVEN_FEDERATION_KEY` is absent. | Configure the key only in the BFF process. |
| `unauthorized` | Missing, empty, short, or incorrect bearer key. | Ensure the BFF sends exactly the configured key as `Authorization: Bearer ...`. |
| `invalid_request` | Body missing fields, wrong type, or unknown provider. | Send `{ email, provider }` with `provider` equal to `"github"`. |
| `rate_limited` | Too many federated attempts for the same email/provider within the window. | Retry later or investigate loops in the BFF. |
| `conflict` | Address already has a password. | Tell the user to sign in with the password instead of GitHub. |
| Browser sees "provider sign-in is not configured" | BFF was started without a federation key. | Add `CODEHAVEN_FEDERATION_KEY` to the BFF environment. |

Operational checklist:

- Deploy `CODEHAVEN_FEDERATION_KEY` only in the BFF process.
- Use a key at least 32 characters long.
- Do not log or echo the key in responses or logs.
- Treat `conflict` as actionable user feedback, not an infrastructure error.
- Monitor rate-limited responses for signs of loops or abuse in the BFF.

**Updated** Since the feature is now part of the unified branch, ensure all dependencies compile correctly and the full test suite passes, including the 55 documented unit failures that remain stable across the merge.

**Section sources**
- [apps/api/src/server.ts:3226-3293](file://apps/api/src/server.ts#L3226-L3293)
- [apps/bff/src/identity.ts:276-310](file://apps/bff/src/identity.ts#L276-L310)
- [apps/api/test/federated-routes.test.ts:15-55](file://apps/api/test/federated-routes.test.ts#L15-L55)

## Conclusion
`POST /v1/auth/federated` closes the gap between GitHub-authenticated identities in Supabase GoTrue and the CodeHaven account store. It does so by treating the BFF as a trusted peer, requiring a shared bearer key, accepting only a closed set of providers, and refusing to merge or override accounts that already have passwords. The result is a user-scoped session identical to other sign-in paths, while keeping provider data out of the account store and preserving clear security boundaries.

**Updated** The feature has successfully transitioned from a separate UI lane to become part of the unified `cp5.7-lane-manifest` branch, representing a significant milestone in consolidating the platform's authentication capabilities. The merge preserved all functionality while integrating seamlessly with the broader application architecture, demonstrating the effectiveness of the lane-based development approach.