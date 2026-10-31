# S6 — outbox drain and notifications

Plan: `docs/superpowers/plans/2026-10-31-s6-outbox-drain-and-notifications.md` (`f6dbd8ee`)
Slice opened after S4 closed CP6 (`fc1e30dc`).

## Rulings

1. **The plan was amended before it was committed, because a name did not exist.**
   Task 5 originally exported `isPrivateMemoryScope` and edited `memory-scope.ts` /
   `memory-policy.ts`. `memoryContentPayloadSchema` is not exported at all, and its
   `superRefine` already rejects a private scope ("a shared event must not carry a
   private scope"). A second copy of "which scopes are private" is the drift ADR-0005
   §(d) rejects, so the refactor was deleted from the plan rather than shipped. The
   plan records the deletion, so a later reader does not re-derive it.

2. **Two workers may run at once only when their file sets are disjoint.**
   Tasks 3 and 4 both edit `apps/api/src/ports.ts`, so they are sequential by
   construction, not by preference. Tasks 3 and 5 touch different packages and ran in
   parallel. Each worker runs `tsc -p tsconfig.test.json` only (it is `noEmit: true`);
   `tsc --build` writes the shared `dist/` and `.tsbuildinfo` and would race.

3. **A test whose name claims a bound must exercise the bound.** Task 1's list schema
   carried `.max(NOTIFICATION_PAGE_LIMIT)` and its test was named "a list is bounded",
   but every assertion used a one-element array. Added the limit and limit+1 cases
   before committing: a schema that accepted any length would have passed the original
   assertions and left the page limit living only in the route that fills the array.

4. **The four `packages/db` failures are the documented Windows baseline, by name.**
   All four are `spawn psql ENOENT` (`the migrations apply to an empty database`,
   `duplicate memberships and unknown workspaces are rejected`, `the control plane
   refuses what it claims to refuse`, `workspace A's context hides workspace B's rows`).
   The shared database was at `0017` when the suite first ran, so these could not have
   been caused by 0018 — and they did not change once 0018 was applied. Recorded by
   name because the count moves between runs of the same tree.

5. **Migration 0018 is proven against the live engine, not only by reading.** The
   worker could not reach a database, so the lead verified: `migrateDatabase` applied
   `["0018"]` to the shared test database (version 18); `pg_class` reports
   `relrowsecurity` and `relforcerowsecurity` both true under role `codehaven`
   (`rolsuper` false, `rolbypassrls` false); `pg_policy` lists exactly three policies,
   commands `r`, `a`, `w` and no delete; `outbox_events.claimed_until` is a nullable
   `timestamptz`; `select count(*) from notifications` with no workspace context
   returns 0. `apps/api/test/migrate.test.ts` applies all 18 to a fresh database, 5/5.

6. **What 0018 does not prove.** Per-recipient visibility (a row visible to its
   recipient and to nobody else) was not exercised live: `policies.test.ts` owns that
   assertion and it needs the `psql` binary, which this machine lacks. The zero-rows
   probe shows the policies are not permissive by omission; it does not show they admit
   the right person. Task 4's and Task 7's live suites are where that has to land.

7. **A fixture that does not parse makes a test pass for the wrong reason.** Task 5's
   plan fixture carried `confidence: "high"` where the schema wants a number in 0..1,
   and Task 7's carried `kind: "human"` where the enum is
   `["user", "agent", "agent_instance", "system"]`. Because `projectEvent` answers
   "nobody" for any payload that fails to parse, every case built on those fixtures
   would have returned `[]` and been satisfied by it — the totality rule, which is a
   safety property, silently converting a broken fixture into a green test. Both
   fixtures are corrected in the plan, and the reason is written beside them.

8. **A pinned export list is only worth its mutation test.** The worker wired
   `memoryContentPayloadSchema` into `PUBLIC_NAMES` but could not show the list would
   catch a miss. Removed the name and re-ran: `the barrel exports exactly the public
   names` fails and names the missing export. Restored. The list is load-bearing.

9. **A claim made in a commit message should be held by a test that runs everywhere.**
   0018's commit asserted "three policies, one per command" on the strength of a
   `pg_policy` query, which only runs where a Postgres exists. Added the static
   assertion over the migration text, the same shape `audit_events` uses, so a rewrite
   to `for all` fails on a machine with no database.

10. **Task 7's brief named a harness and an action that do not exist.** `startTestApi`
    and `as(OWNER).get(...)` are not in this repo; the route suites build
    `createApiServer` over memory ports, `listen(0)`, and sign in through the
    identity-header seam for a token. And `authorize` validates the resource kind
    against `AUTHORIZABLE_RESOURCE_KINDS`, whose vocabulary the contracts derive from
    the schema options — so a new `notification` kind reaches further than the route
    needs. The route uses `activity.read` with kind `activity`; the per-person
    narrowing stays in the query and the table's policies. Plan amended before dispatch
    (`2b2df28d`), not after a worker invented a harness.

## Tasks

| # | Task | State | Commit |
|---|------|-------|--------|
| 1 | The notification contract | done | `892744aa` |
| 2 | Migration 0018 — table, policies, queue lease | done | `40021bc7` |
| 3 | `listOwners` — a membership read that did not exist | done | `d6ee2249` |
| 4 | The claim protocol, and the dead backoff | dispatched | — |
| 5 | The projection — one event, zero or more recipients | done | `bd50b101` |
| 6 | The consumer | pending (after 4) | — |
| 7 | The routes, and the isolation only a query can give | pending (after 6) | — |
| 8 | The evidence bundle | pending | — |

Also landed outside the task list: `9116edee` (the static per-command policy test),
`2b2df28d` (Task 7 plan amendment), `d94e649f` (the two fixture corrections).

## Gates run so far

- `node --test "packages/contracts/test/**/*.test.ts"` — 299/299, 0 skipped.
- `node --test "packages/collaboration-domain/test/**/*.test.ts"` — 301/301.
- `apps/api/test/adapters/postgres-ports-live.test.ts` — 35/35, 0 skipped.
- `apps/api/test/migrate.test.ts` — 5/5, 0 skipped.
- `packages/db/test/{policies,migrations}.test.ts` — 42 tests, 38 pass, 4 fail
  (ruling 4). `notifications permits exactly append, read and acknowledge` passes.
- `tsc -p tsconfig.test.json` — exit 0. `biome check --formatter-enabled=false` over
  every touched file — exit 0.

## The claim SQL, validated before the worker wrote it

Run inside a rolled-back transaction against the live engine:

```sql
update outbox_events set claimed_until = now() + interval '1 minute'
 where id in (select id from outbox_events
               where workspace_id = $1 and status in ('pending','failed')
                 and available_at <= now()
                 and (claimed_until is null or claimed_until <= now())
               order by available_at, id limit $2 for update skip locked)
returning id, claimed_until;
```

Returned 0 rows and no error. `for update skip locked` inside `where id in (…)` with
`order by`/`limit` is accepted by Postgres 16.

