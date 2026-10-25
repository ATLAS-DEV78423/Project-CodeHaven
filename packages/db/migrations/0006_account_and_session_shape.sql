-- CodeHaven account and device-session shape for the Postgres adapters.
-- schema-version: 6
--
-- Two places where the schema could not store what the API's ports already
-- describe, plus one constraint that contradicted a port's documented
-- behaviour. None of them was reachable before, because no adapter wrote these
-- rows; the first real sign-up would have failed on all three.
--
-- 1. `users` had no email-verification timestamp. `markEmailVerified` is one
--    `update ... set email_verified_at = $2`, and sign-in refuses an unverified
--    account with the same generic failure as a wrong password, so the column
--    is load-bearing rather than informational.
--
-- 2. `users.display_name` was `not null`, but `StoredAccount.displayName` is
--    optional — registration may omit it. A required column would turn an
--    optional profile field into a required one at the store.
--
-- 3. `devices.workspace_id` and `devices.role` stop being `not null`.
--    Migration 0003 made them required when it turned the device registry into
--    a device session, but `TokenPort.issue` deliberately supports a
--    USER-scoped device — `workspaceId` and `role` absent — because creating a
--    workspace requires a session, so a device that had to name a workspace at
--    birth could never bootstrap one. `saveDevice` would have raised 23502 on
--    the first such session. The pair stays all-or-nothing in the API:
--    `authorize` denies a device whose workspace id is absent, so a half-bound
--    session fails closed.
--
-- Why this migration does NOT add a `normalized_email` column.
--
-- `AccountPort.findByNormalizedEmail` needs an indexed equality lookup on the
-- normalized address, and 0001 already created exactly that index:
--
--   create unique index users_email_lower_key on users (lower(email));
--
-- `normalizeEmail` is `trim().toLowerCase()`, the service applies it before
-- every call, and `createAccount` stores that form in `email`. So
-- `where lower(email) = $1` is an index scan on an index that already exists,
-- and it enforces case-insensitive uniqueness on the way in. A second column
-- holding the same string would be one more thing to keep in sync for no
-- additional guarantee.

alter table users add column email_verified_at timestamptz;

alter table users alter column display_name drop not null;

alter table devices alter column workspace_id drop not null;

alter table devices alter column role drop not null;
