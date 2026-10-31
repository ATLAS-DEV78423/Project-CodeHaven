# Task 6 report — a lane says whether its merge is committed

**Plan:** `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`, Task 6
**Implemented inline** (subagent dispatch was rate-limited), not by a dispatched worker.

## What was built

1. `GitApplyManager.laneState({ workspaceId, sessionId, laneId })` in
   `apps/local-agent-bridge/src/commands/apply.ts` — the unmerged set (`diff --name-only
   --diff-filter=U -z`) and `MERGE_HEAD`'s presence, both read from the target worktree.
2. `laneStatePayloadSchema` / `laneStateResultSchema` and their inferred types in
   `packages/contracts/src/git.ts`; `git.lane.state` in `bridgeCommandSchema` and the request union.
3. The bridge handler (`server.ts`), sharing `applyManagerFor` with `git.apply` and `git.merge.preview`.
4. `BridgeClient.gitLaneState`.
5. `IncomingLaneState` on the model, optional on `IncomingChangesInput`; the `applied` branch paints
   "Merged into your lane; commit to finish" only when `mergePending === true`; the `conflicted`
   branch names the still-unmerged files in its tooltip.
6. `laneStateOf` in the read: one read per page, asked only when a row will paint an answer.

## Deviations from the plan, and why

- **One method, not two.** The plan specified `conflictedPaths(payload)` and `mergePending(payload)`.
  Both resolve the same worktree, and a page needing both would pay two resolutions and two bridge
  frames to learn two facts about one directory. `laneState` returns both from one resolution.
  Cost if wrong: a caller that wants only `mergePending` still pays one `git diff` (one subprocess).
- **`mergePending` nested under `laneState`, not a top-level input field.** The plan's snippet put it
  on the input directly; the read produces both facts from one call, so they travel together. The
  property the plan actually cared about — optional, absent by default, absent paints the old wording
  — is preserved and tested.
- **`resolvedAt` fixtures.** Six fixtures in four files had never been given the field Task 3 added.
  Found by running the whole contracts suite; committed separately (`c534e8af`) with its own message
  rather than folded in silently.

## Tests

| File | Added | What it pins |
|---|---|---|
| `apps/local-agent-bridge/test/apply.test.ts` | 4 | clean apply is `mergePending: true` then `false` after the commit; a conflicted lane reports `MERGE_HEAD` and `["README.md"]`; a fresh lane says `false`/`[]`; an absent lane is `not_found` |
| `apps/desktop-extension/test/incoming-changes.test.ts` | 5 | the uncommitted sentence; the absent answer keeps the old wording; the conflict list in the tooltip; resolved-but-staged; no merge on disk; another lane's conflict is never described by this worktree |
| `apps/desktop-extension/test/incoming-changes-read.test.ts` | 4 | one lane-state read per page, for the person's own lane; no read when nothing asks; another lane's applied row costs no read; a refusal keeps the old wording and a bug still throws |
| `packages/contracts/test/bridge.test.ts` | 2 | the command is in both lists and its payload is strict; the result carries both facts and nothing else |

Totals: contracts 296/296 · desktop-extension 389/406 (17 `EACCES` in `client.test.ts`, the documented
baseline) · bridge suite per the evidence bundle · `tsc -p tsconfig.test.json` 0 · `tsc --build` 0 ·
`biome check` 0 over 369 files.

## Two things a reader should not assume

- **No socket test for `git.lane.state`.** Every socket-based bridge test fails here with `EACCES`, so
  a new one would have been an unverifiable claim. The handler is a six-line mirror of `git.apply`'s
  and shares its manager; the payload/command agreement is pinned by the contract test and the
  narrowing by `tsc`.
- **Nothing calls this yet.** `readIncomingChanges` has no caller in `src/` — `activate.ts` is the UI
  lane's file and the plan forbids a second writer. The capability is proven and unreachable, which is
  the same state S3a ended in.
