# Task 1 report — Strict memory contracts

Plan: `docs/superpowers/plans/2026-10-22-shared-memory-fabric-pure-domain.md`
Brief: `.superpowers/sdd/2026-10-22-shared-memory-fabric-pure-domain/task-1-brief.md`
Date: 2026-10-22

## Status

DONE_WITH_CONCERNS — everything the brief asks for is implemented and passing; the concerns are
interpretation points where the brief was internally inconsistent (details below). Nothing was
committed, staged, or pushed.

## Files created

- `packages/contracts/src/memory.ts` — enumerations, branded ids, limits, secret pattern, strict
  schemas for actor refs, source refs, anchors, entity refs, claims, items, proposals, manifest
  entries, and excluded-context entries.
- `packages/contracts/src/memory-events.ts` — event type enumeration, strict envelope, content /
  transition / cursor payloads, the twelve-variant discriminated union, and the per-type
  refinements.
- `packages/contracts/test/memory.test.ts` — 22 tests, pinned to the brief's names.
- `packages/contracts/test/memory-events.test.ts` — 18 tests, pinned to the brief's names.

## Files modified

- `packages/contracts/src/ids.ts` — added `agentIdSchema`, `systemActorIdSchema`, `AgentId`,
  `SystemActorId`.
- `packages/contracts/src/capabilities.ts` — added `memoryContext` and `structuredMemoryProposals`,
  both `z.boolean().default(false)`.
- `packages/contracts/src/index.ts` — barrel export of every new schema, constant, and inferred
  type.
- `packages/contracts/test/capabilities.test.ts` — deep-equality assertion now expects the two
  defaulted fields; added the two new capability tests.
- `packages/contracts/test/index.test.ts` — `PUBLIC_NAMES` and `PublicTypes` extended with every
  new public name.

No other file was created or modified.

## Verification

TDD order was followed: both test files were written first and run first, and both failed with
`ERR_MODULE_NOT_FOUND` for `packages/contracts/src/memory.ts` (2 failing test files, 0 passing)
before any implementation existed.

Final command and result:

```
$ node --test packages/contracts/test/*.test.ts
ℹ tests 210
ℹ suites 0
ℹ pass 210
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

```
$ pnpm exec biome check --formatter-enabled=false packages/contracts
Checked 26 files in 43ms. No fixes applied.

$ pnpm exec biome format packages/contracts
Checked 26 files in 24ms. No fixes applied.
```

`pnpm install`, `tsc --build`, and `pnpm typecheck` were **not** run. Because a full typecheck
would race with the parallel agents, I ran a scoped, no-emit typecheck of exactly the files I own
(same compiler flags as `tsconfig.base.json` + `tsconfig.test.json`, `--noEmit`, no build output):

```
$ pnpm exec tsc --ignoreConfig --noEmit ... packages/contracts/src/index.ts \
    packages/contracts/test/{memory,memory-events,index,capabilities}.test.ts
TYPECHECK OK
```

## Interpretations of the brief

1. **"an item rejects more than the maximum number of claims" — the item schema has no claims
   array.** The brief enumerates `memoryItemSchema`'s fields as the fabric §5.2 fields, and §5.2
   has no `claims`; the fabric plan and Task 2 both keep claims as *separate records* that
   reference their memory id (`MemoryClaim.memoryId`). Adding a `claims` field to a strict item
   schema would have contradicted both. The test keeps the pinned name and exercises the
   `MEMORY_MAX_CLAIMS` bound where claims actually travel — on a proposal (and the same bound is
   enforced on an event content payload). The item schema was left without a claims field.

2. **Two payload fields had to be added to make stated rules enforceable.** The brief says
   `memory.refreshed` requires `supersedesMemoryId`, but the content payload it specifies has no
   such field; and it says `memory.superseded` requires a source reference, but the transition
   payload it specifies has no `sourceRefs`. I added `supersedesMemoryId` (optional) to the content
   payload and `sourceRefs` (optional) to the transition payload. Both are optional, so strictness
   is unchanged and the stated rules now hold.

3. **`MemoryEvent` and `MemoryEventType` are exported in addition to `MemoryEventPayload`.** The
   brief's list for `memory-events.ts` names only `MemoryEventPayload`, but the fabric plan's Task 1
   interface list includes `MemoryEvent`, and Task 2 consumes `MemoryEvent` for its `apply`/
   `applyBatch` signatures. All three are exported.

4. **`memoryActorRefSchema`, `kind: "system"`.** The brief says a system actor "requires neither"
   `ownerUserId` nor `laneId`. I implemented that literally: neither is required, and neither is
   forbidden. (For `user` and `agent`/`agent_instance` the stated requirements are enforced and
   tested.)

5. **Manifest anchor `kind` is a bounded string, not an enum.** The brief does not constrain it,
   and Task 4 types its internal anchors as `{ kind: string; path?: string; symbol?: string;
   contentHash?: string }`; an enum would break Task 4's assignment without a cast. `path` reuses
   `repoRelativePathSchema`.

6. **The manifest anchor shape cannot carry an item anchor verbatim.** It models
   `{ kind, path?, symbol?, contentHash? }`, so a `commit` anchor (`commit`) or a `session` anchor
   (`sessionId`) cannot be passed through unchanged — Task 4 must project item anchors into the
   summary shape. Flagged for Task 4.

7. **Entity names are lowercase codes, so they cannot contain `/`.** The brief fixes the pattern
   `/^[a-z0-9][a-z0-9._:-]*$/`; a repository path belongs in an anchor, not in an entity name. My
   fixtures use `src.index.ts` for entity names. This is the brief's rule, not a deviation, but it
   is worth knowing before Task 2 derives entity ids from names.

8. **Two rules from the fabric plan were applied slightly wider than the brief states.** The
   secret-pattern check also runs on an event content payload's `statement`, and the
   `validTo`-after-`validFrom` rule also runs on `memoryClaimSchema`. Both follow the fabric plan
   ("events never contain credentials"; "accept temporal intervals only when `validTo` is after
   `validFrom`") and neither contradicts the brief.

9. **`memoryProposalSchema` has no `validFrom`/`validTo` fields**, so the brief's "same … temporal
   refinements as `memoryItemSchema`" is vacuous for the proposal. Its statement and scope
   refinements are applied.

10. **The manifest entry statement uses the plain bounded string, not the secret-screened one**,
    because the brief specifies only "1–2000" there. Items and proposals are secret-screened
    before a manifest entry can exist.

## Concerns

- **The brief's claim-count test does not match the brief's own item schema** (interpretation 1).
  If the intent was that a memory item carries a `claims` array, this implementation is wrong in
  a way that only a schema change fixes; if claims are separate records (as §5.2 and Task 2 say),
  the pinned test name is simply a misnomer. I chose the §5.2 reading.
- **`ConflictSetId` is a branded UUID per the brief, but Task 2 derives conflict set ids from a
  string key** (`"conflict|{workspaceId}|{subject}|{predicate}"`). Task 2 must derive a UUID-shaped
  id — the same way `deriveEntityId` must hash `"entity|{kind}|{name}"` into a `MemoryEntityId`
  (a branded UUID) — or the wire shape has to change in a later task. Worth confirming between
  Task 1 and Task 2 before Task 2 lands.
- **`packages/contracts/test/strict.test.ts` does not cover the new schemas.** It asserts that
  every strict object schema rejects an undeclared key, but its case list is fixed and the file is
  not mine to edit. Adding the new schemas there would be a cheap follow-up.
- **The barrel's public surface is now larger than the brief's list** (three extra type exports and
  the two new id schemas). `packages/contracts/test/index.test.ts` was updated to match, and it
  passes, so the "exports exactly these names" invariant still holds.
- I did not run the repository-wide `pnpm test` / `pnpm typecheck`, only the contracts package
  test suite plus a scoped no-emit typecheck of my files, per the task instructions.

---

# Fix round 1

All seven findings addressed. Nothing committed, staged, or pushed.

## Finding 1 (IMPORTANT) — barrel omitted three schemas the module exports

Addressed.

- `packages/contracts/src/index.ts:172-212` — `memoryCodeSchema`, `memoryStatementSchema`, and
  `memoryClaimInputSchema` added to the `export { ... } from "./memory.ts"` block, together with
  their inferred types `MemoryCode`, `MemoryStatement`, `MemoryClaimInput`
  (`packages/contracts/src/index.ts:150-176`).
- `packages/contracts/test/index.test.ts:149,176-179,192,205` — the three schema names and
  `hasControlCharacter` (see finding 5) added to `PUBLIC_NAMES`; `MemoryAnchorKind`,
  `MemoryClaimInput`, `MemoryCode`, `MemoryStatement` added to `PublicTypes` and to the type
  import block.

Covering test: the barrel test `the barrel exports exactly the public names` and
`the barrel exports the public types` in `packages/contracts/test/index.test.ts` — both pass.

## Finding 2 (IMPORTANT) — manifest entry statement bypassed the secret screen

Addressed.

- `packages/contracts/src/memory.ts:485` — the manifest entry's `statement` now uses
  `memoryStatementSchema` (1–2000 bound plus the secret screen) instead of a bare
  `z.string().min(1).max(...)`.
- `packages/contracts/src/memory.ts:486` — the manifest `reason` uses the new screened
  `memoryReasonSchema`.

Covering test: `a manifest entry rejects a statement carrying a credential`
(`packages/contracts/test/memory.test.ts:366`) and `a manifest entry rejects a reason carrying a
credential` (`packages/contracts/test/memory.test.ts:384`).

## Finding 3 (IMPORTANT) — test name contradicted the item schema

Addressed.

- `packages/contracts/test/memory.test.ts:239` — the test is renamed to
  `a proposal rejects more than the maximum number of claims`, matching the updated plan. The
  bound is unchanged (`MEMORY_MAX_CLAIMS` on a proposal, and on an event content payload), and no
  `claims` array was added to the item schema.

Covering test: `a proposal rejects more than the maximum number of claims`
(`packages/contracts/test/memory.test.ts:239`).

## Finding 4 (MUST-FIX) — free-text fields were not secret-screened

Addressed.

- `packages/contracts/src/memory.ts:146` — one shared `carriesNoSecret` predicate.
- `packages/contracts/src/memory.ts:176-180` — `memoryRefIdSchema` (source reference `refId`,
  1–128) is screened; used at `packages/contracts/src/memory.ts:240`.
- `packages/contracts/src/memory.ts:183-187` — `memoryReasonSchema` (manifest `reason`, 1–200) is
  screened; used at `packages/contracts/src/memory.ts:486`.
- `packages/contracts/src/memory.ts:164-166` — the anchor `symbol` schema now also carries the
  secret screen (it keeps the control-character check).
- `packages/contracts/src/memory-events.ts:62-68` — `memoryReasonCodeSchema` (event payload
  `reasonCode`, 1–128) is screened; used at `packages/contracts/src/memory-events.ts:97` and
  `packages/contracts/src/memory-events.ts:114`.

Covering tests: `an item rejects a source reference carrying a credential`
(`packages/contracts/test/memory.test.ts:209`), `an item rejects an anchor symbol carrying a
credential` (`packages/contracts/test/memory.test.ts:219`), `a manifest entry rejects a reason
carrying a credential` (`packages/contracts/test/memory.test.ts:384`), `an event payload rejects a
reason code carrying a credential` (`packages/contracts/test/memory-events.test.ts:254`).

## Finding 5 (MUST-FIX) — `hasControlCharacter` duplicated from ids.ts

Addressed.

- `packages/contracts/src/ids.ts:34-42` — `hasControlCharacter` is now exported from ids.ts with
  the comment explaining why it exists.
- `packages/contracts/src/memory.ts:6` — imported from `./ids.ts`; the local copy at the old
  `packages/contracts/src/memory.ts:138` is gone.
- `packages/contracts/src/index.ts:137` — re-exported from the barrel (ids.ts exports nothing that
  the barrel cannot reach), with `hasControlCharacter` added to `PUBLIC_NAMES`
  (`packages/contracts/test/index.test.ts:149`).

Covering test: `the barrel exports exactly the public names`
(`packages/contracts/test/index.test.ts`).

## Finding 6 (MUST-FIX) — an agent-authored item could be approved

Addressed.

- `packages/contracts/src/memory.ts:420-429` — in `memoryItemSchema`'s refinement: an item whose
  `status` is `"approved"` must have an `author` whose `kind` is `"user"` or `"system"`.

Covering test: `an approved item with an agent author is rejected`
(`packages/contracts/test/memory.test.ts:198`), which also asserts that a user-authored approved
item still parses.

## Finding 7 (MUST-FIX) — manifest anchor kind was an unconstrained string

Addressed.

- `packages/contracts/src/memory.ts:251` — new `memoryAnchorKindSchema`
  (`"file" | "symbol" | "commit" | "test" | "session"`), exported from memory.ts, from the barrel
  (`packages/contracts/src/index.ts:189`), and added to `PUBLIC_NAMES`
  (`packages/contracts/test/index.test.ts:173`); its type `MemoryAnchorKind` is exported from the
  barrel and added to `PublicTypes`.
- `packages/contracts/src/memory.ts:465` — the manifest anchor `kind` now uses
  `memoryAnchorKindSchema` instead of a free string.
- `packages/contracts/src/memory.ts:246-289` — the anchor union keeps its literal discriminators
  (the union starts at `packages/contracts/src/memory.ts:259`) and carries a comment pointing at
  `memoryAnchorKindSchema`; the two vocabularies are the same five kinds.

Covering test: `a manifest entry rejects an anchor kind outside the vocabulary`
(`packages/contracts/test/memory.test.ts:402`).

## Ruled out of scope (not touched, not treated as defects)

Deriving an actor's kind from its id (needs CP2 identity lookup), and `basedOnCommit` staying
optional (fabric §5.2).

## Commands and results

```
$ node --test packages/contracts/test/*.test.ts
ℹ tests 217
ℹ suites 0
ℹ pass 217
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0

$ pnpm exec biome check --formatter-enabled=false packages/contracts
Checked 26 files. No fixes applied.

$ pnpm exec biome format packages/contracts
Checked 26 files. No fixes applied.
```

217 tests, 217 pass, 0 fail (was 210/210 before this round; 7 tests added, 1 renamed).

As before, `pnpm install`, `tsc --build`, and `pnpm typecheck` were not run. A scoped no-emit
typecheck of exactly the files I own (same flags as `tsconfig.base.json` +
`tsconfig.test.json`) reports no errors:

```
$ pnpm exec tsc --ignoreConfig --noEmit ... packages/contracts/src/index.ts \
    packages/contracts/test/{memory,memory-events,index,capabilities}.test.ts
TYPECHECK OK
```

## Notes on this round

- The public surface grew again: the barrel now exports `hasControlCharacter` (from ids.ts) and
  the three previously internal memory schemas, plus the four inferred types that go with them.
  The rationale is finding 1's own: the package's only export entry point is the barrel, so a
  module export that the barrel does not re-export is unreachable for a consumer. `hasControlCharacter`
  is a helper rather than a wire shape, so it is a judgement call to publish it — it is published
  here only to keep "every export of a module is reachable from the barrel" true.
- The event payload's `reasonCode` and the manifest's `reason` are free text and now screened.
  The item/proposal `statement` was already screened. The plan's list does not include the
  envelope's `idempotencyKey` or the excluded-context entry's `detail`, so neither was changed.
