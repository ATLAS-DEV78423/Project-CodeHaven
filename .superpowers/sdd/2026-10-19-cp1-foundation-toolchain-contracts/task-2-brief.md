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

