-- CodeHaven repository links, invitations, and audit events.
-- schema-version: 2
--
-- Repository links hold remote identity metadata only: no source, no credentials.
-- Invitations hold a token hash only, never the raw token.
-- Audit events are append-only in intent: they carry no updated_at.

create table repository_links (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  remote_url text not null,
  default_branch text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, remote_url, default_branch)
);

create table invitations (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_by uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  role text not null check (role in ('owner', 'editor', 'commenter', 'viewer')),
  expires_at timestamptz not null,
  max_uses integer not null default 1 check (max_uses > 0),
  use_count integer not null default 0 check (use_count >= 0),
  revoked_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (use_count <= max_uses)
);

create index invitations_workspace_id_idx on invitations (workspace_id);
create index invitations_created_by_idx on invitations (created_by);

create table audit_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  actor_user_id uuid references users(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_events_workspace_created_at_idx on audit_events (workspace_id, created_at);
create index audit_events_actor_user_id_idx on audit_events (actor_user_id);
