### Task 2: The commit-to-commit diff runs

`git.diff` accepts `headCommit` — the shape a published snapshot needs, because a snapshot outlives
the worktree it was taken from. **Nothing calls it and nothing tests it.** S2 depends on it: the
"what it changes" column of every incoming row is that path.

**Files:**
- Test: `apps/local-agent-bridge/test/diff.test.ts` (**create**)

**Interfaces:**
- Consumes: `GitWorktreeManager.diff` (`apps/local-agent-bridge/src/commands/worktree.ts:305`).
- Produces: nothing new — this task only proves the existing path works, so Task 5 may call it.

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
Expected: if the constructor signature differs from `new GitWorktreeManager({ root })`, read
`apps/local-agent-bridge/src/commands/worktree.ts` and match it — the file already has tests
constructing it, so copy that call. The assertions themselves should pass unchanged: this task
proves an existing path, it does not change one.

- [ ] **Step 3: If the second test fails with a different code**

Read `diffLane` (`apps/local-agent-bridge/src/commands/git.ts:187-220`). It throws
`GitDiffError("missing_object")` when `git cat-file -e` fails, and `GitWorktreeManager.diff`
translates it (`worktree.ts:343-346`). If the translation maps to something else, **fix the
translation**, not the test — Task 5's whole "apply is unavailable" sentence depends on this code
being distinct from `git_failed`.

- [ ] **Step 4: Format and commit**

```bash
node node_modules/@biomejs/biome/bin/biome format --write apps/local-agent-bridge/test/diff.test.ts
git add apps/local-agent-bridge/test/diff.test.ts
git commit -m "test(bridge): the commit-to-commit diff a published snapshot needs"
```

---

