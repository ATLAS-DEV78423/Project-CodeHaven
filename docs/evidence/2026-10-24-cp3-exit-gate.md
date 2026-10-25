# CP3 exit gate — evidence bundle

**Date:** 2026-10-24
**Checkpoint:** CP3 — session, plan, lanes, activity, realtime
**Authority:** `references and planning/development-roadmap-and-checkpoints.md` §8, "CP3 exit gate"
**Decision:** **all six criteria are met.** Presence landed on 2026-10-24 (§3) and Mission Control landed
the same day (§4), so nothing in this gate is open. One caveat is recorded rather than hidden: §4's
criterion is met, but CP3.5's own check — two desktop clients seeing shared state — needs an API
credential the extension does not have until the identity wave. Every met criterion is proven by a
command that ran over HTTP against PostgreSQL; this bundle says which is which, because a gate closed by
a status table is the failure mode this project already paid for once.

## What this document is

One row per exit-gate criterion: the criterion verbatim, the command that proves it, the result that
command produced, and — where a clause is not met — what is missing and where it is planned.

## The environment these ran in

| | |
|---|---|
| Machine | Windows 11 development machine |
| Node | 26.x, `node --test` |
| Postgres | **16.14**, `@embedded-postgres/windows-x64`, `127.0.0.1:55432` |
| Role | `codehaven` — `rolsuper = false`, `rolbypassrls = false` |
| `DATABASE_URL` | `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` |

The suite that carries this gate is `apps/api/test/cp3-exit-gate-live.test.ts`. It starts **two real
servers**, each with its own pool and its own adapter set, over **one** database, and drives them with
two bearer tokens and a live SSE subscription. Two servers rather than one because "two clients" is the
gate's subject and two clients of one in-process server still share a process; two pools over one
database is what two processes look like from the database's side.

```
DATABASE_URL=… node --test apps/api/test/cp3-exit-gate-live.test.ts
```

**Result:** 5 tests — **5 pass, 0 fail**, stable across repeated runs.

---

## 1. Two clients create/join one session, see participants and lanes, edit a shared plan with conflict detection, and comment

> Two clients create/join one session, see participants and lanes, edit a shared plan with conflict
> detection, and comment.

**Status: met.**

| Test | What it establishes |
|---|---|
| `two processes: create, join, lane, plan conflict, and a replay that agrees` | A creates the session on process one; **B reads it on process two**; B joins (`201`, two participants, B's role `editor`); B joins a lane and **A's lane list shows B's lane**; A creates a plan step at version 1; A updates it to version 2; **B's update against version 1 is `409` with `details.currentVersion: 2` and the winning row in `details.step`** |
| the same test, comment half | **B comments on the step at version 2** (`201`, `anchorState: "anchored"`); **A reads the comment on the other process**; A moves the step on; **B's re-read reports `anchorState: "outdated"`** |
| `a comment is created, listed and resolved over HTTP` | the full lifecycle: create `201`, list `200`, resolve `200`; resolved comments hidden by default and visible with `includeResolved=true` |
| `a viewer may read the comments and not write one` | `GET` `200`, `POST` `403` |
| `collaboration-comments.test.ts` (19 tests) | the anchor rules: `anchored` / `outdated` / `orphaned` for each kind, an anchor from another session is `not_found`, a comment survives the step it was about |

The conflict response carrying the winning row is the part that matters: the product rule is "no silent
overwrite, conflicts preserve both sides", and a bare `409` cannot preserve anything.

**Why the comment half is a real design decision and not a CRUD table.** A comment is a record of what
somebody said about something at a moment. The anchor therefore stores the version it was written
against, and `anchorState` is **derived on read**, never stored — a stored state is wrong the moment
the target moves, and moving is exactly what a comment has to survive. The anchor columns carry **no
foreign key**: `on delete cascade` would delete the review along with the step, and `on delete set
null` would leave a remark about nothing. Both destroy the record. `docs/db`'s migration 0011 records
that reasoning from the schema's side.

## 2. Durable events replay after disconnect and repair duplicate, reorder, delay, and sequence-gap scenarios

> Durable events replay after disconnect and repair duplicate, reorder, delay, and sequence-gap
> scenarios.

**Status: replay and gap reporting are met over HTTP. The repair vocabulary is proven in the domain,
not re-proven over HTTP.**

| Test | What it establishes |
|---|---|
| `an event appended by one process reaches a stream held by the other, and resumes after a drop` | an event appended through **process two's** port is delivered to a stream held by **process one**; the frame carries `id: 1`; the client drops; two more events are appended; on reconnect with `Last-Event-ID: 1` it receives **exactly `[2, 3]`** — the header outranks the stale `after=0`, so nothing is replayed |
| the same test, replay half | `GET /activity?after=0&limit=1` returns one event with `nextCursor: 1`, `latest: 3`, `caughtUp: false`; `after=1` returns `nextCursor: 3`, `caughtUp: true`; a client that never connected reads `[1,2,3]` from zero |

A gap is **reported**, never filled: `nextCursor` and `latest` are both sent and `caughtUp` is computed
server-side. Duplicate, reorder and delay are the client-side vocabulary of
`createEventCursor` (`applied` / `duplicate` / `gap` / `delayed`), proven by
`packages/collaboration-domain/test/delivery.test.ts`; the durable log's own duplicate-versus-collision
split is proven by `a retried event is a duplicate and a reused id is a collision` in
`apps/api/test/adapters/postgres-ports-live.test.ts`. Neither is re-derived here, and this bundle does
not claim they were.

## 3. Presence is ephemeral and distinct from durable activity

> Presence is ephemeral and distinct from durable activity.

**Status: met.**

| Test | What it establishes |
|---|---|
| `presence crosses processes, expires on its own, and never reaches the activity log` | the editor beats on **process two** with a one-second lease; the owner **sees it on process one**, with the session and the path; the lease then **expires with nothing running** (the read polls to empty); a further heartbeat **renews** it |
| the same test, distinctness half | `GET /activity` returns `events: []` and `latest: 0` **before and after** three heartbeats and a read — presence never enters the durable log |
| `a lease stops being presence when it expires, with nothing running` (service) | advancing the clock past the deadline empties the list **while the row is still in the store** — expiry is a predicate, not a delete |
| `heartbeats never reach the activity log` (service) | five heartbeats and a read leave `latestSequence` at 0 |
| `a heartbeat upserts one row and expiry is a predicate` (live) | two beats produce **one row**; the row is live before the deadline and absent after it, and the table still holds it |

**Why it is a lease and not a record.** Presence is the only thing in this schema that stops being true
on its own. So `presence` stores `expires_at` and a read compares it with the clock: a process that
dies mid-session leaves a row that stops matching, not a ghost member. There is no sweeper and nothing
depends on one — and the table cannot grow without bound either, because a heartbeat **upserts** the row
keyed on (workspace, user, session-or-none) rather than appending. Two partial unique indexes cover the
two channels, because Postgres treats NULLs as distinct and one index would let a user accumulate
workspace-wide rows.

**Why it is not on the stream.** A heartbeat is the cheapest, most frequent signal in the system.
Appending it to `activity_events` would make it history and would advance every subscriber's cursor for
a coloured dot — the exact conflation the criterion forbids. Presence has its own store, its own routes
and its own read; the presence service has no `ActivityPort` to write to, so the separation is
structural rather than a rule somebody has to remember.

**What it may carry.** A user id, a session id, a repository-relative path and two timestamps. The
publish schema has no free-text field, so a prompt, a task description, a diff or a transcript has
nowhere to go — `presence.test.ts` asserts that a lease with a `note` is refused, and the service test
asserts the returned lease has exactly four keys.

**Channels and authorization.** A workspace channel is `workspace.read` — every role may be present,
because a viewer who could not show up could not attend a review. A session channel adds the fact that
matters: you must be a **live participant** of the session to announce yourself inside it, which is what
makes it private rather than merely workspace-scoped. The service refuses with `not_a_participant`
rather than `forbidden`, because the caller is a member and may see the session. **On the wire both are
`403 forbidden`**; only the message differs (`the actor is not a participant of this session`). That is
the house pattern — `session_closed` and `already_exists` both travel as `conflict` — and it is not a
machine-readable distinction. A client that needs it holds the session's participant list already.

## 4. Mission Control explains the next action and does not expose private agent transcript or source content

> Mission Control explains the next action and does not expose private agent transcript or source
> content.

**Status: met, at the level the criterion is written. CP3.5's own check is not met — see the end of
this section.**

The criterion asks two things of the surface: it explains the next action, and it does not expose private
agent transcript or source content.

| Test | What it establishes |
|---|---|
| `Mission Control reads a live session and names the next action` (`apps/api/test/cp3-mission-control-live.test.ts`) | a session created through the public routes — with a participant, a lane, a plan step, a comment and a live presence lease — is read through the five routes a client reads, decoded by the **extension's own wire adapter** and derived by **its own model**: the people row reads `People (2, 1 here now)`, the next action is `start-next-step` and names the pending step |
| `a private activity payload never reaches the surface` (same file) | the durable log is given an event whose payload holds a sentinel transcript, source and prompt; the same read path renders the event's type and **never the sentinel**. The adapter does not read `payload` at all, and the snapshot's activity type has no field for it |
| `private agent content cannot reach the surface, because no field carries it` (model) | the same sentinel, planted as fields the types do not have on a session, a lane, a plan step and an activity event, appears in no rendered string |
| `the wire adapter drops the activity payload, which is where content would be` | the decoded event has exactly `["actorId","at","sequence","type"]` |
| the next-action tests (11 of them) | each state names **one** action, in a stated priority order: revoked access, signed out, offline, reconnecting, unavailable, no session, closed session, blocked step, moved anchor, work in progress, pending work, nothing |

The surface is a tree view the editor paints, behind the same host seam as the status bar. It is
contributed by the manifest as `codehaven.missionControl`, painted once at activation and repainted by
`codehaven.openMissionControl`.

**The live run found a defect the fixtures could not.** The model had been written against
`sessionLifecycleSchema` (`draft`/`active`/`review`/`completed`/`archived`), which is the contract's
aspirational lifecycle. `sessions.state` is `open | closed` — the column's own check constraint — and the
DTO passes it through unchanged, so the adapter refused **every real session**. Four unit tests had been
green against a vocabulary the server does not speak. That is the second time in this checkpoint that a
live run found what review did not.

**What this does not prove.** No test here runs an editor, so the painting is proven by construction and
by the host contract, not by a display; the editor-hosted smoke tests still have no display on this
machine. And **CP3.5's own check — "two desktop clients see shared goal/plan/comment/activity changes,
reconnect with replay, and leave viewers unable to mutate state" — is not met**: the extension holds no
API credential until the identity checkpoint, so the surface's honest state today is the signed-out one
it ships with. What is proven is the surface, its data path against a live server, and its next-action
logic. The remaining half is one credential and one loader.

## 5. Viewers/commenters/editors/owners see and can perform only their permitted operations

> Viewers/commenters/editors/owners see and can perform only their permitted operations.

**Status: met for the plan and comment surfaces, over HTTP.**

| Test | What it establishes |
|---|---|
| `each role sees and does only what it is permitted` | a viewer and a commenter both read the plan (`200`) and both are refused a step write (`403`, `code: "forbidden"`); an editor writes it (`201`); a viewer reads a comment thread (`200`) and is refused a comment (`403`); a non-member cannot even mint a device (`404`) |

The full action matrix is proven by `authorization` tests in `packages/collaboration-domain` and by the
route suites; this test asserts the half that has to be true at the HTTP boundary — that the refusal
comes from the live membership and not from anything on the token.

## 6. A member removed while connected stops receiving authorized realtime data within the configured short refresh boundary

> **Carried from CP2** (ADR-0003): a member removed while connected stops receiving authorized realtime
> data within the configured short refresh boundary.

**Status: met, over a durable log, across two processes.**

| Test | What it establishes |
|---|---|
| `a member removed mid-stream gets one revoked frame and a closed socket` | a live stream has already delivered the backlog; the membership is removed **through the other process**; the stream writes one `event: revoked` frame with `{reason: "membership-removed"}` and then **ends the response**; the removed member's next request is `401` and a new ticket is `401` |

The recheck interval is configured to 80 ms for the test; what the assertion is about is the ordering
(frame, then closed socket, both far inside the two-minute ticket lifetime), not the wall-clock value.

The `401` rather than `403` is itself evidence: `isInactive` collapses "revoked" and "membership
removed" into one predicate, and that predicate can only fire if the device read surfaces `removedAt` —
which it did not, until D6 fixed a `left join memberships` that silently returned `null` under row-level
security (`docs/evidence/2026-10-24-cp3-d6-postgres-adapters.md` §5). Before that fix this assertion
would have been `200`.

---

## What the gate would need to close

**Nothing. All six criteria are met.** What is left is not a gate criterion but a checkpoint check:
CP3.5's "two desktop clients see shared goal/plan/comment/activity changes" needs an API credential in
the extension, which the identity wave (B) supplies.

## What this bundle does not prove

- **CI has still never run.** These commands ran on this machine.
- **That an editor paints the surface.** The tree view is exercised through the host contract, not
  through VS Code; the editor-hosted smoke tests remain unrun for want of a display.
- **Two desktop clients converging.** The extension cannot authenticate against the API yet.
- **Load, concurrency beyond two clients, or a real browser.** The stream is read with `fetch` and a
  body reader, not with `EventSource` in a browser.
- **The `psql`-driven `packages/db` tests**, which cannot run here (no `psql` binary).
- **Comments on a diff.** The anchor kinds are `plan_step`, `activity` and `path`; a diff-shaped anchor
  is a wave-CP6 concern, and `commentAnchorSchema` refuses one rather than storing it.

## A correction, four times over

`progress.md` said after D6 that "CP3's exit gate is then reachable". Running the gate showed that was
wrong in a way worth recording: adapter work cannot satisfy a criterion about presence. Then this
bundle said "4 of 6 met" with criterion 1 *partial* — it lacked comments. CP3.4a closed that clause.
Then CP3.4b closed criterion 3, and the count stood at five of six. CP3.5 closed the sixth.

All four corrections are the same lesson, and it is the one this repository keeps relearning: a gate is
a list of sentences, and a sentence about a feature nobody built is not satisfied by a sentence about a
feature that was. The count moved only when the feature existed.

The last one added a second lesson, which is cheaper to state than to learn. The surface was built,
tested and reviewed against a session state vocabulary that **does not exist on the wire**; four unit
tests were green and every real session would have been refused. The live test in §4 is what caught it.
A fixture written by hand is a claim about the wire, and this bundle now prefers a route body it read
from a server over a body somebody typed.
