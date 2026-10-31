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

## Tasks

| # | Task | State | Commit |
|---|------|-------|--------|
| 1 | The notification contract | done | `892744aa` |
| 2 | Migration 0018 — table, policies, queue lease | done | `40021bc7` |
| 3 | `listOwners` — a membership read that did not exist | dispatched | — |
| 4 | The claim protocol, and the dead backoff | pending (after 3) | — |
| 5 | The projection — one event, zero or more recipients | dispatched | — |
| 6 | The consumer | pending | — |
| 7 | The routes, and the isolation only a query can give | pending | — |
| 8 | The evidence bundle | pending | — |

## Gates run so far

- `node --test "packages/contracts/test/**/*.test.ts"` — 299/299, 0 skipped.
- `tsc -p tsconfig.test.json` — exit 0.
- `biome check --formatter-enabled=false` over Task 1's five files — exit 0.
- `packages/db/test/{policies,migrations}.test.ts` — 41 tests, 37 pass, 4 fail (ruling 4).
- `apps/api/test/migrate.test.ts` — 5/5, 0 skipped.
