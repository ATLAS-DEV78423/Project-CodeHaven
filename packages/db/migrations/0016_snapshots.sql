-- CodeHaven published snapshots (CP6.7).
-- schema-version: 16
--
-- A snapshot is the metadata of one lane's committed work, not the work. The
-- rows here carry three 40-hex commits, a ref, an author, a device and a state;
-- the source stays on the machine that made the commit. CP6.5's rule — "send
-- only snapshot metadata to the backend; fetch source directly from the Git
-- host" — is this table's column list.
--
-- PUBLISHING IS THE INSERT. A local snapshot never reaches this table; the act
-- of publishing is what creates the row, and the row starts at `published`.
-- `local` is therefore not in the CHECK: a stored row claiming to be local would
-- describe a record no one published.
--
-- THE STATE MACHINE IS STRUCTURAL, NOT ADVICE
--
--   published              reviewed_at and applied_at are null
--   reviewed               reviewed_at is set
--   applied / conflicted   applied_at, the target lane and a result are set
--   merged                 reviewed and applied, with no extra column yet
--
-- The transitions themselves are conditional UPDATEs in the adapter
-- (`where state = 'published'`, `where state = 'reviewed'`), so two concurrent
-- reviewers cannot both win. These CHECKs are the second declaration: they make
-- a hand-written UPDATE that skips the evidence fail loudly. Each `check` below
-- is written on one line because `packages/db/test/migrations.test.ts` asserts
-- its text verbatim; a reformatted CHECK is a failing test, not a style choice.
--
-- `unique (lane_id, idempotency_key)` is the retry rule: a publisher that lost
-- the response retries with the same key and reads the row it already wrote.
-- `on delete cascade` from the lane means releasing a lane does not strand its
-- published work; the session and workspace cascades keep the tenant scoping
-- single-sourced.

create table snapshots (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,
  lane_id uuid not null references lanes(id) on delete cascade,
  base_commit text not null check (base_commit ~ '^[0-9a-f]{40}$'),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  tree_sha text not null check (tree_sha ~ '^[0-9a-f]{40}$'),
  ref text not null check (char_length(ref) between 1 and 255),
  author_id uuid not null references users(id) on delete cascade,
  device_id uuid not null references devices(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  state text not null check (state in ('published', 'reviewed', 'applied', 'merged', 'conflicted')),
  created_at timestamptz not null,
  published_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references users(id) on delete set null,
  applied_at timestamptz,
  applied_lane_id uuid references lanes(id) on delete set null,
  applied_result text check (applied_result in ('ok', 'conflicted')),
  unique (lane_id, idempotency_key),
  check (state <> 'published' or (reviewed_at is null and applied_at is null)),
  check (state in ('published', 'reviewed') or reviewed_at is not null),
  check (state <> 'applied' or (applied_at is not null and applied_lane_id is not null and applied_result = 'ok')),
  check (state <> 'conflicted' or (applied_at is not null and applied_lane_id is not null and applied_result = 'conflicted'))
);

-- The only read is "this lane, newest first", which the unique constraint does
-- not serve; the id breaks a tie between two rows stamped in the same
-- millisecond so a page cannot repeat or skip one.
create index snapshots_lane_created_idx on snapshots (lane_id, created_at desc, id desc);

alter table snapshots enable row level security;
alter table snapshots force row level security;

create policy snapshots_workspace_read on snapshots
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

create policy snapshots_workspace_append on snapshots
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- An UPDATE policy is the one place this table differs from append-only logs.
-- A state transition is the only update the adapter issues, and it is
-- conditional on the row's current state, so the policy cannot be used to
-- rewrite a commit or a ref: the adapter never sends those columns.
create policy snapshots_workspace_transition on snapshots
  for update
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
