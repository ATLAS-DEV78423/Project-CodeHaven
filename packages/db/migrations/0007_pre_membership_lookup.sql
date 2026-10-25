-- CodeHaven pre-membership lookups: the two reads that happen before a caller
-- has a workspace context.
-- schema-version: 7
--
-- Migration 0005 put `memberships` and `invitations` under row-level security
-- keyed on `codehaven.workspace_id`, which fails closed: no setting, no rows.
-- That is correct for every workspace-scoped operation and wrong for two
-- operations that by definition run before a workspace is known.
--
--   operation                     why there is no context yet
--   ----------------------------  -------------------------------------------
--   GET /v1/workspaces            the list of workspaces the caller is IN; it
--   (and GET /v1/me)              spans several workspaces at once
--   invitation preview and accept the invitee is not a member yet -- that is
--                                 what accepting the invitation creates
--
-- Neither can be served by narrowing to one workspace, so each gets one narrow
-- policy keyed on a setting that names exactly the row it may reach.
--
-- Why a `security definer` function was rejected. The obvious fix is a
-- definer function that reads `invitations` outside RLS, and it does not work
-- here. 0005 uses `force row level security`, which applies to the table OWNER
-- as well; only a superuser or a role with BYPASSRLS escapes it. The API
-- connects as the role that owns the tables -- there is no second role in this
-- repository, and the migrations create none -- so a definer function would be
-- owned by the same role as its caller and would be subject to the same
-- policies. It would look like an exemption and enforce nothing. Making it real
-- would mean provisioning a BYPASSRLS owner role and granting EXECUTE to the
-- application role, which is a change to the deployment's role model rather
-- than to this schema. See docs/adr/ADR-0002-pre-membership-lookup-under-rls.md.
--
-- What the two settings are, and what they are not:
--
--   codehaven.user_id               the authenticated account. 0005's header
--                                  already said the API sets it; until now no
--                                  policy read it.
--   codehaven.invitation_token_hash the sha256 of one invite token. A 256-bit
--                                  random value: knowing it IS holding the
--                                  invite, which is exactly the gate the accept
--                                  route already relies on.
--
-- Both are set transaction-locally by the adapter that needs them, the same
-- way `codehaven.workspace_id` is, and they grant strictly less than a
-- workspace context does: `user_id` reads the caller's own membership rows and
-- nothing else, and the token hash reaches exactly the one invitation it names.
--
-- AMENDED BY 0008: `memberships_self_read` casts the setting to uuid and so had
-- the empty-string defect 0008 documents. 0008 recreates that one policy with
-- `nullif(current_setting(...), '')::uuid`; the exemption is unchanged. The two
-- token policies compare as text, cannot raise on '', and are left alone.

-- A caller may read its own memberships, whatever workspace they are in.
--
-- `select` only. The tenant policy from 0005 still gates every write, so this
-- cannot add, change or remove a membership; permissive policies are OR-ed per
-- command, and this one is not attached to insert, update or delete.
create policy memberships_self_read on memberships
  for select
  using (user_id = current_setting('codehaven.user_id', true)::uuid);

-- The preview lookup: the invitation the presented token hashes to.
--
-- A workspace context would also match this row once the caller is a member,
-- which is why this is additive rather than a replacement. `select` only: the
-- preview describes an invite, it never spends one.
create policy invitations_token_read on invitations
  for select
  using (token_hash = current_setting('codehaven.invitation_token_hash', true));

-- The atomic accept: one guarded update against the row the token names.
--
-- `with check` repeats the predicate so the stored row must still carry the
-- same token hash -- the accept changes `use_count` and `accepted_at` and can
-- never move the invitation to another workspace or re-key its token. `update`
-- only: the accept cannot insert or delete.
create policy invitations_token_accept on invitations
  for update
  using (token_hash = current_setting('codehaven.invitation_token_hash', true))
  with check (token_hash = current_setting('codehaven.invitation_token_hash', true));
