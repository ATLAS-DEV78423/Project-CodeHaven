# Task 5 report — the read that feeds the model

## Commits

Three, in this order, each staged by path:

| sha | message | files |
|---|---|---|
| `320b51d7` | `feat(extension): the incoming-changes read, with the bridge's own words for why a diff is absent` | the read + its test (create, 372 insertions) |
| `383d47d5` | `test(extension): the incoming-changes read's fixtures carry the contract's brands` | the read's test only (14 insertions, 7 deletions) |
| `847f7d8c` | `test(extension): three ApiClient fakes satisfy the client the snapshot routes widened` | `account.test.ts`, `activate.test.ts`, `agent-start.test.ts` (27 insertions) |

The second and third exist because the brief's gate was incomplete: it named `tsc --build` only, and CI's test typecheck is a second command. See **The second typecheck gate** below.

## Commands, and what they actually printed

| Command | Result |
|---|---|
| `node --test apps/desktop-extension/test/incoming-changes-read.test.ts` (before the module existed) | **1 test, 0 pass, 1 fail** — `ERR_MODULE_NOT_FOUND` for `incoming-changes-read.ts`, the expected red |
| `node --test apps/desktop-extension/test/incoming-changes-read.test.ts` (after) | **6 tests, 6 pass, 0 fail, 0 skipped** |
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | **388 tests, 371 pass, 17 fail** — all 17 are `test/bridge-client/client.test.ts` (the documented Windows/Unix-socket baseline: `connectBridge`, `launchProcess`, the agent frame tests). No other file failed. Same 17 before and after the two follow-up commits. |
| `node node_modules/typescript/bin/tsc --build` | **exit 0** |
| `node node_modules/typescript/bin/tsc --build --force` | **exit 0, no output** |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | **no output at all, exit 0** at `847f7d8c` (see below for what it printed before) |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | **365 files, 0 warnings, no fixes applied** (first run had 1 warning: the test's `import { type X }` → `import type { X }`; fixed) |
| `node node_modules/@biomejs/biome/bin/biome format --write <the files touched>` | **Formatted 2 files**, then **Formatted 4 files. No fixes applied** on the follow-up |
| `node node_modules/@biomejs/biome/bin/biome format <the files touched>` (check) | **no fixes applied** |

Sixth test added, as the brief allows: *"a refusal that is not git_missing is the repository's failure, and a bug is not swallowed."* The five in the plan cover `git_missing` only; the other two halves of that `catch` — a `BridgeError` with any other `gitCode` (must become `git_failed`, never the "commit is not on this machine" sentence) and a non-`BridgeError` (must propagate) — were unasserted. It restates none of the five.

## The second typecheck gate

CI typechecks twice, and the brief named only the first. At `320b51d7` the second command printed nine errors:

- **six in this task's test** — five `TS2322` (plain `string` into `Partial<SnapshotMetadata>`, whose `laneId`/`reviewedBy`/`appliedLaneId` are branded) and one `TS2379` (a `headCommit?: string` array element pushed with an explicit `undefined` under `exactOptionalPropertyTypes`). Fixed in `383d47d5`: `MY_LANE`/`OTHER_LANE` are `LaneId`, `VIEWER`/`AUTHOR` are `UserId`, and the recorded diff pairs are typed `{ baseCommit: string; headCommit: string | undefined }`. The fixtures now match the sibling suite, which had already been branded in `3d56f8bb`.
- **three `TS2739` outside this task** — `account.test.ts:68`, `activate.test.ts:465` and `agent-start.test.ts:127` each hold a fake typed `const client: ApiClient = {…}` that Task 3 widened with `readSnapshots`, `reviewSnapshot` and `recordSnapshotApply`. Nothing in those three flows reads, reviews or applies a snapshot, so each gained three stubs in the file's existing "the stub exists so the fake satisfies the client the shell is handed" style (`847f7d8c`). 81 tests across the three files, 81 pass; the extension suite's totals did not move (371 pass / 17 Windows-baseline fails).

At `847f7d8c`, `tsc -p tsconfig.test.json` prints nothing and exits 0. Note the brief's own caveat: `echo $?` after a pipe reports the pipe's status, so I read the output.

The `incoming-changes.test.ts` errors the correction predicted were already gone at `3d56f8bb`, which landed between `320b51d7` and the correction — that file was clean at every point I ran the gate.


## Where the plan was wrong

**1. `PAGE = 10` cannot be passed, and is not in the landed code.** The plan says to pass it "as the route's `limit`", but `ApiClient.readSnapshots` (`api-client.ts:271-276`) takes four arguments and sends no `limit`; the URL it builds has no query string (`api-client.ts:862-873`). The route *does* accept `?limit=` (`server.ts:3849`), so closing the gap is one optional parameter on the client — a file this task is scoped out of. Rather than add a constant nothing reads, or a second clamp inside a fan-out, the read takes the route's default and the module header says so. That is also the rule `control-plane.ts:230-234` already states for its own replay pages ("asking for a number here would be a second clamp that could drift from it"), so the plan's Task 5 contradicted an existing decision in the same package. If the page size matters, the change is `readSnapshots(..., limit?)` in `api-client.ts` plus `PAGE` here — not a number invented at this layer.

**2. `GitDiffPayload` wants branded ids; the plan's interface says `string`.** `gitDiffPayloadSchema` uses `workspaceIdSchema`/`sessionIdSchema`, i.e. `string & $brand<…>`, so `workspaceId: input.workspaceId` did not compile (TS2322). The interface is kept exactly as the plan specifies — `workspaceId: string`, `sessionId: string`, which is what Task 6 consumes — and the one cast lives at the payload construction with a comment; it is the same cast `activate.ts:1038` already makes when a session becomes a payload. The alternative (branding the two input fields) would push a cast onto every caller, including Task 6's live test.

**3. Nothing else.** The five tests, the `diffOf` body, the "first failure is the answer" rule, the actionable-only rule, the commit-to-commit payload and the `git_missing` → `commit_not_local` mapping all landed as written.

## What I did not verify

- **No real bridge and no real server.** Every diff answer in this task's suite is a fake; whether `git.diff` really reports `git_missing` for an absent head is Task 2's test, and whether the whole fan-out runs against a live control plane is Task 6's. This commit proves the mapping, not the fact underneath it.
- **The page size actually returned.** Since no `limit` is sent, each lane read gets whatever the route's default yields (50, clamped to `SNAPSHOT_PAGE_LIMIT` = 100). I did not assert a count anywhere, because there is no count to assert from this layer.
- **The rest of the tree.** I ran the extension suite, both typecheck gates and repo-wide lint/format; the contracts, api and bridge suites were not re-run — no source file outside this task's two changed, and the only other edits are three test fakes whose own files pass (81/81).
- **The three fake stubs are outside the stated scope.** The brief scoped me to two files; `847f7d8c` touches three more because the second gate cannot print nothing until the fakes satisfy the widened `ApiClient`. The change is additive stubs only — no test asserts on them, and the three files' pass counts are unchanged.

- **The 17 Windows failures are assumed unchanged.** I did not run them on Linux; the list is exactly `bridge-client/client.test.ts`, which is the documented baseline, and it is untouched by this commit.
- **`apps/desktop-extension/test/incoming-changes.test.ts` was read, not touched** — the fixtures were copied from it as instructed, and the 6 tests above ran green with the copy.
