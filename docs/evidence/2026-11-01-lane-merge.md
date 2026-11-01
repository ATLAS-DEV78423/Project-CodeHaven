# The lanes are one branch now: gate evidence

**Date:** 2026-11-01
**Branch:** `cp5.7-lane-manifest`
**Subject:** the merge of the `ui/surface` lane into `cp5.7-lane-manifest` (`fb85e2c2`), the format
gate the merge exposed, the OpenCode adapter path probed live afterwards, and what none of that
proves
**Source SHA:** the merge commit `fb85e2c2`, with `d4ca08ab` (the front door's dependencies pinned),
`49627ee8` (the branch's own files brought to the format gate CI runs) and `69c4c0b1` (the live
probe's teardown fix) after it. HEAD when this bundle was written: `69c4c0b1`.
**Working tree at measurement:** the four paths this bundle's commit touches. Pre-existing local
state that is **not** part of this bundle and was **not** touched by it: `.qoder/repowiki/**`
(regenerated knowledge docs — 12 deleted files and a modified `_index.yaml`), the untracked
`.qoder/repowiki/en/` and `.qoder/repowiki/knowledge/en/Repository Root Configuration &
Documentation/` directories, and `app icon.ico` at the repository root.

## Status: **the trees combine, compile, and the unit suite still fails in exactly the documented
places — and one provider has now run live, on the adapter path only**

Four claims are held by commands that ran:

1. **The merge is real and it is one branch.** `fb85e2c2` has the two prior heads as parents, the
   merge base is `73c53eb7`, and the tree compiles and lints clean (§3, §5).
2. **The merge changed no bridge or extension code**, so all 55 unit failures sit in code the merge
   never touched (§6).
3. **The format gate CI runs is closed on this branch** — 0 format errors over 405 files, measured
   on blobs (§7).
4. **OpenCode 2.0.32 completed a live run on the adapter path** on this machine on 2026-11-01
   (§9). Codex and Claude are still unobserved.

Five things this bundle does **not** claim — the full list is §12:

- **No watched run.** E.3 is still open. The merge changes what exists, not what has been
  demonstrated.
- **No Codex or Claude model call.** OpenCode's green probe is not "the providers work".
- **The UI has not been validated.** The front door exists and its pages have been driven in a real
  browser, but no person has confirmed what it renders.
- **CI was not re-run on this merge.**
- **A 569-line live Postgres suite has never executed**, and CI *does* set `DATABASE_URL`.

## 1. Environment

| Item | Result |
|---|---|
| OS | Windows 11, Git Bash, commands run from the repository root |
| Node | **`v24.19.0`** — the same version `AGENTS.md` §3 records now; the numbers here are Node 24 numbers |
| `DATABASE_URL` | **unset** in the shell — no Postgres was available for any run in this bundle |
| Editor / display | none used |
| Working copy | **CRLF** (`core.autocrlf=true`), the index is LF. `pnpm format:check` over the working copy reports the whole tree; that is the trap in `AGENTS.md` §6.3, not a defect, and no formatter was run over the tree |

Every number below is a Windows 11, Node `v24.19.0` number with `DATABASE_URL` unset. A count that
differs is a finding; record it with the OS, the Node version and whether `DATABASE_URL` was set.

## 2. Authority documents

- `AGENTS.md` — §2 ("done" means a gate that was checked), §5.1 (never weaken a failing test), §5.2
  (the toolchain rules), §6.2 (the Windows socket class), §6.3 (the CRLF trap).
- `docs/superpowers/plans/2026-11-01-lane-landing.md` — the plan this work followed: the tasks, the
  merge command, the resolution rule and the gate each task had to pass.
- `docs/superpowers/plans/2026-10-31-ui-all-surfaces.md` — the UI lane's own plan, including the
  real-browser drive output in §10.5 and §11.3.
- `docs/evidence/2026-11-01-live-role-demotion.md` — the last bundle before this one; style
  template.
- `docs/compatibility/{codex-cli,claude-code}.md` — the matrices this bundle does **not** change.

## 3. The merge — what git did

```text
$ git log -1 --format='%H %P' fb85e2c2
fb85e2c2b242579af6725e0f230932b267f1f16c
  0ae13c51930b7f3600b86aae3a562637af4c7012   (the main lane's head before the merge)
  3a84269758243c258a2d8af47309a0cd4267b72e   (the ui/surface lane's head)

$ git merge-base 0ae13c51 3a842697
73c53eb7c2628fc018887a4ccb3d556a772ca38a

$ git show --stat --oneline fb85e2c2 | tail -1
 189 files changed, 28135 insertions(+), 10 deletions(-)
```

The lockfile's whole diff is one importer block:

```text
$ git diff 0ae13c51 fb85e2c2 -- pnpm-lock.yaml
+  apps/bff: {}
```

`apps/bff` has **zero** runtime dependencies (Node builtins only), so the importer block is empty and
nothing else in the lockfile moved. The merge adds **zero** `.qoder/` paths.

### The conflict set was where git said it was, not where the plan predicted

The plan predicted conflicts in `apps/api/src/server.ts` and `apps/api/src/main.ts`. An independent
review reproduced the merge without committing it:

```text
$ git merge-tree --write-tree 0ae13c51 3a842697
```

and found conflicts in exactly **three** files — `apps/api/src/adapters/memory.ts`,
`apps/api/src/adapters/postgres.ts` and `apps/api/src/ports.ts` — while `apps/api/src/server.ts`
and `apps/api/src/main.ts` **auto-merged cleanly**. The plan's attribution was wrong; the merge
resolution itself was right.

All three really-conflicted files were resolved **both-sides-kept**, and both sides survive in each.
`listOwners` (main) and `listMemberships` (the UI lane) are both present in
`apps/api/src/ports.ts` (lines 169 and 176) and in both adapters:

```text
$ grep -n 'listOwners\|listMemberships' apps/api/src/ports.ts
169:  readonly listOwners: (workspaceId: WorkspaceId) => Promise<readonly UserId[]>;
176:  readonly listMemberships: (workspaceId: WorkspaceId) => Promise<readonly StoredMembership[]>;
```

`apps/api/test/realtime.test.ts` gained exactly one line —
`listMemberships: (workspaceId) => store.listMemberships(workspaceId)` — because `MembershipPort`
grew a required method. That is a required consequence of the union, not a stray edit:

```text
$ git diff 0ae13c51 fb85e2c2 -- apps/api/test/realtime.test.ts
+    listMemberships: (workspaceId) => store.listMemberships(workspaceId),
```

### Both lanes' contributions are present and wired

| From | What is in the merged tree |
|---|---|
| main | `apps/api/src/notifications.ts`; `GET /v1/workspaces/:id/notifications` and `POST …/:notificationId/read`; the `memory.proposed` outbox producer in `apps/api/src/collaboration-memory.ts`; `resolveLiveActor` (`apps/api/src/authorization.ts:48`), the live-role-demotion fix, used by `apps/api/src/middleware/authenticate.ts` |
| `ui/surface` | `GET /v1/account`, `PATCH /v1/account`, `POST /v1/auth/federated`, `POST /v1/members/:userId/remove`; `apps/bff`; `apps/web`; `design/studio` |

## 4. The one consequential hand-edit, and the gate that covers it

Git's automatic merge left the UI lane's four new routes on the old call `authenticate(request,
{ tokens })`, which authorizes from the **device row's role snapshot**. The merge commit changed
those four lines to `authenticateRequest(request)` — `authenticate(request, { tokens,
memberships })`, whose `actorFor` calls `resolveLiveActor`
(`apps/api/src/middleware/authenticate.ts:90`) and therefore the **live** membership role.

The four sites are `GET /v1/account`, `PATCH /v1/account`, `GET /v1/workspaces/:id/members` and
`POST /v1/workspaces/:id/members/:userId/role`. This is what makes main's live-role-demotion fix
reach the UI lane's routes.

**The plan's own gate would not have caught it.** Task 5 Step 3 grepped the merged file for the
`notifications` and `github` route literals. Those pass whether or not those four routes use the
live role — the literals are about the routes existing, not about how they authorize. The two gates
that do cover it, both run on the merged tree:

```text
$ grep -c 'authenticate(request, { tokens })' apps/api/src/server.ts
0
$ grep -c 'authenticateRequest(request)' apps/api/src/server.ts
27
```

27 is the union: main had 23 live-form calls, the UI lane had 26 old-form calls, and the merge
resolved them onto one live form. And every `case` label from main's `server.ts` survives in the
merged file — main 101 route labels, the UI lane 103, the merge 106, with `comm` showing **zero**
main labels and **zero** UI labels missing.

## 5. Commands and results

```text
$ pnpm typecheck
exit 0

$ pnpm lint
exit 0 (405 files)

$ node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
ℹ tests 2153
ℹ pass 1985
ℹ fail 55
ℹ cancelled 0
ℹ skipped 113
exit 1

$ node --test "tests/integration/**/*.test.ts"
ℹ tests 62
ℹ pass 48
ℹ fail 14
ℹ cancelled 0
ℹ skipped 0
exit 1
```

Two independent post-merge unit runs — `tap-final.txt` and `full.tap` — produced **identical**
55-failure lists, so 55 is stable on this tree.

The integration suite's 14 failures are all in the two live-bridge suites —
`tests/integration/bridge/contract-roundtrip.test.ts` and `tests/integration/bridge/handshake.test.ts`
— which need a Unix domain socket. That is the documented Windows class (`AGENTS.md` §6.2). No other
integration file fails.

## 6. The 55 unit failures, by file and by cause

Both tables below are the output of
`.superpowers/sdd/2026-11-01-lane-landing/classify_final.py` over the capture
`tap-final.txt`, written to `classification-final.txt` beside it. **Both live in this slice's
scratch tree, which `.gitignore` excludes** — a clone has neither, so the tables are reproduced
here and the classifier is what produced them.

By the file each failure came from:

```text
apps/local-agent-bridge/test/server.test.ts                      32
apps/desktop-extension/test/bridge-client/client.test.ts         17
apps/local-agent-bridge/test/session-file.test.ts                 3
apps/local-agent-bridge/test/worktree.test.ts                     2
apps/local-agent-bridge/test/agent-process.test.ts                 1
                                                               ---
                                                               55
```

By the cause, re-measured one by one:

```text
37  unix-domain-socket listen EACCES
 5  symlink EPERM (no Developer Mode — AGENTS.md §6.1)
 5  the bridge never started (it never printed its session file)
 4  POSIX file mode 666 vs 700/600
 3  signal escalation
 1  Windows rmSync in an `after` hook
   ---
   55
```

No new failure class and no regression.

**The merge introduced no failure at all.** The diff between the pre-merge head and the merge
commit touches no bridge or extension source and no failing test file:

```text
$ git diff --stat 0ae13c51 fb85e2c2 -- apps/local-agent-bridge/src/ apps/local-agent-bridge/test/ \
    apps/desktop-extension/src/ apps/desktop-extension/test/
(empty)
```

So every one of the 55 failures sits in code the merge never touched.

**The 54 → 55 movement is the documented per-run movement, not a regression.** The
`2026-11-01-live-role-demotion` bundle reported **54** on the pre-merge tree. The two post-merge
runs above produced identical 55-failure lists, so 55 is stable on this tree. `AGENTS.md` §3 already
says "the count moves by one between runs on this machine" (`agent-process.test.ts`'s SIGKILL
escalation is timing-dependent). This bundle says what the two runs show; it does not say the merge
added a failure, and it does not say the merge did not either.

## 7. The format gate

CI runs `pnpm format:check`. On this CRLF working copy that command reports the whole tree
(`AGENTS.md` §6.3), so the gate was measured on **blobs** — the bytes git stores, which are LF.

The measurement runs in a scratch directory **outside** the repository, because a `biome.json` inside
the repository root makes Biome refuse to run over the root ("nested root configuration"), and it
extracts with `git -c core.autocrlf=false archive` — with the default `autocrlf` the archive writes
CRLF and every JSON file reads as format-dirty. The config is taken from its **blob**, never from the
CRLF working copy. Cite that, because the claim is otherwise unfalsifiable.

The gate over the merge commit's blobs:

```text
.superpowers/sdd/2026-11-01-lane-landing/format-fb85e2c2.txt   →  17 files fail
.superpowers/sdd/2026-11-01-lane-landing/blobfmt.sh 0ae13c51     →  Found 17 errors — the same 17 paths
```

The merge therefore introduced **zero** format errors. The drift is on the main lane's own history.
The baseline commit `a2e5ed73` is format-clean (`Checked 357 files … No fixes applied`).

**Task 5b closed the gate in commit `49627ee8`.** Two measurements, same script, same config, 405
files checked each time:

```text
HEAD d4ca08ab (before)  →  Found 17 errors — exactly the 17 paths
HEAD 49627ee8 (after)   →  Found 0 errors
                           BIOME_EXIT=0
                           Checked 405 files … No fixes applied
```

**The 17-file change is provably formatting-only.** Each staged blob is **byte-identical** to
`biome format` applied to its own HEAD blob — 17/17, measured with
`.superpowers/sdd/2026-11-01-lane-landing/format-identity.sh` (`BYTE_IDENTICAL=17`,
`DIFFERENT=0`). Byte-identity with the formatter's own output means no edit can be hiding inside a
re-wrap.

That gate compares the **staged** blobs against `HEAD`, so it is a staging-time measurement and
nothing more: re-run it now, with nothing staged, and it compares an empty set and prints
`BYTE_IDENTICAL=0`. The claim that survives into the commit is the format-gate measurement —
17 errors before, 0 after — and the 17 files are named in the table above.

The unit suite after the formatting is **identical** to the suite before it: tests 2153, pass 1985,
fail 55, cancelled 0, skipped 113 — the same 55 failures in the same five files. `tsc --build
--force` and `tsc -p tsconfig.test.json` both exit 0 on the committed tree. The probe commit after it
(`69c4c0b1`) did not reopen the gate: the same measurement over `69c4c0b1` is `BIOME_EXIT=0`,
`Checked 405 files … No fixes applied`.

## 8. What CI does not reach

The merge brought the front door in, and CI never looks at it.

### `design/studio` — 135 tracked files, outside **every** gate

The merge added `"!design/studio"` to `biome.json`'s `files.includes`. The studio is also not a
reference in the root `tsconfig.json` (the merge added `{ "path": "apps/bff" }` only), `pnpm test`
globs `packages/*/test/**` and `apps/*/test/**` (so `design/*` never matches), and
`pnpm-workspace.yaml` globs `packages/*`, `apps/*`, `tests/*` (so pnpm never installs it). CI runs
only `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm
test`, `pnpm test:integration` and `pnpm build`.

**"CI is green" does not cover the studio.**

The exclusion is load-bearing, not cosmetic. The reviewer extracted the studio's 135 committed
blobs, removed the `"!design/studio"` exclusion, and ran Biome over them: **148 diagnostics across
11 files** — genuine import-ordering and wrapping differences. If the exclusion were lifted today,
`pnpm lint` and `pnpm format:check` would both go red on the studio alone.
`design/studio/package.json` is single-line JSON with no trailing newline and is among those 11.

`apps/web` (10 tracked files — the manifest, its lockfile and 8 source/config files) is in the same
position, by the `!apps/web` exclusion in `pnpm-workspace.yaml`.

### A 569-line live Postgres suite that has never executed on this branch

`apps/api/test/adapters/postgres-identity-live.test.ts` is 569 lines, and every test in it carries
`skip: SKIP_REASON`, where `SKIP_REASON = !DATABASE_URL && "DATABASE_URL is not set; no Postgres is
available here"`. There is no `DATABASE_URL` on this machine, so it **skipped** in the unit run
measured above.

**The UI lane did run it, in its own tree, before the merge** —
`docs/superpowers/plans/2026-10-31-ui-all-surfaces.md` §11.3 records its cases passing against a real
Postgres there. **This branch has never run it.**

**CI does set `DATABASE_URL`.** So this suite — including its federated sign-in cases — will execute
**for the first time** on this branch, in CI, on a branch nobody has run against a database. This is
the largest untested surface the merge introduces.

### Two npm lockfiles in a pnpm workspace

`apps/web/package-lock.json` (1912 lines) and `design/studio/package-lock.json` (3593 lines) are
**5505 lines** of a second source of dependency truth. Both packages are outside the pnpm workspace,
so pnpm ignores them and CI never installs from them. Their manifests are now exactly pinned
(`d4ca08ab`), but the duplicate lockfiles remain.

### A session scratch ledger is committed

`.superpowers/sdd/2026-10-31-ui-all-surfaces/progress.md` (363 lines) was force-added past
`.superpowers/sdd/.gitignore`'s `*`. The repository already tracks several
`.superpowers/sdd/**/progress.md` files, so this matches an existing convention rather than
introducing one. Recorded here; not changed.

## 9. The OpenCode live probe — a real provider run, on the adapter path

```text
$ node --test packages/agent-core/test/opencode-live.ts
# tests 2
# pass 2
# fail 0
# cancelled 0
# skipped 0
wall clock 26.529 s   (the two live runs 13650 ms and 6478 ms)
exit 0
```

OpenCode **2.0.32 completed a live run through the bridge-owned ACP transport on this machine.**
Asserted and passing:

- `detect()` → `{ available: true }`;
- capabilities `structuredEvents: true`, `approvals: false`, `cancellation: true`;
- the first run **and** the resumed run (`resume: { fromRunId }`) both go `session_started` →
  `session_finished` with `agentState: "completed"` and **no** `session_error`;
- the launches are exactly `{ executable, args: ["acp"], cwd: root, env: {} }`;
- the serialized events contain **no** `READY`/`RESUMED` model text, **no** `agent_thought_chunk`
  and **no** `usage`;
- the run ids are CodeHaven's own and **not** OpenCode's `ses_`-prefixed ids;
- `providerVersion !== "unknown"`.

**The `session/cancel` path works.** `adapter.stop()` returns exactly
`{ ok: true, value: { runId, state: "cancelled", graceful: true } }`; the events run `session_started`
→ `session_finished` with `agentState: "cancelled"` and no `session_error`; and the cancelled run's
content never reaches the event stream.

No assertion was weakened, skipped or deleted, and no fixed sleep was added.

### The bridge-level probe could not run here

```text
$ node --test apps/desktop-extension/test/opencode-bridge-live.ts
# tests 1
# pass 0
# fail 1
Error: listen EACCES: permission denied …\bridge.sock
  at apps/local-agent-bridge/src/server.ts:958
```

The body failed in 7.6 ms and **no `opencode.exe` was started**. That is the documented Windows
Unix-socket class (`AGENTS.md` §6.2), not a verdict about OpenCode. **The full lane-start handoff
over the bridge protocol remains unobserved on this machine.**

### The fix was in the test harness only

The children-not-exiting behaviour of `opencode acp` is still there: a standalone child was still
alive **985 seconds** after spawn. `packages/agent-core/src/acp.ts`'s `close()` rejects pending
requests but never ends the child's stdin, and `packages/agent-core/src/opencode.ts` never stops the
child on the success path. **No production file was touched.** A production path that leaked an
`opencode.exe` per lane would still leak. The probe now reaps the children; it does not fix the
leak.

## 10. Counts as of the merged tree

Measured, not estimated.

| Thing | Count | Command |
|---|---|---|
| API route cases | **67** | `grep -cE 'case "(GET\|POST\|PUT\|PATCH\|DELETE) ' apps/api/src/server.ts` |
| API distinct paths | **55** | the same labels, with the method stripped, `sort -u` |
| Route labels in the merged `server.ts` | **106** | `grep -c 'case "' apps/api/src/server.ts` (main 101, the UI lane 103) |
| Migrations | **18** | `ls packages/db/migrations/` — up to `0018_notifications.sql` |
| Packages / apps | **7 / 5** | the new apps are `apps/bff` and `apps/web` |
| Test files | **179** | **167** under `packages/` + `apps/`, **12** under `tests/` |
| Studio files outside every gate | **135** | `git ls-files design/studio \| wc -l` |
| Studio's own vitest files | **18** | `git ls-files 'design/studio/test/*' \| grep -cE '\.test\.(ts\|tsx)$'` |
| `apps/web` files outside every gate | **10** | `git ls-files apps/web \| wc -l` (manifest, lockfile, 8 source/config files) |

The route counts are two different things and must not be conflated: **67** is the number of
method+path route cases the server dispatches, and **55** is the number of distinct paths those
cases address. `nextsteps.md` §1 and §2.1 both say so.

## 11. Claims → proof

`pass` means an executed command asserts it. `measured` means a probe rather than a test; the probe
is quoted.

| Claim | Result | Proof |
|---|---|---|
| The two lanes are one branch | **measured** | `git log -1 --format='%H %P' fb85e2c2` — parents `0ae13c51` and `3a842697`, merge base `73c53eb7`, 189 files changed |
| The merged tree compiles | **pass** | `pnpm typecheck` → exit 0; `tsc --build --force` and `tsc -p tsconfig.test.json` exit 0 |
| The merged tree lints clean | **pass** | `pnpm lint` → exit 0 over 405 files |
| The lockfile gained one importer and nothing else | **measured** | `git diff 0ae13c51 fb85e2c2 -- pnpm-lock.yaml` → `+  apps/bff: {}` and nothing else |
| The conflict set was three files, not the two the plan named | **measured** | `git merge-tree --write-tree 0ae13c51 3a842697` — conflicts in `adapters/memory.ts`, `adapters/postgres.ts`, `ports.ts`; `server.ts` and `main.ts` auto-merged |
| Both sides survived the conflicts | **measured** | `listOwners` and `listMemberships` both in `ports.ts` and in both adapters |
| No route authorizes from the device snapshot any more | **measured** | `grep -c 'authenticate(request, { tokens })' apps/api/src/server.ts` → **0**; `authenticateRequest(request)` → **27** |
| No route was dropped by the merge | **measured** | `comm` over the route labels: zero main labels and zero UI labels missing from the merge (101 / 103 / 106) |
| The unit suite still fails only in the documented class | **pass** | 2153 / 1985 / **55** / 0 / 113; the 55 classified one by one, and `git diff --stat 0ae13c51 fb85e2c2` over the bridge and extension sources and tests is **empty** |
| The integration suite fails only in the socket class | **pass** | 62 / 48 / **14** / 0 / 0, all in `tests/integration/bridge/` |
| The format gate CI runs is closed | **measured** | `Found 0 errors`, `BIOME_EXIT=0`, `Checked 405 files … No fixes applied` over the HEAD blobs, and `BYTE_IDENTICAL=17` / `DIFFERENT=0` against the formatter's own output |
| The merge added no format error | **measured** | the same 17 paths fail at the pre-merge head `0ae13c51` |
| OpenCode ran live on the adapter path | **pass** | `node --test packages/agent-core/test/opencode-live.ts` → tests 2, pass 2, fail 0, 26.529 s |
| The `session/cancel` path returns a graceful cancellation | **pass** | `adapter.stop()` → `{ ok: true, value: { runId, state: "cancelled", graceful: true } }` |
| The bridge-level probe ran | **not proven** | `listen EACCES` at `apps/local-agent-bridge/src/server.ts:958`, before OpenCode is launched — the Windows socket class |
| The front door is inside the CI gates | **not true** | 135 studio files and 10 `apps/web` files are outside the linter, `tsc --build`, `pnpm test` and `pnpm install` |

## 12. What this does not prove

1. **No watched run.** E.3 is still open. No agent has been started by the product to completion and
   no human has seen a run. The merge changes what exists, not what has been demonstrated.
2. **No live provider probe — for Codex or Claude.** No Codex or Claude model call has been observed.
   Every row in `docs/compatibility/{codex-cli,claude-code}.md` still says "documented", never
   "observed". **OpenCode is the exception and now has a result**: its adapter path was observed
   live on this machine on 2026-11-01 (§9). The two must stay apart — a green OpenCode probe is not
   "the providers work".
3. **The UI has not been validated.** The web front door (`design/studio`, `apps/web`, `apps/bff`)
   exists, and the UI lane drove its pages in headless Chrome over the DevTools protocol
   (`docs/superpowers/plans/2026-10-31-ui-all-surfaces.md` §10.5 and §11.3, `apps/web/drive.mjs` and
   `apps/web/drive-signup.mjs`). But **no person has confirmed what it renders**, and **no browser
   session was part of this merge's evidence** — the merge's evidence is typecheck, lint, the unit
   suite, the integration suite, the format gate and the OpenCode probe. The studio's own vitest
   suite (18 files) was green in the UI lane's tree; it was not re-run on the merged tree, and no
   repository gate reaches it.
4. **CI was not re-run on this merge.** The last green CI run is on an earlier commit;
   `pnpm format:check` was measured on blobs locally, not by CI.
5. **"CI is green" does not cover the front door.** `design/studio` (135 tracked files) and
   `apps/web` (10 tracked files) are outside **every** CI gate — not the linter, not
   `tsc --build`, not `pnpm test`, not `pnpm install`. The exclusion is load-bearing: lifting the
   Biome exclusion today produces 148 diagnostics across 11 files. Whatever CI says about this branch
   is a statement about the workspace packages only.
6. **A 569-line live Postgres suite has never executed on this branch.**
   `apps/api/test/adapters/postgres-identity-live.test.ts` skipped in the run measured here (no
   `DATABASE_URL` on this machine). It **did** run against a real Postgres in the UI lane's own tree
   before the merge — `docs/superpowers/plans/2026-10-31-ui-all-surfaces.md` §11.3 records its cases
   passing there — but this branch has never run it. CI *does* set `DATABASE_URL`, so it will execute
   here **for the first time** — including its federated sign-in cases.
7. **The 55 unit failures are a platform class, not a proof of correctness.** They pass on Linux;
   that is a claim about the platform, and this bundle does not re-establish the Linux run.
8. **The merge is a Git-level integration.** It does not prove the two lanes work *together* at
   runtime; it proves the trees combine, compile, and the unit suite still fails in exactly the
   documented places.
9. **The conflict set was where git said it was, not where the plan predicted.** The plan named
   `apps/api/src/server.ts` and `apps/api/src/main.ts`; git conflicted in
   `apps/api/src/adapters/memory.ts`, `apps/api/src/adapters/postgres.ts` and `apps/api/src/ports.ts`,
   and auto-merged the two the plan named. The resolution was still correct — but the plan's own
   gate (grep the merged file for the `notifications` and `github` route literals) would have passed
   even if the one consequential hand-edit had been wrong. The real gate that covers it is
   `grep -c 'authenticate(request, { tokens })' apps/api/src/server.ts` → **0**, together with every
   `case` label from main's `server.ts` surviving in the merge.
10. **The live probe did not exercise the product's lane-start path.** The full lane-start handoff
    over the bridge protocol was never observed: the bridge's Unix-socket bind is refused on
    Windows (`EACCES`) before OpenCode is launched.
11. **The harness reaps the children; the product does not.** `opencode acp` does not exit on its
    own — a standalone child was still alive 985 s after spawn — and only the test harness kills
    it. A production lane would still leak an `opencode.exe`. The commit that made the probe green
    (`69c4c0b1`) touched the test harness only; no production file was changed.

## 13. How to re-run

From the repository root, Windows 11, Node `v24.19.0`, **no `DATABASE_URL`**:

```bash
# the build gates (exit codes read without a pipe)
node node_modules/typescript/bin/tsc --build --force; echo "build=$?"
node node_modules/typescript/bin/tsc -p tsconfig.test.json; echo "test-tsc=$?"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .; echo "biome=$?"

# the two suites
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"; echo "unit=$?"
node --test "tests/integration/**/*.test.ts"; echo "integration=$?"

# the merge, without committing it
git log -1 --format='%H %P' fb85e2c2
git merge-base 0ae13c51 3a842697
git merge-tree --write-tree 0ae13c51 3a842697
git diff --stat 0ae13c51 fb85e2c2 -- apps/local-agent-bridge/src/ apps/local-agent-bridge/test/ \
    apps/desktop-extension/src/ apps/desktop-extension/test/

# the gates that cover the merge's one hand-edit
grep -c 'authenticate(request, { tokens })' apps/api/src/server.ts   # 0
grep -c 'authenticateRequest(request)' apps/api/src/server.ts         # 27

# the format gate, on blobs rather than on the CRLF working copy.
# The harness scripts live in .superpowers/, which .gitignore excludes, so a
# clone does not have them. This is the same gate, by hand:
REPO="$PWD"; TMP="$(mktemp -d)"
git -c core.autocrlf=false archive --format=tar HEAD | tar -x -C "$TMP"
git cat-file blob HEAD:biome.json > "$TMP/biome.json"
( cd "$TMP" && "$REPO/node_modules/.bin/biome" check --linter-enabled=false --formatter-enabled=true . )

# the live probe (spends nothing but does start a real provider)
node --test packages/agent-core/test/opencode-live.ts
node --test apps/desktop-extension/test/opencode-bridge-live.ts   # refuses on Windows: EACCES
```

Expected, as measured 2026-11-01: `build=0`, `test-tsc=0`, biome exit 0; the unit suite 2153
(1985 pass, **55 fail**, 0 cancelled, 113 skipped, exit 1); `tests/integration` 62 (48 pass, **14
fail**, exit 1). The format gate over HEAD's blobs: `Found 0 errors`, `BIOME_EXIT=0`. The live
probe: 2/2 in ~26.5 s. The bridge-level probe: 1 failure, `listen EACCES`.

A count that differs is a finding. Record it with the OS, the Node version, and whether
`DATABASE_URL` was set — the last one changes the number without changing the verdict.

The scripts in `.superpowers/sdd/2026-11-01-lane-landing/` are the measurement harness, not part of
the product; they are quoted here so a reader can re-run the same gate rather than trust a number.
**They are not in the repository** — `.gitignore` excludes `.superpowers/`, so a clone has no
`blobfmt.sh`, no `indexfmt.sh` and no `format-identity.sh`. The commands above are the gate; the
scripts were how it was measured here.
