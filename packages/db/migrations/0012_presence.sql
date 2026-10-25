-- CodeHaven presence (CP3.4b).
-- schema-version: 12
--
-- A lease, not a record. Every other table in this schema stores something that
-- happened or something that is true until somebody changes it. This one stores
-- "this person is here", which stops being true on its own.
--
-- WHY EXPIRY IS A COLUMN AND NOT A JOB
--
-- `expires_at` is compared at read time (`expires_at > now`). There is no
-- sweeper, no cron, no background deleter, and correctness does not depend on
-- one existing: a process that dies mid-session leaves a row that simply stops
-- matching the predicate. The alternative — deleting stale rows on a timer —
-- would make "no ghost members" depend on a job being alive, which is the same
-- class of failure the ghost itself is.
--
-- WHY THE TABLE CANNOT GROW WITHOUT BOUND
--
-- One row per (workspace, user, session-or-null), not one row per heartbeat.
-- A heartbeat is an UPSERT that moves `seen_at` and `expires_at` on the row that
-- is already there, so a client beating every ten seconds for a day still owns
-- exactly one row. That is what makes "no sweep" safe rather than merely
-- convenient: the table's size is bounded by people × sessions, not by time.
--
-- TWO UNIQUE KEYS, BECAUSE ONE OF THEM IS NULLABLE
--
-- A lease may be workspace-wide (no session) or scoped to a session. Postgres
-- treats NULLs as distinct in a unique constraint, so `unique (workspace_id,
-- user_id, session_id)` alone would let a user accumulate unlimited
-- workspace-wide rows. The two partial indexes below are the real keys: one for
-- each case, each inferred by the matching `on conflict` clause in the adapter.
--
-- WHAT A LEASE MAY CARRY
--
-- Identifiers: a user, a session, and a repository-relative path. No prompt, no
-- task description, no diff, no transcript. `path` gets a length check here and
-- its shape is the contract's job (`repoRelativePathSchema`) — the same division
-- migration 0010 uses for `activity_events.type`.
--
-- The session foreign key cascades: a lease scoped to a session that no longer
-- exists is not presence, it is a row with no reader. `user_id` and
-- `workspace_id` cascade for the same reason.

create table presence (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid references sessions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  path text check (path is null or char_length(path) between 1 and 1024),
  seen_at timestamptz not null,
  expires_at timestamptz not null,
  -- A lease that has already expired when it was written is not a lease.
  check (expires_at > seen_at)
);

create unique index presence_session_key on presence (workspace_id, user_id, session_id)
  where session_id is not null;

create unique index presence_workspace_key on presence (workspace_id, user_id)
  where session_id is null;

-- The read: live leases in a workspace, optionally narrowed to a session.
create index presence_live_idx on presence (workspace_id, expires_at);

alter table presence enable row level security;
alter table presence force row level security;

-- One policy for every command: a heartbeat is an upsert, so insert, update and
-- select all happen on the same row. There is no DELETE policy and no delete
-- route — a lease ends by expiring, which is the whole point.
create policy presence_workspace_isolation on presence
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
