# First-Party Login, Workspace Join, and Realtime Authorization

**Status:** Design proposal for CP2. It is not implemented or security-reviewed.

## Goal

Let a real person create and recover a CodeHaven account, prove control of its email address with a one-time code, join exactly the intended workspace, and stay connected to that workspace's multiplayer session without trusting client-supplied user IDs, roles, or workspace claims.

This proposal uses **account** for a person’s CodeHaven identity, **device session** for one installation’s revocable login, and **workspace membership** for that account’s current authorization in a workspace. A person can belong to several workspaces; each device session is bound to at most one workspace at a time.

## Recommended first release

- First-party email plus password registration and login. Normalize email for lookup, require a verified email before joining a workspace, and store passwords only as Argon2id hashes using a maintained implementation with per-password salts and current OWASP parameters.
- Email OTP for address verification, password reset, and a step-up challenge for sensitive account actions. A login OTP can be offered as an explicit passwordless option; it must not replace the password unless the user chooses that flow.
- OTPs are random, short-lived, single-use, purpose-bound, attempt-limited, and stored only as a keyed hash. Never place a code in logs, audit metadata, URLs, or client telemetry. Send messages through an email-delivery port so the provider can change without changing identity rules.
- Recovery codes are one-time and hashed at rest if optional TOTP MFA is added. Do not use email OTP as the only factor for account recovery after loss of email access; recovery must have a deliberate, audited process.
- CodeHaven owns device access and refresh tokens. The password/OTP provider proves identity; it does not supply the authorization role or workspace scope.

Email OTP is a possession check for the email account, not a phishing-resistant second factor. For higher assurance, add optional TOTP MFA or passkeys after the base account flow is proven.

## Account and workspace flows

### Create account

1. Client submits email, password, display name, and device metadata over HTTPS. The API normalizes and validates the input, applies per-IP and per-email rate limits, hashes the password, and creates an unverified account.
2. API creates a purpose-bound `email_verification` challenge and sends the code. Responses do not disclose whether an email already has an account.
3. User submits the code. The API atomically marks the challenge used and the address verified. Wrong, expired, reused, or exhausted codes share one failure response.
4. API issues a user-scoped device session. It has no workspace authority until a membership check and workspace selection succeed.

### Sign in

1. Client submits email/password or explicitly requests a passwordless email code. Apply the same generic failure response for unknown email, wrong password, locked account, and unverified account; use rate limits and a bounded progressive delay.
2. On success, API mints a CodeHaven access/refresh token pair and stores only hashes. Access tokens expire quickly; refresh is single-use rotation with reuse detection and per-device revocation.
3. Client requests its own workspace list. Workspace IDs in the list are discovery data only, not proof of membership.
4. Client selects one workspace. The API checks the authenticated user’s live membership and reads the role from storage, then binds the device to that workspace. The client cannot submit a role.

### Join an existing workspace

1. Owner creates a role-limited, expiring, revocable invitation. The service stores only a high-entropy token hash and returns the raw link once.
2. Invite preview reveals only the workspace name and proposed role, and only for a valid invitation token.
3. The invitee authenticates or creates an account, verifies email, then accepts. Acceptance and membership activation happen transactionally; duplicate acceptance is idempotent for the same account, while a different account cannot claim an invite explicitly restricted to an email.
4. Device selection binds the resulting device session to that workspace. Invite acceptance does not silently switch any other device.

### Create a workspace

An authenticated account with verified email may create a workspace and becomes its single owner. Creation writes workspace, owner membership, and audit event atomically. The new workspace is then selected on the current device through the same membership-backed selection flow.

## Authorization and multiplayer connection

Authentication answers **which account controls this request?** Authorization answers **what may that account do in this workspace now?** Keep those checks separate.

- Every API request derives `userId`, `deviceId`, `workspaceId`, and role from the stored device session. Ignore or reject client-supplied identity and role fields.
- Every workspace read/write checks that the device is bound to the resource’s workspace and that the membership is still active. The stored membership role is authoritative; role claims cached in a client token are never authoritative.
- Keep the existing role/action matrix as the policy vocabulary. Add the same tenant and role decision to Postgres row-level policies (RLS) or equivalent database enforcement before CP2 is declared complete. The API check alone is insufficient for the documented gate.
- Realtime uses private workspace channels. Authenticate the connection with a short-lived, workspace-scoped ticket minted by the API after checking current membership. Subscribe only to that workspace’s topic. Tickets carry no role authority and do not authorize database reads.
- Send event IDs, workspace ID, entity type/ID, event type, version, and timestamp. Clients fetch canonical rows through the API after delivery; do not broadcast credentials, source, prompts, transcript text, diffs, or full private context.
- Recheck membership on each API action and before ticket refresh. Removal/revocation denies API use immediately, revokes the device’s workspace session, and closes or expires its realtime connection promptly. Set a short maximum ticket lifetime (recommended 2 minutes) and actively close sockets on membership removal; test the actual provider’s revocation/cache behavior.
- Reconnect by re-authenticating, revalidating membership, fetching a workspace snapshot/cursor, then resubscribing. Presence is ephemeral and must expire after disconnect; durable actions are committed before broadcast.

The extension should show a clear state sequence: Signed out → Authenticating → Choose workspace / Accept invite → Connected to `<workspace>` → Reconnecting / Access removed. Do not show a multiplayer-connected state until the API confirms the selected workspace and realtime subscription.

## Proposed API shape

Existing `/v1/auth/callback`, `/v1/auth/refresh`, `/v1/auth/sign-out`, `/v1/me`, `/v1/workspaces`, `/v1/workspaces/:id/select`, and invitation routes provide useful seams. Replace the production identity callback path with first-party endpoints; retain provider callback only if an external identity provider is deliberately supported.

```text
POST /v1/auth/register
POST /v1/auth/email/verify
POST /v1/auth/sign-in                 # email + password
POST /v1/auth/otp/request              # passwordless login or recovery, purpose-bound
POST /v1/auth/otp/verify
POST /v1/auth/password/reset/request
POST /v1/auth/password/reset/complete
POST /v1/auth/refresh
POST /v1/auth/sign-out
GET  /v1/me
GET  /v1/workspaces
POST /v1/workspaces/:id/select
POST /v1/realtime/ticket               # current selected workspace only
```

Registration, OTP, and password-reset endpoints return generic success envelopes to avoid account enumeration. Use `429` for throttling without exposing account state. Keep request bodies bounded and validate every field. Never accept `userId`, `role`, or a workspace ID as a substitute for an authenticated identity assertion.

## Data changes

The existing schema already has users, workspaces, memberships, devices, invitations, audit events, and hashed device tokens. Add a migration for:

- `account_credentials(user_id, password_hash, password_changed_at, failed_attempts, locked_until)` with one credential row per account;
- `email_challenges(id, user_id nullable, normalized_email, purpose, code_hash, expires_at, consumed_at, attempt_count, created_at)` with indexes and cleanup/retention rules;
- optionally `mfa_factors` and hashed recovery-code records in a later increment, not needed for the first password + email verification flow;
- device/session fields to support workspace-scoped revocation and `auth_version`/credential-change invalidation, if the current token row cannot express them;
- database policies for workspace-owned tables and private realtime authorization.

Use transactions for account creation, email verification, invite acceptance, workspace creation, password reset, and membership changes. OTP verification must consume one code exactly once under concurrent requests. Keep email uniqueness case-insensitive and define one normalization function used by registration, login, invites, and database uniqueness.

## Security and privacy invariants

- Never log passwords, OTPs, invite tokens, access/refresh tokens, reset links, provider credentials, or request bodies containing them.
- Use TLS, secure secret storage, constant-time hash comparison where applicable, CSRF protection for cookie-based browser clients, and strict origin/CORS policy. If the extension stores bearer tokens, keep them in the OS credential store and never in workspace settings.
- Rate-limit by IP and normalized account identifier; cap OTP sends and verification attempts; invalidate older challenges when a new one is issued; use a short OTP lifetime (recommended 10 minutes).
- A successful password reset revokes all device sessions and outstanding OTPs. Password changes should offer the same revoke-all behavior.
- Audit registration/security events with IDs and result codes only. Audit workspace creation, invite acceptance/revocation, role changes, member removal, and device revocation.
- Do not reveal whether an email, workspace, invite, or membership exists through unauthenticated responses.
- Never upload repository source, prompts, private transcripts, or provider credentials as part of login or multiplayer presence.

## Rollout plan

1. **Decision and threat review:** confirm email/password + email OTP as the initial account mode and choose email delivery. Define account recovery, retention, supported domains, and abuse response.
2. **Credential domain and persistence:** credential/challenge ports, migration, password hashing, OTP generation/consume, generic errors, and rate limits.
3. **API and device sessions:** registration, login, verify, reset, device revocation, and workspace selection sourced only from stored memberships. Remove the test-only identity-header route from production configuration.
4. **Authorization parity:** database policies mirror the role/action matrix; negative tests cover cross-workspace reads/writes and removed-member access.
5. **Realtime join:** private channel ticket, subscribe, initial snapshot/cursor, presence expiry, reconnect, and active revocation handling.
6. **Client flow:** sign-up/sign-in, code entry, workspace picker, invite acceptance, connected/reconnecting/access-removed states, and secure token storage.
7. **Evidence:** run Postgres-backed migration and policy tests, two-account/two-workspace integration, OTP replay/expiry/rate-limit tests, refresh rotation/reuse tests, and realtime revocation tests before claiming CP2 complete.

## Acceptance scenarios

1. Alice registers, verifies email, creates a workspace, and is bound as owner on her current device.
2. Alice invites Bob as editor. Bob creates/verifies an account, previews and accepts, then selects the workspace. Bob sees the shared coordination view; Alice and Bob receive the same durable event IDs and canonical state.
3. Bob tampers with the request to claim owner, select an unrelated workspace, or subscribe to another workspace’s channel. Every attempt is denied server-side and by database policy.
4. Alice removes Bob while he is connected. Bob’s next API call is denied immediately, his device is revoked for that workspace, and his realtime socket closes within the documented bound.
5. An OTP is wrong, expired, replayed, or raced by two requests. It never creates two sessions or verifies another address; all failure responses are generic.
6. Bob refreshes twice concurrently with one refresh token. At most one rotation succeeds; replay of an already-used token cannot mint another session.
7. Two devices for Bob can select different workspaces independently; signing out or removing him from one workspace does not accidentally alter an unrelated workspace membership.

## Current implementation facts and gaps

- `apps/api/src/auth/sessions.ts` currently binds an issued session to a workspace and verifies membership, but its `signIn` service accepts user/workspace/claimed role input. The HTTP `/v1/auth/sign-in` route is guarded as a test-only identity-header fixture; production must use an identity assertion.
- `apps/api/src/server.ts` has `/v1/auth/callback`, which verifies a configured provider token, resolves the provider subject, and issues CodeHaven-owned opaque device tokens. This is the closest identity seam for first-party credentials: successful password/OTP verification should produce a trusted local user ID and then reuse device-token issuance, without trusting the client to name that ID.
- Access tokens are 15 minutes, refresh tokens 30 days, stored as SHA-256 hashes, and refresh rotation is compare-and-swap. Preserve those properties unless a threat review changes them.
- Workspace listing/selection, invite acceptance, role authorization, and membership removal already exist in some form. The handoff still identifies unproven Postgres behavior and missing database authorization parity. No realtime ticket/channel implementation is evidenced by the reviewed source.
- Therefore, this design is a proposal for the remaining CP2 identity and enforcement gap, not evidence that end-to-end multiplayer login is ready today.

## Open implementation choices

- Email delivery provider and development/test delivery strategy.
- Whether passwordless email OTP ships in the first increment or follows password login and address verification.
- Whether a device can switch workspaces in place or should create a new device-session binding; default: switch via a membership-checked endpoint, rotate tokens, and re-authorize realtime.
- Exact database policy mechanism and realtime provider, validated against the already documented managed-provider portability boundary.
