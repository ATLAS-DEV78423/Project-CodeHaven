# ADR-0002: Pre-membership lookups are policies keyed on a narrow setting, not `security definer` functions

- **Status:** Accepted
- **Date:** 2026-10-24
- **Deciders:** not recorded
- **Supersedes:** nothing. Amends the open question in
  `docs/handoffs/2026-10-23-unified-status-and-plan.md` §4 gap 3.

## Context

Migration `0005_row_level_security.sql` puts `memberships`, `invitations`, `audit_events` and
`repository_links` under row-level security, with `force row level security`, and keys every policy
on `codehaven.workspace_id`. The property that buys is fail-closed behaviour: a connection with no
workspace context matches no rows, so forgetting to set the context denies access instead of
granting it.

Two operations cannot supply that context, and they are not edge cases — they are how a person
first gets into a workspace:

| Operation | Why there is no workspace context |
|---|---|
| `GET /v1/workspaces` and `GET /v1/me` | the list of workspaces the caller is *in*; it spans several at once |
| invitation preview and accept | the invitee is not a member yet — accepting is what creates the membership |

Both were unserved by the schema. The status handoff recorded the gap and left the fix undecided,
naming two candidates: a `security definer` lookup, or "the exemption the authentication-path tables
already have".

## Decision

**Neither.** The exemptions are three named policies, each keyed on a setting that names exactly the
rows it may reach:

| Policy | Table | Command | Predicate |
|---|---|---|---|
| `memberships_self_read` | `memberships` | `select` | `user_id = current_setting('codehaven.user_id', true)::uuid` |
| `invitations_token_read` | `invitations` | `select` | `token_hash = current_setting('codehaven.invitation_token_hash', true)` |
| `invitations_token_accept` | `invitations` | `update` | the same predicate, in both `using` and `with check` |

They live in `0007_pre_membership_lookup.sql`. The adapter sets each setting transaction-locally, the
same way it sets `codehaven.workspace_id`, through the one helper in
`apps/api/src/adapters/postgres-context.ts`.

`codehaven.user_id` was already named in 0005's header as a setting the API sets; until now no
policy read it.

## Why not a `security definer` function

The obvious fix is a function that reads `invitations` outside RLS. **It does not work in this
schema.** `force row level security` applies to the table *owner* as well as to ordinary roles;
PostgreSQL documents the escape as superusers and roles with `BYPASSRLS`, and nothing else.

The API connects as the role that owns the tables. This repository provisions no second role — the
migrations create none, and there is no `create role` anywhere in the tree. A `security definer`
function would therefore be owned by the same role as its caller, and would be subject to the same
policies it was supposed to bypass. It would read as an exemption, pass review, and enforce nothing.

Making it real requires a deployment-level change this ADR does not take:

1. a role with `BYPASSRLS` (or a superuser, which would be worse),
2. the functions owned by it,
3. `EXECUTE` granted to the application role,
4. a second connection string for migrations, or a `set role` dance per call.

Step 4 is the one that matters: two roles means two connection identities in every deployment, and
a `BYPASSRLS` role in the application's path is a standing invitation to reach for it. The policies
above buy the same two lookups with no new privilege surface and no new deployment identity.

## Consequences

**What this buys.** The two bootstrap paths work under the RLS model that already exists, with no
change to how the API connects. Each exemption is a single predicate over one column, attached to
one command, on one table — small enough to audit by reading three lines. `packages/db/test/policies.test.ts`
holds them in an explicit allow-list: a fourth exemption, or a changed predicate, fails the suite.

**What it costs.** `codehaven.invitation_token_hash` is a general escape hatch in the sense that any
statement that sets it can read and update the one invitation it names. That is deliberate: the
value is the sha256 of a 256-bit random token, so possessing it *is* holding the invite, which is the
gate the accept route already relied on. It grants strictly less than a workspace context, which
would reach every invitation in the workspace.

**What it does not do.** It does not make the database enforce the role/action matrix. A `viewer` is
still refused by the API and not by the database; that gap is recorded separately in the status
handoff §4 gap 2 and is unchanged here.

**The vacuous-test risk is unchanged and worth restating.** A superuser or `BYPASSRLS` connection
bypasses these policies entirely, so a CI role with either attribute makes every policy test pass
while proving nothing. CI must supply a non-superuser role that owns nothing.

## Alternatives considered

**(a) `security definer` functions owned by the migration role.** Rejected for the reason above: with
`force` RLS and one role, the owner is still policed, so the function is inert. It is the option that
looks safest and is the least honest.

**(b) Leave `workspaces` unpoliced and let the API do the filtering.** Already the case for single
workspace reads, and insufficient for the list: the join still has to read `memberships`, which *is*
policed, so the list comes back empty without the self-read policy.

**(c) Exempt `invitations` from RLS entirely, like the authentication-path tables.** Rejected: that
would expose every invitation in every workspace to any connection with no context, which is a
strictly larger hole than the token-keyed read it replaces. `invitations` is workspace-scoped data;
`users`, `devices` and the credential tables are not.

**(d) Return the repository link through the same token-keyed read.** Not needed: the preview learns
the workspace id from the invitation, then reads `repository_links` in that workspace's context like
any other tenant-scoped statement. The token policy therefore does not have to cover a second table.

## ADR process note

Numbered by order of acceptance, per `ADR-0001`'s process note. `ADR-0001` had reserved `0002` for the
editor-distribution decision; this ADR was accepted first, so it holds `0002`. That reservation is now
retired — see `ADR-0003`'s process note. Numbers are assigned when a decision is accepted and never
pre-assigned; the editor-distribution decision takes the next free number when it is taken.
