# Credential Storage & Password Management

<cite>
**Referenced Files in This Document**
- [accounts.ts](file://apps/api/src/credentials/accounts.ts)
- [password.ts](file://apps/api/src/credentials/password.ts)
- [email.ts](file://apps/api/src/credentials/email.ts)
- [otp.ts](file://apps/api/src/credentials/otp.ts)
- [postgres-credentials.ts](file://apps/api/src/adapters/postgres-credentials.ts)
- [memory-credentials.ts](file://apps/api/src/adapters/memory-credentials.ts)
- [ports.ts](file://apps/api/src/ports.ts)
- [ratelimit.ts](file://apps/api/src/ratelimit.ts)
- [0001_identity_workspace.sql](file://packages/db/migrations/0001_identity_workspace.sql)
- [0004_credentials_and_challenges.sql](file://packages/db/migrations/0004_credentials_and_challenges.sql)
- [0006_account_and_session_shape.sql](file://packages/db/migrations/0006_account_and_session_shape.sql)
- [accounts.test.ts](file://apps/api/test/credentials/accounts.test.ts)
- [password.test.ts](file://apps/api/test/credentials/password.test.ts)
- [otp.test.ts](file://apps/api/test/credentials/otp.test.ts)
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
9. [Security Considerations](#security-considerations)
10. [Conclusion](#conclusion)

## Introduction
This document describes the credential storage and password management subsystem used by the API application. It explains how accounts are created, how email verification is enforced before sign-in, how passwords are validated and hashed with Argon2id, how one-time passwords (OTPs) are generated and consumed securely, and how rate limiting protects against brute-force attacks. It also documents the persistent schema, the email delivery abstraction, and the security properties of every sensitive operation.

## Project Structure
The credential subsystem is implemented as a small set of focused modules inside the API package:

- Business logic lives in `apps/api/src/credentials`.
- Persistence adapters live in `apps/api/src/adapters`.
- Shared port types live in `apps/api/src/ports.ts`.
- Database migrations live under `packages/db/migrations`.
- Unit tests live under `apps/api/test/credentials`.

```mermaid
graph TB
  subgraph "Credential Services"
    Accounts["Account Service<br/>register, verify, sign-in, reset"]
    Passwords["Argon2id Hasher"]
    EmailPort["Email Delivery Port"]
    Otp["OTP Generator & HMAC"]
  end

  subgraph "Persistence Adapters"
    Postgres["Postgres Credential Ports"]
    Memory["Memory Credential Ports"]
  end

  subgraph "Database"
    Users["users"]
    Credentials["account_credentials"]
    Challenges["email_challenges"]
  end

  Accounts --> Passwords
  Accounts --> EmailPort
  Accounts --> Otp
  Accounts --> Postgres
  Accounts --> Memory
  Postgres --> Users
  Postgres --> Credentials
  Postgres --> Challenges
  Memory --> Users
  Memory --> Credentials
  Memory --> Challenges
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

## Core Components
The subsystem has five core responsibilities:

| Component | Responsibility | Key Security Property |
|---|---|---|
| Account service | Registration, email verification, sign-in, password reset request, password reset completion | Normalizes all emails; collapses error responses to prevent enumeration |
| Password hasher | Argon2id hashing and comparison | Never exposes plaintext or hash internals; malformed hashes fail closed |
| Email delivery port | Sends verifiable account messages | Only normalized addresses and bounded message bodies leave the service |
| OTP module | Generates codes, computes keyed hashes, compares them safely | Uses CSPRNG codes and constant-time HMAC comparison |
| Persistence ports | Stores accounts, credentials, and challenges | Uses unique indexes, check constraints, and purpose-bound challenge rows |

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)

## Architecture Overview
The account service is the only layer that orchestrates authentication flows. It depends on ports rather than database tables directly. This keeps business rules independent from persistence and makes testing straightforward.

```mermaid
sequenceDiagram
  participant Client as "HTTP Layer"
  participant Accounts as "Account Service"
  participant Emails as "Email Delivery Port"
  participant Challenges as "Challenge Port"
  participant AccountsStore as "Account Port"
  participant Creds as "Credential Port"
  participant Hasher as "Argon2 Hasher"

  Client->>Accounts: register(email, password, displayName?)
  Accounts->>Accounts: normalize email<br/>validate length and weak substrings
  Accounts->>AccountsStore: createAccount(normalizedEmail, displayName)
  Accounts->>Challenges: issue(email, purpose=email_verification)
  Challenges-->>Accounts: IssuedOtp
  Accounts->>Emails: send(to=normalizedEmail, body contains code)
  Accounts-->>Client: ok(account, verification)
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

## Detailed Component Analysis

### Account Creation and Email Verification Flow
Registration performs these steps:

1. Normalize the email using the single shared normalization function.
2. Validate the password against minimum length and trivially weak substring rules.
3. Reject duplicate normalized emails.
4. Create an unverified account.
5. Issue a purpose-bound OTP for `email_verification`.
6. Send an email containing the six-digit code.
7. Return both the stored account and the issued OTP to the caller.

Verification completes when the client submits the same normalized email and the six-digit code received through the email channel. On success, the account’s verified timestamp is updated and the challenge row is consumed. Replaying the same code returns the generic rejection response.

```mermaid
flowchart TD
  Start(["Register"]) --> Normalize["Normalize email"]
  Normalize --> ValidatePassword["Check minimum length<br/>and weak substrings"]
  ValidatePassword --> Weak{"Weak password?"}
  Weak -->|Yes| RejectWeak["Return rejected(weak-password)"]
  Weak -->|No| CheckDuplicate["Check normalized email uniqueness"]
  CheckDuplicate --> Taken{"Email taken?"}
  Taken -->|Yes| RejectTaken["Return rejected(email-taken)"]
  Taken -->|No| CreateAccount["Create unverified account"]
  CreateAccount --> IssueChallenge["Issue email_verification challenge"]
  IssueChallenge --> SendEmail["Send code via EmailDeliveryPort"]
  SendEmail --> Ok["Return ok(account, verification)"]
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [accounts.test.ts:1-200](file://apps/api/test/credentials/accounts.test.ts#L1-L200)

#### Password Validation Rules
The password policy is intentionally simple:

- Minimum length: 12 characters.
- Refusal of common trivially weak substrings after lowercasing, including values such as `password`, `123456`, `qwerty`, `letmein`, `iloveyou`, `admin`, `welcome`, `abc123`, `111111`, and `000000`.
- The HTTP layer remains responsible for bounding input length.
- There is no dictionary check, breach corpus lookup, or complexity scoring engine.

These checks run before any database write, so weak registrations do not create stored credentials.

**Section sources**
- [accounts.ts:1-40](file://apps/api/src/credentials/accounts.ts#L1-L40)

#### Account Uniqueness and Case Handling
Email uniqueness is case-insensitive because:

- All inputs are passed through the single normalization function.
- The adapter stores the normalized form.
- The Postgres adapter looks up accounts using `lower(email)`.
- A unique index exists on `lower(email)`.

This prevents `Alice@Example.com` and `alice@example.com` from becoming two separate accounts.

**Section sources**
- [email.ts:35-59](file://apps/api/src/credentials/email.ts#L35-L59)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)

### Password Hashing and Secure Comparison
Passwords are never stored in plaintext. The system uses Argon2id through a maintained native binding.

Key behaviors:

- `hash` takes a plaintext password and returns an encoded PHC digest.
- `verify` takes a candidate plaintext and a stored digest and returns a boolean.
- Malformed or corrupted stored digests return `false` instead of throwing.
- Each hash includes per-password salt information, so identical passwords produce different digests.
- Default OWASP-aligned parameters are exposed as constants so tests can assert them.

```mermaid
classDiagram
  class PasswordHasher {
    +hash(password) Promise~string~
    +verify(password, hash) Promise~boolean~
  }

  class Argon2Hasher {
    -memoryCost number
    -timeCost number
    -parallelism number
    +hash(password) Promise~string~
    +verify(password, hash) Promise~boolean~
  }

  PasswordHasher <|.. Argon2Hasher
```

**Diagram sources**
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)

**Section sources**
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)
- [password.test.ts:1-64](file://apps/api/test/credentials/password.test.ts#L1-L64)

### Email Verification Token Generation and Delivery
The verification token flow separates what is sent over the wire from what is persisted:

1. The challenge store generates a cryptographically random six-digit string.
2. The plain code is returned exactly once to the caller.
3. The code is delivered to the user through the email delivery port.
4. Only a keyed HMAC of the code is stored in the challenge row.
5. The server secret used for HMAC is injected into the service but never written to storage, logs, audit events, or responses.

```mermaid
sequenceDiagram
  participant Service as "Account Service"
  participant ChallengeStore as "Challenge Port"
  participant Email as "Email Delivery Port"
  participant DB as "email_challenges"

  Service->>ChallengeStore: issue(normalizedEmail, purpose=email_verification)
  ChallengeStore->>ChallengeStore: generateOtpCode()
  ChallengeStore->>ChallengeStore: otpCodeHmac(code, hmacKey)
  ChallengeStore-->>Service: IssuedOtp(challengeId, code, expiresAt)
  Service->>Email: send(to=normalizedEmail, body contains code)
  Note over DB: Stored record contains code_hash, not code
```

**Diagram sources**
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)

**Section sources**
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [accounts.test.ts:1-200](file://apps/api/test/credentials/accounts.test.ts#L1-L200)

### OTP Functionality: Generation, Validation, and Rate Limiting
The OTP module provides:

| Capability | Implementation |
|---|---|
| Code generation | Cryptographically random integer formatted as a zero-padded six-digit string |
| Lifetime | Ten minutes by default |
| Attempts | Five attempts allowed before the challenge expires |
| Storage | HMAC-SHA256 keyed with a server secret |
| Comparison | Constant-time buffer comparison |
| Purpose binding | Codes cannot be reused across `email_verification`, `password_reset`, `step_up`, or `login` |
| Replay protection | Consumed challenges are invalidated |
| Supersession | Issuing a new challenge invalidates the previous active challenge for the same email and purpose |

```mermaid
flowchart TD
  Start(["Consume OTP"]) --> Find["Find live challenge by normalized email and purpose"]
  Find --> Found{"Found?"}
  Found -->|No| Rejected["Return rejected"]
  Found --> Expired{"Expired?"}
  Expired -->|Yes| Rejected
  Expired -->|No| Compare["Compute HMAC and compare with timingSafeEqual"]
  Compare --> Match{"Match?"}
  Match -->|No| Increment["Increment attempt count"]
  Increment --> Attempts{"Attempts exhausted?"}
  Attempts -->|Yes| Rejected
  Attempts -->|No| Rejected
  Match -->|Yes| Verify["Mark consumed and return verified"]
```

**Diagram sources**
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

**Section sources**
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [otp.test.ts:1-200](file://apps/api/test/credentials/otp.test.ts#L1-L200)

### Sign-In Flow and Brute-Force Protection
Sign-in normalizes the email, loads the account and its credential, verifies the password through the Argon2 hasher, and enforces several protections:

- Fixed-window rate limiting per normalized email.
- Progressive delay based on recent failed attempts.
- Account lockout after repeated failures.
- Locked accounts are refused even if the password is correct.
- Unknown email, wrong password, unverified account, and locked account all return the same generic failure.
- The response body and timing must not distinguish between these conditions.

```mermaid
flowchart TD
  Start(["Sign In"]) --> RateLimit["Fixed-window rate limit per normalized email"]
  RateLimit --> LoadAccount["Load account by normalized email"]
  LoadAccount --> Valid{"Account found?"}
  Valid -->|No| Delay["Apply progressive delay"]
  Delay --> GenericFail["Return generic rejected"]
  Valid --> LoadCred["Load credential"]
  LoadCred --> CheckLock{"Locked?"}
  CheckLock -->|Yes| Delay
  CheckLock -->|No| Verify["Argon2 verify(candidate, stored hash)"]
  Verify --> Verified{"Verified?"}
  Verified -->|No| RecordFail["Record failed attempt<br/>apply delay"]
  RecordFail --> CheckLock
  Verified --> CheckVerify{"Email verified?"}
  CheckVerify -->|No| Delay
  CheckVerify -->|Yes| Success["Return ok(account)"]
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

### Password Reset Procedure
Password reset is split into two phases:

1. **Request phase:** Submitting an email always returns `ok`, even if no account exists. No challenge is issued and no email is sent for unknown addresses. This prevents enumeration.
2. **Reset phase:** Submitting an email, challenge code, and new password validates the challenge and updates the stored credential.

On successful reset, the credential is saved with a fresh password hash and cleared failure state. Session revocation and outstanding challenge cleanup are noted as responsibilities for later implementation in the route layer.

```mermaid
sequenceDiagram
  participant Client as "HTTP Layer"
  participant Accounts as "Account Service"
  participant Challenges as "Challenge Port"
  participant Email as "Email Delivery Port"
  participant Creds as "Credential Port"

  Client->>Accounts: requestPasswordReset(email)
  Accounts->>Accounts: normalize email
  Accounts-->>Client: ok

  Client->>Accounts: resetPassword(email, code, newPassword)
  Accounts->>Challenges: consume(email, purpose=password_reset, code)
  Challenges-->>Accounts: verified
  Accounts->>Creds: saveCredential(user_id, argon2(newPassword))
  Accounts-->>Client: ok
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)

### Credential Storage Schema
The persistent schema models three related concepts: users, credentials, and email challenges.

| Table | Purpose | Important Columns | Constraints |
|---|---|---|---|
| `users` | Identity and profile | `id`, `email`, `display_name`, `created_at`, `updated_at`, `email_verified_at` | Unique index on `lower(email)` |
| `account_credentials` | Password hash and login state | `user_id`, `password_hash`, `password_changed_at`, `failed_attempts`, `locked_until` | One-to-one with `users`; non-negative `failed_attempts`; optional lock expiry |
| `email_challenges` | Temporary verification/reset tokens | `user_id`, `normalized_email`, `purpose`, `code_hash`, `expires_at`, `consumed_at`, `attempt_count`, `created_at` | Purpose check constraint; indexed by `(normalized_email, purpose)` and `expires_at` |

```mermaid
erDiagram
  USERS ||--|| ACCOUNT_CREDENTIALS : "one-to-one"
  USERS ||--o{ EMAIL_CHALLENGES : "issues"

  USERS {
    uuid id PK
    text email UK
    text display_name
    timestamptz created_at
    timestamptz updated_at
    timestamptz email_verified_at
  }

  ACCOUNT_CREDENTIALS {
    uuid id PK
    uuid user_id FK
    text password_hash
    timestamptz password_changed_at
    int failed_attempts
    timestamptz locked_until
    timestamptz created_at
    timestamptz updated_at
  }

  EMAIL_CHALLENGES {
    uuid id PK
    uuid user_id FK
    text normalized_email
    text purpose
    text code_hash
    timestamptz expires_at
    timestamptz consumed_at
    int attempt_count
    timestamptz created_at
  }
```

**Diagram sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

**Section sources**
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)
- [0004_credentials_and_challenges.sql:1-45](file://packages/db/migrations/0004_credentials_and_challenges.sql#L1-L45)
- [0006_account_and_session_shape.sql:1-48](file://packages/db/migrations/0006_account_and_session_shape.sql#L1-L48)

### Port Contracts and Adapters
The subsystem defines clear boundaries between business logic and storage:

- `AccountPort` manages account creation and email verification timestamps.
- `CredentialPort` manages password hashes, failed attempts, and lock state.
- `ChallengePort` issues and consumes OTP challenges.
- `EmailDeliveryPort` abstracts outgoing email.
- `PasswordHasher` abstracts Argon2 hashing.

Two adapters implement these ports:

- Postgres adapter maps to real database tables and SQL queries.
- Memory adapter implements synchronous maps used by unit tests.

```mermaid
classDiagram
  class AccountPort {
    <<interface>>
    +findByNormalizedEmail(email)
    +createAccount(input)
    +markEmailVerified(userId, at)
  }

  class CredentialPort {
    <<interface>>
    +saveCredential(input)
    +findCredential(userId)
    +recordFailedAttempt(userId, at)
    +lockAccount(userId, until)
    +clearFailedAttempts(userId, at)
  }

  class ChallengePort {
    <<interface>>
    +issue(params)
    +consume(params)
  }

  class EmailDeliveryPort {
    <<interface>>
    +send(message)
  }

  class PasswordHasher {
    <<interface>>
    +hash(password)
    +verify(password, hash)
  }

  class PostgresAdapter {
  }

  class MemoryAdapter {
  }

  PostgresAdapter ..|> AccountPort
  PostgresAdapter ..|> CredentialPort
  PostgresAdapter ..|> ChallengePort
  MemoryAdapter ..|> AccountPort
  MemoryAdapter ..|> CredentialPort
  MemoryAdapter ..|> ChallengePort
```

**Diagram sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

**Section sources**
- [ports.ts:1-200](file://apps/api/src/ports.ts#L1-L200)
- [postgres-credentials.ts:1-200](file://apps/api/src/adapters/postgres-credentials.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

## Dependency Analysis
The account service composes multiple collaborators and avoids direct coupling to HTTP or session storage:

```mermaid
graph LR
  Accounts["Account Service"] --> AccountsPort["Account Port"]
  Accounts --> CredPort["Credential Port"]
  Accounts --> ChallengePort["Challenge Port"]
  Accounts --> Hasher["Password Hasher"]
  Accounts --> EmailPort["Email Delivery Port"]
  Accounts --> RateLimiter["Rate Limiter"]
  Accounts --> Otp["OTP Module"]
```

**Diagram sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)

Key relationships:

- The account service imports `normalizeEmail` from the email module and uses it consistently.
- Password validation is local to the account service, while actual hashing is delegated to the password hasher.
- OTP generation and HMAC utilities are centralized in the OTP module.
- Persistence behavior is isolated behind ports, allowing Postgres and memory implementations to coexist.
- Rate limiting is pluggable; the default is a fixed-window limiter keyed by normalized email.

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

## Performance Considerations
- Argon2 hashing is intentionally slow to resist offline cracking. Tests may inject cheaper parameters, but production defaults use OWASP-recommended memory, time, and parallelism settings.
- OTP generation uses a secure random integer, which is fast and produces uniform six-digit strings.
- HMAC computation and constant-time comparison are lightweight compared to Argon2.
- The in-memory adapters are synchronous maps, suitable for tests but not intended as production persistence.
- Postgres lookups rely on existing indexes, including a unique index on `lower(email)` and composite indexes on email-challenge pairs and expiration times.

[No sources needed since this section provides general guidance]

## Troubleshooting Guide

### Registration Returns `rejected(email-taken)`
- The normalized email already exists.
- Check whether the caller normalized the address correctly.
- Confirm the database unique index on `lower(email)` is present.

**Section sources**
- [accounts.test.ts:1-200](file://apps/api/test/credentials/accounts.test.ts#L1-L200)
- [0001_identity_workspace.sql:1-54](file://packages/db/migrations/0001_identity_workspace.sql#L1-L54)

### Registration Returns `rejected(weak-password)`
- The password is shorter than 12 characters.
- The password contains a trivially weak substring after lowercasing.
- The HTTP layer should also enforce maximum length before calling the service.

**Section sources**
- [accounts.ts:1-40](file://apps/api/src/credentials/accounts.ts#L1-L40)
- [accounts.test.ts:1-200](file://apps/api/test/credentials/accounts.test.ts#L1-L200)

### Verification Always Fails
- Ensure the same normalized email is used for registration and verification.
- Confirm the code was read from the email delivery channel.
- Check that the challenge has not expired, been replayed, or superseded by a newer issue.
- Verify the HMAC key used by the challenge store matches the key passed to consumption.

**Section sources**
- [otp.test.ts:1-200](file://apps/api/test/credentials/otp.test.ts#L1-L200)
- [memory-credentials.ts:1-200](file://apps/api/src/adapters/memory-credentials.ts#L1-L200)

### Sign-In Always Fails
- Check whether the account is verified.
- Check whether the account is locked due to repeated failures.
- Confirm the rate limiter is configured with appropriate window and limit values.
- Confirm the Argon2 hasher can parse the stored hash.

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [password.test.ts:1-64](file://apps/api/test/credentials/password.test.ts#L1-L64)

### Password Reset Does Not Invalidate Previous Sessions
- The current service does not own session storage.
- Session revocation and outstanding challenge cleanup are documented as responsibilities for the route layer in a later wave.

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)

## Security Considerations

### Password Strength Requirements
- Minimum length is enforced server-side.
- Trivially weak substrings are rejected.
- The design deliberately avoids dictionary or breach-corpus checks, leaving room for future expansion.
- Plaintext passwords exist only temporarily during hashing and comparison.

**Section sources**
- [accounts.ts:1-40](file://apps/api/src/credentials/accounts.ts#L1-L40)
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)

### Brute-Force Protection
- Fixed-window rate limiting applies per normalized email.
- Progressive delays increase with failed attempts, capped at a maximum.
- Accounts can be locked after repeated failures.
- All sign-in failure paths return indistinguishable responses.

**Section sources**
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)
- [ratelimit.ts:1-45](file://apps/api/src/ratelimit.ts#L1-L45)

### Sensitive Data Handling
- Passwords are hashed with Argon2id; plaintext is never persisted.
- OTP codes are never stored; only HMAC-SHA256 digests keyed by a server secret are persisted.
- The HMAC key is injected at runtime and never appears in logs, audit payloads, responses, or stored rows.
- Email addresses are normalized once and reused consistently.
- The email delivery port is the only place where OTP codes leave the service boundary.

**Section sources**
- [password.ts:1-63](file://apps/api/src/credentials/password.ts#L1-L63)
- [otp.ts:1-92](file://apps/api/src/credentials/otp.ts#L1-L92)
- [email.ts:1-59](file://apps/api/src/credentials/email.ts#L1-L59)
- [accounts.ts:1-200](file://apps/api/src/credentials/accounts.ts#L1-L200)

## Conclusion
The credential subsystem separates authentication concerns cleanly: the account service owns workflows, the password module owns hashing, the OTP module owns token integrity, the email port owns outbound communication, and the adapters own persistence. Its security model relies on normalized email handling, Argon2id hashing, purpose-bound OTPs, keyed HMAC storage, constant-time comparison, rate limiting, progressive delays, lockouts, and enumeration-resistant responses. Future work should extend password policy, add explicit session revocation after resets, and choose a production email provider while preserving the current port contract.