### Task 3: Anchor freshness resolution

**Files:**
- Create: `packages/memory-core/src/freshness.ts`
- Create: `packages/memory-core/test/freshness.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryItem`, `MemoryAnchor`, `MemoryId`.
- Produces (from `@codehaven/memory-core`):

```ts
export type FreshnessState = "fresh" | "possibly_stale" | "stale" | "unresolvable";
export type FreshnessReason =
  | "file_hash_changed" | "file_missing" | "symbol_changed" | "symbol_missing"
  | "commit_mismatch" | "changed_path_overlap" | "index_unavailable" | "no_anchors";
export interface FreshnessResult {
  memoryId: MemoryId;
  state: FreshnessState;
  reasons: readonly FreshnessReason[];
  checkedAt: string;
  observedCommit?: string;
}
export interface LocalWorkspaceState {
  headCommit: string;
  baseCommit?: string;
  fileHashes: ReadonlyMap<string, string>;
  symbolHashes?: ReadonlyMap<string, string>;
  changedPaths: readonly string[];
}
export interface AnchorResolver {
  resolve(item: MemoryItem, workspace: LocalWorkspaceState): FreshnessResult;
  resolveMany(items: readonly MemoryItem[], workspace: LocalWorkspaceState): readonly FreshnessResult[];
}
export const createAnchorResolver = (options?: { now?: () => string }): AnchorResolver;
```

**Required behavior:**

- A `file` anchor: the path is absent from `fileHashes` → `unresolvable` with reason
  `file_missing`; the hash differs → `stale` with reason `file_hash_changed`; the hash matches →
  `fresh`. When the path is listed in `changedPaths` and the hash cannot be compared, the state is at
  least `possibly_stale` with reason `changed_path_overlap`. A path that is both missing from the
  index and listed in `changedPaths` resolves to `possibly_stale` and reports both
  `file_missing` and `changed_path_overlap` — the file may have moved or been deleted, and either
  way the memory is not current.
- A `symbol` anchor: a symbol anchor carries a single `contentHash`, which is compared against the
  file hash first and against the symbol hash when the file hash matches. The file is missing →
  `unresolvable` (`file_missing`); the file hash differs → `possibly_stale` (`file_hash_changed`)
  because the symbol's own state is unknown; the file hash matches and `symbolHashes` has no entry
  for `"{path}#{symbol}"` → `unresolvable` (`symbol_missing`); the symbol hash differs → `stale`
  (`symbol_changed`); it matches → `fresh`.
- A `commit` anchor: equal to `headCommit` → `fresh`; equal to `baseCommit` but not `headCommit` →
  `possibly_stale` (`commit_mismatch`); otherwise → `stale` (`commit_mismatch`).
- A `test` anchor: without a known latest result code → `unresolvable` (`index_unavailable`).
  The resolver does not run tests.
- A `session` anchor → `fresh`.
- An item with no anchors → `fresh` with reason `no_anchors`.
- The worst state across all anchors wins: `stale` beats `possibly_stale` beats `unresolvable` beats
  `fresh` for the *downgrade* direction — a single stale anchor makes the item stale, and any
  non-fresh anchor makes the item non-fresh.
- The result carries only ids, machine reason codes, the check time, and the observed commit. It
  never carries file contents, excerpts, or symbols beyond the anchor's own symbol name.
- `resolveMany` returns one result per item, in the input order.
- The resolver never mutates shared canonical state: it has no write path at all.

**TDD steps:**

- [ ] **Step 1: Write the failing freshness tests in `packages/memory-core/test/freshness.test.ts`**

```ts
test("an item with no anchors is fresh");
test("a matching file anchor is fresh");
test("a changed file hash is stale");
test("a deleted file is unresolvable");
test("a changed symbol hash is stale");
test("a missing symbol is unresolvable");
test("a changed file makes a symbol anchor possibly stale");
test("a matching commit anchor is fresh");
test("a commit behind head is possibly stale");
test("a commit that is neither head nor base is stale");
test("a test anchor without a known result is unresolvable");
test("a session anchor is fresh");
test("a changed path without a comparable hash is possibly stale");
test("the worst anchor state decides the item state");
test("a result carries no source contents");
test("resolveMany returns one result per item in order");
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test packages/memory-core/test/freshness.test.ts`
Expected: FAIL — `../src/freshness.ts` does not exist.

- [ ] **Step 3: Implement `packages/memory-core/src/freshness.ts`**

Use a fixed `now` provider defaulting to `() => new Date().toISOString()`. Rank the states with
`fresh` < `unresolvable` < `possibly_stale` < `stale` for the downgrade direction and take the
maximum.

- [ ] **Step 4: Run the test**

Run: `node --test packages/memory-core/test/freshness.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

