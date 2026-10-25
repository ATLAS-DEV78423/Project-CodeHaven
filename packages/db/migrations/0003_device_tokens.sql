-- CodeHaven device sessions: the token pair, its workspace scope, and its role.
-- schema-version: 3
--
-- Migration 0001 modelled `devices` as a device *registry*: user-scoped, with a
-- label and a platform, and no credentials. CP2.2 needs a device *session* --
-- bound to one workspace, carrying that workspace's role and a hashed
-- access/refresh pair. The registry shape cannot express per-workspace
-- revocation, so this migration brings the table to the session shape.
--
-- `label` and `platform` become nullable because the authentication slice does
-- not collect them; a later device-registration task can backfill both.
--
-- 0003 assumes no device rows exist. The API has never written to this table --
-- there was no Postgres adapter before it -- and the roadmap forbids production
-- data before retention and deletion behaviour are defined.

alter table devices
  add column workspace_id uuid not null references workspaces(id) on delete cascade,
  add column role text not null check (role in ('owner', 'editor', 'commenter', 'viewer')),
  add column access_token_hash text not null,
  add column refresh_hash text not null,
  add column access_expires_at timestamptz not null,
  add column refresh_expires_at timestamptz not null;

alter table devices
  alter column label drop not null,
  alter column platform drop not null;

-- `refresh_hash` must be unique: the API's rotateDevice is a compare-and-swap
-- on the presented refresh hash, and two rows sharing one would let a single
-- refresh token mint two valid credential pairs.
create unique index if not exists devices_refresh_hash_key on devices (refresh_hash);
create unique index if not exists devices_access_token_hash_key on devices (access_token_hash);
create index if not exists devices_workspace_id_idx on devices (workspace_id);
create index if not exists devices_user_id_idx on devices (user_id);
