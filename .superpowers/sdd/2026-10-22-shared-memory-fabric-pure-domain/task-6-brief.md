### Task 6: Integration, documentation, and full verification

**Files:**
- Create: `packages/memory-core/src/index.ts`
- Create: `packages/context-core/src/index.ts`
- Create: `docs/architecture/shared-memory-fabric.md`
- Create: `docs/architecture/agent-memory-prompt.md`
- Create: `docs/architecture/memory-threat-model.md`

**Interfaces:**
- Consumes: every module from Tasks 1–5.
- Produces: the two package barrels and the three architecture documents.

**Required behavior:**

- `packages/memory-core/src/index.ts` re-exports the types and values of `ids.ts`, `policy.ts`,
  `claims.ts`, `conflicts.ts`, `replay.ts`, `graph-projector.ts`, `freshness.ts`,
  `import-mempalace.ts`, and `export.ts`, using the export style of
  `packages/collaboration-domain/src/index.ts` (a named `export { ... }` block per module).
- `packages/context-core/src/index.ts` re-exports the types and values of `memory-context.ts`,
  `manifest.ts`, `context-preview.ts`, and `session-start.ts`.
- `docs/architecture/shared-memory-fabric.md` describes the implemented contracts, the projection
  model, the freshness rules, the conflict model, and the deferred tasks with their blocking
  checkpoints. It describes what the code does, not what the code was planned to do.
- `docs/architecture/agent-memory-prompt.md` carries the rendered prompt template verbatim, its
  version, the six sections, and the capability rules for `memoryContext` and
  `structuredMemoryProposals`.
- `docs/architecture/memory-threat-model.md` covers the threats the fabric design lists, each with
  the control that implements it in this wave and the test that proves the control.

**TDD steps:**

- [ ] **Step 1: Write the two barrels**

Export every public type and value from the nine memory-core modules and the four context-core
modules.

- [ ] **Step 2: Verify the barrels resolve**

Run: `node --test packages/memory-core/test/*.test.ts packages/context-core/test/*.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the three architecture documents**

Keep each document under 200 lines. Each names the file and test that implements each claim.

- [ ] **Step 4: Run the full repository check set**

Run:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
```

Expected: every command exits 0. `pnpm typecheck` compiles the two new project references and the
test program; `pnpm test` picks up the new package test files through its
`packages/*/test/**/*.test.ts` glob.

- [ ] **Step 5: Confirm the working tree holds the change and nothing was committed**

Run: `git status --short`
Expected: the new and modified files are listed as untracked or modified, and `git log --oneline -1`
still shows the pre-existing HEAD commit. Nothing is staged and nothing is committed.

---

## Self-review

**Spec coverage.** Fabric §4–§5 (scopes, lifecycle, kinds, actors, item, claim, entities,
relations, sources, anchors) → Task 1. Fabric §5.4 relation vocabulary → Task 1 and Task 2. Fabric
§6.1–§6.2 (event types, envelope, sequencing) → Task 1. Fabric §6.4 (conflict sets) → Task 2. Fabric
§6.5 (idempotency, replay, gaps, rollback) → Task 2. Fabric §7.1–§7.3 (session-start sequence,
canonical sections, prompt template) → Task 4. Fabric §7.4 (capability fields) → Task 1. Fabric
§8.1 (freshness resolver) → Task 3. Fabric §9.1–§9.2 (projection tables and rules) → Task 2
(in-memory form; the SQLite tables land with the CP4 vault). Fabric §10 (MemPalace import/export) →
Task 5. Fabric §11 Tasks 5–9 and §13's API/database and synchronization rows → deferred, listed in
the scope table with their blocking checkpoints. Fabric §14 AC-003 and AC-007 → Task 2 (projection
and replay are what make them pass once Task 7 exists). AC-001 → Task 4 (the package and the
capability fields). AC-002 → Task 4. AC-004 → Task 1 (agent actors cannot approve) and Task 2.
AC-005 → Task 2. AC-006 → Task 3 and Task 4. AC-008 → Task 1 (secret pattern, strict objects).
AC-009 → Task 2. AC-010 → Task 5.

**Step scan.** Every step names one action with a checkable result. Test steps give the test name
and the assertion. Code steps give the exact signature, file, and pinned values; bodies appear only
for the algorithms the signature and tests do not determine (the deterministic id formatting, the
ranking comparator chain, and the prompt prose, which is pinned by the required rules list).

**Type consistency.** `MemoryActorRef`, `MemoryItem`, `MemoryClaim`, `MemoryScope`, `MemoryKind`,
`MemoryStatus`, `MemoryEntityKind`, `MemoryRelation`, `MemoryId`, `MemoryClaimId`,
`MemoryEntityId`, `ConflictSetId` are all produced by Task 1 and consumed unchanged by Tasks 2–5.
`FreshnessResult` is produced by Task 3 and consumed by Task 4. `MemorySnapshot` is produced by Task
2 and consumed by Task 5. `MemoryManifestEntry` and `ExcludedContextEntry` are produced by Task 1
and consumed by Task 4. `RankedMemoryEntry` is produced by `memory-context.ts` and consumed by
`manifest.ts` and `context-preview.ts` in the same package.

**Review Focus.** Each of the five lines is pinned to a test in the task that owns the code:
credential in a statement → Task 1 (`an item rejects a statement carrying a credential`); escaping
anchor path → Task 1 (`an item rejects a traversing anchor path`); two agents approving at once →
Task 2 (`competing active claims produce one conflict set`) and Task 1 (`an approved memory event
rejects an agent actor`); an anchored file the user edited → Task 3 (`a changed file hash is stale`)
and Task 4 (`stale memory is excluded with reason stale`); an oversized prompt → Task 4 (`the byte
cap excludes the lowest ranked entry with reason over_budget`).

**Proportion.** The plan is roughly a third the length of the design document it implements, and it
adds no code beyond the interfaces, the required rules, and the pinned test names.
