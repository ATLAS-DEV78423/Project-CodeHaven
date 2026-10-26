# E8.2 lane L3 — the lane-event route: evidence bundle (gate NOT closed)

**Date:** 2026-10-26
**Checkpoint:** CP5.5 / E8.2, lane **L3** — the route that accepts a lane's agent events
**Authority:** `docs/superpowers/plans/2026-10-26-e8.2-lane-event-route.md`,
`docs/adr/ADR-0009-agent-events-are-activity-events.md` (as amended 2026-10-26)
**Decision:** the contract, the append path and the route are built and proved in memory and over HTTP.
**The gate is open**, because `0014` has never executed and one of its two statements changes a
constraint that a live write depends on.

## What this document is

One row per obligation: what was owed, the test that carries it, and the result that test produced.
Numbers are the output of commands run on this machine on the date above. Where a proof is in-memory
rather than against Postgres, the row says so.

## The environment these ran in

| | |
|---|---|
| Machine | Windows 11 development machine |
| Node | 22.x, `node --test` (the only runner this repo uses) |
| Postgres | **server: none.** `psql` 18.6 client only; no `initdb`, no `pg_ctl`, nothing on 5432 |
| `DATABASE_URL` | unset |

## The commands, and their results

```
pnpm typecheck                    # clean
pnpm lint                         # 308 files, clean (Biome, formatter disabled)
pnpm test                         # 1668 — 1601 pass / 0 fail / 67 skipped
pnpm test:integration             # 60 — 60 pass / 0 fail
node --test packages/db/test/migrations.test.ts                        # 22 — 19 pass / 3 skipped
node --test apps/api/test/adapters/postgres-ports-live.test.ts         # 36 — 0 pass / 36 skipped
```

The 67 skips are the 65 the baseline already had plus **this lane's two live tests**, which need
`DATABASE_URL`. They are reported as skipped, never as passes.

## 1. What the lane owes, and what proved it

| Obligation | Carried by | Result |
|---|---|---|
| A batch body accepts exactly `AgentEvent`, with its own id per entry | `packages/contracts/test/lane-events.test.ts` | pass — 7 tests |
| An empty batch, a batch over 20, and a batch over 32 KiB are refused | same | pass |
| A free-form event (`agent.transcript`) is refused | same | pass |
| The barrel still exports exactly its public names, and the new types are among them | `packages/contracts/test/index.test.ts` | pass |
| A batch is stored in order, typed `agent.*`, attributed to the lane's actor | `apps/api/test/collaboration-lane-events.test.ts` | pass — 9 tests |
| The normalized event is the payload, unmodified | same | pass |
| A retry with the same ids is idempotent; a reused id with new content is a refusal | same | pass |
| An editor who does not own the lane is refused | same | pass |
| A lane from another session is `not_found`, never appended | same | pass |
| A foreign workspace is `forbidden`, not a hint about existence | same | pass |
| A partial batch keeps what it wrote and reports the refusal | same | pass |
| The route accepts a batch and it replays through `/activity` | `apps/api/test/collaboration-lane-event-routes.test.ts` | pass — 7 tests |
| The same batch twice returns `duplicates: 1` and the log holds one line | same | pass |
| A viewer is 403; a cross-session lane is 404 and echoes nothing; a bad body is 400 | same | pass |
| The lane index exists and is partial | `apps/api/test/adapters/postgres-ports-live.test.ts` | **skipped** — no `DATABASE_URL` |
| A session-bound row with no engine number is accepted; a sequence with no session is not | same | **skipped** — no `DATABASE_URL` |

## 2. What the plan and the ADR did not foresee

- **The rule existed twice before the database.** `memory-activity.ts` and `postgres-activity.ts` both
  computed `highest + 1` for every session-bound row, and the memory one refused the first agent event
  before Postgres was involved. Found by writing the tests, not by reading the adapters.
- **The `status` route case had no `return`.** A case added after it would have fallen through. Fixed
  in the same edit that added the new case.
- **`0014` has to move a constraint, not only add an index.** The plan's Task 4 originally did one
  thing. The ADR now records why it does two.

## 3. What this does not prove

- **`0014` has never run.** Dropping a constraint found by definition, adding its replacement and
  creating the index are three statements no database here has executed. The tests that would prove
  them skip. CI supplies `DATABASE_URL`; until it reports, this is a written claim — and it is exactly
  the class of defect (SQL that reads correctly) this repository says review misses.
- **Nothing calls the route yet.** No client posts lane events: the bridge serves agent runs over its
  own protocol, and the extension does not forward them. The join — an agent run in a lane, its events
  reaching this route — is the rest of E8.2 and is not delivered here.
- **There is no lane-scoped read route.** A lane's history is read through
  `GET /v1/workspaces/:id/activity` and filtered by `laneId` client-side, which is what ADR-0009 chose:
  one stream, no second cursor.
- **A client that lies writes a false line.** Nothing verifies that the provider produced what the
  client reports. The log records "the lane's actor's client reported this", which is all a client
  report can mean.
- **Both route tests run the memory ports.** The HTTP layer, the schema and the mapping are proved;
  the SQL beneath them is proved only when the live suite runs.
