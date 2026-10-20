# CP1.3 — Extension Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the first-party VS Code extension shell: activation that starts nothing, a collaboration activity-bar view, a status bar that shows the real state, a sign-in placeholder, and the empty / offline / untrusted states — all driven by a pure state model that is testable without launching an editor.

**Architecture:** The shell is split in two. Everything that decides anything is pure TypeScript with no `vscode` import: a state model (workspace kind, trust, bridge status → view items and a status bar presentation), a bridge manager (idle → connecting → connected → failed, with an explicit-user-action gate and an untrusted-workspace refusal), and an activation function that talks to a small `ShellHost` interface. The only file that imports `vscode` is a thin adapter that maps the shell's descriptors onto real workbench objects. That split is what makes the shell testable with `node --test` and no editor download.

**Tech Stack:** VS Code extension API (`@types/vscode` 1.140.0, editor under test 1.143.0), TypeScript 6.0.3 (ESM source, CJS bundle), esbuild 0.28.2 (bundle, `vscode` external), Node 26.7.0, `node --test`, Biome 2.5.15, pnpm 12.14.0.

**Spec:**
- `references and planning/development-roadmap-and-checkpoints.md` — §6 CP1.3 (extension shell), §6 CP1 exit gate, §14.3 editor and frontend quality
- `references and planning/frontend-design-guide.md` — §3 workbench layout, §6 state language, §8 native workbench first, §13 UI quality checklist
- `references and planning/architecture-blueprint.md` — §"Security, privacy, and reliability requirements" (workspace trust, no silent local execution)
- `AGENTS.md` (repo root) — toolchain, architecture constraints
- `docs/superpowers/plans/2026-10-20-cp1-bridge-handshake.md` — the bridge client this shell consumes

**Scope note:** The roadmap's CP1.3 also asks for "extension smoke tests for empty window, normal workspace, multi-root workspace, untrusted workspace, and offline startup". Those smoke tests need a real editor (download + `xvfb` + a window), which is exactly what CP1.5 owns ("CI that installs the first-party extension artifact into the selected fork build" and "a smoke-tested editor build"). This plan delivers the same five states as **unit-level** state-model and activation tests, with the editor-hosted smoke tests deferred to CP1.5 — recorded as an amendment below with its cost.

## Global Constraints

- Node `>= 26.7.0`; pnpm `12.14.0`; TypeScript `6.0.3`; esbuild `0.28.2`; `@types/vscode` `1.140.0`; zod `4.6.7`. Exact pins, no `^`/`~`.
- Source is ESM with `module`/`moduleResolution` = `nodenext`; every relative import carries an explicit `.ts` extension.
- `verbatimModuleSyntax` and `erasableSyntaxOnly` are on: no `enum`, no `namespace`, no parameter properties, no decorators.
- Tests use the Node built-in runner (`node --test`). No test framework, assertion library, or TS loader dependency.
- Biome is the only linter and formatter. The root `lint` script is `biome check --formatter-enabled=false .`.
- **Only `src/extension.ts` and the VS Code adapter may import `vscode`.** Every other module in the extension package is testable without an editor.
- **Activation must not start a process, run a Git command, connect to the bridge, or touch the network.** The bridge is connected only by an explicit user command, and never in an untrusted workspace.
- Semantic UI states map to VS Code theme tokens and Codicons. No hard-coded colors, no inline hex.
- The extension package is bundled with esbuild into a CommonJS `dist/extension.cjs` with `vscode` marked external. The `.cjs` extension is REQUIRED: the package is `"type": "module"`, and the editor decides how to load an extension entry point by its extension (`.cjs` means CommonJS, anything else means ESM) — a `.js` entry point under `"type": "module"` would be loaded as ESM and the bundle's `require("vscode")` would throw.
- One logical conventional commit per task. No grouped commits.
- The VS Code fork in `vscode/` stays outside this workspace, outside Biome's scan, and outside every build.

## Review Focus

The five failure classes most likely to hurt a user even when the happy path works. Each line is pinned by a test in the task that owns the code.

1. **The editor becomes unusable in a degraded state.** No folder open, a multi-root folder, an untrusted folder, and a bridge that is not running must each leave a coherent, readable shell — never a blank panel, a spinner, or an exception.
2. **Local execution without an explicit user action.** Opening a workspace, granting trust, or activating the window must not start the bridge, spawn a process, run Git, or make a network request. A user who never asks for collaboration gets a static editor.
3. **The untrusted-workspace boundary.** In an untrusted workspace the extension must refuse to connect the bridge, must say why, and must not be recoverable into a connected state without trust being granted.
4. **A state the user cannot act on.** Every state shown in the view or the status bar must name the next action, and every action must be reachable. The status bar is never the only place an error appears.
5. **A shipped bundle that does not match the source.** The packaged `dist/extension.cjs` must contain the shell's code, must keep `vscode` external (the editor provides it), and must not resolve the workspace packages at runtime.

---

## File Structure

```
apps/desktop-extension/
  package.json                 # VS Code extension manifest + npm workspace manifest
  tsconfig.json                # app types: node + vscode; emits to dist/tsc (esbuild owns dist/)
  esbuild.config.mjs           # bundle config: entry src/extension.ts, out dist/extension.cjs, vscode external
  src/extension.ts             # the ONLY file that imports vscode; builds the host and activates the shell
  src/shell/host.ts            # the ShellHost interface the shell needs from the editor
  src/shell/model.ts           # pure: ShellState, deriveShellState, view items, status bar presentation
  src/shell/bridge-manager.ts  # pure: bridge state machine, explicit-action gate, untrusted refusal
  src/shell/activate.ts        # pure: command registration, state wiring, controller
  src/shell/commands.ts        # command ids
  src/shell/vscode-host.ts     # the vscode adapter: descriptors -> TreeItem / StatusBarItem / ThemeIcon
  test/model.test.ts
  test/bridge-manager.test.ts
  test/activate.test.ts
  test/manifest.test.ts        # the manifest's contributed ids match the shell's registered ids
  test/bundle.test.ts          # esbuild produces a CJS bundle with vscode external and no workspace imports
```

`packages/contracts` gains two small additions used by both the bridge and the extension: the session file name and the session directory name, so neither side hard-codes the other's convention.

---

### Task 1: Extension manifest, build pipeline, and bundle

**Files:**
- Modify: `apps/desktop-extension/package.json`
- Modify: `apps/desktop-extension/tsconfig.json`
- Create: `apps/desktop-extension/esbuild.config.mjs`
- Create: `apps/desktop-extension/test/bundle.test.ts`
- Modify: `packages/contracts/src/bridge.ts` (+ its test), `packages/contracts/src/index.ts`

**Interfaces:**
- Consumes: the existing `apps/desktop-extension/src/bridge-client/` client.
- Produces:
  - `BRIDGE_SESSION_FILE_NAME = "session.json"` and `bridgeSessionDirectoryName(username: string): string` (returns `codehaven-bridge-<username>`) in `packages/contracts/src/bridge.ts`, re-exported from the barrel.
  - The extension manifest: `main` → `./dist/extension.cjs`, `engines.vscode` → `^1.140.0`, `contributes` (activity bar container, a tree view, four commands, one configuration property), and the scripts `build` (esbuild) and `watch` (esbuild --watch).
  - `apps/desktop-extension/esbuild.config.mjs` exporting the esbuild options object (typed with a `/** @type {import("esbuild").BuildOptions} */` annotation).
  - `dist/extension.cjs` — a CommonJS bundle with `vscode` external.

- [ ] **Step 1: Write the failing bundle test**

`apps/desktop-extension/test/bundle.test.ts`:

- Import `build` from `esbuild` and run the bundle programmatically into a temp outfile using the exported options from `esbuild.config.mjs` (override `outfile` and `write: false`).
- Assert the output is non-empty and contains `require("vscode")` — the editor provides that module, so it must stay external.
- Assert the output does NOT contain the string `@codehaven/contracts` — the workspace package must be BUNDLED, not resolved at runtime.
- Assert the output does not contain the string `node_modules` — no dependency is left to be resolved at runtime. (esbuild writes a path comment per bundled file, and pnpm's store path contains `node_modules`; assert the intent instead — no `node_modules` in the emitted CODE, and every `require()` targets a builtin or `vscode`.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test apps/desktop-extension/test/bundle.test.ts`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `../esbuild.config.mjs`.

- [ ] **Step 3: Add the shared session-file convention to the contracts**

In `packages/contracts/src/bridge.ts`:

```ts
export const BRIDGE_SESSION_FILE_NAME = "session.json";
export function bridgeSessionDirectoryName(username: string): string {
  return `codehaven-bridge-${username}`;
}
```

Re-export both from `packages/contracts/src/index.ts` and update the barrel's expected export list in `packages/contracts/test/index.test.ts`. Add a test in `packages/contracts/test/bridge.test.ts`: `bridgeSessionDirectoryName("ada")` is `"codehaven-bridge-ada"`, and `BRIDGE_SESSION_FILE_NAME` is `"session.json"`.

- [ ] **Step 4: Write the extension manifest**

Rewrite `apps/desktop-extension/package.json` as BOTH the VS Code extension manifest and the workspace package manifest:

```json
{
  "name": "@codehaven/desktop-extension",
  "displayName": "Codehaven",
  "description": "Collaborate with local coding agents in shared, Git-backed sessions.",
  "version": "0.1.0",
  "publisher": "codehaven",
  "license": "UNLICENSED",
  "private": true,
  "type": "module",
  "engines": { "vscode": "^1.140.0" },
  "categories": ["Other"],
  "main": "./dist/extension.cjs",
  "activationEvents": [],
  "capabilities": {
    "untrustedWorkspaces": {
      "supported": true,
      "restrictedConfigurations": ["codehaven.bridge.sessionFilePath"]
    }
  },
  "exports": {
    ".": "./src/bridge-client/client.ts",
    "./errors": "./src/bridge-client/errors.ts"
  },
  "contributes": {
    "viewsContainers": {
      "activitybar": [
        {
          "id": "codehaven",
          "title": "Codehaven",
          "icon": "$(organization)"
        }
      ]
    },
    "views": {
      "codehaven": [{ "id": "codehaven.collaboration", "name": "Collaboration" }]
    },
    "commands": [
      { "command": "codehaven.connectBridge", "title": "Connect Local Bridge", "icon": "$(vm-connect)" },
      { "command": "codehaven.disconnectBridge", "title": "Disconnect Local Bridge", "icon": "$(vm-outline)" },
      { "command": "codehaven.signIn", "title": "Sign In", "icon": "$(sign-in)" },
      { "command": "codehaven.openMissionControl", "title": "Open Mission Control", "icon": "$(dashboard)" }
    ],
    "configuration": {
      "title": "Codehaven",
      "properties": {
        "codehaven.bridge.sessionFilePath": {
          "type": "string",
          "default": "",
          "description": "Path to the local bridge session file. Empty uses the default per-user session directory."
        }
      }
    },
    "menus": {
      "view/title": [
        {
          "command": "codehaven.connectBridge",
          "when": "view == codehaven.collaboration",
          "group": "navigation@1"
        }
      ]
    }
  },
  "scripts": {
    "build": "node esbuild.config.mjs",
    "watch": "node esbuild.config.mjs --watch",
    "typecheck": "tsc --build"
  },
  "dependencies": { "@codehaven/contracts": "workspace:*" },
  "devDependencies": {
    "@types/node": "26.6.5",
    "@types/vscode": "1.140.0",
    "esbuild": "0.28.2",
    "typescript": "6.0.3"
  }
}
```

Keep the `exports` map exactly as it is — the integration suite imports the client through it.

- [ ] **Step 5: Write the build pipeline**

`apps/desktop-extension/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist/tsc",
    "tsBuildInfoFile": "dist/tsc/.tsbuildinfo",
    "types": ["node", "vscode"]
  },
  "include": ["src/**/*.ts"]
}
```

`"types": ["node", "vscode"]` is REQUIRED: TypeScript 6 no longer auto-includes `@types` packages, so without it the `vscode` module has no types.

`apps/desktop-extension/esbuild.config.mjs`:

```js
import { build, context } from "esbuild";
import { pathToFileURL } from "node:url";

export const options = {
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.cjs",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["vscode"],
  sourcemap: true,
  minify: process.env.NODE_ENV === "production",
  logLevel: "info",
};

const isEntryPoint = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  if (process.argv.includes("--watch")) {
    const ctx = await context(options);
    await ctx.watch();
  } else {
    await build(options);
  }
}
```

The module MUST NOT build when it is merely imported — the test imports it to read `options`. Use the entry-point guard above (`pathToFileURL` comes from `node:url`).

- [ ] **Step 6: Run the checks**

Run: `node --test apps/desktop-extension/test/bundle.test.ts && pnpm --filter @codehaven/desktop-extension build && pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`

Expected: everything exits 0; `apps/desktop-extension/dist/extension.cjs` exists.

- [ ] **Step 7: Commit**

```bash
git add apps/desktop-extension packages/contracts pnpm-lock.yaml
git commit -m "feat(extension): add the extension manifest and bundle pipeline"
```

---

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

- No folder, trusted, bridge idle → `workspace` is `"empty"`, `workspaceLabel` is `"No folder open. Open a folder to collaborate."`.
- One folder → `workspace` is `"single"`, `workspaceLabel` is the folder's name.
- Two folders → `workspace` is `"multi"`, `workspaceLabel` names both.
- `shellViewItems` for the empty state contains an item whose label is `"No folder open. Open a folder to collaborate."` and one whose label mentions the trust state.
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

- `deriveShellState` maps `workspaceFolders.length` to `empty` / `single` / `multi`; `workspaceLabel` is `"No folder open. Open a folder to collaborate."` for empty, the single folder's base name for one, and `"<name> +N more"` for many; `workspaceDetail` is the folder path(s) joined with `, `.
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
- `disconnect()` sets `{ status: "idle", detail: "The local bridge is not running. Select the bridge row to connect." }` and notifies.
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
    - `onWorkspaceTrustGranted(listener: () => void): () => void` — it returns a REMOVER, because `dispose()` must be able to unsubscribe;
    - `registerCommand(id: string, handler: () => void | Promise<void>): void`;
    - `setStatusBar(presentation: StatusBarPresentation): void`;
    - `setViewItems(items: readonly ShellViewItem[]): void`;
    - `showInformation(message: string): void`;
    - `showWarning(message: string): void`;
  - `src/shell/activate.ts` exporting `activateShell(host: ShellHost, options: { sessionFilePath: string; connect: (sessionFilePath: string) => Promise<{ close(): void } | void> }): { dispose(): void }` and the command handlers it registers. (The `connect` option returns the transport handle so the wiring can close it; the MANAGER's own `connect` contract stays `Promise<void>`.)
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
  - If a transport arrives AFTER the shell was disposed (or after the shell stopped wanting it), the wiring closes it immediately instead of storing it — a handle nobody will ever close is a leaked socket.
  - When workspace trust is GRANTED while the bridge state is `"refused"`, the wiring resets the manager to `idle` before repainting, so the view cannot show "Trusted" next to "Blocked — workspace is not trusted".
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
    - `workspaceFolders()` → `vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? []` — the PATHS, so the model's label is the folder's base name and its detail is where it is;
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
3. **The manifest declares `capabilities.untrustedWorkspaces.supported: true`.** Without it the editor DISABLES the extension in a Restricted Mode workspace (the extension host never loads it), so the shell's whole refusal path — the "Blocked — workspace is not trusted" row, the warning, the trust-grant reset — would be dead code in the product, and the collaboration view would be blank. `restrictedConfigurations` keeps an untrusted `.vscode/settings.json` from choosing the bridge session file. Cost if wrong: the extension would be disabled in untrusted workspaces instead of degrading.
4. **The `idle` and empty states name their next action.** The plan's Exit Criterion says every state names a next action; the `idle` bridge detail ("The local bridge is not running. Select the bridge row to connect.") and the empty-workspace label named only a state. They now name the action. Cost if wrong: two strings.
5. **The command ids are imported, not re-typed.** `model.ts` and `model.test.ts` now import `COMMAND_IDS` from `commands.ts` instead of carrying literal copies, so a renamed command cannot leave a tree row pointing at a command that does not exist. Cost if wrong: none.
6. **The host returns folder PATHS, and the model derives the label from them.** The plan contradicted itself (the model spec says the detail is the path; the adapter spec said the folder name). The adapter now returns `folder.uri.fsPath`; the model's base name is the label and the path is the detail, so the two are consistent. Cost if wrong: one adapter expression.
7. **The `warning` flag is rendered.** A warning row's tree icon carries the warning theme color, so the state is not carried by the glyph alone. Cost if wrong: one argument.
8. **The bridge row carries `codehaven.connectBridge` in the `idle` and `failed` states** — connecting is the next action there. Cost if wrong: one field per row.
3. **The bundle test asserts the INTENT of "no `node_modules`", not the literal string.** esbuild writes a path comment per bundled file and pnpm's store path contains `node_modules`, so the literal assertion can never hold. The shipped test strips the comments and asserts that no `node_modules` appears in the emitted code and that every `require()` targets a builtin or `vscode` — a stronger check than the original wording.
