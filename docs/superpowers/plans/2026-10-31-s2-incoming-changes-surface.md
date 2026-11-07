# S2 — The incoming-changes surface: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking. Commits are authorized in this session; **push only after
> the slice's own gates pass**, and never amend a commit that has been pushed.

**Goal:** A person in one lane can see every snapshot another lane published in their session, what
it changes, who reviewed it, whether it was applied and to which lane, and — in one sentence — why
apply is not offered when this machine cannot apply it.

**Architecture:** The read gains the evidence it was already selecting and dropping
(`reviewedBy`, `appliedLaneId`, `appliedResult`), which deletes the memory adapter's two side maps.
One pure model (`deriveIncomingChanges`) turns the server's rows plus this machine's `git.diff`
answers into a presentation; one effectful read (`readIncomingChanges`) performs the fan-out with
injected clients; the host gains one optional paint. Nothing is stored that is not already stored,
no route is added, and no bridge command is added.

**Tech Stack:** TypeScript (ESM, `nodenext`, explicit `.ts` imports) · `node --test` · Biome · zod
(`packages/contracts`, `strictObject` everywhere) · PostgreSQL 16 with RLS · `node:http` route tests
via `fetch` · the existing `apps/api/test/*-live.test.ts` harness that drives the real extension
client against a real server and a real database.

**Spec / authorities:** `docs/superpowers/plans/2026-10-25-forward-roadmap.md` §S2 (the gate this
plan answers) · `docs/handoffs/2026-10-31-ui-lane.md` (the two-lane ownership contract; §3 is the
seam this plan publishes) · `packages/db/migrations/0016_snapshots.sql` (the state machine and the
CHECKs the evidence must agree with) · `apps/api/src/snapshots.ts` (what authorizes what) ·
ADR-0006 (the agent is told where, not what) · ADR-0009 (durable-first, lane-scoped authorization).

---

## Global Constraints

Every task's requirements include these implicitly.

- **Biome is the only linter and formatter.** `node --test` is the only runner. Every dependency is
  pinned exactly. **No new dependency** — `zod`, `node:test`, `fetch` are enough.
- **Source is ESM with `nodenext`**: relative imports carry the explicit `.ts` extension.
- **`zod` objects are `strictObject`.** A new field is an explicit, reviewed decision; never a
  passthrough.
- **Nothing may travel that a snapshot does not carry.** No source text, no patch, no hunk, no
  absolute path, no URL, no token in any payload this plan adds. The diff's `changedPaths` are
  repository-relative and are rendered as counts plus names — the *names* are the evidence, the
  content never is.
- **The server is the only authority on state.** The surface never derives a state from a local
  fact; it renders the state the server returned and adds what this machine knows (`diff`), labelled
  as such.
- **Windows must pass.** This machine has no `psql` binary and no Unix socket: a test that needs
  either is `skip`ped by its own `DATABASE_URL`/platform guard, never deleted or weakened.
- **Never run `pnpm run <script>`** on this machine — the shim is broken and `pnpm run` prunes the
  hand-made workspace junctions. Invoke binaries directly:
  `node node_modules/typescript/bin/tsc`, `node node_modules/@biomejs/biome/bin/biome`.
- **Formatting is a CI gate that local lint does not run.** `pnpm lint` passes
  `--formatter-enabled=false`; CI runs `biome format .` separately. Run
  `node node_modules/@biomejs/biome/bin/biome format --write <the files you touched>` before every
  commit.
- **`packages/contracts/test/index.test.ts` pins the export list.** This plan adds no export to
  `packages/contracts`, so it must not be touched — that pin is the one recurring merge conflict
  with the UI lane and this slice stays clear of it.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/contracts/src/schemas.ts` | `snapshotMetadataSchema` gains the three evidence fields. The one definition of what a stored snapshot *is*. |
| `packages/contracts/src/git.ts` | `snapshotPublishPayloadSchema` omits them, so a caller can never assert its own review. |
| `apps/api/src/adapters/postgres-snapshots.ts` | `toMetadata` stops dropping the three columns it already selects. |
| `apps/api/src/adapters/memory-snapshots.ts` | **Deletes** `reviewers` and `applications`: the facts move into the row. |
| `apps/api/src/snapshots.ts` | `publish` stamps the three as null, because the payload cannot carry them. |
| `apps/local-agent-bridge/src/commands/snapshot.ts` | A local snapshot has no review and no apply: three nulls. |
| `apps/local-agent-bridge/test/diff.test.ts` | **Create.** The commit-to-commit diff path S2 depends on, and the absent-head code that path reports wrongly today. |
| `apps/desktop-extension/src/session/api-client.ts` | Three verbs: read one lane's snapshots, review one, record one apply. |
| `apps/desktop-extension/src/session/incoming-changes.ts` | **Create.** The pure model: rows, sentences, verbs. No I/O, no editor. |
| `apps/desktop-extension/src/session/incoming-changes-read.ts` | **Create.** The effectful fan-out: per-lane reads, per-snapshot diffs, one presentation. |
| `apps/desktop-extension/src/shell/host.ts` | One optional paint method. Additive; `vscode-host.ts` is the UI lane's and is not touched. |
| `apps/api/test/snapshots-incoming-live.test.ts` | **Create.** The driven run: real server, real Postgres, real client, publish → list → review → apply → list → model. |

---

### Task 1: The read carries its evidence

The server selects `reviewed_by`, `applied_lane_id` and `applied_result` and throws them away in
`toMetadata`. Without them "applied to my lane" and "applied elsewhere" are the same row — that is
the whole reason this task exists.

**Files:**
- Modify: `packages/contracts/src/schemas.ts:72-86`
- Modify: `packages/contracts/src/git.ts:330-342`
- Modify: `apps/api/src/adapters/postgres-snapshots.ts:71-85`
- Modify: `apps/api/src/adapters/memory-snapshots.ts:52-63, 139-207`
- Modify: `apps/api/src/snapshots.ts:215-224`
- Modify: `apps/local-agent-bridge/src/commands/snapshot.ts:265-285`
- Test: `packages/contracts/test/schemas.test.ts`, `apps/api/test/adapters/postgres-snapshots-live.test.ts`, `apps/api/test/snapshots.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `SnapshotMetadata` with `reviewedBy: UserId | null`, `appliedLaneId: LaneId | null`,
  `appliedResult: "ok" | "conflicted" | null`. Every later task reads these.

- [ ] **Step 1: Write the failing test**

In `packages/contracts/test/schemas.test.ts`, beside the existing `snapshotMetadataSchema` cases:

```ts
test("a stored snapshot carries the evidence its transitions left behind", () => {
  // The three facts the read used to drop. A published snapshot has none of
  // them, and that is `null`, not absent: the server always knows the answer.
  const published = snapshotMetadataSchema.safeParse({
    ...SNAPSHOT_METADATA,
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
  });
  assert.equal(published.success, true);

  // A reviewed row names its reviewer; an applied row names the lane it landed
  // in and what the merge did. `applied_lane_id` is the only way a surface can
  // tell "applied to my lane" from "applied to someone else's".
  const applied = snapshotMetadataSchema.safeParse({
    ...SNAPSHOT_METADATA,
    state: "applied",
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok",
  });
  assert.equal(applied.success, true);

  // The evidence is required, not optional: a snapshot that omits it is a
  // snapshot whose reader cannot answer the question this field exists for.
  const { appliedResult: _dropped, ...withoutEvidence } = {
    ...SNAPSHOT_METADATA,
    state: "applied" as const,
    reviewedBy: UUID,
    appliedLaneId: UUID,
    appliedResult: "ok" as const,
  };
  assert.equal(snapshotMetadataSchema.safeParse(withoutEvidence).success, false);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test packages/contracts/test/schemas.test.ts`
Expected: FAIL — `published.success` is `false`, because `strictObject` rejects the three unknown
keys.

- [ ] **Step 3: Add the fields**

`packages/contracts/src/schemas.ts`, inside `snapshotMetadataSchema` after `state`:

```ts
  /**
   * The evidence each transition leaves behind.
   *
   * All three are null until the transition that sets them, and they are
   * required-nullable rather than optional on purpose: the server always knows
   * the answer, so an adapter that forgets one is a compile error rather than a
   * row that silently reads as "no reviewer". `0016_snapshots.sql` is the
   * authority on which states may carry which: `published` carries none,
   * `applied`/`conflicted`/`merged` carry all of them, and `reviewed_by` can
   * still be null on a reviewed row because a deleted user sets it to null —
   * the `state` is the fact, the id is the attribution.
   */
  reviewedBy: userIdSchema.nullable(),
  appliedLaneId: laneIdSchema.nullable(),
  appliedResult: z.enum(["ok", "conflicted"]).nullable(),
```

- [ ] **Step 4: Refuse them on the publish body**

`packages/contracts/src/git.ts`:

```ts
export const snapshotPublishPayloadSchema = snapshotMetadataSchema.omit({
  workspaceId: true,
  sessionId: true,
  laneId: true,
  state: true,
  // The server sets the evidence, exactly as it sets `state`: a body that could
  // name its own reviewer is a body that could approve itself.
  reviewedBy: true,
  appliedLaneId: true,
  appliedResult: true,
});
```

Do **not** add the three to `sameSnapshotPublication`. Its rule is already "a retry is the same
publication regardless of how far it has since travelled"; the evidence moves as the row moves, and
comparing it would turn every legitimate retry after a review into `idempotency_key_reused`.

- [ ] **Step 5: Run the contracts suite**

Run: `node --test "packages/contracts/test/**/*.test.ts"`
Expected: the new test passes; the existing metadata literals in `git.test.ts` (`~217`),
`schemas.test.ts` (`~40`), `strict.test.ts` (`~85` and `~100`) and `bridge.test.ts` (`~475`) now
fail. Add `reviewedBy: null, appliedLaneId: null, appliedResult: null` to each — **and to the
`invalid` case in `strict.test.ts` too**, so that case still fails only for its extra key.

- [ ] **Step 6: Carry them out of Postgres**

`apps/api/src/adapters/postgres-snapshots.ts`, in `toMetadata` after `state`:

```ts
  // The columns were always selected; they were dropped here. `?? null` because
  // `pg` answers an absent column as `null` and a missing row as `undefined`,
  // and the wire has exactly one spelling for "no reviewer".
  reviewedBy: (row.reviewed_by as UserId | null) ?? null,
  appliedLaneId: (row.applied_lane_id as LaneId | null) ?? null,
  appliedResult: (row.applied_result as "ok" | "conflicted" | null) ?? null,
```

- [ ] **Step 7: Delete the memory adapter's two side maps**

`apps/api/src/adapters/memory-snapshots.ts` — this step removes code.

Delete the `reviewers` map, the `applications` map, and the comment above `reviewers` that explains
why they exist (the contract now has the field, so the explanation is no longer true).

In `review`:

```ts
    if (current.state === "reviewed") {
      // The same reviewer retrying is the idempotent case; anyone else meeting
      // an already-reviewed row is the conflict the contract names.
      return current.reviewedBy === input.reviewerId
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_reviewed" };
    }
    if (current.state !== "published") {
      return { status: "conflict", reason: "not_published" };
    }
    const reviewed: SnapshotMetadata = {
      ...current,
      state: "reviewed",
      reviewedBy: input.reviewerId,
    };
    rows[index] = reviewed;
    return { status: "reviewed", snapshot: reviewed };
```

In `recordApply`:

```ts
    if (current.state === "applied" || current.state === "conflicted") {
      return current.appliedLaneId === input.targetLaneId &&
        current.appliedResult === input.resultCode
        ? { status: "duplicate", snapshot: current }
        : { status: "conflict", reason: "already_applied" };
    }
    if (current.state !== "reviewed") {
      return { status: "conflict", reason: "not_reviewed" };
    }
    const applied: SnapshotMetadata = {
      ...current,
      state: input.resultCode === "ok" ? "applied" : "conflicted",
      appliedLaneId: input.targetLaneId,
      appliedResult: input.resultCode,
    };
    rows[index] = applied;
    return { status: "recorded", snapshot: applied };
```

- [ ] **Step 8: Stamp the evidence the payload may not carry**

`apps/api/src/snapshots.ts`, in `publish`'s `metadata` literal:

```ts
      metadata: {
        ...parsed.data,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: input.laneId,
        state: "published",
        // The payload cannot name these, so the service says what is true of a
        // snapshot that has just been published: nobody has reviewed it and it
        // has not been applied anywhere.
        reviewedBy: null,
        appliedLaneId: null,
        appliedResult: null,
      },
```

And in `apps/local-agent-bridge/src/commands/snapshot.ts`, the `metadata` literal at `~269` gains the
same three nulls — a `state: "local"` snapshot has never left the machine.

- [ ] **Step 9: Prove it against the real table**

In `apps/api/test/adapters/postgres-snapshots-live.test.ts`, add:

```ts
test("a review and an apply come back with their evidence", { skip: SKIP_REASON }, async () => {
  // The read used to answer `state` and nothing else, which made "applied to my
  // lane" and "applied elsewhere" the same row on the surface. These are the
  // three columns 0016 stores and the wire used to drop.
  const reviewed = await snapshots.review({ ...scope, snapshotId, reviewerId: reviewer });
  assert.equal(reviewed?.status, "reviewed");
  assert.equal(reviewed?.snapshot.reviewedBy, reviewer);

  const applied = await snapshots.recordApply({
    ...scope,
    snapshotId,
    targetLaneId: otherLane,
    resultCode: "ok",
    conflictedPaths: [],
  });
  assert.equal(applied?.status, "recorded");
  assert.equal(applied?.snapshot.appliedLaneId, otherLane);
  assert.equal(applied?.snapshot.appliedResult, "ok");
});
```

Use the file's existing fixtures for `scope`, `snapshotId`, `reviewer` and `otherLane`; if it has no
`otherLane`, create one the way the file already creates its lane.

- [ ] **Step 10: Run everything this task touches**

```bash
node --test "packages/contracts/test/**/*.test.ts"
node --test "apps/api/test/**/*.test.ts"
node --test "apps/local-agent-bridge/test/**/*.test.ts"
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome format --write packages/contracts apps/api apps/local-agent-bridge
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

Expected: green, except the documented Windows baseline (Unix socket / POSIX modes). `EACCES` in
`server.test.ts` or `session-file.test.ts` is that baseline, not this change.

- [ ] **Step 11: Commit**

```bash
git add -A packages/contracts apps/api apps/local-agent-bridge
git commit -m "feat(contracts): a stored snapshot carries who reviewed it and where it landed"
```

---

### Task 2: The commit-to-commit diff runs

`git.diff` accepts `headCommit` — the shape a published snapshot needs, because a snapshot outlives
the worktree it was taken from. `worktree.test.ts` already exercises that path five times, with
commits that **exist**. What no test covers is the case S2 is built on: a head commit this machine
does **not** have. `diffLane` checks only `baseCommit` with `cat-file -e`, so an absent head reaches
`git diff`, whose non-zero exit is classified `git_failed` — "the repository would not answer" — and
the surface's "this snapshot's commit is not on this machine" becomes unreachable. This task adds
the missing case, and fixes the classification it finds wrong.

**Files:**
- Create: `apps/local-agent-bridge/test/diff.test.ts`
- Modify: `apps/local-agent-bridge/src/commands/git.ts:194-196` (the object check in `diffLane`)

**Interfaces:**
- Consumes: `GitWorktreeManager.diff` (`apps/local-agent-bridge/src/commands/worktree.ts:305`).
- Produces: `missing_object` for an absent `headCommit`, which Task 5 turns into
  `commit_not_local`. No new export, no new command.

- [ ] **Step 1: Write the failing test**

```ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { GitWorktreeManager } from "../src/commands/worktree.ts";

/**
 * The diff a published snapshot needs.
 *
 * A snapshot outlives the worktree it was taken from, so the only way to say
 * what it changes is `baseCommit..headCommit` — no worktree, no index, no
 * working tree. `git.diff` has accepted `headCommit` since CP6.3 and no test
 * ran it, which is why this file exists rather than a new command.
 */

const git = (root: string, args: readonly string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const commit = (root: string, file: string, body: string, message: string): string => {
  writeFileSync(path.join(root, file), body);
  git(root, ["add", file]);
  git(root, ["commit", "-m", message]);
  return git(root, ["rev-parse", "HEAD"]).trim();
};

const makeRepository = (): { root: string; base: string; head: string } => {
  const root = mkdtempSync(path.join(tmpdir(), "codehaven-diff-"));
  git(root, ["init", "--initial-branch=main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test"]);
  const base = commit(root, "a.txt", "one\n", "base");
  const head = commit(root, "a.txt", "one\ntwo\n", "head");
  return { root, base, head };
};

test("a snapshot diffs by commit even with no worktree left to read", async () => {
  const repository = makeRepository();
  try {
    const manager = new GitWorktreeManager({ root: repository.root });
    const diff = await manager.diff({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      sessionId: "22222222-2222-4222-8222-222222222222",
      laneId: "33333333-3333-4333-8333-333333333333",
      baseCommit: repository.base,
      headCommit: repository.head,
    });
    assert.deepEqual(diff.changedPaths, ["a.txt"]);
    assert.equal(diff.fileCount, 1);
    assert.equal(diff.insertions, 1);
    assert.equal(diff.deletions, 0);
  } finally {
    rmSync(repository.root, { recursive: true, force: true });
  }
});

test("a commit this machine does not have is missing_object, not a git failure", async () => {
  const repository = makeRepository();
  try {
    const manager = new GitWorktreeManager({ root: repository.root });
    // The fact the incoming-changes surface turns into "this snapshot's commit
    // is not on this machine": a distinct code, so the row can say why apply is
    // unavailable instead of guessing.
    await assert.rejects(
      manager.diff({
        workspaceId: "11111111-1111-4111-8111-111111111111",
        sessionId: "22222222-2222-4222-8222-222222222222",
        laneId: "33333333-3333-4333-8333-333333333333",
        baseCommit: repository.base,
        headCommit: "f".repeat(40),
      }),
      (error: unknown) =>
        error instanceof GitWorktreeError && error.code === "missing_object",
    );
  } finally {
    rmSync(repository.root, { recursive: true, force: true });
  }
});
```

Add `GitWorktreeError` to the import from `../src/commands/worktree.ts`.

- [ ] **Step 2: Run it**

Run: `node --test apps/local-agent-bridge/test/diff.test.ts`
Expected: the first test passes (the present-commit path already works); **the second fails**, with
`git_failed` where it expects `missing_object`. That failure is this task's finding, not a mistake in
the test.

- [ ] **Step 3: Fix the classification, not the test**

`apps/local-agent-bridge/src/commands/git.ts`, in `diffLane`, beside the existing `baseCommit`
check:

```ts
  // A commit target names two objects, and the head is the one a snapshot
  // carries: a published commit is absent from this machine far more often than
  // a base is. `git diff` answers an absent head with the same non-zero exit as
  // an unreadable repository, which would arrive as `git_failed` — the code
  // that means "the repository would not answer" — so the object is checked
  // here, where the absence still has its own name.
  if (input.headCommit !== undefined) {
    const head = await input.runner(["cat-file", "-e", `${input.headCommit}^{commit}`], cwd);
    if (head.code !== 0) throw new GitDiffError("missing_object");
  }
```

`GitWorktreeManager.diff`'s translation (`worktree.ts:343-346`) is a pass-through and needs no
change. If the second test still fails, the fix is wrong — do not weaken the assertion.

- [ ] **Step 4: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/local-agent-bridge/test/diff.test.ts
git add apps/local-agent-bridge/test/diff.test.ts
git commit -m "test(bridge): the commit-to-commit diff a published snapshot needs"
```

---

### Task 3: The client can read, review and record an apply

The extension has no snapshot client at all: `api-client.ts` never mentions a snapshot, so no code
in the product can call the four routes CP6.7 landed.

**Files:**
- Modify: `apps/desktop-extension/src/session/api-client.ts` (interface near `:187-277`, implementation beside `readLaneEvents`)
- Test: `apps/desktop-extension/test/api-client.test.ts`

**Interfaces:**
- Consumes: the routes `GET`/`POST …/snapshots`, `POST …/snapshots/:id/review`,
  `POST …/snapshots/:id/apply` (`apps/api/src/server.ts:3864-3910`).
- Produces:
  ```ts
  readSnapshots(accessToken: string, workspaceId: string, sessionId: string, laneId: string):
    Promise<ApiResult<readonly SnapshotMetadata[]>>;
  reviewSnapshot(accessToken: string, workspaceId: string, sessionId: string, laneId: string,
    snapshotId: string): Promise<ApiResult<SnapshotMetadata>>;
  recordSnapshotApply(accessToken: string, workspaceId: string, sessionId: string,
    sourceLaneId: string, snapshotId: string,
    body: { targetLaneId: string; resultCode: "ok" | "conflicted"; conflictedPaths: readonly string[] }):
    Promise<ApiResult<SnapshotMetadata>>;
  ```

- [ ] **Step 1: Write the failing test**

In `apps/desktop-extension/test/api-client.test.ts`, following the file's existing fake-server
pattern (copy the helper that serves one route and records the request):

```ts
test("a snapshot list is parsed, and its evidence survives the wire", async () => {
  // The three fields the surface needs to tell "applied to my lane" from
  // "applied elsewhere". A client that dropped them would compile and lie.
  const { client, requests } = await withRoute(
    "GET",
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots`,
    {
      status: 200,
      body: {
        snapshots: [
          {
            snapshotId: SNAPSHOT,
            workspaceId: WORKSPACE,
            sessionId: SESSION,
            laneId: LANE,
            baseCommit: BASE_COMMIT,
            commit: SNAPSHOT_COMMIT,
            tree: BASE_COMMIT,
            ref: `refs/cosession/${SESSION}/${LANE}/${SNAPSHOT}`,
            authorId: AUTHOR,
            deviceId: DEVICE,
            idempotencyKey: "idem-1",
            createdAt: "2026-10-31T10:00:00.000Z",
            state: "applied",
            reviewedBy: REVIEWER,
            appliedLaneId: OTHER_LANE,
            appliedResult: "ok",
          },
        ],
      },
    },
  );

  const result = await client.readSnapshots("token", WORKSPACE, SESSION, LANE);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.value[0]?.appliedLaneId, OTHER_LANE);
  assert.equal(result.ok && result.value[0]?.reviewedBy, REVIEWER);
  // The route's own default page size: asking for a number here would be a
  // second clamp that can drift from the server's.
  assert.equal(requests[0]?.url, `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots`);
});

test("review and apply are POSTs whose body is the apply record, not a claim", async () => {
  const { client, requests } = await withRoute(
    "POST",
    `/v1/workspaces/${WORKSPACE}/sessions/${SESSION}/lanes/${LANE}/snapshots/${SNAPSHOT}/review`,
    { status: 200, body: { snapshot: reviewedSnapshot() } },
  );
  const reviewed = await client.reviewSnapshot("token", WORKSPACE, SESSION, LANE, SNAPSHOT);
  assert.equal(reviewed.ok, true);
  assert.equal(requests[0]?.method, "POST");
});
```

Use the file's real fixture names; if `withRoute` does not exist, use whatever the file already uses
to stand up a fake server and copy its shape — **do not invent a second harness**.

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/api-client.test.ts`
Expected: FAIL — `client.readSnapshots is not a function`.

- [ ] **Step 3: Implement the three verbs**

In `api-client.ts`, add to the interface beside `readLaneEvents`, and to the implementation beside
it:

```ts
  const readSnapshots = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
  ): Promise<ApiResult<readonly SnapshotMetadata[]>> => {
    const read = await get(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots`,
    );
    if (!read.ok) {
      return read;
    }
    const parsed = snapshotListResultSchema.safeParse(read.value);
    return parsed.success
      ? { ok: true, value: parsed.data.snapshots }
      : { ok: false, failure: malformed() };
  };

  const reviewSnapshot = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    laneId: string,
    snapshotId: string,
  ): Promise<ApiResult<SnapshotMetadata>> =>
    postSnapshot(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(laneId)}/snapshots/${encodeURIComponent(snapshotId)}/review`,
    );

  const recordSnapshotApply = async (
    accessToken: string,
    workspaceId: string,
    sessionId: string,
    sourceLaneId: string,
    snapshotId: string,
    body: SnapshotApplyRecordPayload,
  ): Promise<ApiResult<SnapshotMetadata>> =>
    postSnapshot(
      accessToken,
      `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}/lanes/${encodeURIComponent(sourceLaneId)}/snapshots/${encodeURIComponent(snapshotId)}/apply`,
      body,
    );
```

with one private helper shared by the two POSTs — the body is optional because `review` takes none:

```ts
  /** A snapshot verb: both answer `{ snapshot }` and both refuse with a reason. */
  const postSnapshot = async (
    accessToken: string,
    route: string,
    body?: unknown,
  ): Promise<ApiResult<SnapshotMetadata>> => {
    const written = await send(accessToken, "POST", route, body);
    if (!written.ok) {
      return written;
    }
    const parsed = snapshotResultSchema.safeParse(written.value);
    return parsed.success
      ? { ok: true, value: parsed.data.snapshot }
      : { ok: false, failure: malformed() };
  };
```

Match the existing file's names for `get`, `send`, `workspacePath` and `malformed` — they are the
helpers already in the file; if the POST helper is named differently, use that name. The URL shape
is the server's: `apps/api/src/server.ts:1288-1291`.

- [ ] **Step 4: Run the test, then the whole app suite**

```bash
node --test apps/desktop-extension/test/api-client.test.ts
node --test "apps/desktop-extension/test/**/*.test.ts"
```

Expected: green except the documented Windows baseline (`bridge-client/client.test.ts`).

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/api-client.ts apps/desktop-extension/test/api-client.test.ts
git add apps/desktop-extension/src/session/api-client.ts apps/desktop-extension/test/api-client.test.ts
git commit -m "feat(extension): the client can read, review and record an apply"
```

---

### Task 4: The pure model

One function, no I/O. It turns the server's rows and this machine's diff answers into rows a surface
can paint, and it is the only place that decides *why* apply is not offered.

**Files:**
- Create: `apps/desktop-extension/src/session/incoming-changes.ts`
- Test: `apps/desktop-extension/test/incoming-changes.test.ts`

**Interfaces:**
- Consumes: `SnapshotMetadata` (Task 1).
- Produces, for Task 5 and for the UI lane:
  ```ts
  export type IncomingChangeVerb = "review" | "apply";
  export interface IncomingChangeCommands { readonly review: string; readonly apply: string }
  export type IncomingChangeDiff =
    | { readonly kind: "computed"; readonly fileCount: number; readonly insertions: number;
        readonly deletions: number; readonly changedPaths: readonly string[] }
    | { readonly kind: "absent"; readonly why: "commit_not_local" | "bridge_unavailable" | "git_failed" };
  export interface IncomingChangeRow {
    readonly id: string; readonly label: string; readonly description: string;
    readonly tooltip: string; readonly iconId: string; readonly warning: boolean;
    readonly verbs: readonly IncomingChangeVerb[]; readonly blocked?: string;
  }
  export interface IncomingChangesPresentation {
    readonly title: string; readonly subtitle: string;
    readonly rows: readonly IncomingChangeRow[];
    readonly empty: string; readonly nextAction: string;
    readonly commands: IncomingChangeCommands;
  }
  export interface IncomingLane { readonly laneId: string; readonly label: string; readonly actorId: string }
  export interface IncomingSnapshot { readonly snapshot: SnapshotMetadata; readonly diff?: IncomingChangeDiff }
  export interface IncomingChangesInput {
    readonly laneId: string; readonly viewerId: string;
    readonly lanes: readonly IncomingLane[]; readonly snapshots: readonly IncomingSnapshot[];
    readonly commands: IncomingChangeCommands;
  }
  export const deriveIncomingChanges: (input: IncomingChangesInput) => IncomingChangesPresentation;
  ```

- [ ] **Step 1: Write the failing test**

Create `apps/desktop-extension/test/incoming-changes.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import type { SnapshotMetadata } from "@codehaven/contracts";
import {
  deriveIncomingChanges,
  type IncomingChangeCommands,
  type IncomingLane,
} from "../src/session/incoming-changes.ts";

const MY_LANE = "11111111-1111-4111-8111-111111111111";
const OTHER_LANE = "22222222-2222-4222-8222-222222222222";
const VIEWER = "33333333-3333-4333-8333-333333333333";
const AUTHOR = "44444444-4444-4444-8444-444444444444";
const COMMANDS: IncomingChangeCommands = {
  review: "codehaven.reviewSnapshot",
  apply: "codehaven.applySnapshot",
};
const LANES: readonly IncomingLane[] = [
  { laneId: MY_LANE, label: "mine", actorId: VIEWER },
  { laneId: OTHER_LANE, label: "theirs", actorId: AUTHOR },
];

const snapshot = (over: Partial<SnapshotMetadata> = {}): SnapshotMetadata =>
  ({
    snapshotId: "55555555-5555-4555-8555-555555555555",
    workspaceId: "66666666-6666-4666-8666-666666666666",
    sessionId: "77777777-7777-4777-8777-777777777777",
    laneId: OTHER_LANE,
    baseCommit: "a".repeat(40),
    commit: "b".repeat(40),
    tree: "c".repeat(40),
    ref: "refs/cosession/x/y/z",
    authorId: AUTHOR,
    deviceId: "88888888-8888-4888-8888-888888888888",
    idempotencyKey: "idem-1",
    createdAt: "2026-10-31T10:00:00.000Z",
    state: "published",
    reviewedBy: null,
    appliedLaneId: null,
    appliedResult: null,
    ...over,
  }) as SnapshotMetadata;

const derive = (snapshots: readonly { snapshot: SnapshotMetadata; diff?: never }[]) =>
  deriveIncomingChanges({
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    snapshots,
    commands: COMMANDS,
  });

test("a snapshot from the person's own lane is not incoming", () => {
  const presentation = derive([{ snapshot: snapshot({ laneId: MY_LANE, authorId: VIEWER }) }]);
  assert.deepEqual(presentation.rows, []);
  // The invariant the surface branches on: a row set and the sentence that
  // explains its absence can never both be present.
  assert.equal(presentation.empty !== "", true);
});

test("a published snapshot offers review, and names the lane it came from", () => {
  const [row] = derive([{ snapshot: snapshot() }]).rows;
  assert.equal(row?.id, "55555555-5555-4555-8555-555555555555");
  assert.deepEqual(row?.verbs, ["review"]);
  assert.equal(row?.label.startsWith("theirs"), true);
  assert.equal(row?.blocked, undefined);
});

test("a snapshot the person wrote is not offered for self-review", () => {
  // The server refuses this with `forbidden`; the row says so before the click
  // rather than after it.
  const [row] = derive([{ snapshot: snapshot({ authorId: VIEWER }) }]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Only another member can review your snapshot.");
});

test("apply is offered only when this machine could compute the diff", () => {
  const [ready] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "computed", fileCount: 2, insertions: 5, deletions: 1, changedPaths: ["a", "b"] },
    },
  ]).rows;
  assert.deepEqual(ready?.verbs, ["apply"]);
  assert.equal(ready?.blocked, undefined);
  assert.equal(ready?.description, "Ready to apply");
});

test("a commit this machine does not have is why apply is not offered", () => {
  // The gate's sentence. A row that offered apply here would be offering a
  // merge of a commit that is not on this disk.
  const [row] = derive([
    {
      snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }),
      diff: { kind: "absent", why: "commit_not_local" },
    },
  ]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(
    row?.blocked,
    "Apply is unavailable: this snapshot's commit is not on this machine.",
  );
  assert.equal(row?.description, "Reviewed — cannot apply here");
});

test("an unasked diff is not a claim that there are no changes", () => {
  const [row] = derive([{ snapshot: snapshot({ state: "reviewed", reviewedBy: AUTHOR }) }]).rows;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Apply is unavailable: this machine could not read the snapshot's changes.");
});

test("applied-to-my-lane and applied-elsewhere are different rows", () => {
  const mine = derive([
    { snapshot: snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" }) },
  ]).rows[0];
  const theirs = derive([
    { snapshot: snapshot({ state: "applied", appliedLaneId: OTHER_LANE, appliedResult: "ok" }) },
  ]).rows[0];
  assert.equal(mine?.description, "Applied to your lane");
  assert.equal(theirs?.description, "Applied to another lane");
  assert.notEqual(mine?.tooltip, theirs?.tooltip);
});

test("a conflict in the person's lane warns and says what to do", () => {
  const [row] = derive([
    { snapshot: snapshot({ state: "conflicted", appliedLaneId: MY_LANE, appliedResult: "conflicted" }) },
  ]).rows;
  assert.equal(row?.warning, true);
  assert.equal(row?.iconId, "warning");
  assert.equal(row?.blocked, "Resolve the conflicted files in your lane; this record stays conflicted.");
});

test("the newest snapshot is first, and the empty sentence is exactly one sentence", () => {
  const rows = derive([
    { snapshot: snapshot({ createdAt: "2026-10-31T09:00:00.000Z" }) },
    { snapshot: snapshot({ snapshotId: "99999999-9999-4999-8999-999999999999", createdAt: "2026-10-31T11:00:00.000Z" }) },
  ]).rows;
  assert.equal(rows[0]?.id, "99999999-9999-4999-8999-999999999999");
  const empty = derive([]);
  assert.equal(empty.empty, "No other lane has published a snapshot in this session.");
  assert.equal(empty.nextAction, "Publish a snapshot from another lane to see it here.");
  assert.deepEqual(empty.commands, COMMANDS);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/incoming-changes.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the model**

Create `apps/desktop-extension/src/session/incoming-changes.ts`. The rules, in one table — every
branch below is one row of it:

| `state` | condition | verbs | `blocked` |
|---|---|---|---|
| `published` | `authorId === viewerId` | — | "Only another member can review your snapshot." |
| `published` | otherwise | `review` | — |
| `reviewed` | diff computed | `apply` | — |
| `reviewed` | diff absent / `commit_not_local` | — | "Apply is unavailable: this snapshot's commit is not on this machine." |
| `reviewed` | diff absent / `bridge_unavailable` | — | "Apply needs the local bridge, which is not running." |
| `reviewed` | diff absent / `git_failed` | — | "Apply is unavailable: the local repository could not be read." |
| `reviewed` | no diff at all | — | "Apply is unavailable: this machine could not read the snapshot's changes." |
| `applied` | `appliedLaneId === laneId` | — | — ("Applied to your lane") |
| `applied` | otherwise | — | — ("Applied to another lane") |
| `conflicted` | `appliedLaneId === laneId` | — | "Resolve the conflicted files in your lane; this record stays conflicted." |
| `conflicted` | otherwise | — | — ("Conflicts in another lane") |
| `merged` | any | — | — (unreachable: no transition writes it) |

Implementation notes that are part of the contract:

- Rows are filtered to `snapshot.laneId !== input.laneId`, sorted newest first by `Date.parse` of
  `createdAt`, tie-broken by `snapshotId` **descending** — the same order the adapter's `list`
  returns, so two lanes' pages interleave the way one lane's page is ordered.
- The lane label comes from `input.lanes`; an unknown lane id falls back to the first 8 characters
  of the id, never to an empty string.
- `warning` is true only for a conflict in the person's own lane — a state they have to act on.
  Every other state is information.
- `icons`: `git-pull-request` for `published`/`reviewed`, `check` for `applied`, `warning` for
  `conflicted`.
- `label` is short enough for a 200 px panel: `` `${laneLabel} · ${fileCount} files` `` when the diff
  is computed (singular "1 file"), `` `${laneLabel} · ${shortId(snapshot.snapshotId)}` `` when it is
  not. The full detail lives in `tooltip`.
- `tooltip` is the row's whole story in one sentence per fact: the state phrase, what changed, the
  reviewer, and — when present — `blocked`.
- `empty` is `"No other lane has published a snapshot in this session."` when there are no rows and
  `""` otherwise. **Test the invariant**: `(rows.length === 0) === (empty !== "")`.
- `nextAction`, in this order: no rows → "Publish a snapshot from another lane to see it here.";
  any row offers `review` → "Review a published snapshot to make it applicable."; any row offers
  `apply` → "Apply a reviewed snapshot to bring its changes into your lane."; any row is a conflict
  in the person's lane → "Resolve the conflicted files in your lane."; otherwise → "Nothing to do:
  every incoming snapshot has already been applied."
- `subtitle`: `"Nothing incoming"` when empty, else `` `${rows.length} from ${laneCount} lanes` ``
  (singular "1 lane").
- `title`: `"Incoming changes"`.
- No `Date`, no `now()`, no I/O: the model is a function of its input, so its tests are exhaustive.

- [ ] **Step 4: Run the test until green**

Run: `node --test apps/desktop-extension/test/incoming-changes.test.ts`
Expected: PASS. Then run the app suite once to be sure nothing else imported a name that changed.

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/incoming-changes.ts apps/desktop-extension/test/incoming-changes.test.ts
git add apps/desktop-extension/src/session/incoming-changes.ts apps/desktop-extension/test/incoming-changes.test.ts
git commit -m "feat(extension): the incoming-changes model, and the sentence that says why apply is not offered"
```

---

### Task 5: The read that feeds the model

One function that does the fan-out: one `GET` per other lane, one `git.diff` per snapshot that could
still be acted on, one presentation. Clients are injected so the test needs no server and the live
test in Task 6 needs no fake.

**Files:**
- Create: `apps/desktop-extension/src/session/incoming-changes-read.ts`
- Test: `apps/desktop-extension/test/incoming-changes-read.test.ts`

**Interfaces:**
- Consumes: `readSnapshots` (Task 3), `deriveIncomingChanges` and its types (Task 4), `gitDiff`
  (`apps/desktop-extension/src/bridge-client/client.ts:453`), `BridgeError`
  (`apps/desktop-extension/src/bridge-client/errors.ts:10`).
- Verified against the tree, not assumed: `BridgeClient` is an **exported interface** at
  `apps/desktop-extension/src/bridge-client/client.ts:74` with `gitDiff(input: GitDiffPayload):
  Promise<GitDiffResult>` at `:80`; `ApiResult<T>` is `{ ok: true; value: T } |
  { ok: false; failure: ApiFailure }` with `ApiFailure = { kind: ApiFailureKind; message: string }`
  and `"unavailable"` among the eight kinds (`api-client.ts:107-125`); `SNAPSHOT_PAGE_LIMIT = 100`
  and the route's default is 50, so `PAGE = 10` is a request below both, not a clamp.
- Produces:
  ```ts
  export interface ReadIncomingChangesInput {
    readonly client: Pick<ApiClient, "readSnapshots">;
    /** Absent when no bridge is running: every diff is then `bridge_unavailable`. */
    readonly bridge: Pick<BridgeClient, "gitDiff"> | undefined;
    readonly accessToken: string;
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly laneId: string;
    readonly viewerId: string;
    readonly lanes: readonly IncomingLane[];
    readonly commands: IncomingChangeCommands;
  }
  export const readIncomingChanges: (
    input: ReadIncomingChangesInput,
  ) => Promise<ApiResult<IncomingChangesPresentation>>;
  ```

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/incoming-changes-read.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { BridgeError } from "../src/bridge-client/errors.ts";
import { readIncomingChanges } from "../src/session/incoming-changes-read.ts";

// Fixtures: MY_LANE, OTHER_LANE, VIEWER, AUTHOR, COMMANDS, LANES, snapshot() —
// copy them from incoming-changes.test.ts so both suites describe one world.

test("every other lane is read, and the person's own lane is not", async () => {
  const asked: string[] = [];
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async (_token, _workspace, _session, laneId) => {
        asked.push(laneId);
        return { ok: true, value: [] };
      },
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.deepEqual(asked, [OTHER_LANE]);
  assert.equal(result.ok, true);
});

test("a reviewed snapshot is diffed by commit, and a missing commit blocks apply", async () => {
  const diffs: { baseCommit: string; headCommit?: string }[] = [];
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: {
      gitDiff: async (input) => {
        diffs.push({ baseCommit: input.baseCommit, headCommit: input.headCommit });
        throw new BridgeError("not_found", "the requested Git object was not found", undefined, {
          gitCode: "git_missing",
        });
      },
    },
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(result.ok, true);
  // A published snapshot has no worktree here, so the only honest diff is
  // commit-to-commit: both commits named, no path.
  assert.deepEqual(diffs, [{ baseCommit: "a".repeat(40), headCommit: "b".repeat(40) }]);
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.deepEqual(row?.verbs, []);
  assert.equal(row?.blocked, "Apply is unavailable: this snapshot's commit is not on this machine.");
});

test("no bridge is said, not guessed", async () => {
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "reviewed", reviewedBy: AUTHOR })],
      }),
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  const row = result.ok ? result.value.rows[0] : undefined;
  assert.equal(row?.blocked, "Apply needs the local bridge, which is not running.");
});

test("an applied snapshot is not diffed: the work already landed", async () => {
  let asked = 0;
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: true,
        value: [snapshot({ state: "applied", appliedLaneId: MY_LANE, appliedResult: "ok" })],
      }),
    },
    bridge: { gitDiff: async () => { asked += 1; throw new BridgeError("internal", "x"); } },
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(asked, 0);
  assert.equal(result.ok, true);
});

test("a lane that cannot be read fails the read instead of painting a partial truth", async () => {
  const result = await readIncomingChanges({
    client: {
      readSnapshots: async () => ({
        ok: false,
        failure: { kind: "unavailable", message: "the control plane did not answer" },
      }),
    },
    bridge: undefined,
    accessToken: "token",
    workspaceId: "w",
    sessionId: "s",
    laneId: MY_LANE,
    viewerId: VIEWER,
    lanes: LANES,
    commands: COMMANDS,
  });
  assert.equal(result.ok, false);
});
```

Match `ApiResult`'s failure shape from `api-client.ts` — copy an existing test's failure literal
rather than guessing `kind`.

- [ ] **Step 2: Run it and watch it fail**

Run: `node --test apps/desktop-extension/test/incoming-changes-read.test.ts`
Expected: FAIL — the module does not exist.

- [ ] **Step 3: Write the read**

```ts
/**
 * One page per lane.
 *
 * The route's default is 50 and its own clamp is `SNAPSHOT_PAGE_LIMIT`; this is
 * a *request*, not a second clamp, and it is small because every row that could
 * still be acted on costs one `git.diff` round trip. ponytail: one page of 10
 * per lane; a session with many lanes and deep histories needs a session-level
 * read, which is a route, not a loop.
 */
const PAGE = 10;
```

The body, in order:

1. `const others = input.lanes.filter((lane) => lane.laneId !== input.laneId)`.
2. `const pages = await Promise.all(others.map((lane) => input.client.readSnapshots(input.accessToken, input.workspaceId, input.sessionId, lane.laneId)))`.
3. **The first failure is the answer** — the same rule `control-plane.ts` uses: a partial read is not
   the truth, and a surface that painted three lanes out of four would read as "nothing from the
   fourth".
4. Flatten into `IncomingSnapshot[]`, calling `diffOf` for `state === "published" || state === "reviewed"`
   only.
5. `deriveIncomingChanges({...})`.

```ts
  const diffOf = async (snapshot: SnapshotMetadata): Promise<IncomingChangeDiff> => {
    if (input.bridge === undefined) {
      return { kind: "absent", why: "bridge_unavailable" };
    }
    try {
      const diff = await input.bridge.gitDiff({
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        laneId: snapshot.laneId,
        baseCommit: snapshot.baseCommit,
        // The commit, not the worktree: a snapshot may have outlived the
        // worktree it was taken from, which is exactly the case this surface is
        // for.
        headCommit: snapshot.commit,
      });
      return {
        kind: "computed",
        fileCount: diff.fileCount,
        insertions: diff.insertions,
        deletions: diff.deletions,
        changedPaths: diff.changedPaths,
      };
    } catch (error) {
      if (!(error instanceof BridgeError)) {
        throw error;
      }
      // `git_missing` is the bridge's own word for "that object is not in this
      // repository" — the fact the row turns into "not on this machine". Any
      // other bridge refusal is a repository this machine could not read, which
      // is a different sentence and must not be reported as the first.
      const gitCode = error.details?.gitCode;
      return { kind: "absent", why: gitCode === "git_missing" ? "commit_not_local" : "git_failed" };
    }
  };
```

- [ ] **Step 4: Run until green**

Run: `node --test apps/desktop-extension/test/incoming-changes-read.test.ts`

- [ ] **Step 5: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/session/incoming-changes-read.ts apps/desktop-extension/test/incoming-changes-read.test.ts
git add apps/desktop-extension/src/session/incoming-changes-read.ts apps/desktop-extension/test/incoming-changes-read.test.ts
git commit -m "feat(extension): the incoming-changes read, with the bridge's own words for why a diff is absent"
```

---

### Task 6: The seam, and the run against a real server

The paint is the UI lane's; the seam it calls is this lane's. Then the whole thing runs once against
a real server and a real database, through the real client.

**Files:**
- Modify: `apps/desktop-extension/src/shell/host.ts:1-14, 86-88`
- Create: `apps/api/test/snapshots-incoming-live.test.ts`
- Modify: `docs/handoffs/2026-10-31-ui-lane.md` §3
- Create: `docs/evidence/2026-10-31-s2-incoming-changes.md`

**Interfaces:**
- Consumes: everything above.
- Produces: `ShellHost.setIncomingChanges?(presentation: IncomingChangesPresentation): void` — the
  seam the UI lane implements.

- [ ] **Step 1: Publish the seam**

`apps/desktop-extension/src/shell/host.ts` — add the import and the re-export beside the other three
presentations, then:

```ts
  /**
   * Paints the incoming-changes view: what other lanes have published, what each
   * one changes, and which of them this machine can apply.
   *
   * Optional while the view is not contributed, and honest about why: a host
   * with no such view has nothing to paint, and the shell must not fail to
   * start because a surface is missing. It becomes a required method in the same
   * change that contributes the view — the UI lane's, per
   * `docs/handoffs/2026-10-31-ui-lane.md` §3.
   */
  setIncomingChanges?(presentation: IncomingChangesPresentation): void;
```

`vscode-host.ts` is **not touched**: it is the UI lane's file, and an optional method keeps it
compiling without an edit.

- [ ] **Step 2: Write the driven run**

Create `apps/api/test/snapshots-incoming-live.test.ts`, modelled on
`apps/api/test/identity-editor-read-live.test.ts` (real `createApiServer` over Postgres ports, real
`createApiClient`, `CODEHAVEN_ALLOW_IDENTITY_HEADERS=1`).

**Copy that file's schema isolation exactly** — `create schema api_snapshot_incoming_<random>` in
`before`, pool `options: -c search_path=<schema>`, `drop schema … cascade` in `after`. `node --test`
runs test *files* concurrently, and a suite that migrates the shared `DATABASE_URL` database while
another suite is reading it is how CI failed once already (`packages/db/test/migrations.test.ts`,
fixed by giving that test its own throwaway database). Do not migrate the shared database.

It must assert, in one test:

```ts
/**
 * S2's gate, driven rather than watched.
 *
 * A real server over a real database, the extension's own client, and the
 * extension's own model: publish from lane A, read from lane B, review, record
 * an apply, read again — and the row that comes back says "applied to your
 * lane", because the evidence column says which lane it landed in.
 *
 * What it does not prove: that a person saw it. There is no contributed view in
 * this branch; the paint is the UI lane's, and this file stops at the
 * presentation the paint consumes.
 */
test("a second lane sees a snapshot, reviews it, applies it, and the row says so", {
  skip: SKIP_REASON,
}, async () => {
  // 1. A publishes. (snapshots.publish, then POST .../snapshots)
  // 2. B reads its own incoming: GET .../lanes/<B>/snapshots is EMPTY — the
  //    snapshot lives under A — so B reads A's page, which is what
  //    readIncomingChanges does.
  // 3. B's model offers `review` and no `apply` (state is `published`).
  // 4. B reviews: POST .../snapshots/<id>/review. The response's `reviewedBy` is B.
  // 5. B reads again; the model now offers `apply` only if a diff is supplied.
  //    Supply the diff the way the read does — through a stub `gitDiff` that
  //    answers for the published commits, because this suite has no repository.
  // 6. B records the apply into its own lane: POST .../apply.
  // 7. B reads again: the row's description is "Applied to your lane", and a
  //    third client reading the same row sees "Applied to another lane".
});
```

The third client is the point: `appliedLaneId` is what makes those two sentences different, and one
client cannot prove it.

- [ ] **Step 3: Run it**

```bash
node --test apps/api/test/snapshots-incoming-live.test.ts
```
Expected: PASS with `DATABASE_URL` set (this machine has the embedded Postgres on `127.0.0.1:55432`);
`skip` without it. **If it skips, say so in the bundle — a skipped gate is not a met gate.**

- [ ] **Step 4: Amend the handoff**

In `docs/handoffs/2026-10-31-ui-lane.md` §3, replace the "not built yet" block with the shape that
landed: the exact `IncomingChangesPresentation` (including `commands`), the fact that
`setIncomingChanges` is **optional** and must be implemented in `vscode-host.ts` by the UI lane, and
that the UI lane wires the paint (`readIncomingChanges` → `setIncomingChanges`) because it owns
`activate.test.ts`. Say plainly that `activate.ts` is unclaimed and that the UI lane may take it.

- [ ] **Step 5: Write the evidence bundle**

`docs/evidence/2026-10-31-s2-incoming-changes.md`: the gate row by row, the commands and their
results, the node version (re-measured — `node --version`, never copied from a report), and a "what
this does not prove" section that must include: no contributed view paints this; the conflict row
does not enumerate paths (the server stores none and no bridge command reads the local journal —
`git.status` answers branch and head only); a resolved conflict cannot be recorded (`recordApply`
requires `state = 'reviewed'`, so `conflicted` is terminal); the read is one page of 10 per lane; a
tooltip names five paths and counts the rest; and nothing was demonstrated to a person.

**The baseline is stated by test name, never by count.** The Windows baseline's failure count is
itself flaky — the same tree produced 37 and 38 failures across runs, one timing-sensitive
process/signal test. The bundle therefore lists the expected failing *names* and asserts that no
other name appears; a number alone would be a claim about one run dressed up as a claim about the
code.

- [ ] **Step 6: Format, run the whole suite, commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/desktop-extension/src/shell/host.ts apps/api/test/snapshots-incoming-live.test.ts docs
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node node_modules/typescript/bin/tsc --build
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
git add -A apps docs
git commit -m "feat: the incoming-changes seam, and one run against a real server"
```

---

## Self-review

**Spec coverage.** Roadmap §S2's four requirements map to: evidence columns → Task 1; the fourth
view's data (list with state, changed files and counts, review verb, apply verb behind a
proven-present commit) → Tasks 3–5; conflicted-paths plus journal state → Task 4's conflict row, and
Task 6's bundle records that the paths are not readable (see "what this does not prove"); "the
surface saying plainly why apply is unavailable" → Task 4's `blocked` sentences, tested, plus the
seam in Task 6. The gate's "unit tests for the pure model and the wire" → Tasks 1, 3, 4, 5; "one
manual run against a real server and a published snapshot showing list, review and apply" → Task 6,
driven rather than watched, and labelled that way.

**Placeholder scan.** Every step names a file and shows the code or the assertion. Two steps tell the
implementer to match an existing helper's name (`get`/`send`/`workspacePath`/`malformed` in Task 3,
`withRoute` in Task 3's test, the fixture names in Tasks 1 and 5) — those are deliberate: the file
already has them, and inventing a second spelling is the failure mode. No TBD, no "add error
handling", no "similar to Task N".

**Type consistency.** `SnapshotMetadata` gains three fields in Task 1 and every later task reads
those exact names (`reviewedBy`, `appliedLaneId`, `appliedResult`). `IncomingChangeDiff`'s `why`
values are the three Task 5 produces (`commit_not_local`, `bridge_unavailable`, `git_failed`) plus
the absent case Task 4 handles separately. `IncomingChangeCommands` is defined once, in Task 4, and
Task 5's input carries it unchanged. `readSnapshots`'s return type in Task 3 is what Task 5's
`Pick<ApiClient, "readSnapshots">` consumes.

**One deliberate gap, named rather than hidden.** `activate.ts` is not wired in this slice. The
paint is the UI lane's, and `activate.test.ts` is theirs; wiring a paint whose host method is
optional would add HTTP calls to every existing activation test for a surface nobody can see yet.
The seam, the functions and their tests land here; the paint lands there. This is recorded in the
handoff (Task 6, Step 4) and in the bundle (Task 6, Step 5) rather than implied.
