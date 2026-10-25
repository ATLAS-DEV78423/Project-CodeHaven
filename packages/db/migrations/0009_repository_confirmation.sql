-- CodeHaven repository identity confirmation (CP2.5).
-- schema-version: 9
--
-- `repository_links` has existed since 0002 and has never been written: the
-- only reader is the invitation preview, and no route creates a row. CP2.5 is
-- what makes it a real record, and a record of a DECISION needs to say who made
-- it and what they were looking at.
--
-- Three columns, and the reason each is not derivable:
--
--   confirmed_by    who confirmed the identity. `updated_at` says when a row
--                   changed, not who decided it, and a workspace's repository
--                   is a decision that outlives the person who made it.
--   confirmed_at    when. Distinct from `updated_at` on purpose: an update may
--                   touch a row for reasons that are not a new confirmation,
--                   and collapsing the two would make the audit trail lie.
--   confirmed_head  the commit the person saw when they confirmed. The local
--                   checkout is the only place the identity comes from, so
--                   recording what it looked like is what makes the record
--                   checkable later — "this was linked from a checkout at this
--                   commit" — without storing a single byte of source.
--
-- All three are nullable. Nothing has ever written this table, so there is no
-- legacy data to migrate; the columns are nullable because a row written
-- outside the confirmation route (a fixture, an operator) must not be forced to
-- invent a confirmation that never happened. The route always writes them.
--
-- No new index and no policy change: the tenant policy from 0005 already covers
-- every statement this table sees, and `unique (workspace_id, remote_url,
-- default_branch)` from 0002 is what makes a second confirmation of the same
-- identity an update rather than a duplicate.

alter table repository_links add column confirmed_by uuid references users(id) on delete set null;

alter table repository_links add column confirmed_at timestamptz;

alter table repository_links add column confirmed_head text;
