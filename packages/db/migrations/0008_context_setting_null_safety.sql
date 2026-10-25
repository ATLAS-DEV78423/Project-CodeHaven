-- CodeHaven row-level security: the context setting is empty, not NULL, after
-- a connection has carried one.
-- schema-version: 8
--
-- Migration 0005 justified the fail-closed property with this claim:
--
--   `current_setting(name, true)` returns NULL when the setting is absent, and
--   a NULL comparison is never true, so a connection with no context matches no
--   rows.
--
-- The first half is true only until the connection has carried the setting
-- once. `set_config(name, value, true)` is transaction-local, but the custom
-- GUC it DEFINES is not: at commit Postgres resets the placeholder to the empty
-- string rather than removing it. So from the second transaction onward on that
-- same backend,
--
--   current_setting('codehaven.workspace_id', true)  -->  ''   (not NULL)
--   current_setting('codehaven.workspace_id', true)::uuid
--     ERROR:  invalid input syntax for type uuid: ""
--
-- which is the opposite of failing closed: a statement that forgot the context
-- raises 22P02 instead of matching zero rows. Because the adapter pools
-- connections, EVERY pooled connection reaches that state after its first
-- workspace-scoped transaction — so this is the normal case, not an edge one.
-- It was found by the first run of the live port suite against a real
-- Postgres 16; no in-process test could have seen it.
--
-- The fix is one function: `nullif(current_setting(name, true), '')`. Both
-- "never set" (NULL) and "reset" ('') become NULL, the cast yields NULL, and a
-- NULL comparison filters — the documented behaviour, restored.
--
-- The token policies from 0007 are deliberately NOT recreated here. They
-- compare `token_hash` to the setting as TEXT, and '' never equals a 64-hex
-- digest, so they already fail closed and cannot raise. Recreating them would
-- change nothing and would make this migration look wider than it is.
--
-- Policies cannot be altered in place, so each is dropped and recreated. The
-- predicates are otherwise byte-identical to 0005's and 0007's; only the cast
-- gained `nullif`.

drop policy memberships_workspace_isolation on memberships;

create policy memberships_workspace_isolation on memberships
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

drop policy invitations_workspace_isolation on invitations;

create policy invitations_workspace_isolation on invitations
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

drop policy repository_links_workspace_isolation on repository_links;

create policy repository_links_workspace_isolation on repository_links
  for all
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- `audit_events` keeps one policy per command: no UPDATE and no DELETE policy
-- means both affect zero rows, which is what makes the trail append-only
-- through the application's connection.

drop policy audit_events_workspace_read on audit_events;

create policy audit_events_workspace_read on audit_events
  for select
  using (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

drop policy audit_events_workspace_append on audit_events;

create policy audit_events_workspace_append on audit_events
  for insert
  with check (workspace_id = nullif(current_setting('codehaven.workspace_id', true), '')::uuid);

-- 0007's self-read exemption casts `codehaven.user_id` to uuid and had the same
-- defect. It is recreated here for the same reason and with the same one-word
-- change; the exemption itself is unchanged, so the allow-list in
-- packages/db/test/policies.test.ts still names exactly three exemptions.

drop policy memberships_self_read on memberships;

create policy memberships_self_read on memberships
  for select
  using (user_id = nullif(current_setting('codehaven.user_id', true), '')::uuid);
