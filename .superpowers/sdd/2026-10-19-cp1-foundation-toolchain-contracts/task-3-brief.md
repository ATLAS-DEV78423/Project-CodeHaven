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

