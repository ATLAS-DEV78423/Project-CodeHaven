# Task 2 report — the commit-to-commit diff runs

## Commit

`69c34d22d9b2982462515cde90005bf5a969b077` — `test(bridge): the commit-to-commit diff a published snapshot needs`

Two files, 91 insertions, no deletions:

- `apps/local-agent-bridge/test/diff.test.ts` (new, 88 lines) — the two assertions the task names.
- `apps/local-agent-bridge/src/commands/git.ts` (+10 lines) — the fix the second assertion found. Not
  optional: see "The `missing_object` code did not survive" below.

## Commands run, with results

| Command | Result |
|---|---|
| `node --test apps/local-agent-bridge/test/diff.test.ts` (before the fix) | 2 tests, **1 pass, 1 fail**. Test 1 green. Test 2 failed: `The validation function is expected to return "true". Received false`. |
| probe of the actual code (temporary `console.log` in the assertion, reverted) | `PROBE git_failed` — the second fact was false as shipped. |
| `node --test apps/local-agent-bridge/test/diff.test.ts` (after the fix) | **2 tests, 2 pass, 0 fail, 0 skipped**, 3.9 s. |
| `node --test apps/local-agent-bridge/test/worktree.test.ts` | 12 tests, **10 pass, 2 fail**, 0 skipped. Both failures are the Windows baseline: `EPERM: operation not permitted, symlink` (test 5) and the POSIX-mode assertion in the recovery-journal test (test 7). All four existing commit-to-commit tests pass (8, 9, 10, 11) and so does the `..`-path guard (12). |
| `node --test "apps/local-agent-bridge/test/**/*.test.ts"` | 110 tests: **46 pass, 62 fail, 2 skipped** on the first run, 38 `not ok` on a second run. Not green — see "What I did not verify". |
| `node node_modules/@biomejs/biome/bin/biome format --write apps/local-agent-bridge/test/diff.test.ts apps/local-agent-bridge/src/commands/git.ts` | `Formatted 2 files. No fixes applied.` |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false apps/local-agent-bridge/test/diff.test.ts apps/local-agent-bridge/src/commands/git.ts` | `Checked 2 files. No fixes applied.` (exit 0) |
| `node node_modules/typescript/bin/tsc --build` | exit 0, no output. |

Node: `v22.22.2`.

## The constructor signature

The plan's guess `new GitWorktreeManager({ root })` is structurally correct but is not the call the
repo makes. `GitWorktreeManager`'s constructor takes an **unexported** `WorktreeManagerOptions`:

```ts
interface WorktreeManagerOptions {
  readonly root: string;
  readonly runner?: GitRunner;
  readonly journal?: GitRecoveryJournal;
  readonly managedDirectoryName?: string;
}
```

Every existing test goes through the exported factory, `createGitWorktreeManager(options)`
(`worktree.ts:493`), and passes `{ root }`. The new file copies that call exactly, as instructed:
`createGitWorktreeManager({ root: repository.root })`. `GitWorktreeError` is imported from the same
module and is exported.

## The `missing_object` code did not survive — it was `git_failed`

As shipped, a `headCommit` this machine does not have produced **`git_failed`**, verified by a
temporary probe, not inferred.

The translation in `GitWorktreeManager.diff` (`worktree.ts:343-346`) is a faithful pass-through —
`new GitWorktreeError(error.code)` — so it was not the fault. The defect is one level up, in
`diffLane` (`git.ts:195` before this commit):

```ts
const object = await input.runner(["cat-file", "-e", `${input.baseCommit}^{commit}`], cwd);
if (object.code !== 0) throw new GitDiffError("missing_object");
```

Only the **base** was verified. An absent head reached `git diff`, which exits non-zero for an absent
object and for an unreadable repository alike, and line 202 classifies both as `git_failed`. So the
one code the incoming-changes surface is supposed to branch on never appeared for the exact case the
surface exists for: a published snapshot whose commit is not on this machine.

Fix (in `git.ts`, keeping the plan's instruction "fix the translation, not the test" in spirit — the
translation was fine, the classification was not):

```ts
if (input.headCommit !== undefined) {
  const head = await input.runner(["cat-file", "-e", `${input.headCommit}^{commit}`], cwd);
  if (head.code !== 0) throw new GitDiffError("missing_object");
}
```

`worktree.ts` is unchanged. The cost is one extra `git cat-file -e` per commit-to-commit diff, and
only when `headCommit` is present — the worktree path is untouched.

**This is load-bearing for Task 5.** Its `diffOf` maps `gitCode === "git_missing"` to
`commit_not_local` and everything else to `git_failed`; before this fix every "commit not on this
machine" would have been reported as "the local repository could not be read", which is a different
sentence and a wrong one.

## What else the plan got wrong

1. **"Nothing calls it and nothing tests it" is false.** `apps/local-agent-bridge/test/worktree.test.ts`
   already exercises `headCommit` in four tests: `a commit-to-commit diff needs no worktree` (235),
   `the diff command does not provision a worktree for a commit-to-commit diff` (259), `a
   commit-to-commit diff reports the same counts as the worktree diff of the same change` (285), and
   `a snapshot diff does not re-report the snapshot's own change after the lane commits again` (323).
   They all pass. The plan's premise for this task is stale. What was genuinely untested is exactly
   what this file adds: a diff in a repository that never had a managed worktree, and the failure
   code for an absent head.
2. **Step 3's diagnosis is incomplete.** It says "`diffLane` throws `GitDiffError("missing_object")`
   when `git cat-file -e` fails" — true, but the check is on `baseCommit` only, so the sentence reads
   as though the head were covered. That is why the plan expected the second test to pass unchanged
   and it did not.
3. The plan's expected outcome for Step 2 ("The assertions themselves should pass unchanged: this
   task proves an existing path") was therefore wrong for one of the two assertions.

## What I did not verify, and why

- **The full bridge suite is not green on this machine, and I did not prove a clean baseline.** The
  working tree carries another teammate's in-flight Task 1 (contracts' `snapshotMetadataSchema` now
  requires `reviewedBy`/`appliedLaneId`/`appliedResult`, while
  `apps/local-agent-bridge/src/commands/snapshot.ts` has not been updated), so every test that
  creates a snapshot fails with `ContractValidationError`. That is Task 1's gap, not this commit's.
  I did not stash the tree to get a baseline: it would have destroyed a teammate's uncommitted work.
  The failure count also moved between two consecutive runs of the same tree (62 then 38), which
  points at concurrent test runs by the other teammate as well as at the contracts change.
- **The failures I did look at are baseline, not mine.** `server.test.ts` fails with `listen EACCES`
  on a Unix socket (the documented Windows baseline). `worktree.test.ts`'s two failures are `EPERM`
  on `symlinkSync` and a `mode & 0o777` assertion. `agent-process.test.ts`'s escalation test is a
  timing assertion on process termination; my change touches no process code. None of these import
  `diffLane`.
- **The other apps were not run.** `apps/api` and `apps/desktop-extension` are outside this task and
  are mid-change by Task 1.
- **No Windows↔Linux equivalence claim.** I only ran on Windows 11 with Git for Windows. The diff
  path itself is platform-independent (`git diff` over two commit objects), but I did not run it on
  Linux.

## Addendum — re-run after Task 1 landed

The first section's "not green" paragraph describes the tree mid-edit. Task 1 landed
(`13a5248f`, bridge `snapshot.ts:283-287` now stamps the three nulls) and HEAD moved to
`5e8c8151`; the observation is left above as the record of what was seen, and superseded here.

Re-run at `5e8c8151`:

| Command | Result |
|---|---|
| `node --test apps/local-agent-bridge/test/diff.test.ts` | 2 tests, **2 pass, 0 fail** — unchanged by Task 1's commits. |
| `node --test "apps/local-agent-bridge/test/**/*.test.ts"` | 110 tests, **71 pass, 37 fail, 2 skipped**, and `ContractValidationError` appears **0** times in the whole run. |

The 37 remaining failures are the Windows baseline and nothing else: 40 `EACCES` occurrences (the
`bridge.sock` listens in `server.test.ts`, plus `session-file.test.ts`), 10 `EPERM` (symlinks), 2
POSIX-mode assertions, and 6 strict-equality mismatches in the timing-sensitive process/signal tests
(`agent-process.test.ts`, and the stop-deadline tests). `worktree.test.ts` alone is 10/12, the two
being `EPERM` on `symlinkSync` and the `mode & 0o777` journal assertion. No test that imports
`diffLane` fails.

The failure *count* wobbles between runs (37 and 38 seen for the same tree); compare failing test
names, not counts, if this is ever used as a gate.
