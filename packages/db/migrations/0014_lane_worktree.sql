-- CodeHaven lane worktree metadata (CP6.2).
-- schema-version: 14
--
-- The bridge owns the local worktree and its absolute path. The API stores only
-- the bounded metadata that another client may safely render or reconcile.

alter table lanes
  add column worktree_label text,
  add column worktree_branch text,
  add column worktree_base_commit text,
  add column worktree_state text;

alter table lanes
  add constraint lanes_worktree_metadata_complete check (
    (worktree_label is null and worktree_branch is null and worktree_base_commit is null and worktree_state is null)
    or
    (worktree_label is not null and worktree_branch is not null and worktree_base_commit is not null and worktree_state is not null)
  ),
  add constraint lanes_worktree_label_shape check (
    worktree_label is null or worktree_label ~ '^[a-z][a-z0-9-]*$'
  ),
  add constraint lanes_worktree_branch_shape check (
    worktree_branch is null or worktree_branch ~ '^codehaven/[a-z0-9-]+/[a-z0-9-]+$'
  ),
  add constraint lanes_worktree_base_shape check (
    worktree_base_commit is null or worktree_base_commit ~ '^[0-9a-f]{40}$'
  ),
  add constraint lanes_worktree_state_shape check (
    worktree_state is null or worktree_state in ('ready', 'missing', 'cleanup_pending')
  );
