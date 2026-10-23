# Task 4 report — Agent-start memory prompt package (`@codehaven/context-core`)

## What I implemented

Four modules under `packages/context-core/src/`, matching the brief's produced interface:

- **`memory-context.ts`** — `MEMORY_PROMPT_VERSION` (`"memory-operating-v1"`), `MEMORY_PROMPT_MAX_ITEMS`
  (50), `MEMORY_PROMPT_MAX_BYTES` (32,000), `MEMORY_PROMPT_SECTIONS` (all six section prose blocks in
  one exported constant), `MemoryContextPolicy`, `RecoveryInstruction`, `MemoryContextOptions`,
  `RankedMemoryEntry`, `rankMemory`, `selectMemoryForContext`, `renderMemoryPrompt`.
  - Ranking is the pinned comparator chain: scope rank, kind rank, prompt-anchor overlap (desc),
    confidence (desc), `createdAt` (desc), `memoryId` (asc). `score` is the anchor overlap used for
    that chain.
  - Selection: status gate (`approved`/`refreshed`; `rejected`/`archived`/`superseded`/`stale`/`proposed`
    map to their reasons), freshness gate (`fresh` only; an item with no freshness result is fresh
    only when it has no anchors, otherwise `stale`), scope gate (policy flags + `scopePolicy.canRead`,
    defaulting to `createDefaultMemoryPolicy()`), then item/byte budget with `over_budget`.
  - Renderer emits exactly the six required headings in order; manifest lines are
    `- {id} [{scope}/{kind}] {statement} (anchors: {kind path|path#symbol|kind}; confidence: {n})`;
    session context renders user prompt, goal, plan summary, and recovery instructions, each bounded
    to 1000 characters.
- **`manifest.ts`** — `buildMemoryManifest`, `buildContextManifest`, plus the shared
  `ManifestAnchor`/`manifestAnchors`/`approxMemoryBytes`/`sourceKindOf` helpers. Manifest reasons are
  `approved_shared_memory` / `approved_session_memory` / `approved_private_memory` by scope.
  Context manifest is one `index_hit` entry per hit with `reason: "local_index_hit"` and the memory ids
  anchored at that path; `approxBytes` is the sum of excerpt lengths.
- **`context-preview.ts`** — `buildContextPreview` (one entry per included memory, `removed: false`,
  plus the excluded entries) and `applyPreviewRemovals` (copy-on-write, only listed ids flip to
  `removed: true`, `approxBytes` recomputed over the kept entries).
- **`session-start.ts`** — `buildAgentStartMemoryPackage`: selects, builds the preview, applies
  removals, builds the manifest from the kept entries, renders the prompt, hashes it with
  `node:crypto` SHA-256, builds the context manifest from the local index hits and the kept memories'
  anchor paths, and returns the exclusion list. Never logs prompt text.

## What I tested and the results

- `node --test packages/context-core/test/*.test.ts` → **26 tests, 26 pass, 0 fail**.
  - `memory-context.test.ts`: all 17 test names from the brief, verbatim.
  - `session-start.test.ts`: all 9 test names from the brief, verbatim.
- `node --test packages/contracts/test/*.test.ts packages/memory-core/test/*.test.ts` →
  **287 tests, 287 pass, 0 fail** (no consumer broken).
- `pnpm exec biome check --formatter-enabled=false packages/context-core` → no diagnostics.
- `pnpm exec biome format packages/context-core` → no diagnostics.
- `pnpm exec tsc -p tsconfig.test.json` (the repo's existing no-emit test typecheck) → exit 0.

## TDD evidence

Step 3 RED — tests written first, modules absent:

```
$ node --test packages/context-core/test/*.test.ts
...
code: 'ERR_MODULE_NOT_FOUND',
url: 'file:///home/stanley/Projects/CodeHaven/packages/context-core/src/context-preview.ts'
...
✖ packages/context-core/test/memory-context.test.ts
✖ packages/context-core/test/session-start.test.ts
ℹ tests 2
ℹ pass 0
ℹ fail 2
```

Both test files failed at import resolution (`memory-context.ts` / `context-preview.ts` did not exist),
which is the correct RED for this task.

Step 8 GREEN — same command, after implementation:

```
$ node --test packages/context-core/test/*.test.ts
✔ an empty memory set still yields the six prompt sections
✔ the prompt names its version and the required behavioral rules
✔ the prompt does not instruct the agent to treat memory as authority
✔ the prompt forbids credentials, transcripts, and shell output in proposals
✔ approved fresh memory is included with a manifest id and reason
✔ proposed memory is excluded with reason not_approved
✔ rejected memory is excluded with reason rejected
✔ archived memory is excluded with reason archived
✔ superseded memory is excluded with reason superseded
✔ stale memory is excluded with reason stale
✔ memory outside the actor scope is excluded with reason scope_denied
✔ user private memory is excluded when the policy disallows it
✔ ranking is deterministic for equal inputs
✔ the item cap excludes the lowest ranked entry with reason over_budget
✔ the byte cap excludes the lowest ranked entry with reason over_budget
✔ a manifest entry carries no source contents beyond the statement
✔ the rendered prompt lists anchors without file contents
✔ the session start package renders a prompt and a hash
✔ the prompt hash changes when the approved memory changes
✔ the prompt hash is stable for the same input
✔ the package reports the excluded entries with reasons
✔ removing a preview entry removes it from the final package
✔ removing a preview entry does not change the other entries
✔ the context manifest lists the local index hits
✔ the session goal and recovery instructions reach the prompt
✔ the prompt never contains a private transcript
ℹ tests 26
ℹ pass 26
ℹ fail 0
```

Consumer verification:

```
$ node --test packages/contracts/test/*.test.ts packages/memory-core/test/*.test.ts
ℹ tests 287
ℹ pass 287
ℹ fail 0
```

Two test-fixture mistakes surfaced during the first GREEN run (a stale fixture reused the default
memory id; the session-start fixture expected fact-before-decision order) and were fixed in the tests,
not in the implementation. No assertion was weakened to make it pass.

## Files changed

Created (nothing else touched; no `src/index.ts`, no changes outside `packages/context-core/`):

- `packages/context-core/src/memory-context.ts`
- `packages/context-core/src/manifest.ts`
- `packages/context-core/src/context-preview.ts`
- `packages/context-core/src/session-start.ts`
- `packages/context-core/test/memory-context.test.ts`
- `packages/context-core/test/session-start.test.ts`

No commits, no staging: `git status --porcelain packages/context-core` reports only
`?? packages/context-core/`, and `git diff --cached --name-only` is empty.

## Self-review findings

1. **`renderMemoryPrompt` input gained an optional `userPrompt`.** The brief's signature omits it but
   the resolved ambiguity requires the session section to render the user prompt. It is optional, so
   the published shape is unchanged for callers that omit it.
2. **`instructions` is accepted but unused by the renderer.** The manifest entry carries everything
   the manifest line needs, so rendering from `manifest` avoids a second formatting path. Documented
   on the input type; kept in the signature because the brief pins it.
3. **`rankMemory` accepts `freshness` but does not rank on it.** The pinned comparator chain has no
   freshness term; freshness gates inclusion in selection instead. Documented on the function.
4. **`buildAgentStartMemoryPackage` selects twice** (directly, and again inside `buildContextPreview`).
   Both are pure and the inputs are identical, so the results agree; left a `ponytail:` note to fold
   them if item counts ever grow.
5. **Bytes are character counts**, not UTF-8 byte lengths (`statement.length + JSON.stringify(anchors).length`).
   Documented with a `ponytail:` note and the `Buffer.byteLength` upgrade path.
6. **`sourceKindOf` falls back to `"agent_proposal"`** when an item has no source refs. Approved and
   refreshed items always have one per `memoryItemSchema`, so this only keeps the function total for
   inputs the contract would reject.
7. **"No rejected statement" is interpreted as `status === "rejected"`.** `MemoryItem` has no separate
   per-statement rejection field at this layer; the status carries that verdict.
8. **`includeUserPrivate: false` also gates `portable_user`**, since both scopes are user-owned private
   memory. `includeAgentPrivate` gates `agent_private`; `includeSessionShared` gates `session_shared`.
9. **`ContextPreviewEntry.anchors` uses the exported `ManifestAnchor` alias** instead of repeating the
   inline object type: structurally identical, but it satisfies `exactOptionalPropertyTypes` without
   duplicating optional-property declarations.
10. **Selection does not compare `workspaceId`/`sessionId` itself.** The brief makes `scopePolicy` the
    authority on scope eligibility, and `createDefaultMemoryPolicy().canRead` returns true for both
    shared scopes regardless of workspace/session. See concern 2.
11. Verified the rendered prompt end-to-end with a sample package: six headings once each, in order,
    manifest line format as specified, anchor summary with path/symbol and no content hash, and a
    64-char hex hash.

## Concerns

1. **Session/workspace identity is not checked at this layer.** With the default policy, a
   `session_shared` memory from a different session (or a `workspace_shared` memory from a different
   workspace) passes `canRead`. Selection is spec-literal, but once the real store feeds this package,
   the injected `scopePolicy` must enforce workspace/session identity or this becomes a scope leak.
   Flagging rather than adding unrequested filtering.
2. **The user prompt is rendered into the session section without credential screening.** The
   resolved ambiguity asks for it and the package never logs or stores the prompt, but a credential
   pasted into `userPrompt` would appear in the rendered instructions returned to the caller. If the
   caller ever persists `renderedInstructions`, a `MEMORY_SECRET_PATTERN` screen (already exported by
   contracts) should be applied first.
3. **`IndexHit.reason` is dropped from the context manifest** in favour of the pinned
   `"local_index_hit"` reason, so per-hit retrieval signal does not survive into the manifest. This
   matches the brief; noting it in case a later consumer wants it.
4. **`promptHash` covers only `renderedInstructions`.** Changes to the context manifest or the
   exclusion list are not reflected in the hash. This matches the brief's definition; noting it for
   cache-key consumers.
5. Test fixture helpers are duplicated between the two test files (~50 lines each) because the brief
   fixes the file list and forbids extra files.

---

# Fix round 1 report

## Important 1 — cross-workspace / cross-session memory admitted

**Finding:** selection deferred entirely to `policy.canRead`, and
`createDefaultMemoryPolicy().canRead` admits every `workspace_shared` / `session_shared` item
regardless of identity, so `MemoryContextOptions.workspaceId`, `sessionId`, and `laneId` were unused.

**Change:** added one `sameIdentity(item, options)` guard in `memory-context.ts`, applied before
`policy.canRead` in `scopeAllowed`:
- `workspace_shared` → `item.workspaceId === options.workspaceId`
- `session_shared` → `item.workspaceId === options.workspaceId && item.sessionId === options.sessionId`
- `agent_private` → `item.author.laneId === options.laneId`
- `user_private` / `portable_user` → unchanged (flags plus `canRead`)

A failure returns `scope_denied` through the existing selection path, and the check runs regardless of
the injected policy. This is identity hygiene only, not workspace membership authorization.

**Covering test:** `test("memory from another workspace is excluded with reason scope_denied")` — a
same-workspace sibling is included while the foreign-workspace item is excluded as `scope_denied`.
The pre-existing agent-private, user-private, and session tests still pass with the guard in place.

## Important 2 — `userPrompt` rendered into the prompt

**Change:** removed the `User prompt: …` line from `sessionContextLines`, removed `userPrompt` from
`RenderMemoryPromptInput`, and stopped passing it from `buildAgentStartMemoryPackage`.
`MemoryContextOptions.userPrompt` stays in place and is still the ranking input for `rankMemory`.

**Covering test:** the existing `test("the session goal and recovery instructions reach the prompt")`
now asserts the opposite for the prompt: the fixture's `userPrompt` (`"finish the agent-start
package"`) is **not** in `renderedInstructions`, while the goal, plan summary, and recovery
instruction still are.

## Minor 1 — context manifest entry cap

**Change:** `buildContextManifest` now slices `localIndexHits` to 500 entries before mapping, matching
`contextManifestSchema`'s `entries.max(500)`; the existing 50-id cap per entry is unchanged.

**Covering test:** none added (the fix is the cap itself and the schema is the contract); the existing
`test("the context manifest lists the local index hits")` stays green.

## Minor 2 — missing-freshness branch tests

**Tests added:**
- `test("an unanchored item with no freshness result is fresh")` — included, no exclusions.
- `test("an anchored item with no freshness result is excluded as stale")` — excluded with `stale`.

## Minor 3 — prompt contract tests

**Tests added:**
- `test("an over-length session goal is truncated to 1000 characters")` — a 1001-char goal renders its
  first 1000 characters and not the full string.
- `test("the prompt states that an agent may propose but not approve")` — matches
  `/may propose memory, but .* may not approve/i` against the rendered prompt.

## Verification (after the fixes)

```
$ node --test packages/context-core/test/*.test.ts
ℹ tests 31
ℹ pass 31
ℹ fail 0

$ node --test packages/contracts/test/*.test.ts packages/memory-core/test/*.test.ts
ℹ tests 292
ℹ pass 292
ℹ fail 0

$ pnpm exec biome check --formatter-enabled=false packages/context-core
Checked 8 files in 5ms. No fixes applied.

$ pnpm exec biome format packages/context-core
Checked 8 files in 3ms. No fixes applied.

$ pnpm exec tsc -p tsconfig.test.json
tsc:0
```

(The consumer suite is 292 rather than the earlier 287 because the parallel memory-core task added
tests; all pass.)

Files touched this round: `packages/context-core/src/memory-context.ts`,
`packages/context-core/src/manifest.ts`, `packages/context-core/src/session-start.ts`,
`packages/context-core/test/memory-context.test.ts`,
`packages/context-core/test/session-start.test.ts`. No commits, nothing staged
(`git status --porcelain packages/context-core` → `?? packages/context-core/`;
`git diff --cached --name-only` → empty). No `src/index.ts` created; helper exports left in place; the
byte-cap notion and its `ponytail:` note are unchanged.
