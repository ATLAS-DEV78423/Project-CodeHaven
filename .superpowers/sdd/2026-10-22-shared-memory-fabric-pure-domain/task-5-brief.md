### Task 5: MemPalace import and export

**Files:**
- Create: `packages/memory-core/src/import-mempalace.ts`
- Create: `packages/memory-core/src/export.ts`
- Create: `packages/memory-core/test/import-mempalace.test.ts`
- Create: `packages/memory-core/test/export.test.ts`

**Interfaces:**
- Consumes: from `@codehaven/contracts` — `MemoryProposal`, `MemoryScope`, `MemoryItem`,
  `MemoryClaim`, `MemoryId`. From `@codehaven/memory-core` — `MemorySnapshot`, `MemoryEntity`.
- Produces (from `@codehaven/memory-core`):

```ts
// src/import-mempalace.ts
export interface MemPalaceEntity { id: string; name: string; type?: string }
export interface MemPalaceTriple {
  subject: string;
  predicate: string;
  object: string;
  confidence?: number;
  validFrom?: string;
  validTo?: string;
  source?: string;
}
export interface MemPalaceDrawer { id: string; triples: readonly MemPalaceTriple[] }
export interface MemPalaceImportExclusion { refId: string; reason: string }
export interface MemPalaceImportResult {
  proposals: readonly MemoryProposal[];
  excluded: readonly MemPalaceImportExclusion[];
}
export const importMemPalace = (
  input: { entities?: readonly MemPalaceEntity[]; triples: readonly MemPalaceTriple[]; drawers?: readonly MemPalaceDrawer[] },
  options?: { scope?: MemoryScope; now?: () => string },
): MemPalaceImportResult;

// src/export.ts
export interface MemoryExport {
  schemaVersion: 1;
  exportedAt: string;
  workspaceId?: string;
  items: readonly MemoryItem[];
  claims: readonly MemoryClaim[];
  entities: readonly MemoryEntity[];
  excluded: readonly { memoryId: string; reason: string }[];
}
export const exportApprovedMemory = (
  snapshot: MemorySnapshot,
  options?: { now?: () => string; workspaceId?: string },
): MemoryExport;
```

**Required behavior:**

- `importMemPalace` accepts entities, triples, and drawers. Drawer triples are read first, then the
  top-level triples.
- Every imported triple becomes one `MemoryProposal` with `scope` defaulting to `"agent_private"`
  (override with `options.scope`), `kind` `"fact"`, a statement of the form
  `{subject} {predicate} {object}` bounded to 2000 characters, one claim whose subject is an entity
  reference of the subject's kind and whose predicate and object come from the triple, a
  `confidence` defaulting to 0.5, and one source reference of kind `"mempalace_import"` whose
  `refId` is the original drawer or entity id and whose `capturedAt` is the import time.
- The original source id, the confidence, and the temporal window are preserved: a triple with
  `validFrom` / `validTo` produces a proposal whose `validFrom` / `validTo` match, and a triple
  whose `validTo` is not after its `validFrom` is excluded with reason `"invalid_temporal_range"`.
- A triple whose predicate is outside the relation vocabulary is excluded with reason
  `"unsupported_predicate"`.
- A triple whose subject or object is not a bounded lowercase code is excluded with reason
  `"non_code_entity"`.
- A triple whose confidence is outside 0–1 is excluded with reason `"invalid_confidence"`.
- The import never produces a workspace-shared proposal unless the caller explicitly asks for that
  scope, and it never marks anything approved.
- `exportApprovedMemory` exports only items whose status is `"approved"` or `"refreshed"`, the
  claims belonging to those items, and the entities those claims mention. Items that are proposed,
  rejected, archived, superseded, stale, or possibly stale are listed in `excluded` with their
  status as the reason. The export carries no private transcript, credential, environment value, or
  unapproved source: it contains only the typed memory records.
- The export is deterministic: the same snapshot always yields the same JSON, with the items, claims,
  and entities sorted by id.

**TDD steps:**

- [ ] **Step 1: Write the failing import tests in `packages/memory-core/test/import-mempalace.test.ts`**

```ts
test("a triple becomes a private proposal with preserved provenance");
test("drawer triples are imported before top-level triples");
test("the default import scope is agent private");
test("an unsupported predicate is excluded");
test("a non-code entity is excluded");
test("an invalid temporal range is excluded");
test("an invalid confidence is excluded");
test("the import never approves anything");
test("the import never produces a workspace scope by default");
```

- [ ] **Step 2: Write the failing export tests in `packages/memory-core/test/export.test.ts`**

```ts
test("only approved and refreshed items are exported");
test("a proposed item is exported as excluded with its status");
test("the export carries the claims of the exported items");
test("the export lists the entities the exported claims mention");
test("the export is deterministic for the same snapshot");
test("the export carries no private transcript or credential");
```

- [ ] **Step 3: Run the tests and verify they fail**

Run: `node --test packages/memory-core/test/import-mempalace.test.ts packages/memory-core/test/export.test.ts`
Expected: FAIL — the modules do not exist.

- [ ] **Step 4: Implement `packages/memory-core/src/import-mempalace.ts`**

Map each triple onto a proposal. The entity kind is taken from the matching `MemPalaceEntity.type`
when present, otherwise `"memory"`. The entity name must match
`/^[a-z0-9][a-z0-9._:-]*$/` and be at most 256 characters.

- [ ] **Step 5: Implement `packages/memory-core/src/export.ts`**

Filter the snapshot, sort by id, and build the exclusion list from the status of every item that did
not make the export.

- [ ] **Step 6: Run the tests**

Run: `node --test packages/memory-core/test/import-mempalace.test.ts packages/memory-core/test/export.test.ts`
Expected: PASS.

- [ ] **Step 7: Verify formatting and lint**

Run: `pnpm exec biome check --formatter-enabled=false packages/memory-core && pnpm exec biome format packages/memory-core`
Expected: no diagnostics.

---

