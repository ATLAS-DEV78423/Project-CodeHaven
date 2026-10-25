-- CodeHaven memory persistence (Fabric T7, wave E1).
-- schema-version: 13
--
-- Three tables, and one of them is the source of truth.
--
--   memory_events   the durable, ordered, per-workspace log — the record
--   memory_items    the projection of that log, materialised
--   memory_anchors  the queryable half of an item's evidence
--
-- WHY THERE ARE THREE AND NOT ONE
--
-- The fabric was built as a pure event-sourced projection: `createMemoryProjection`
-- in `@codehaven/memory-core` applies events and derives items, claims, entities,
-- edges and conflicts. Persistence could have stored only the events and replayed
-- on every read, and that would have been correct and simple — but freshness and
-- review queries ask "which items mention this path" and "what is proposed in this
-- workspace", and replaying a workspace's whole log to answer either is work the
-- database can do better.
--
-- So items and anchors are a CACHE of the projection, never a second source of
-- truth. The rule that keeps them honest is in the adapter, not here: every append
-- rebuilds them from the log inside the same transaction, by replaying through the
-- domain's own projection. There is exactly one implementation of the projection,
-- and a cache that disagrees with it cannot be produced by this code — not because
-- the two are tested to agree, but because the second one does not exist.
--
-- WHY `sequence` IS PER WORKSPACE AND ASSIGNED HERE
--
-- The projection refuses a gap (`sequence_gap`) and a repeat (`out_of_order`), so
-- the log's ordering is load-bearing rather than cosmetic. A producer that
-- computed its own sequence would be racing every other producer; the adapter
-- assigns `max(sequence) + 1` under the workspace's advisory lock and hands the
-- event to the projection with that number already on it. One writer per workspace
-- at a time, and the number the domain validates is the number the store assigned.
--
-- WHY `type` AND `schema_version` CARRY NO CHECK
--
-- Same rule as `activity_events.type` in 0010: `memoryEventTypeSchema` in
-- `@codehaven/contracts` is the authority, and it grows — the union already
-- carries twelve event types. A check here would be a second list to keep in step,
-- and the migration that forgot to update it would refuse a legal event. The
-- closed sets below (scope, status, anchor kind) get checks because a `switch`
-- branches on them and an unknown value would project as "none of the cases".
--
-- WHY THE SCOPE CHECK IS TWO VALUES AND NOT FIVE
--
-- `memoryScopeSchema` has five scopes. Only two may appear in a workspace log:
-- a private scope would publish one member's memory to every member who replays
-- the log, and the projection refuses it (`private_scope`). The table says the
-- same thing in SQL, so a row that claims to be private cannot exist even if the
-- application stops checking. `portable_user` is in that set — it names a copy
-- that follows its user between workspaces, not a shared one.
--
-- WHY `actor_id` HAS NO FOREIGN KEY
--
-- An actor may be a user, an agent, an agent instance or the platform itself.
-- Three of those four are not rows in `users`, and a column that can only hold a
-- user id would force every agent proposal to be re-attributed to a human. The
-- identity of an agent is the lane that ran it, and the payload's `actor` object
-- carries it.
--
-- WHY AN ANCHOR IS A ROW AND NOT A JSONB ARRAY ON THE ITEM
--
-- The freshness resolver asks, for a path and a content hash, which memories are
-- anchored to it. That question is a scan over every item's JSON if anchors live
-- inside the item, and an index lookup if they live in a table. The full anchor
-- record is still stored as `jsonb` — the columns beside it are the query keys,
-- written from the same value, so nothing in the record is lost to a column that
-- did not exist yet.

create table memory_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  -- A session-scoped memory outlives nothing: if the session row goes, the
  -- events that were scoped to it go with it. Sessions are closed, not deleted,
  -- so this is a boundary rather than an everyday path.
  session_id uuid references sessions(id) on delete cascade,
  sequence integer not null check (sequence >= 1),
  type text not null,
  schema_version integer not null,
  actor_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  payload jsonb not null,
  -- The log's ordering, per workspace. Two events cannot share a slot.
  unique (workspace_id, sequence)
);

create index memory_events_workspace_recorded_idx on memory_events (workspace_id, recorded_at);

create table memory_items (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid references sessions(id) on delete cascade,
  scope text not null check (scope in ('workspace_shared', 'session_shared')),
  kind text not null check (
    kind in ('fact', 'decision', 'constraint', 'preference', 'handoff', 'lesson', 'episode')
  ),
  statement text not null check (char_length(statement) between 1 and 2000),
  status text not null check (
    status in (
      'proposed',
      'approved',
      'possibly_stale',
      'stale',
      'refreshed',
      'superseded',
      'rejected',
      'archived'
    )
  ),
  confidence double precision not null check (confidence >= 0 and confidence <= 1),
  -- The actor objects are stored whole: `ownerUserId`, `laneId` and `providerId`
  -- are how approval authority and lane attribution are recovered, and splitting
  -- them into columns would make the shape drift from the contract's.
  author jsonb not null,
  proposed_by jsonb,
  source_refs jsonb not null default '[]'::jsonb,
  -- No foreign key, deliberately. A memory that supersedes another may arrive
  -- before or after it in the log, and a self-reference would make the insert
  -- order of two legal events matter. The projection is what enforces the
  -- relationship; the store records what it was told.
  supersedes_memory_id uuid,
  conflict_set_id uuid,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  -- A memory that was updated before it was created is two contradictory facts.
  check (updated_at >= created_at)
);

create index memory_items_workspace_status_idx on memory_items (workspace_id, status);
create index memory_items_session_idx on memory_items (workspace_id, session_id);

create table memory_anchors (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  memory_id uuid not null references memory_items(id) on delete cascade,
  ordinal integer not null check (ordinal >= 0),
  kind text not null check (kind in ('file', 'symbol', 'commit', 'test', 'session')),
  -- The query keys: the freshness resolver looks memories up by path and by hash.
  path text,
  content_hash text,
  -- The whole anchor record, exactly as the contract validated it.
  anchor jsonb not null,
  -- A file or symbol anchor is a place in the repository and has a path and a
  -- hash; the other three are not, and cannot carry one. The biconditional is
  -- the same shape 0010 uses for `sessions.state` and `closed_at`.
  check (
    (kind in ('file', 'symbol')) = (path is not null)
    and (kind in ('file', 'symbol')) = (content_hash is not null)
  ),
  unique (memory_id, ordinal)
);

create index memory_anchors_path_idx on memory_anchors (workspace_id, path);
create index memory_anchors_hash_idx on memory_anchors (workspace_id, content_hash);

alter table memory_events enable row level security;
alter table memory_events force row level security;
alter table memory_items enable row level security;
alter table memory_items force row level security;
alter table memory_anchors enable row level security;
alter table memory_anchors force row level security;

-- The log is append-only, so it gets one policy per command it permits and none
-- for the commands it does not. There is no update policy and no delete policy:
-- a rewritten log is not a log, and the absence of the policy is what enforces
-- it rather than a convention somebody has to remember.
create policy memory_events_workspace_read on memory_events
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy memory_events_workspace_append on memory_events
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- The projection is mutable by design: an append rebuilds it. One policy for
-- every command, because the rebuild deletes and reinserts inside one
-- transaction and a per-command split would describe a distinction the code does
-- not make.
create policy memory_items_workspace_isolation on memory_items
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy memory_anchors_workspace_isolation on memory_anchors
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
