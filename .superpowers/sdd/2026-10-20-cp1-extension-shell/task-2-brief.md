### Task 2: The shell state model (pure)

**Files:**
- Create: `apps/desktop-extension/src/shell/model.ts`
- Create: `apps/desktop-extension/test/model.test.ts`

**Interfaces:**
- Consumes: nothing (pure module).
- Produces:
  - `type BridgeStatus = "idle" | "connecting" | "connected" | "failed" | "refused";`
  - `type WorkspaceKind = "empty" | "single" | "multi";`
  - `interface ShellState { workspace: WorkspaceKind; workspaceLabel: string; workspaceDetail: string; isTrusted: boolean; bridge: BridgeStatus; bridgeDetail: string; }`
  - `interface ShellViewItem { id: string; label: string; description: string; tooltip: string; iconId: string; commandId?: string; warning: boolean; }`
  - `interface StatusBarPresentation { text: string; tooltip: string; iconId: string; themeColorId: string | null; }`
  - `deriveShellState(input: { workspaceFolders: readonly string[]; isTrusted: boolean; bridge: BridgeStatus; bridgeDetail?: string }): ShellState`
  - `shellViewItems(state: ShellState): ShellViewItem[]`
  - `statusBarPresentation(state: ShellState): StatusBarPresentation`

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/model.test.ts` — table-driven over the states:

- No folder, trusted, bridge idle → `workspace` is `"empty"`, `workspaceLabel` is `"No folder open"`.
- One folder → `workspace` is `"single"`, `workspaceLabel` is the folder's name.
- Two folders → `workspace` is `"multi"`, `workspaceLabel` names both.
- `shellViewItems` for the empty state contains an item whose label is `"No folder open"` and one whose label mentions the trust state.
- `shellViewItems` for an untrusted state contains an item with `warning: true` and the label mentions "trust".
- `shellViewItems` for a connected bridge contains an item whose label mentions "bridge" and says "Connected".
- `shellViewItems` for a failed bridge contains an item with `warning: true` and the detail text.
- `shellViewItems` for a refused bridge contains an item with `warning: true` whose label mentions trust.
- `statusBarPresentation` for the connected state has `text` containing `"Codehaven"`, a `themeColorId` of `null`, and an `iconId`.
- `statusBarPresentation` for the untrusted state has a `themeColorId` of `"statusBarItem.warningForeground"`.
- `statusBarPresentation` for the failed state also has a warning theme color.
- `statusBarPresentation` for the idle state has `themeColorId` of `null`.
- Every view item's `iconId` is a non-empty string, and every `commandId` (when present) is one of the four command ids.

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/model.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../src/shell/model.ts`.

- [ ] **Step 3: Implement `apps/desktop-extension/src/shell/model.ts`**

Pure module, no `vscode` import. Required content:

- `deriveShellState` maps `workspaceFolders.length` to `empty` / `single` / `multi`; `workspaceLabel` is `"No folder open"` for empty, the single folder's base name for one, and `"<name> +N more"` for many; `workspaceDetail` is the folder path(s) joined with `, `.
- `shellViewItems(state)` returns, in order:
  1. the workspace item — label `state.workspaceLabel`, description `state.workspaceDetail`, icon `folder` (or `folder-opened` for a single folder), `warning: false`;
  2. the trust item — label `"Workspace trust: Trusted"` (icon `unlock`) or `"Workspace trust: Untrusted — local actions are paused"` (icon `lock`, `warning: true` when untrusted), and its `commandId` is undefined;
  3. the bridge item — label `"Local bridge: Connected"` (icon `vm-connect`), `"Local bridge: Connecting…"` (icon `vm-connect`), `"Local bridge: Not running"` (icon `vm-outline`), `"Local bridge: Unavailable"` (icon `error`, `warning: true`, description = `state.bridgeDetail`), or `"Local bridge: Blocked — workspace is not trusted"` (icon `lock`, `warning: true`);
  4. the sign-in item — label `"Sign in"`, icon `sign-in`, `commandId: "codehaven.signIn"`, description `"Not signed in"`;
  5. the mission-control item — label `"Open Mission Control"`, icon `dashboard`, `commandId: "codehaven.openMissionControl"`, description `"Session overview, lanes, and plan appear here"`.
- `statusBarPresentation(state)` returns:
  - connected → `text: "$(vm-connect) Codehaven"`, `tooltip: "Codehaven: local bridge connected"`, `iconId: "vm-connect"`, `themeColorId: null`;
  - connecting → `text: "$(vm-connect) Codehaven …"`, tooltip `"Codehaven: connecting to the local bridge"`, `themeColorId: null`;
  - idle → `text: "$(vm-outline) Codehaven"`, tooltip `"Codehaven: local bridge not running"`, `themeColorId: null`;
  - failed → `text: "$(error) Codehaven"`, tooltip `"Codehaven: the local bridge is unavailable"`, `themeColorId: "statusBarItem.warningForeground"`;
  - refused → `text: "$(lock) Codehaven"`, tooltip `"Codehaven: the local bridge is blocked until this workspace is trusted"`, `themeColorId: "statusBarItem.warningForeground"`.
  - The untrusted workspace ALSO forces the warning color even when the bridge is idle: when `state.isTrusted` is false, the theme color is `"statusBarItem.warningForeground"` and the tooltip says the workspace is untrusted.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test apps/desktop-extension/test/model.test.ts`

Expected: PASS.

- [ ] **Step 5: Run the package checks**

Run: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

- [ ] **Step 6: Commit**

```bash
git add apps/desktop-extension/src/shell/model.ts apps/desktop-extension/test/model.test.ts
git commit -m "feat(extension): add the pure shell state model"
```

---

