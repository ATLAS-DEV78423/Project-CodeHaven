# Task 1 — The read carries its evidence

**Status:** complete. Commit `13a5248f` on `cp5.7-lane-manifest`.
**Platform for every number below:** Windows 11, Node `v24.19.0`, `DATABASE_URL` **not** in the
shell environment — each live run below set it explicitly to the repo's documented value
(`postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test`).

---

## 1. What was implemented

`SnapshotMetadata` now carries `reviewedBy: UserId | null`, `appliedLaneId: LaneId | null` and
`appliedResult: "ok" | "conflicted" | null` as required-nullable fields, so an adapter that forgets
one is a type error rather than a row that reads as "no reviewer". The publish body omits them, the
service stamps three nulls, Postgres stops dropping the three columns it already selected, and the
memory adapter's `reviewers` and `applications` maps are deleted — the facts now live in the row,
where the table keeps them.

`sameSnapshotPublication` is untouched, as the plan requires: a publish retry after a review is
still the same publication, and comparing evidence would turn it into `idempotency_key_reused`.

## 2. TDD evidence

| Step | Command | Actual result |
|---|---|---|
| 1–2. New schema test only | `node --test packages/contracts/test/schemas.test.ts` | **FAIL as expected** — `14 tests, 13 pass, 1 fail`; `a stored snapshot carries the evidence its transitions left behind` failed at `assert.equal(published.success, true)` with `expected: true, actual: false` (strictObject rejects the three unknown keys) |
| 3–4. Add the fields, omit them on the publish body | — | — |
| 5. Contracts suite, before fixing literals | `node --test "packages/contracts/test/**/*.test.ts"` | `292 tests, 288 pass, 4 fail` — the four predicted literals: `a snapshot result refuses an absolute path or a diff`, `a snapshot result and a snapshot list carry metadata only`, `snapshotMetadataSchema accepts snapshot metadata`, `every strict object schema rejects an undeclared key` |
| 5. After adding the three nulls to each literal | same | **`292 tests, 292 pass, 0 fail, 0 skipped`** |
| 9. The live adapter test, alone | `DATABASE_URL=… node --test apps/api/test/adapters/postgres-snapshots-live.test.ts` | **`13 tests, 13 pass, 0 fail, 0 skipped`** — the new test really ran against the real table |
| 10. API suite, live DB | `DATABASE_URL=… node --test "apps/api/test/**/*.test.ts"` | **`555 tests, 555 pass, 0 fail, 0 skipped`** |
| 10. API suite, no DB | `node --test "apps/api/test/**/*.test.ts"` | `555 tests, 471 pass, 0 fail, 84 skipped` — the 84 are the `DATABASE_URL`-gated live suites |
| 10. Bridge suite | `node --test "apps/local-agent-bridge/test/**/*.test.ts"` | `110 tests, 71 pass, 37 fail, 2 skipped` — all 37 are the Windows baseline (§4) |
| 10. Typecheck | `node node_modules/typescript/bin/tsc --build` | exit 0, no output |
| 10. Format | `node node_modules/@biomejs/biome/bin/biome format --write <the 12 files>` | `Formatted 12 files in 46ms. Fixed 2 files.` |
| 10. Lint | `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | `Checked 361 files in 522ms. No fixes applied.` exit 0 |
| 11. Commit | `git commit -m "feat(contracts): a stored snapshot carries who reviewed it and where it landed"` | `13a5248f`, 12 files, +177 / −33 |

Re-ran contracts (292/292), api (555/555 with the DB) and the bridge suite after formatting; the
numbers above are the post-format runs.

## 3. Files changed

| File | Change |
|---|---|
| `packages/contracts/src/schemas.ts` | `snapshotMetadataSchema` gains `reviewedBy` / `appliedLaneId` / `appliedResult`, required-nullable, with the comment that names 0016 as the authority. |
| `packages/contracts/src/git.ts` | `snapshotPublishPayloadSchema.omit` gains the three, so a body cannot name its own reviewer; header comment updated. |
| `apps/api/src/adapters/postgres-snapshots.ts` | `toMetadata` carries the three columns out instead of dropping them; header comment no longer claims "the wire shape cannot carry them". |
| `apps/api/src/adapters/memory-snapshots.ts` | **Deletes** `reviewers`, `applications` and their comment; `review` compares `current.reviewedBy`, `recordApply` compares `current.appliedLaneId`/`current.appliedResult`; both transitions write the evidence into the row. |
| `apps/api/src/snapshots.ts` | `publish` stamps three nulls; the "WHAT MAY TRAVEL" comment now names the evidence. |
| `apps/local-agent-bridge/src/commands/snapshot.ts` | A `state: "local"` snapshot gets three nulls — it has never left the machine. |
| `packages/contracts/test/schemas.test.ts` | The plan's new test, adapted to the file's fixture name; the shared `snapshotMetadata` literal gains the three nulls. |
| `packages/contracts/test/git.test.ts` | Both metadata literals gain the three nulls; the publish-payload test now also refuses each of the three evidence keys. |
| `packages/contracts/test/strict.test.ts` | Both the `valid` and the `invalid` case gain the three nulls, so `invalid` still fails only for `extra`. |
| `apps/api/test/adapters/postgres-snapshots-live.test.ts` | The plan's new live test, adapted to this file's fixtures; `publication()` gains the three nulls (two `deepEqual` assertions compare a read-back row to it); header comment updated. |
| `apps/api/test/snapshots.test.ts` | The publish test asserts the three nulls the service stamped. |
| `apps/api/test/adapters/memory-snapshots.test.ts` | The `metadata()` factory gains the three nulls — not in the plan's file list, see §4. |

## 4. What the plan got wrong, and what I decided

1. **Step 9's snippet does not compile against the file it names.** It uses `snapshots`, `snapshotId`,
   `reviewer` and `otherLane`; `postgres-snapshots-live.test.ts` has `port`,
   `snapshot.snapshotId`, `scope.reviewerId` and `scope.targetLaneId`. It also needs a fresh
   `seed()` and a `publish` first, because the snippet assumes a published row exists. Adapted.
2. **Step 1's snippet uses `SNAPSHOT_METADATA`**; `schemas.test.ts` calls its fixture
   `snapshotMetadata`. Adapted (the assertions are unchanged).
3. **Step 5's predicted failure list is partly wrong.** `bridge.test.ts:~475` is a
   `git.snapshot.create` *request* payload (`snapshotCreatePayloadSchema`), not metadata — it does
   not fail and was not touched. `git.test.ts` had **two** failing sites, not one: the local
   `snapshotMetadata` literal (~230) and the literal inside `a snapshot result and a snapshot list
   carry metadata only` (~467). The plan named only the first.
4. **The plan omits two test fixtures that had to change.**
   `apps/api/test/adapters/memory-snapshots.test.ts`'s `metadata()` factory was already bypassing
   types with `as never`, so it compiled and passed while describing metadata the contract now
   rejects; the three nulls make it honest. `postgres-snapshots-live.test.ts`'s `publication()`
   **had** to change: `assert.deepEqual(found, snapshot)` and `assert.deepEqual(first, { status:
   "stored", snapshot })` compare a read-back row against it, and would otherwise fail.
5. **Two comments asserted the opposite of the change.** `postgres-snapshots.ts`'s header said the
   columns are read "because the wire shape cannot carry them", and the live test's header said the
   same. Both were updated; the memory adapter's equivalent comment went with the maps it explained.
   The plan did not mention them, but leaving them would make the code lie about its own reason.
6. **Two assertions were added beyond the eleven steps' literal text**, both pinning the plan's own
   "easy to get wrong" items: `git.test.ts` now proves the publish body refuses each of the three
   evidence keys, and `snapshots.test.ts` proves `publish` stamps the three nulls. Neither adds a
   file or an export.
7. **`DATABASE_URL` is not set in this shell.** The brief says it is. Without it the api suite
   reports `84 skipped` and the new live test skips silently — a skipped gate is not a met gate. I
   set it per command to the repo's documented value and the suite is `555/555, 0 skipped`.
8. **The working tree is not clean, and Step 11's `git add -A` is unsafe as written.** 13
   `.qoder/repowiki` docs carry real content changes that are not mine, and ~70 more files appear
   in `git status` with no diff (CRLF/LF phantom changes from `core.autocrlf`). I staged the twelve
   files by path instead of `-A` over three directories. Nothing outside this task is in the commit.
9. **Task 2 is already committed** (`69c34d22`, `10be55ab`), so the plan's task order is not the
   commit order. Task 1's commit therefore sits on top of Task 2's.
10. **The documented Windows baseline is narrower than the actual one.** The bridge suite fails 37
    tests here, not just `server.test.ts` / `session-file.test.ts`: `worktree.test.ts` fails one on
    `EPERM` creating a symlink, and `agent-process.test.ts` fails one on the SIGTERM→SIGKILL
    escalation. All are POSIX/Windows-privilege failures, none touches snapshot code. The count also
    **wobbles between 37 and 38** across runs on the same tree (a timing-sensitive process/signal
    test), so the gate should be compared by failing test *name*, not by count. general-purpose-2
    independently reached the same classification at a later HEAD and recorded it in their addendum
    `c27a2a78`.

## 5. What I did not verify, and why

- **I did not diff the bridge suite against a clean HEAD.** Stashing would have moved ~85 files of
  another lane's in-flight work. Instead I classified every failure by error code and by file:
  `server.test.ts` fails 20× on `listen EACCES: …\bridge.sock` before any command runs,
  `session-file.test.ts` and `worktree.test.ts` on `EPERM: … symlink`, `agent-process.test.ts` on
  the SIGKILL escalation. The one wire test that constructs a snapshot
  (`a snapshot and a clean apply cross the wire`) parses with `snapshotCreateResultSchema` and
  asserts individual fields, never a `deepEqual` on metadata, so the new fields cannot break it on
  Linux either.
- **I did not run the desktop-extension suite.** It is not in Task 1's Step 10 and nothing in it
  reads a snapshot yet (that is Task 3).
- **I did not run `biome format --write` over whole directories** as Step 10's literal command does.
  A directory-wide write can reformat other lanes' uncommitted files; I formatted the twelve files
  I touched, which is what the brief requires and what CI checks.
- **I did not prove a client can see the evidence.** No route test and no extension client asserts
  the three fields; the only proof is the adapter-level live test plus the schema test. Task 3
  carries the wire end to end.
