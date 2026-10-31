# Task 4 report — the pure model

**Commit:** `db9e65fed1e0b573cdf7894e262f54a6c4dac8ac`
`feat(extension): the incoming-changes model, and the sentence that says why apply is not offered`
Two files: `apps/desktop-extension/src/session/incoming-changes.ts`,
`apps/desktop-extension/test/incoming-changes.test.ts` (650 insertions, no other path staged).

## Commands, with the counts they actually printed

| Command | Result |
|---|---|
| `node --test apps/desktop-extension/test/incoming-changes.test.ts` (before the model existed) | tests 1, pass 0, **fail 1** — `ERR_TEST_FAILURE`, module not found |
| `node --test apps/desktop-extension/test/incoming-changes.test.ts` (after) | tests 15, **pass 15**, fail 0, duration ~0.8 s |
| `node node_modules/typescript/bin/tsc --build` (first run) | exit 0 with **1 error**: `TS2339` at `incoming-changes.ts:224` — `why` not narrowed through a `boolean` alias |
| `node node_modules/typescript/bin/tsc --build` (after narrowing) | exit 0, no output |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false <two files>` | Checked 2 files, no diagnostics, exit 0 (run before and after format) |
| `node node_modules/@biomejs/biome/bin/biome format --write <two files>` | Formatted 2 files, Fixed 2 files |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | tests 381, pass 364, **fail 17**, skipped 0 |
| `node --test apps/desktop-extension/test/bridge-client/client.test.ts` (to attribute the 17) | tests 18, pass 1, fail 17 — the documented Windows baseline (Unix socket) |
| `node --test apps/desktop-extension/test/api-client.test.ts` (not mine; other worker's) | tests 32, pass 32, fail 0 at the time of the run |

All 17 suite failures are in `bridge-client/client.test.ts`; nothing else fails.

## Where I decided differently from the plan

1. **The test file has 15 tests, not 9.** The plan's own file asserts five of the rules table's eleven
   sentences. The task's definition of done is "every sentence appears exactly once, and a test
   asserts each one", so I added: `bridge_unavailable`, `git_failed`, "Conflicts in another lane",
   `merged` (no verbs, no `blocked`), the `nextAction` priority order (review > apply > conflict >
   settled), the `(rows.length === 0) === (empty !== "")` invariant across four inputs, the subtitle
   singular ("1 from 1 lane"), and the unknown-lane label fallback. The plan's nine tests are
   unchanged.
2. **The `derive` helper is typed `readonly IncomingSnapshot[]`.** The plan typed it
   `{ snapshot; diff?: never }`, which rejects the three calls in the plan's own file that pass a
   `diff`. Tests are not in `tsconfig.include`, so nothing would have caught it, but the type was a
   lie in the source.
3. **Sentences the plan's table leaves unstated.** `published` reviewable → description
   "Published — waiting for review"; `published` self-authored → "Published by you"; `conflicted` in
   the person's lane → "Conflicted in your lane" (the table names only its `blocked` sentence). The
   table gives no icon for `merged` and no icon for `local`, so one `default` branch covers both:
   description "No action needed", icon `git-merge`, no verbs, no `blocked` — information, not a
   fifth set of rules. `local` cannot reach the model through the read, but the type allows it.
4. **`subtitle` is literally `${rows.length} from ${laneCount} lane(s)`**, so one row reads
   "1 from 1 lane", not "1 snapshot from 1 lane". The plan's format string is exact, so I kept it.
5. **Tooltip wording** is the plan's list of facts, not a template: `"<shortId> from <lane>,
   <createdAt>."` then the state phrase, then the changes sentence (counts plus the changed path
   names — the names are the evidence), then `Reviewed by <id>.` when present, then `blocked`.

## What I did not verify

- Nothing ran against a real server or a real bridge: Tasks 5–6 own the fan-out and the driven run.
  This model has only ever seen fixtures.
- No surface paints it. `host.ts` and `vscode-host.ts` are Task 6 and the UI lane's.
- ~~`changedPaths` is joined into the tooltip unbounded.~~ Closed in `e7c7d372`
  (`fix(extension): a tooltip names five paths and counts the rest`): `listed` shows five paths and
  appends "and N more", and a test asserts both halves (12 paths → names the 5th, not the 6th, and
  says "and 7 more"). 16 tests, 16 pass; `tsc --build` exit 0; biome check and format clean.
- The 17 `bridge-client` failures are the known Windows baseline. I did not run this branch on Linux
  to confirm they pass there, and I did not touch, skip or weaken that file.
- The report itself is untracked: `.superpowers/sdd/.gitignore` ignores `*`, and the plan commits
  only the two source paths.
- **The second typecheck gate.** `node node_modules/typescript/bin/tsc --build` does not include the
  test files; `tsc -p tsconfig.test.json` does. At `e7c7d372` my test file had 24 branded-id errors
  there (not the four the lead saw — the count grew with the tests I added). Closed in `3d56f8bb`
  (`test(extension): the incoming-changes fixtures carry their brands`): the four fixture constants
  and the five inline ids are branded `LaneId`/`UserId`/`SnapshotId`. That command now reports **no
  error in my file**, but it still exits non-zero on nine errors in files outside this task:
  `account.test.ts`, `activate.test.ts`, `agent-start.test.ts` (three `ApiClient` mocks missing
  `readSnapshots`/`reviewSnapshot`/`recordSnapshotApply`) and `incoming-changes-read.test.ts` (six).
  So "the second command must print nothing at all" is not yet true tree-wide, and it is not mine to
  make true.
