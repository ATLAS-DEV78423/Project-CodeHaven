# Task 5 report — MemPalace import and export

## What I implemented

**`packages/memory-core/src/import-mempalace.ts`**

- `importMemPalace(input, options)` maps every MemPalace triple onto one `MemoryProposal`:
  `schemaVersion: 1`, `scope` defaulting to `"agent_private"`, `kind: "fact"`,
  statement `{subject} {predicate} {object}`, one claim whose subject is an entity ref (kind from the
  matching `MemPalaceEntity.type`, `"memory"` when absent/unknown) and whose predicate and object
  come from the triple, `confidence` defaulting to `0.5`, and one `mempalace_import` source ref
  (`refId` = drawer id or `triple.source`, `capturedAt` = import time).
- Drawer triples are collected first, then top-level triples, so the output order matches the source.
- Rejections (first failure wins, in this order): `non_code_entity` (`memoryCodeSchema` fails for
  subject or object), `unsupported_predicate` (`memoryRelationSchema` fails), `invalid_confidence`
  (not in 0–1), `invalid_temporal_range` (unparseable timestamp, or `validTo` not strictly after
  `validFrom`), `workspace_id_required` (caller asks for `workspace_shared` or `session_shared`, which
  the import has no workspace id to satisfy).
- Deterministic `idempotencyKey`: `mempalace:` + `deriveDeterministicId("triple|refId|s|p|o")`, so a
  re-import of the same source produces the same keys regardless of position (46 chars, within 1–128).
- Source ref ids are sanitized through a bounds/secret check; an unusable id becomes
  `mempalace:<derivedId>` so every returned proposal can still parse.
- Reuses `memoryCodeSchema`, `memoryRelationSchema`, `memoryEntityKindSchema`,
  `MEMORY_SECRET_PATTERN`, and `deriveDeterministicId`; no new helpers beyond the coercion above.

**`packages/memory-core/src/export.ts`**

- `exportApprovedMemory(snapshot, options)` keeps items whose status is `approved` or `refreshed`,
  the claims belonging to those items, and the snapshot entities those claims mention (subject entity,
  plus object entity — `resource` for a bare code object, mirroring `project-graph`'s
  `BARE_OBJECT_KIND`). Every other item lands in `excluded` with its status string as the reason.
- Items, claims, entities (and exclusions, for whole-JSON determinism) are sorted by id ascending, so
  the same snapshot always yields the same JSON. Output is only the typed records: no transcript,
  credential, environment value, or unapproved source.

## What I tested

`packages/memory-core/test/import-mempalace.test.ts` — the nine briefed test names verbatim; every
test that expects proposals also asserts each one round-trips through `memoryProposalSchema.parse`.

`packages/memory-core/test/export.test.ts` — the six briefed test names verbatim; fixtures are built
through `projectGraph` so entities are real projection output, and the last test parses every exported
item/claim through the contracts schemas (strict objects) and regexes the serialized export for
transcript/credential shapes.

## TDD evidence

**RED** — `node --test packages/memory-core/test/import-mempalace.test.ts packages/memory-core/test/export.test.ts`

```
✖ packages/memory-core/test/export.test.ts (101.61879ms)
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/packages/memory-core/src/import-mempalace.ts'
...
✖ packages/memory-core/test/import-mempalace.test.ts (95.99741ms)
ℹ tests 2
ℹ pass 0
ℹ fail 2
```

(Also `Cannot find module .../src/export.ts`. Failing for the right reason: the modules did not exist.)

**GREEN** — same command:

```
✔ only approved and refreshed items are exported
✔ a proposed item is exported as excluded with its status
✔ the export carries the claims of the exported items
✔ the export lists the entities the exported claims mention
✔ the export is deterministic for the same snapshot
✔ the export carries no private transcript or credential
✔ a triple becomes a private proposal with preserved provenance
✔ drawer triples are imported before top-level triples
✔ the default import scope is agent private
✔ an unsupported predicate is excluded
✔ a non-code entity is excluded
✔ an invalid temporal range is excluded
✔ an invalid confidence is excluded
✔ the import never approves anything
✔ the import never produces a workspace scope by default
ℹ tests 15  ℹ pass 15  ℹ fail 0
```

**Full suites** — `node --test packages/memory-core/test/*.test.ts packages/contracts/test/*.test.ts`:
`tests 287, pass 287, fail 0` (all pre-existing memory-core tests included).

**Typecheck** — `pnpm exec tsc -p packages/memory-core/tsconfig.json --noEmit`: no output (clean).

**Lint/format** — `biome check --formatter-enabled=false` and `biome format` on my four files: no
diagnostics. Repo-wide `biome format packages/memory-core` still reports two pre-existing issues in
files I am not allowed to touch: `src/index.ts` (organizeImports ordering) and `src/conflicts.ts`
(stray blank line). Neither is mine; Task 6 owns the barrel and this wave's other files were green
before I started.

## Files changed

Created (only these four, nothing staged, nothing committed):

- `packages/memory-core/src/import-mempalace.ts`
- `packages/memory-core/src/export.ts`
- `packages/memory-core/test/import-mempalace.test.ts`
- `packages/memory-core/test/export.test.ts`

`packages/memory-core/src/index.ts` untouched (Task 6 extends the barrel). `git log -1` is still
`3d098973`; `git status --short packages/memory-core` shows only `?? packages/memory-core/`
(the package is untracked as a whole in this in-flight wave).

## Self-review findings

- Removed an initial proposal sort by `idempotencyKey`: it would have broken the required
  "drawer triples first" ordering. Import order now follows the source; the idempotency key carries
  the re-import dedupe instead.
- Confidence `NaN`/`Infinity` fall through the range comparison and are excluded as
  `invalid_confidence`; there is no coercion path.
- Every proposal path that reaches `push` has already passed both code checks, so the statement is
  bounded well under 2000 chars (256 + predicate + 256) and needs no truncation.
- `export.ts` re-derives entity ids instead of re-scanning names, so a bare-string object is matched
  as a `resource` entity exactly as the projector creates it; the duplicated `"resource"` literal is
  commented.
- No dependency added; only `@codehaven/contracts`, `node:crypto` (via `./ids.ts`), and sibling
  relative imports.

## Concerns

1. **Temporal window cannot be emitted.** The brief requires a proposal whose `validFrom`/`validTo`
   match the triple, but `memoryProposalSchema` (and `memoryClaimInputSchema`) is a strict object with
   no temporal fields — `packages/contracts/src/memory.ts` only gives the window to `memoryItemSchema`
   and `memoryClaimSchema`. The stated acceptance bar is that every returned proposal round-trips
   through `memoryProposalSchema.parse`, so emitting the fields would fail. I therefore validate the
   window (invalid ranges are excluded with `invalid_temporal_range`) and drop it, with a
   `ponytail:` comment and no test asserting emission. Closing this needs a contracts change (add
   `validFrom`/`validTo` to `memoryProposalSchema`), which is outside my file scope.
2. **`workspace_shared` override is unreachable.** `options` has no `workspaceId` per the briefed
   signature, so the honest behavior is to exclude with `workspace_id_required` rather than invent an
   id. If a later task wants reachable shared imports, it needs `workspaceId` (and `sessionId` for
   `session_shared`) on the options.
3. Entity kind lookup matches `MemPalaceEntity.name` against the triple's subject; a subject that is
   an entity *id* falls back to kind `"memory"`. Not covered by the brief's tests.
4. Pre-existing biome diagnostics in `src/index.ts` and `src/conflicts.ts` remain (out of scope).

---

# Fix round — temporal window preserved

## What changed

1. `packages/contracts/src/memory.ts` — `memoryProposalSchema` gains
   `validFrom: isoTimestampSchema.optional()` and `validTo: isoTimestampSchema.optional()`, plus the
   same temporal refinement the item schema applies: `validTo`, when both are present, must be
   strictly after `validFrom`. The comparison now lives in one new helper,
   `hasInvalidTemporalRange(value: { validFrom?: string | undefined; validTo?: string | undefined })`
   (the parameter accepts `undefined` explicitly because `exactOptionalPropertyTypes` is on). No
   second copy of the comparison was written; the two pre-existing inline copies in
   `memoryClaimSchema` / `memoryItemSchema` were left as they are to keep the diff inside this
   finding.
2. `packages/contracts/test/memory.test.ts` — exactly one new test, in the file's existing style:
   `test("a proposal rejects an invalid temporal range")` (proposal with `validFrom` later than
   `validTo` must fail `safeParse`).
3. `packages/memory-core/src/import-mempalace.ts` — the triple's `validFrom` / `validTo` are carried
   onto the produced proposal through conditional spreads (again for
   `exactOptionalPropertyTypes`). The `ponytail:` comment that documented the drop is removed.
4. `packages/memory-core/test/import-mempalace.test.ts` — `"an invalid temporal range is excluded"`
   now parses the produced proposal through `memoryProposalSchema` (via the existing `parseAll`
   helper) and asserts `validFrom` / `validTo` equal the triple's window, while keeping the
   `invalid_temporal_range` exclusion assertion.

## Verification

```
$ node --test packages/contracts/test/*.test.ts
✔ an item rejects an invalid temporal range
✔ a proposal rejects an invalid temporal range
ℹ tests 218  ℹ pass 218  ℹ fail 0

$ node --test packages/memory-core/test/*.test.ts
✔ an invalid temporal range is excluded
ℹ tests 70  ℹ pass 70  ℹ fail 0

$ pnpm exec tsc -p tsconfig.test.json
(no output)

$ pnpm exec biome check --formatter-enabled=false packages/contracts packages/memory-core
Checked 46 files in 13ms. No fixes applied.
Found 1 error.
  packages/memory-core/src/index.ts:1:1 assist/source/organizeImports  FIXABLE

$ pnpm exec biome check --formatter-enabled=false \
    packages/contracts/src/memory.ts packages/contracts/test/memory.test.ts \
    packages/memory-core/src/import-mempalace.ts packages/memory-core/test/import-mempalace.test.ts
Checked 4 files in 5ms. No fixes applied.
```

The one biome diagnostic is the **pre-existing** barrel export-ordering issue in
`packages/memory-core/src/index.ts` (it was reported in round 1 before this fix, and it is the file
this task is explicitly forbidden to touch). Every file this task owns is clean, and
`tsc -p tsconfig.test.json` exits 0.

`git status --short` over the touched paths shows only untracked working-tree content
(`packages/contracts/src/memory.ts` and its test are still untracked from Task 1); `git log -1` is
still `3d098973`. Nothing staged, nothing committed.

## Remaining concern

- Unchanged from round 1: `MemPalaceImportOptions` has no `workspaceId` / `sessionId`, so a caller
  asking for `workspace_shared` or `session_shared` is still excluded with `workspace_id_required`
  rather than given a reachable shared import path.


---

# Fix round 1 — reviewer findings

## Important 1 — temporal window validated with `Date.parse`

**Changed** in `packages/memory-core/src/import-mempalace.ts`: `isValidTemporalRange` now validates
each end with `isoTimestampSchema.safeParse` (the contract's own regex plus the real-instant check),
and only compares `Date.parse(from.data) > Date.parse(to.data)` once both are proven valid. Either
failure excludes with `invalid_temporal_range` — no new reason, one `safeParse` per present field.
This closes the three live cases: date-only (`2026-10-20`), offset form
(`2026-10-20T00:00:00+02:00`), and the rolled-over calendar instant (`2026-02-30T10:00:00.000Z`).

**Covering tests** (`packages/memory-core/test/import-mempalace.test.ts`):

- `test("a non-ISO timestamp is excluded")` — `validFrom: "2026-10-20"`; asserts `proposals` is
  empty and the exclusion is `{ refId: "triple-1", reason: "invalid_temporal_range" }`.
- `test("an impossible calendar instant is excluded")` — `validFrom: "2026-02-30T10:00:00.000Z"`;
  same two assertions.

The existing `"an invalid temporal range is excluded"` still covers the strict-after rule and the
valid-window carry-through.

## Important 2 — credential-shaped entity names

**Changed** in `packages/memory-core/src/import-mempalace.ts`:

1. The entity check now screens `subject` and `object` against `MEMORY_SECRET_PATTERN` (imported from
   `@codehaven/contracts`), excluding with the new reason `credential_shaped`.
2. Backstop: each constructed proposal is passed through `memoryProposalSchema.safeParse`; only
   `parsed.data` is returned, and a failure is excluded with `invalid_proposal` (both reasons added
   to `MemPalaceImportExclusionReason`). No record can leave the function that the contract rejects.

**Covering tests:**

- `test("a credential-shaped entity name is excluded")` — subject
  `sk-abcdefghijklmnopqrstuvwx`; empty proposals, `credential_shaped`.
- `test("the import never returns a proposal its own contract rejects")` — mixed input (typed
  entity, windowed triple, unwindowed triple, credential triple); asserts every returned proposal
  passes `memoryProposalSchema.safeParse`.

## Minors

3. `packages/contracts/src/memory.ts` — `memoryClaimSchema` and `memoryItemSchema` now call the
   existing `hasInvalidTemporalRange` helper instead of their inline copies. Paths
   (`["validTo"]`) and messages (`validTo must be strictly after validFrom`) are unchanged, so no
   accepted input changed; the comparison now exists once.
4. `packages/memory-core/src/import-mempalace.ts` — a top-level triple with no `source` now gets
   `mempalace:<deriveDeterministicId("ref|subject|predicate|object")>` instead of the
   position-dependent `triples:<index>`, so reordering the source keeps both refId and
   idempotency key stable.
5. Coverage added for brief-mandated behaviour with no test:
   - default confidence: `"the default import scope is agent private"` now asserts
     `proposal.confidence === 0.5`;
   - entity-kind mapping: `"a triple becomes a private proposal with preserved provenance"` now
     passes `entities: [{ id: "entity-1", name: "codehaven", type: "workspace" }]` and asserts the
     claim subject is `{ kind: "workspace", name: "codehaven" }`;
   - permitted override: `"the import never produces a workspace scope by default"` now also imports
     with `scope: "portable_user"` and asserts the proposal carries that scope and parses.
6. `packages/memory-core/src/import-mempalace.ts` — `refId` is sanitized once at the top of the loop
   (bounded, secret-screened, else `mempalace:<derived>`), so `excluded[].refId` and
   `sourceRefs[].refId` can no longer diverge and a credential-shaped drawer id does not travel out
   in the exclusion list.
7. `packages/memory-core/src/export.ts` — one-line comment on `workspaceId`: "A snapshot is always
   one workspace's replay, so the id is a label, not a filter."

## Verification

```
$ node --test packages/contracts/test/*.test.ts
ℹ tests 218  ℹ pass 218  ℹ fail 0

$ node --test packages/memory-core/test/*.test.ts
✔ a non-ISO timestamp is excluded
✔ an impossible calendar instant is excluded
✔ a credential-shaped entity name is excluded
✔ the import never returns a proposal its own contract rejects
ℹ tests 74  ℹ pass 74  ℹ fail 0

$ pnpm exec biome check --formatter-enabled=false packages/contracts packages/memory-core
Checked 46 files in 12ms. No fixes applied.

$ pnpm exec tsc -p tsconfig.test.json
tsc exit: 0
```

`packages/memory-core/src/index.ts` and `packages/context-core/**` were not touched; nothing was
staged or committed (`git log -1` is still `3d098973`). `packages/contracts/src/index.ts` shows as
modified in `git status`, but that is another implementer's edit, not part of this round.

## Remaining concern

- Unchanged: `MemPalaceImportOptions` still has no `workspaceId` / `sessionId`, so `workspace_shared`
  and `session_shared` remain excluded with `workspace_id_required` rather than reachable.
