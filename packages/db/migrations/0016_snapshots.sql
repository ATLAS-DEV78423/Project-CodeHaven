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
--   published              reviewed_at, applied_at, applied_lane_id and applied_result are null
--   reviewed               reviewed_at is set
--   applied / conflicted   applied_at, the target lane and a result are set
--   merged                 reviewed, applied to a target lane, applied_result = 'ok'
--
-- The transitions themselves are conditional UPDATEs in the adapter
-- (`where state = 'published'`, `where state = 'reviewed'`), so two concurrent
-- reviewers cannot both win. These CHECKs are the second declaration: they make
-- a hand-written UPDATE that skips the evidence fail loudly. Each `check` below
-- is written on one line because `packages/db/test/migrations.test.ts` asserts
-- its text verbatim; a reformatted CHECK is a failing test, not a style choice.
--
-- Each predicate names `applied_result` twice — `applied_result is not null and
-- applied_result = 'ok'` — deliberately. A CHECK passes when it evaluates to
-- NULL, so a bare `applied_result = 'ok'` would accept an applied row whose
-- result is NULL. The same reason is why `merged` requires `applied_lane_id`:
-- an applied state without a target lane is the evidence gap this table exists
-- to refuse.
--
-- `unique (lane_id, idempotency_key)` is the retry rule: a publisher that lost
-- the response retries with the same key and reads the row it already wrote.
-- `on delete cascade` from the lane means releasing a lane does not strand its
-- published work; the session and workspace cascades keep the tenant scoping
-- single-sourced.
--
-- `applied_lane_id` is the one reference that does not cascade: evidence of
-- where a snapshot was applied must outlive the lane row, so a lane named in an
-- applied or conflicted record cannot be hard-deleted. It is `no action`, not
-- `restrict`, on purpose: both refuse the delete, but `no action` is checked at
-- the end of the statement rather than immediately, so a future workspace or
-- session teardown that cascades a lane and its snapshots together is judged on
-- the statement's finished state rather than an intermediate one. The reference
-- is refused at statement end. Lanes are soft-left (`left_at`) in this product,
-- so this refuses only a hard delete that has no product path.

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
  applied_lane_id uuid references lanes(id) on delete no action,
  applied_result text check (applied_result in ('ok', 'conflicted')),
  unique (lane_id, idempotency_key),
  check (state <> 'published' or (reviewed_at is null and applied_at is null and applied_lane_id is null and applied_result is null)),
  check (state <> 'reviewed' or reviewed_at is not null),
  check (state in ('published', 'reviewed') or reviewed_at is not null),
  check (state <> 'applied' or (applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'ok')),
  check (state <> 'conflicted' or (applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'conflicted')),
  check (state <> 'merged' or (applied_at is not null and applied_lane_id is not null and applied_result is not null and applied_result = 'ok'))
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
-- RLS is row-scoped, not column-scoped: this policy confines an UPDATE to a row
-- in the caller's workspace. It does not restrict which columns change. The
-- discipline that keeps commits and refs immutable is the adapter's conditional
-- UPDATE — it sets only `state` and that state's evidence columns, and matches
-- `where state = …` — not this policy.
create policy snapshots_workspace_transition on snapshots
  for update
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
