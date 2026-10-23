### Task 3: The bridge manager (pure)

**Files:**
- Create: `apps/desktop-extension/src/shell/bridge-manager.ts`
- Create: `apps/desktop-extension/test/bridge-manager.test.ts`

**Interfaces:**
- Consumes: `bridgeSessionDirectoryName`, `BRIDGE_SESSION_FILE_NAME` from `@codehaven/contracts`.
- Produces:
  - `type BridgeState = { status: "idle" | "connecting" | "connected" | "failed" | "refused"; detail: string };`
  - `createBridgeManager(options: { sessionFilePath: string; isTrusted: () => boolean; connect: (sessionFilePath: string) => Promise<void>; onChange: (state: BridgeState) => void }): { readonly state: BridgeState; connectNow(): Promise<void>; disconnect(): void; }`

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/bridge-manager.test.ts`:

- The initial state is `{ status: "idle", detail: "..." }` and `onChange` has NOT been called.
- `connectNow()` in a TRUSTED workspace calls the injected `connect` exactly once with the configured session file path, and the state moves `idle → connecting → connected`.
- `connectNow()` when the injected `connect` REJECTS leaves the state `failed` with a detail that does not contain the error's secret-shaped text (the detail must be a fixed message or the error's class only — never a token or a path).
- `connectNow()` in an UNTRUSTED workspace does NOT call `connect`, and the state becomes `refused` with a detail naming the reason.
- After a refusal, `connectNow()` in a trusted workspace works normally (the refusal is not sticky).
- `disconnect()` moves the state back to `idle` and calls `onChange`.
- Every state change calls `onChange` exactly once with the new state.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/bridge-manager.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/shell/bridge-manager.ts`.

- [ ] **Step 3: Implement `apps/desktop-extension/src/shell/bridge-manager.ts`**

Pure module, no `vscode` import:

- `connectNow()`:
  1. if `isTrusted()` is false → set `{ status: "refused", detail: "This workspace is not trusted, so the local bridge stays disconnected." }`, notify, and return WITHOUT calling `connect`;
  2. otherwise set `{ status: "connecting", detail: "Connecting to the local bridge." }`, notify;
  3. `await connect(sessionFilePath)`; on success set `{ status: "connected", detail: "The local bridge is connected." }`; on failure set `{ status: "failed", detail: "The local bridge could not be reached. Run the local bridge, then try again." }` — a FIXED message; never interpolate the error, its message, or a path.
- `disconnect()` sets `{ status: "idle", detail: "The local bridge is not running." }` and notifies.
- Every transition notifies `onChange` exactly once.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test apps/desktop-extension/test/bridge-manager.test.ts`

Expected: PASS.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

- [ ] **Step 6: Commit**

```bash
git add apps/desktop-extension/src/shell/bridge-manager.ts apps/desktop-extension/test/bridge-manager.test.ts
git commit -m "feat(extension): add the local bridge state manager"
```

---

