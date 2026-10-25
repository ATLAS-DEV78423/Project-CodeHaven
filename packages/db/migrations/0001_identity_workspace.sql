-- CodeHaven identity and workspace schema.
-- schema-version: 1
--
-- The application supplies UUID primary keys, so no uuid extension is required.
-- Deleting a workspace cascades to everything scoped to it.

create table users (
  id uuid primary key,
  email text not null,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index users_email_lower_key on users (lower(email));

create table devices (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  label text not null,
  platform text not null,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index devices_user_id_idx on devices (user_id);

create table workspaces (
  id uuid primary key,
  name text not null,
  owner_user_id uuid not null references users(id) on delete restrict,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index workspaces_owner_user_id_idx on workspaces (owner_user_id);

create table memberships (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'commenter', 'viewer')),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

-- The unique constraint above already indexes workspace_id as its leading column.
create index memberships_user_id_idx on memberships (user_id);
