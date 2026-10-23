# SDD ledger — plan: docs/superpowers/plans/2026-10-22-shared-memory-fabric-pure-domain.md

Resumed 2026-10-23. Tasks 0-3 were already complete in the working tree before this session
(272 focused tests green: contracts + memory-core).

## Pre-flight scan (remaining tasks 4, 5, 6)

| Pair | Produces | Consumes | Finding |
|---|---|---|---|
| T4 ↔ memory-core | T4 consumes `FreshnessResult`, `FreshnessState`, `MemoryPolicy` from `@codehaven/memory-core` | memory-core has no `src/index.ts`; `package.json` exports only `.` → `./src/index.ts` | **Conflict** — T4 cannot import. Plan defers the barrel to T6. |
| T4 ↔ T5 | T4 creates `packages/context-core/src/*` | T5 creates `packages/memory-core/src/{import-mempalace,export}.ts` | No file overlap; parallel-safe. |
| T5 ↔ memory-core barrel | T5 imports siblings by relative path inside its own package | barrel | No conflict — intra-package relative imports (`./replay.ts`) avoid the barrel. |
| T4 ↔ contracts | `MemoryManifestEntry`, `ExcludedContextEntry`, `ContextManifest`, `IndexHit` | `packages/contracts/src/{memory,schemas}.ts` | Clean — all four exist and are exported from the barrel. |
| T6 ↔ T4/T5 | T6 extends `memory-core/src/index.ts`, creates `context-core/src/index.ts`, `docs/architecture/*.md` | T4 + T5 modules | Clean, ordered after wave A. |
| T6 ↔ repo | T6 runs the full check set incl. `pnpm build` | `memory-core/dist/` already exists from a prior build | Clean — rebuild overwrites. |
| T4 internal | test names vs required behaviour | — | Clean. |
| T5 internal | test names vs required behaviour | — | Clean. |
| T6 internal | docs claims vs code | — | Clean. |

### Rulings

- **Ruling: pull the `packages/memory-core/src/index.ts` barrel forward.** The plan owns that file
  in Task 6, but Task 4 cannot compile without it. Created at orchestration time exporting the seven
  modules that exist now; Task 6 extends it with `import-mempalace` and `export` re-exports.
  Cost if wrong: a duplicate export list to reconcile in Task 6 — trivial.
- **Ruling: no commits.** The plan's Global Constraints forbid committing implementation changes
  without explicit user authorization. Implementers leave work in the working tree; review packages
  are built from full file contents plus `git status` over task-owned paths rather than commit
  ranges. Cost if wrong: history is less granular; the diff is still fully inspectable.
- **Ruling: work on `main`, not a worktree.** The whole fabric wave already lives uncommitted on
  `main` alongside the Safe Parallel Change slice; a worktree would split one working tree into two
  and strand the existing uncommitted work. Cost if wrong: the slice stays mixed with the other
  in-flight work until someone commits.

## Progress

- Task 1, 2, 3: complete before this session (pre-existing working tree, 272 focused tests green).
- Pre-flight: created `packages/memory-core/src/index.ts` (7 modules), fixed its export ordering
  (`biome check --write`), `tsc --build packages/memory-core` clean.
- Task 4: complete (no commits — worked tree; review clean after fix round 1/5, 5 findings all
  addressed). Created `packages/context-core/src/{memory-context,manifest,context-preview,session-start}.ts`
  and the two test files. 31 tests.
- Task 5: complete (no commits; review clean after fix round 1/5, 7 findings all addressed).
  Created `packages/memory-core/src/{import-mempalace,export}.ts` and the two test files; added
  `validFrom`/`validTo` to `memoryProposalSchema` and routed three temporal refinements through one
  helper. 74 tests in package.
- Task 4: minor (deferred): `buildContextManifest` clips `entries` to 500 but `approxBytes` still
  sums every hit, so the byte total describes a different set than the emitted entries.
- Task 4: minor (deferred): the new `sameIdentity` guard has coverage only for `workspace_shared`;
  the `session_shared` and `agent_private` branches ship untested. Final review should triage.
- Task 5: minor (deferred): the content-derived refId canonical string omits `confidence` and the
  temporal window, so two triples differing only in those share one `idempotencyKey`.
- Task 5: minor (deferred): `non_code_entity` is decided before `credential_shaped`, so a
  non-code-shaped secret reports the less specific reason (nothing is emitted).
- Task 5: parked — `validFrom`/`validTo` reach the proposal but not `memory-events.ts`; the event
  payload spec has no temporal fields in this wave and Task 7 owns the durable record.
  Ruling: out of scope for the pure-domain wave; the claim's `validFrom` is set from
  `event.occurredAt` in `replay.ts` today.
- Task 4: Ruling: my earlier "render `userPrompt` in the session section" ambiguity note was
  overturned in fix round 1 — the brief pins `renderMemoryPrompt` without it and caller text could
  forge a section heading. `userPrompt` is a ranking input only. Cost if wrong: the agent does not
  see the user's prompt inside the memory package, which the provider delivers natively anyway.

