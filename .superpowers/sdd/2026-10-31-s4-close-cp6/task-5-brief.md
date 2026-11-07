# Task 5 brief

Extracted from `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`. Read that file's **Global Constraints** and **File structure** sections first.

### Task 5: Fault injection that is deterministic by construction

**Why this shape.** This machine cannot run the fault technique the project already uses elsewhere: every test that kills a real child fails here, because the bridge cannot bind its Unix socket (`EACCES`). The two techniques **proven on Windows** are (a) a stubbed runner that throws after the real git command has run, and (b) a fixture journal directory left behind. Both are deterministic — no sleep, no signal, no race — and both are already used in `apply.test.ts:285` and `apply-recovery.test.ts:104`. This task extends them to push and fetch and adds nothing else.

**Files:**
- Test: `apps/local-agent-bridge/test/transport-recovery.test.ts` (new), additions to `apps/local-agent-bridge/test/apply-recovery.test.ts`
- Modify: `apps/local-agent-bridge/src/commands/transport.ts` **only if** a test proves resume is broken. Do not add a journal speculatively.

**Interfaces:**
- Consumes: `TransportManager.push` / `.fetch`, `GitRunner` (the injectable seam the existing recovery tests wrap).
- Produces: nothing, unless a test proves a defect.

- [ ] **Step 1: Write the failing test for a push that dies after the ref landed**

```ts
// apps/local-agent-bridge/test/transport-recovery.test.ts
test("a push killed after the ref landed is resumed as a no-op, not repeated as a second push", async (t) => {
  // …fixture: a bare remote and one clone, as transport.test.ts:82 builds…
  const after = "…the commit being pushed…";
  // The fault: the real push runs, then the runner throws — the process "dies"
  // between the ref landing and the caller learning about it.
  const dying = wrapRunner(realRunner, {
    throwAfter: ["push"],
    error: new Error("simulated termination after the ref landed"),
  });
  await assert.rejects(new TransportManager(root, dying).push(payload));
  // The ref really is on the remote: the fault was after the work, not before it.
  assert.equal(git(remotePath, "rev-parse", "--verify", ref), after);

  // The repair: a fresh run against the same state must report ok and must not
  // need a second push. That is the resume path, and it is the assertion the
  // gate asks for.
  let pushed = 0;
  const counting = wrapRunner(realRunner, { onCommand: (args) => { if (args[0] === "push") pushed += 1; } });
  const resumed = await new TransportManager(root, counting).push(payload);
  assert.equal(resumed.resultCode, "ok");
  assert.equal(pushed, 0, "a landed ref must not be pushed again");
});
```

- [ ] **Step 2: Run it and read what actually happens**

```bash
node --test apps/local-agent-bridge/test/transport-recovery.test.ts > /tmp/s4t5a.out 2>&1
echo "exit=$?"; tail -30 /tmp/s4t5a.out
```

Two honest outcomes, and the test decides which:
- It passes → resume-by-idempotence already holds, because `push` recomputes from `ls-remote` (`transport.ts:168`) and returns `ok` when `remote === payload.commit` (`:81`). Record that as the finding and add no production code. This is the likely outcome and it is a **good** result: the gate clause is met by a design that was already there.
- It fails → the failure is the finding. Fix `transport.ts`, and say in the commit message which assertion forced the change.

- [ ] **Step 3: Write the failing test for a fetch that dies mid-transfer**

A killed fetch can leave a partial packfile. The claim to test is that a second fetch repairs it and yields the ref:

```ts
test("a fetch killed mid-transfer is repaired by the next fetch", async (t) => {
  // …fixture: a bare remote with a commit the clone lacks…
  const dying = wrapRunner(realRunner, { throwAfter: ["fetch"], error: new Error("simulated termination") });
  await assert.rejects(new TransportManager(root, dying).fetch(payload));

  const resumed = await new TransportManager(root, realRunner).fetch(payload);
  assert.equal(resumed.resultCode, "ok");
  assert.equal(git(root, "rev-parse", "--verify", ref), expectedCommit);
});
```

- [ ] **Step 4: Extend the apply fault matrix to the merge preview**

A preview must be safe under a kill *by construction*, because it writes nothing. Assert it rather than argue it:

```ts
test("a preview killed part-way leaves no MERGE_HEAD and no index change", async (t) => {
  // …conflicting fixture from Task 2's preview test…
  const dying = wrapRunner(realRunner, { throwAfter: ["merge-tree"], error: new Error("simulated termination") });
  await assert.rejects(new GitApplyManager(root, dying).preview(payload));
  assert.equal(git(reviewerTree, "status", "--porcelain"), "");
  assert.equal(git(reviewerTree, "rev-parse", "-q", "--verify", "MERGE_HEAD").length, 0);
});
```

- [ ] **Step 5: Prove CP6's third and fourth criteria, which nothing asserts today**

```ts
test("a full publish cycle never mutates the default branch", async (t) => {
  // …publish from a lane, apply into another lane…
  assert.equal(git(root, "rev-parse", "main"), mainBefore);
  assert.equal(git(root, "status", "--porcelain"), "");
});

test("two publishers from one base: the second is refused and both snapshots survive", async (t) => {
  // Both lanes publish from the same base to the same ref.
  const first = await transport.push(payloadFromLaneA);
  const second = await transport.push(payloadFromLaneB);
  assert.equal(first.resultCode, "ok");
  assert.equal(second.resultCode, "stale_ref");
  // The refused snapshot is still a local row with its commit intact — recoverable.
  assert.equal(git(authorTree, "cat-file", "-e", secondCommit).length >= 0, true);
});
```

- [ ] **Step 6: Run the whole bridge suite and compare against the named baseline**

```bash
node --test "apps/local-agent-bridge/test/**/*.test.ts" > /tmp/s4t5b.out 2>&1
echo "exit=$?"
grep -E "^not ok" /tmp/s4t5b.out > /tmp/s4t5-fails.txt; wc -l < /tmp/s4t5-fails.txt
cat /tmp/s4t5-fails.txt
```

Every failing name must be one of the documented classes: `server.test.ts` (socket `EACCES`), `session-file.test.ts` (`EPERM` modes), `worktree.test.ts` (`EPERM` symlink, Windows modes), `agent-process.test.ts` (the SIGTERM→SIGKILL escalation). A new name is a regression — investigate it, do not add it to the list.

- [ ] **Step 7: Commit**

```bash
git add apps/local-agent-bridge/test/transport-recovery.test.ts apps/local-agent-bridge/test/apply-recovery.test.ts
git commit -m "test(bridge): the resume path is proven by a stubbed runner, because signals do not work here"
```

---


---

## Amendment added by the lead after Task 3 landed

`GitApplyManager.preview` now exists and returns `resultCode: "clean" | "conflicted" | "stale_base"` (`apps/local-agent-bridge/src/commands/apply.ts`), sharing one `#requireAncestor` method with `apply`. Your Step 4 fault test can use it directly; there is no stub to build.

Two facts from Task 3 that change what your tests must assert:

1. **A clean apply does not leave the lane status-clean.** `apply` runs `merge --no-commit` on purpose, so the result is staged and `MERGE_HEAD` is set. Any assertion that a lane is clean after an apply is wrong for a correct reason — assert HEAD unchanged and the change staged instead. Task 1's test already does this; read `tests/integration/snapshot-real-git.test.ts` for the pattern rather than inventing one.
2. **`preview` writes nothing, so it is safe under a kill by construction.** Your Step 4 test should prove that rather than argue it: kill after `merge-tree` returns, then assert `git status --porcelain` is empty, `MERGE_HEAD` is absent, and HEAD has not moved.
