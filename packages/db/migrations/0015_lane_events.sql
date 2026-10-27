-- CodeHaven durable lane events (E8.2 / ADR-0009).
-- schema-version: 15
--
-- One append-only log per lane. `activity_events` is the coordination log the
-- engine replays; this is the agent-event log a lane replays to reconstruct what
-- a provider run reported. They are separate tables because they have separate
-- producers, separate cursors and separate authorization: an agent event is
-- written by the lane's own actor at provider speed, while a coordination event
-- is written by the engine and carries the engine's sequence.
--
-- FOUR INVARIANTS ARE STRUCTURAL, NOT ADVICE
--
--   unique (lane_id, lane_sequence)  a lane cursor is never renumbered or reused
--   unique (lane_id, event_id)       a retried delivery is a duplicate, not a row
--   unique (run_id, run_sequence)    a run's events are contiguous and ordered
--   check (… >= 1)                   neither sequence starts at zero
--
-- They are restated here because a service check only binds the callers that run
-- it. The store has to refuse a gap or a repeat even if a later caller forgets.
--
-- Append-only: there is no `updated_at` and no update or delete policy. A stored
-- fact is a fact; a correction is a new event. The lane owns the row's lifetime
-- (`on delete cascade`), so releasing a lane cannot orphan its history.
--
-- The closed `type` and `agent_state` sets are checked because the projection
-- branches on them: an unknown value would project as "none of the cases".
-- `detail` is the shared 500-character status line and nothing longer; it is not
-- a transcript column and the contract refuses transcripts before they arrive.

create table lane_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  lane_id uuid not null references lanes(id) on delete cascade,
  event_id uuid not null,
  run_id uuid not null,
  run_sequence integer not null check (run_sequence >= 1),
  lane_sequence integer not null check (lane_sequence >= 1),
  type text not null check (type in ('session_started', 'status_changed', 'progress_summary', 'approval_waiting', 'files_changed', 'session_finished', 'session_error')),
  agent_state text not null check (agent_state in ('queued', 'running', 'waiting-approval', 'blocked', 'completed', 'failed', 'cancelled')),
  detail text,
  changed_paths jsonb not null default '[]'::jsonb,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  unique (lane_id, lane_sequence),
  unique (lane_id, event_id),
  unique (run_id, run_sequence),
  check (detail is null or char_length(detail) <= 500),
  check (jsonb_array_length(changed_paths) <= 200)
);

-- The replay read is always "this lane, after this cursor", which the unique
-- `(lane_id, lane_sequence)` constraint already serves; the same index answers
-- the append's `max(lane_sequence)` lookup. No further index is added until a
-- query needs one.

alter table lane_events enable row level security;
alter table lane_events force row level security;

-- Read and append only. The absence of an update or delete policy is the
-- append-only property: under forced RLS a command with no policy is denied.
create policy lane_events_workspace_read on lane_events
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy lane_events_workspace_append on lane_events
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
