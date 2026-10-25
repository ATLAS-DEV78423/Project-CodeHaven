-- CodeHaven row-level security: the workspace tenant boundary.
-- schema-version: 5
--
-- The API sets two session settings on every operation:
--
--   codehaven.workspace_id   the workspace this operation acts in
--   codehaven.user_id        the authenticated account
--
-- The policies below read `codehaven.workspace_id`. `current_setting(name, true)`
-- returns NULL when the setting is absent instead of raising, and a comparison
-- against NULL is NULL -- never true. So a connection with no workspace context
-- matches no rows and can write none. That is the fail-closed property: the
-- adapter forgetting to set the context denies access rather than granting it.
--
-- The `::uuid` cast is required: `current_setting` yields text, and comparing
-- text to a uuid column is a type error. A NULL setting casts to NULL and the
-- comparison filters, which is the same fail-closed outcome.
--
-- AMENDED BY 0008. The paragraph above is true for a connection that has never
-- carried the setting. Once one has, Postgres resets the placeholder to the
-- EMPTY STRING rather than to NULL, and a bare `::uuid` cast on '' raises
-- 22P02 — an error, not a denial. 0008 drops and recreates the policies below
-- with `nullif(current_setting(...), '')::uuid`. Read 0008 for the effective
-- predicates; this file is kept as the record of what the boundary was
-- intended to be.
--
-- Which tables carry a policy, and why the rest deliberately do not:
--
--   table                policy                        reason
--   -------------------  ----------------------------  ------------------------
--   memberships          yes, workspace isolation      workspace-scoped data
--   invitations          yes, workspace isolation      workspace-scoped data
--   audit_events         yes, select + insert only     workspace-scoped, append-only
--   repository_links     yes, workspace isolation      workspace-scoped metadata
--   workspaces           no                            see below
--   users                no                            authentication path
--   devices              no                            authentication path
--   account_credentials  no                            authentication path
--   email_challenges     no                            authentication path
--
-- `workspaces` is left unpoliced because the only correct check -- "does this
-- account hold a live membership in this workspace?" -- reads `memberships`.
-- A policy on `workspaces` that queries `memberships` while `memberships` is
-- itself policed recurses, and Postgres raises "infinite recursion detected in
-- policy". Gating `workspaces` correctly needs a `security definer` function
-- that reads `memberships` outside RLS, which is a larger change than this
-- increment; the API's membership check covers it until then.
--
-- `users`, `devices`, `account_credentials` and `email_challenges` are the
-- authentication path: sign-in looks a device up by access-token hash, resolves
-- the account by normalized email, and reads the credential -- all BEFORE a
-- workspace has been selected, so `codehaven.workspace_id` is still unset. A
-- workspace-keyed policy on any of them would return zero rows and nobody could
-- authenticate. They are account-scoped rather than workspace-scoped (0004
-- says so), so they get no policy.
--
-- Role granularity is not encoded here. The role/action matrix in
-- collaboration-domain decides what a role may do inside a workspace, and that
-- decision stays in the API for this increment; these policies enforce the
-- tenant boundary, which is the part a single handler bug could otherwise cross.

alter table memberships enable row level security;
alter table memberships force row level security;

-- `for all` with both `using` and `with check` gates reads and writes: a write
-- that would place a row in another workspace is refused as well as hidden.
create policy memberships_workspace_isolation on memberships
  for all
  using (workspace_id = current_setting('codehaven.workspace_id', true)::uuid)
  with check (workspace_id = current_setting('codehaven.workspace_id', true)::uuid);

alter table invitations enable row level security;
alter table invitations force row level security;

create policy invitations_workspace_isolation on invitations
  for all
  using (workspace_id = current_setting('codehaven.workspace_id', true)::uuid)
  with check (workspace_id = current_setting('codehaven.workspace_id', true)::uuid);

alter table repository_links enable row level security;
alter table repository_links force row level security;

create policy repository_links_workspace_isolation on repository_links
  for all
  using (workspace_id = current_setting('codehaven.workspace_id', true)::uuid)
  with check (workspace_id = current_setting('codehaven.workspace_id', true)::uuid);

-- `audit_events` is append-only in intent, so it gets one policy per command
-- instead of `for all`. `for all` would authorise UPDATE and DELETE, and an
-- append-only table that accepts them is only append-only by convention. With
-- no UPDATE and no DELETE policy, those commands affect zero rows: an audit
-- trail cannot be rewritten or erased through the application's connection.
alter table audit_events enable row level security;
alter table audit_events force row level security;

create policy audit_events_workspace_read on audit_events
  for select
  using (workspace_id = current_setting('codehaven.workspace_id', true)::uuid);

create policy audit_events_workspace_append on audit_events
  for insert
  with check (workspace_id = current_setting('codehaven.workspace_id', true)::uuid);
