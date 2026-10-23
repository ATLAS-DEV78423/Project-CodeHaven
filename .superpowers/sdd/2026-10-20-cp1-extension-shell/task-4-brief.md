### Task 4: Activation, commands, and the host interface

**Files:**
- Create: `apps/desktop-extension/src/shell/host.ts`, `src/shell/commands.ts`, `src/shell/activate.ts`
- Create: `apps/desktop-extension/test/activate.test.ts`

**Interfaces:**
- Consumes: `deriveShellState`, `shellViewItems`, `statusBarPresentation` from `./model.ts`; `createBridgeManager` from `./bridge-manager.ts`.
- Produces:
  - `src/shell/commands.ts` exporting `COMMAND_IDS = { connectBridge: "codehaven.connectBridge", disconnectBridge: "codehaven.disconnectBridge", signIn: "codehaven.signIn", openMissionControl: "codehaven.openMissionControl" }`.
  - `src/shell/host.ts` exporting the `ShellHost` interface:
    - `workspaceFolders(): readonly string[]` — the names of the open folders;
    - `isWorkspaceTrusted(): boolean`;
    - `onWorkspaceTrustGranted(listener: () => void): void`;
    - `registerCommand(id: string, handler: () => void | Promise<void>): void`;
    - `setStatusBar(presentation: StatusBarPresentation): void`;
    - `setViewItems(items: readonly ShellViewItem[]): void`;
    - `showInformation(message: string): void`;
    - `showWarning(message: string): void`;
  - `src/shell/activate.ts` exporting `activateShell(host: ShellHost, options: { sessionFilePath: string; connect: (sessionFilePath: string) => Promise<void> }): { dispose(): void }` and the command handlers it registers.
  - The wiring OWNS the transport: the `connect` callback stores the client it opened, and the shell closes that client whenever the bridge state leaves `"connected"` (so a disconnect, a failure, or a trust refusal does not leave a socket open). The manager's contract stays `Promise<void>` — the transport handle lives in the wiring.

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/activate.test.ts` — with a fake host that records every call:

- Activation registers exactly the four command ids.
- Activation sets the status bar and the view items once, and does NOT call the injected `connect` — activation starts nothing.
- Activation does not call `registerCommand` for anything outside the four ids.
- Running the `codehaven.connectBridge` command in an UNTRUSTED workspace shows a warning, does NOT call `connect`, and the view items then show the refused state.
- Running `codehaven.connectBridge` in a TRUSTED workspace calls `connect` exactly once and the view items then show the connected state.
- Running `codehaven.disconnectBridge` returns the state to idle AND closes the client that the `connect` callback opened (the wiring owns the transport).
- Running `codehaven.signIn` shows an INFORMATION message that says sign-in is not available yet, and calls nothing else.
- Running `codehaven.openMissionControl` shows an INFORMATION message that the session overview is not available yet.
- The trust listener: granting trust re-derives the state and updates the view items.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/activate.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/shell/activate.ts`.

- [ ] **Step 3: Implement the three modules**

- `src/shell/commands.ts`: the four ids, exactly as specified.
- `src/shell/host.ts`: the `ShellHost` interface exactly as specified, plus the `StatusBarPresentation` and `ShellViewItem` type re-exports it needs.
- `src/shell/activate.ts`:
  - `activateShell(host, options)` creates the bridge manager with `isTrusted: () => host.isWorkspaceTrusted()`, `connect: options.connect`, and an `onChange` that re-derives and repaints.
  - It derives the initial state from `host.workspaceFolders()`, `host.isWorkspaceTrusted()`, and the manager's initial state, then paints the status bar and the view items. The manager's `BridgeState` (`{ status, detail }`) maps onto the model's input (`bridge: manager.state.status`, `bridgeDetail: manager.state.detail`).
  - It registers the four commands:
    - `connectBridge` → `await manager.connectNow()`;
    - `disconnectBridge` → `manager.disconnect()`;
    - `signIn` → `host.showInformation("Sign-in is not available in this build yet. It arrives with the identity checkpoint.")`;
    - `openMissionControl` → `host.showInformation("Mission Control is not available in this build yet. It arrives with the session checkpoint.")`.
  - It subscribes to `host.onWorkspaceTrustGranted(...)` and repaints on trust change.
  - It keeps the client opened by the `connect` callback and closes it when the bridge state is anything other than `"connected"`. The `disconnectBridge` command therefore closes the socket as well as resetting the state.
  - `dispose()` removes the trust subscription.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test apps/desktop-extension/test/activate.test.ts`

Expected: PASS.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

- [ ] **Step 6: Commit**

```bash
git add apps/desktop-extension/src/shell apps/desktop-extension/test/activate.test.ts
git commit -m "feat(extension): add the shell activation and commands"
```

---

