# Task 2 — Build the replayable coordination engine

Read the full approved requirements in `docs/superpowers/plans/2026-10-20-safe-parallel-change.md`, especially Task 2 and the Global Constraints, before editing.

Implement only Task 2:

- Create `packages/collaboration-domain/package.json` and `tsconfig.json`.
- Create `packages/collaboration-domain/src/resource-overlap.ts`, `src/engine.ts`, and `src/index.ts`.
- Modify root `tsconfig.json` to reference the new composite package.
- Create `packages/collaboration-domain/test/resource-overlap.test.ts` and `test/engine.test.ts`.

Consume the Task 1 contracts from `@codehaven/contracts`. Use a pure in-process
engine with injected `workspaceId`, `sessionId`, `now()`, and `nextId()`.
Implement `createCoordinationEngine(options)` and the exact CoordinationEngine
methods and result types described in the plan. Keep operation outcomes typed
and deterministic; do not add API/database/realtime, Git source movement, real
processes, or bridge coupling.

Follow TDD: write overlap/engine tests first, run them red if shell is
available, then implement the minimal overlap rules and state transitions.
Cover file/file, file/directory, directory/child, unrelated paths, shared
reads, write conflicts, exact-key non-path resources, intent-before-claim,
parallel independent claims, FIFO wakeup after release, ordered replay,
duplicate/out-of-order commands, pause/checkpoint, acceptance evidence,
replacement transfer, and private payload boundaries.

If shell execution is unavailable, use read/apply_patch and report the exact
verification blocker. Do not dispatch subagents, do not touch `vscode/`, and
do not commit. Return status, changed files, tests attempted/results, and
concerns.
