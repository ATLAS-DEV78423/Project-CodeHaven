# CP7 — the realtime lane stream: gate evidence

**Date:** 2026-10-30
**Branch:** `cp5.7-lane-manifest`
**Checkpoint:** CP7, Task 6 (the gate)
**Source SHA:** `b565f47fc2ad7ff11cdf4111ebd094640eb64eb7` (`b565f47f`, committed 2026-10-30 21:50:04 +0400)
**Working tree:** dirty. `git status --porcelain -- apps docs packages tests nextsteps.md progress.md`
returned nothing; the only dirty paths are generated `.qoder/repowiki/knowledge/` files (11 deleted, 1
modified, 1 untracked directory). No source, test or document in this bundle is uncommitted.

## Status: **three commands pass; the gate is NOT closed**

> **Correction, same day.** The gap this section names — the plan's `node:http` server and the real
> `createApiClient` were never exercised — was closed by
> `apps/desktop-extension/test/lane-stream-gate.test.ts`, which passes 7/7. §9 records the run and
> says which rows of §5 it closes. The paragraphs below are the original finding and are kept
> because they describe what was true before that file existed.

The three commands the plan names in Task 6, Step 4 all pass on this platform with no failures. But:

- **Five Task 6 requirements were not run** by these commands, and one requirement — the client never
  putting the ticket in a URL — **has no test anywhere in this tree**. The table in §5 says which.
- **The gate as implemented differs from the plan's Task 6, Step 1.** `lane-stream.test.ts` drives the
  loop through a fake `fetch` client and a `ReadableStream` the test writes into; it does not start a
  `node:http` server on `127.0.0.1:0` and does not call the real `createApiClient`. The real wire is
  exercised through the shell in `activate.test.ts`, with a fake client.
- The plan's three-frame table is only partly covered: no executed test feeds an `approval_waiting`
  frame, the finished frame is fed as `#2` not `#3`, and no executed test asserts an apply count of 3.

If this bundle is cited as "CP7's gate is closed", that overstates what ran.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, `MINGW64_NT-10.0-26300`, x86_64 (Git Bash) |
| Shell | Git Bash (`MINGW64`), commands run from the repository root |
| Node | **`v24.19.0`** — not the `v22.22.2` in `AGENTS.md` §3's baseline. The numbers below are Node 24 numbers |
| `DATABASE_URL` | **unset** (verified: `DATABASE_URL=<unset>`) |
| Editor / display | none used |
| Unix socket | none needed; the API harness binds `127.0.0.1:0` (`apps/api/test/realtime-stream.test.ts:139`) |
| Database | none used; the API suite composes memory adapters |

The Node-version difference is a finding, not a footnote: every count in this bundle was measured on a
Node major the repository's baseline table does not name. They are green here, and that is all they
show.

## 2. Authority documents

- `AGENTS.md` — the rules; §2 ("done" means a gate that was checked), §5.1 (never weaken a failing
  test), §6.2 (the Windows socket class).
- `docs/adr/ADR-0009-dedicated-durable-lane-events.md` — the durable event contract; §1 (no copy into
  `activity_events`) and §5 (a push transport may notify, and must preserve the lane cursor).
- `docs/superpowers/plans/2026-10-30-cp7-realtime-stream.md` — Task 6 (the gate) and §6 (what the gate
  cannot prove).
- Style templates: `docs/evidence/2026-10-26-cp6.1-6.2-worktrees.md`,
  `docs/evidence/2026-10-28-e8.2e-surface.md`.

## 3. Commands and results

All three were run one at a time from the repository root. **No failure text occurred in any of
them**, so none is quoted.

```text
node --test apps/desktop-extension/test/lane-stream.test.ts
  tests 12 · pass 12 · fail 0 · cancelled 0 · skipped 0 · todo 0 · duration_ms 779.8433

node --test apps/desktop-extension/test/activate.test.ts
  tests 54 · pass 54 · fail 0 · cancelled 0 · skipped 0 · todo 0 · duration_ms 781.7158

node --test apps/api/test/realtime-stream.test.ts
  tests 13 · pass 13 · fail 0 · cancelled 0 · skipped 0 · todo 0 · duration_ms 1232.9784
```

The `lane-stream` run was executed twice; the counts above are from the second run, whose full
per-test output was captured. The first run was also 12/12.

Test names observed in the `lane-stream` suite:

```text
a frame split across two reads stays buffered until the second completes it
two frames in one buffer are both parsed, and a trailing partial stays out
a comment-only frame is not an event, and a retry line is
several data lines join with a newline and the leading space is framing
a lane frame split across two reads is applied once
two lane frames in one read are both applied, in order
an activity frame is remembered as the cursor and never painted
a ready frame reports that this deployment has no lane log
a revoked frame stops the stream and does not reconnect
a 501 ticket route is unsupported, and no connection is attempted
a silent connection is aborted by the watchdog and reconnected
a retry hint below the floor is clamped, so a server cannot make the client busy-loop
```

Relevant names observed in `activate`:

```text
a live stream moves the row from its frames, and the run reads nothing of its own
a deployment with no realtime secret keeps the run's two reads, and says nothing about it
signing out closes the lane stream
```

Relevant names observed in the API suite:

```text
the lane tail is a notification read: exclusive, oldest first, bounded
a lane event appended while connected becomes a lane frame
the header ticket opens the stream, and a bad header does not fall back
ready reports whether this deployment has a lane log
a member removed while connected is CLOSED, not left to expire
a removed member is refused at subscribe, before any frame
the stream accepts only a valid ticket for its own workspace
a malformed cursor is an invalid request
the stream is unsupported without a signing key or the session surface
closing the client does not leave a poll running
```

## 4. The row moves from bytes, where it is covered

`activate.test.ts:2045` builds the real shell over a fake client, opens the stream, and writes a
`ready` frame plus a `session_started` frame. It asserts, **before** the agent's own post is released,
that the row's description is `Last event: #1 session_started · running` and its label matches
`working` — and that the surface's read count has not changed. It then writes
`session_finished(completed)` and asserts `ending === "completed"`, the description
`Last event: #2 session_finished · completed`, and `nextAction.id === "lane-completed"`, still with no
extra read. That is the plan's "the row moves on the event, with no call to `loadMissionControl`"
proof, at the shell level.

## 5. Done-when table (Task 6 requirements)

`pass` means the captured output above contains a test that asserts it. `not run` means no executed
test asserts it — the row is open even where a test exists elsewhere.

| Task 6 requirement | Result | Proof / why not |
|---|---|---|
| Standard frame 1: `session_started`/`running`/`working` `#1` moves description and label | **pass** | `activate.test.ts` — "a live stream moves the row from its frames, and the run reads nothing of its own" |
| Standard frame 2: `approval_waiting`/`waiting-approval`/`waiting` `#2` moves the label | **not run** | no executed test feeds an `approval_waiting` frame |
| Standard frame 3: `session_finished`/`completed` moves `ending` and next action | **pass** | same `activate` test — `ending === "completed"`, `nextAction.id === "lane-completed"` |
| The sequence's apply count is 3 | **not run** | no executed test counts applies; the `activate` test pins read counts, not applies |
| Duplicate frame: applies unchanged, snapshot identity unchanged | **not run** | the only test is `mission-control.test.ts:1111` "a lane frame moves the row, and a repeated sequence does not" — not among the three commands; `lane-stream.test.ts` has no duplicate case |
| Partial frame: not applied until complete, then applied once | **pass** | `lane-stream.test.ts` — "a lane frame split across two reads is applied once" |
| Reconnect: a second connection occurs and the activity cursor is carried | **pass** | "an activity frame is remembered as the cursor and never painted" (asserts `opens[1].lastEventId === "42"`); "a silent connection is aborted by the watchdog and reconnected" (asserts two opens) |
| Reconnect: a fresh ticket is minted and `onReconnect` runs once | **not run** | no executed test counts mints or `onReconnect` calls; the plan's `tickets >= 2` assertion has no counterpart |
| Revoked: `onRevoked` once, `done === "revoked"`, no reconnect | **pass** | "a revoked frame stops the stream and does not reconnect" |
| Watchdog: a silent connection is aborted and reconnected | **pass** | "a silent connection is aborted by the watchdog and reconnected" |
| `501` degrade at the client: `done === "unsupported"`, no GET, `onReady` never called | **pass** | "a 501 ticket route is unsupported, and no connection is attempted" |
| `501` degrade in the shell: the run's two reads remain, no warning | **pass** | `activate` — "a deployment with no realtime secret keeps the run's two reads, and says nothing about it" |
| Server without a signing key: the stream is unsupported | **pass** | API — "the stream is unsupported without a signing key or the session surface" |
| No credential in the stream URL — server side | **pass** | API — "a lane event appended while connected becomes a lane frame" sends `authorization` and opens a URL with no query; "the header ticket opens the stream, and a bad header does not fall back" |
| No credential in the stream URL — client side | **not run** | the real `openEventStream` (`api-client.ts:807`) is injected away in all three suites; no test anywhere in the tree constructs it |
| No Unix socket | **pass** | all three suites green on Windows; the API harness binds `127.0.0.1:0` and no suite hit `EACCES` |
| No database | **pass** | `DATABASE_URL` unset and all three suites green; the API suite composes memory adapters |

## 6. Privacy assertions observed

- **API — "a lane event appended while connected becomes a lane frame".** The passing test opens
  `${baseUrl}/v1/workspaces/${WORKSPACE}/events` with `authorization: Bearer <ticket>` and no query
  string; the lane frame has **no `id:`**, and its data is the normalized change only: `laneId`,
  `agentStatus`, and `event.{laneSequence,type}`.
- **API — "the header ticket opens the stream, and a bad header does not fall back".** A valid ticket
  in the query plus a bad header answers `401`; a header credential is not rescued by a URL one.
- **API — "the stream accepts only a valid ticket for its own workspace".** Passes; a ticket for
  another workspace is refused.
- **Client — "an activity frame is remembered as the cursor and never painted".** The activity payload
  never reaches the surface; only its `id` becomes `last-event-id` on the next connection.
- **Client — "a 501 ticket route is unsupported, and no connection is attempted".** No GET is made, so
  no credential is sent at all when the deployment cannot mint.

**Not observed:** the client's own no-credential-in-URL rule. The implementation
(`api-client.ts:807-860`) resolves the URL, refuses a different origin before building the header, and
builds the path without any credential — but that is source review. No test in this tree exercises
that function, and the plan's Task 6, Step 1 assertion `request.url.includes("ticket=") === false` has
no counterpart in the implemented gate.

## 7. What this does not prove

Copied from the plan §6:

> - **A real server.** The fake writes frames the test chose; it does not prove the Postgres
>   `changedAfter` query, the `recorded_at` tie behaviour, or that a real append and a real poll line
>   up. That needs the live adapter test, which needs `DATABASE_URL`.
> - **A real proxy.** The fake does not buffer, compress, or idle-close. The `no-transform` header and
>   the 15 s heartbeat are the mitigations; only a deployment can prove them.
> - **A real ticket lifetime.** The fake accepts any ticket. The two-minute expiry and the re-mint on
>   reconnect are proven by the client's unit logic, not by a clock.
> - **A real display.** The gate calls `deriveMissionControl` and reads the row object. It does not
>   prove that `host.setMissionControl` paints it, that the row is visible, or that a person would
>   understand it. That remains E.3.
> - **Real latency.** The fake's frames arrive in microseconds. A real event's `occurredAt` to row
>   latency, and the reconnect catch-up under a slow network, are unmeasured.
> - **That the two reads are gone in production.** The gate proves the code path does not call
>   `loadMissionControl`; it does not prove a future edit will not re-add one. The `activate` test
>   pins the call count, which is the closest a test gets.
> - **A real membership removal.** The server's recheck and close are already tested
>   (`realtime-stream.test.ts:298-335`); the client's `revoked` handling is tested against a frame,
>   not against a live removal.

New, observed in this run:

1. **The numbers are Node 24 numbers.** `AGENTS.md` §3 records the baseline on Node `v22.22.2`; this
   machine ran `v24.19.0`. No suite failed because of it, and that is the whole claim.
2. **The implemented gate is not the plan's fake server.** `lane-stream.test.ts` hand-writes bytes into
   a `ReadableStream` behind a fake `fetch` client. There is no `node:http` server, no real
   `createApiClient`, and therefore no `request.url.includes("ticket=")` assertion. The end-to-end
   composition lives in `activate.test.ts`, also over a fake client.
3. **The three-frame table is not fully covered.** `approval_waiting` is fed by no executed test; the
   finished frame is `#2`, not `#3`; and "apply count 3" is not asserted. Two of the three transitions
   are proven at the shell level; the middle one is not.
4. **The duplicate case was not run.** It is a `applyLaneChange` unit test in
   `mission-control.test.ts:1111`, outside the three gate commands. Re-running only the three commands
   would not close it.
5. **The reconnect ticket and `onReconnect` counts were not run.** A reconnect is observed; that it
   minted a fresh ticket and re-read exactly once is not asserted by anything executed here.
6. **The real `openEventStream` has no test at all** — not merely "not run": a repository-wide search
   for `openEventStream` finds only the source, the loop, and fake clients in tests. The client's
   credential-in-URL rule and its status mapping (`401`/`403`/`501`/other) are source-review claims.

## 8. How to re-run

From the repository root, on Windows 11 with Node 24 and `DATABASE_URL` unset:

```bash
node --test apps/desktop-extension/test/lane-stream.test.ts
node --test apps/desktop-extension/test/activate.test.ts
node --test apps/api/test/realtime-stream.test.ts
```

Expected, as measured 2026-10-30: 12/12, 54/54, 13/13, with 0 failures. A count that differs is a
finding; record it with its OS, Node version and whether `DATABASE_URL` was set.

To close the open rows, run the suites that hold them and add the result here:

```bash
# duplicate frame / dedupe / row fields (Task 4 unit; not part of Task 6's three commands)
node --test apps/desktop-extension/test/mission-control.test.ts

# the ticket-mint header/URL rule (does NOT test the stream GET)
node --test apps/desktop-extension/test/api-client.test.ts
```

The client credential-in-URL row cannot be closed by re-running: no test exercises the real
`openEventStream`. Writing that test is open work, and this bundle does not claim it.

## 9. Revision — the gate as Task 6 specified it, 2026-10-30

**Source SHA when this section was added:** the working tree after `docs: B.3, the composition, and a
plan step that could not work` (`1456e560`) plus the B.4/B.5 commits; the new test file is uncommitted
at the time of writing and this bundle does not pretend otherwise.

**New file:** `apps/desktop-extension/test/lane-stream-gate.test.ts` — a `node:http` server on
`127.0.0.1:0`, the real `createApiClient`, the real `startLaneStream`, the real
`missionControlFromWire` / `applyLaneChange` / `deriveMissionControl`.

**Command and result** (Windows 11, Node `v24.19.0`, `DATABASE_URL` unset, no Unix socket):

```text
node --test apps/desktop-extension/test/lane-stream-gate.test.ts
  tests 7 · pass 7 · fail 0 · cancelled 0 · skipped 0 · duration_ms 1103.5795
```

The seven test names, each executing one Task 6 case:

```text
three frames in order move one row from bytes, and no request URL carries the ticket
a duplicated frame changes neither the apply count nor the snapshot
a partial lane frame is buffered until its bytes complete it, then applied once
a dropped connection mints a fresh ticket, reconnects once, and does not re-apply
a revoked frame stops the stream once, and no ticket is minted afterwards
a silent connection is aborted by the idle watchdog and reconnected
a 501 ticket route degrades to unsupported with no stream attempt
```

### Rows of §5 this closes

| §5 row | Was | Now | Proof |
|---|---|---|---|
| `approval_waiting` frame moves the label | not run | **pass** | "three frames in order …" asserts description contains `#2` and label contains `waiting` |
| The sequence's apply count is 3 | not run | **pass** | same test asserts `applies === 3` |
| Duplicate frame changes nothing | not run | **pass** | "a duplicated frame changes neither the apply count nor the snapshot" |
| Reconnect mints a fresh ticket and `onReconnect` runs once | not run | **pass** | "a dropped connection mints a fresh ticket, reconnects once, and does not re-apply" asserts `tickets >= 2`, `onReconnect === 1`, `applies === 1` after replay |
| No credential in the stream URL — client side | not run | **pass** | every GET is asserted on arrival: `authorization === "Bearer t"` and `url.includes("ticket=") === false`; this is the real `openEventStream` path |
| Revoked stops once, no later mint | pass | **pass** (now also `done === "revoked"` and a mint count) | "a revoked frame stops the stream once …" |
| Partial frame | pass | **pass** (now over a real HTTP body, not a hand-written `ReadableStream`) | "a partial lane frame is buffered …" |

**Still not proven by this gate:** the plan §6 limitations stand unchanged — a real Postgres
`changedAfter`, a real proxy, a real ticket clock, a real display, latency, and a live membership
removal. The new file also does not replace the three commands above; it adds the composition they
lacked.

### What changed in this bundle's own claims

The §7 observations 2–6 are now historical: the plan's fake server exists, the three-frame table is
executed in full, the duplicate and reconnect counts are asserted, and the real `openEventStream` has
a test. Observation 1 stands: every number here is a Node 24 number, not the Node 22 baseline in
`AGENTS.md`.
