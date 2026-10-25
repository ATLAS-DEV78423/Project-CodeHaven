-- CodeHaven account credentials and email challenges.
-- schema-version: 4
--
-- These two tables are ACCOUNT-scoped, not workspace-scoped: a person has one
-- identity and one credential, and belongs to several workspaces through
-- memberships. That is why they carry no workspace_id.
--
-- `account_credentials.password_hash` is an Argon2id digest produced by a
-- maintained implementation with a per-password salt. The plaintext password
-- exists only inside the hasher.
--
-- `email_challenges.code_hash` is a KEYED hash (HMAC over the code with a server
-- secret), not a plain digest. A six-digit code has only 10^6 possibilities, so
-- an unkeyed hash would be reversible by brute force from a leaked table alone.
-- The key never reaches the database.

create table account_credentials (
  id uuid primary key,
  user_id uuid not null unique references users(id) on delete cascade,
  password_hash text not null,
  password_changed_at timestamptz not null default now(),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table email_challenges (
  id uuid primary key,
  user_id uuid references users(id) on delete cascade,
  normalized_email text not null,
  purpose text not null check (
    purpose in ('email_verification', 'password_reset', 'step_up', 'login')
  ),
  code_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  created_at timestamptz not null default now()
);

-- The lookup an OTP verification performs: one address, one purpose, the live
-- challenge. Indexed so "invalidate older challenges" is a cheap delete.
create index email_challenges_email_purpose_idx on email_challenges (normalized_email, purpose);
create index email_challenges_expires_at_idx on email_challenges (expires_at);
