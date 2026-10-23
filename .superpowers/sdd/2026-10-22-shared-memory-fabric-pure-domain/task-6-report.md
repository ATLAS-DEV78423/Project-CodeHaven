# Task 6 report — integration, documentation, full verification

## What I implemented

1. **`packages/memory-core/src/index.ts` (modified)** — added two export blocks, in the existing
   one-block-per-module style, Biome-sorted by module specifier:
   - `./export.ts`: `exportApprovedMemory`, `type MemoryExport`
   - `./import-mempalace.ts`: `importMemPalace`, `type MemPalaceDrawer`, `MemPalaceEntity`,
     `MemPalaceImportExclusion`, `MemPalaceImportExclusionReason`, `MemPalaceImportOptions`,
     `MemPalaceImportResult`, `MemPalaceTriple`

   Existing blocks untouched. `hasInvalidTemporalRange` stays internal to contracts (it is not
   exported from `memory.ts`).

2. **`packages/context-core/src/index.ts` (created)** — the pinned public surface only:
   - `memory-context.ts`: `MEMORY_PROMPT_VERSION`, `MEMORY_PROMPT_MAX_ITEMS`,
     `MEMORY_PROMPT_MAX_BYTES`, `type MemoryContextPolicy`, `type RecoveryInstruction`,
     `type MemoryContextOptions`, `type RankedMemoryEntry`, `rankMemory`, `selectMemoryForContext`,
     `renderMemoryPrompt`
   - `manifest.ts`: `buildMemoryManifest`, `buildContextManifest`
   - `context-preview.ts`: `type ContextPreviewEntry`, `type ContextPreview`, `buildContextPreview`,
     `applyPreviewRemovals`
   - `session-start.ts`: `type AgentStartMemoryPackage`, `buildAgentStartMemoryPackage`

   Deliberately not exported: `MEMORY_PROMPT_SECTIONS`, `ManifestAnchor`, `manifestAnchors`,
   `approxMemoryBytes`, `sourceKindOf`.

   **No name discrepancies** — every pinned name exists and is exported with the pinned spelling. I
   read all four modules before writing the barrel.

3. **Docs** (all under 200 lines; every behavioural claim cites its file and test):
   - `docs/architecture/shared-memory-fabric.md` (160 lines) — contracts table, projection and
     rejection model, freshness table, conflict model, determinism guarantees, deferred-work table
     with blocking checkpoints.
   - `docs/architecture/agent-memory-prompt.md` (131 lines) — `memory-operating-v1`, the six
     sections rendered verbatim from `MEMORY_PROMPT_SECTIONS`, manifest/session line formats, budget
     and ranking rules, capability rules, fallback envelope.
   - `docs/architecture/memory-threat-model.md` (158 lines) — the ten threats, each with the
     in-wave control and proving test, or an explicit "no control in this wave, owned by T7/T8".

4. **Barrel resolution check** (`node -e "import('./packages/.../src/index.ts')"`) — both barrels
   load and expose the expected names (14 values from memory-core, 10 from context-core).
   `node --test packages/memory-core/test/*.test.ts packages/context-core/test/*.test.ts` → 105
   tests, 105 pass.

## Full check set

| Command | Exit | Tail |
|---|---|---|
| `pnpm lint` | 0 | `Checked 106 files in 47ms. No fixes applied.` |
| `pnpm format:check` | **1** | see below — `packages/memory-core/src/conflicts.ts` would be reformatted |
| `pnpm typecheck` | 0 | `tsc --build && tsc -p tsconfig.test.json` (no diagnostics) |
| `pnpm test` | 0 | `tests 515 / pass 514 / fail 0 / skipped 1` |
| `pnpm test:integration` | 0 | `tests 27 / pass 27 / fail 0` |
| `pnpm test:e2e` | 0 | `node --test "tests/e2e/**/*.test.ts"` → `tests 0`, no `tests/e2e/` directory exists |
| `pnpm build` | 0 | `tsc --build` (no diagnostics) |

`pnpm format:check` output (the only failure):

```
$ biome format .
packages/memory-core/src/conflicts.ts format ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  × Formatter would have printed the following content:

    17 17 │   const UNSCOPED_OPENED_AT = "1970-01-01T00:00:00.000Z";
    18 18 │
    19    │ -
    20 19 │   type CompetingGroup = {

Checked 106 files in 19ms. No fixes applied.
Found 1 error.
```

This is a double blank line at `packages/memory-core/src/conflicts.ts:19`, introduced by Task 2, not
by this task. Per the task constraints I did not edit that file (only the barrel is in scope for
`memory-core`). The fix is deleting one blank line; the controller should apply it. `pnpm build` and
`pnpm typecheck` still write `dist/`, which is git-ignored.

## Code-vs-plan disagreements found while writing the docs

Documented the code, as instructed. Three real differences:

1. **`refresh` does not stale the predecessor item.** Plan Task 2: "the refreshed predecessor's item
   status becomes `"stale"`". Code (`packages/memory-core/src/replay.ts:249-251`) only calls
   `setClaimStatus(supersedesMemoryId, "stale")`; the predecessor's `MemoryItem.status` is left
   unchanged. The test pins only the claim status (`replay.test.ts`, "a refreshed event creates a
   successor item and stales its predecessor"). Consequence: a refreshed predecessor whose item is
   still `approved` and whose anchors are still fresh passes `exclusionFor`
   (`memory-context.ts:229-253`), which reads item status and freshness, never claim status. It can
   therefore appear in the prompt alongside its successor.
2. **Conflict sets can carry placeholder values.** Plan Task 2: "The workspace id and the open time
   are required inputs — a conflict set never carries a placeholder workspace or a sentinel
   timestamp." Code (`conflicts.ts:16-17, 51-57`) makes both optional and falls back to
   `00000000-0000-0000-0000-000000000000` and `1970-01-01T00:00:00.000Z`. `replay.ts:292` always
   passes a workspace, so the projection path does not hit the sentinels, but `detectConflicts`
   called without options does.
3. **First event sequence.** Plan Task 2 allows the first event of a stream to carry sequence `0` or
   `1`. Code initializes `lastEventSequence` to `0` and requires exactly `lastEventSequence + 1`
   (`replay.ts:385-393`), so sequence `0` is rejected as `out_of_order`.

Minor, not disagreements: `rankMemory`'s `freshness` parameter is accepted but unused (documented in
its JSDoc as parity — freshness gates inclusion, not ranking), and `renderMemoryPrompt`'s
`instructions` parameter is likewise accepted and unused (the manifest is what renders).
`approxMemoryBytes` is a character count, documented in code and in the docs.

Additional structural note: nothing in the projection opens a conflict set automatically on
`memory.approved`; `detectConflicts` is a pure helper and `applyConflict` only runs on a
`memory.conflict_opened` / `conflict_resolved` event. The plan says those events "update the conflict
set", which the code does, but a caller that never emits `conflict_opened` gets no conflict set.

## Files changed

Created:
- `packages/context-core/src/index.ts`
- `docs/architecture/shared-memory-fabric.md`
- `docs/architecture/agent-memory-prompt.md`
- `docs/architecture/memory-threat-model.md`
- `.superpowers/sdd/2026-10-22-shared-memory-fabric-pure-domain/task-6-report.md`

Modified:
- `packages/memory-core/src/index.ts`

Nothing staged, nothing committed: `git diff --cached` is empty and `git log --oneline -1` is still
`3d098973 docs: point AGENTS.md at the current checkpoint and the session handoff`.

## Self-review findings

- Re-read both barrels after `biome check --write`; Biome kept the one-block-per-module form and
  sorted the `export.ts` block into place.
- Every test name cited in the docs was taken from the actual test files (grep of `test("…")`) and
  checked to exist; no invented test names.
- The threat model claims no control that does not exist: threat 7 is "no control in this wave", and
  threats 2, 3, 6, and 9 each state their residual or deferred owner explicitly.
- The prompt doc was compared line by line against `MEMORY_PROMPT_SECTIONS`; the only edits are
  `<placeholder>` substitutions for the dynamic manifest/session lines, which are then specified with
  the exact `formatManifestLine` template.
- Freshness table was derived from the switch in `freshness.ts`, not from the design text.

## Concerns

1. `pnpm format:check` exits 1 on a pre-existing double blank line in
   `packages/memory-core/src/conflicts.ts:19` (Task 2 file, outside my allowed edit set). One line
   deletion fixes it.
2. The three code-vs-plan disagreements above — in particular #1, where a refreshed predecessor can
   still reach an agent prompt — are behavioural, not documentation, gaps and need a follow-up
   decision from the controller.
3. `pnpm test:e2e` exits 0 with 0 tests because `tests/e2e/` does not exist. It is a green pipeline
   step with no coverage behind it.
4. The workspace `git status` also lists unrelated in-flight work (Safe Parallel Change slice,
   `ralph/`, roadmap edits) and pnpm's `node_modules/.pnpm-task-run-state-v1` churn; none of it is
   mine.
