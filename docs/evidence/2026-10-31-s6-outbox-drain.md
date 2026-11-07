# S6 — the outbox drain and notifications: gate evidence

**Date:** 2026-10-31
**Branch:** `cp5.7-lane-manifest`
**Slice:** S6 (the roadmap's CP7.5 outbox consumer + CP7 notifications, data half)
**Source SHA:** `0dec8439e5497596af80aada6e832f16004c7030` (`0dec8439`)
**Working tree at measurement:** 71 dirty paths, all generated: `.qoder/repowiki/**` (regenerated docs),
`.superpowers/sdd/.gitignore`, and ~64 files whose only difference is CRLF (`core.autocrlf=true`);
`git diff --numstat` over them returns `0 0`. No source, test or document this bundle relies on is
uncommitted except this file.

## Status: **the data half closes; the display half and three properties do not**

Two claims are held by executed tests on this machine:

1. **The queue has both ends.** `POST /v1/workspaces/:id/memory` writes a `memory.proposed` activity
   event and an outbox row; `GET /v1/workspaces/:id/notifications` claims, projects, inserts and
   returns the recipient's row. The route suite proves the whole chain in one test, and removing the
   drain makes three of its four tests fail (§4).
2. **Per-recipient isolation holds live.** A row is visible to its recipient and to nobody else, at the
   policy level (`§5`, measured in a throwaway schema) and over HTTP (`§4`, a same-tenant editor gets
   an empty list while the owner gets one row).

Three things this bundle does **not** claim:

- **Nothing paints a notification.** There is no surface. CP7's notifications are half-done, and the
  half that is done is the half a person cannot see (§8.6).
- **Delivery is triggered by a read**, so a workspace nobody touches delivers nothing until somebody
  does. That is a latency, not a loss, and it is a consequence of ADR-0002 rather than an oversight
  (§8.2).
- **`memory.approved` notifies nobody.** The approved payload names the approver, so the proposer
  cannot be addressed without a lookup this slice does not do (§8.1).

If this bundle is cited as "CP7.5 is done", that is right for the outbox's debt and wrong for
notifications as a feature.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, `MINGW64_NT-10.0-26300`, x86_64 |
| Shell | Git Bash (`MINGW64`), commands run from the repository root |
| Node | **`v22.22.2`** — the baseline in `AGENTS.md` §3. (The CP7 bundle ran Node 24; these numbers are baseline numbers.) |
| `DATABASE_URL` | **unset** in the shell (`DATABASE_URL=<unset>`), set explicitly per command for the live runs |
| Database | embedded Postgres 16.14 on `127.0.0.1:55432`, database `codehaven_test`, role `codehaven` with `rolsuper` false and `rolbypassrls` false |
| Editor / display | none used |

Every live suite below really connected: `apps/api/test/**` reports **0 skipped** with `DATABASE_URL`
set, and reports skips without it. A skipped live suite is the failure mode this row exists to rule
out.

## 2. Authority documents

- `AGENTS.md` — §2 ("done" means a gate that was checked), §5.1 (never weaken a failing test), §6.2
  (the Windows socket class).
- `docs/adr/ADR-0002` — no `BYPASSRLS`, no `security definer`, no superuser, no new GUC. The reason
  the drain is triggered by a read (§8.2).
- `docs/adr/ADR-0005` — the transaction lives in the port, the rule in the domain; the outbox's debt.
- `docs/superpowers/plans/2026-10-31-s6-outbox-drain-and-notifications.md` — the tasks, and Task 8's
  required list of what the bundle must not claim.
- `.superpowers/sdd/2026-10-31-s6-outbox-drain-and-notifications/progress.md` — the 20 rulings,
  including the two whose numbers this bundle corrects (§7).
- Style templates: `docs/evidence/2026-10-30-cp7-realtime-stream.md`,
  `docs/evidence/2026-10-31-s4-close-cp6.md`.

## 3. Commands and results

The three build gates, exit codes read **without a pipe**:

```text
node node_modules/typescript/bin/tsc --build                 → build=0
node node_modules/typescript/bin/tsc -p tsconfig.test.json   → test-tsc=0
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
                                                             → Checked 380 files. No fixes applied. exit 0
```

`tsc --build` writes `dist/`, which is ignored and untracked here (`git ls-files | grep '/dist/'`
returns exactly one path, the vendored `vscode/test/monaco/dist/core.html`). Measured after the build:
no tracked file became dirty. So "`dist/` is gitignored *and* tracked" in the ledger is half stale —
what is tracked is a vendored HTML file, not build output.

Package suites, no database needed:

```text
node --test "packages/contracts/test/**/*.test.ts"            tests 299 · pass 299 · fail 0 · skipped 0
node --test "packages/collaboration-domain/test/**/*.test.ts"  tests 301 · pass 301 · fail 0 · skipped 0
node --test "packages/memory-core/test/**/*.test.ts"           tests  76 · pass  76 · fail 0 · skipped 0
node --test "packages/agent-core/test/**/*.test.ts"            tests  71 · pass  71 · fail 0 · skipped 0
node --test "packages/context-core/test/**/*.test.ts"          tests  44 · pass  44 · fail 0 · skipped 0
node --test "packages/index-core/test/**/*.test.ts"            tests  83 · pass  83 · fail 0 · skipped 0
```

`packages/db`, both ways — the difference is the baseline, and it is named in §6:

```text
DATABASE_URL unset  tests 53 · pass 48 · fail 0 · skipped 5
DATABASE_URL set    tests 53 · pass 48 · fail 5 · skipped 0
```

The API, live:

```text
DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"  tests 162 · pass 162 · fail 0 · skipped 0
DATABASE_URL=… node --test "apps/api/test/**/*.test.ts"        tests 588 · pass 588 · fail 0 · skipped 0
                                                               duration_ms 33180.793
```

The two app suites this slice did not touch, measured so the baseline is complete rather than implied:

```text
node --test "apps/local-agent-bridge/test/**/*.test.ts"   tests 123 · pass  83 · fail 38 · skipped 2
node --test "apps/desktop-extension/test/**/*.test.ts"    tests 406 · pass 389 · fail 17 · skipped 0
```

The bridge's 38 are the socket and POSIX-mode classes (§6); the extension's 17 are the socket class.

**The combined glob was attempted and did not complete.** `node --test "packages/*/test/**/*.test.ts"
"apps/*/test/**/*.test.ts"` was still running at 15 minutes and was stopped. The per-suite numbers
above are what this bundle stands on, each exact and each with its own command; no combined total is
quoted, because the only way to produce one here would be to add up counts taken from different runs —
which is the defect §7.1 of `progress.md` records having made four times.

The notification suites on their own, with their test names — this is the table §5 refers to:

```text
packages/collaboration-domain/test/notifications.test.ts — 5/5
  a shared proposal reaches the owners who must approve it
  a private-scope payload is refused by the contract, so it notifies nobody
  an event type the projection does not know is zero recipients, never a throw
  a payload that does not parse is zero recipients, not a crash
  a workspace with no owners notifies nobody, and does not invent one

apps/api/test/notifications.test.ts — 8/8
  a shared proposal notifies the owners and the row is delivered once
  the same event twice writes one notification
  a projection that throws is a failed delivery with a backoff, not a crash
  an event that keeps failing is abandoned rather than retried forever
  an unknown event type is delivered with no notification
  a list returns only the caller's notifications, newest first
  marking read is idempotent and refuses another person's row
  a read through the wrong workspace is refused, and the row is left unread

apps/api/test/adapters/postgres-notifications-live.test.ts — 2/2 (live)
  the same (recipient, event) twice is written then duplicate, and one row exists
  a read keeps the first timestamp, and only its recipient can set it

apps/api/test/adapters/postgres-outbox-live.test.ts — 6/6 (live)
  two drains take disjoint batches
  a row another transaction holds is skipped, not waited for
  a claimed row is invisible until its lease expires
  a failed row is claimable again once its backoff has passed
  a delivered row is never claimed, and a claimed one is released on delivery
  an abandoned row is terminal and carries its last code

apps/api/test/notification-routes.test.ts — 4/4
  the list drains the workspace and returns only the caller's rows
  a same-tenant editor sees an empty list
  the recipient acknowledges their own notification and another member gets not found
  a caller from another workspace is refused
```

`packages/db/test/policies.test.ts` includes the static, database-free assertion
`notifications permits exactly append, read and acknowledge`; it passes in the 48 above.

## 4. The chain, and the mutation that shows the test holds it

`apps/api/test/notification-routes.test.ts` seeds **through the producer**, not by writing the outbox
by hand. `POST …/memory` is what enqueues, so a passing list test means the producer, the queue, the
claim, the projection, the insert and the route all worked in one run. Hand-seeding would have left
the two links that were missing until Task 5b untested.

The count is not the evidence. The evidence is what happens when the delivery is removed:

| Mutation | Result |
|---|---|
| `await caller.service.drain(…)` deleted from `GET …/notifications`, nothing else changed | **1/4 pass.** Tests 1, 2 and 3 fail; test 4 (`a caller from another workspace is refused`) still passes |
| Restored | 4/4 |

Test 4 surviving is the part that makes this a proof rather than a coincidence: it is a `403` from
`authorize` before anything is delivered, so a mutation to delivery *should* leave it standing. A run
where all four failed would have shown a broken harness; a run where all four passed would have shown
the drain was never the delivery.

The per-person guarantee is the second test, and it is the only thing holding it. The table's policies
isolate **tenants**, not people — the insert policy is the workspace's, because the consumer writes rows
for other people. So "a member may read here" is the matrix's answer, and "this row is yours" is the
recipient predicate in the query. The owner's read drains and returns one row; the editor's read of the
same workspace returns none, in the same test, in that order.

## 5. Claims → proof

`pass` means an executed test on this machine asserts it. `measured` means a probe rather than a test;
the probe is quoted.

| Claim | Result | Proof |
|---|---|---|
| `readAt` is required-nullable, not optional | **pass** | route test 1 parses the body with `notificationListResultSchema` and asserts `readAt === null`; the port leaves it `undefined`, so a missing conversion fails to parse rather than shipping a guess |
| The contract exports are pinned | **pass**, mutation-checked | `packages/contracts/test/index.test.ts` "the barrel exports exactly the public names"; removing `memoryContentPayloadSchema` from `PUBLIC_NAMES` makes it fail and name the export (ruling 8) |
| A list is bounded | **pass** | `notificationListResultSchema` carries `.max(NOTIFICATION_PAGE_LIMIT)`, and Task 1's test exercises the limit and limit+1 cases (ruling 3) |
| The projection is total | **pass** | `an event type the projection does not know is zero recipients, never a throw`; `a payload that does not parse is zero recipients, not a crash` |
| A private-scope event notifies nobody | **pass** | `a private-scope payload is refused by the contract, so it notifies nobody` — the rule lives in the contract's `superRefine`, and the projection has no second copy of it |
| Duplicate delivery writes one row | **pass** | `the same event twice writes one notification` (service), `the same (recipient, event) twice is written then duplicate, and one row exists` (live) |
| A failing row backs off, then is abandoned | **pass** | `a projection that throws is a failed delivery with a backoff, not a crash`; `an event that keeps failing is abandoned rather than retried forever` |
| A claim does not wait on a held row | **pass** | `a row another transaction holds is skipped, not waited for` — a lock-holder under a 2 s timeout, replacing a test that could not see contention (ruling 16) |
| A lease expires and the row returns | **pass** | `a claimed row is invisible until its lease expires`; `a failed row is claimable again once its backoff has passed` |
| The queue has a producer | **pass** | `POST …/memory` returns 201 and the drain then finds the row (route tests 1–3); Task 5b's test reads back exactly one pending outbox row whose event is `memory.proposed` with `sessionId` undefined |
| 0018 is one policy per command, forced | **pass** + **measured** | static: `notifications permits exactly append, read and acknowledge`. Live: `pg_policy` lists commands `r`, `a`, `w` and no delete; `pg_class` reports `relrowsecurity` and `relforcerowsecurity` both true |
| Per-recipient isolation at the policy level | **measured** | in a throwaway schema as `codehaven`: `user_id = A` → 1 row, `user_id = B` → 1 row, `workspace_id` alone → **0 rows**, A updating B's row → rowCount **0**, a tenant-context insert persists |
| Per-recipient isolation over HTTP | **pass** | route test 2 (editor sees none, owner sees one) |
| An acknowledgement cannot cross tenants | **pass** | service test `a read through the wrong workspace is refused, and the row is left unread`; route test 3 (`not_found`, and identical to an absent id) |
| An acknowledgement is audited as a decision, not content | **pass** | route test 3 asserts `metadata === { kind: "memory.review" }` and `targetId === undefined`, twice — the second POST is a no-op on `read_at` and a second audit row |
| The consumer is built over the *same* activity port as the producer | **pass** | `apps/api/test/composition.test.ts` "the composition root builds the consumer over the ports the producer writes through" — asserts `activity: ports.activity`, which is the only thing that would catch a second instance (the silent empty list, one layer up) |
| No new privilege was introduced | **measured** | every live probe ran as `codehaven` with `rolsuper` false and `rolbypassrls` false; no `security definer` in 0018; no new GUC |

## 6. The Windows baseline, by test name

Counts move between runs of the same tree, so the baseline is a list of names and a cause, not a
number. Every failure below is reproduced by a one-line probe, quoted where it exists.

**`packages/db`, 5 failures with `DATABASE_URL` set** — all `spawn psql ENOENT`, no `psql` binary on
this machine:

```text
lane_events refuses what ADR-0009 says it refuses        (packages/db/test/lane-events.test.ts)
the migrations apply to an empty database
duplicate memberships and unknown workspaces are rejected
the control plane refuses what it claims to refuse
workspace A's context hides workspace B's rows and refuses B's writes
```

Observed body, for the first: `error: 'psql could not run insert lane-events user: spawn psql ENOENT'`.

**`tests/integration`, 14 failures of 62** — all the bridge suites, all the same cause. The bridge
listens on a **Unix domain socket path** (`apps/local-agent-bridge/src/main.ts:246`,
`server.listen(socketPath)`), and this platform refuses to bind one. The bridge masks the code on
purpose (`main.ts:262`, "a system error carries a filesystem path in its message"), so the failure
reads only:

```text
the bridge exited before it reported a session file: {"errorClass":"Error",…,"event":"bridge.startup.failed"}
the bridge could not start
```

`errorClass: "Error"` is the whole clue, and it is checked rather than assumed — the probe:

```text
node -e "net.createServer().on('error',e=>console.log(e.code,e.name)).listen(<tmp>/x.sock, …)"
  → EACCES Error
```

`EACCES` with `name === "Error"` is exactly what the bridge would log.

**`apps/desktop-extension`, 17 failures of 406** — the same class, and this time the code is not
masked, because the test binds the socket itself:

```text
listen EACCES: permission denied C:\Users\Stanley\AppData\Local\Temp\codeh…\session\bridge.sock
```

Seventeen distinct error lines, all that one. The failing names are the bridge-client group:
`connectBridge resolves against a valid session file…`, `launchProcess …`, `gitStatus …`,
`Git/worktree client methods round-trip…`, `an agent streams stdout and its exit…`, and the frame-limit
and contract-validation cases that share the same harness.

**`apps/local-agent-bridge`, 38 failures of 123** (2 skipped) — the socket class and the POSIX-mode
class, plus their aftermath. Counted by the error token rather than by test name, because one failure
can carry several lines: 20 carry `EACCES`/`listen EACCES`, 10 carry `EPERM` (POSIX `0600`/`0700` modes
and symlinks, which this filesystem does not honour), 5 are `the bridge never printed its session file`
— the socket failure arriving as a timeout — and 1 is `EBUSY` on a temp directory, a third Windows
class. The remainder are strict-equality assertions inside the same suites; this bundle does not
classify them, and says so rather than assigning them to a class they were not measured to be in.

The Unix-socket class is the one `AGENTS.md` §6.2 names, and it grows with every new socket test. It
is recorded here by name so a later reader does not re-diagnose it, and it is **not** a licence to
excuse a *non*-socket failure: the two traps this project has already mistaken for environment limits
(`#findWorktree`'s `path.resolve` against git's `C:/…`, and `migrations.test.ts`'s `\(\n` against a CRLF
checkout) were both real bugs.

## 7. Corrections to this slice's own earlier numbers

The ledger is the record, and three of its numbers were wrong in a way worth naming, because each one
was a count over a subset presented as a count over the whole:

1. **"The four `packages/db` failures"** (ruling 4). The gate line says
   `packages/db/test/{policies,migrations}.test.ts` — two files. The package has **five** psql
   failures; the fifth is `lane_events refuses what ADR-0009 says it refuses` in a file that gate never
   ran. The *cause* ruling 4 names is right; the number was a subset's.
2. **"`tests/integration/context/**` — 2/2"**. True, and not the integration suite. The whole
   `tests/integration/**` is **48/62**, and the 14 are the bridge's socket class.
3. **The desktop extension was never measured in this slice.** It is **389/406**, 17 socket failures.
   This bundle measured it rather than assuming a background run had.

None of the three changes a verdict about S6: no S6 commit touches the bridge, `packages/db`'s psql
path, or the extension's socket binding. What they change is how much a reader should trust a count
in the ledger that does not name its glob.

## 8. What this does not prove

The six the plan requires, then the ones this run added.

1. **`memory.approved` notifies nobody.** The approved payload names the approver, not the proposer, so
   the proposer cannot be addressed without a lookup this slice does not do. A person who proposes a
   memory and has it approved is told nothing.
2. **Delivery is triggered by a read.** `outbox_events` is under forced RLS with no `BYPASSRLS`, no
   `security definer` and no tenant enumeration — ADR-0002 rejected all three — so no background loop
   can ask which workspaces have pending rows. A workspace nobody touches accumulates pending rows and
   delivers them the next time anyone reads. Latency, not loss; unmeasured, because nothing here runs
   for a while.
3. **Per-person isolation is the query's, not the table's.** The select policy is on `recipient_id` via
   `codehaven.user_id`; the insert policy is the tenant's, because the consumer writes for other
   people. One `GET` therefore runs a claim in a workspace context and a list in a user context — two
   transactions. The tests hold both halves, but the design means a future query that forgets
   `recipient_id` is a silent leak that no policy catches. Route test 2 is the guard, and it is a
   guard, not a constraint.
4. **No second process was actually run.** The claim protocol is proven by two concurrent
   `claimPending` calls over one pool and by a real lock-holder in another transaction. That is the
   same contention; it is not two API processes, two pools, or a crash mid-drain.
5. **`retryDelayMs` is a ceiling, not a schedule.** A poison event costs one failed delivery per
   backoff until `MAX_ATTEMPTS` abandons it. The abandonment is tested; the timing is not, and the
   constant is untested against a clock.
6. **Nothing paints a notification.** No surface reads these rows. CP7's notifications are the data
   half; the review-queue UI is a display task and belongs to the UI lane.

Added by this run:

7. **The best-effort drain is untested.** The route wraps `drain` in a `try`/`catch` so a queue failure
   does not cost the caller their list. No test makes `claimPending` or `listOwners` throw. The
   behaviour is source review; the *reason* it is written that way (a failed delivery is already on the
   row as `last_error_code`) is real, but the wrapper's effect is not executed.
8. **The drain's own failure path can fail** (ruling 19). `markFailed` inside the `catch` is itself a
   write that can throw; the batch then stops and the rows behind it wait out the 30 s lease. Written
   down rather than claimed impossible, and not exercised.
9. **The notification's `kind` vocabulary has one member.** `notificationKindSchema` is
   `["memory.review"]`. The projection is total, so an unknown type is zero recipients — which means a
   second event type added to the vocabulary without a projector branch is *silently* zero recipients,
   not an error. The totality rule is a safety property and a silent-failure surface at once.
10. **The 588 is a count over this tree at this SHA.** It includes the live suites only because
    `DATABASE_URL` was set; without it those suites skip and the number is smaller but equally green.
    Any count in this bundle is a 2026-10-31, Node `v22.22.2`, Windows 11 number.

## 9. How to re-run

From the repository root, Windows 11, Node `v22.22.2`:

```bash
# the three build gates (exit codes read without a pipe)
node node_modules/typescript/bin/tsc --build; echo "build=$?"
node node_modules/typescript/bin/tsc -p tsconfig.test.json; echo "test-tsc=$?"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .; echo "biome=$?"

# the live suites, which skip without this
export DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test

# the notification surface
node --test "apps/api/test/notification-routes.test.ts"
node --test "apps/api/test/notifications.test.ts"
node --test "apps/api/test/adapters/postgres-notifications-live.test.ts"
node --test "apps/api/test/adapters/postgres-outbox-live.test.ts"
node --test "packages/collaboration-domain/test/notifications.test.ts"

# the whole API, which is the 588
node --test "apps/api/test/**/*.test.ts"
```

Expected, as measured 2026-10-31: `build=0`, `test-tsc=0`, biome exit 0 over 380 files; the five
notification suites 4/4, 8/8, 2/2, 6/6, 5/5; the API 588/588 with **0 skipped**.

A count that differs is a finding. Record it with the OS, the Node version, and whether
`DATABASE_URL` was set — the last one changes the number without changing the verdict.

To reproduce the mutation in §4, delete the `drain` call from the `GET …/notifications` case in
`apps/api/src/server.ts` and re-run the route suite: 1/4 should pass, and the survivor should be
`a caller from another workspace is refused`. If all four pass, the drain was never the delivery.
