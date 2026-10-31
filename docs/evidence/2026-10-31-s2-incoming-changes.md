# S2 — the incoming-changes surface: gate evidence

**Date:** 2026-10-31
**Branch:** `cp5.7-lane-manifest`
**Plan:** `docs/superpowers/plans/2026-10-31-s2-incoming-changes-surface.md`
**Source:** `d311a00e` plus this bundle's own commit (the seam in `shell/host.ts`, the driven run, and
this file). Every number below was measured on the working tree that commit contains.

## Status: **the evidence travels, the model paints, no view is contributed**

The server now returns `reviewedBy`, `appliedLaneId` and `appliedResult` on every stored snapshot;
the extension's client parses them; `deriveIncomingChanges` turns a row into a sentence, and
`readIncomingChanges` does the per-lane fan-out and the per-snapshot diff. `ShellHost` carries one
optional paint, `setIncomingChanges`. The fourth contributed view itself is **not built here** — the
paint is the UI lane's, per `docs/handoffs/2026-10-31-ui-lane.md` §3.

The gate was **driven, not watched**: one test starts a real server over a real Postgres schema,
signs three clients in through the real routes, and runs the extension's own client and model over
them. Nothing was demonstrated to a person.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, x86_64 (Git Bash) |
| Node | **`v22.22.2`** (measured: `node --version`) |
| `DATABASE_URL` | **not exported in the shell.** The live suite was run with it given literally: `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` |
| Database | PostgreSQL 16 already listening on `127.0.0.1:55432` |
| `psql` on `PATH` | absent — the three `psql`-spawning migration tests fail with `spawn psql ENOENT` when `DATABASE_URL` is set |

## 2. Authority documents

- `docs/superpowers/plans/2026-10-25-forward-roadmap.md` §S2 — the requirement this bundle answers.
- `docs/handoffs/2026-10-31-ui-lane.md` §3 — the two-lane seam contract.
- `packages/db/migrations/0016_snapshots.sql` — the state machine and the CHECKs.
- `apps/api/src/snapshots.ts` — what authorizes review and apply.
- `docs/evidence/2026-10-31-cp6.7-6.9-snapshot-publish.md` — the bundle style this one copies.

## 3. The gate, row by row

| Roadmap §S2 requirement | Where it is met | What proves it |
|---|---|---|
| A fourth contributed view, `codehaven.incomingChanges` | **Not built.** The seam is `setIncomingChanges?` in `apps/desktop-extension/src/shell/host.ts`; the view, tree provider and `package.json` entry are the UI lane's | The seam compiles and is optional; no view exists |
| The snapshot list with state | `apps/desktop-extension/src/session/incoming-changes-read.ts` (per-lane read), `incoming-changes.ts` (`decide`) | `test/snapshots-incoming-live.test.ts` steps 2–6; `test/incoming-changes.test.ts` |
| The changed-file list and counts from the bridge's `git.diff` | `diffOf` in `incoming-changes-read.ts`; `changedSentence` / `listed` in `incoming-changes.ts` | `test/incoming-changes.test.ts` ("a tooltip names five paths and counts the rest"); `test/incoming-changes-read.test.ts` |
| The review verb | `decide`'s `published` branch; `reviewSnapshot` in `session/api-client.ts`; the route in `apps/api/src/server.ts` | `test/snapshots-incoming-live.test.ts` step 3 (the response's `reviewedBy` is the reviewer) |
| The apply verb behind a proven-present commit | `decide`'s `reviewed` branch offers `apply` only when `diff.kind === "computed"`; `diffOf` maps `git_missing` → `commit_not_local` | `test/incoming-changes-read.test.ts`; `test/incoming-changes.test.ts` |
| The conflicted-paths plus journal state when a target is mid-merge | **Partial.** `decide` paints the conflict state and the "resolve it in your lane" sentence, but the paths are not enumerable — see §6 | `test/incoming-changes.test.ts` (conflict rows) |
| The read carries who reviewed it and which lane it was applied to | `snapshotMetadataSchema` in `packages/contracts/src/schemas.ts`; `toMetadata` in `apps/api/src/adapters/postgres-snapshots.ts`; `readSnapshots`' parser in `session/api-client.ts`; `decide`'s `applied` branch | `test/snapshots-incoming-live.test.ts` steps 2, 3, 5 and 6 |
| **Gate:** unit tests for the pure model and the wire | `test/incoming-changes.test.ts` (16), `test/incoming-changes-read.test.ts` (6), `apps/api/test/snapshots.test.ts` + `snapshot-routes.test.ts` (23) | §4.2 |
| **Gate:** one manual run against a real server showing list, review and apply | `apps/api/test/snapshots-incoming-live.test.ts` — **driven**, not manual | §4.1 |
| **Gate:** the surface says plainly why apply is unavailable when the commit is not on this machine | `BLOCKED_COMMIT_NOT_LOCAL` in `incoming-changes.ts`, selected by `diffOf`'s `commit_not_local` | `test/incoming-changes.test.ts:125`; `test/incoming-changes-read.test.ts` |

## 4. Commands and results

### 4.1 The driven run (this slice's gate)

```text
$ DATABASE_URL="postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test" \
    node --test apps/api/test/snapshots-incoming-live.test.ts

ok 1 - a second lane sees a snapshot, reviews it, applies it, and the row says so
# tests 1
# pass 1
# fail 0
# skipped 0
```

**It ran. It did not skip.** One test proves, in order: A publishes (`state: "published"`,
`reviewedBy: null`, `appliedLaneId: null`); B reads A's lane with the real client; B reviews and the
response names B; B applies into B's own lane (`appliedLaneId` = B's lane, `appliedResult: "ok"`); B's
model paints **"Applied to your lane"**; a third client paints **"Applied to another lane"** from the
same row.

### 4.2 Supporting suites

```text
$ node --test apps/api/test/snapshots.test.ts apps/api/test/snapshot-routes.test.ts
# tests 23
# pass 23
# fail 0
# skipped 0
```

### 4.3 Repository gates

```text
$ node node_modules/typescript/bin/tsc --build --force
(no output)                                     exit 0

$ node node_modules/typescript/bin/tsc -p tsconfig.test.json
(no output)                                     exit 0

$ node --test "apps/desktop-extension/test/**/*.test.ts"
# tests 388
# pass 371
# fail 17
# skipped 0

$ node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
Checked 366 files in 568ms. No fixes applied.   exit 0

$ node node_modules/@biomejs/biome/bin/biome format --write \
    apps/desktop-extension/src/shell/host.ts apps/api/test/snapshots-incoming-live.test.ts
Formatted 2 files in 9ms. Fixed 1 file.

$ node node_modules/@biomejs/biome/bin/biome format \
    apps/desktop-extension/src/shell/host.ts apps/api/test/snapshots-incoming-live.test.ts
Checked 2 files in 7ms. No fixes applied.       exit 0
```

The 17 extension failures are all `test/bridge-client/client.test.ts`; see §5.

## 5. The Windows baseline, by name

**A count is not the claim.** The `apps/local-agent-bridge` suite alone produced 37 failures in this
run and 38 in another, the difference being one timing-sensitive process/signal test
(`the registry escalates an interactive child from SIGTERM to SIGKILL`). The list below is the claim;
every failure is an environment class this machine has: no Unix socket, no POSIX modes, no `psql`.

### `apps/desktop-extension/test/bridge-client/client.test.ts` — 17 (`EACCES` on a Unix socket)

1. `Git/worktree client methods round-trip metadata and preserve the connection`
2. `Git/worktree client validates malformed payloads without sending them`
3. `a call after close is refused`
4. `an agent launch is refused outside the approved workspace like any launch`
5. `an agent streams stdout and its exit over the bridge protocol`
6. `connectBridge refuses a session file whose token is wrong`
7. `connectBridge refuses a session file with another protocol version`
8. `connectBridge resolves against a valid session file and lists the approved workspace`
9. `createSnapshot and applySnapshot send contract payloads that carry no path`
10. `gitStatus reports the repository toplevel of a workspace inside it`
11. `launchProcess refuses a cwd outside the workspace`
12. `launchProcess starts a process that stopProcess ends`
13. `stopping an agent reports the exit through both the response and the frame`
14. `the client refuses a complete frame that is longer than the limit`
15. `the client refuses a payload that does not match the contract`
16. `the client refuses a request that is longer than the frame limit`
17. `the client refuses an unterminated frame that is longer than the limit`

### `apps/local-agent-bridge/test/server.test.ts` — 31 (`EACCES` binding a Unix socket)

1. `a valid handshake is answered with the approved workspaces`
2. `a handshake with the wrong token is refused and the connection is closed`
3. `a handshake on another protocol version is refused as unsupported`
4. `a command before the handshake is refused as unauthorized`
5. `a malformed frame is refused and the connection stays usable`
6. `a frame that is not a bridge request is refused as invalid`
7. `an oversized frame is refused and the server keeps serving other clients`
8. `a launch inside the workspace starts a process that can be stopped`
9. `a launch whose environment carries a variable outside the allowlist is refused`
10. `a launched child receives the declared environment and nothing else`
11. `a launch outside the workspace is refused and starts nothing`
12. `a launch through a symlink that leaves the workspace is refused`
13. `a launch of an executable that does not exist is refused`
14. `stopping an unknown process is refused as not found`
15. `git.status reports the repository of a workspace and nothing for a plain directory`
16. `Git/worktree commands return bounded metadata and keep the connection usable`
17. `Git/worktree requests reject malformed payloads without echoing rejected values`
18. `Git/worktree commands reject unknown workspaces and map Git failures safely`
19. `stopping a child that ignores SIGTERM settles on the kill deadline`
20. `the bridge keeps its session file in a private session directory`
21. `a signal that arrives right after the bridge announces itself still cleans up`
22. `the bridge starts again after a crash and refuses the old token`
23. `a second bridge refuses to take over a live bridge's socket`
24. `a bridge that refused to start leaves the live bridge's socket alone`
25. `the bridge refuses a socket outside the session directory`
26. `the bridge refuses a session directory that is a symbolic link`
27. `the bridge refuses a socket inside a symlinked subdirectory`
28. `the bridge accepts a socket in a nested directory of the session directory`
29. `agent.endInput closes the child's stdin, and an unknown agent is refused`
30. `a snapshot and a clean apply cross the wire and commit nothing`
31. `a conflicting apply over the wire is a result with the paths, not an error`

### `apps/local-agent-bridge/test/session-file.test.ts` — 3 (`EPERM` on POSIX modes)

1. `writeSessionFile creates a 0700 directory and a 0600 session file`
2. `writeSessionFile corrects the modes of a pre-existing directory and file`
3. `writeSessionFile replaces a planted symlink instead of writing through it`

### `apps/local-agent-bridge/test/worktree.test.ts` — 2 (`EPERM` on symlink, Windows modes)

1. `creation refuses symlink escape and removal refuses dirty worktrees`
2. `recovery journal writes atomic restrictive metadata-only records`

### `apps/local-agent-bridge/test/agent-process.test.ts` — 1 (timing: `SIGTERM` vs `SIGKILL`)

1. `the registry escalates an interactive child from SIGTERM to SIGKILL`

### `packages/db/test/migrations.test.ts` — 3, only with `DATABASE_URL` set (`spawn psql ENOENT`)

1. `the migrations apply to an empty database`
2. `duplicate memberships and unknown workspaces are rejected`
3. `the control plane refuses what it claims to refuse`

**Assertion:** these are the only failing names. Every other test in the runs above passed. A failure
whose name is not in this list is a regression, not the baseline.

## 6. What this does not prove

- **No contributed view paints this.** `codehaven.incomingChanges` is not contributed in this branch.
  `setIncomingChanges` is optional and nothing calls it; the paint is the UI lane's, per the handoff.
- **The conflict row does not enumerate conflicted paths.** The server stores none: `snapshots` has no
  such column, and `recordApply` accepts `conflictedPaths` in its payload only to discard it (the
  adapter's `update` never receives it). No bridge command reads the local journal either —
  `git.status` answers `branch` and `head` only.
- **A resolved conflict cannot be recorded.** `recordApply` matches `state = 'reviewed'`, so a row
  that reached `conflicted` is terminal; resolving the files in the lane does not move it.
- **The read is one page of ten per lane.** `PAGE` in `incoming-changes-read.ts` asks for ten and the
  server clamps whatever it is handed. A lane with more than ten snapshots is shown its newest ten.
- **A tooltip names five changed paths and counts the rest.** `TOOLTIP_PATHS` is 5; the tooltip says
  "and N more", never every path.
- **The bridge in the driven run is stubbed.** `gitDiff` is a function in the test file answering for
  the published commits. The server, database, client and model are real; the diff is the only
  stubbed thing.
- **Nothing was demonstrated to a person.** The gate is a driven test, not a manual run, and no
  screenshot, recording or human observation backs any claim above.
