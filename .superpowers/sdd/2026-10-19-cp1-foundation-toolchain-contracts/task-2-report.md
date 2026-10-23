# Task 2 Report — Identifier and path schemas (`packages/contracts/src/ids.ts`)

**Status:** DONE
**Commit:** `1628a7b` — feat(contracts): add identifier and repository path schemas
**Branch:** `feature/cp1-foundation`

## What I implemented

### `packages/contracts/src/ids.ts` (new, 54 lines)

Exports exactly the names the brief's Interfaces section fixes:

- `uuidSchema` — `z.string().regex(UUID_PATTERN, "must be a lowercase canonical UUID")` with
  `UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/`
  (lowercase canonical UUID only — uppercase, braced and unhyphenated forms are rejected).
- Eight branded domain schemas, each `uuidSchema.brand<"<Name>">()`:
  `userIdSchema` (`'UserId'`), `deviceIdSchema` (`'DeviceId'`), `workspaceIdSchema` (`'WorkspaceId'`),
  `sessionIdSchema` (`'SessionId'`), `laneIdSchema` (`'LaneId'`), `planStepIdSchema` (`'PlanStepId'`),
  `eventIdSchema` (`'EventId'`), `snapshotIdSchema` (`'SnapshotId'`).
- Eight matching types, each `export type <Name> = z.infer<typeof <name>Schema>;`:
  `UserId`, `DeviceId`, `WorkspaceId`, `SessionId`, `LaneId`, `PlanStepId`, `EventId`, `SnapshotId`.
- `repoRelativePathSchema` — `z.string().min(1).max(1024)` with a **single** `.refine()` whose predicate
  requires ALL of: no character with code point `< 0x20`; no `\`; does not start with `/`;
  does not match `/^[A-Za-z]:/`; no `/`-split segment equal to `""`, `"."` or `".."`.
  Message: `"must be a repository-relative path"`.
- `workspaceIdentitySchema` — `z.strictObject({ workspaceId: workspaceIdSchema, repositoryRoot: z.string().min(1).max(4096).refine((v) => v.startsWith("/") || /^[A-Za-z]:[\\/]/.test(v), "must be an absolute path") })`.

No `enum`, no `namespace`, no parameter properties. No new dependencies (`zod` 4.6.7 already present).
No barrel file created; `packages/contracts/src/index.ts` was **not** touched (see Concerns).

### `packages/contracts/test/ids.test.ts` (new, 48 lines)

Five `node:test` cases covering every assertion the brief lists: canonical UUID accepted;
uppercase / braced / unhyphenated UUIDs rejected; `src/index.ts` accepted; eight unsafe paths rejected
(`../../etc/passwd`, `/etc/passwd`, `C:\Windows\system32`, `src/../../secret`, `src//index.ts`, `src/`,
`src/\u0000index.ts`, `"a".repeat(1025)`); `workspaceIdentitySchema` accepts an absolute
`repositoryRoot` and rejects a relative one.

## TDD Evidence

### RED — `node --test packages/contracts/test/ids.test.ts`

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/packages/contracts/src/ids.ts'
  imported from /home/stanley/Projects/CodeHaven/packages/contracts/test/ids.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
  code: 'ERR_MODULE_NOT_FOUND',
  url: 'file:///home/stanley/Projects/CodeHaven/packages/contracts/src/ids.ts'
✖ packages/contracts/test/ids.test.ts (55.11214ms)
ℹ tests 1  ℹ pass 0  ℹ fail 1
```

Expected: the source module did not exist yet, so the import could not resolve.

### GREEN — `node --test packages/contracts/test/ids.test.ts`

```
✔ userIdSchema accepts a lowercase canonical UUID (0.799843ms)
✔ userIdSchema rejects non-canonical UUIDs (0.241878ms)
✔ repoRelativePathSchema accepts a repo-relative path (0.27584ms)
✔ repoRelativePathSchema rejects unsafe paths (0.337244ms)
✔ workspaceIdentitySchema requires an absolute repository root (1.107145ms)
ℹ tests 5  ℹ suites 0  ℹ pass 5  ℹ fail 0  ℹ cancelled 0  ℹ skipped 0  ℹ todo 0
```

### Package checks — `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

```
$ tsc --build && tsc -p tsconfig.test.json          (no output, exit 0)
$ node --test "packages/*/test/**/*.test.ts"
✔ userIdSchema accepts a lowercase canonical UUID
✔ userIdSchema rejects non-canonical UUIDs
✔ repoRelativePathSchema accepts a repo-relative path
✔ repoRelativePathSchema rejects unsafe paths
✔ workspaceIdentitySchema requires an absolute repository root
✔ zod is resolvable and validates
ℹ tests 6  ℹ pass 6  ℹ fail 0
$ biome lint .          → Found 1 info (pre-existing biome.json "recommended" deprecation), exit 0
$ biome format .        → No fixes applied, exit 0
```

Verified exit codes individually: `typecheck:0 test:0 lint:0 format:check:0`. Output is pristine —
no warnings from the test run; the single Biome "info" is a pre-existing `biome.json` config
deprecation from Task 1, not from my files.

## Files changed

- `packages/contracts/src/ids.ts` (new)
- `packages/contracts/test/ids.test.ts` (new)

Nothing else was created, modified or deleted (`git status --porcelain` shows only these two files
before commit).

## Self-review findings

1. **Biome rejected a control-character regex.** The obvious implementation of the "< 0x20" condition
   (`/[\u0000-\u001f]/`) trips Biome's `lint/suspicious/noControlCharactersInRegex`; `[\x00-\x1f]` and
   `new RegExp("[\\u0000-\\u001f]")` were probed and the hex form is flagged too. Fixed by expressing
   the condition directly as the brief words it — code point comparison — via
   `const hasControlCharacter = (value: string): boolean => [...value].some((c) => (c.codePointAt(0) ?? 0) < 0x20);`
   Semantics are identical to the brief (any code point `< 0x20` rejected, including NUL).
   *Deviation from the brief's literal wording: none in behavior; only the mechanism differs.*
2. **Brand types verified to be real and distinct.** A temporary type-level probe
   (`packages/contracts/test/__brand-probe.ts`, created and deleted during review, never committed)
   confirmed with `@ts-expect-error` that a plain `string` is not assignable to `UserId`, and a
   `UserId` is not assignable to `DeviceId`, while `userIdSchema.parse(...)` yields an assignable
   `UserId`. `pnpm typecheck` passed with the probe present.
3. **Format.** `pnpm format` was run once (2 files fixed — mine only); `format:check` is clean
   afterwards and no tracked file outside my two was touched.
4. **Discipline.** No helper beyond the one predicate the refine needs, no barrel file, no
   speculative options, no extra exported names beyond the brief's list, no dependency changes.

## Issues / concerns

- **Package-root re-export not done, by instruction.** The brief's Interfaces section says later
  tasks import these names "from `../src/ids.ts` and from the package root", but its Files section
  names only the two files above, and my instructions say to touch no file the brief does not name
  and add no barrel file. `packages/contracts/src/index.ts` is still `export {};`, so the package
  root does **not** yet re-export these names. If a later task expects `import { userIdSchema } from "@codehaven/contracts"`,
  someone must add `export * from "./ids.ts";` to `src/index.ts` — a one-line change to a file this
  task was told not to touch. Flagging rather than guessing.
- The pre-existing `biome.json` "recommended" field deprecation notice remains (Task 1's file, out of
  scope here).
