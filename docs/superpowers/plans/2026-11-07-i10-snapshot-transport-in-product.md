# I10 — the snapshot transport gets a product caller

**Status:** landed, 2026-11-07; code commit `0b998770`, gate recorded in
`docs/evidence/2026-11-07-i10-snapshot-transport.md`.
**Branch:** `cp5.7-lane-manifest`, starting at `7e35aa6e`.
**Companions:** `AGENTS.md`, `nextsteps.md` §4, `docs/evidence/2026-10-31-s3a-transport.md`.

## The defect

S3a proved `git.push` and `git.fetch` against a real bare remote, but **no product path calls
either**. The bridge client has no push/fetch method, the API client has no publish method, and
Incoming Changes reports `commit_not_local` instead of fetching the snapshot it needs. The
capability is proven and unreachable.

## What "done" means

- A person can run **Publish Snapshot to Git Remote**: create a local snapshot from their own lane,
  push its ref to a configured remote, then publish the metadata to the API.
- Incoming Changes, when an actionable snapshot's commit is missing locally, fetches that snapshot
  once from the configured remote and retries the diff.
- The remote is a **name** from `codehaven.gitRemote` (default `origin`), never a URL or path.
- A failed fetch is still `commit_not_local`; it never invents a diff or an apply.

## Tasks

### Task 1 — the clients

**Files:** `apps/desktop-extension/src/bridge-client/client.ts` + test;
`apps/desktop-extension/src/session/api-client.ts` + test.

- `BridgeClient.pushSnapshot(input: SnapshotPushPayload): Promise<SnapshotPushResult>` over
  `git.push`, parsed by `snapshotPushResultSchema`.
- `BridgeClient.fetchSnapshot(input: SnapshotFetchPayload): Promise<SnapshotFetchResult>` over
  `git.fetch`, parsed by `snapshotFetchResultSchema`.
- `ApiClient.publishSnapshot(accessToken, apiWorkspaceId, sessionId, laneId,
  snapshot: SnapshotPublishPayload)` → `ApiResult<SnapshotMetadata>` over
  `POST …/snapshots`, parsed by `snapshotResultSchema`.
- Tests assert the command/path, body, parsed answer, and that a malformed answer is refused.

### Task 2 — publish command

**Files:** `apps/desktop-extension/src/shell/commands.ts`, `activate.ts`, `extension.ts`,
`package.json`, tests.

- New command `codehaven.publishSnapshot`, title **Publish Snapshot to Git Remote**.
- New setting `codehaven.gitRemote`, default `origin`, pattern `[A-Za-z0-9][A-Za-z0-9._-]*`.
- Flow: signed-in + bridge connected + mission-control session loaded → pick the caller's own lane
  (`ownerId/actorId === session.userId`) → resolve the bridge workspace from the open folder →
  `createSnapshot` → `pushSnapshot` → `publishSnapshot` → show one sentence.
- Refuse before any local write when there is no own lane, no bridge workspace, or no session.
  A push refusal does not publish metadata; a metadata refusal keeps the local snapshot and says so.
- No approval gate is added for `git push`; the command itself names the remote and is chosen by
  the person. The bridge payload carries only a remote name.

### Task 3 — fetch on a missing commit

**Files:** `apps/desktop-extension/src/session/incoming-changes-read.ts` + test,
`activate.ts` (pass the bridge method and remote).

- `IncomingBridge` gains `fetchSnapshot`.
- On `git_missing`, call `fetchSnapshot` once with the snapshot ids and the configured remote, then
  retry `gitDiff`. On any fetch refusal, keep `commit_not_local`.
- A successful diff after fetch is `computed`; nothing else changes.
- Tests: missing → fetch → diff succeeds; fetch refused → `commit_not_local`; the fetch payload
  carries ids/remote and no path/URL.

### Task 4 — gate and record

- `node --test` on the touched suites; `tsc --build --force`; Biome; `cd design/studio` not needed.
- Update `progress.md`, `nextsteps.md`, roadmaps, and add an evidence bundle with what is not
  proven.

## Gate

The bridge/API clients round-trip; a publish command creates, pushes and publishes in that order;
Incoming Changes fetches a missing snapshot and then diffs it. No source, path or URL travels in
the transport payload.

## What this does not prove

A real host (GitHub/GitLab) is still S3b: this is a configured bare or ordinary Git remote. No
human has watched a publish/fetch. The two bridge frames still have no socket test.
