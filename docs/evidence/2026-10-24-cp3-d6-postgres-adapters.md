# D6 — the Postgres adapters: evidence bundle

**Date:** 2026-10-24
**Checkpoint:** CP3 — the durable control plane, wave **D6**
**Authority:** `docs/superpowers/plans/2026-10-24-cp2-proof-to-memory-persistence.md`, wave D6;
`docs/adr/ADR-0005-where-the-transaction-lives.md` for the four atomicity decisions
**Decision:** D6 is done. The four debts the memory adapters exposed are closed by statements that
ran, and one live run found a defect in code D6 did not write — recorded in §5 rather than quietly
fixed.

## What this document is

One row per obligation: what was owed, the test that carries it, and the result that test produced
on the date above. Nothing here is a status assertion. Every number below is the output of a command
run on this machine against a real database.

## The environment these ran in

| | |
|---|---|
| Machine | Windows 11 development machine |
| Node | 26.x, `node --test` (the only test runner this repo uses) |
| Postgres | **16.14**, `@embedded-postgres/windows-x64`, listening on `127.0.0.1:55432` |
| Role the suites connect as | `codehaven` — `rolsuper = false`, `rolbypassrls = false` |
| `DATABASE_URL` | `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` |

The role shape is the load-bearing part. `force row level security` (migration 0005) binds the table
owner too, so only a superuser or a `BYPASSRLS` role escapes the policies. A superuser would make
every policy assertion below pass while proving nothing. `select rolsuper, rolbypassrls from
pg_roles where rolname = current_user` returned `false, false`.

**This is the first time the control-plane adapters have been run against a database at all.** Before
today no `sessions`, `lanes`, `plan_steps`, `step_dependencies`, `activity_events` or `outbox_events`
row had ever been written by this codebase.

---

## 1. The adapters exist, and are the only writer of their tables

`apps/api/src/adapters/postgres-sessions.ts` (SessionPort, LanePort),
`postgres-plan.ts` (PlanPort), `postgres-activity.ts` (ActivityPort), composed into
`createPostgresPorts` as `sessions`, `lanes`, `plan`, `activity` and a `collaboration` group shaped
for `createApiServer`'s `sessionPorts`.

Every statement runs inside `inWorkspace`, because all six tables are policed and a statement without
`codehaven.workspace_id` matches zero rows and reports success — the defect `revokeInvitation` once
shipped with.

```
DATABASE_URL=… node --test apps/api/test/adapters/postgres-collaboration.test.ts
```

**Result:** 32 tests — **32 pass, 0 fail**. These prove the statement shape with a recording pool: the
transaction envelope, the parameters, which statement runs on the pool versus the client, and the
order of lock → read → insert.

## 2. The four debts

> **1. `activity.append` must be one transaction.**
> **2. A session create writes two rows, and they must land together.**
> **3. The plan's cycle check is a read followed by an insert.**
> **4. `outbox_events` has no consumer and no claim protocol.**

| Debt | How it is closed | Test that carries it |
|---|---|---|
| 1 | `pg_advisory_xact_lock(hashtextextended(workspace_id, 0))` before any read; allocation and the `session_sequence` check inside the same transaction | `the activity log allocates a gapless workspace sequence under concurrency` — five concurrent appends, five connections, sequences exactly `[1,2,3,4,5]`, no 23505 and no gap |
| 2 | `createSession(session, creator)` — the port cannot write the first row alone; the adapter writes both in one transaction | `createSession writes the session and its creator in one transaction` (both inserts on the client, `begin`/`commit` around them) and `a refused session create writes neither row` (a duplicate id leaves the participant count at 1) |
| 3 | `addDependency(edge, createsCycle)` — the adapter locks the session's `plan_steps` rows, reads the edge set, calls the rule, inserts | `two opposite edges cannot both be stored` — concurrent, real predicate, result is exactly one `added` and one `cycle`; and `the cycle check runs inside the insert's transaction` |
| 4 | **Named, not installed.** `append` writes the queue row; `markDelivered`/`markFailed` move it; nothing claims a batch. The adapter header states the shape a second process needs (`for update skip locked`) and why writing it now would be an untestable protocol | `the outbox moves a row forward and refuses to move a delivered one` |

ADR-0005 records all four, with the alternatives that were rejected — including "retry on 23505",
which would burn a sequence number per collision and turn a gapless log into a gappy one.

```
DATABASE_URL=… node --test apps/api/test/adapters/postgres-ports-live.test.ts
```

**Result:** 28 tests — **28 pass, 0 fail, 0 skipped** (13 pre-existing + 15 for the control plane).

## 3. Two clients against one database

The CP3 exit gate's missing words. Before D6 they meant "two service instances sharing a Map"; now
they mean two objects that share nothing but a database.

```
DATABASE_URL=… node --test apps/api/test/adapters/postgres-two-clients-live.test.ts
```

**Result:** 3 tests — **3 pass, 0 fail.**

| Test | What it establishes |
|---|---|
| `two clients create, join, conflict, replay and rebuild from one database` | A creates a session, B reads it with its own pool, B joins, A plans a step, A wins version 1→2, **B's write against version 1 is refused carrying the row that won**, B appends an event, A replays it from cursor 0, A's pool is ended, a fresh client rebuilds the session, both participants, the step at version 2 and the log |
| `ending the session is visible to both clients and refuses further plan work` | state is one row, not two copies: a close through B is what A reads, and it refuses new plan work through A |
| `a removed member's next request is refused by both clients` | the live-membership rule survives the port boundary: a removal through A's adapter denies B on its next request |

What this does **not** claim: the outbox is still not drained. The queue row is written and stays
`pending`, which is D5's correction — a stream keeps its own cursor and cannot honestly mark an event
delivered for a fan-out it did not perform.

## 4. Nothing regressed

```
node node_modules/typescript/bin/tsc --build                      # clean
node node_modules/typescript/bin/tsc -p tsconfig.test.json        # clean
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .   # clean, 208 files
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
```

| Command | Without `DATABASE_URL` | With `DATABASE_URL` |
|---|---|---|
| package + app | 1206 tests — **1127 pass, 37 fail, 42 skip** | 1206 — **1164 pass, 41 fail, 1 skip** |
| integration | 58 — 44 pass, 14 fail | unchanged (not database-gated) |

The 37 failures are the bridge suite: it binds a Unix domain socket and asserts POSIX `0600`/`0700`,
which Windows refuses. The 4 additional failures with a database are `packages/db`'s `psql`-driven
tests — **`spawn psql ENOENT`**, no `psql` binary on this machine. All four messages were captured and
are the same cause. Neither set is a regression, and neither may be weakened to make a Windows run
green.

The 41 un-skipped tests are 28 live port tests + 3 two-client tests + 10 `packages/db` tests, of which
31 pass and 10 hit the missing binary.

## 5. A defect found by running it — in code D6 did not write

`StoredDevice.removedAt` is the **only** thing that kills an access token when a membership is removed
(`isInactive` in `auth/tokens.ts`). The Postgres device adapter read it with a `left join memberships`
issued on the pool, outside any tenant context. `devices` carries no policy, but `memberships` does —
so under `force row level security` the join matched nothing, `removed_at` came back `null` on every
row, and **a removed member's access token stayed valid until it expired**.

Nobody saw it because `apps/api/test/adapters/postgres.test.ts` had never run against a database. It
does now, and its own fixture was the second thing wrong: it inserted `memberships` on the pool, which
a non-superuser refuses with `42501`. Both are fixed:

- the fixture seeds inside the workspace context;
- the adapter reads the device, then reads its membership under `codehaven.user_id`
  (`memberships_self_read`, 0007), and `listDevicesForUser` keeps the join under that same setting.

```
DATABASE_URL=… node --test apps/api/test/adapters/postgres.test.ts
```

**Result:** 6 tests — **6 pass, 0 fail** (was 5 fail / 1 pass before the fix). The test that carries
the claim is `a device whose membership was removed surfaces removedAt`, which also asserts that
`tokens.verifyAccess` returns `undefined` for that device.

`ports.ts` said "every method maps to one statement … without a transaction or a second lookup". That
was never true, and the doc now says so: the removal time costs a second read, and the alternative
(a `security definer` function or a `BYPASSRLS` role) is what ADR-0002 rejected.

## 6. What this does not prove

- **No process runs the adapters.** `createPostgresPorts().collaboration` is exactly the
  `sessionPorts` shape `createApiServer` takes, but no entry point in this repository constructs the
  server from a database. The composition is one line away and untested as a composition — the
  two-client suite builds the services directly rather than through `createApiServer`.
- **No HTTP request has been served from Postgres.** The routes are proven over memory ports; the
  adapters are proven directly. The join between the two is the missing piece of CP3's exit gate, and
  so is the SSE revocation clause over a durable log.
- **The outbox has no consumer**, by decision (§2, debt 4).
- **CI has still never run.** These commands ran on this machine. `.github/workflows/ci.yml` supplies
  `postgres:16` and a non-superuser role; that job has not executed.
- **`packages/db`'s `psql` tests were not exercised here** — no binary. They were the only thing
  `DATABASE_URL` made worse, and only by failing loudly.
