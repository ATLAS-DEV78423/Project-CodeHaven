# SDD ledger — S2, the incoming-changes surface

**Plan:** `docs/superpowers/plans/2026-10-31-s2-incoming-changes-surface.md`
**Branch:** `cp5.7-lane-manifest` · **Tree:** `C:/Users/Stanley/Downloads/Project-CodeHaven` (main)
**Parallel lane:** `../Project-CodeHaven-ui` on `ui/surface` — a *different worktree*, so nothing here
can collide with it. The one shared file is `packages/contracts/test/index.test.ts`, which this plan
does not touch.

## Why this slice, and why it is bigger than the roadmap's sentence

The roadmap calls S2 "a fourth contributed view". Reading the code first changed the size:

- `snapshotMetadataSchema` has no `reviewedBy`/`appliedLaneId`/`appliedResult`, although
  `0016_snapshots.sql` stores all three and the Postgres adapter **selects and then drops them** in
  `toMetadata`. The memory adapter keeps two side maps *because* the contract lacks the fields, so
  adding them **deletes** code.
- `apps/desktop-extension/src/session/api-client.ts` has **no snapshot client at all** — the four
  routes CP6.7 landed have never been called by the product.
- `git.diff`'s `headCommit` — the only honest way to describe a snapshot whose worktree is gone — has
  **no caller and no test**.
- `conflictedPaths` is accepted by the apply record and **stored nowhere**, and no bridge command
  reads the local journal (`git.status` answers branch and head only). So conflicted paths are not
  readable after a restart, and a resolved conflict cannot be recorded (`recordApply` requires
  `state = 'reviewed'`).

## Tasks

| # | Task | Status | Commit |
|---|---|---|---|
| 1 | The read carries its evidence | **done** | `13a5248f` |
| 2 | The commit-to-commit diff runs | **done** | `69c34d22`, report `10be55ab` |
| 3 | The client can read, review and record an apply | **done** | `5e8c8151` |
| 4 | The pure model | **done** | `db9e65fe` + `e7c7d372` + `3d56f8bb` |
| 5 | The read that feeds the model | **done** | `320b51d7` |
| 5b | The test typecheck, and one page of ten | **done** | `383d47d5`, `847f7d8c`, `d311a00e` |
| 6 | The seam, and the run against a real server | **done** | `f19eee0d` |

**Independently re-verified after task 1** (not taken from the report): contracts `292/292 pass`;
`apps/api/test/adapters/postgres-snapshots-live.test.ts` `13/13 pass, 0 skipped` against the real
Postgres on `127.0.0.1:55432`; `memory-snapshots.ts` **+10/−22** with both side maps gone.

**Independently re-verified after task 6** (mine, not the report's): the live test **ran** — `1 pass,
0 skipped, 0 fail` in 1.2 s against `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test`;
`snapshots.test.ts` + `snapshot-routes.test.ts` + both snapshot adapter suites `48/48 pass`;
`tsc --build --force` → 0, `tsc -p tsconfig.test.json` → 0, `biome check` → 366 files, exit 0 read
**without** a pipe; extension suite `388 tests / 371 pass / 17 fail`, and all 17 are
`code: 'EACCES'` on `listen … bridge.sock` in `test/bridge-client/client.test.ts` — a file this slice
never touched (`git diff --name-only 13a5248f^..HEAD` does not list it), so the 17 are the documented
Windows socket baseline by construction, not a regression. Their names match the bundle's list one
for one.

Wave 1 = tasks 1 ∥ 2 (disjoint files: `packages/contracts` + `apps/api` vs
`apps/local-agent-bridge/test`). Wave 2 = tasks 3 ∥ 4. Then 5, then 6.

## Rulings

1. **The evidence is required-nullable, not optional.** An optional field would let an adapter omit it
   silently — which is precisely the bug being fixed (`toMetadata` dropping three columns). Required
   makes the omission a compile error. `?? null` at the Postgres boundary because `pg` answers an
   absent column as `null` and a missing row as `undefined`, and the wire has one spelling.
2. **`sameSnapshotPublication` does not compare the evidence.** It already ignores `state`, for the
   same reason: a retry is the same publication however far it has since travelled. Comparing the
   evidence would turn every legitimate retry after a review into `idempotency_key_reused`.
3. **The publish payload omits the three.** A body that can name its own reviewer is a body that can
   approve itself; the service stamps `null`s, exactly as it stamps `state`.
4. **The surface does not enumerate conflicted paths.** They are not stored, and nothing reads the
   local journal. S2 renders the state and says what to do; enumerating them is a bridge read that
   does not exist yet (S4's repair work). Recorded as a ceiling, not hidden.
5. **`activate.ts` is not wired in this slice.** The paint belongs to the UI lane (`vscode-host.ts`,
   `package.json`, `activate.test.ts` are theirs), and wiring a paint whose host method is optional
   would add HTTP calls to every activation test for a surface nobody can see. The seam, the
   functions and their tests land here; the paint lands there.
6. **A lane whose read fails fails the whole read.** The rule `control-plane.ts` already uses: a
   partial read is not the truth, and three lanes painted out of four reads as "nothing from the
   fourth".
7. **Task 2 found a real defect, and my premise for it was wrong.** `diffLane` verified only
   `baseCommit` with `cat-file -e`, so an absent `headCommit` reached `git diff` and its non-zero
   exit was classified `git_failed` — which is why "this snapshot's commit is not on this machine"
   would have been unreachable in Task 5. Fixed in `git.ts` (+10 lines, one extra `cat-file -e`).
   **My error:** I wrote "nothing tests it" from a `grep | head -10` whose output I read as
   complete; `worktree.test.ts` exercises `headCommit` five times with *present* commits. The gap
   was narrower and real (the absent-head classification), and the plan has been corrected in four
   places rather than left standing.
8. **Task 2's commit message under-describes it.** `69c34d22` says `test(bridge):` and also carries
   the `git.ts` fix. Not amended (the repo prefers new commits over `--amend`); recorded here so the
   bundle's account of the slice matches the history.
9. **`DATABASE_URL` is not exported in this shell.** Task 1's brief asserted it was; it was not, and
   the worker supplied the documented value per command. Every later brief must give the literal
   `postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test` rather than assume it. Without it
   the api suite skips 84 tests and a "green" run proves nothing.
10. **Node here is `v22.22.2`**, not the `24.19.0` task 1's report claims. The baseline counts in
    `AGENTS.md` are recorded against `v22.22.2`, so the version in any bundle must be re-measured,
    never copied from a report.
11. **Task 1's brief had two wrong fixture lists** (its step 5 named a payload literal that never
    fails, and counted one metadata literal where `git.test.ts` has two; its step 9 named fixtures
    that do not exist in the live suite). Both were adapted by the worker against the real files.
    Pattern: the plan's *shape* has held; its *fixture names* were guesses and are the part that
    keeps needing correction.
12. **The plan's Task 4 `derive` test helper was typed `{ snapshot; diff?: never }`** — which rejects
    the plan's own three calls that pass a `diff`. A test-only type, so `tsc` never saw it (tests are
    not in `tsconfig.include`). The worker widened it to `readonly IncomingSnapshot[]`. Fixed in the
    plan.
13. **Task 4 shipped 15 tests, not the plan's 9**, because the plan's own definition of done was
    "every sentence appears exactly once, and a test asserts each one" and its file asserted five of
    the eleven rows. The expansion is the definition, not scope creep.
14. **An unbounded tooltip was a real defect and went back to the worker that owned the file.**
    `changedSentence` joined every `changedPaths` entry; the contract allows 4096, and the editor
    truncates a tooltip that long. Bounded to five plus "and N more" — the count is the fact, not
    decoration: "5 paths" and "5 paths and 300 more" are different snapshots. Sent as a fix round
    rather than edited here, because that worker had the file and its tests in context and a second
    writer to one file is how a branch stops compiling.
15. **The bridge suite is back to its baseline, verified at HEAD `5e8c8151`**: 110 tests, 71 pass, 37
    fail, 2 skipped, **0 `ContractValidationError`**. The 37 are all documented Windows baseline (40
    `EACCES` on Unix sockets, 10 `EPERM` symlinks, 2 POSIX-mode assertions, 6 timing-sensitive
    process/signal mismatches). The failure task 2 first saw was a mid-edit window while task 1 was
    stamping the new fields, not a real regression — recorded because a transient read as a defect is
    how a baseline gets weakened.
16. **The baseline count is itself flaky — compare by test name, never by number.** Task 1's worker
    saw the bridge suite at 38 failures once and 37 twice **on the same tree**: one timing-sensitive
    process/signal test. Every gate in this slice, and the evidence bundle, therefore states the
    *names* of the expected failures and the assertion that no other name appears. A count is a
    summary of a run; a name is a claim about the code. This is the same lesson the S3a live editor
    test taught (a fixed sleep is a race; when two runs disagree, the disagreement is the finding) —
    here it bites the yardstick rather than the test.
17. **Every brief in this slice gave half the typecheck, and that would have failed CI.** CI runs
    `tsc --build --force` **and** `tsc -p tsconfig.test.json`; my briefs said only `tsc --build`,
    which does not include test files. Running CI's exact pair at `e7c7d372` found four `TS2322`
    errors in `incoming-changes.test.ts` — plain `string` where `SnapshotMetadata` wants the branded
    `LaneId`/`UserId`. Caught here rather than in CI, and both open workers were corrected mid-flight
    (the one that owns the file, and the one whose new test would have copied the same fixtures).
    **Second lesson from the same command:** `tsc … | tail; echo $?` reports *tail's* status, so an
    "exit 0" after a pipe is not evidence — read the output.
18. **The same truncation bit me twice in one command.** I reported "four errors" in
    `incoming-changes.test.ts`; there were **24**, because I had piped through `tail -8` again. The
    worker's fix closed all of them. The habit to keep: `grep "error TS"` and count, never `tail`.
19. **Adding methods to `ApiClient` broke three fakes that no gate had checked.** `account.test.ts`,
    `activate.test.ts` and `agent-start.test.ts` each build an `ApiClient` literal; each was missing
    the three new verbs. This is the honest cost of a wide interface and the reason the fakes get the
    methods rather than the interface getting optional members — an optional member would push an
    `undefined` check into every caller to spare three fakes. `activate.test.ts` is the UI lane's file
    per the handoff; their worktree was clean at `0e705524` when this landed, so the edit is safe and
    the conflict, if any, will be theirs to rebase.
20. **The read declined to invent a page size, and named the fix instead.** `readSnapshots` had no
    `limit` parameter, so Task 5 shipped with the route default (50) and a doc paragraph saying so —
    correct, because inventing a constant the client could not send would have been a lie. The
    one-line change it pointed at (an optional `limit` on the client) is task 5b. Without it, a lane
    with twenty unreviewed snapshots means twenty `git diff` subprocesses on every paint.
21. **I created a two-writer collision and the worker caught it, not me.** After task 5 reported
    done, I dispatched 5b to repair the typecheck — without checking whether task 5's worker was
    still running. It was: it had received my mid-flight correction and was branding its own
    fixtures *and* fixing the three `ApiClient` fakes to make its gate silent. Two workers edited the
    same four test files for a few minutes. No content was lost (they converged on the same fix, and
    `tsc -p tsconfig.test.json` went silent), but the index was one careless `git add -A` away from
    a mixed commit. The rule I broke: a "done" report is not evidence that the agent has stopped —
    check before fanning out onto the same files, and give one owner per commit.
22. **The stand-down arrived after the commit, and the resolution was to narrow, not to revert.**
    Task 5's worker committed `383d47d5` (branded fixtures) and `847f7d8c` (three `ApiClient` fakes)
    before it read my message. Rather than unwind good work, 5b was narrowed to the two files nobody
    else had touched — `api-client.ts` and `incoming-changes-read.ts`. Both landed commits were
    reviewed before accepting: the fakes reuse each file's own `ok()`/`refused()` helpers and refuse
    with `invalid` instead of inventing a vocabulary, which is better than the `unsupported` I had
    suggested. A worker's judgement beating the brief is the outcome to want, not a deviation to
    correct.
23. **Declined a `reset --mixed` that would have folded two good commits into one.** The plan's
    "one commit" step existed to prevent a mixed commit across two workers; there was none, so the
    reason was satisfied and the step had done its job. `383d47d5` (fixtures) and `847f7d8c` (a
    widened interface) are two true subjects, and a reader learns more from the split than the
    union. Rewriting history to satisfy a step whose purpose was already met is churn with a
    rollback risk attached.
24. **Three fakes described one situation two ways — and then I made it worse.** The first repair
    shipped `invalid`/`"unused"` in all three fakes, which is each file's established convention for
    *every* unused stub (`mintRealtimeTicket` and others). My original brief had asked for
    `unsupported`; the worker sensibly followed the file instead. Then I read the **working tree**
    while the second repair worker was editing it, concluded "the other two already say
    `unsupported`", and told it to align — which it did, creating a new inconsistency inside each
    file. Verified against `HEAD` afterwards: 5 `invalid` refusals in `activate.test.ts`, 10 in
    `agent-start.test.ts`, zero `unsupported`. The change was reverted and `invalid` stands.
    **Two lessons, both mine:** (a) never establish "what is committed" by reading a file another
    worker is editing — use `git show HEAD:<path>`; (b) a fake is not a place to make a semantic
    point, and following the file's convention beats importing a vocabulary from the contract.
25. **The vocabulary question resolved itself correctly, and my count had conflated two meanings.**
    `eeefb714` was the repair worker's own unpushed commit; it `reset --soft` and recommitted as
    **`d311a00e`** with only the two source files, restoring the fakes to `847f7d8c`. Final state,
    verified with `git show HEAD:<path>`: the **snapshot** stubs use `invalid`/`"unused"` — the
    file's convention for *a stub nothing calls* — while `mintRealtimeTicket` and `openEventStream`
    keep `unsupported`, which there means *the deployment does not offer this feature*. Two
    meanings, two kinds, and the distinction is right.
    **My error:** I grepped `unsupported` and found 4 in `activate.test.ts`, then argued from that
    count that `unsupported` was "already the convention" — but all 4 were the realtime stubs, a
    different case entirely. Counting occurrences of a word is not reading what it means. Had I
    checked the snapshot lines specifically, I would not have ordered a revert at all, and not
    ordered it *back* afterwards.
26. **A `reset --soft` on an unpushed commit, verified afterwards.** `eeefb714` was replaced by
    `d311a00e` to keep the commit boundary honest (source change only). Checked after the fact: the
    four expected commits are present, the working tree has no uncommitted source changes, and the
    fakes' content is the reviewed one. Rewriting an unpushed commit is cheap; rewriting a pushed one
    is not, which is why the push stays until the slice's gates are all green.
27. **Static gates re-run by me at `eeefb714`, and again at `d311a00e`**, exit codes read without a
    pipe: `tsc --build --force` → 0, `tsc -p tsconfig.test.json` → 0 (silent), `biome check` → 365
    files, no fixes.
28. **The handoff told the UI lane to implement a method its branch did not contain.** §3 instructed
    the UI session to implement `setIncomingChanges` in `vscode-host.ts`; `ui/surface` was at
    `0e705524`, **13 commits behind and 0 ahead**, so `host.ts` there had no such method and
    `session/incoming-changes.ts` did not exist. A UI session following the file literally would have
    hit a compile error on its first edit and had to reverse-engineer why. Two fixes: the header
    claimed **`Base: cp5.7-lane-manifest at d2a236f2`** while the worktree was at `0e705524` (the
    commit that *created* the file) — a contract whose own base line is wrong is a contract nobody can
    check; and the branch was fast-forwarded to `f19eee0d`, with a paragraph in §3 that says what
    `git log -1` must print before they start and what to run if it does not.
    **The general lesson:** a seam is not handed over when it is committed — it is handed over when the
    other lane's *checkout* contains it. "Built" and "available to the other session" are different
    claims, and the handoff made the first while implying the second.
29. **Proving a baseline failure is not a regression, without re-running the old tree.** The claim
    "the 17 extension failures are pre-existing" could have cost a checkout of the parent commit (and
    a second `tsc --build`). It did not need one: all 17 carry `code: 'EACCES'` on
    `listen … bridge.sock`, and `git diff --name-only 13a5248f^..HEAD` does not list
    `test/bridge-client/client.test.ts` at all — a file this slice never edited cannot have been
    broken by it. Reproduced the same `388/371/17` myself and matched the failing names to the
    bundle's list one for one, which is also the check that the bundle's §5 is a list and not a
    count dressed up as one.
