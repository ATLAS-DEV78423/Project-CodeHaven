### Task 2: Bridge process — session file, authentication, workspace registry

**Files:**
- Create: `apps/local-agent-bridge/package.json`, `apps/local-agent-bridge/tsconfig.json`
- Create: `apps/local-agent-bridge/src/session-file.ts`, `src/auth.ts`, `src/workspace.ts`
- Create: `apps/local-agent-bridge/test/session-file.test.ts`, `apps/local-agent-bridge/test/workspace.test.ts`

**Interfaces:**
- Consumes: `bridgeSessionFileSchema`, `bridgeWorkspaceSchema`, `workspaceIdSchema` from `@codehaven/contracts`.
- Produces (used by Task 3):
  - `writeSessionFile(directory: string, session: BridgeSessionFile): string` — writes `session.json` in `directory` with mode `0600`, creating the directory with mode `0700`; returns the file path.
  - `readSessionFile(path: string): BridgeSessionFile` — reads and validates the file against `bridgeSessionFileSchema`; throws on invalid content.
  - `removeSessionFile(path: string): void` — deletes the file, ignoring a missing file.
  - `tokensMatch(expected: string, presented: string): boolean` — constant-time comparison; false for different lengths.
  - `class WorkspaceRegistry` with `constructor(roots: string[])`, `readonly workspaces: BridgeWorkspace[]`, `resolveCwd(workspaceId: string, cwd: string): string | null` — returns the resolved absolute cwd when it lies inside that workspace's root, otherwise `null`; `has(workspaceId: string): boolean`.
  - `createWorkspaceRegistry(roots: string[]): WorkspaceRegistry` — helper that resolves each root to an absolute path and assigns a `workspaceId` per root.

**Interfaces (details that must hold):**
- `resolveCwd` MUST reject a cwd that is not inside the workspace root — including `..` traversal, an absolute path elsewhere, and a path whose resolved form leaves the root. The check is `path.relative(root, resolved)` and must not start with `..` and must not be absolute.
- The registry must reject a root that does not exist or is not a directory when it is created.
- `tokensMatch` must use `crypto.timingSafeEqual` on equal-length buffers and must not throw on a length mismatch.

- [ ] **Step 1: Write the failing tests**

`apps/local-agent-bridge/test/session-file.test.ts`:

- `writeSessionFile(dir, session)` creates `dir` and `dir/session.json`; `fs.statSync(file).mode & 0o777` equals `0o600`; `fs.statSync(dir).mode & 0o777` equals `0o700`.
- `readSessionFile(file)` returns the same object that was written.
- `readSessionFile` on a file containing invalid JSON throws.
- `readSessionFile` on a file whose JSON is missing `token` throws.
- `removeSessionFile(file)` deletes it; calling it again does not throw.

`apps/local-agent-bridge/test/workspace.test.ts`:

- `createWorkspaceRegistry([dir])` yields one workspace with an id that is a lowercase canonical UUID and `root` equal to the resolved directory.
- `createWorkspaceRegistry([])` throws; `createWorkspaceRegistry(["/definitely/not/here"])` throws.
- `resolveCwd(id, path.join(root, "sub"))` returns the resolved path.
- `resolveCwd(id, path.join(root, "..", "escape"))` returns `null`.
- `resolveCwd(id, "/etc")` returns `null`.
- `resolveCwd("not-a-known-id", root)` returns `null`.
- `tokensMatch("a".repeat(32), "a".repeat(32))` is `true`; `tokensMatch("a".repeat(32), "b".repeat(32))` is `false`; `tokensMatch("short", "a".repeat(32))` is `false` and does not throw.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test "apps/local-agent-bridge/test/*.test.ts"`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/session-file.ts`.

- [ ] **Step 3: Implement the package and the three modules**

`apps/local-agent-bridge/package.json`:

```json
{
  "name": "@codehaven/local-agent-bridge",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

`apps/local-agent-bridge/tsconfig.json`:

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

`src/session-file.ts`, `src/auth.ts`, `src/workspace.ts` implement the interfaces above:
- Use `node:fs` `mkdirSync(directory, { recursive: true, mode: 0o700 })` and `writeFileSync(path, JSON.stringify(session), { mode: 0o600 })`.
- `readSessionFile` parses with `JSON.parse` and validates with `bridgeSessionFileSchema.parse(...)`.
- `WorkspaceRegistry.resolveCwd` uses `path.resolve` and `path.relative`; it must also reject a cwd whose relative path starts with `..` or is absolute.
- `tokensMatch` uses `crypto.timingSafeEqual` after checking the lengths are equal.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `node --test "apps/local-agent-bridge/test/*.test.ts"`

Expected: PASS, all assertions green.

- [ ] **Step 5: Register the package with the workspace toolchain**

- Add `"apps/local-agent-bridge"` to the root `tsconfig.json` `references` array.
- Add `"apps/*/test/**/*.ts"` to `tsconfig.test.json`'s `include`.
- Change the root `test` script to `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"`.
- Run `pnpm install` so `pnpm-lock.yaml` records the new workspace package, and commit the lockfile with this task.

- [ ] **Step 6: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/local-agent-bridge packages/contracts tsconfig.json tsconfig.test.json package.json pnpm-lock.yaml
git commit -m "feat(bridge): add session file, token auth, and workspace registry"
```

---

