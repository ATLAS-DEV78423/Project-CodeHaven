# Credential Management

<cite>
**Referenced Files in This Document**   
- [credential.ts](file://apps/desktop-extension/src/session/credential.ts)
- [credential.test.ts](file://apps/desktop-extension/test/credential.test.ts)
- [api-client.ts](file://apps/desktop-extension/src/session/api-client.ts)
- [account.ts](file://apps/desktop-extension/src/shell/account.ts)
- [account.test.ts](file://apps/desktop-extension/test/account.test.ts)
- [host.ts](file://apps/desktop-extension/src/shell/host.ts)
- [activate.ts](file://apps/desktop-extension/src/shell/activate.ts)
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
This document explains how the desktop extension manages secure credentials and secrets. It covers the credential model, storage mechanism, key management boundaries, supported credential types, lifecycle operations such as creation, refresh, rotation, and deletion, and the security guarantees provided by the implementation. It also documents integration with VS Code’s secret storage seam, error handling for invalid or expired credentials, and best practices for avoiding plaintext exposure and limiting sensitive data in logs.

The implementation deliberately avoids a custom encryption layer: device sessions are stored through a `SecretStore` abstraction backed by VS Code’s secret storage (typically the OS keychain). Encryption, access control, and platform-level protection are delegated to that backing store rather than re-implemented here.

## Project Structure
Credential-related code lives under two layers:

- **Session layer**: Holds the network-facing API client, session type definitions, and the credential persistence model.
- **Shell layer**: Connects the user interface, prompts, workspace selection, and credential lifecycle decisions to the session layer.

```mermaid
graph TB
  subgraph "Shell Layer"
    Host["ShellHost<br/>UI, prompts, secret seam"]
    Account["Account<br/>sign-in, refresh, sign-out, load"]
    Activate["Activate<br/>command wiring and messages"]
  end

  subgraph "Session Layer"
    Credential["Credential Store<br/>read/write/clear"]
    ApiClient["API Client<br/>token transport, validation"]
  end

  subgraph "Platform"
    Secrets["VS Code Secret Storage<br/>OS keychain-backed"]
  end

  Host --> Account
  Account --> Credential
  Account --> ApiClient
  Credential --> Secrets
  ApiClient --> Secrets
  Activate --> Account
```

**Diagram sources**
- [host.ts:60-110](file://apps/desktop-extension/src/shell/host.ts#L60-L110)
- [account.ts:1-80](file://apps/desktop-extension/src/shell/account.ts#L1-L80)
- [credential.ts:1-40](file://apps/desktop-extension/src/session/credential.ts#L1-L40)
- [api-client.ts:1-55](file://apps/desktop-extension/src/session/api-client.ts#L1-L55)
- [activate.ts:1-40](file://apps/desktop-extension/src/shell/activate.ts#L1-L40)

**Section sources**
- [host.ts:1-134](file://apps/desktop-extension/src/shell/host.ts#L1-L134)
- [credential.ts:1-162](file://apps/desktop-extension/src/session/credential.ts#L1-L162)
- [api-client.ts:1-200](file://apps/desktop-extension/src/session/api-client.ts#L1-L200)
- [account.ts:1-200](file://apps/desktop-extension/src/shell/account.ts#L1-L200)
- [activate.ts:1-120](file://apps/desktop-extension/src/shell/activate.ts#L1-L120)

## Core Components

### Credential Store
The credential store is a small, strict persistence adapter around `SecretStore`. Its responsibilities are:

- Namespace all credentials under a single product-scoped key.
- Read a stored JSON session only when every required field is present and valid.
- Delete malformed or incomplete stored blobs on read so future activations do not repeatedly fail on corrupted data.
- Write the complete device session.
- Clear the credential idempotently.

The store does not perform cryptographic operations itself; it delegates confidentiality to the underlying secret storage.

| Operation | Behavior | Security implication |
|---|---|---|
| `read()` | Reads one key, parses JSON, validates fields, deletes invalid entries, returns a session or `undefined`. | Prevents malformed or partial credentials from being used. |
| `write(session)` | Serializes the full session and stores it. | Stores both access and refresh tokens together with expiry metadata. |
| `clear()` | Deletes the credential key. | Supports sign-out and forced rotation without guessing keys. |

**Supported credential shape**

| Field | Meaning | Notes |
|---|---|---|
| `deviceId` | Device identity issued by the server | Required string |
| `userId` | User identity | Required string |
| `workspaceId` | Bound workspace or `null` before binding | Nullable string |
| `role` | Workspace role or `null` before binding | Enumerated roles validated at parse time |
| `accessToken` | Short-lived bearer token | Required string |
| `refreshToken` | Long-lived refresh token | Required string |
| `accessExpiresAt` | Access token expiry timestamp | ISO-like string parsed into milliseconds |
| `refreshExpiresAt` | Refresh token expiry timestamp | ISO-like string parsed into milliseconds |

**Section sources**
- [credential.ts:12-39](file://apps/desktop-extension/src/session/credential.ts#L12-L39)
- [credential.ts:41-101](file://apps/desktop-extension/src/session/credential.ts#L41-L101)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [credential.ts:136-162](file://apps/desktop-extension/src/session/credential.ts#L136-L162)

### API Session Type
The `ApiSession` type is the canonical representation of an authenticated device session. It is shared between the API client and the credential store so they operate on the same contract.

Key characteristics:

- Includes both short-lived and long-lived tokens.
- Includes expiry timestamps instead of relying on local clock assumptions alone.
- Separates device identity from workspace membership.
- Allows an unbound state where `workspaceId` and `role` are `null`.

**Section sources**
- [api-client.ts:60-77](file://apps/desktop-extension/src/session/api-client.ts#L60-L77)

### Secret Storage Seam
The shell receives secret storage through `ShellHost.secrets`, typed as `SecretStore`. This design:

- Keeps tests free of editor dependencies.
- Isolates keychain access behind three methods: `get`, `store`, `delete`.
- Ensures the shell never imports VS Code directly.
- Makes the OS keychain the authoritative secret backend.

```mermaid
classDiagram
  class SecretStore {
    +get(key) Promise~string | undefined~
    +store(key, value) Promise~void~
    +delete(key) Promise~void~
  }

  class ShellHost {
    +secrets : SecretStore
    +input(options) Promise~string | undefined~
    +pick(items) Promise~string | undefined~
    +storagePath(name) string
    +confirmLaunch(presentation) Promise~boolean~
  }

  class CredentialStore {
    +read() Promise~ApiSession | undefined~
    +write(session) Promise~void~
    +clear() Promise~void~
  }

  ShellHost --> SecretStore : "provides"
  CredentialStore --> SecretStore : "uses"
```

**Diagram sources**
- [host.ts:60-110](file://apps/desktop-extension/src/shell/host.ts#L60-L110)
- [credential.ts:41-53](file://apps/desktop-extension/src/session/credential.ts#L41-L53)

**Section sources**
- [host.ts:60-110](file://apps/desktop-extension/src/shell/host.ts#L60-L110)
- [credential.ts:41-53](file://apps/desktop-extension/src/session/credential.ts#L41-L53)

## Architecture Overview

```mermaid
sequenceDiagram
  participant User as "User"
  participant Activate as "Activate"
  participant Account as "Account"
  participant Store as "Credential Store"
  participant Secrets as "Secret Storage"
  participant Client as "API Client"

  User->>Activate: "Run sign-in command"
  Activate->>Account: "signIn()"
  Account->>Client: "signIn(email, password)"
  Client-->>Account: "ApiSession"
  Account->>Store: "write(session)"
  Store->>Secrets: "store(CREDENTIAL_KEY, JSON)"
  Secrets-->>Store: "success"
  Store-->>Account: "written"
  Account-->>Activate: "signed-in state"
```

**Diagram sources**
- [activate.ts:80-120](file://apps/desktop-extension/src/shell/activate.ts#L80-L120)
- [account.ts:120-200](file://apps/desktop-extension/src/shell/account.ts#L120-L200)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [api-client.ts:678-684](file://apps/desktop-extension/src/session/api-client.ts#L678-L684)

## Detailed Component Analysis

### Credential Lifecycle

#### Creation
Creation happens after a successful sign-in:

1. The shell invokes sign-in through the account controller.
2. The API client authenticates using email and password.
3. On success, the account writes the returned `ApiSession` to the credential store.
4. The credential store serializes the session and persists it via secret storage.

Important properties:

- The whole session is stored, not just the access token.
- Expiry metadata is preserved so refresh logic can decide whether to refresh.
- The credential key is product-namespaced to avoid collisions with other extensions.

```mermaid
flowchart TD
  Start(["Sign-in Success"]) --> Validate["Validate returned ApiSession"]
  Validate --> Serialize["Serialize session to JSON"]
  Serialize --> Store["Store under CREDENTIAL_KEY"]
  Store --> Complete(["Signed-in state"])
```

**Diagram sources**
- [account.ts:120-200](file://apps/desktop-extension/src/shell/account.ts#L120-L200)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [api-client.ts:678-684](file://apps/desktop-extension/src/session/api-client.ts#L678-L684)

**Section sources**
- [account.ts:120-200](file://apps/desktop-extension/src/shell/account.ts#L120-L200)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)

#### Retrieval
Retrieval is guarded by strict parsing:

1. The credential store reads the named secret.
2. If absent, no session exists.
3. If present but not valid JSON, the entry is deleted and treated as missing.
4. If present but missing required fields, it is deleted and treated as missing.
5. Only fully valid sessions are returned to callers.

```mermaid
flowchart TD
  Read(["Read Secret"]) --> Exists{"Entry exists?"}
  Exists -->|No| Missing["Return undefined"]
  Exists -->|Yes| Parse["Parse JSON"]
  Parse --> ValidJson{"Valid JSON?"}
  ValidJson -->|No| DeleteCorrupt["Delete corrupt entry"] --> Missing
  ValidJson -->|Yes| ValidateFields["Validate required fields"]
  ValidateFields --> Valid{"All fields valid?"}
  Valid -->|No| DeleteBad["Delete malformed entry"] --> Missing
  Valid -->|Yes| Return["Return ApiSession"]
```

**Diagram sources**
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [credential.ts:55-101](file://apps/desktop-extension/src/session/credential.ts#L55-L101)

**Section sources**
- [credential.ts:55-101](file://apps/desktop-extension/src/session/credential.ts#L55-L101)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)

#### Refresh and Rotation
Refresh is controlled by the account layer, not the API client:

- If the refresh token has expired, the stored session is cleared and the caller sees signed-out.
- If the access token is close to expiring, the account calls `ApiClient.refresh(refreshToken)`.
- A failed refresh clears the stored session and returns signed-out.
- A successful refresh updates the persisted session so subsequent launches remain silent.

A skew is applied to the access token expiry check to prevent requests that start before expiry but finish after it.

```mermaid
flowchart TD
  Start(["Use Stored Session"]) --> CheckExpired{"Refresh token expired?"}
  CheckExpired -->|Yes| Clear["Clear stored session"] --> SignOut["Return undefined"]
  CheckExpired -->|No| CheckAccess{"Access token near expiry?"}
  CheckAccess -->|No| UseExisting["Return existing session"]
  CheckAccess -->|Yes| Refresh["Call refresh(refreshToken)"]
  Refresh --> RefreshOk{"Refresh succeeded?"}
  RefreshOk -->|No| Clear
  RefreshOk -->|Yes| Persist["Persist refreshed session"] --> ReturnNew["Return new session"]
```

**Diagram sources**
- [account.ts:140-180](file://apps/desktop-extension/src/shell/account.ts#L140-L180)
- [credential.ts:136-162](file://apps/desktop-extension/src/session/credential.ts#L136-L162)

**Section sources**
- [account.ts:140-180](file://apps/desktop-extension/src/shell/account.ts#L140-L180)
- [credential.ts:136-162](file://apps/desktop-extension/src/session/credential.ts#L136-L162)

#### Deletion
Deletion occurs in two cases:

- Explicit sign-out through the account controller.
- Automatic cleanup of malformed or unreadable stored credentials.

Both operations use the same secret storage delete operation against the product-scoped credential key.

**Section sources**
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [account.ts:140-180](file://apps/desktop-extension/src/shell/account.ts#L140-L180)

### Supported Credential Types

| Type | Where Used | Lifetime | Storage Policy |
|---|---|---|---|
| Device session (`ApiSession`) | Signed-in device identity | Until sign-out or refresh failure | Stored in secret storage |
| Access token | Network authentication | Short-lived | Part of `ApiSession`; refreshed automatically |
| Refresh token | Reissuing access tokens | Longer-lived | Part of `ApiSession`; cleared when expired or refresh fails |
| Realtime ticket | Realtime stream connection | Two minutes | Minted immediately before use and not cached |

The realtime ticket is intentionally separate from the device session: it is workspace-scoped, short-lived, minted right before a connection, and never persisted.

**Section sources**
- [api-client.ts:160-184](file://apps/desktop-extension/src/session/api-client.ts#L160-L184)
- [api-client.ts:530-570](file://apps/desktop-extension/src/session/api-client.ts#L530-L570)
- [api-client.ts:799-825](file://apps/desktop-extension/src/session/api-client.ts#L799-L825)

### Token Transport Security
The API client enforces that the bearer token travels only in the `Authorization` header:

- Tokens are not placed in query strings.
- Tokens are not placed in paths.
- Request bodies are validated against schemas.
- Paths are resolved against a configured base URL and rejected if they escape the intended origin.
- Failure responses carry fixed, non-sensitive messages.

```mermaid
flowchart TD
  Input["Request with path and token"] --> Resolve["Resolve path against base URL"]
  Resolve --> OriginCheck{"Origin matches configured base?"}
  OriginCheck -->|No| Reject["Reject request"]
  OriginCheck -->|Yes| BuildHeaders["Build Authorization header"]
  BuildHeaders --> Send["Send HTTP request"]
  Send --> Parse["Parse typed response"]
  Parse --> SafeMessage["Return typed failure or value"]
```

**Diagram sources**
- [api-client.ts:1-55](file://apps/desktop-extension/src/session/api-client.ts#L1-L55)
- [api-client.ts:610-660](file://apps/desktop-extension/src/session/api-client.ts#L610-L660)
- [api-client.ts:678-825](file://apps/desktop-extension/src/session/api-client.ts#L678-L825)

**Section sources**
- [api-client.ts:1-55](file://apps/desktop-extension/src/session/api-client.ts#L1-L55)
- [api-client.ts:610-660](file://apps/desktop-extension/src/session/api-client.ts#L610-L660)
- [api-client.ts:678-825](file://apps/desktop-extension/src/session/api-client.ts#L678-L825)

### Validation and Error Handling

#### Malformed Credentials
If a stored credential cannot be parsed or is missing required fields, the credential store deletes it and returns `undefined`. Tests assert that this behavior prevents repeated failures on corrupted data.

#### Expired Credentials
- An unreadable expiry timestamp is treated as expired.
- A passed refresh expiry means the session must be discarded.
- A near-expiry access token triggers a refresh attempt.

#### Network and Server Errors
The API client distinguishes failure kinds such as unauthorized, forbidden, rate-limited, unavailable, malformed, and invalid. The account layer treats a failed refresh as sign-out because retrying would either hammer a failing server or reuse dead credentials.

**Section sources**
- [credential.ts:55-101](file://apps/desktop-extension/src/session/credential.ts#L55-L101)
- [credential.ts:103-162](file://apps/desktop-extension/src/session/credential.ts#L103-L162)
- [credential.test.ts:47-139](file://apps/desktop-extension/test/credential.test.ts#L47-L139)
- [account.ts:140-200](file://apps/desktop-extension/src/shell/account.ts#L140-L200)
- [api-client.ts:80-108](file://apps/desktop-extension/src/session/api-client.ts#L80-L108)

## Dependency Analysis

```mermaid
graph LR
  Activate["activate.ts"] --> Account["account.ts"]
  Account --> Credential["credential.ts"]
  Account --> ApiClient["api-client.ts"]
  Credential --> Host["host.ts"]
  ApiClient --> Contracts["@codehaven/contracts"]
```

**Diagram sources**
- [activate.ts:1-40](file://apps/desktop-extension/src/shell/activate.ts#L1-L40)
- [account.ts:1-20](file://apps/desktop-extension/src/shell/account.ts#L1-L20)
- [credential.ts:1-5](file://apps/desktop-extension/src/session/credential.ts#L1-L5)
- [api-client.ts:1-20](file://apps/desktop-extension/src/session/api-client.ts#L1-L20)
- [host.ts:1-10](file://apps/desktop-extension/src/shell/host.ts#L1-L10)

**Section sources**
- [activate.ts:1-40](file://apps/desktop-extension/src/shell/activate.ts#L1-L40)
- [account.ts:1-20](file://apps/desktop-extension/src/shell/account.ts#L1-L20)
- [credential.ts:1-5](file://apps/desktop-extension/src/session/credential.ts#L1-L5)
- [api-client.ts:1-20](file://apps/desktop-extension/src/session/api-client.ts#L1-L20)

## Performance Considerations
- The credential store performs one secret lookup per read and one write per session update.
- Parsing and validation happen only on read, and malformed entries are cleaned up once.
- Refresh is called at most once per use cycle; the API client explicitly avoids retries so credential refresh logic remains the single owner of retry policy.
- Realtime tickets are short-lived and not cached, reducing persistent secret surface area.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Symptom: Every activation reports a broken credential
Likely cause: A stored secret contains malformed JSON or a partial session from another build or schema version.

Expected behavior: Reading the entry deletes it and returns no session.

Action:
- Clear stored credentials through sign-out if available.
- Verify that the extension is running the same build that wrote the credential.
- Confirm that secret storage is accessible.

**Section sources**
- [credential.ts:12-39](file://apps/desktop-extension/src/session/credential.ts#L12-L39)
- [credential.ts:103-134](file://apps/desktop-extension/src/session/credential.ts#L103-L134)
- [credential.test.ts:61-83](file://apps/desktop-extension/test/credential.test.ts#L61-L83)

### Symptom: User is signed out after restart despite having previously signed in
Likely cause: The refresh token has expired, or the refresh call was refused.

Expected behavior: The account clears the stored session and returns signed-out.

Action:
- Sign in again.
- Ensure the server is reachable during restore.
- Do not implement automatic retry loops for refresh failures.

**Section sources**
- [account.ts:140-180](file://apps/desktop-extension/src/shell/account.ts#L140-L180)
- [account.test.ts:1-80](file://apps/desktop-extension/test/account.test.ts#L1-L80)

### Symptom: Requests fail with unauthorized errors
Likely cause: The access token is expired and refresh is unavailable or failed.

Expected behavior: The system refreshes once when close to expiry; otherwise it signs out.

Action:
- Verify the refresh flow succeeds.
- Check whether the server rejects the refresh token.
- Avoid adding retries at the API client layer.

**Section sources**
- [api-client.ts:1-55](file://apps/desktop-extension/src/session/api-client.ts#L1-L55)
- [api-client.ts:678-713](file://apps/desktop-extension/src/session/api-client.ts#L678-L713)
- [account.ts:140-180](file://apps/desktop-extension/src/shell/account.ts#L140-L180)

### Symptom: Sensitive values appear in logs
Likely cause: Code is logging request payloads, headers, tokens, or raw error objects.

Recommended practice:
- Log only fixed sentences for authentication failures.
- Never log bearer tokens, refresh tokens, device IDs, user IDs, workspace identifiers, or environment variables.
- Sanitize any diagnostic output before sending it off-machine.

**Section sources**
- [api-client.ts:1-55](file://apps/desktop-extension/src/session/api-client.ts#L1-L55)
- [api-client.ts:280-320](file://apps/desktop-extension/src/session/api-client.ts#L280-L320)

## Conclusion
The desktop extension implements secure credential management by delegating encryption and platform-level protection to VS Code’s secret storage while enforcing strict in-memory validation, safe token transport, and a clear credential lifecycle. The device session includes both access and refresh tokens, expiry metadata, and workspace binding information. Refresh is centralized in the account layer, malformed credentials are self-healing, and sensitive data is kept out of logs and URLs. External vaults are represented through the `SecretStore` abstraction; when external secret storage is unavailable, callers should treat missing credentials as unsigned-out and prompt for sign-in rather than falling back to plaintext configuration.