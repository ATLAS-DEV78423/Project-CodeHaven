# Task 3 Report — Domain shapes (`packages/contracts/src/schemas.ts`)

**Status:** DONE
**Commit:** `b73bd38` — `feat(contracts): add role, lifecycle, index, context, and snapshot schemas`
**Branch:** `feature/cp1-foundation`

## What I implemented

### `packages/contracts/src/schemas.ts` (new, 73 lines)

Imported the branded identifiers from `./ids.ts` (`deviceIdSchema`, `laneIdSchema`,
`repoRelativePathSchema`, `sessionIdSchema`, `snapshotIdSchema`, `userIdSchema`,
`workspaceIdSchema`) and exported, exactly as the brief specifies:

| Export | Shape |
|---|---|
| `workspaceRoleSchema` | `z.enum(["owner", "editor", "commenter", "viewer"])` |
| `sessionLifecycleSchema` | `z.enum(["draft", "active", "review", "completed", "archived"])` |
| `isoTimestampSchema` | `z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)` — UTC only, `Z` suffix; exported for Tasks 4 and 6 |
| `indexHitSchema` | `z.strictObject({ id, path, startLine, endLine, contentHash, reason, excerpt })` — `id` 1..128, `path` via `repoRelativePathSchema`, positive int lines, 64-lowercase-hex hash, reason enum `exact_path \| name_match \| fts \| symbol \| recent_session`, excerpt ≤ 2000 |
| `contextManifestSchema` | `z.strictObject({ entries: z.array(z.strictObject({ path, startLine, endLine, contentHash, category, reason, memoryIds })).max(500), approxBytes })` — categories `prompt \| instruction \| memory \| index_hit \| plan`, `reason` 1..200, `memoryIds` ≤ 50 entries of ≤ 64 chars, `approxBytes` non-negative int. Manifest carries hashes/ranges/categories/reasons only — never raw source text. |
| `snapshotMetadataSchema` | `z.strictObject({ snapshotId, workspaceId, sessionId, laneId, baseCommit, commit, tree, ref, authorId, deviceId, idempotencyKey, createdAt, state })` — commits/tree are 40-lowercase-hex, `ref` 1..255, `idempotencyKey` 1..128, `createdAt` via `isoTimestampSchema`, state enum `local \| published \| reviewed \| applied \| merged \| conflicted` |

Inferred types exported: `WorkspaceRole`, `SessionLifecycle`, `IndexHit`, `ContextManifest`,
`SnapshotMetadata` (each `z.infer<typeof ...Schema>`).

### `packages/contracts/test/schemas.test.ts` (new, 128 lines)

One `node:test` case per brief assertion group: the four workspace roles parse; `"member"` and
`"Owner"` are rejected; the five lifecycle states parse and `"paused"`/`"done"` are rejected; an
index hit parses while an escaping path, a short hash, and a 2001-char excerpt are rejected; a
context manifest parses while category `"source"` and path `"/abs"` are rejected; snapshot metadata
parses while state `"synced"` and `baseCommit: "deadbeef"` are rejected. One extra case pins the
"UTC only" contract of `isoTimestampSchema` (rejects `+02:00` offset and a space-separated form).

## What I tested and the results

`node --test packages/contracts/test/schemas.test.ts` → 11/11 pass.
`pnpm test` (whole repo suite) → 17/17 pass.

Package checks (`pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`) → all exit 0.
`pnpm lint` emits one `info` about the deprecated `rules.recommended` key in `biome.json` — that is
pre-existing toolchain config I did not touch; it is not a finding against this diff.

## TDD Evidence

### RED

Command: `node --test packages/contracts/test/schemas.test.ts`

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/packages/contracts/src/schemas.ts' imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/schemas.test.ts
    code: 'ERR_MODULE_NOT_FOUND',
    url: 'file:///home/stanley/Projects/CodeHaven/packages/contracts/src/schemas.ts'
✖ packages/contracts/test/schemas.test.ts (59.655134ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Expected: the brief's Step 2 predicts exactly this — the test file imports `../src/schemas.ts`,
which did not exist yet, so the module resolution fails before any assertion runs.

### GREEN

Command: `node --test packages/contracts/test/schemas.test.ts`

```
✔ workspaceRoleSchema accepts the canonical workspace roles (0.741398ms)
✔ workspaceRoleSchema rejects member and mixed-case roles (0.172937ms)
✔ sessionLifecycleSchema accepts the session lifecycle states (0.118537ms)
✔ sessionLifecycleSchema rejects unknown lifecycle states (0.090468ms)
✔ indexHitSchema accepts an index hit (1.679735ms)
✔ indexHitSchema rejects escaping paths, bad hashes, and oversized excerpts (0.407554ms)
✔ contextManifestSchema accepts a context manifest (0.957404ms)
✔ contextManifestSchema rejects unknown categories and absolute paths (0.273542ms)
✔ snapshotMetadataSchema accepts snapshot metadata (1.024537ms)
✔ snapshotMetadataSchema rejects unknown states and short commits (0.295623ms)
✔ isoTimestampSchema accepts UTC timestamps only (0.141644ms)
ℹ tests 11
ℹ pass 11
ℹ fail 0
```

Output is pristine — no warnings, no skipped or todo tests.

### Package checks

```
$ pnpm typecheck      # tsc --build && tsc -p tsconfig.test.json  → exit 0
$ pnpm test           # 17 tests, 17 pass, 0 fail                → exit 0
$ pnpm lint           # Checked 16 files. Found 1 info (biome.json deprecation, pre-existing) → exit 0
$ pnpm format:check   # Checked 16 files. No fixes applied.       → exit 0
```

## Files changed

- `packages/contracts/src/schemas.ts` (new)
- `packages/contracts/test/schemas.test.ts` (new)

No other file was modified. `src/index.ts` was intentionally left as-is (no barrel file, per the
task instructions); no dependencies added; `packages/contracts/package.json` untouched.

## Self-review findings

- **Completeness:** every schema, type export, and test assertion named in the brief is present.
  Exported names match the brief's spelling exactly, including `isoTimestampSchema`, which Tasks 4
  and 6 import from this file.
- **Quality:** no helpers, wrappers, or speculative fields; every object schema uses
  `z.strictObject` (zod 4 style, not `z.object().strict()`), so unknown keys are rejected.
- **Discipline:** only the two files the brief names were touched. No `enum`/`namespace`/parameter
  properties (satisfies `erasableSyntaxOnly`); relative imports carry the explicit `.ts` extension.
- **Testing:** assertions exercise real behavior (accepted values, rejected values, and rejection
  of the exact near-miss inputs the brief calls out — `"member"`, `"Owner"`, `"paused"`, `"done"`,
  `"../outside.ts"`, `"ABC"`, a 2001-char excerpt, `"source"`, `"/abs"`, `"synced"`, `"deadbeef"`),
  not just happy paths.
- **Two small corrections made during self-review, before the commit:**
  1. Import list was reordered alphabetically to match Biome's `organizeImports` assist convention.
  2. Dropped a custom regex error message on `isoTimestampSchema` so every regex in the file is
     uniform and the schema matches the brief's literal definition byte-for-byte. Validation
     behavior is unchanged.
- Re-ran the full check suite after both edits — still all green.

## Issues or concerns

None blocking. One note for whoever picks up the next task: `packages/contracts/package.json`
declares `exports: { ".": "./src/index.ts" }`, but `src/index.ts` is still `export {};` and the
brief did not ask me to touch it. Whatever task wires the package entry point needs to re-export
the schemas there (or the barrel is deliberately deferred) — otherwise `import { … } from
"@codehaven/contracts"` resolves to an empty module.
