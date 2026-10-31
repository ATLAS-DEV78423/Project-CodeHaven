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

   **Corrected at Task 8:** the count is **five**, not four. The gate line above ran
   `packages/db/test/{policies,migrations}.test.ts` — two files — and the fifth,
   `lane_events refuses what ADR-0009 says it refuses`, lives in `lane-events.test.ts`,
   which that command never named. Same cause (`spawn psql ENOENT`), so the ruling's
   reasoning stands and only its arithmetic was wrong. It is left here rather than
   silently edited because "a count without its glob" is the defect this ledger has now
   made three times (see the evidence bundle §7).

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

11. **S6's premise was false, and the fix was a decision rather than a patch.** The plan
    assumed a `workspace_shared` proposal becomes a durable event the drain can claim.
    Three facts, each verified by reading:
    - `memory.proposed` is written by `postgres-memory-fabric.ts` to `memory_events` and
      never reaches `activity_events`; `CollaborationMemoryServiceOptions` is
      `{ memory, memberships }`, with no port to enqueue with.
    - `memory.proposed` is not in `coordinationEventSchema`, so the activity log would
      reject one as `invalid` even if a caller tried.
    - The only writer of `outbox_events` is `ActivityPort.append`, whose only caller is
      `CollaborationActivityService.append` — and **no route calls it**. The activity
      routes are `GET /v1/workspaces/:id/activity` only; there is no POST. So
      `activity_events` and `outbox_events` have no production producer at all.

    Tasks 6 and 7 as planned would have built a consumer and two routes over a queue
    nothing fills, with tests that seed the queue by hand: green tests, dead feature.
    Put to the person rather than decided alone, because the three ways out differ in
    product behaviour. **Chosen: build the producer (Task 5b).** The alternatives were
    landing the drain and recording the gap, or retargeting the sink at `memory_events`
    and giving up CP7.5's outbox story.

12. **The producer's ordering is a reasoned choice, not a coin flip.** The two writes
    cannot share a transaction — `MemoryPort.append` and `ActivityPort.append` each own
    theirs. Memory first: a failed enqueue leaves a stored proposal and a failed
    request. Enqueue first: a failed memory write leaves the queue holding an event for
    a proposal that was rejected, and the drain notifies the owners about a memory that
    does not exist. A notification for nothing is worse than a missing notification,
    because the owner will act on it. The residual gap is written down rather than
    papered over: a retry mints a fresh `eventId`, so it is a second proposal rather
    than a repair. Closing that means deriving `eventId` from the
    `idempotencyKey` (`propose:${memoryId}:1`), which the log does not dedupe on today.

13. **A session-less activity event, deliberately.** `activity_events` carries
    `check ((session_id is null) = (session_sequence is null))`, and a session-bound
    event must carry the engine's next number for that session. Reading that number in
    the memory route and writing it back is a race, and the cursor belongs to the
    engine that owns the session. A proposal is a workspace-level fact, so it takes only
    a `workspace_sequence`.

14. **A test that proves the queue fills, not that the drain works.** Task 5b's test reads
    back exactly one pending outbox row after `POST …/memories`, then asserts the row's
    `findEvent` is type `memory.proposed`, that `memoryContentPayloadSchema` accepts its
    payload, and that `sessionId` is undefined. That last assertion is the one that would
    have caught a session-bound event, which the table's paired check would reject
    anyway — but only at insert time, in a live test, not on a machine without a
    database.

15. **A worker touched a file outside its brief, and it was right to.** Task 5b's brief
    listed five files; `tsc` named `tests/integration/context/no-source-egress.test.ts`
    because it constructs `MemoryPorts`. The fix is correct and better than the minimum:
    it shares ONE `activity` instance between `sessionPorts` and `memoryPorts`, because
    two instances would publish the proposal into a queue the drain never reads — the
    same silent empty list, one layer up. The deviation is recorded here rather than
    smoothed over.

16. **The contention test proved disjointness, not contention — measured, not suspected.**
    `2b5cc7f1` claimed the two-`Promise.all` test "is the same contention a second
    process produces". Forcing the suite's pool to `max: 1` left it passing, 6 rows and
    6 distinct, with `acquire`/`release` timestamps showing the two claims running
    strictly one after the other. At the shipped default of 10 it also rarely contended:
    the second claim acquired its connection at 123.9 ms, after the first released at
    3.2 ms, because a fresh physical connection costs ~120 ms while the claim takes
    ~3 ms. Only a pre-warmed pool overlapped the windows, and there the result was still
    correct — so the implementation was right and the test could not see it.

    The replacement (`74cd3e6b`) is a lock-holder: a second transaction holds real
    `for update` locks on three of six rows for as long as it lives, and `claimPending`
    must return the other three under a 2 s timeout. The timeout is part of the
    assertion because the failure it catches is a hang — without `skip locked` the claim
    waits on the holder. A scratch probe confirmed the premise rather than assuming it:
    plain `for update` blocked with `55P03`, `skip locked` returned three disjoint rows.
    The old test is kept and renamed to "two drains take disjoint batches", which is
    what it actually shows.

    The lesson is the one this project keeps relearning: a test can pass for a reason
    unrelated to its name, and the way to find out is to make the condition it claims to
    test impossible and see whether it still passes.

17. **Per-recipient isolation is verified live, which ruling 6 said it was not.** A probe
    in a throwaway schema, connected as `codehaven` (`rolsuper` false, `rolbypassrls`
    false), with two notifications in one workspace addressed to two people:
    - under `user_id = A`: 1 row, A's; under `user_id = B`: 1 row, B's;
    - under `workspace_id` alone: **0 rows** — a member of the tenant cannot read
      another member's list, which is the claim the select policy exists for;
    - A updating B's row: rowCount **0**, so `using` and `with check` both hold;
    - a tenant-context insert: succeeds, and a superuser connection confirms the row
      persisted.

    So ruling 6's gap is closed by measurement, not by reading the policy text.

18. **`ON CONFLICT` and `RETURNING` are reads, and that is what fixes `append`'s context.**
    A tenant-only insert fails `42501 new row violates row-level security policy` as soon
    as the statement carries `returning id` **or** `on conflict … do nothing`. Measured
    both ways in a throwaway schema as `codehaven` (`rolsuper` false, `rolbypassrls`
    false):

    | statement, `workspace_id` only | result |
    |---|---|
    | plain `insert` | 1 row |
    | `insert … returning id` | `42501` |
    | `insert … on conflict do nothing`, a conflicting row exists | `42501` |
    | `insert … on conflict do nothing`, **no conflicting row at all** | `42501` |
    | both GUCs set | conflict 0, no conflict 1, other recipient 1 |

    The last-but-one row is the one that corrects an earlier draft of this ruling: it is
    **not** the arbiter failing to find a row. The `ON CONFLICT` clause makes PostgreSQL
    project the row being inserted through the SELECT policy, exactly as `RETURNING`
    does, so both clauses need the row visible to the caller — and the select policy is
    per-recipient. `asConsumer` setting the recipient's `user_id` is therefore required
    for **every** `append`, duplicate or not, by the shape of the statement rather than
    by which path it takes.

    That is the comment the adapter carries, and it is the reason not to "optimise" the
    second `set_config` away on the grounds that the insert policy is the tenant's:
    removing it breaks every delivery with `42501`, not only the dedupe.

    Note the two failure modes are mirror images: a read under the wrong context is
    silent (zero rows), a write-back under the wrong context is loud (`42501`). Both were
    found by probing rather than by reading the policy text.

19. **The drain's own failure path can fail, and the cost is latency rather than loss.**
    Each row is wrapped so a throw becomes `markFailed` with `retryDelayMs(row.attempts)`,
    or `markAbandoned` at `MAX_ATTEMPTS`; `event_missing` abandons at once, because a
    queue row whose event is gone cannot be retried into existence. But the `markFailed`
    inside the `catch` is itself a write, and it can throw — the batch then stops, and
    every row still claimed behind it waits out `DRAIN_LEASE_MS` (30 s) before it is
    claimable again. That is a latency, not a loss, and it is written down rather than
    described as impossible: a second nested `try` would hide a queue that cannot record
    its own failures, which is the thing worth knowing about.

    A retry after a crash between the insert and the mark re-projects the same people.
    `append`'s `"duplicate"` answer is what makes that harmless, and it is why
    `DrainResult.notified` counts people addressed rather than rows created.

20. **Task 7 was verified by mutation, and the fourth test is the one that proves it.**
    The suite is 4/4 and the whole API 588/588 with 0 skipped, measured by the lead
    rather than taken from the report. The claim worth testing was not the count but the
    chain: with the `drain` call removed from the list route, tests 1, 2 and 3 fail and
    test 4 still passes — correct, because "a caller from another workspace is refused"
    is a 403 from `authorize` before anything is delivered. A suite where all four failed
    would have shown a broken harness; a suite where all four passed would have shown the
    drain was never the delivery.

    The per-person guarantee is held by the second test, not by the policy text: the
    owner's read drains and returns one row, and the editor's read of the same workspace
    returns none. The tenant policies do not narrow to a person, so that assertion is the
    only thing standing between "a member may read here" and "a member may read anyone's
    list".

    The acknowledgement is audited as a request, not as a row change: a second `POST` is
    a no-op on `read_at` and a second `notification.read` audit row, which is why the test
    asserts two. The metadata is `{ kind }` and the target id is absent — the subject id
    would name a record, and the statement would put a memory's content into a table whose
    retention nobody chose.

    Deviation accepted: the worker edited `postgres-ports.test.ts` (which pins the exact
    port key set and failed without `notifications`) and added a case to
    `composition.test.ts`. The second is the only test that would catch a composition root
    building a second `activity` instance — the silent empty list, one layer up — so it
    asserts the identity of the ports rather than the sentence beside them.

## Tasks

| # | Task | State | Commit |
|---|------|-------|--------|
| 1 | The notification contract | done | `892744aa` |
| 2 | Migration 0018 — table, policies, queue lease | done | `40021bc7` |
| 3 | `listOwners` — a membership read that did not exist | done | `d6ee2249` |
| 4 | The claim protocol, and the dead backoff | done | `2b5cc7f1` |
| 5 | The projection — one event, zero or more recipients | done | `bd50b101` |
| 5b | The producer — a proposal reaches the queue | done | `671f3fd3` |
| 6 | The consumer | done | `000cc45c` |
| 7 | The routes, and the isolation only a query can give | done | `805d1b4d` |
| 8 | The evidence bundle | done | `fc33a11c` |

Also landed outside the task list: `9116edee` (the static per-command policy test),
`2b2df28d` (Task 7 plan amendment), `d94e649f` (the two fixture corrections),
`84f51b67` (the Task 6 context-helper amendment), `c3b6af1d` (Task 5b added to the
plan), `a64d7558` (owners once per drain), `ceb7b107` (Task 7 seeds through the
producer).

## Gates run so far

- `node --test "packages/contracts/test/**/*.test.ts"` — 299/299, 0 skipped.
- `node --test "packages/collaboration-domain/test/**/*.test.ts"` — 301/301.
- `apps/api/test/adapters/postgres-ports-live.test.ts` — 35/35, 0 skipped.
- `apps/api/test/adapters/postgres-outbox-live.test.ts` — 5/5, 0 skipped.
- `apps/api/test/collaboration-activity.test.ts` — 13/13.
- `apps/api/test/memory-routes.test.ts` — 14/14, including the new queue test.
- `packages/memory-core/test/**` — 76/76.
- `tests/integration/context/**` — 2/2.
- `apps/api/test/memory-agent-start-live.test.ts` — 1/1, 0 skipped (live).
- `apps/api/test/migrate.test.ts` — 5/5, 0 skipped.
- `packages/db/test/{policies,migrations}.test.ts` — 42 tests, 38 pass, 4 fail
  (ruling 4). `notifications permits exactly append, read and acknowledge` passes.
- `node --test "apps/api/test/**/*.test.ts"` with `DATABASE_URL` set — **588/588, 0 fail,
  0 skipped**, measured by the lead (ruling 20), so the live adapter suites really ran.
- `apps/api/test/notification-routes.test.ts` — 4/4. Mutated by deleting the `drain` call
  from the list route: 1/4 pass, and the survivor is the cross-workspace 403. Restored,
  then 4/4 again.
- `tsc -p tsconfig.test.json` — exit 0. `biome check --formatter-enabled=false` over
  every touched file — exit 0.
- `tsc --build` — `build=0`, and it left no tracked file dirty (`dist/` is untracked here; the one
  tracked `dist` path is a vendored `vscode/test/monaco/dist/core.html`). `biome check
  --formatter-enabled=false .` — 380 files, exit 0.
- `packages/db` both ways: no `DATABASE_URL` → 53 tests, 48 pass, 5 skipped, 0 fail; with it → 53, 48
  pass, **5** fail. The fifth is `lane_events refuses what ADR-0009 says it refuses`, same `spawn psql
  ENOENT`; ruling 4's "four" was a count over two files.
- `apps/desktop-extension/test/**` — 406 tests, 389 pass, 17 fail, all `listen EACCES …bridge.sock`.
  Never measured in this slice before Task 8.
- `apps/local-agent-bridge/test/**` — 123 tests, 83 pass, 38 fail, 2 skipped: `EACCES`, `EPERM`, five
  "the bridge never printed its session file", one `EBUSY`. The remainder are strict-equality
  assertions this bundle does not classify.
- `tests/integration/**` — 62 tests, 48 pass, 14 fail, all the bridge's Unix socket. The ledger's
  `tests/integration/context/**` 2/2 was a subdirectory, not the suite.
- **The combined glob did not complete.** `node --test "packages/*/test/**/*.test.ts"
  "apps/*/test/**/*.test.ts"` was still running at 15 minutes and was stopped. No combined total is
  quoted anywhere in the bundle, by design.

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

