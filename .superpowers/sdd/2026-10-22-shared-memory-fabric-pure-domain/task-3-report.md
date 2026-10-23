# Task 3 report — Anchor freshness resolution

## Files created (the only two files I touched)

- `packages/memory-core/src/freshness.ts` — the resolver: `FreshnessState`,
  `FreshnessReason`, `FreshnessResult`, `LocalWorkspaceState`, `AnchorResolver`,
  `createAnchorResolver`.
- `packages/memory-core/test/freshness.test.ts` — 16 tests, one per name in the brief's
  TDD list.

No other file was created, modified, read-for-fix, staged, committed, or pushed. No
`packages/memory-core/src/index.ts` was created (the controller owns that barrel).
No `pnpm install`, no `tsc --build`, no `pnpm typecheck`.

## Commands and results

TDD order was followed:

1. **Step 1** — wrote `packages/memory-core/test/freshness.test.ts` first.
2. **Step 2** — `node --test packages/memory-core/test/freshness.test.ts`
   → **FAIL as expected**: `ERR_MODULE_NOT_FOUND` for
   `file:///…/packages/memory-core/src/freshness.ts` (1 test file failed, 0 passed).
3. **Step 3** — wrote `packages/memory-core/src/freshness.ts`.
4. **Step 4** — `node --test packages/memory-core/test/freshness.test.ts`
   → **PASS: tests 16, pass 16, fail 0, cancelled 0, skipped 0, todo 0.**
5. **Step 5** — `pnpm exec biome check --formatter-enabled=false packages/memory-core`
   and `pnpm exec biome format packages/memory-core`.

Final state of the brief's Step 5 commands, run against the whole package
(6 files, now including the concurrent agent's `claims.test.ts` and `policy.test.ts`):

- `pnpm exec biome check --formatter-enabled=false packages/memory-core` →
  **1 error, in `packages/memory-core/test/claims.test.ts`** (`assist/source/organizeImports`,
  import name sort). That is the other agent's file; I did not touch it.
  Scoped to my two files: `pnpm exec biome check --formatter-enabled=false
  packages/memory-core/src/freshness.ts packages/memory-core/test/freshness.test.ts`
  → **0 errors, 0 warnings**.
- `pnpm exec biome format packages/memory-core` → the only formatting difference is in the
  other agent's `claims.test.ts`. My two files: **0 differences**.

Re-run after the last edit: `node --test packages/memory-core/test/freshness.test.ts`
→ **tests 16 / pass 16 / fail 0**.

### Type verification (without racing the parallel build)

Because `pnpm typecheck` / `tsc --build` were ruled out, I type-checked my two files in
isolation with a read-only, non-emitting invocation:

```
pnpm exec tsc --noEmit --ignoreConfig --target es2023 --lib es2023 --module nodenext \
  --moduleResolution nodenext --moduleDetection force --strict --noUncheckedIndexedAccess \
  --exactOptionalPropertyTypes --verbatimModuleSyntax --erasableSyntaxOnly \
  --allowImportingTsExtensions --skipLibCheck \
  packages/memory-core/src/freshness.ts packages/memory-core/test/freshness.test.ts
```

→ **no output (clean)**. This writes nothing, so it cannot race the other agent's build.
It reproduced the repo's `tsconfig.base.json` flags. One real type error was caught this way
and fixed: the branded id types (`WorkspaceId`, `UserId`, `SessionId`) needed explicit casts
in the test fixtures.

## Where I had to interpret the brief

1. **`changed_path_overlap` scope.** The brief states it under the *file* anchor bullet
   ("When the path is listed in `changedPaths` and the hash cannot be compared, the state is at
   least `possibly_stale` with reason `changed_path_overlap`"). A symbol anchor also carries a
   path, so I applied the same rule to symbol anchors: path in `changedPaths` **and** path
   absent from `fileHashes` → `possibly_stale` with `changed_path_overlap` added.
2. **Combination of reasons for a missing-but-changed path.** The brief says a missing path is
   `unresolvable` (`file_missing`) *and* that a changed path with no comparable hash is "at
   least `possibly_stale`" (`changed_path_overlap`). I emit both codes and let the state rank
   decide: `unresolvable` (1) < `possibly_stale` (2), so the final state is `possibly_stale`
   with `reasons: ["file_missing", "changed_path_overlap"]`. The test
   "a changed path without a comparable hash is possibly stale" locks this in.
3. **`changed_path_overlap` only when the hash cannot be compared.** When a comparable hash
   exists and differs, the concrete code wins (`file_hash_changed` / `symbol_changed`) and no
   overlap code is added — the brief's condition is explicitly "the hash cannot be compared".
4. **The symbol anchor's single `contentHash` is compared against two different workspace
   hashes.** The contract gives a symbol anchor exactly one hash field, so both comparisons
   use it: against `fileHashes[path]` (to decide "the file moved" → `possibly_stale`) and
   against `symbolHashes["{path}#{symbol}"]` (to decide `stale`/`fresh`). This is the literal
   reading of the brief's "the file hash differs" / "the symbol hash differs".
5. **Test anchors are always `unresolvable`.** `LocalWorkspaceState` carries no test-result
   index, so the resolver can never know a latest result code; the brief's "without a known
   latest result code" therefore holds for every test anchor, with reason `index_unavailable`.
6. **`observedCommit` is always present** and always equals `workspace.headCommit` — including
   for the no-anchor item. The field is optional in the interface, but "the observed commit"
   is always observable.
7. **`checkedAt` is one timestamp per `resolve()` call**, taken from the injected
   `now` provider (default `() => new Date().toISOString()`), so all anchors of one item share
   one check time.
8. **Reason codes accumulate across all anchors** (deduplicated, first-seen order), while the
   *state* is the worst across anchors. A stale file plus a missing symbol yields the stale
   state and both reason codes.
9. **Fresh anchors contribute no reason code** (empty `reasons`); only the empty-anchor case
   contributes `no_anchors`.
10. **"Deleted" vs "unhashed" is not distinguishable** in `LocalWorkspaceState`: a path absent
    from `fileHashes` is always reported as `file_missing`, whether it was deleted or simply
    never indexed.
11. **`resolveMany` returns a new array** in input order, one result per item, with no
    deduplication and no filtering.

## Concerns

- **The `unresolvable` vs `possibly_stale` ordering is load-bearing.** With the brief's
  downgrade rank (`fresh` < `unresolvable` < `possibly_stale` < `stale`), a missing path that
  is also listed in `changedPaths` ends at `possibly_stale`, not `unresolvable`. If the intent
  was for a missing file to stay `unresolvable` regardless of `changedPaths`, the rank or the
  rule needs a tweak — but the brief's wording ("at least `possibly_stale`") supports what I
  implemented.
- **The symbol anchor's hash semantics are ambiguous in the contract.** A symbol anchor
  carries one `contentHash`; I use it for both the file-level and symbol-level comparisons. If
  a real producer writes the *symbol* hash into that field (rather than a hash that also
  tracks the file), then any edit elsewhere in the file will report `possibly_stale`
  (`file_hash_changed`) instead of `symbol_changed`. That is the conservative direction and
  matches the brief's "because the symbol's own state is unknown", but a producer that wants
  symbol-level precision may need a separate file hash field in the anchor contract.
- **A stale result does not say which file drifted.** The result carries only ids, codes, the
  time, and the observed commit — no path, no symbol name, no hash. That is what the brief
  requires, but it means a caller holding many results cannot attribute a stale verdict to a
  path without re-reading the item's anchors.
- **Package-wide Biome currently fails on `packages/memory-core/test/claims.test.ts`** (import
  sort), which belongs to the concurrent agent. My two files are clean; I deliberately left
  their file alone.
- **Full-project typecheck was not run** per instructions; my files were verified with an
  isolated, non-emitting `tsc` invocation using the repo's strict flags.
