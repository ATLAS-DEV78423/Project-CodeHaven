-- CodeHaven durable control plane (CP3 / wave D1).
-- schema-version: 10
--
-- Seven tables that turn the in-process coordination engine into something two
-- clients can share across a disconnect. Nothing here is a new concept: every
-- shape below is derived from a type that already exists in
-- `@codehaven/collaboration-domain` or `@codehaven/contracts`. The migration's
-- job is to store those shapes without inventing a second truth.
--
-- WHY EACH TABLE EXISTS
--
--   sessions              `SessionRecord` — the one bounded goal and base commit
--   session_participants  `SessionPrincipal[]` — who is in the session
--   lanes                 `LaneRecord` + the engine's lane coordination state
--   plan_steps            the ordered plan, with the optimistic `version` D3 needs
--   step_dependencies     the edges between plan steps
--   activity_events       the durable ordered log the engine replays from
--   outbox_events         the durable-first fan-out queue (seam 3)
--
-- TWO SEQUENCES, NOT ONE — the decision this migration had to make.
--
-- The plan's D4 says "sequence per workspace". The engine says otherwise:
-- `engine.ts` stamps `sequence: events.length + 1` on an event log scoped to
-- ONE session, and `applyEvents` throws `event-sequence-not-monotonic` for any
-- event whose sequence is not exactly the next one in that session's log.
--
-- Both numbers are real and neither can be derived from the other:
--
--   workspace_sequence   gapless per workspace; what a reconnecting client
--                        cursors over. "Everything that happened here since
--                        cursor N", across every session.
--   session_sequence     gapless per session; the engine's own number. A
--                        replay into the engine is only valid if this is
--                        preserved exactly.
--
-- Storing one number would force one of the two contracts to be redefined:
-- a per-workspace number cannot replay into a per-session engine (the second
-- session's first event would be N+1, not 1), and a per-session number cannot
-- answer "what did I miss in this workspace" without a join and a sort. So the
-- table carries both, and the invariant is asserted on each separately.
--
-- `session_sequence` is null exactly when the row is not a coordination event
-- (a membership change, say), which the paired check enforces. It is never
-- zero: the engine's first event is 1.
--
-- This reverses D4's "sequence per workspace" wording rather than the engine's
-- behaviour. The reasoning, the alternatives and the condition that would
-- invalidate it are in `docs/adr/ADR-0004-two-sequences-in-the-activity-log.md`.
--
-- WHICH ENUMS GET A CHECK CONSTRAINT, AND WHICH DO NOT
--
-- A check constraint is a SECOND declaration of a closed set. It earns its
-- place only when a value outside the set silently breaks a `switch`: the
-- state machines below are branched on by the projection, so an unknown state
-- would project as "none of the cases". Those get checks.
--
--   sessions.state, lanes.agent_status, lanes.coordination_state,
--   plan_steps.state, outbox_events.status
--
-- `activity_events.type` and `lanes.provider_id` deliberately get NO check.
-- Their authority is `coordinationEventTypeSchema` and `providerIdSchema` in
-- `@codehaven/contracts`, and both sets GROW: the event union already gained
-- four memory event types, and CP5 adds providers. A check here would mean a
-- migration every time a contract gains a variant — a second list to keep in
-- sync that would eventually be wrong in exactly the direction nobody tests.
-- The route validates against the contract before the insert; that is the
-- gate.
--
-- ROW LEVEL SECURITY
--
-- All seven are workspace-scoped, so all seven take the ordinary tenant
-- boundary from 0005 with 0008's null-safe cast — no pre-membership exemption
-- is needed and none is added. `activity_events` is append-only in intent, so
-- it gets one policy per permitted command, exactly as `audit_events` does:
-- with no UPDATE and no DELETE policy those commands affect zero rows, and an
-- event log that can be rewritten is not a log. `outbox_events` is the one
-- table here that legitimately mutates (a row is claimed, retried, and marked
-- delivered), so it takes `for all`.

create table sessions (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  goal text not null check (char_length(goal) between 1 and 500),
  base_commit text not null check (base_commit ~ '^[0-9a-f]{40}$' or base_commit ~ '^[0-9a-f]{64}$'),
  state text not null default 'open' check (state in ('open', 'closed')),
  created_by uuid not null references users(id) on delete cascade,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'closed') = (closed_at is not null))
);

create index sessions_workspace_id_idx on sessions (workspace_id);

create table session_participants (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  joined_as_role text not null check (joined_as_role in ('owner', 'editor', 'commenter', 'viewer')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  unique (session_id, user_id)
);

-- The unique constraint above already indexes session_id as its leading column.
create index session_participants_user_id_idx on session_participants (user_id);

-- `joined_as_role` is named for what it is: a record of the role the person
-- held when they joined, NOT the current authority. `authorize()` reads
-- `memberships` on every request, so a promotion or a revocation takes effect
-- immediately without touching this row. The column exists because "who was in
-- this session, and as what" is a fact about the session, not about the
-- membership, which may since have changed or been removed.
--
-- Unlike `memberships`, this table MAY carry 'owner'. Migration 0001 forbids an
-- owner-role membership because `workspaces.owner_user_id` is the single owner
-- and a second owner row would contradict it. A participant row claims nothing:
-- it records that the workspace's owner was in the session.

create table lanes (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  actor_id uuid not null references users(id) on delete cascade,
  provider_id text not null,
  capabilities jsonb not null,
  agent_status text not null default 'idle' check (agent_status in ('idle', 'working', 'waiting', 'interrupted')),
  coordination_state text not null default 'active' check (coordination_state in ('active', 'waiting', 'paused', 'released', 'completed')),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  updated_at timestamptz not null default now()
);

create index lanes_session_id_idx on lanes (session_id);
create index lanes_actor_id_idx on lanes (actor_id);

-- Two state columns because there are two authorities, and they are not
-- allowed to overwrite each other:
--
--   agent_status        `lanes.ts` — the registry that answers "who is in the
--                       session". It reports what the agent process is doing.
--   coordination_state  `engine.ts` — the sole owner of lane coordination
--                       state. It answers what the coordination record says
--                       this lane may do.
--
-- Collapsing them into one column is the seam violation the domain's tests
-- exist to prevent: a status heartbeat from the bridge would then be able to
-- move a lane out of `paused` and silently release another lane's claim.

create table plan_steps (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  lane_id uuid references lanes(id) on delete set null,
  ordinal integer not null check (ordinal >= 0),
  title text not null check (char_length(title) between 1 and 500),
  state text not null default 'pending' check (state in ('pending', 'in_progress', 'done', 'blocked', 'abandoned')),
  version integer not null default 1 check (version > 0),
  created_by uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ordering, not uniqueness: `(ordinal, id)` is a total order, so a reorder is a
-- set of ordinary updates rather than a renumber dance that a unique ordinal
-- would force through a deferred constraint or a two-pass rewrite. Two steps
-- may share an ordinal and still order deterministically.
create index plan_steps_session_order_idx on plan_steps (session_id, ordinal, id);

-- `version` is the optimistic-concurrency token D3 requires. The write is
-- `update plan_steps set ..., version = version + 1 where id = $1 and
-- version = $2`; zero rows affected means someone else wrote first, which is
-- reported as a conflict instead of being resolved by last-write-wins. The
-- default of 1 makes an insert and a first update indistinguishable in shape,
-- so a caller that forgets to send a version on create still gets a valid one.

create table step_dependencies (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  step_id uuid not null references plan_steps(id) on delete cascade,
  depends_on_step_id uuid not null references plan_steps(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (step_id, depends_on_step_id),
  check (step_id <> depends_on_step_id)
);

create index step_dependencies_depends_on_idx on step_dependencies (depends_on_step_id);

-- A self-dependency is refused here; a CYCLE is not. Detecting one needs a
-- recursive walk of the graph, and a trigger that walks it would have to read
-- `plan_steps` — a policed table — from inside a write to another policed
-- table, which is the same recursion trap 0005 records for `workspaces`. Cycle
-- rejection is D3's job, at the point where the whole proposed edge set is
-- visible; this table only guarantees the shape of one edge.

create table activity_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid references sessions(id) on delete cascade,
  lane_id uuid references lanes(id) on delete set null,
  actor_id uuid not null references users(id) on delete cascade,
  type text not null,
  schema_version integer not null check (schema_version >= 1),
  workspace_sequence bigint not null check (workspace_sequence > 0),
  session_sequence bigint check (session_sequence > 0),
  payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (workspace_id, workspace_sequence),
  check ((session_id is null) = (session_sequence is null))
);

-- The engine's number is unique per session, and the partial predicate keeps
-- the workspace-level rows (no session) out of it. Without the `where` clause a
-- second session-less row would collide on `(null, null)` — which Postgres does
-- not do, since nulls are distinct — so the predicate is about intent rather
-- than necessity: only session events participate in the engine's sequence.
create unique index activity_events_session_sequence_key on activity_events (session_id, session_sequence) where session_sequence is not null;

create index activity_events_workspace_recorded_idx on activity_events (workspace_id, recorded_at);

-- `id` is the event id from the contract, so idempotency is the primary key:
-- a retried delivery of the same event is a duplicate-key error the ingestor
-- turns into "already applied", not a second row.
--
-- `occurred_at` is the producer's clock and `recorded_at` the durable insert.
-- They are both kept because the difference between them is the only evidence
-- that a delivery was delayed rather than that the producer was slow, and a
-- cursor that reports a gap needs to say which.
--
-- `payload` is the coordination event's payload verbatim. It is NOT shredded
-- into columns: the payload schema is a discriminated union whose variants
-- gain fields (the memory variants did), and a column per field would make
-- every contract change a migration.

create table outbox_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  event_id uuid not null references activity_events(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'abandoned')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  delivered_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  unique (event_id),
  check ((status = 'delivered') = (delivered_at is not null))
);

create index outbox_events_pending_idx on outbox_events (workspace_id, available_at) where status = 'pending';

-- One outbox row per event, enforced by the unique constraint rather than by
-- the writer remembering: a transaction that appends an event and enqueues it
-- twice fails on the second insert, so a client can never receive the same
-- event from two queue rows.
--
-- `available_at` is what makes a retry a schedule rather than a spin: a failed
-- attempt moves it forward by the backoff `retryDelayMs` computes, and the
-- poller only sees rows whose time has come. `last_error_code` is a code, not a
-- message — the log rule (IDs, counts, codes, error classes) applies to the
-- queue as much as to the log.

alter table sessions enable row level security;
alter table sessions force row level security;

create policy sessions_workspace_isolation on sessions
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table session_participants enable row level security;
alter table session_participants force row level security;

create policy session_participants_workspace_isolation on session_participants
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table lanes enable row level security;
alter table lanes force row level security;

create policy lanes_workspace_isolation on lanes
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table plan_steps enable row level security;
alter table plan_steps force row level security;

create policy plan_steps_workspace_isolation on plan_steps
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table step_dependencies enable row level security;
alter table step_dependencies force row level security;

create policy step_dependencies_workspace_isolation on step_dependencies
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table activity_events enable row level security;
alter table activity_events force row level security;

create policy activity_events_workspace_read on activity_events
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy activity_events_workspace_append on activity_events
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

alter table outbox_events enable row level security;
alter table outbox_events force row level security;

create policy outbox_events_workspace_isolation on outbox_events
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
