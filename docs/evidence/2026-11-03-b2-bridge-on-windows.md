# The bridge binds on Windows: gate evidence

**Date:** 2026-11-03
**Branch:** `cp5.7-lane-manifest`
**Subject:** the local bridge reaching a Windows machine over a named pipe, the one address rule both
processes now call, the session directory's move into the root the OS restricts to this user, and what
none of that proves
**Source SHA:** the eleven commits of this slice — `dd08e660` (the plan), `8b92fb56` (the address module),
`03681a58` (bind on a pipe), `1598d4d7` (name the address after the directory exists), `cef1aaad`
(`git.status` publishes the resolved root), `07fca5c6` + `07359875` (the suite reaches the bridge by its
own rule; the two signal assertions Windows cannot make), `2c4f3426` (privacy and the link escape
asserted this platform's way), `a4bd4438` (the client reaches a pipe as readily as a socket),
`4fac8928` (the session directory default sits in the restricted root), `9cc74206` (the lane-event
cursor read against a real database).
**HEAD when this bundle was written:** `9cc74206`
**Working tree at measurement:** the three files this bundle's commit touches. Pre-existing local state
that is **not** part of this bundle and was **not** touched by it: `.qoder/repowiki/**` (regenerated
knowledge docs), `design/studio/package-lock.json` (CRLF churn only — 34 insertions, 34 deletions, the
`AGENTS.md` §6.3 trap), and the untracked `.opencode/omnirush/`, `.qoder/repowiki/en/`,
`.qoder/repowiki/knowledge/en/Repository Root Configuration & Documentation/` and `app icon.ico`.

## Status: **the bridge starts, serves and launches a real provider on Windows, and the documented
55-failure class is down to 1 — and none of it is a watched run**

Six claims are held by commands that ran on this machine:

1. **A bridge binds on Windows.** `apps/local-agent-bridge/test/server.test.ts` is **36 tests — 31
   pass, 0 fail, 5 skip** where it was 32 failures. The whole bridge directory is **134 — 126 pass,
   1 fail, 7 skip**.
2. **The other side of the wire reaches it.** `apps/desktop-extension/test/bridge-client/client.test.ts`
   is **18/18** (was 17 failures), and the whole extension directory is **406 — 406 pass, 0 fail**.
3. **A provider was launched through the bridge protocol on Windows**, over a named pipe, from a
   lane-start handoff: `node --test apps/desktop-extension/test/opencode-bridge-live.ts` → **1/1 pass in
   5.6 s**. That closes the specific limit `nextsteps.md` §2.1 recorded on 2026-11-01 ("the full
   lane-start handoff over the bridge protocol was never observed, because the bridge's Unix-socket bind
   is refused on Windows").
4. **The unit suite's Windows residue is one test, not a class.** 2182 tests — 2058 pass, **1 fail**,
   0 cancelled, 123 skip without a database; 2182 — 2169 pass, **6 fail**, 0 cancelled, 7 skip with one.
5. **The integration suite is green on Windows.** 62 — 62 pass, 0 fail, both with and without
   `DATABASE_URL` (was 48 pass / 14 fail).
6. **The token's default directory is now in the root this machine restricts to this user**, because the
   old default sat in `%TEMP%`, which carries a permissive security descriptor here.

Seven things this bundle does **not** claim:

- **No watched run — E.3 is still open.** One test's console is not a person watching a product surface.
- **No Codex or Claude model call.** The probe above is OpenCode only.
- **A pipe is not a mode bit.** Confidentiality now rests on the session token and the directory's
  security descriptor, not on `0600`/`0700`, which Windows ignores. A local process that can read the
  session file can still speak to the bridge — as it can on POSIX (§6).
- **The pipe's own Windows ACL was not measured.** Nothing here checked who can open
  `\\.\pipe\codehaven-<hash>` (§6.3).
- **CI on Linux was not re-run at this head** and CI remains the arbiter (§8).
- **The realtime stream was read, not fixed.** Task 8's database tests found the lane poll's
  deliberate re-read and left it alone (§9).
- **The front door is still not integrated with any of it** — `design/studio` imports no contracts, has
  no proxy, and sits outside every gate (§10).

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11 (`10.0.26300`), Git Bash, commands run from the repository root |
| Node | **`v24.19.0`** |
| Postgres | the embedded `scripts/live-db.mjs` instance — 127.0.0.1:55432, role `codehaven`, db `codehaven_test`, reachable from this shell (`select current_database()` → `codehaven_test`) |
| `psql` on PATH | **no** — the five `packages/db` suites that shell out to it fail with `ENOENT` (§4) |
| `DATABASE_URL` | **two unit runs**: one with it unset, one set to the embedded instance. Both integration runs recorded; the unit-with-DB and one integration run had `DATABASE_URL` set |
| Working copy | **CRLF** (`core.autocrlf=true`), the index is LF. `pnpm format:check` over the working copy reports the whole tree; that is `AGENTS.md` §6.3, not a defect, and no formatter was run over the tree |

Every number below is a Windows 11, Node `v24.19.0` number. A count that differs is a finding; record
it with the OS, the Node version and whether `DATABASE_URL` was set.

## 2. Authority documents

- `AGENTS.md` — §2 ("done" means a gate that was checked), §5.1 (never weaken a failing test), §5.3 (the
  security rules this slice is mostly about), §6.2 (the Windows socket class), §6.3 (the CRLF trap).
- `docs/superpowers/plans/2026-11-03-b2-bridge-on-windows.md` — the plan: seven tasks, the address rule,
  the per-platform privacy assertions, the re-measure gate. Two more (the lane-event cursor read, the
  session-directory default) were added while it ran.
- `.superpowers/sdd/2026-11-03-b2-bridge-on-windows/progress.md` — this slice's ledger: the three review
  rounds on the session-directory task, and the rulings below.
- `docs/adr/` — ADR-0006 (no context manifest in a prompt) and ADR-0009 (the lane-event contract) bound
  the two suites this slice touches.

## 3. The commands, and the numbers they printed

Each was run from the repository root. Raw output is in the slice's workspace directory
(`unit-nodb.txt`, `unit-db.txt`, `integration-db.txt`, `integration-nodb.txt`, `typecheck.txt`,
`lint.txt`, `opencode-bridge-live.txt`).

| Command | Printed |
|---|---|
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` (no `DATABASE_URL`) | `ℹ tests 2182` · `ℹ pass 2058` · `ℹ fail 1` · `ℹ cancelled 0` · `ℹ skipped 123` |
| same, `DATABASE_URL='postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test'` | `ℹ tests 2182` · `ℹ pass 2169` · `ℹ fail 6` · `ℹ cancelled 0` · `ℹ skipped 7` |
| `node --test "tests/integration/**/*.test.ts"` (with `DATABASE_URL`) | `ℹ tests 62` · `ℹ pass 62` · `ℹ fail 0` · `ℹ cancelled 0` · `ℹ skipped 0` |
| same, no `DATABASE_URL` | `ℹ tests 62` · `ℹ pass 62` · `ℹ fail 0` · `ℹ cancelled 0` · `ℹ skipped 0` |
| `pnpm typecheck` (`tsc --build --force && tsc -p tsconfig.test.json`) | exit **0** |
| `pnpm lint` (`biome check --formatter-enabled=false .`) | exit **0** — "Checked **410** files … No fixes applied" |
| `node --test apps/desktop-extension/test/opencode-bridge-live.ts` | `✔ … (5631ms)` · `ℹ tests 1` · `ℹ pass 1` · `ℹ fail 0` |

`pnpm test` and `pnpm test:integration` are those two `node --test` globs verbatim (root
`package.json`); `node` was invoked directly because `pnpm run` re-verifies `node_modules` and can prune
the hand-made links on this machine (`AGENTS.md` §6.1).

**The baseline moved in the direction the plan predicted, and further.** `nextsteps.md` §1 recorded, on
2026-11-01 at `fb85e2c2`, **2153 — 1985 pass / 55 fail / 113 skip** without a database and **2091 — 60
fail / 2 skip** with one; `Integration — Windows` was **62 — 48 pass / 14 fail**. Now:

| | 2026-11-01 (`fb85e2c2`) | 2026-11-03 (`9cc74206`) |
|---|---|---|
| Unit, no database | 2153 / 1985 pass / **55 fail** / 113 skip | 2182 / 2058 pass / **1 fail** / 123 skip |
| Unit, with database | 2091 / **60 fail** / 2 skip | 2182 / 2169 pass / **6 fail** / 7 skip |
| Integration, Windows | 62 / 48 pass / **14 fail** | 62 / **62 pass / 0 fail** |

The arithmetic of the no-database run: **+29 tests, +73 pass, −54 fail, +10 skip**. 73 = the 29 new
tests plus 44 formerly-failing cases that now pass; 54 = those 44 plus 10 formerly-failing cases that now
skip because Windows cannot express what they assert. **55 becomes 1.**

## 4. What the residue is

The no-database run's single failure, and the only one:

```
test at apps\local-agent-bridge\test\agent-process.test.ts:140:1
✖ the registry escalates an interactive child from SIGTERM to SIGKILL (70.85ms)
  + actual 'SIGTERM'   - expected 'SIGKILL'
```

That is the documented count-that-moves-by-one: the escalation depends on how long an interactive child
takes to die, and `nextsteps.md` §1 already says so. It was **not** weakened, skipped or deleted.

The database run adds five, all one cause — this machine has no `psql`:

```
Error: psql could not run … : spawn psql ENOENT      packages/db/test/lane-events.test.ts:17
                                                       packages/db/test/migrations.test.ts:474, :486, :547
                                                       packages/db/test/policies.test.ts:507
```

**A finding about the documents, not the code:** `AGENTS.md` §8 says four `psql`-dependent tests fail
when `DATABASE_URL` is set. The measured number is **five** — `packages/db/test/lane-events.test.ts:17`
joins the three in `migrations.test.ts` and one in `policies.test.ts`. `progress.md` §7.1 already counted
five on 2026-10-31, so the `AGENTS.md` line is stale rather than a new defect. It is corrected in this
bundle's commit.

The 123 skips without a database are the DB-gated suites plus the platform-inexpressible cases. In the
bridge directory the 7 skips are: 3 signal-class in `server.test.ts` (Windows has no deliverable or
ignorable `SIGTERM`, so the escalation and the clean shutdown have no trigger to observe), 1 in
`server.test.ts` for `a clean close unlinks the socket file` (a named pipe has no file to unlink), 1 for
`the bridge refuses a session directory owned by another user` (`process.getuid` does not exist here),
and 1 in `endpoint.test.ts` for the POSIX address shape. **Each names its platform limitation in the skip
reason** — none of them is a failure turned off.

## 5. The address: one rule, both processes

`apps/local-agent-bridge/src/endpoint.ts` now owns the answer to "where is a bridge reached", and
`bridgeEndpoint(sessionDirectory)` returns `…/bridge.sock` off-platform and
`\\.\pipe\codehaven-<sha256(realpath(sessionDirectory))[:32]>` on win32. Both the server's `listen` and
the extension's `connect` call it, so the reader cannot look somewhere the writer did not write. The name
is derived from the directory rather than random, so the property POSIX gets from one directory holding
one socket survives: a second bridge on the same directory finds the address in use and refuses to start
instead of replacing a live one. It is a hash and not the path because a pipe name is world-visible and a
session directory is a user's private path.

Two defects the rule fixed, both measured rather than reasoned:

- **`path.resolve` corrupts a pipe name.** An explicit `--socket '\\.\pipe\x'` collapsed to
  `C:\.pix` — so "the explicit value still wins" was false on Windows for exactly the values Windows
  needs. The endpoint module keeps a pipe name intact and resolves only a path (`1598d4d7`).
- **`git.status` answered with the unresolved root.** The fifth reader of `git rev-parse
  --show-toplevel` compared a raw value where its four siblings had resolved one, so on Windows — where a
  junction reads back as a symlink — an approved workspace could be reported as outside itself
  (`cef1aaad`).

## 6. The token: what Windows actually protects, and what it does not

### 6.1 The default was in the wrong directory

`defaultSessionDir()` was `os.tmpdir()/codehaven-bridge-<user>`. `icacls %TEMP%` on this machine grants
`(OI)(CI)(M)` — modify, inherited — to **two security principals besides SYSTEM, Administrators and this
user**, and `chmodSync(dir, 0o700)` is inert on NTFS: every mode set here reads back 438 or 493 whatever
is asked. So the session file — which carries the bearer token for local IPC — sat in a directory other
local principals could write into, and the code that believed it had restricted the directory had no way
to know.

`icacls %LOCALAPPDATA%` here: SYSTEM + Administrators + this user, inherited, **no foreign Modify**.
That is the root the default now uses. `packages/contracts/src/bridge.ts` owns the rule —
`bridgeSessionDirectoryRoot` on win32, `os.tmpdir()` elsewhere — and refuses a `LOCALAPPDATA` that is
empty, relative, a UNC share, or **inside** the temp directory it is meant to escape; the home-directory
fallback is held to the same containment test, and a machine with no clean root is refused rather than
given a guess. `bridgeSessionDirectoryPath` composes that root with the per-user name, so the bridge and
the extension call the same function. `apps/local-agent-bridge/src/main.ts` refuses a composed directory
it cannot make absolute **before it creates anything** — `path.resolve` would otherwise anchor a relative
value at the cwd, which is the repository the person pointed the bridge at.

### 6.2 The guarantee is a different kind than the one POSIX gave

On POSIX the directory's `0700` and the file's `0600` are the carrier: a process that is not this user
cannot open them. On Windows the carrier is the **security descriptor of the directory** plus the
**secrecy of the 64-hex token inside the session file**. Consequences, stated plainly:

- **A local process running as this user can read the session file and therefore speak to the bridge.**
  That was equally true on POSIX — the mode permits the owner. The bridge's answer to a local process is
  the per-workspace approval gate (`AGENTS.md` §5.3), not the filesystem.
- **A local process as *another* user** is stopped by the descriptor on Windows and by the mode bits on
  POSIX. The two are now tested the same way they are true: `apps/local-agent-bridge/test/platform-privacy.ts`
  asserts the security descriptor deep-equals `[]` foreign entries on win32 and asserts mode bits
  elsewhere, and the mode-bit assertions are inert on NTFS **by design** — the descriptor is what carries
  it.
- **`\\.\pipe\` names are a global namespace.** Nothing here proves a Windows *pipe* SD restricts who may
  open it — see §6.3.

### 6.3 What was NOT measured about the pipe

The pipe's own Windows access check was not inspected: no command here asked who can open
`\\.\pipe\codehaven-<hash>`. The design does not depend on that answer for authority — every request
carries the token — but a reader who wants "only this user can even connect" should not take it from this
bundle.

## 7. What the live probe proves, and the three things it does not

`apps/desktop-extension/test/opencode-bridge-live.ts` starts a **real bridge server** on a **real named
pipe**, writes a **real session file**, connects with the **extension's real client**, and launches
OpenCode from a lane-start handoff whose cwd is a provisioned worktree and whose environment is the
declared allowlisted set. It asserts the event stream parses against `agentEventSchema`, begins
`session_started` and ends `session_finished` with `agentState: "completed"`. **1/1, 5.6 s, exit 0.**

That is the bridge path, which `nextsteps.md` §2.1 said had never been observed on this platform. It is
**not**:

- **E.3.** Nobody watched this in a product surface; a passing test's stdout is not a person seeing a run.
- **A product launch.** The composition root of `apps/api` still does not launch an adapter, and the
  approval in this probe is `confirm: async () => true` — a test standing in for a person who chose to
  run it.
- **A child-reaping guarantee.** `opencode acp` does not exit on its own; this probe's teardown closes the
  server, which reaps the agent. The product's reaping is still what §2.1 recorded.

## 8. CI is still the arbiter

**No CI run was made for any commit in this slice.** Nothing was pushed. The Linux numbers in
`nextsteps.md` §1 (1787 — 1710 pass / 0 fail without a database; 1785 pass / 1 fail with one) are from
2026-10-29 at an earlier head and are **not** re-measured here.

This slice *converts* Windows failures into passes and into explicitly-reasoned skips; it does not change
what a Linux run does, except where the new `packages/contracts` and `endpoint` tests add cases. **The one
Linux risk this bundle cannot rule out** is the new win32-branch code path being untested there by
construction: the `bridgeSessionDirectoryRoot` tests are platform-agnostic inputs and run on both, but the
`icacls` helper is win32-only and Linux simply never exercises it.

## 9. The realtime stream: read, not changed

Task 8 put the lane-event cursor read under a real database
(`apps/api/test/adapters/postgres-lane-events-live.test.ts`, **9 tests** against PostgreSQL 16 on this
machine): the `after` boundary is exclusive, the order is `recorded_at, lane_id, lane_sequence`, paging
advances oldest-first under `limit`, and `agentStatus` comes from `lanes` rather than the event row.

Reading it surfaced `apps/api/src/realtime-stream.ts:219-251`: when a poll returns a full batch, the
watermark steps **back one millisecond** so the next poll re-reads any tie the limit cut in half, and the
client drops the duplicates by `laneSequence`. **That is deliberate and documented at the call site**, not
a defect, and this slice changed none of it. Recorded here because the behaviour is load-bearing for
anyone who later moves `recorded_at` precision or the `BATCH` size.

## 10. Parked follow-ups (all measured, none fixed)

- `apps/local-agent-bridge/test/server.test.ts:74`, `:214` and `workspace.test.ts:11` still build their
  temp base with `mkdtempSync(path.join(tmpdir(), …))` — the permissive descriptor this slice ruled out
  for production. A fixture token under it on Windows is the same exposure in miniature.
- `apps/local-agent-bridge/test/apply-recovery.test.ts:203-208` skips a privacy claim that is now
  assertable on Windows through the §6.2 helper.
- The wiring test in `session-file.test.ts` greps whole source files for the absence of a hand-joined
  temp path; a comment or an unrelated call could trip it. Deliberate — a false failure here is cheaper
  than the drift it guards.
- **The front door is unintegrated by construction:** `design/studio` imports nothing from
  `@codehaven/contracts`, has no dev proxy, is outside `pnpm-workspace.yaml`, and is named in no CI step.
  `apps/bff/src/server.ts:309-315` does `await upstream.text()` before `response.end(text)`, so the
  gateway **cannot carry the SSE lane stream** the CP7 realtime route serves. That is the first thing the
  integration plan has to answer.

## 11. How to reproduce

```bash
node scripts/live-db.mjs up &                      # 127.0.0.1:55432
unset DATABASE_URL
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
export DATABASE_URL='postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test'
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node --test "tests/integration/**/*.test.ts"
pnpm typecheck && pnpm lint
node --test apps/desktop-extension/test/opencode-bridge-live.ts   # launches a real provider
```

Expected on Windows: 1 failure (`agent-process.test.ts:140`, timing-dependent — it may pass), plus 5
`psql` `ENOENT` failures in the `DATABASE_URL` run, and 0 integration failures. `pnpm test` is the same
glob as the `node --test` line; `node` is invoked directly for the `AGENTS.md` §6.1 reason.
