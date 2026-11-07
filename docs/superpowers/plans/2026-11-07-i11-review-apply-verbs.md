# I11 — the incoming-changes verbs actually review and apply

**Status:** landed, 2026-11-07; code commit `1e9dc3c8`, gate recorded in
`docs/evidence/2026-11-07-i11-review-apply.md`.
**Branch:** `cp5.7-lane-manifest`, starting at `9dafa718`.
**Companions:** `AGENTS.md`, `nextsteps.md` §4, `progress.md` §6.57.

## The defect

`INCOMING_CHANGE_COMMANDS` names `codehaven.reviewSnapshot` and `codehaven.applySnapshot`, and rows
carry those verbs, but neither command is registered or contributed. The tree does not attach a
command to a row. A person can see "Review" and "Apply" and cannot run either.

## What "done" means

- Both commands are contributed, registered, and pinned by the manifest test.
- A published, non-self snapshot's **Review** calls the real review route, then refreshes the view.
- A reviewed, diff-computed snapshot's **Apply** calls the bridge merge and then records the result
  through the real apply route; a conflict is reported as a conflict, not a crash.
- A refusal leaves the row and says what happened. No invented success.
- No path, source, prompt or token travels in the command payload.

## Tasks

### Task 1 — the row carries what a handler needs

**Files:** `apps/desktop-extension/src/session/incoming-changes.ts` + test,
`apps/desktop-extension/src/shell/vscode-host.ts`, `commands.ts`, `package.json`, manifest test.

- Add `laneId`, `baseCommit`, `commit` to `IncomingChangeRow`; set them from the snapshot.
- Move `reviewSnapshot`/`applySnapshot` into `COMMAND_IDS`; make `INCOMING_CHANGE_COMMANDS` point at
  those ids (one source).
- In the tree, a row with a verb gets `item.command` for its first verb, with the row as its argument.
  A row with no verb keeps no command.
- Manifest contributes both commands; the exact-command-list test is updated.
- Tests: row fields, command attachment for review/apply/empty, manifest pins both.

### Task 2 — the handlers

**Files:** `apps/desktop-extension/src/shell/activate.ts` + `test/activate.test.ts`.

**Review:** require signed-in + loaded session; call
`client.reviewSnapshot(accessToken, apiWorkspaceId, sessionId, row.laneId, row.id)`. On success,
refresh the incoming list and show one short sentence. A refusal drains the previous paint? No — keep
the rows and show the client’s fixed sentence.

**Apply:** require signed-in + connected bridge + bridge workspace + own lane; call
`bridge.applySnapshot({ workspaceId: bridgeWorkspaceId, sessionId, sourceLaneId: row.laneId,
targetLaneId: ownLaneId, baseCommit: row.baseCommit, snapshotCommit: row.commit })`; then call
`client.recordSnapshotApply(..., row.laneId, row.id, { targetLaneId, resultCode: result.resultCode,
conflictedPaths: result.conflictedPaths })`. Refresh the list. A conflicted result is a warning naming
the count, not a failure. A bridge refusal and an API refusal are two fixed sentences; neither echoes
a path or server body.

Extract the existing incoming-changes read into a helper used by the open command and both verbs so
the refresh does not duplicate the sequence. Do not change the read's rules.

Tests: review path/body and refresh; apply order (bridge then API), conflict result, bridge refusal
does not call API, API refusal is reported after the merge, no bridge refuses before merge.

### Task 3 — gate and record

- Extension tests, `tsc --build --force`, `tsc -p tsconfig.test.json`, Biome.
- Update `progress.md`, `nextsteps.md`, roadmaps, evidence bundle.

## Gate

Review reaches the review route; Apply reaches the bridge merge and the apply route in that order; the
tree attaches the command a row offers; the manifest and shell register the same two ids.

## What this does not prove

No editor has loaded the view on this machine; editor-hosted e2e remains CI/Xvfb. No human has run a
review or an apply. The bridge merge is unit-tested; the full browser/editor conjunction is not.
