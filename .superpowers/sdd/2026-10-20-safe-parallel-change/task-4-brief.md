### Task 4: Prove the two-lane Safe Parallel Change scenario

**Files:**
- Modify: `tests/integration/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `tests/integration/coordination/two-lane.test.ts`

**Interfaces:**
- Consumes: Task 1 contracts, Task 2 engine, Task 3 presentation model.
- Produces: deterministic integration evidence for the approved Alex/Priya scenario.

Add two OpenCode-shaped fake clients in the test file or a test-local helper.
They publish intents, request claims, perform only actions authorized by the
engine, record handoffs, wait on overlaps, and simulate a disrupted connection.
Use fixed UUID fixtures for Alex, Priya, replacement agent, human reviewer,
workspace, session, and lanes.

The test must execute this sequence:

1. Alex claims the shared contract seam while Priya claims the extension model,
   fixtures, and an independent check resource.
2. Priya requests the shared contract seam and receives `waiting`, then keeps
   the independent resources active.
3. Alex publishes bounded handoff decisions/check results and releases the
   claim; Priya receives the release/wakeup event and records review acceptance.
4. Alex claims a dependency/config and Git-operation resource, then the test
   injects interruption. The engine pauses the claims and produces an
   incomplete checkpoint/overlay/recovery instruction.
5. The replacement lane inspects the checkpoint, runs a deterministic check,
   transfers the paused claim, and the human fixture accepts the checkpoint.
6. Replay from an earlier sequence and duplicate delivery reproduce the same
   final state without two owners or leaked private context.

Do not create commits, branches, worktrees, remote refs, or real processes in
this integration test. The test proves coordination only; source movement is
explicitly deferred to CP6.

- [ ] **Step 1: Add the integration dependency and write the scenario test**

The test should initially fail because the collaboration-domain package is not
yet resolvable from the integration workspace.

- [ ] **Step 2: Run the focused integration test to verify failure**

Run: `node --test tests/integration/coordination/two-lane.test.ts`

Expected: FAIL before wiring the package dependency/implementation.

- [ ] **Step 3: Wire the workspace dependency and complete the fake-client flow**

Add `@codehaven/collaboration-domain: workspace:*` to the integration package,
add the project reference through Task 2’s root `tsconfig.json` change, and
refresh only the workspace lockfile metadata with `pnpm install --lockfile-only`.
Use only typed engine calls and presentation functions. Assert final state,
event sequences, waiting/wakeup behavior, checkpoint decision, and privacy.

`tests/integration` needs no tsconfig of its own: the root `tsconfig.test.json`
already includes `tests/**/*.ts`, and both `@codehaven/contracts` and
`@codehaven/collaboration-domain` resolve to TypeScript sources, so no build
step precedes the test.

- [ ] **Step 4: Run the focused integration test**

Run: `node --test tests/integration/coordination/two-lane.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/integration/package.json pnpm-lock.yaml tests/integration/coordination/two-lane.test.ts
git commit -m "test: prove safe parallel change scenario"
```

## Verification and parallel execution

After all task reviews are clean, run the independent repository checks in
parallel where the environment allows, then reconcile the combined results:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

The implementation workflow remains subagent-driven and sequential for shared
workspace safety: one fresh implementer per task, task reviewer, fix/re-review
loop, then a whole-branch reviewer. Parallelism is used for independent
read-only review/verification work and for the final independent check commands;
conflicting implementation agents are not dispatched concurrently.

## Exit criteria

- The contracts package validates the complete coordination wire shape and
  rejects unknown versions/fields and private-context fields.
- The domain engine never grants two conflicting active owners, enforces
  intent-before-claim, wakes waiters on release, replays ordered events, and
  preserves paused incomplete checkpoints.
- The audit record shows the original agent, the replacement agent, and the
  human each recording a checkpoint decision.
- The extension model renders active/waiting/paused/handoff states and produces
  a bounded recovery prompt plus non-committing overlay data.
- The deterministic two-lane integration test passes for Alex/Priya, release,
  review acceptance, interruption, transfer, human acceptance, replay, and
  duplicate delivery.
- No API/database/realtime/Git source movement/real OpenCode infrastructure was
  added to this slice.
- All existing repository checks pass.
