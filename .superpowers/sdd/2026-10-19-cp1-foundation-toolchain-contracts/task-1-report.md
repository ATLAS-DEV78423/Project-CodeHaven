# Task 1 Report — Platform toolchain and workspace skeleton

Plan: `docs/superpowers/plans/2026-10-19-cp1-foundation-toolchain-contracts.md`
Branch: `feature/cp1-foundation`
Commit: `3ffd9ef` — `chore: establish platform toolchain and workspace skeleton`

## What I implemented

The buildable platform skeleton for the CodeHaven monorepo, exactly as the brief specifies:

- **Workspace root** — `package.json` (name `codehaven`, private, ESM, `packageManager: pnpm@12.14.0`, `engines.node >= 26.7.0`, the seven stable scripts, devDeps `@biomejs/biome 2.5.15` / `@types/node 26.6.5` / `typescript 6.0.3` pinned exactly), `pnpm-workspace.yaml` (`packages/*`, `apps/*`, `tests/*`).
- **TypeScript project references** — `tsconfig.base.json` (strict, `nodenext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions` + `rewriteRelativeImportExtensions`, composite/declaration/sourceMap), `tsconfig.json` as the solution file (`files: []`, one reference to `packages/contracts`), `tsconfig.test.json` as the `noEmit` typecheck of unit + integration test sources.
- **`packages/contracts` leaf** — `package.json` (`@codehaven/contracts`, `exports`/`types` → `./src/index.ts`, `zod 4.6.7` as the only runtime dependency), `tsconfig.json` (`rootDir: src`, `outDir: dist`), `src/index.ts` = `export {}` placeholder (Task 8 replaces it — no contract sources were created, per the brief).
- **`tests/integration`** — workspace package `@codehaven/integration-tests` depending on `@codehaven/contracts` via `workspace:*`.
- **Biome** — `biome.json`: formatter (2-space, line width 100), linter with recommended rules, `organizeImports` assist, and excludes for `vscode/`, `.graphify/`, `pnpm-lock.yaml`, `dist/`, `node_modules/`.
- **CI** — `.github/workflows/ci.yml`: checkout → pnpm 12.14.0 → Node 26 (pnpm cache) → `pnpm install --frozen-lockfile` → lint → format:check → typecheck → test → test:integration → test:e2e → build.
- **`LOOPS.md`** — the bounded plan → implement → review → verify loop, verbatim from the brief.
- **`.gitignore`** — appended `node_modules/`, `dist/`, `*.tsbuildinfo`, `.pnpm-store/`, `.superpowers/`; existing entries kept.
- **Root `AGENTS.md`** — "Planned toolchain" replaced by "Toolchain" (the seven real commands, Biome is the only linter/formatter, `node --test` is the only test runner, the editor fork stays outside the workspace/scan/build); reference links extended with this plan's path; new "Current checkpoint" section recording CP1 with CP1.1 + CP1.2 in progress. The "Architecture constraints" section was not touched.

The seven stable commands are produced and working: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`.

## TDD Evidence

### RED — before implementation (test files written, no workspace yet)

Command:

```
node --test "packages/*/test/**/*.test.ts"
```

Output (tail):

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'zod' imported from
/home/stanley/Projects/CodeHaven/packages/contracts/test/smoke.test.ts
    code: 'ERR_MODULE_NOT_FOUND'
✖ packages/contracts/test/smoke.test.ts (115.540807ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Exit code: 1

Command:

```
node --test "tests/integration/**/*.test.ts"
```

Output (tail):

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@codehaven/contracts' imported from
/home/stanley/Projects/CodeHaven/tests/integration/smoke.test.ts
    code: 'ERR_MODULE_NOT_FOUND'
✖ tests/integration/smoke.test.ts (98.698859ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Exit code: 1

Why the failure was expected: the smoke tests existed but the workspace they need did not — no
manifest, no installed `zod`, no `@codehaven/contracts` package, no workspace link. The two
failures are exactly the two properties Task 1 must deliver: zod must resolve inside the leaf
package, and the contracts package must resolve across the workspace boundary.

### GREEN — after the workspace skeleton and `pnpm install`

Command: `pnpm test`

```
$ node --test "packages/*/test/**/*.test.ts"
✔ zod is resolvable and validates (2.049171ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
```

Exit code: 0

Command: `pnpm test:integration`

```
$ node --test "tests/integration/**/*.test.ts"
✔ the contracts package resolves across the workspace boundary (0.897505ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
```

Exit code: 0

### Full check set (Step 7) — final run against the committed tree

```
pnpm lint          -> 0   (1 info: Biome's deprecation notice for the brief's `rules.recommended` key)
pnpm format:check  -> 0   (Checked 12 files, no fixes applied)
pnpm typecheck     -> 0   (tsc --build && tsc -p tsconfig.test.json)
pnpm test          -> 0   (1 pass)
pnpm test:integration -> 0 (1 pass)
pnpm test:e2e      -> 0   (0 tests — no e2e suite yet; Node's runner exits 0 on an empty glob)
pnpm build         -> 0   (emits packages/contracts/dist)
```

Also verified: `pnpm install --frozen-lockfile` exits 0 (what CI runs), and the lockfile records
all three importers — root, `packages/contracts` (zod 4.6.7), `tests/integration`
(`@codehaven/contracts` → `link:../../packages/contracts`).

`git status --porcelain` after the commit: 0 lines (clean).

## Files changed

| File | Change |
|---|---|
| `package.json` | created — root manifest, seven scripts, pinned devDeps |
| `pnpm-workspace.yaml` | created — workspace globs |
| `pnpm-lock.yaml` | created by `pnpm install` (committed, as the brief's `git add` list specifies) |
| `tsconfig.base.json` | created — shared compiler options |
| `tsconfig.json` | created — solution file, references `packages/contracts` |
| `tsconfig.test.json` | created — `noEmit` typecheck of test sources |
| `biome.json` | created — formatter + linter config (2 deviations, see below) |
| `.github/workflows/ci.yml` | created — CI pipeline |
| `.gitignore` | modified — appended toolchain output entries |
| `LOOPS.md` | created — project loop |
| `AGENTS.md` | modified — toolchain, layout, reference links, current checkpoint |
| `packages/contracts/package.json` | created — leaf package manifest |
| `packages/contracts/tsconfig.json` | created — package tsconfig |
| `packages/contracts/src/index.ts` | created — `export {}` placeholder |
| `packages/contracts/test/smoke.test.ts` | created — zod resolution smoke test |
| `tests/integration/package.json` | created — integration test workspace package |
| `tests/integration/smoke.test.ts` | created — cross-package resolution smoke test |

## Deviations from the brief (deliberate, both in `biome.json`)

The brief's `biome.json` cannot satisfy the brief's own Step 7 acceptance criterion
("every command exits 0") in this repository, so two lines differ:

1. **`!.opencode` added to `files.includes`.**
   The pre-existing, tracked file `.opencode/plugins/memorix.js` (a vendored Memorix plugin,
   not platform source) is written in single quotes and is not Biome-formatted. With the brief's
   exact config, `pnpm format:check` reported it as unformatted and exited 1, and `pnpm lint`
   reported 12 `noUnusedFunctionParameters` warnings against that vendored file. The alternatives
   were to reformat a file outside this task's scope (which would put an unlisted file in the
   commit and leave the tree dirty) or to exclude it. I excluded it: `.opencode/` is agent
   tooling, not platform source, and Biome must not rewrite it on every upstream-ish edit.
   `pnpm format:check` now exits 0 and `pnpm lint` reports no findings in platform code.

2. **Folder-ignore patterns use Biome's current form** — `!vscode` instead of `!vscode/**`,
   `!.graphify` instead of `!.graphify/**`, `!**/dist` instead of `!**/dist/**`,
   `!**/node_modules` instead of `!**/node_modules/**`. Biome 2.5.15 flags the brief's `/**` forms
   with `lint/suspicious/useBiomeIgnoreFolder` ("Incorrect usage of ignore a folder found… use
   `!**/node_modules` instead"), i.e. the brief's own config draws lint findings on itself. This
   is Biome's own safe fix and is behaviour-identical in 2.5.15 (verified: Biome still checks 12
   files; `vscode/`, `.graphify/`, `dist/` and `node_modules/` are all still excluded).

I kept `"rules": { "recommended": true }` exactly as the brief specifies. Biome 2.5.15 prints a
deprecation notice for it (`Use preset instead`) — it is an `info` diagnostic, not a failure, and
the pinned version still honours it. `biome migrate` rewrites it to `preset: "none"`, which
changes semantics, so I did not run it. Migrating to `preset: "recommended"` is a safe follow-up
whenever the plan moves off Biome 2.5.x.

## Self-review findings

- **Completeness** — every file the brief lists exists with the specified content; the seven
  commands all exist and exit 0; `@codehaven/contracts` resolves from `tests/integration`; no
  contract source files were created (Task 8 owns them); no dependency, script, or extra file was
  added beyond the brief's list.
- **Quality** — names match the brief verbatim; no placeholders or TODO text beyond the intended
  `export {}`; the CI workflow's `pnpm install --frozen-lockfile` was validated locally against
  the committed lockfile.
- **Discipline (YAGNI)** — no `apps/*` scaffolding (the plan explicitly rules it out for CP1),
  no test framework, no ESLint/Prettier, no `apps/*` or `tasks/` directories, no README
  boilerplate.
- **Testing** — the two smoke tests assert real behavior (zod validates a string; the workspace
  package resolves across a package boundary), and they were red before implementation and green
  after. Test output is pristine: no warnings, no skipped tests.
- **Plan focus classes** — the diff contains no secrets, no source uploads, no authorization
  surface, and no process execution; the CI workflow uses no secrets.
- **Minor, not fixed:** `.gitignore` now contains `node_modules/` twice (the original file
  already had it, and the brief's append list repeats it). Harmless — git ignores the duplicate —
  and I kept it rather than silently editing the brief's list.

## Issues or concerns

- The two `biome.json` deviations above are the only places where I did not use the brief's
  literal file content. Both are documented above and in the commit's file itself; a reviewer who
  prefers the literal brief should instead reformat `.opencode/plugins/memorix.js` in a separate
  commit and add that file to the Task 1 commit's scope.
- `pnpm lint` prints one Biome deprecation notice for the brief's `rules.recommended` key. It is
  informational only, does not fail the command or CI, and disappears when the plan moves past
  Biome 2.5.x.
- `packages/contracts` publishes `exports` → `./src/index.ts`, so consumers execute TypeScript
  source directly via Node 26's native type stripping (this is what makes the integration smoke
  test pass). `pnpm build` still emits `dist/` for the package's own build step; the emitted
  JavaScript is not yet wired to the `exports` map. That is the brief's design — flagged only so
  a later task can revisit it if the package is ever published or consumed by a non-Node runtime.
