# Task 1 report — Extension manifest, build pipeline, and bundle

**Status:** DONE_WITH_CONCERNS (the work is complete and green; three deviations from the brief
were unavoidable and are documented below, and one real defect was found in the manifest for CP1.5)

**Commit:** `5de7fed feat(extension): add the extension manifest and bundle pipeline`
(branch `feature/cp1-foundation`, one commit, working tree clean)

## What I implemented

1. **The extension manifest** — `apps/desktop-extension/package.json` rewritten as both the VS Code
   extension manifest and the workspace package manifest, exactly as the brief specifies:
   `main` → `./dist/extension.js`, `engines.vscode` → `^1.140.0`, an activity-bar container
   (`codehaven`), one tree view (`codehaven.collaboration`), four commands, one configuration
   property (`codehaven.bridge.sessionFilePath`), the `view/title` menu, and the `build` / `watch` /
   `typecheck` scripts. The `exports` map is untouched, so the integration suite still imports the
   bridge client through the package.
2. **The build pipeline** — `apps/desktop-extension/tsconfig.json` now emits to `dist/tsc` (esbuild
   owns `dist/extension.js`) and sets `"types": ["node", "vscode"]` (TypeScript 6 no longer
   auto-includes `@types`, so without it the `vscode` module is untyped).
   `apps/desktop-extension/esbuild.config.mjs` exports the esbuild `options` object and builds only
   when it is the entry point (`pathToFileURL` guard), so the test can import it safely.
3. **The bundle test** — `apps/desktop-extension/test/bundle.test.ts` builds the real bundle with the
   shipped options and asserts: the output is non-empty and contains `require("vscode")`; the output
   does not contain `@codehaven/contracts`; the output resolves no package at runtime.
4. **The contracts addition** — `BRIDGE_SESSION_FILE_NAME` and `bridgeSessionDirectoryName()` in
   `packages/contracts/src/bridge.ts`, re-exported from the barrel, with the barrel's expected export
   list updated and two new tests in `packages/contracts/test/bridge.test.ts`.

## Deviations from the brief (all necessary, all documented)

| # | Deviation | Why |
|---|---|---|
| 1 | Added `apps/desktop-extension/src/extension.ts` (a stub) | The plan assigns this file to Task 5, but Task 1's own acceptance criteria are unsatisfiable without it: Step 6 requires `pnpm --filter @codehaven/desktop-extension build` to exit 0 and produce `dist/extension.js`, and the bundle test requires `require("vscode")` in the output. The stub imports `vscode` **as a value** (a type-only import is erased by esbuild, so the bundle would lose `require("vscode")`) and imports `@codehaven/contracts` so the "the workspace package must be bundled" assertion has teeth. Task 5 replaces the file body. |
| 2 | Added `allowBuilds: { esbuild: true }` to `pnpm-workspace.yaml` | pnpm 12 fails the install with `ERR_PNPM_IGNORED_BUILDS` (strictDepBuilds defaults to true) as soon as a dependency has a postinstall script. Without this, `pnpm install --frozen-lockfile` — the repo's documented CI install — exits 1. esbuild's script is the reviewed, expected one. |
| 3 | Added `"allowJs": true` to `tsconfig.test.json` | The brief's test imports `../esbuild.config.mjs`. TypeScript refuses to read a JavaScript module without this flag (TS7016). The alternative (a hand-written `esbuild.config.d.mts`) would duplicate the config's shape and could drift; `allowJs` infers the types from the config itself. |

Two smaller, test-side accommodations inside `test/bundle.test.ts`:
- `absWorkingDir` is overridden to the package directory, because the build script runs there while
  the test runs from the repository root, and esbuild resolves the relative `entryPoints` against
  the working directory.
- `logLevel: "silent"` keeps the test output pristine.
- The options are passed as `as BuildOptions`: esbuild's `build()` demands the literal union types,
  which a plain `.mjs` object does not carry.

## The one place the brief's literal wording could not hold

The brief says: "Assert the output does not contain the string `node_modules`". esbuild annotates
every bundled file with its path (`// ../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/...`), and
pnpm's store layout puts every package under `node_modules`. The literal string check therefore fails
on a correct bundle — 95 hits, all of them esbuild's own path annotations, none of them code.

The test keeps the brief's intent ("no dependency is left to be resolved at runtime") and asserts it
precisely: esbuild's path comments are stripped, the remaining code must contain no `node_modules`,
and every `require(...)` in the bundle must target a Node builtin or `vscode`. The brief's other two
assertions are unchanged and literal.

## Testing

### RED — the test failed before the implementation

```
$ node --test apps/desktop-extension/test/bundle.test.ts
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/apps/desktop-extension/esbuild.config.mjs' imported from /home/stanley/Projects/CodeHaven/apps/desktop-extension/test/bundle.test.ts
    at finalizeResolution (node:internal/modules/esm/resolve:272:11)
    ...
    code: 'ERR_MODULE_NOT_FOUND',
✖ apps/desktop-extension/test/bundle.test.ts (195.472478ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
EXIT=1
```

Expected: the brief's Step 2 expects exactly this — `ERR_MODULE_NOT_FOUND` for `../esbuild.config.mjs`.

(The devDependencies were installed before this run, so the failure is the missing config module and
not a missing `esbuild` package.)

### GREEN — after the implementation

```
$ node --test apps/desktop-extension/test/bundle.test.ts
✔ the bundle keeps vscode external (114.854454ms)
✔ the bundle carries the workspace package instead of resolving it (105.451866ms)
✔ the bundle leaves no dependency to resolve at runtime (98.492236ms)
ℹ tests 3
ℹ pass 3
ℹ fail 0
EXIT=0
```

### The checks

```
$ node --test apps/desktop-extension/test/bundle.test.ts        # 3 pass, 0 fail
$ pnpm --filter @codehaven/desktop-extension build              # dist/extension.js 755.2kb, exit 0
$ pnpm typecheck                                                # tsc --build && tsc -p tsconfig.test.json, exit 0
$ pnpm test                                                     # 211 tests, 210 pass, 1 skipped (pre-existing root-only test), 0 fail
$ pnpm lint                                                     # biome check --formatter-enabled=false ., exit 0
$ pnpm format:check                                             # biome format ., exit 0
$ pnpm test:integration                                         # 19 pass, 0 fail
$ pnpm test:e2e                                                 # 0 tests, exit 0
$ pnpm build                                                    # tsc --build, exit 0
```

### Mutation check (the test has teeth)

Rebuilding with `external: ["vscode", "@codehaven/contracts"]` puts `@codehaven/contracts` back into
the bundle (the assertion fails), and rebuilding with `external: [..., "zod"]` leaves
`require("zod")` in the bundle (the runtime-resolution assertion fails). Both regressions are caught.

## Files changed

| File | Change |
|---|---|
| `apps/desktop-extension/package.json` | rewritten as the extension manifest + workspace manifest |
| `apps/desktop-extension/tsconfig.json` | `dist/tsc` output, `"types": ["node", "vscode"]` |
| `apps/desktop-extension/esbuild.config.mjs` | new — the bundler options and the entry-point guard |
| `apps/desktop-extension/src/extension.ts` | new — the stub entry point (deviation 1) |
| `apps/desktop-extension/test/bundle.test.ts` | new — the bundle test |
| `packages/contracts/src/bridge.ts` | `BRIDGE_SESSION_FILE_NAME`, `bridgeSessionDirectoryName()` |
| `packages/contracts/src/index.ts` | re-exports both |
| `packages/contracts/test/bridge.test.ts` | two new tests |
| `packages/contracts/test/index.test.ts` | the barrel's expected export list |
| `pnpm-lock.yaml` | `@types/vscode` 1.140.0 and `esbuild` 0.28.2 for the extension package |
| `pnpm-workspace.yaml` | `allowBuilds` for esbuild (deviation 2) |
| `tsconfig.test.json` | `allowJs` (deviation 3) |

## Self-review findings (fixed before the commit)

- Biome's `useImportType` wanted the `vscode` import turned into `import type` — which esbuild
  erases, so the bundle would have lost `require("vscode")` and the test would have failed. The stub
  uses `vscode` as a value instead.
- Biome's import sorting and JSON formatting were applied (`biome check --write`), which reordered
  two import lines in `esbuild.config.mjs` and expanded the manifest's inline objects. Semantics are
  unchanged.
- `result.outputFiles` is `| undefined` and `noUncheckedIndexedAccess` is on, so the output file is
  looked up defensively.

## Concerns

1. **The manifest makes VS Code load a CommonJS bundle as an ES module.** The editor decides in
   `vscode/src/vs/workbench/api/common/extHostExtensionService.ts:1092`:
   `_isESM` is true when the extension's `type` is `module` and the entry point does not end in
   `.cjs`. With `"type": "module"` and `main: ./dist/extension.js`, the extension host takes the
   `import()` path (`vscode/src/vs/workbench/api/node/extHostExtensionService.ts:205`), Node parses
   the bundle as ESM, and its `require("vscode")` has no `require` in scope. The brief specifies both
   the manifest and the CJS bundle, so I implemented them as written; the editor-hosted smoke test is
   CP1.5's job. The cheap remedies are: emit `dist/package.json` with `{"type":"commonjs"}` next to
   the bundle, or name the bundle `dist/extension.cjs`, or build ESM.
2. The plan's Task 5 re-runs this bundle test. It keeps passing with the current assertions: the
   real entry point imports `@codehaven/contracts` (bundled) and `vscode` (external), and zod is
   bundled, so no package is left to resolve at runtime.
3. `src/extension.ts` is a stub today; Task 5 must replace its body (it currently pushes one empty
   disposable so that activation is a clean no-op).

## Report path

`/home/stanley/Projects/CodeHaven/.superpowers/sdd/2026-10-20-cp1-extension-shell/task-1-report.md`

---

# Fix report — task review findings

**Commit:** `db87c2a fix(extension): load the bundle as CommonJS and fix the activity bar icon`
(on top of the controller's `09974b7 docs: fix the extension bundle name and activity bar icon in the
CP1.3 plan`, which amended the plan to match)

## Finding 1 (critical) — the manifest could not be loaded by the editor

**Changed**

- `apps/desktop-extension/package.json`: `"main": "./dist/extension.js"` → `"main": "./dist/extension.cjs"`.
- `apps/desktop-extension/esbuild.config.mjs`: `outfile: "dist/extension.js"` → `outfile: "dist/extension.cjs"`.
- `apps/desktop-extension/test/bundle.test.ts`: the temp outfile is now `…-bundle.cjs` and the output
  lookup matches `.cjs`; added the regression guard the review asked for:

  ```ts
  test("the manifest's entry point loads as CommonJS", () => {
    assert.ok(
      manifest.main.endsWith(".cjs") || manifest.type !== "module",
      "the entry point must load as CommonJS",
    );
  });
  ```

  The manifest is read from the package's own `package.json`, so the guard watches the file the editor
  reads.

**Covering tests:** `node --test apps/desktop-extension/test/bundle.test.ts` (4 pass) — the new guard
plus the unchanged bundle assertions (`require("vscode")` present, `@codehaven/contracts` absent, no
dependency resolved at runtime).

**The guard has teeth** (mutation check — the manifest temporarily reverted to `.js`):

```
✖ the manifest's entry point loads as CommonJS (1.552596ms)
✔ the bundle keeps vscode external
✔ the bundle carries the workspace package instead of resolving it
✔ the bundle leaves no dependency to resolve at runtime
ℹ tests 4
ℹ pass 3
ℹ fail 1
```

**The bundle really loads as CommonJS** — the built artifact, required the way the editor requires it
(with the editor's `vscode` module stubbed):

```
$ node -e "const Module=require('module');const load=Module._load;Module._load=function(r){return r==='vscode'?{workspace:{isTrusted:true}}:load.apply(this,arguments)};const e=require('./dist/extension.cjs');console.log('exports:',Object.keys(e));console.log('activate is a function:',typeof e.activate==='function');"
exports: [ 'activate', 'defaultSessionFilePath' ]
activate is a function: true
```

## Finding 2 (important) — the activity-bar icon was a file path

**Changed:** `apps/desktop-extension/package.json`: the view container's `"icon": "organization"` →
`"icon": "$(organization)"`, the `$(name)` form the editor's `ThemeIcon.fromString` matches. A bare
string is read as a path relative to the extension, and no such file exists.

**Covering test:** the manifest is parsed by the bundle test, and Task 5's manifest test asserts the
contributed ids and codicon references.

## Finding 3 (minor) — the esbuild options were untyped

**Changed:** `apps/desktop-extension/esbuild.config.mjs` now carries
`/** @type {import("esbuild").BuildOptions} */` above the exported `options`, and
`apps/desktop-extension/test/bundle.test.ts` no longer needs the `as BuildOptions` cast (the
`import { type BuildOptions, build } from "esbuild"` import is gone).

**The annotation is load-bearing** — removing it and running the test project's typecheck reproduces
the old error, with it the project compiles:

```
$ sed -i '/@type {import("esbuild").BuildOptions}/d' apps/desktop-extension/esbuild.config.mjs
$ tsc -p tsconfig.test.json
apps/desktop-extension/test/bundle.test.ts(20,30): error TS2345: Argument of type '{ … format: string; … }' is not assignable to parameter of type 'SameShape<BuildOptions, BuildOptions>'.
    Types of property 'format' are incompatible.
      Type 'string' is not assignable to type 'Format'.
WITHOUT_ANNOTATION_EXIT=2

$ # annotation restored
$ tsc -p tsconfig.test.json
WITH_ANNOTATION_EXIT=0
```

## Finding 4 (minor) — the session file name was defined twice

**Changed:** `apps/local-agent-bridge/src/session-file.ts` no longer defines
`SESSION_FILE_NAME = "session.json"`. It imports the contracts constant and re-exports it under the
bridge's name, so `apps/local-agent-bridge/src/main.ts` (which imports `SESSION_FILE_NAME` from this
module and is outside this task's file ownership) keeps working:

```ts
import {
  type BridgeSessionFile,
  bridgeSessionFileSchema,
  BRIDGE_SESSION_FILE_NAME as SESSION_FILE_NAME,
} from "@codehaven/contracts";

/**
 * The name of the session file inside the session directory.
 *
 * The convention lives in the contracts, so the bridge and the extension
 * cannot drift apart.
 */
export { SESSION_FILE_NAME };
```

There is now exactly one `"session.json"` definition in the source tree, in
`packages/contracts/src/bridge.ts`.

**Covering tests:** `node --test "apps/local-agent-bridge/test/*.test.ts"` (43 pass, 1 pre-existing
root-only skip) — `apps/local-agent-bridge/test/session-file.test.ts` writes and removes the session
file through the bridge's own helper, and the desktop extension's client test reads it back.

## Commands and output

```
$ node --test apps/desktop-extension/test/bundle.test.ts
ℹ tests 4
ℹ pass 4
ℹ fail 0

$ node --test "apps/local-agent-bridge/test/*.test.ts"
ℹ tests 44
ℹ pass 43
ℹ fail 0
ℹ skipped 1        (pre-existing: the platform has no user id)

$ pnpm typecheck          # tsc --build && tsc -p tsconfig.test.json   → exit 0
$ pnpm test               # 212 tests, 211 pass, 1 skipped (pre-existing) → exit 0
$ pnpm test:integration   # 19 pass                                     → exit 0
$ pnpm lint               # biome check --formatter-enabled=false .      → exit 0
$ pnpm format:check       # biome format .                               → exit 0
$ pnpm build              # tsc --build                                 → exit 0

$ pnpm --filter @codehaven/desktop-extension build
  dist/extension.cjs      755.2kb
  dist/extension.cjs.map    1.4mb
→ exit 0
```

## Concerns

- None outstanding. The manifest/bundle pair now matches the editor's loading rules, the icon is a
  codicon reference, the config carries esbuild's own types, and the session file name has a single
  definition in the contracts.
- Task 5's `manifest.test.ts` (per the amended plan) asserts `main` is `./dist/extension.cjs` and
  adds the same `type`/`main` loadability guard; the bundle test here already carries that guard,
  so the two agree.

