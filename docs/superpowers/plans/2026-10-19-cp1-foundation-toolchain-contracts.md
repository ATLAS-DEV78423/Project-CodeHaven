# CP1 Foundation — Platform Toolchain and Versioned Contracts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the CodeHaven platform monorepo (pnpm + TypeScript + Biome + `node --test`) and implement `packages/contracts` as the single runtime-validated wire-shape authority for every later package, extension, bridge, and API.

**Architecture:** A pnpm workspace at the repo root with one leaf package (`packages/contracts`) that owns every cross-process/network payload shape. Contracts are validated at runtime on both ends with zod, expose branded identifier types, and fail closed on malformed input. The package is a dependency leaf: it imports nothing from `apps/*` or other `packages/*`.

**Tech Stack:** Node 26.7.0, pnpm 12.14.0 workspaces, TypeScript 6.0.3 (ESM, `nodenext`, project references), Biome 2.5.15 (lint + format), `node --test` (Node's built-in runner, native TS type-stripping — no test framework), zod 4.6.7.

**Spec:**
- `references and planning/development-roadmap-and-checkpoints.md` — §6 Checkpoint 1 (CP1.1 toolchain, CP1.2 contracts), §14.2 contract governance, §14.5 observability
- `references and planning/architecture-blueprint.md` — §"External API and event contract", §"Backend modules and responsibilities", §"Security, privacy, and reliability requirements"
- `references and planning/backend-blueprint.md` — §4 data model, §6 API surface, §7 authorization rules
- `AGENTS.md` (repo root) — architecture constraints, planned toolchain, non-negotiable constraints

**Scope note:** This plan covers CP1.1 and CP1.2 only. CP1.3 (extension shell), CP1.4 (bridge handshake), and CP1.5 (fork integration seam) are separate plans that consume this package; the cross-consumer round-trip assertion ("a valid fixture round-trips through extension, bridge, and API contract packages") lands in the extension/bridge plan, because those consumers do not exist yet. Creating stub `apps/*` packages only to satisfy that sentence would be scaffolding for nothing.

## Global Constraints

- Node `>= 26.7.0`; pnpm `12.14.0`; TypeScript `6.0.3`; Biome `2.5.15`; zod `4.6.7`. Pin exact versions in `package.json` (no `^`/`~`).
- Source is ESM with `module`/`moduleResolution` = `nodenext`. Every relative import carries an explicit `.ts` extension.
- `verbatimModuleSyntax` and `erasableSyntaxOnly` are on: no `enum`, no `namespace`, no parameter properties, no decorators. Type-only imports must use `import type`.
- Tests use the Node built-in runner (`node --test`). Do not add a test framework, assertion library, or TS loader dependency.
- Lint and format use Biome only. Do not add ESLint or Prettier.
- `packages/contracts` is a leaf: it imports nothing from `apps/*` or other `packages/*`, and nothing outside `zod`.
- Repository source, prompts, transcripts, environment values, provider credentials, and invite tokens never appear in logs, error messages, or contract error output.
- Logs carry IDs, timings, counts, state transitions, and result codes only.
- Every contract fails closed: malformed IDs, unknown schema versions, illegal role/state values, invalid relative paths, and oversized payloads are rejected with a typed error — never coerced, never silently dropped.
- API DTOs stay separate from database models. `packages/contracts` defines DTO shapes only; it has no persistence.
- Identifier strings are lowercase canonical UUIDs. Role and state values are lowercase (hyphenated where the roadmap uses hyphens).
- One logical conventional commit per task. No grouped "foundation" commit.
- The VS Code fork in `vscode/` is a separate checkout and must stay outside this workspace, outside Biome's scan, and outside every build.

## Review Focus

The five failure classes below are the ones most likely to bite a user of this software even when the happy path works. Each line is pinned by a test in the task that owns the code.

1. **Path escape in a repository-relative path.** A path like `../../etc/passwd`, `/etc/passwd`, `C:\Windows\x`, `a/../b`, `a//b`, or a path containing a NUL byte must be rejected by the contracts package — not sanitized and not accepted.
2. **Oversized payload accepted instead of rejected.** An event payload above the byte cap, or with too many keys, must fail closed rather than truncate, so a client can never believe a large body was delivered intact.
3. **Unknown contract version or unknown field accepted.** An event with `schemaVersion` other than the supported version, or an envelope carrying an undeclared key, must be rejected — forward compatibility comes from a version bump, not from leniency.
4. **Secret-shaped value leaks under an innocent key.** A credential pasted into `notes` or `detail` must still be redacted; redaction cannot rely only on key names.
5. **Wrong-case or wrong-format identifiers cross a trust boundary.** An uppercase UUID, a UUID with braces, or a 32-hex-char string must be rejected, so two spellings of the same entity cannot both be accepted.

---

## File Structure

Root (workspace):

| File | Responsibility |
|---|---|
| `package.json` | Workspace root manifest; the seven stable commands; `packageManager` pin |
| `pnpm-workspace.yaml` | Workspace globs: `packages/*`, `apps/*`, `tests/*` |
| `tsconfig.base.json` | Shared compiler options (strict, nodenext, erasable, composite) |
| `tsconfig.json` | Solution file: project references only, `files: []` |
| `tsconfig.test.json` | `noEmit` typecheck of test sources (unit + integration) |
| `biome.json` | Biome 2 formatter + linter config, excluding `vscode/`, `.graphify/`, `dist/` |
| `.github/workflows/ci.yml` | CI: install, lint, format check, typecheck, test, integration, e2e, build |
| `.gitignore` | Add `node_modules/`, `dist/`, `*.tsbuildinfo`, `.pnpm-store/`, `.superpowers/` |
| `LOOPS.md` | The project's bounded development loop (plan → implement → review → fix → verify → commit) |

`packages/contracts` (leaf package, the only code package in this plan):

| File | Responsibility |
|---|---|
| `src/ids.ts` | Branded identifier schemas, repository-relative path schema, workspace identity |
| `src/errors.ts` | Error codes, error envelope, `ContractValidationError`, `parseContract` |
| `src/schemas.ts` | Workspace role, session lifecycle, index hit, context manifest, snapshot metadata |
| `src/events.ts` | Durable event envelope, event type, schema version, cursor |
| `src/capabilities.ts` | Agent provider id, capability manifest, normalized agent events |
| `src/logging.ts` | Redaction rules and the structured logger |
| `src/index.ts` | Public exports |
| `test/*.test.ts` | One unit test file per source file |

`tests/integration`:

| File | Responsibility |
|---|---|
| `tests/integration/package.json` | Workspace package that depends on `@codehaven/contracts` |
| `tests/integration/contracts.test.ts` | Cross-package import and fixture round-trip |

---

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

### Task 2: Identifier and path schemas (`packages/contracts/src/ids.ts`)

**Files:**
- Create: `packages/contracts/src/ids.ts`
- Create: `packages/contracts/test/ids.test.ts`

**Interfaces:**
- Consumes: `zod` (already a dependency of `@codehaven/contracts`).
- Produces: `uuidSchema`, `userIdSchema`, `deviceIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `laneIdSchema`, `planStepIdSchema`, `eventIdSchema`, `snapshotIdSchema`, `repoRelativePathSchema`, `workspaceIdentitySchema`, and the matching `UserId`/`DeviceId`/`WorkspaceId`/`SessionId`/`LaneId`/`PlanStepId`/`EventId`/`SnapshotId` types. Later tasks import these names from `../src/ids.ts` and from the package root.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/ids.test.ts` — cover exactly these cases:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { repoRelativePathSchema, userIdSchema, workspaceIdentitySchema } from "../src/ids.ts";
```

Assertions:

- `userIdSchema.parse("3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55")` succeeds.
- `userIdSchema.safeParse("3F1C1A52-6B3D-4C1E-9A70-0F2F9B8C1D55").success` is `false` (uppercase rejected).
- `userIdSchema.safeParse("{3f1c1a52-6b3d-4c1e-9a70-0f2f9b8c1d55}").success` is `false` (braces rejected).
- `userIdSchema.safeParse("3f1c1a526b3d4c1e9a700f2f9b8c1d55").success` is `false` (unhyphenated rejected).
- `repoRelativePathSchema.parse("src/index.ts")` succeeds.
- `repoRelativePathSchema.safeParse("../../etc/passwd").success` is `false`.
- `repoRelativePathSchema.safeParse("/etc/passwd").success` is `false`.
- `repoRelativePathSchema.safeParse("C:\\Windows\\system32").success` is `false`.
- `repoRelativePathSchema.safeParse("src/../../secret").success` is `false`.
- `repoRelativePathSchema.safeParse("src//index.ts").success` is `false`.
- `repoRelativePathSchema.safeParse("src/").success` is `false`.
- `repoRelativePathSchema.safeParse("src/\u0000index.ts").success` is `false`.
- `repoRelativePathSchema.safeParse("a".repeat(1025)).success` is `false`.
- `workspaceIdentitySchema.parse({ workspaceId: <uuid>, repositoryRoot: "/home/u/repo" })` succeeds, and `workspaceIdentitySchema.safeParse({ workspaceId: <uuid>, repositoryRoot: "relative/path" }).success` is `false`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/ids.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/ids.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/ids.ts`**

Requirements, exactly:

- `const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;`
- `export const uuidSchema = z.string().regex(UUID_PATTERN, "must be a lowercase canonical UUID");`
- Each domain identifier schema is `uuidSchema.brand<"<Name>">()` with the brand name matching the schema name minus `Schema`: `userIdSchema` → `'UserId'`, `deviceIdSchema` → `'DeviceId'`, `workspaceIdSchema` → `'WorkspaceId'`, `sessionIdSchema` → `'SessionId'`, `laneIdSchema` → `'LaneId'`, `planStepIdSchema` → `'PlanStepId'`, `eventIdSchema` → `'EventId'`, `snapshotIdSchema` → `'SnapshotId'`.
- Each identifier type is exported as `export type UserId = z.infer<typeof userIdSchema>;` (and the same for the other seven).
- `repoRelativePathSchema` is a `z.string()` with `.min(1).max(1024)` and one `.refine()` whose predicate returns `true` only when ALL of these hold:
  - the string contains no character with code point `< 0x20` (this rejects NUL and other control characters);
  - the string contains no `\` (backslash);
  - the string does not start with `/`;
  - the string does not match `/^[A-Za-z]:/` (no Windows drive letter);
  - splitting on `/` yields no segment that is `""`, `"."`, or `".."`.
  The refine message must be `"must be a repository-relative path"`.
- `workspaceIdentitySchema` is `z.strictObject({ workspaceId: workspaceIdSchema, repositoryRoot: z.string().min(1).max(4096).refine((v) => v.startsWith("/") || /^[A-Za-z]:[\\/]/.test(v), "must be an absolute path") })`.

No `enum`, no `namespace`, no parameter properties (the package is `erasableSyntaxOnly`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/ids.test.ts`

Expected: PASS, 1 test file, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/ids.ts packages/contracts/test/ids.test.ts
git commit -m "feat(contracts): add identifier and repository path schemas"
```

---

### Task 3: Domain shapes (`packages/contracts/src/schemas.ts`)

**Files:**
- Create: `packages/contracts/src/schemas.ts`
- Create: `packages/contracts/test/schemas.test.ts`

**Interfaces:**
- Consumes: `workspaceIdSchema`, `sessionIdSchema`, `laneIdSchema`, `snapshotIdSchema`, `userIdSchema`, `deviceIdSchema`, `repoRelativePathSchema` from `../src/ids.ts`.
- Produces: `workspaceRoleSchema`, `sessionLifecycleSchema`, `indexHitSchema`, `contextManifestSchema`, `snapshotMetadataSchema`, plus their inferred types.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/schemas.test.ts` covers:

- `workspaceRoleSchema.parse("owner")`, `"editor"`, `"commenter"`, `"viewer"` all succeed.
- `workspaceRoleSchema.safeParse("member").success` is `false` (the backend blueprint's `member` role is not a workspace role — the roadmap's Owner/Editor/Commenter/Viewer set is canonical).
- `workspaceRoleSchema.safeParse("Owner").success` is `false` (roles are lowercase).
- `sessionLifecycleSchema.parse("draft")`, `"active"`, `"review"`, `"completed"`, `"archived"` all succeed; `"paused"` and `"done"` are rejected.
- `indexHitSchema.parse({ id: "h1", path: "src/index.ts", startLine: 1, endLine: 12, contentHash: <64 lowercase hex>, reason: "fts", excerpt: "export const x = 1;" })` succeeds.
- `indexHitSchema.safeParse({ ...same, path: "../outside.ts" }).success` is `false` (a hit cannot carry an escaping path).
- `indexHitSchema.safeParse({ ...same, contentHash: "ABC" }).success` is `false`.
- `indexHitSchema.safeParse({ ...same, excerpt: "x".repeat(2001) }).success` is `false`.
- `contextManifestSchema.parse({ entries: [{ path: "AGENTS.md", startLine: 1, endLine: 4, contentHash: <64 hex>, category: "instruction", reason: "repository instruction file", memoryIds: [] }], approxBytes: 128 })` succeeds.
- `contextManifestSchema.safeParse({ entries: [{ ...entry, category: "source" }], approxBytes: 1 }).success` is `false` — `source` is not a context category.
- `contextManifestSchema.safeParse({ entries: [{ ...entry, path: "/abs" }], approxBytes: 1 }).success` is `false`.
- `snapshotMetadataSchema.parse({ snapshotId: <uuid>, workspaceId: <uuid>, sessionId: <uuid>, laneId: <uuid>, baseCommit: <40 lowercase hex>, commit: <40 lowercase hex>, tree: <40 lowercase hex>, ref: "refs/cosession/session-1/lane-1", authorId: <uuid>, deviceId: <uuid>, idempotencyKey: "idem-1", createdAt: "2026-10-19T10:00:00.000Z", state: "published" })` succeeds.
- `snapshotMetadataSchema.safeParse({ ...same, state: "synced" }).success` is `false` (the frontend guide forbids "synced" copy; the state set is exact).
- `snapshotMetadataSchema.safeParse({ ...same, baseCommit: "deadbeef" }).success` is `false`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/schemas.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/schemas.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/schemas.ts`**

Exactly:

- `export const workspaceRoleSchema = z.enum(["owner", "editor", "commenter", "viewer"]);`
- `export const sessionLifecycleSchema = z.enum(["draft", "active", "review", "completed", "archived"]);`
- `indexHitSchema` = `z.strictObject({ id: z.string().min(1).max(128), path: repoRelativePathSchema, startLine: z.number().int().positive(), endLine: z.number().int().positive(), contentHash: z.string().regex(/^[0-9a-f]{64}$/), reason: z.enum(["exact_path", "name_match", "fts", "symbol", "recent_session"]), excerpt: z.string().max(2000) })`
- `contextManifestSchema` = `z.strictObject({ entries: z.array(z.strictObject({ path: repoRelativePathSchema, startLine: z.number().int().positive(), endLine: z.number().int().positive(), contentHash: z.string().regex(/^[0-9a-f]{64}$/), category: z.enum(["prompt", "instruction", "memory", "index_hit", "plan"]), reason: z.string().min(1).max(200), memoryIds: z.array(z.string().min(1).max(64)).max(50) })).max(500), approxBytes: z.number().int().nonnegative() })`
  - The manifest carries hashes, ranges, categories, and reasons only — never raw source text.
- `snapshotMetadataSchema` = `z.strictObject({ snapshotId: snapshotIdSchema, workspaceId: workspaceIdSchema, sessionId: sessionIdSchema, laneId: laneIdSchema, baseCommit: z.string().regex(/^[0-9a-f]{40}$/), commit: z.string().regex(/^[0-9a-f]{40}$/), tree: z.string().regex(/^[0-9a-f]{40}$/), ref: z.string().min(1).max(255), authorId: userIdSchema, deviceId: deviceIdSchema, idempotencyKey: z.string().min(1).max(128), createdAt: isoTimestampSchema, state: z.enum(["local", "published", "reviewed", "applied", "merged", "conflicted"]) })`
- `isoTimestampSchema` is `z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)` — UTC only, `Z` suffix. Define it in `src/schemas.ts` and export it.
- Export the inferred types from this file: `WorkspaceRole`, `SessionLifecycle`, `IndexHit`, `ContextManifest`, `SnapshotMetadata` (each `z.infer<typeof ...Schema>`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/schemas.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/schemas.ts packages/contracts/test/schemas.test.ts
git commit -m "feat(contracts): add role, lifecycle, index, context, and snapshot schemas"
```

---

### Task 4: Durable event envelope (`packages/contracts/src/events.ts`)

**Files:**
- Create: `packages/contracts/src/events.ts`
- Create: `packages/contracts/test/events.test.ts`

**Interfaces:**
- Consumes: `eventIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `userIdSchema` from `../src/ids.ts`; `isoTimestampSchema` from `../src/schemas.ts`.
- Produces: `eventTypeSchema`, `eventSchemaVersionSchema`, `durableEventSchema`, `eventCursorSchema`, `EVENT_PAYLOAD_MAX_BYTES`, and the `DurableEvent`/`EventCursor` types.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/events.test.ts` covers:

- `durableEventSchema.parse({ eventId: <uuid>, workspaceId: <uuid>, sessionId: <uuid>, sequence: 42, type: "snapshot.published", schemaVersion: 1, actorId: <uuid>, occurredAt: "2026-10-19T10:00:00.000Z", payload: { ref: "refs/cosession/x" } })` succeeds.
- The same envelope without `sessionId` succeeds (session scope is optional).
- `durableEventSchema.safeParse({ ...envelope, schemaVersion: 2 }).success` is `false` (unknown version rejected).
- `durableEventSchema.safeParse({ ...envelope, schemaVersion: "1" }).success` is `false` (string version rejected).
- `durableEventSchema.safeParse({ ...envelope, type: "Snapshot.Published" }).success` is `false` (event types are lowercase dotted).
- `durableEventSchema.safeParse({ ...envelope, type: "notdotted" }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, sequence: -1 }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, sequence: 1.5 }).success` is `false`.
- `durableEventSchema.safeParse({ ...envelope, extra: true }).success` is `false` (strict envelope rejects undeclared keys).
- `durableEventSchema.safeParse({ ...envelope, payload: { blob: "x".repeat(70000) } }).success` is `false` (payload byte cap).
- `durableEventSchema.safeParse({ ...envelope, payload: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1])) }).success` is `false` (payload key cap).
- `durableEventSchema.safeParse({ ...envelope, occurredAt: "2026-10-19T10:00:00+02:00" }).success` is `false` (timestamps are UTC `Z` only).
- `eventCursorSchema.parse({ workspaceId: <uuid>, lastSequence: 41 })` succeeds; `eventCursorSchema.safeParse({ workspaceId: <uuid>, lastSequence: -1 }).success` is `false`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/events.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/events.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/events.ts`**

Exactly:

- `export const EVENT_PAYLOAD_MAX_BYTES = 65_536;` (64 KiB)
- `export const EVENT_PAYLOAD_MAX_KEYS = 64;`
- `export const eventSchemaVersionSchema = z.literal(1);` — the only supported version. A future version bumps this constant and the schema; it never widens silently.
- `export const eventTypeSchema = z.string().min(1).max(64).regex(/^[a-z]+(?:\.[a-z_]+)+$/, "must be a lowercase dotted event type");`
- `durableEventSchema` = `z.strictObject({ eventId: eventIdSchema, workspaceId: workspaceIdSchema, sessionId: sessionIdSchema.optional(), sequence: z.number().int().nonnegative(), type: eventTypeSchema, schemaVersion: eventSchemaVersionSchema, actorId: userIdSchema, occurredAt: isoTimestampSchema, payload: z.record(z.string(), z.unknown()) }).refine((event) => Object.keys(event.payload).length <= EVENT_PAYLOAD_MAX_KEYS, "payload has too many keys").refine((event) => Buffer.byteLength(JSON.stringify(event.payload), "utf8") <= EVENT_PAYLOAD_MAX_BYTES, "payload is too large")`
  - The byte cap uses `Buffer.byteLength(JSON.stringify(...), "utf8")`. If `Buffer` typing is unavailable in the package's tsconfig, use `new TextEncoder().encode(JSON.stringify(...)).length` — but `@types/node` is a dev dependency of the package, so `Buffer` is available.
  - `payload` defaults to `{}` when absent: declare it `z.record(z.string(), z.unknown()).default({})`.
- `export const eventCursorSchema = z.strictObject({ workspaceId: workspaceIdSchema, lastSequence: z.number().int().nonnegative() });`
- Export the inferred types `DurableEvent` and `EventCursor`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/events.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/events.ts packages/contracts/test/events.test.ts
git commit -m "feat(contracts): add durable event envelope and cursor schemas"
```

---

### Task 5: Error envelope and contract validation error (`packages/contracts/src/errors.ts`)

**Files:**
- Create: `packages/contracts/src/errors.ts`
- Create: `packages/contracts/test/errors.test.ts`

**Interfaces:**
- Consumes: `zod`; `uuidSchema` from `../src/ids.ts`.
- Produces: `errorCodeSchema`, `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/errors.test.ts` covers:

- `errorEnvelopeSchema.parse({ code: "forbidden", message: "not a member of this workspace", correlationId: <uuid> })` succeeds.
- `errorEnvelopeSchema.safeParse({ code: "not_a_code", message: "x" }).success` is `false`.
- `errorEnvelopeSchema.safeParse({ code: "forbidden" }).success` is `false` (message required).
- `errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x".repeat(501) }).success` is `false` (message capped at 500).
- `errorEnvelopeSchema.safeParse({ code: "forbidden", message: "x", extra: 1 }).success` is `false` (strict).
- `parseContract(errorEnvelopeSchema, { code: "conflict", message: "version mismatch" })` returns the parsed value.
- `parseContract(errorEnvelopeSchema, { code: "conflict" })` throws a `ContractValidationError` whose `issues` is a non-empty array of `{ path, message }` objects.
- The thrown error does NOT echo the rejected value: `parseContract(errorEnvelopeSchema, { code: "nope", message: "token sk-abcdefghijklmnopqrstuvwxyz012345" })` throws, and `JSON.stringify(error.issues)` does NOT contain `"sk-abcdefghijklmnopqrstuvwxyz012345"` and does not contain `"nope"`.
- `parseContract` throws `ContractValidationError`, not a raw `ZodError`: assert `error instanceof ContractValidationError`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/errors.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/errors.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/errors.ts`**

Exactly:

- `export const errorCodeSchema = z.enum(["unauthorized", "forbidden", "not_found", "invalid_request", "conflict", "rate_limited", "unsupported", "internal"]);`
- `export const errorEnvelopeSchema = z.strictObject({ code: errorCodeSchema, message: z.string().min(1).max(500), correlationId: uuidSchema.optional(), details: z.record(z.string(), z.unknown()).optional() });`
- `export class ContractValidationError extends Error` with:
  - `readonly issues: ReadonlyArray<{ path: string; message: string }>;`
  - constructor takes `issues: ReadonlyArray<{ path: string; message: string }>` and calls `super("contract validation failed")` — the message never embeds the rejected value.
- `export function parseContract<T>(schema: z.ZodType<T>, value: unknown): T` — calls `schema.safeParse(value)`; on success returns `result.data`; on failure throws `new ContractValidationError(result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })))`.
  - `issue.message` comes from the schema's own messages; the rejected value is not included. zod's default messages never embed the received value; the schema messages in this package are all static strings.
- Export the inferred types: `export type ErrorCode = z.infer<typeof errorCodeSchema>;` and `export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/errors.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/errors.ts packages/contracts/test/errors.test.ts
git commit -m "feat(contracts): add error envelope and typed validation error"
```

---

### Task 6: Agent capability manifest and normalized events (`packages/contracts/src/capabilities.ts`)

**Files:**
- Create: `packages/contracts/src/capabilities.ts`
- Create: `packages/contracts/test/capabilities.test.ts`

**Interfaces:**
- Consumes: `zod`; `isoTimestampSchema` from `../src/schemas.ts`; `repoRelativePathSchema` from `../src/ids.ts`.
- Produces: `providerIdSchema`, `agentCapabilitiesSchema`, `agentCapabilityManifestSchema`, `agentStateSchema`, `agentEventSchema`, and their inferred types.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/capabilities.test.ts` covers:

- `providerIdSchema.parse("opencode")`, `"codex"`, `"claude-code"`, `"generic"` succeed; `"chatgpt"` is rejected.
- `agentCapabilitiesSchema.parse({ structuredEvents: true, approvals: true, cancellation: true, resume: false, hooks: false, modelSelection: false, transcriptExport: false, localOnly: true })` succeeds.
- `agentCapabilitiesSchema.safeParse({ ...same, localOnly: false }).success` is `false` — a cloud agent is not in the MVP contract.
- `agentCapabilityManifestSchema.parse({ providerId: "opencode", providerVersion: "1.2.3", capabilities: <capabilities>, detectedAt: "2026-10-19T10:00:00.000Z" })` succeeds.
- `agentCapabilityManifestSchema.safeParse({ ...manifest, providerVersion: "" }).success` is `false`.
- `agentStateSchema.parse("waiting-approval")` succeeds; `"waiting_approval"` and `"waiting approval"` are rejected (the roadmap's spelling is hyphenated).
- `agentStateSchema.parse` succeeds for `"queued"`, `"running"`, `"blocked"`, `"completed"`, `"failed"`.
- `agentEventSchema.parse({ type: "approval_waiting", agentState: "waiting-approval", occurredAt: "2026-10-19T10:00:00.000Z", detail: "tool approval requested" })` succeeds.
- `agentEventSchema.parse({ type: "files_changed", agentState: "running", occurredAt: "2026-10-19T10:00:00.000Z", changedPaths: ["src/index.ts"] })` succeeds; `changedPaths: ["../escape.ts"]` is rejected.
- `agentEventSchema.safeParse({ type: "totally_made_up", agentState: "running", occurredAt: "2026-10-19T10:00:00.000Z" }).success` is `false` — unknown event types are rejected, not ignored.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/capabilities.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/capabilities.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/capabilities.ts`**

Exactly:

- `export const providerIdSchema = z.enum(["opencode", "codex", "claude-code", "generic"]);`
- `export const agentCapabilitiesSchema = z.strictObject({ structuredEvents: z.boolean(), approvals: z.boolean(), cancellation: z.boolean(), resume: z.boolean(), hooks: z.boolean(), modelSelection: z.boolean(), transcriptExport: z.boolean(), localOnly: z.literal(true) });`
- `export const agentCapabilityManifestSchema = z.strictObject({ providerId: providerIdSchema, providerVersion: z.string().min(1).max(64), capabilities: agentCapabilitiesSchema, detectedAt: isoTimestampSchema });`
- `export const agentStateSchema = z.enum(["queued", "running", "waiting-approval", "blocked", "completed", "failed"]);`
- `export const agentEventSchema = z.strictObject({ type: z.enum(["session_started", "status_changed", "progress_summary", "approval_waiting", "files_changed", "session_finished", "session_error"]), agentState: agentStateSchema, occurredAt: isoTimestampSchema, detail: z.string().max(500).optional(), changedPaths: z.array(repoRelativePathSchema).max(200).optional() });`
  - `detail` is a short, non-transcript status line. A provider's native transcript text must never be carried here.
- Export the inferred types from this file: `ProviderId`, `AgentCapabilities`, `AgentCapabilityManifest`, `AgentState`, `AgentEvent` (each `z.infer<typeof ...Schema>`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/capabilities.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/capabilities.ts packages/contracts/test/capabilities.test.ts
git commit -m "feat(contracts): add agent capability manifest and normalized events"
```

---

### Task 7: Redaction and structured logging (`packages/contracts/src/logging.ts`)

**Files:**
- Create: `packages/contracts/src/logging.ts`
- Create: `packages/contracts/test/logging.test.ts`

**Interfaces:**
- Consumes: `zod` (not strictly required here — the logger may be plain TypeScript; do not add a dependency for it).
- Produces: `REDACTED`, `redactText`, `redactValue`, `Logger`, `createLogger`.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/logging.test.ts` covers:

- `redactText("token sk-abcdefghijklmnopqrstuvwxyz012345")` returns a string that does NOT contain `"sk-abcdefghijklmnopqrstuvwxyz012345"` and DOES contain `"[redacted]"`.
- `redactText("AKIAIOSFODNN7EXAMPLE")` → contains `"[redacted]"`, not the key.
- `redactText("ghp_0123456789abcdefghijklmnopqrstuvwxyz")` → contains `"[redacted]"`.
- `redactText("-----BEGIN RSA PRIVATE KEY-----")` → contains `"[redacted]"`.
- `redactText("Bearer abcdefghijklmnopqrstuvwxyz012345")` → contains `"[redacted]"`.
- `redactText("see /home/stanley/projects/repo")` → does NOT contain `"/home/stanley"`.
- `redactText("see /Users/stanley/projects/repo")` → does NOT contain `"/Users/stanley"`.
- `redactValue({ prompt: "write a function" })` → the `prompt` value is `"[redacted]"`.
- `redactValue({ note: "key sk-abcdefghijklmnopqrstuvwxyz012345" })` → the `note` value contains `"[redacted]"` (value-based redaction under an innocent key).
- `redactValue({ nested: { secret: "hunter2" } })` → `nested.secret` is `"[redacted]"` (recursive).
- `redactValue({ keep: "ok" })` → `keep` stays `"ok"` (no over-redaction of ordinary values).
- `redactValue({ code: "abc" })` → `code` stays `"abc"` — `code` is NOT on the deny list, because it would swallow legitimate result codes.
- `createLogger((line) => lines.push(line))` then `logger.info("bridge.handshake", { workspaceId: "w1", prompt: "secret prompt" })` produces one line that is valid JSON containing `"event":"bridge.handshake"`, `"workspaceId":"w1"`, and `"[redacted]"`, and does NOT contain `"secret prompt"`.
- The logger line contains a timestamp field named `ts` matching `/^\d{4}-\d{2}-\d{2}T/`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test packages/contracts/test/logging.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/logging.ts`.

- [ ] **Step 3: Implement `packages/contracts/src/logging.ts`**

Exactly:

- `export const REDACTED = "[redacted]";`
- `const SECRET_VALUE_PATTERNS: RegExp[] = [/\bsk-[A-Za-z0-9_-]{16,}\b/, /\bgh[pousr]_[A-Za-z0-9]{16,}\b/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i];`
- `const DENIED_KEYS = new Set(["prompt", "source", "sources", "content", "contents", "snippet", "transcript", "diff", "env", "environment", "secret", "secrets", "token", "tokens", "password", "passwd", "credential", "credentials", "apikey", "api_key", "authorization", "cookie", "privatekey", "sshkey", "passphrase", "command", "commandline"]);`
  - Matching is case-insensitive: compare `key.toLowerCase()` against the set.
  - `code`, `result`, `status`, `count`, `durationMs`, `id`, `event`, `level`, `ts` are explicitly NOT denied.
- `export function redactText(text: string): string` — applies every `SECRET_VALUE_PATTERNS` replacement with `"[redacted]"`, then replaces home-directory prefixes with `"[home]"`: `/(^|\s)\/home\/[^/\s]+/g` → `"$1[home]"` and `/(^|\s)\/Users\/[^/\s]+/g` → `"$1[home]"`.
- `export function redactValue(value: unknown): unknown` — recursive:
  - if the value is a string → `redactText(value)`;
  - if it is an array → map `redactValue` over it;
  - if it is a plain object → for each entry, when the lowercased key is in `DENIED_KEYS` the result value is `REDACTED`; otherwise the result value is `redactValue(entry)`;
  - numbers, booleans, and `null` pass through unchanged.
  - The function must not mutate its input.
- `export interface Logger { debug(event: string, fields?: Record<string, unknown>): void; info(event: string, fields?: Record<string, unknown>): void; warn(event: string, fields?: Record<string, unknown>): void; error(event: string, fields?: Record<string, unknown>): void; }`
- `export function createLogger(sink: (line: string) => void): Logger` — each call emits one JSON line to `sink`:
  `JSON.stringify({ ts: new Date().toISOString(), level, event, ...redactValue(fields ?? {}) })`
  - `event` is a short dotted event name, capped at 64 characters.
  - `redactValue` is applied to `fields` before merging.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test packages/contracts/test/logging.test.ts`

Expected: PASS, all assertions green.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: all exit 0.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/logging.ts packages/contracts/test/logging.test.ts
git commit -m "feat(contracts): add redaction rules and structured logger"
```

---

### Task 8: Public surface, cross-package round-trip, and full verification

**Files:**
- Modify: `packages/contracts/src/index.ts` (replace the placeholder)
- Create: `packages/contracts/test/index.test.ts`
- Modify: `tests/integration/smoke.test.ts` (replace the placeholder with the round-trip assertion)

**Interfaces:**
- Consumes: every schema and helper from Tasks 2–7.
- Produces: the package's public API — the single import surface for every later package.

- [ ] **Step 1: Write the failing test**

`packages/contracts/test/index.test.ts`:

- Import every public name from `../src/index.ts` and assert each is defined: `uuidSchema`, `userIdSchema`, `deviceIdSchema`, `workspaceIdSchema`, `sessionIdSchema`, `laneIdSchema`, `planStepIdSchema`, `eventIdSchema`, `snapshotIdSchema`, `repoRelativePathSchema`, `workspaceIdentitySchema`, `workspaceRoleSchema`, `sessionLifecycleSchema`, `indexHitSchema`, `contextManifestSchema`, `snapshotMetadataSchema`, `isoTimestampSchema`, `eventTypeSchema`, `eventSchemaVersionSchema`, `durableEventSchema`, `eventCursorSchema`, `EVENT_PAYLOAD_MAX_BYTES`, `EVENT_PAYLOAD_MAX_KEYS`, `errorCodeSchema`, `errorEnvelopeSchema`, `ContractValidationError`, `parseContract`, `providerIdSchema`, `agentCapabilitiesSchema`, `agentCapabilityManifestSchema`, `agentStateSchema`, `agentEventSchema`, `REDACTED`, `redactText`, `redactValue`, `createLogger`.
- A round-trip: parse a full `durableEventSchema` fixture, `JSON.stringify` it, parse the JSON text again, and assert the two results are deep-equal.

`tests/integration/smoke.test.ts` (replace the placeholder body):

- Import `durableEventSchema`, `parseContract`, and `agentCapabilityManifestSchema` from `@codehaven/contracts`.
- Parse a valid event fixture and a valid capability manifest through the package's public entry point.
- Assert `parseContract(durableEventSchema, invalidEvent)` throws an error whose `name` is `"ContractValidationError"`.
- Assert the imported package exposes `durableEventSchema` as a function (zod schema).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts`

Expected: FAIL — `packages/contracts/src/index.ts` still contains `export {};`, so the named imports are missing.

- [ ] **Step 3: Implement `packages/contracts/src/index.ts`**

Replace the placeholder with explicit re-exports of every public name listed in Step 1, one `export { ... } from "./<file>.ts";` block per source file:

```ts
export {
  deviceIdSchema,
  eventIdSchema,
  laneIdSchema,
  planStepIdSchema,
  repoRelativePathSchema,
  sessionIdSchema,
  snapshotIdSchema,
  userIdSchema,
  uuidSchema,
  workspaceIdSchema,
  workspaceIdentitySchema,
} from "./ids.ts";
export {
  contextManifestSchema,
  indexHitSchema,
  isoTimestampSchema,
  sessionLifecycleSchema,
  snapshotMetadataSchema,
  workspaceRoleSchema,
} from "./schemas.ts";
export {
  EVENT_PAYLOAD_MAX_BYTES,
  EVENT_PAYLOAD_MAX_KEYS,
  durableEventSchema,
  eventCursorSchema,
  eventSchemaVersionSchema,
  eventTypeSchema,
} from "./events.ts";
export {
  ContractValidationError,
  errorCodeSchema,
  errorEnvelopeSchema,
  parseContract,
} from "./errors.ts";
export {
  agentCapabilitiesSchema,
  agentCapabilityManifestSchema,
  agentEventSchema,
  agentStateSchema,
  providerIdSchema,
} from "./capabilities.ts";
export { REDACTED, createLogger, redactText, redactValue } from "./logging.ts";
```

Also export the inferred types so consumers can type their own payloads:

```ts
export type {
  DeviceId,
  EventId,
  LaneId,
  PlanStepId,
  SessionId,
  SnapshotId,
  UserId,
  WorkspaceId,
} from "./ids.ts";
export type {
  ContextManifest,
  IndexHit,
  SessionLifecycle,
  SnapshotMetadata,
  WorkspaceRole,
} from "./schemas.ts";
export type { DurableEvent, EventCursor } from "./events.ts";
export type { ErrorCode, ErrorEnvelope } from "./errors.ts";
export type {
  AgentCapabilities,
  AgentCapabilityManifest,
  AgentEvent,
  AgentState,
  ProviderId,
} from "./capabilities.ts";
```

Every type named above must exist in its source file as `export type X = z.infer<typeof xSchema>;` — Tasks 2–7 already declare them. If one is missing, add it to that source file in this task.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test packages/contracts/test/index.test.ts && node --test tests/integration/smoke.test.ts`

Expected: PASS.

- [ ] **Step 5: Run the full check set**

Run: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm build`

Expected: every command exits 0. `pnpm build` must emit `packages/contracts/dist/index.js` and `packages/contracts/dist/index.d.ts`.

- [ ] **Step 6: Verify the workspace boundary holds**

Run: `grep -rn "from \"@codehaven" packages/contracts/src || true`

Expected: no output — the contracts package imports nothing from other workspace packages.

- [ ] **Step 7: Commit**

```bash
git add packages/contracts/src/index.ts packages/contracts/src/errors.ts packages/contracts/src/schemas.ts packages/contracts/src/events.ts packages/contracts/src/capabilities.ts packages/contracts/src/ids.ts packages/contracts/test/index.test.ts tests/integration/smoke.test.ts
git commit -m "feat(contracts): expose the public contract surface and round-trip fixture"
```

---

## Exit Criteria for This Plan

- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build` all exit 0 from a clean checkout after `pnpm install --frozen-lockfile`.
- [ ] Malformed identifiers, escaping paths, illegal roles and states, unknown event versions, unknown event types, undeclared envelope keys, and oversized payloads are all rejected with a typed error.
- [ ] No secret, prompt, source excerpt, environment value, or token can appear in a log line, a contract error message, or a contract issue list.
- [ ] `packages/contracts` imports nothing but `zod`.
- [ ] `pnpm-lock.yaml` is committed and CI installs with `--frozen-lockfile`.

## Follow-on Plans (not part of this plan)

1. **CP1.3 + CP1.4 — Extension shell and local bridge handshake.** Consumes `@codehaven/contracts` for the handshake envelope, workspace binding, and version negotiation. Carries the CP1.2 exit assertion "a valid fixture round-trips through extension, bridge, and API contract packages", which this plan cannot satisfy because those consumers do not exist yet.
2. **CP1.5 — Fork integration seam.** Pins the editor build, installs the extension artifact in CI, and records the fork patch inventory.

---

## Implementation Amendments (recorded after execution)

The implementation deviates from the literal prescriptions above in five places. Each deviation was a decision to satisfy the spec (AGENTS.md, the architecture blueprint, the roadmap) where this plan was narrower than the spec, and each is pinned by a test.

1. **Logging key policy — deny list replaced with an allow list.** Task 7 specified a 27-key deny list. A deny list cannot satisfy this plan's own Exit Criterion ("no secret, prompt, source excerpt, environment value, or token can appear in a log line"), and AGENTS.md requires logs to carry "IDs, timings, counts, state transitions, and result codes only" — an allow-list policy. The shipped allow list: exact keys `id, count, code, result, status, state, type, phase, category, reason, sequence, size, bytes, attempt, version, ok, enabled, durationMs, duration, elapsedMs, startedAt, endedAt, occurredAt, errorCode, errorClass`, plus suffix rules for `*Id`, `*Count`, `*Version`. Every other key's value is replaced with `[redacted]` at every nesting level.
2. **Event payload byte cap no longer throws.** The refine expression in Task 4 called `JSON.stringify` inside a refine, so a cyclic or BigInt payload threw a raw `TypeError` out of `safeParse`. The payload is now measured by a helper that returns `Number.POSITIVE_INFINITY` when serialization fails, so the payload fails closed with a typed `ContractValidationError`.
3. **`isoTimestampSchema` rejects impossible instants.** The Task 3 regex accepted `2026-13-45T99:99:99Z` and `2026-02-30T10:00:00Z`. The schema now also requires the instant to be representable by `Date` without a day rollover.
4. **`errorEnvelopeSchema.details` is capped.** At most 32 keys and 4096 serialized bytes; a value that cannot be serialized fails closed.
5. **Logger metadata wins over caller fields.** The logger emits `{ ...redactValue(fields), ts, level, event }`, so a field named `ts`, `level`, or `event` cannot overwrite the logger's own metadata or defeat the 64-character event cap. The event name is redacted before it is capped.
