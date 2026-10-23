# Task 2 Report — Bridge process: session file, authentication, workspace registry

**Branch:** `feature/cp1-foundation`
**Commit:** `001ba9e` — `feat(bridge): add session file, token auth, and workspace registry`

## What I implemented

New workspace package `apps/local-agent-bridge` with three single-purpose modules.

### `src/session-file.ts`

| Export | Behaviour |
|---|---|
| `writeSessionFile(directory, session): string` | `mkdirSync(directory, { recursive: true, mode: 0o700 })`, writes `session.json` with `writeFileSync(..., { mode: 0o600 })`, returns the file path. |
| `readSessionFile(file): BridgeSessionFile` | `bridgeSessionFileSchema.parse(JSON.parse(readFileSync(file, "utf8")))` — throws on invalid JSON and on any schema violation. |
| `removeSessionFile(file): void` | `rmSync(file, { force: true })` — deletes the file, a missing file is not an error. |

### `src/auth.ts`

`tokensMatch(expected, presented): boolean` — encodes both strings as UTF-8 buffers, returns `false` on a length mismatch (no throw), otherwise `crypto.timingSafeEqual`.

### `src/workspace.ts`

- `class WorkspaceRegistry` — `constructor(roots: string[])` resolves each root with `path.resolve`, rejects a root that is missing (`statSync` throws `ENOENT`) or is not a directory, and assigns one `workspaceId` per root via `workspaceIdSchema.parse(randomUUID())` (a lowercase canonical UUID). Exposes `readonly workspaces: BridgeWorkspace[]`, `has(workspaceId)`, and `resolveCwd(workspaceId, cwd)`.
- `resolveCwd(workspaceId, cwd): string | null` — `null` for an unknown workspace id; otherwise `path.resolve(cwd)` and a containment check with `path.relative(root, resolved)`: the relative path must not start with `..` and must not be absolute, so `..` traversal, a sibling directory, and an unrelated absolute path are all rejected. The absolute resolved path is returned when the cwd is inside the root.
- `createWorkspaceRegistry(roots): WorkspaceRegistry` — the helper that builds the registry (the constructor does the root resolution and id assignment, so `new WorkspaceRegistry(roots)` behaves identically).

### Toolchain registration

- root `tsconfig.json`: added `{ "path": "apps/local-agent-bridge" }` to `references`.
- root `tsconfig.test.json`: added `"apps/*/test/**/*.ts"` to `include`.
- root `package.json`: `test` script is now `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"`.
- `pnpm install` → `pnpm-lock.yaml` records the new `apps/local-agent-bridge` importer with `@codehaven/contracts: link:../../packages/contracts`.

No new dependencies. `node:fs`, `node:path`, `node:crypto` only.

## What I tested

`apps/local-agent-bridge/test/session-file.test.ts` (5 tests) and `apps/local-agent-bridge/test/workspace.test.ts` (6 tests) — 11 tests total, all asserting the behaviours named in the brief:

- write creates `dir` + `dir/session.json`; `statSync(file).mode & 0o777 === 0o600`; `statSync(dir).mode & 0o777 === 0o700`.
- `readSessionFile` returns the written object; throws on invalid JSON; throws when `token` is missing.
- `removeSessionFile` deletes the file; a second call does not throw.
- `createWorkspaceRegistry([dir])` → one workspace, id accepted by `workspaceIdSchema` (lowercase canonical UUID), `root === path.resolve(dir)`.
- `createWorkspaceRegistry([])` throws; `createWorkspaceRegistry(["/definitely/not/here"])` throws.
- `resolveCwd` accepts `path.join(root, "sub")` and returns the resolved path; rejects `path.join(root, "..", "escape")`, `"/etc"`, and an unknown workspace id.
- `tokensMatch`: equal tokens `true`, differing tokens `false`, length mismatch `false` and does not throw.

The session-file fixture is built with `bridgeSessionFileSchema.parse(...)` so the fixture is itself contract-valid (a plain object literal does not typecheck: `protocolVersion` is the literal `1` and `workspaceId` is a branded type).

## TDD evidence

### RED

Command:

```
node --test "apps/local-agent-bridge/test/*.test.ts"
```

Output (expected failure — the modules did not exist yet):

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
'/home/stanley/Projects/CodeHaven/apps/local-agent-bridge/src/session-file.ts'
imported from /home/stanley/Projects/CodeHaven/apps/local-agent-bridge/test/session-file.test.ts
  code: 'ERR_MODULE_NOT_FOUND',
✖ apps/local-agent-bridge/test/session-file.test.ts (108.249855ms)
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@codehaven/contracts'
imported from .../apps/local-agent-bridge/test/workspace.test.ts
✖ apps/local-agent-bridge/test/workspace.test.ts
```

Expected for the right reason: the test files existed and the modules under `src/` did not.

### GREEN

Command:

```
node --test "apps/local-agent-bridge/test/*.test.ts"
```

Output:

```
✔ writeSessionFile creates a 0700 directory and a 0600 session file
✔ readSessionFile returns what was written
✔ readSessionFile throws on invalid JSON
✔ readSessionFile throws when a required field is missing
✔ removeSessionFile deletes the file and tolerates a missing one
✔ a registry turns one existing directory into one approved workspace
✔ a registry needs at least one existing directory root
✔ resolveCwd accepts a path inside the root
✔ resolveCwd rejects a path that leaves the root
✔ resolveCwd rejects an unknown workspace id
✔ tokensMatch compares equal tokens and refuses a length mismatch
ℹ tests 11
ℹ pass 11
ℹ fail 0
```

### Package checks

```
pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
```

```
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 155
ℹ pass 155
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 35 files in 21ms. No fixes applied.
$ biome format .
Checked 35 files in 10ms. No fixes applied.
```

All exit 0, output pristine (no warnings).

## Files changed

```
A  apps/local-agent-bridge/package.json
A  apps/local-agent-bridge/tsconfig.json
A  apps/local-agent-bridge/src/session-file.ts
A  apps/local-agent-bridge/src/auth.ts
A  apps/local-agent-bridge/src/workspace.ts
A  apps/local-agent-bridge/test/session-file.test.ts
A  apps/local-agent-bridge/test/workspace.test.ts
M  package.json          (root `test` script glob)
M  tsconfig.json         (project reference)
M  tsconfig.test.json    (include `apps/*/test/**/*.ts`)
M  pnpm-lock.yaml        (new workspace importer)
```

`docs/superpowers/plans/2026-10-20-cp1-bridge-handshake.md` was already modified in the worktree before I started (a controller edit to the Task 1 logging rule). I left it out of my commit.

## Self-review findings

- **Completeness** — every export and every test assertion named in the brief is present, with the exact names Task 3 will import: `writeSessionFile`, `readSessionFile`, `removeSessionFile`, `tokensMatch`, `WorkspaceRegistry` (`workspaces`, `has`, `resolveCwd`), `createWorkspaceRegistry`.
- **Smallest correct implementation** — no barrel file, no extra helpers, no speculative options. `createWorkspaceRegistry` is a one-line delegation to the constructor because the constructor is where root resolution and id assignment have to happen (`workspaces` is typed `BridgeWorkspace[]`, so the ids must exist by then).
- **No overbuilding** — the `tokensMatch` assertions live in `test/workspace.test.ts` because that is where the brief places them; I did not add a third test file.
- **Discipline** — only the files the brief names were touched; no dependency was added; the package `tsconfig.json` is verbatim from the brief (`rootDir: "src"`, `outDir: "dist"`, `include: ["src/**/*.ts"]`).
- **Toolchain** — `tsc --build` emits only the app's own three modules into `apps/local-agent-bridge/dist`; the contracts package is consumed as a workspace source dependency and is not re-emitted.
- **Fixed during the task** — the first `pnpm typecheck` failed on the test fixture: a plain object literal is not assignable to `BridgeSessionFile` (`protocolVersion` is the literal type `1`, `workspaceId` is a branded type). Fixed by building the fixture with `bridgeSessionFileSchema.parse(...)`.

## Issues / concerns

1. **Symlinks are not resolved.** `resolveCwd` uses `path.resolve` + `path.relative` exactly as the brief prescribes, so it is a lexical containment check. A symlink *inside* the root that points outside it still resolves as "inside". The plan's Review Focus item 2 lists a symlink escape as a failure class, so the launch handler in Task 3 should `realpath` the resolved cwd before spawning. I did not add `realpath` here because the brief specifies the check and because realpath-ing the root would change the `root` value the test pins to `path.resolve(dir)`.
2. **`relative.startsWith("..")` also rejects a real subdirectory named `..foo`.** This is the rule the brief states verbatim ("must not start with `..`"), and the rejection is in the safe direction.
3. **The package has no `build` script** (the brief's `package.json` does not include one, unlike `packages/contracts`). The root `pnpm build` (`tsc --build`) builds it through the root project reference, so nothing is missing today; a per-package build script would only matter if the app is built in isolation.

---

# Fix report (after review)

**Commit:** `d8fa5a6` — `fix(bridge): enforce session file modes and keep paths out of errors`

Only `apps/local-agent-bridge/src/session-file.ts`, `apps/local-agent-bridge/src/workspace.ts` and their two test files changed. `resolveCwd`'s algorithm is untouched, as instructed.

## Finding 1 — `writeSessionFile` did not guarantee the modes and followed a planted symlink

**Changed** (`src/session-file.ts`): the write path now enforces the modes instead of merely requesting them, and removes an existing `session.json` before writing.

```ts
export const writeSessionFile = (directory: string, session: BridgeSessionFile): string => {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);        // a pre-existing directory keeps its own mode otherwise
  const file = path.join(directory, "session.json");
  rmSync(file, { force: true });      // a planted symlink is removed, not written through
  writeFileSync(file, JSON.stringify(session), { mode: 0o600 });
  chmodSync(file, 0o600);             // a pre-existing file keeps its own mode otherwise
  return file;
};
```

`rmSync` unlinks the symlink itself (it is `lstat`-based, so a symlink to a directory is unlinked rather than recursed into), so the write can never land on a symlink target.

**Covering tests** (added to `test/session-file.test.ts`):

- `writeSessionFile corrects the modes of a pre-existing directory and file` — pre-creates the directory at `0o755` and `session.json` at `0o644`; after the write the directory is `0o700` and the file is `0o600`.
- `writeSessionFile replaces a planted symlink instead of writing through it` — plants `session.json` as a symlink to a victim file; after the write the victim still reads `"original"`, `lstatSync(file).isFile()` is `true`, and the new file is `0o600`.

## Finding 2 — an absolute path was embedded in a thrown message

**Changed** (`src/workspace.ts`): both root rejections now throw coded messages that contain no path. The missing-root case no longer leaks Node's raw `ENOENT` (which embeds the path).

```ts
const resolved = path.resolve(root);
let isDirectory: boolean;
try {
  isDirectory = statSync(resolved).isDirectory();
} catch {
  // The rejected value is never echoed: a path must not reach a log or a wire error.
  throw new Error("workspace root does not exist");
}
if (!isDirectory) {
  throw new Error("workspace root is not a directory");
}
```

The `statSync` call is inside the `try` so that a path is never echoed even if the file disappears between the check and the use (the raw `ENOENT` would have carried the path).

**Covering test** (added to `test/workspace.test.ts`): `a rejected root never echoes its path` — asserts the exact messages `workspace root is not a directory` and `workspace root does not exist`, and asserts that neither message contains the offending path.

## Commands and output

### RED — the new tests against the pre-fix sources

The two source files were stashed (`git stash push -- apps/local-agent-bridge/src/session-file.ts apps/local-agent-bridge/src/workspace.ts`) and the test file was run:

```
node --test "apps/local-agent-bridge/test/*.test.ts"
```

```
✔ writeSessionFile creates a 0700 directory and a 0600 session file
✖ writeSessionFile corrects the modes of a pre-existing directory and file
✖ writeSessionFile replaces a planted symlink instead of writing through it
✔ readSessionFile returns what was written
✔ readSessionFile throws on invalid JSON
✔ readSessionFile throws when a required field is missing
✔ removeSessionFile deletes the file and tolerates a missing one
✔ a registry turns one existing directory into one approved workspace
✔ a registry needs at least one existing directory root
✖ a rejected root never echoes its path
✔ resolveCwd accepts a path inside the root
✔ resolveCwd rejects a path that leaves the root
✔ resolveCwd rejects an unknown workspace id
✔ tokensMatch compares equal tokens and refuses a length mismatch
ℹ tests 14
ℹ pass 11
ℹ fail 3
```

The three failures were the expected ones:

- the lax pre-existing directory/file kept `0o755`/`0o644`;
- the symlink test showed the victim file overwritten with the session JSON —
  `actual: '{"socketPath":"/tmp/bridge.sock","token":"0123456789abcdef0123456789abcdef",…}'` vs `expected: 'original'`;
- the path test showed the echo —
  `actual: 'workspace root is not a directory: /tmp/codehaven-bridge-yKjr38/a-file'` vs `expected: 'workspace root is not a directory'`.

### GREEN — after the fix

```
node --test "apps/local-agent-bridge/test/*.test.ts"
```

```
✔ writeSessionFile creates a 0700 directory and a 0600 session file
✔ writeSessionFile corrects the modes of a pre-existing directory and file
✔ writeSessionFile replaces a planted symlink instead of writing through it
✔ readSessionFile returns what was written
✔ readSessionFile throws on invalid JSON
✔ readSessionFile throws when a required field is missing
✔ removeSessionFile deletes the file and tolerates a missing one
✔ a registry turns one existing directory into one approved workspace
✔ a registry needs at least one existing directory root
✔ a rejected root never echoes its path
✔ resolveCwd accepts a path inside the root
✔ resolveCwd rejects a path that leaves the root
✔ resolveCwd rejects an unknown workspace id
✔ tokensMatch compares equal tokens and refuses a length mismatch
ℹ tests 14
ℹ pass 14
ℹ fail 0
```

### Package checks

```
pnpm typecheck && pnpm test && pnpm lint && pnpm format:check
```

```
$ tsc --build && tsc -p tsconfig.test.json
ℹ pass 158
ℹ fail 0
$ biome check --formatter-enabled=false .
Checked 35 files in 36ms. No fixes applied.
$ biome format .
Checked 35 files in 16ms. No fixes applied.
```

All exit 0, output pristine.

## Remaining concerns

- The symlink-escape of a *cwd* (a path inside the root that is a symlink pointing outside) is deliberately still unhandled here: `resolveCwd` keeps the plan's lexical algorithm, and the escape is closed at spawn time in the next task.
- `chmodSync` follows a symlink, so a `session.json` that is itself a symlink would have its target chmod-ed — that is why the symlink is removed before the write rather than chmod-ed in place. The session *directory* itself is still chmod-ed through a symlink if the caller points `writeSessionFile` at one; the bridge owns that directory, so this is out of scope here.
