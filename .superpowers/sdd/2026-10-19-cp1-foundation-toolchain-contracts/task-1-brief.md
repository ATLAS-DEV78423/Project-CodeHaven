### Task 1: Platform toolchain and workspace skeleton

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `tsconfig.json`, `tsconfig.test.json`, `biome.json`, `.github/workflows/ci.yml`, `LOOPS.md`
- Modify: `.gitignore`
- Create: `packages/contracts/package.json`, `packages/contracts/tsconfig.json`, `packages/contracts/src/index.ts`, `packages/contracts/test/smoke.test.ts`
- Create: `tests/integration/package.json`, `tests/integration/smoke.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: the seven stable commands (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`); the workspace package name `@codehaven/contracts`; a resolvable package import from `tests/integration`.

- [ ] **Step 1: Write the failing smoke tests**

`packages/contracts/test/smoke.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";

test("zod is resolvable and validates", () => {
  assert.equal(z.string().parse("ok"), "ok");
});
```

`tests/integration/smoke.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import * as contracts from "@codehaven/contracts";

test("the contracts package resolves across the workspace boundary", () => {
  assert.ok(contracts);
});
```

- [ ] **Step 2: Create the workspace manifests and configs**

`package.json` (root):

```json
{
  "name": "codehaven",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@12.14.0",
  "engines": { "node": ">=26.7.0" },
  "scripts": {
    "lint": "biome lint .",
    "format": "biome format --write .",
    "format:check": "biome format .",
    "typecheck": "tsc --build && tsc -p tsconfig.test.json",
    "test": "node --test \"packages/*/test/**/*.test.ts\"",
    "test:integration": "node --test \"tests/integration/**/*.test.ts\"",
    "test:e2e": "node --test \"tests/e2e/**/*.test.ts\"",
    "build": "tsc --build"
  },
  "devDependencies": {
    "@biomejs/biome": "2.5.15",
    "@types/node": "26.6.5",
    "typescript": "6.0.3"
  }
}
```

`pnpm-workspace.yaml`:

```yaml
packages:
  - "packages/*"
  - "apps/*"
  - "tests/*"
```

`tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "moduleDetection": "force",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "rewriteRelativeImportExtensions": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "composite": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  }
}
```

`tsconfig.json` (root solution file):

```json
{
  "files": [],
  "references": [{ "path": "packages/contracts" }]
}
```

`tsconfig.test.json`:

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": false,
    "declaration": false,
    "declarationMap": false,
    "types": ["node"]
  },
  "include": ["packages/*/test/**/*.ts", "tests/**/*.ts"]
}
```

`packages/contracts/package.json`:

```json
{
  "name": "@codehaven/contracts",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "types": "./src/index.ts",
  "scripts": { "build": "tsc --build" },
  "dependencies": { "zod": "4.6.7" },
  "devDependencies": {
    "@types/node": "26.6.5",
    "typescript": "6.0.3"
  }
}
```

`packages/contracts/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "include": ["src/**/*.ts"]
}
```

`tests/integration/package.json`:

```json
{
  "name": "@codehaven/integration-tests",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

`biome.json`:

```json
{
  "$schema": "https://biomejs.dev/schemas/2.5.15/schema.json",
  "files": {
    "includes": [
      "**",
      "!vscode",
      "!vscode/**",
      "!.graphify",
      "!.graphify/**",
      "!pnpm-lock.yaml",
      "!**/dist/**",
      "!**/node_modules/**"
    ]
  },
  "formatter": {
    "enabled": true,
    "indentStyle": "space",
    "indentWidth": 2,
    "lineWidth": 100
  },
  "linter": { "enabled": true, "rules": { "recommended": true } },
  "assist": { "actions": { "source": { "organizeImports": "on" } } }
}
```

`.github/workflows/ci.yml`:

```yaml
name: ci

on:
  push:
  pull_request:

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 12.14.0
      - uses: actions/setup-node@v4
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
      - run: pnpm format:check
      - run: pnpm typecheck
      - run: pnpm test
      - run: pnpm test:integration
      - run: pnpm test:e2e
      - run: pnpm build
```

`packages/contracts/src/index.ts` (placeholder until Task 8):

```ts
export {};
```

`.gitignore` — append (keep the existing entries):

```text
node_modules/
dist/
*.tsbuildinfo
.pnpm-store/
.superpowers/
```

- [ ] **Step 3: Write `LOOPS.md`**

Create `LOOPS.md` at the repo root with a `# Project loops` heading and one entry:

```markdown
## Plan → implement → review → verify

One bounded pass over one task of the current implementation plan.

Prompt:
> Implement exactly one task from the plan in this repository. Run the plan's narrow test, then the full check set (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm build`), fix what fails, and commit with a conventional commit message. Review the diff for secrets, source uploads, authorization gaps, and unsafe process execution. Stop when the task's tests pass and the commit exists, or when the same failure survives three attempts — then report the blocker instead of guessing.
```

- [ ] **Step 4: Update the root `AGENTS.md`**

Edit the root `AGENTS.md` so its "Planned toolchain" section reflects reality instead of intent: replace it with the actual commands (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`), state that Biome is the only linter/formatter and that `node --test` is the only test runner, link `references and planning/development-roadmap-and-checkpoints.md`, `references and planning/architecture-blueprint.md`, and this plan's path, and record the current checkpoint as CP1 (CP1.1 + CP1.2 in progress). Do not change the "Architecture constraints" section.

- [ ] **Step 5: Install dependencies**

Run: `pnpm install`

Expected: `pnpm-lock.yaml` is created; `@codehaven/contracts` is linked into `tests/integration/node_modules`; no error output.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm test && pnpm test:integration`

Expected: 2 tests pass (one unit, one integration). If the integration test fails with `ERR_MODULE_NOT_FOUND` for `@codehaven/contracts`, the workspace link was not created — re-run `pnpm install` and confirm `tests/integration/package.json` lists `"@codehaven/contracts": "workspace:*"`.

- [ ] **Step 7: Run the full check set**

Run: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm build`

Expected: every command exits 0. `pnpm format:check` may report the files you just wrote as unformatted — run `pnpm format` once, then re-run `pnpm format:check` and confirm it exits 0. `pnpm test:e2e` passes with zero test files (Node's runner exits 0 when a glob matches nothing).

- [ ] **Step 8: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.json tsconfig.test.json biome.json .github/workflows/ci.yml .gitignore LOOPS.md AGENTS.md packages/contracts tests/integration
git commit -m "chore: establish platform toolchain and workspace skeleton"
```

---

