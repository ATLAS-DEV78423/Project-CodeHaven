-- CodeHaven comments (CP3.4a).
-- schema-version: 11
--
-- One table, because a comment is one thing: a body, an author, and a record of
-- what it was about. Everything else about it is derived or denied.
--
-- WHY THE ANCHOR COLUMNS CARRY NO FOREIGN KEY
--
-- Deliberate, and the only interesting decision in this file.
--
-- A comment exists to be a record of what somebody said about something at a
-- moment. Both foreign-key behaviours destroy that record:
--
--   on delete cascade   deletes the comment along with the thing it described —
--                       so the review of a deleted step vanishes, and nobody can
--                       tell whether the step was reviewed at all.
--   on delete set null  leaves a comment that claims to be about nothing, which
--                       is worse than either: it renders as a remark with no
--                       subject and no way to recover what it was.
--
-- So the anchor is a plain pair of columns, and a target that is gone is
-- reported as `orphaned` by the service rather than erased by the store. The
-- comment outlives the thing it was about, which is what a record is for.
--
-- `session_id` and `workspace_id` DO carry foreign keys with cascade, because a
-- comment is scoped to a session: a comment whose session no longer exists is
-- not a record of anything, it is an orphan row with no reader.
--
-- WHY `anchor_step_version` AND `anchor_commit` EXIST
--
-- They are the version the author was looking at. Without them, "this step is
-- wrong" would read as a claim about whatever the step says now, and "this file
-- is wrong" as a claim about the current commit. With them, the service can
-- answer `anchored` / `outdated` / `orphaned` on read — and `outdated` is the
-- honest answer that lets a reviewer read an old comment without believing it
-- applies to the code in front of them.
--
-- The state is NOT a column. A stored state is wrong the moment the target
-- moves, and moving is exactly what a comment must survive.
--
-- THE PER-KIND CHECK
--
-- `anchor_kind` is a closed set the projection branches on, so it gets a check —
-- the same rule migration 0010 applies to its state machines. Each kind must
-- carry exactly its own target columns and none of the others: a plan-step
-- anchor with a commit, or an activity anchor with a path, is a client that has
-- misunderstood the shape, and storing it would produce an anchor whose state
-- can never be computed correctly.

create table comments (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  session_id uuid not null references sessions(id) on delete cascade,

  anchor_kind text not null check (anchor_kind in ('plan_step', 'activity', 'path')),
  anchor_step_id uuid,
  anchor_step_version integer,
  anchor_event_id uuid,
  anchor_path text,
  anchor_commit text,

  body text not null check (char_length(body) between 1 and 4000),

  created_by uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references users(id) on delete set null,

  check (
    (
      anchor_kind = 'plan_step'
      and anchor_step_id is not null
      and anchor_step_version is not null
      and anchor_step_version > 0
      and anchor_event_id is null
      and anchor_path is null
      and anchor_commit is null
    )
    or (
      anchor_kind = 'activity'
      and anchor_event_id is not null
      and anchor_step_id is null
      and anchor_step_version is null
      and anchor_path is null
      and anchor_commit is null
    )
    or (
      anchor_kind = 'path'
      and anchor_path is not null
      and anchor_commit is not null
      and anchor_step_id is null
      and anchor_step_version is null
      and anchor_event_id is null
    )
  ),

  -- A resolution is a person and a moment, or neither. Half of one is a row
  -- whose "resolved" state depends on which column a reader happens to check.
  check ((resolved_at is null) = (resolved_by is null))
);

-- The list a reviewer reads: one session's comments, oldest first.
create index comments_session_idx on comments (session_id, created_at, id);

-- "What has been said about this step", which is the only filtered read there is.
create index comments_step_idx on comments (session_id, anchor_step_id)
  where anchor_step_id is not null;

alter table comments enable row level security;
alter table comments force row level security;

-- Comments mutate (a resolution is an update), so this is `for all` rather than
-- the append-only pair `activity_events` carries. There is no DELETE policy and
-- no delete route: a comment is retired by resolving it, the same way a plan
-- step is retired by abandoning it rather than by erasing what was intended.
create policy comments_workspace_isolation on comments
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);
