# Task 1 brief — the snapshot path runs on real git

Extracted from `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`. Read that file's **Global Constraints** and **File structure** sections before starting; they are not repeated here.

### Task 1: The snapshot path runs on real git

**Why first.** S2's gate ran publish → review → apply against a real server, but with a **stub bridge** (`stubBridge` in `apps/api/test/snapshots-incoming-live.test.ts:376-389`). So the model and the wire are proven and the *git* is not. Every later task in this plan changes what git does, so the stub has to go before they can be trusted.

**Files:**
- Create: `tests/integration/snapshot-real-git.test.ts`
- Read (do not modify): `apps/local-agent-bridge/src/commands/apply.ts`, `apps/local-agent-bridge/src/commands/worktree.ts`, `apps/api/test/snapshots-incoming-live.test.ts`

**Interfaces:**
- Consumes: `GitWorktreeManager.create`, `GitApplyManager.apply`, `GitSnapshotManager.create` — all in-process, all real git.
- Produces: nothing. This task adds a test and no production code. If it fails, the failure is a bug in existing code, and fixing it is part of this task.

- [ ] **Step 1: Read CP6's exit gate and copy it into the test's doc comment**

Open `references and planning/development-roadmap-and-checkpoints.md` at lines 883-889. It says:

```
### CP6 exit gate
- [ ] One tested Git host completes publish → event → fetch → review → clean apply.
- [ ] Conflicts show both versions and common base and never silently discard either side.
- [ ] Dirty default branches are never mutated automatically.
- [ ] Two publishers from the same base are detected by CAS/lease or explicit stale-base behavior; both snapshots remain recoverable.
- [ ] App termination and network/provider failures have a deterministic resume or repair path.
```

Write those five lines verbatim into the new test file's doc comment, then state which of them this file proves and which it cannot. It cannot prove the `fetch` leg: a lane is a **git worktree of the workspace root** (`resolveLaneWorktree` in `apps/local-agent-bridge/src/commands/worktree.ts:138-156` resolves `root/.codehaven/worktrees/<session>/<lane>`), so every lane shares one object store and a published commit is already present in the target lane before any fetch. The two-machine topology that would make `fetch` load-bearing does not exist in the product yet; it arrives with S3b. Say that in the comment, because a reader who sees "publish → review → apply" will otherwise assume the crossing was proven.

- [ ] **Step 2: Write the failing test**

```ts
// tests/integration/snapshot-real-git.test.ts
process.env.CODEHAVEN_ALLOW_IDENTITY_HEADERS = "1";

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { Pool } from "pg";
import { GitApplyManager } from "../../apps/local-agent-bridge/src/commands/apply.ts";
import { GitSnapshotManager } from "../../apps/local-agent-bridge/src/commands/snapshot.ts";
import { GitWorktreeManager } from "../../apps/local-agent-bridge/src/commands/worktree.ts";

const DATABASE_URL = process.env.DATABASE_URL;
const SKIP_REASON = "DATABASE_URL is not set; no Postgres is available here";

/** One real repository, one real session, two real lane worktrees. */
interface Fixture {
  readonly root: string;
  readonly sessionId: string;
  readonly authorLane: string;
  readonly reviewerLane: string;
}

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

const seedRepository = async (): Promise<Fixture> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "codehaven-s4-"));
  git(root, "init", "-q", "-b", "main", ".");
  git(root, "config", "user.email", "s4@example.test");
  git(root, "config", "user.name", "S4");
  await writeFile(path.join(root, "shared.txt"), "one\ntwo\nthree\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");

  const sessionId = randomUUID();
  const authorLane = randomUUID();
  const reviewerLane = randomUUID();
  const worktrees = new GitWorktreeManager(root);
  await worktrees.create({ workspaceId: randomUUID(), sessionId, laneId: authorLane, baseCommit: git(root, "rev-parse", "HEAD") } as never);
  await worktrees.create({ workspaceId: randomUUID(), sessionId, laneId: reviewerLane, baseCommit: git(root, "rev-parse", "HEAD") } as never);
  return { root, sessionId, authorLane, reviewerLane };
};

test("a real merge lands a published snapshot in the reviewer's lane", async (t) => {
  if (DATABASE_URL === undefined) {
    t.skip(SKIP_REASON);
    return;
  }
  const fixture = await seedRepository();
  t.after(async () => {
    await rm(fixture.root, { recursive: true, force: true });
  });

  // 1. The author commits a change in their lane worktree.
  const authorTree = path.join(fixture.root, ".codehaven", "worktrees", fixture.sessionId, fixture.authorLane);
  await writeFile(path.join(authorTree, "feature.txt"), "published by the author\n");
  git(authorTree, "add", ".");
  git(authorTree, "commit", "-qm", "author: add feature");
  const snapshotCommit = git(authorTree, "rev-parse", "HEAD");

  // 2. The reviewer's lane is clean and does not have the file yet.
  const reviewerTree = path.join(fixture.root, ".codehaven", "worktrees", fixture.sessionId, fixture.reviewerLane);
  assert.equal(git(reviewerTree, "status", "--porcelain"), "");

  // 3. A real merge, through the real manager, with no stub in the way.
  const applier = new GitApplyManager(fixture.root);
  const result = await applier.apply({
    workspaceId: randomUUID(),
    sessionId: fixture.sessionId,
    sourceLaneId: fixture.authorLane,
    targetLaneId: fixture.reviewerLane,
    baseCommit: git(fixture.root, "rev-parse", "HEAD~1"),
    snapshotCommit,
  } as never);

  assert.equal(result.resultCode, "ok");
  assert.deepEqual(result.conflictedPaths, []);
  // The file is on disk in the reviewer's lane — the merge really happened.
  assert.equal(git(reviewerTree, "status", "--porcelain"), "");
  assert.match(
    await import("node:fs/promises").then((fs) => fs.readFile(path.join(reviewerTree, "feature.txt"), "utf8")),
    /published by the author/,
  );
});
```

- [ ] **Step 3: Run it and read the failure**

Run:
```bash
cd /c/Users/Stanley/Downloads/Project-CodeHaven
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test tests/integration/snapshot-real-git.test.ts > /tmp/s4t1.out 2>&1
echo "exit=$?"
tail -40 /tmp/s4t1.out
```

**The `as never` casts in the sample above are placeholders and must not survive into the commit.** They are there because this plan does not know the managers' real payload shapes — `GitWorktreeManager.create`, `GitApplyManager.apply` and `GitSnapshotManager.create` each take a typed input whose fields you must read in Step 1. Replace every `as never` with the real object literal, and if a field is not obvious, read the interface. A `as never` that reaches `main` compiles and silently disables the check that would have caught a wrong field name — it is strictly worse than a type error, because a type error is a question and this is a shrug. `biome check` will not flag it and neither will `tsc`.

Expected: the test compiles and runs, and fails for a **real** reason — most likely a constructor or payload mismatch. Fix the test to the real signatures; **do not** change production code to fit the test unless the production code is wrong. If the merge itself fails (`dirty_target`, `not_found`, `recovery_required`), that is the finding: record it and fix the cause.

- [ ] **Step 4: Add the conflict case**

The gate's second criterion is "Conflicts show both versions and common base and never silently discard either side". Add a second test that makes both lanes edit the same line, applies, and asserts:

```ts
assert.equal(result.resultCode, "conflicted");
assert.deepEqual(result.conflictedPaths, ["shared.txt"]);
// Both sides survive, with markers, and nothing was committed.
const merged = await readFile(path.join(reviewerTree, "shared.txt"), "utf8");
assert.match(merged, /<<<<<<< /);
assert.match(merged, /theirs|incoming/);
assert.match(merged, /=======/);
assert.match(merged, />>>>>>> /);
assert.equal(git(reviewerTree, "rev-parse", "HEAD"), beforeHead);
```

The last assertion is the one that matters: a conflicted apply must not have committed anything, so the target lane's HEAD is unchanged.

- [ ] **Step 5: Run both tests until they pass**

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test tests/integration/snapshot-real-git.test.ts > /tmp/s4t1.out 2>&1
echo "exit=$?"; grep -E "^# (tests|pass|fail|skipped)" /tmp/s4t1.out
```

Expected: `2 pass, 0 fail, 0 skipped`.

- [ ] **Step 6: Typecheck both configurations**

```bash
node node_modules/typescript/bin/tsc --build --force > /tmp/tsc1.out 2>&1; echo "build exit=$?"; cat /tmp/tsc1.out
node node_modules/typescript/bin/tsc -p tsconfig.test.json > /tmp/tsc2.out 2>&1; echo "test exit=$?"; cat /tmp/tsc2.out
```

Expected: both `exit=0`, both silent. A new file under `tests/` is covered by `tsconfig.test.json`; if it is not, add it to that file's `include` and say so in the commit message.

- [ ] **Step 7: Commit**

```bash
git add tests/integration/snapshot-real-git.test.ts
git commit -m "test(integration): the snapshot path runs on real git, not a stub bridge"
```

---

