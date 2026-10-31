# SDD ledger — S4, closing CP6

**Plan:** `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`
**Branch:** `cp5.7-lane-manifest` · **Tree:** `C:/Users/Stanley/Downloads/Project-CodeHaven`
**Parallel lane:** `../Project-CodeHaven-ui` on `ui/surface` — a different worktree. `activate.ts` and
`apps/desktop-extension/package.json` are that lane's and were not touched here.

## Why this slice exists

S2 shipped the incoming-changes surface against a **stub bridge**: the git in the snapshot path had
never been run end to end. S4 removes the stub and closes the four CP6 clauses the roadmap left open.
Reading the code before planning changed the ordering — Task 1 removes the stub *before* anything
else touches git, because a slice that adds git behaviour on top of a fake cannot tell which layer
failed.

## Tasks

| # | Task | Status | Commit |
|---|---|---|---|
| 1 | The snapshot path runs on real git, not a stub | **done** | `951f8c87` |
| 2 | A merge preview that writes nothing | **done** | `e11d6ed5` |
| 3 | A reviewed snapshot says what would conflict | **done** | `97b5fc4b` |
| 4 | A conflict is settled, and the resolution is a record not a state | **done** | `5093987a` |
| 5 | Fault injection that works where signals do not | **done** | `269751fd` + `fa6657e2` |
| — | The fixtures Task 3's new field left behind | **done** | `c534e8af` |
| 6 | A lane says whether its merge is committed | **done** | *(this commit)* |

Docs commits: `ea7c37b4` (the plan), `73c53eb7` (the roadmap), `88d0f3a1` (the plan's applied-vs-merged
amendment).

## Rulings

1. **Task 1 before everything else.** The stub had to go first. Cost if wrong: one extra commit whose
   only job is deleting a fake.
2. **`preview` uses `merge-tree`, not `merge --no-commit`.** A preview that can leave the lane
   mid-merge is worse than no preview. `resultCode` is derived from the **paths**, never the exit code:
   the schema requires the two to agree, and deriving from what the person sees means they cannot.
3. **A resolution is a column, not a state.** 0016 already defines `merged` as a clean apply and
   `migrations.test.ts:782` pins it verbatim. A new state would have redefined a pinned meaning; a
   `resolved_at` column with a CHECK (`state = 'conflicted' and applied_result = 'conflicted'`) says
   the same thing without moving anything.
4. **`resolvedAt` had to join the publish payload's omit list.** `snapshotPublishPayloadSchema` is
   `snapshotMetadataSchema.omit({…})`, so a field added to the metadata schema silently becomes a
   required member of the publish payload. Caught by `snapshots.test.ts` going 9/19 red, not by review.
5. **Fault injection is a stubbed runner, not a signal.** On this machine the bridge's Unix socket is
   `EACCES`, so no real signal reaches a bridge process. The runner performs the real command and then
   throws: deterministic, no sleep, no signal — and it proves the same thing (the work after the
   command did not run).
6. **`mergePending` is optional on the model input.** When no bridge answered, the read cannot know,
   and `mergePending: false` would be a claim about a worktree nobody read. Absent paints the old
   wording, and a test pins that. A refusal is not a `false`; a bug still propagates.
7. **The lane-state read is asked only when a row paints an answer.** A page of published work costs
   no round trip, and one read serves the whole lane — git allows one merge in progress per worktree,
   so asking per snapshot would spend a subprocess per row to learn the same two facts.

## Verification actually run (not quoted from a report)

| Command | Result |
|---|---|
| `tsc -p tsconfig.test.json` | exit 0 |
| `tsc --build` | exit 0 |
| `biome check --formatter-enabled=false .` | exit 0, 369 files |
| `node --test "packages/contracts/test/**/*.test.ts"` | **296/296 pass** |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | 406 tests, 389 pass, **17 fail** — all in `client.test.ts`, all `EACCES`, the documented baseline |
| `DATABASE_URL=… node --test "apps/api/test/adapters/*.test.ts"` | **153/153 pass, 0 skipped** |
| `node --test "apps/api/test/**/*.test.ts"` | 565 tests, 478 pass, 0 fail, 87 skipped (the live suites, run above) |
| `node --test "apps/local-agent-bridge/test/**/*.test.ts"` | see `docs/evidence/2026-10-31-s4-close-cp6.md` |

## What the plan got wrong, and when it was found

- **`conflictedPaths` was designed as a new snapshot state.** 0016 and a pinned test already meant
  `merged` = clean apply. Found while reading `migrations.test.ts`; ruling 3 replaced the design before
  any code was written.
- **"A clean apply leaves the lane status-clean"** was asserted in the plan and is false:
  `merge --no-commit` leaves the merge staged. Corrected in `88d0f3a1`, and it is the reason Task 6
  exists at all.
- **Six fixtures were never given `resolvedAt`.** Every one parsed a literal body, so nothing failed
  where the field was added; only the paths that go through `parseContract` went red. Found by running
  the whole contracts suite, not the files the task named (`c534e8af`).
