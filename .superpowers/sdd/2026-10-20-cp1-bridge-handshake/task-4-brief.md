### Task 4: Bridge client

**Files:**
- Create: `apps/desktop-extension/package.json`, `apps/desktop-extension/tsconfig.json`
- Create: `apps/desktop-extension/src/bridge-client/client.ts`, `src/bridge-client/errors.ts`
- Create: `apps/desktop-extension/test/bridge-client/client.test.ts`

**Interfaces:**
- Consumes: the bridge schemas and `parseContract` from `@codehaven/contracts`.
- Produces:
  - `class BridgeError extends Error` with `readonly code: ErrorCode` and `readonly correlationId?: string`.
  - `connectBridge(options: { sessionFilePath: string; timeoutMs?: number; clientVersion?: string }): Promise<BridgeClient>` — reads the session file, opens a socket connection, performs the handshake, and resolves a client on success; on any failure (missing file, connection refused, unauthorized, unsupported version) it throws a `BridgeError` whose `code` is `not_found`, `unauthorized`, `unsupported`, or `internal`.
  - `interface BridgeClient` with:
    - `listWorkspaces(): Promise<BridgeWorkspace[]>`
    - `launchProcess(input: { workspaceId: string; executable: string; args: string[]; cwd: string; approval: { approvedAt: string; approvedBy: "user" } }): Promise<{ processId: string; pid: number; startedAt: string }>`
    - `stopProcess(processId: string): Promise<{ processId: string; exitCode: number | null; signal: string | null }>`
    - `gitStatus(workspaceId: string): Promise<GitStatusResult>`
    - `close(): Promise<void>`
  - Every client method validates the response payload with the matching result schema; a payload that does not match becomes a `BridgeError` with code `internal`.

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/bridge-client/client.test.ts` — the test starts a real bridge server in a temp directory and drives the client against it:

- `connectBridge` against a valid session file resolves, and `listWorkspaces()` returns the approved workspace.
- `connectBridge` against a session file whose token is wrong rejects with a `BridgeError` whose `code` is `unauthorized`.
- `connectBridge` against a session file whose `protocolVersion` is 2 rejects with a `BridgeError` whose `code` is `unsupported`.
- `connectBridge` against a missing session file rejects with a `BridgeError` whose `code` is `not_found`.
- `launchProcess` with a cwd outside the workspace rejects with a `BridgeError` whose `code` is `invalid_request`.
- `launchProcess` with a valid cwd resolves with a `pid`, and `stopProcess` resolves with an exit code or signal.
- `gitStatus` resolves with a `workspaceId` and a `repositoryRoot`.
- After `close()`, a further call rejects with a `BridgeError` whose `code` is `internal`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test "apps/desktop-extension/test/bridge-client/*.test.ts"`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../../src/bridge-client/client.ts`.

- [ ] **Step 3: Implement the client**

`apps/desktop-extension/package.json`:

```json
{
  "name": "@codehaven/desktop-extension",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "dependencies": { "@codehaven/contracts": "workspace:*" }
}
```

`apps/desktop-extension/tsconfig.json`:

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

`src/bridge-client/errors.ts` and `src/bridge-client/client.ts` implement the interfaces above:
- Read the session file with `fs.readFileSync` and validate it with `bridgeSessionFileSchema.parse(...)`; a missing file becomes a `BridgeError` with code `not_found`.
- Connect with `node:net`'s `connect(socketPath)`; send one JSON line per request and match responses by request id.
- Send the handshake first, with the session file's token, `protocolVersion: BRIDGE_PROTOCOL_VERSION`, and a `clientVersion`.
- Map an error response to a `BridgeError` carrying the server's `error.code` and `error.message`.
- Validate every success payload with the matching result schema; a mismatch becomes a `BridgeError` with code `internal`.
- `close()` ends the socket and rejects any in-flight request with a `BridgeError` whose code is `internal`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test "apps/desktop-extension/test/bridge-client/*.test.ts"`

Expected: PASS, all assertions green.

- [ ] **Step 5: Register the package with the workspace toolchain**

- Add `"apps/desktop-extension"` to the root `tsconfig.json` `references`.
- Run `pnpm install` and commit the updated `pnpm-lock.yaml`.

- [ ] **Step 6: Run the checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop-extension tsconfig.json pnpm-lock.yaml
git commit -m "feat(extension): add the local bridge client"
```

---

