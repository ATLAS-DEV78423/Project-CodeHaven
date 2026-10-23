### Task 5: The VS Code adapter and the shipped extension entry point

**Files:**
- Create: `apps/desktop-extension/src/shell/vscode-host.ts`, `apps/desktop-extension/src/extension.ts`
- Create: `apps/desktop-extension/test/manifest.test.ts`

**Interfaces:**
- Consumes: `ShellHost`, `activateShell`, `COMMAND_IDS`, the model, and the bridge client (`connectBridge` from `./bridge-client/client.ts`).
- Produces: `dist/extension.cjs` — the packaged extension.

- [ ] **Step 1: Write the failing test**

`apps/desktop-extension/test/manifest.test.ts`:

- Read `apps/desktop-extension/package.json` and assert:
  - `main` is `"./dist/extension.cjs"`;
  - `engines.vscode` is present;
  - the manifest's `type`/`main` pair is loadable: `main.endsWith(".cjs")` OR `type !== "module"`;
  - the four contributed command ids are exactly `COMMAND_IDS`' values (imported from `../src/shell/commands.ts`);
  - the contributed view id is `codehaven.collaboration` and the view container id is `codehaven`;
  - the configuration property `codehaven.bridge.sessionFilePath` exists with type `string`;
  - every `$(codicon)` used in the manifest is a plain identifier with no path separators (a codicon reference must be `$(name)`, not `$(path/to/name)`).

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/manifest.test.ts`

Expected: FAIL — the manifest or the command ids do not match yet.

- [ ] **Step 3: Implement the adapter and the entry point**

- `src/shell/vscode-host.ts`: builds a `ShellHost` from the real `vscode` API:
  - `workspaceFolders()` → `vscode.workspace.workspaceFolders?.map((folder) => folder.name) ?? []`;
  - `isWorkspaceTrusted()` → `vscode.workspace.isTrusted`;
  - `onWorkspaceTrustGranted(listener)` → `vscode.workspace.onDidGrantWorkspaceTrust(listener)`;
  - `registerCommand(id, handler)` → `vscode.commands.registerCommand(id, handler)`;
  - `setStatusBar(presentation)` → keeps one `vscode.StatusBarItem` (`vscode.StatusBarAlignment.Left`, priority 100), sets `text` to the presentation's text, `tooltip`, `command` to `codehaven.openMissionControl`, and `backgroundColor` to `new vscode.ThemeColor(presentation.themeColorId)` when a theme color is given, otherwise `undefined`; then `item.show()`;
  - `setViewItems(items)` → pushes the items into a `vscode.TreeDataProvider` and fires `onDidChangeTreeData`;
  - `showInformation` / `showWarning` → `vscode.window.showInformationMessage` / `showWarningMessage`.
  - The tree provider maps a `ShellViewItem` to a `vscode.TreeItem` with `label`, `description`, `tooltip`, `iconPath: new vscode.ThemeIcon(item.iconId)`, and `command: item.commandId ? { command: item.commandId } : undefined`.
  - The view is created with `vscode.window.createTreeView("codehaven.collaboration", { treeDataProvider })` — a NATIVE tree view, no webview.
- `src/extension.ts`:
  ```ts
  import * as vscode from "vscode";
  import { activateShell } from "./shell/activate.ts";
  import { createVsCodeHost } from "./shell/vscode-host.ts";
  import { bridgeSessionDirectoryName, BRIDGE_SESSION_FILE_NAME } from "@codehaven/contracts";
  import { connectBridge } from "./bridge-client/client.ts";
  import * as os from "node:os";
  import * as path from "node:path";

  export function activate(context: vscode.ExtensionContext): void {
    const configured = vscode.workspace.getConfiguration("codehaven").get<string>("bridge.sessionFilePath", "");
    const sessionFilePath = configured || defaultSessionFilePath();
    const controller = activateShell(createVsCodeHost(), {
      sessionFilePath,
      connect: (path) => connectBridge({ sessionFilePath: path }),
    });
    context.subscriptions.push({ dispose: () => controller.dispose() });
  }
  ```
  with `defaultSessionFilePath()` computing `path.join(os.tmpdir(), bridgeSessionDirectoryName(username), BRIDGE_SESSION_FILE_NAME)`, where `username` comes from `os.userInfo().username` inside a try/catch that falls back to `"user"`.
  **The activation must NOT connect, spawn, or fetch.** `connectBridge` is only called from the `codehaven.connectBridge` command.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test apps/desktop-extension/test/manifest.test.ts`

Expected: PASS.

- [ ] **Step 5: Bundle and verify**

Run: `pnpm --filter @codehaven/desktop-extension build && node --test apps/desktop-extension/test/bundle.test.ts`

Expected: the bundle is written and the test passes. Confirm `apps/desktop-extension/dist/extension.cjs` contains `require("vscode")` and does not contain `@codehaven/contracts`.

- [ ] **Step 6: Run the full check set**

Run: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm build`

Expected: everything exits 0.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop-extension
git commit -m "feat(extension): add the VS Code adapter and extension entry point"
```

---

## Exit Criteria for This Plan

- [ ] Activation registers four commands, paints a status bar and a tree view, and starts nothing: no process, no Git command, no bridge connection, no network request.
- [ ] The five states (no folder, single folder, multi-root, untrusted, bridge offline) each produce a coherent view and a coherent status bar, and each names a next action.
- [ ] The bridge connects only through the explicit `codehaven.connectBridge` command, and never in an untrusted workspace.
- [ ] A failed bridge connection shows a fixed message that carries no path, token, or provider output.
- [ ] The packaged bundle exists, keeps `vscode` external, and resolves no workspace package at runtime.
- [ ] The manifest's contributed ids match the shell's registered ids (pinned by a test).
- [ ] `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, and `pnpm build` all exit 0.

## Follow-on Plans (not part of this plan)

1. **CP1.5 — Fork integration seam.** The editor-hosted smoke tests for the five shell states (empty window, normal workspace, multi-root, untrusted, offline) — a real editor, a real window, `xvfb` in CI — plus the CI artifact install of this extension into the fork build, the fork patch inventory, and the pinned editor version. The states are already unit-tested here; what remains is the editor-hosted proof.
2. **CP2 — Identity, workspaces, invites, and roles.** Replaces the sign-in placeholder with a real sign-in, and gives the workspace the identity the shell shows.
3. **CP3 — Sessions, plan, lanes, activity, and realtime.** Replaces the "Mission Control is not available yet" message with the real session overview.

## Implementation Amendments (recorded after execution)

1. **The bundle is `dist/extension.cjs`, not `dist/extension.js`.** The package is `"type": "module"` and the editor decides how to load an extension entry point by its file extension: a `.cjs` entry point is loaded with `require`, anything else with `import()`. A `.js` entry point under `"type": "module"` would therefore be loaded as ESM, and the bundle's `require("vscode")` would throw `ReferenceError: require is not defined in ES module scope` on activation. The alternative remedies (a nested `dist/package.json` with `{"type":"commonjs"}`, or an ESM bundle) either depend on Node's CommonJS named-export detection — which can fail SILENTLY, leaving an extension that never activates — or contradict the CommonJS constraint. Cost if wrong: the bundle file name changes and `main` follows it.
2. **The activity-bar container icon is `$(organization)`, not `organization`.** A bare string is not a codicon reference: the editor's `ThemeIcon.fromString` only matches the `$(name)` form, so a bare value is treated as a FILE PATH relative to the extension and the container renders no icon. Cost if wrong: one manifest value.
3. **The bundle test asserts the INTENT of "no `node_modules`", not the literal string.** esbuild writes a path comment per bundled file and pnpm's store path contains `node_modules`, so the literal assertion can never hold. The shipped test strips the comments and asserts that no `node_modules` appears in the emitted code and that every `require()` targets a builtin or `vscode` — a stronger check than the original wording.
