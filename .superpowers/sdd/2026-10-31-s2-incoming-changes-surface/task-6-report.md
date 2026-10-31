# Task 6 report — the seam, and one run against a real server

## Commit

| sha | message | files |
|---|---|---|
| `f19eee0d` | `feat(extension): the incoming-changes seam, and one run against a real server` | `apps/desktop-extension/src/shell/host.ts` (+13), `apps/api/test/snapshots-incoming-live.test.ts` (create, 555), `docs/handoffs/2026-10-31-ui-lane.md` §3 (46 changed), `docs/evidence/2026-10-31-s2-incoming-changes.md` (create, 217) |

Staged by path, not `git add -A`. `vscode-host.ts` and `activate.ts` are untouched.

## Commands, and what they printed

| Command | Result |
|---|---|
| `node node_modules/typescript/bin/tsc --build --force` | **no output, exit 0** |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | **no output, exit 0** |
| `DATABASE_URL="postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test" node --test apps/api/test/snapshots-incoming-live.test.ts` | **tests 1 · pass 1 · fail 0 · skipped 0** — **ran, did not skip** |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | **tests 388 · pass 371 · fail 17 · skipped 0** — all 17 are `bridge-client/client.test.ts` |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | **Checked 366 files. No fixes applied.** exit 0 |
| `node node_modules/@biomejs/biome/bin/biome format --write host.ts snapshots-incoming-live.test.ts` | **Formatted 2 files. Fixed 1 file.** |
| the same `biome format` as a check | **Checked 2 files. No fixes applied.** |

Supporting runs used to name the Windows baseline:

| Command | Result |
|---|---|
| `node --test "apps/local-agent-bridge/test/**/*.test.ts"` | **tests 110 · pass 71 · fail 37 · skipped 2** |
| `DATABASE_URL=… node --test packages/db/test/migrations.test.ts` | **tests 26 · pass 23 · fail 3 · skipped 0** (`spawn psql ENOENT`) |
| `node --test apps/api/test/snapshots.test.ts apps/api/test/snapshot-routes.test.ts` | **tests 23 · pass 23 · fail 0 · skipped 0** |

`node --version` → **`v22.22.2`** (measured, not copied).

## What the driven run proves

One test, one flow: A publishes through the real route (`state: "published"`, `reviewedBy: null`,
`appliedLaneId: null`); B reads A's lane with the real `createApiClient`; B reviews and the response's
`reviewedBy` is B; B records an apply into B's own lane (`appliedLaneId` = B's lane,
`appliedResult: "ok"`); B's `readIncomingChanges` paints **"Applied to your lane"**; a third client
paints **"Applied to another lane"** from the same row, and both presentations carry the same row id.

The bridge is a stub (`gitDiff` answers for any commit) and the file says so. The schema is
`api_snapshot_incoming_<random>`, created in `before`, dropped in `after`; migrations run only inside
it.

## Where the plan/brief was wrong

1. **The Windows baseline list was incomplete.** The brief named `bridge-client/client.test.ts`,
   `local-agent-bridge/{server,session-file}.test.ts` and the `psql` migration tests. The observed
   baseline also includes `local-agent-bridge/test/worktree.test.ts` (2: `EPERM` creating a symlink,
   and POSIX mode `666 !== 700`) and `local-agent-bridge/test/agent-process.test.ts` (1:
   `SIGTERM` observed where `SIGKILL` was expected). All are the same environment class. The bundle
   lists every failing name; the "37 and 38" figure is the bridge suite alone, not the whole tree
   (this tree's total is 57: 17 + 37 + 3).
2. **`git add -A apps docs` in the brief would have staged CRLF phantoms.** The task message forbids
   it and names the four paths; I staged those four only. The `git status` `M` entries on untouched
   files are line-ending-only (empty `git diff --stat`), confirmed before staging.
3. **The brief's Step 6 whole-tree command and the message's gate list disagree.** I ran the message's
   list, plus the bridge and migrations suites needed to state the baseline by name. I did not run
   every suite in `packages/*` and `apps/*`.
4. **Nothing else.** The seam shape, the optional modifier, the re-export, the live flow and the
   evidence sections landed as written.

## What I did not verify

- **No contributed view.** `codehaven.incomingChanges` does not exist; `setIncomingChanges` is never
  called in this tree. The paint is the UI lane's.
- **B's own lane page is not asserted empty.** The brief's skeleton noted it; the delivered flow reads
  A's page, which is what `readIncomingChanges` does. The empty own page is a server property this
  slice does not change.
- **The conflict path is not driven end-to-end against Postgres.** The model's conflict rows are
  covered by `incoming-changes.test.ts`; the live run covers publish → review → apply → re-read only.
- **Linux is not run.** The Windows baseline is stated by name; whether those suites pass on Linux is
  the CI claim, not this machine's.
- **The other API suites.** I ran the snapshot suites and the extension suite; I did not re-run the
  contracts, collaboration-domain or remaining API suites.
- **Nothing was demonstrated to a person.** No screenshot, recording or manual walkthrough.
