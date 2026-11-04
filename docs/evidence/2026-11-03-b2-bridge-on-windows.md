# The bridge binds on Windows: gate evidence

**Date:** 2026-11-04. The file keeps the plan's date in its name; the runs it records crossed midnight
into 2026-11-04 — the captured gate files are stamped `2026-11-04 00:55`–`01:02`. §12 is the whole-branch
review of this slice, its fix batch, and the numbers that batch re-measured.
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
cursor read against a real database), `2c704f16` (this bundle), and `31e924ac` — the fix batch the
whole-branch review asked for (§12).
**HEAD when this bundle was written:** `2c704f16`; **HEAD as of §12 and every number in §§3–4:**
`31e924ac`.
**Working tree at measurement:** the files this bundle's commit touches, plus `nextsteps.md`, `AGENTS.md`
and `progress.md` — the three roadmaps §12 corrects. Pre-existing local state
that is **not** part of this bundle and was **not** touched by it: `.qoder/repowiki/**` (regenerated
knowledge docs), `design/studio/package-lock.json` (CRLF churn only — 34 insertions, 34 deletions, the
`AGENTS.md` §6.3 trap), and the untracked `.opencode/omnirush/`, `.qoder/repowiki/en/`,
`.qoder/repowiki/knowledge/en/Repository Root Configuration & Documentation/` and `app icon.ico`.

## Status: **the bridge starts, serves and launches a real provider on Windows, and the documented
55-failure class is down to 1 — and none of it is a watched run**

Six claims are held by commands that ran on this machine. Every number below is the `31e924ac` number;
§12 records what the whole-branch review found in the earlier wording and what its fix batch re-measured.

1. **A bridge binds on Windows.** `apps/local-agent-bridge/test/server.test.ts` is **37 tests — 32
   pass, 0 fail, 5 skip** where it was 32 failures. The whole bridge directory is **137 — 130 pass,
   1 fail, 6 skip**.
2. **The other side of the wire reaches it.** `apps/desktop-extension/test/bridge-client/client.test.ts`
   is **18/18** (was 17 failures), and the whole extension directory is **406 — 406 pass, 0 fail**.
3. **A provider was launched through the bridge protocol on Windows**, over a named pipe, from a
   lane-start handoff whose working directory is a fixture directory standing in for a worktree (§7):
   `node --test apps/desktop-extension/test/opencode-bridge-live.ts` → **1/1 pass in
   5.6 s**. That closes the specific limit `nextsteps.md` §2.1 recorded on 2026-11-01 ("the full
   lane-start handoff over the bridge protocol was never observed, because the bridge's Unix-socket bind
   is refused on Windows").
4. **The unit suite's Windows residue is one test, not a class.** 2187 tests — 2064 pass, **1 fail**,
   0 cancelled, 122 skip without a database; 2187 — 2175 pass, **6 fail**, 0 cancelled, 6 skip with one.
5. **The integration suite is green on Windows.** 62 — 62 pass, 0 fail, both with and without
   `DATABASE_URL` (was 48 pass / 14 fail).
6. **The token's default directory is in the root this machine restricts to this user, and one refusal
   covers both processes that compose it**, because the old default sat in `%TEMP%`, which carries a
   permissive security descriptor here (§6).

Nine things this bundle does **not** claim:

- **No watched run — E.3 is still open.** One test's console is not a person watching a product surface.
- **No Codex or Claude model call.** The probe above is OpenCode only.
- **A pipe is not a mode bit.** Confidentiality now rests on the session token and the directory's
  security descriptor, not on `0600`/`0700`, which Windows ignores. A local process that can read the
  session file can still speak to the bridge — as it can on POSIX (§6).
- **The pipe name is not a secret.** It is a hash of the session directory, and the default directory
  name is derived from the username, so any local process can compute the address of a default bridge.
  The hash buys collision freedom, not invisibility (§5).
- **No production code checks the directory's descriptor.** The suite asserts it; the process sets mode
  bits this platform ignores, so an explicit `--session-dir` outside the restricted root is accepted
  unchecked (§6.4).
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
| `psql` on PATH | **no** — the five `packages/db` **tests** (in three files) that shell out to it fail with `ENOENT` (§4) |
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
- `.superpowers/sdd/2026-11-03-b2-bridge-on-windows/final-review-report.md` and `fix-re-review.md` — the
  whole-branch review (§12) and the scoped re-review of its fix batch. The second carries the limit that
  it ran in the controller's seat.
- `docs/adr/` — ADR-0006 (no context manifest in a prompt) and ADR-0009 (the lane-event contract) bound
  the two suites this slice touches.

## 3. The commands, and the numbers they printed

Each was run from the repository root. Raw output is in the slice's workspace directory. The
`2c704f16` captures are `unit-nodb.txt`, `unit-db.txt`, `integration-db.txt`, `integration-nodb.txt`,
`typecheck.txt`, `lint.txt`, `opencode-bridge-live.txt`; the `31e924ac` captures quoted in the table are
`fixgate-unit-nodb.txt`, `fixgate-unit-db.txt`, `fixgate-integration-{db,nodb}.txt`,
`fixgate-typecheck.txt`, `fixgate-lint.txt`, and the per-suite re-measures this section's claims 1 and 2
quote are `docgate-{bridge,server,contracts,extension}.txt`.

| Command | Printed |
|---|---|
| `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` (no `DATABASE_URL`) | `ℹ tests 2187` · `ℹ pass 2064` · `ℹ fail 1` · `ℹ cancelled 0` · `ℹ skipped 122` |
| same, `DATABASE_URL='postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test'` | `ℹ tests 2187` · `ℹ pass 2175` · `ℹ fail 6` · `ℹ cancelled 0` · `ℹ skipped 6` |
| `node --test "tests/integration/**/*.test.ts"` (with `DATABASE_URL`) | `ℹ tests 62` · `ℹ pass 62` · `ℹ fail 0` · `ℹ cancelled 0` · `ℹ skipped 0` |
| same, no `DATABASE_URL` | `ℹ tests 62` · `ℹ pass 62` · `ℹ fail 0` · `ℹ cancelled 0` · `ℹ skipped 0` |
| `pnpm typecheck` (`tsc --build --force && tsc -p tsconfig.test.json`) | exit **0** — `fixgate-typecheck.txt` prints the command **and** `exit 0`. The earlier `typecheck.txt` printed only the command line, which cannot distinguish success from a truncated capture (`pnpm typecheck` is silent on success); review finding M-10, and the reason this capture carries the exit line. |
| `pnpm lint` (`biome check --formatter-enabled=false .`) | exit **0** — "Checked **410** files … No fixes applied" |
| `node --test apps/desktop-extension/test/opencode-bridge-live.ts` | `✔ … (5631ms)` · `ℹ tests 1` · `ℹ pass 1` · `ℹ fail 0` |

`pnpm test` and `pnpm test:integration` are those two `node --test` globs verbatim (root
`package.json`); `node` was invoked directly because `pnpm run` re-verifies `node_modules` and can prune
the hand-made links on this machine (`AGENTS.md` §6.1).

**The baseline moved in the direction the plan predicted, and further.** `nextsteps.md` §1 recorded, on
2026-11-01 at `fb85e2c2`, **2153 — 1985 pass / 55 fail / 113 skip** without a database; `Integration —
Windows` was **62 — 48 pass / 14 fail**. The **with-database** baseline is not a `nextsteps.md` row: it
comes from the plan (`docs/superpowers/plans/2026-11-03-b2-bridge-on-windows.md:32`), which records
**2153 — 2091 pass / 60 fail / 0 cancelled / 2 skip**. Now:

| | 2026-11-01 (`fb85e2c2`) | 2026-11-04 (`31e924ac`) |
|---|---|---|
| Unit, no database | 2153 / 1985 pass / **55 fail** / 113 skip | 2187 / 2064 pass / **1 fail** / 122 skip |
| Unit, with database | 2153 / 2091 pass / **60 fail** / 2 skip | 2187 / 2175 pass / **6 fail** / 6 skip |
| Integration, Windows | 62 / 48 pass / **14 fail** | 62 / **62 pass / 0 fail** |

The arithmetic of the no-database run: **+34 tests, +79 pass, −54 fail, +9 skip**. Of the 34 new tests,
**29 pass** and **5 skip** — the 5 are the `changedAfter` cases in
`apps/api/test/adapters/postgres-lane-events-live.test.ts`, which need a database. So the conversion of
the old residue is **50 formerly-failing cases that now pass and 4 formerly-failing cases that now skip**
(79 = 29 + 50; 54 = 50 + 4; 9 = 5 + 4). **55 becomes 1.** An earlier version of this section claimed the 29
new tests all passed and decomposed the rest as 44 now-passing plus 10 now-skipping; the review's I-5
showed the printed gate file does not support that — five of the new tests skip without a database — and
the decomposition above is the one both runs force. The intermediate head, `2c704f16`, printed
2182 / 2058 pass / 1 fail / 123 skip; the §12 fix batch's own net against it is **+5 tests, +6 pass, −1
skip**, the −1 being the converted skip in §4. The with-database run reconciles the same way:
2091 → 2175 pass is +34 new + 50 converted, 60 → 6 fail is −50 converted −4 turned into skips, and
2 → 6 skips is those 4.

## 4. What the residue is

The no-database run's single failure, and the only one:

```
test at apps\local-agent-bridge\test\agent-process.test.ts:140:1
✖ the registry escalates an interactive child from SIGTERM to SIGKILL (70.85ms)
  + actual 'SIGTERM'   - expected 'SIGKILL'
```

That is the documented count-that-moves-by-one: the escalation depends on how long an interactive child
takes to die, and `nextsteps.md` §1 already says so. It was **not** weakened, skipped or deleted. The
`31e924ac` re-measure (`fixgate-unit-nodb.txt`, and the bridge-directory run in `docgate-bridge.txt`)
printed the same test, same expected/actual pair, at 54.1 ms.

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

The 122 skips without a database are the DB-gated suites plus the platform-inexpressible cases. In the
bridge directory the 6 skips are: 3 signal-class in `server.test.ts` (Windows terminates a process
outright, so a child cannot ignore `SIGTERM` and the escalation, the clean shutdown and the
signal-race-after-announce cases have no trigger to observe), 1 in `server.test.ts` for
`a clean close unlinks the socket file` (a named pipe has no file to unlink), 1 for
`the bridge refuses a session directory owned by another user` (`process.getuid` does not exist here),
and 1 in `endpoint.test.ts` for the POSIX address shape. **Each prints its reason after the `# SKIP`
marker** — the last of those reasons used to be a bare `{ skip: process.platform === "win32" }`, which
`AGENTS.md` §5.1 does not allow; §12 records the fix. An earlier version of this section listed **seven**
skips and omitted the seventh, `apply-recovery.test.ts:208`, a pre-existing "POSIX file modes are not
enforced on Windows" skip whose claim §10 said was then assertable here. The fix batch converted it: the
case now runs against `privateRoot()` and `assertPrivateFile`, which is why the directory is at 6 skips
and not 7. None of the remaining six is a failure turned off.

## 5. The address: one rule, and the file that carries it to the other process

`apps/local-agent-bridge/src/endpoint.ts` owns the answer to "where is a bridge reached", and
`bridgeEndpoint(sessionDirectory)` returns `…/bridge.sock` off-platform and
`\\.\pipe\codehaven-<sha256(realpath(sessionDirectory))[:32]>` on win32. **In production it has one
caller**: the bridge composes the address at `apps/local-agent-bridge/src/main.ts:196` and writes it into
the session file, and the extension's client connects to the value it reads there
(`apps/desktop-extension/src/bridge-client/client.ts:245`, `openSocket(session.socketPath, …)`). The reader therefore cannot look somewhere the
writer did not write — but the guarantee travels through the session file, not through a shared call. An
earlier version of this section said "both the server's `listen` and the extension's `connect` call it",
which the grep does not support (review finding I-3). What *is* one rule both processes call is
`bridgeSessionDirectoryPath`: `main.ts` and `apps/desktop-extension/src/extension.ts` compose the session
directory through the same contracts function (§6.1).

The name is derived from the directory rather than random, so the property POSIX gets from one directory
holding one socket survives: a second bridge on the same directory finds the address in use and refuses to
start instead of replacing a live one — and the check is a connection attempt, `probeBridgeAddress`, that
settles on `connect`, `error` **or a 2 s deadline**, so a non-node process holding the pipe name cannot
wedge startup (a timeout is read as "in use", i.e. fail closed; §12 M-1).

**The hash is not a secret.** An earlier sentence here justified the hash by saying a pipe name is
world-visible while a session directory is a private path. That overstates it: the default directory is
`%LOCALAPPDATA%\codehaven-bridge-<username>` and the username is readable by any local process, so
anyone on this machine can compute a default bridge's address. What the 32-hex truncation buys is
**collision freedom** — two directories naming distinct pipes without coordination — not invisibility. The
honest consequence: a local process that pre-registers the predicted name makes `server.listen` fail and
the bridge refuse to start. That is a denial of service, not a takeover — the session file, and therefore
the token, is written only after the in-use check and a successful bind, so a defeated bridge leaks
nothing.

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
fallback is held to **both** tests, locality-and-absoluteness and containment, so a domain-joined
`os.homedir()` answering `\\file.corp\Users$\ada` is refused rather than composed into a network-share
root (review finding I-1; `packages/contracts/test/bridge.test.ts` covers the UNC-home and relative-home
cases). `bridgeSessionDirectoryPath` composes that root with the per-user name and **refuses a
composition it cannot make absolute**, so the writer and the reader are covered by one refusal instead of
the writer's check alone (I-2). The bridge and the extension call the same function;
`apps/desktop-extension/src/extension.ts` turns a refusal into a warning message and no path, which the
client already treats as "the bridge is unavailable" rather than reading a `session.json` out of the
working tree. `apps/local-agent-bridge/src/main.ts` still refuses a relative `--session-dir` **before it
creates anything** — `path.resolve` would otherwise anchor it at the cwd, which is the repository the
person pointed the bridge at — and that refusal is operator-only: a default composed by the rule is never
put through it.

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
  it. The word "foreign" is defined by an allow-list, and it exempts `NT AUTHORITY\SYSTEM`,
  `BUILTIN\Administrators` and `CREATOR OWNER`: a passing run means no principal outside this account or
  this machine's administrators can reach the directory. That is the defensible reading (an administrator
  can read anything on the box), but it is not "only this user".
- **`\\.\pipe\` names are a global namespace.** Nothing here proves a Windows *pipe* SD restricts who may
  open it — see §6.3.

### 6.3 What was NOT measured about the pipe

The pipe's own Windows access check was not inspected: no command here asked who can open
`\\.\pipe\codehaven-<hash>`. The design does not depend on that answer for authority — every request
carries the token — but a reader who wants "only this user can even connect" should not take it from this
bundle.

### 6.4 What the process does not check, only the suite does

The privacy of the token directory comes from the descriptor `%LOCALAPPDATA%` **inherits**, and nothing in
production sets or verifies it. `mkdirSync(…, {mode: 0o700})` and `chmodSync(…, 0o700)` are inert on NTFS
(§1), `writeSessionFile`'s own doc comment now says so per platform, and `assertSessionDirectory`
(`apps/local-agent-bridge/src/main.ts`) checks reparse-point-ness, directory-ness and — where
`process.getuid` exists, which is not here — ownership. The consequence is an operator risk, not a
default-path risk: `icacls` says the default root has no foreign Modify entry, and the suite proves it
(`apps/local-agent-bridge/test/platform-privacy.ts`), but a person who starts the bridge with
`--session-dir D:\shared\bridge`, or whose `LOCALAPPDATA` points at a junction or an 8.3 short name inside
the temp tree, gets a token written into a directory no running process examined. Making the process
verify the descriptor with the same allow-list would turn `icacls.exe` into a startup dependency and would
refuse to start the bridge at all on a machine with a foreign Modify entry — a fail-closed-versus-degrade
deployment decision the review raised (I-11b) and the human has not made. It is recorded as open in
`nextsteps.md` §3.2.

## 7. What the live probe proves, and the four things it does not

`apps/desktop-extension/test/opencode-bridge-live.ts` starts a **real bridge server** on a **real named
pipe**, writes a **real session file**, connects with the **extension's real client**, and launches
OpenCode from a lane-start handoff whose environment is the declared allowlisted set. **1/1, 5.6 s,
exit 0.** It asserts the event stream parses against `agentEventSchema`, begins
`session_started` and ends `session_finished` with `agentState: "completed"`.

What the handoff is stood in for, stated exactly (review finding I-4 — an earlier version of this section
said "a provisioned worktree"): `:82` is `const worktree = path.join(root, "worktree"); mkdirSync(…)`, an
**empty directory**, not a `git worktree`; `:140` supplies a fabricated
`baseCommit: "0123456789abcdef…"`; `:150` sets `confirm: async () => true`; `:157` sets
`fileExists: () => true`. Nothing in the run provisions a worktree or writes a lane row. So the sentence
`nextsteps.md` §2.1 says must exist — "a provisioned worktree and a lane row fed by its events" — is still
unmet: this probe proves the **transport and the launch**, not the persistence path around them.

That is the bridge path, which `nextsteps.md` §2.1 said had never been observed on this platform. It is
**not**:

- **E.3.** Nobody watched this in a product surface; a passing test's stdout is not a person seeing a run.
- **A product launch.** The composition root of `apps/api` still does not launch an adapter, and the
  approval in this probe is `confirm: async () => true` — a test standing in for a person who chose to
  run it.
- **A worktree, a lane row or a database.** See the paragraph above.
- **A child-reaping guarantee.** `opencode acp` does not exit on its own; this probe's teardown closes the
  server, which reaps the agent. The product's reaping is still what §2.1 recorded.

## 8. CI is still the arbiter

**No CI run was made for any commit in this slice**, including the §12 fix batch. Nothing was pushed. The
Linux numbers in
`nextsteps.md` §1 (1787 — 1710 pass / 0 fail without a database; 1785 pass / 1 fail with one) are from
2026-10-29 at an earlier head and are **not** re-measured here.

This slice *converts* Windows failures into passes and into explicitly-reasoned skips; it does not change
what a Linux run does, except where the new `packages/contracts` and `endpoint` tests add cases. **The one
Linux risk this bundle cannot rule out** is the new win32-branch code path being untested there by
construction: the `bridgeSessionDirectoryRoot` tests are platform-agnostic inputs and run on both, but the
`icacls` helper is win32-only and Linux simply never exercises it. The §12 batch adds a second such risk
and closes a third: the POSIX file-symlink case I-9 restored is **asserted here only as far as the branch
guard goes** (it cannot run on Windows), and the converted `apply-recovery.test.ts` assertion is the only
place this slice made a Windows skip *smaller*.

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

- **Two suites still write a live session file under `%TEMP%`.** An earlier version of this bullet named
  three sites and understated the residual by an order of magnitude (review finding I-10 said ~23), so
  this is the re-measured list, counted at `31e924ac` with
  `grep -rc "mkdtempSync(path.join(tmpdir()" apps/local-agent-bridge/test apps/desktop-extension/test tests/integration/bridge`.
  **Two** of those bases actually carry a token: `apps/desktop-extension/test/bridge-client/client.test.ts:34`
  (its `tempDir()` helper feeds the `writeSessionFile` calls at `:66` and `:151`) and
  `apps/desktop-extension/test/opencode-bridge-live.ts:44` (which feeds the probe's real session file at
  `:121`). A fixture token under a permissive descriptor is the same exposure in miniature, and it is the
  one thing here the batch did not close.
- **What the batch did close:** every launch in `apps/local-agent-bridge/test/server.test.ts` that reaches
  a `listen` and writes a session file now takes its base from `privateTempDir()` — 7 sites — and the
  plain `tempDir()` bases that remain (`:75`, and the 8 uses at `:698, :1212, :1231, :1251, :1274, :1307,
  :1351, :1373`) are refusal paths that exit **before** a token exists, or fixtures that hold no token at
  all (workspace roots, the deferred-exit script, and the in-process `startBridge` at `:215`, which passes
  the literal `TOKEN` in memory and writes no session file). The same move landed on
  `session-file.test.ts:39`, `main-endpoint.test.ts:79, :117`, `apply-recovery.test.ts:211`,
  `tests/integration/bridge/handshake.test.ts:50` and `contract-roundtrip.test.ts:47` — 8 private-root
  bases in total. The 25 remaining `tmpdir()` bases across the other bridge suites
  (`endpoint.test.ts` ×6, `git-identity.test.ts` ×3, `transport*.test.ts` ×4, `worktree.test.ts` ×2, and
  one each in `agent-process`, `apply`, `apply-recovery`, `diff`, `preview`, `snapshot`, `workspace`)
  name files and directories, never a token.
- The wiring test in `session-file.test.ts` greps the bridge's source for the resolver call rather than
  executing it; a comment or an unrelated call could trip it. Deliberate — a false failure here is cheaper
  than the drift it guards, and the behaviour half of the same property is a real test in
  `packages/contracts/test/bridge.test.ts`.
- **The front door is unintegrated by construction:** `design/studio` imports nothing from
  `@codehaven/contracts`, has no dev proxy, is outside `pnpm-workspace.yaml`, and is named in no CI step.
  `apps/bff/src/server.ts:309-315` does `await upstream.text()` before `response.end(text)`, so the
  gateway **cannot carry the SSE lane stream** the CP7 realtime route serves. That is the first thing the
  integration plan answers: `docs/superpowers/plans/2026-11-04-i1-front-door-on-the-wire.md`.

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

Expected on Windows at `31e924ac`: **2187 / 2064 pass / 1 fail / 122 skip** without a database,
**2187 / 2175 pass / 6 fail / 6 skip** with one, and 0 integration failures either way. The 1 is
`agent-process.test.ts:140` (timing-dependent — it may pass); the other 5 in the `DATABASE_URL` run are
`spawn psql ENOENT` (§4). `pnpm test` is the same glob as the `node --test` line; `node` is invoked
directly for the `AGENTS.md` §6.1 reason.

## 12. The whole-branch review, the fix batch, and what that batch did not close

This section is the record for the range's final gate. The sections above carry the corrected claims;
where an earlier sentence overstated something, it now says so and cites the finding.

**The review.** `final-review-report.md` in this slice's workspace: read-only seat over
`e563d22a..2c704f16` (12 commits, 24 paths, +2916/−227), 121 tool calls. Verdict **Approved with
findings — 0 Critical, 11 Important, 11 Minor**. It re-measured the bridge directory (134 — 126 pass / 1
fail / 7 skip), `server.test.ts` (36 — 31/0/5) and the extension directory (406/406) and matched this
bundle exactly; the residue it could not verify is listed in its own "Claims I could not verify" section —
every Linux branch, the intermediate per-commit counts, and the 2026-11-01 baseline measurement itself.

**Eight findings closed in the batch** (`31e924ac`, 14 files, +446/−160). Two were defects in production
code, and they are the two that mattered:

- **I-1** the home-directory fallback was screened for temp-containment only, so a domain-joined
  `os.homedir()` (`\\file.corp\Users$\ada`) produced a UNC root the docs claim is refused. Now screened by
  both rules; `packages/contracts/test/bridge.test.ts` grew the UNC-home and relative-home cases (58 tests,
  58 pass).
- **I-2** the extension composed the same default path with none of the bridge's refusals, so on a machine
  with an empty `LOCALAPPDATA` and an empty `homedir()` it resolved `AppData\Local\…\session.json` against
  the editor's cwd — the repository — and would honour a planted token. The refusal moved into
  `bridgeSessionDirectoryPath`, where one rule covers both callers, and
  `defaultSessionFilePath()` surfaces it as a warning and returns no path.
- **M-1 / M-5 / I-7 / I-8 / I-9 / I-10** the in-use check became `probeBridgeAddress` (`endpoint.ts`) with
  a 2 s deadline that reads a timeout as "in use", and `main.ts` fails closed on it; the duplicated
  `isReachable` is one export in `platform-privacy.ts` delegating to that probe (§5.2);
  `apply-recovery.test.ts`'s stale skip became an assertion; the bare `skip: true` in `endpoint.test.ts`
  now names the platform property;
  the POSIX file-symlink plant returned beside the junction plant; and the token-holding fixture bases
  moved to `privateRoot()` (§10).

**The scoped re-review ran in the controller's seat.** The human declined the independent re-reviewer
dispatch, so `fix-re-review.md` opens by stating that no second seat judged the batch. Its verdict is
clean-with-minors, with three minors parked: nothing pins `silent ⇒ startup refuses` (the probe returns it
and `isSocketInUse` treats non-`refused` as in use, but no test drives a silent address through `main`);
the extension half of I-2 is a source-text pin because `vscode` resolves only inside an editor host; and
the probe's doc comment is long.

**What the batch re-measured** (Windows 11, Node `v24.19.0`, both `DATABASE_URL` states — the table in §3
is these numbers): **+5 tests, +6 pass, −1 skip** against `2c704f16`, exactly the per-item accounting the
re-review predicts, with the failure set unchanged in kind: 1 timing-dependent `SIGTERM→SIGKILL`, 5
`psql ENOENT`.

**What §12 does not close.** The Linux branches of every test the batch converted — CI has still not been
re-run at this head, and CI is the arbiter (§8). I-11b, the fail-closed-versus-degrade decision about an
explicit `--session-dir` outside the restricted root (§6.4). The two token-carrying `%TEMP%` fixtures
(§10). And the minors the ledger ruled **parked with a reason** rather than fixed: M-2 (whose substance is
now §5's text, not a code change), M-3 (the `icacls` allow-list wording and the username match that fails
closed), M-4 (the case normalization the rule does and the helper does not), M-6 (the no-op prefix filter
`icacls`'s actual output never triggers), M-7 (the 1 s retry budget on `removeTempDir`), and M-11 (the
session-directory rule living in `packages/contracts`, which is deliberate — it is the only package both
processes already import). The three minors the re-review itself parked are in the paragraph above.
