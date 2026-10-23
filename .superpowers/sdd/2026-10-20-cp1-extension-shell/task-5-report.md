# Task 5 report — the VS Code adapter and the shipped extension entry point

**Status:** DONE_WITH_CONCERNS
**Commit:** `3364245` — feat(extension): add the VS Code adapter and extension entry point
**Branch:** `feature/cp1-foundation`

---

## What I implemented

### `apps/desktop-extension/src/shell/vscode-host.ts` (new)

The only new module that touches the editor API. It maps the shell's pure
descriptors onto real workbench objects and implements every member of
`ShellHost`:

| ShellHost member | Editor object |
|---|---|
| `workspaceFolders()` | `vscode.workspace.workspaceFolders?.map((folder) => folder.name) ?? []` |
| `isWorkspaceTrusted()` | `vscode.workspace.isTrusted` |
| `onWorkspaceTrustGranted(listener)` | `vscode.workspace.onDidGrantWorkspaceTrust(listener)`, returning a remover that disposes the subscription |
| `registerCommand(id, handler)` | `vscode.commands.registerCommand(id, handler)` |
| `setStatusBar(presentation)` | one `vscode.StatusBarItem` (`StatusBarAlignment.Left`, priority 100): `text`, `tooltip`, `command = codehaven.openMissionControl`, `backgroundColor = new vscode.ThemeColor(themeColorId)` or `undefined`, then `show()` |
| `setViewItems(items)` | replaces the rows of the tree provider and fires `onDidChangeTreeData` |
| `showInformation` / `showWarning` | `vscode.window.showInformationMessage` / `showWarningMessage` |

The tree provider maps a `ShellViewItem` to a `vscode.TreeItem` with `label`,
`description`, `tooltip`, `iconPath: new vscode.ThemeIcon(item.iconId)` and
`command` when the row names one. The view is a **native** tree view:
`vscode.window.createTreeView("codehaven.collaboration", { treeDataProvider })`
— no webview.

### `apps/desktop-extension/src/extension.ts` (changed)

The placeholder `activate` (which pushed an empty `Disposable.from()`) now
builds the host, activates the shell, and hands the disposables to the editor:

```ts
export function activate(context: vscode.ExtensionContext): void {
  const configured = vscode.workspace
    .getConfiguration("codehaven")
    .get<string>("bridge.sessionFilePath", "");
  const sessionFilePath = configured || defaultSessionFilePath();
  const host = createVsCodeHost();
  const controller = activateShell(host, {
    sessionFilePath,
    connect: (filePath) => connectBridge({ sessionFilePath: filePath }),
  });
  // The shell goes first, so it stops painting before the editor objects it
  // painted on are disposed.
  context.subscriptions.push({ dispose: () => controller.dispose() }, host);
}
```

`defaultSessionFilePath()` was already in the file from Task 1 and is kept
unchanged: `path.join(os.tmpdir(), bridgeSessionDirectoryName(username),
BRIDGE_SESSION_FILE_NAME)` with `os.userInfo().username` in a try/catch that
falls back to `"user"`.

**Activation connects nothing.** `connectBridge` is only reachable through the
`options.connect` callback, which the bridge manager calls only from
`connectNow()`, which only the `codehaven.connectBridge` command calls.

### `apps/desktop-extension/test/manifest.test.ts` (new)

Seven tests over `apps/desktop-extension/package.json`: the entry point
(`./dist/extension.cjs`), `engines.vscode`, the loadable `type`/`main` pair,
the four contributed command ids against `COMMAND_IDS`, the
`codehaven.collaboration` view in the `codehaven` container, the
`codehaven.bridge.sessionFilePath` string setting, and every `$(codicon)` in
the manifest being a plain identifier (no path separators).

---

## What I tested and the results

| Command | Result |
|---|---|
| `node --test apps/desktop-extension/test/manifest.test.ts` | 7 pass, 0 fail |
| `node --test apps/desktop-extension/test/bundle.test.ts` | 4 pass, 0 fail |
| `pnpm lint` | clean |
| `pnpm format:check` | clean (one `pnpm format` run fixed my test file) |
| `pnpm typecheck` | clean |
| `pnpm test` | 281 tests, 280 pass, 0 fail, 1 skipped |
| `pnpm test:integration` | 19 pass, 0 fail |
| `pnpm test:e2e` | 0 tests, 0 fail |
| `pnpm build` | clean |
| `pnpm --filter @codehaven/desktop-extension build` | `dist/extension.cjs` written (774.6 kb) |

**Bundle contents (verified on the emitted file):** `require("vscode")` is
present; `@codehaven/contracts` does not appear; the only requires are
`node:os`, `node:path`, `node:crypto`, `node:fs`, `node:net` and `vscode`;
no `node_modules` appears in the emitted code.

**Local smoke check (not committed, `/tmp/opencode/smoke-extension.mjs`):**
the shipped bundle was loaded against a fake editor API and `activate` was
called. It confirms:

- exactly the four `COMMAND_IDS` are registered;
- one status bar item is created (`Left`, priority 100), shown, with the
  `codehaven.openMissionControl` command and no background colour at idle;
- the tree view is `codehaven.collaboration` with five rows, the right labels,
  descriptions, icons and row commands;
- activation shows no message and connects nothing (the status bar is still
  the idle state after activation);
- running `codehaven.connectBridge` against a bridge that is not there is the
  only path to a connection, and it paints `$(error) Codehaven` with the
  warning theme colour and the row `Local bridge: Unavailable` — no path, no
  token;
- disposing the subscriptions lets go of everything.

---

## Files changed

- `apps/desktop-extension/src/shell/vscode-host.ts` (new, 137 lines)
- `apps/desktop-extension/src/extension.ts` (changed: the real `activate`)
- `apps/desktop-extension/test/manifest.test.ts` (new, 84 lines)

No other file was touched, and no dependency was added.

---

## Self-review findings

1. **The test did not fail first — the plan's expectation is stale.** The
   manifest was already written and shipped in Task 1, so every assertion in
   the brief's Step 1 already held and `manifest.test.ts` passed on its first
   run. I checked the test is not vacuous: a path-style codicon, a wrong
   command id, a missing view id or a missing setting each fail it. The part
   of this task that was genuinely missing — the adapter and the entry point —
   is not reachable from `node --test` (see the concerns below), so the
   editor-hosted proof is CP1.5's.
2. **Four deliberate deviations from the brief**, each forced by the editor's
   real API:
   - `treeItem.command` carries a `title` (the row's label). `vscode.Command`
     requires `title`, so the brief's `{ command: item.commandId }` does not
     typecheck (`TS2741`).
   - the command is assigned only when the row names one, instead of assigning
     `undefined`. `TreeItem.command?: Command` plus the repo's
     `exactOptionalPropertyTypes` forbids writing `undefined` to an optional
     property. Same runtime result.
   - **`setViewItems` replaces the rows rather than "pushing" them.** Pushing
     would duplicate every row on each repaint.
   - **the adapter is disposable.** `createVsCodeHost()` returns a
     `VsCodeHost` (a `ShellHost` plus `dispose()`), and `activate` pushes it
     into `context.subscriptions`. The editor does **not** dispose
     extension-owned registrations when an extension deactivates — only
     `context.subscriptions` are cleaned
     (`vscode/src/vs/workbench/api/common/extHostExtensionService.ts:585`,
     `extHostCommands.ts:164`, `extHostTreeViews.ts:85`). Without this, the
     tree view, the status bar entry and the four command registrations leak,
     and a re-activation would throw
     `command 'codehaven.connectBridge' already exists`.
3. **The adapter has no unit test.** `node:test`'s `mock.module` is
   `undefined` in Node 26.7 without `--experimental-test-module-mocks`, and the
   root `pnpm test` script passes no flags — mocking `vscode` would need a
   change to the root `package.json`, a file this brief does not name. The
   local smoke check above covers the same ground for this session.
4. **`ShellViewItem.warning` is not mapped by the adapter.** The brief's
   mapping list (label, description, tooltip, iconPath, command) does not
   include it, and the warning already shows through the row icon
   (`error`, `lock`) and the status bar's theme colour.
5. **`bridge.sessionFilePath` is read once, at activation.** Changing the
   setting needs a window reload. That is what the brief specifies.
6. The `connect` callback's parameter is named `filePath`, not `path`: the
   brief's snippet shadows the `node:path` import with it.

---

## Issues or concerns

- **Plan discrepancy (not a code problem):** Step 2 of the brief expects the
  manifest test to fail; it cannot, because Task 1 already shipped a manifest
  that satisfies every assertion. The plan text should say "the manifest
  test pins the manifest Task 1 shipped".
- **No unit coverage for the adapter** in the `node --test` suite, for the
  reason in self-review item 3. If the reviewer wants the adapter covered
  here, the cheapest fix is a `--experimental-test-module-mocks` flag on the
  root `pnpm test` script plus a mock of the `vscode` module — a change to a
  file outside this brief's scope.

---

# Fix wave — the whole-branch review findings

**Status:** DONE_WITH_CONCERNS
**Commit:** `57fbe34` — fix(extension): run in untrusted workspaces and close abandoned transports

Seven files changed, all of them on the wave's allowed list:
`apps/desktop-extension/package.json`,
`src/shell/activate.ts`, `src/shell/model.ts`, `src/shell/vscode-host.ts`,
`test/activate.test.ts`, `test/manifest.test.ts`, `test/model.test.ts`.
`bridge-manager.ts`, `bridge-manager.test.ts`, `commands.ts`, `host.ts` and
`extension.ts` were not touched. No command id, placeholder message, host
interface or manager behaviour changed.

## 1. (Critical) The extension is disabled in an untrusted workspace

**`apps/desktop-extension/package.json`** — added the capability verbatim:

```json
"capabilities": {
  "untrustedWorkspaces": {
    "supported": true,
    "restrictedConfigurations": ["codehaven.bridge.sessionFilePath"]
  }
}
```

It sits right after `activationEvents`, before `exports`. The extension now
loads in a Restricted Mode workspace, so the refusal path (the blocked row,
the warning, the trust-grant reset) is live code and the collaboration view
is not blank in the degraded state. The restricted configuration keeps an
untrusted `.vscode/settings.json` from choosing the bridge session file — the
extension then falls back to the default per-user session path.

**Covering test** — `test/manifest.test.ts`, "the manifest keeps the extension
alive in an untrusted workspace": asserts the capability exists, that
`supported` is `true`, and that `restrictedConfigurations` is exactly
`["codehaven.bridge.sessionFilePath"]`.

## 2. (Important) An abandoned connect leaked its socket

**`src/shell/activate.ts`** — the wiring now keeps a monotonic `connectSeq`:

```ts
const seq = ++connectSeq;
const opened = (await options.connect(sessionFilePath)) ?? null;
if (disposed || seq !== connectSeq) {
  closeHandle(opened);
  return;
}
const previous = client;
client = opened;
closeHandle(previous);
```

- the attempt number is taken **before** the await, so a completion that
  arrives after a newer attempt started is told apart from the live one;
- a handle that arrives too late (the shell is gone, or a newer attempt
  overtook it) is closed and never stored;
- a handle that IS stored closes the **previous** handle instead of dropping
  it;
- the stale `ponytail:` comment ("the client is closed by the next attempt or
  by dispose()") is replaced with a true one: a connect that never settles
  holds its socket until it does, and the bridge client's own timeout bounds
  the wait.

**Covering tests** — `test/activate.test.ts`:

- "an abandoned connect closes its transport and keeps the live one": connect
  → disconnect → connect → both gates open → the abandoned transport is
  closed, the live one is still open, and the disconnect closes it too.
- "a connect that replaces another closes the one it replaces": a second
  connect leaves no open socket behind.

**Regression proof.** With the pre-fix wiring restored (no `connectSeq` gate,
no previous-handle close) the first new test fails:

```
✖ an abandoned connect closes its transport and keeps the live one
  AssertionError [ERR_ASSERTION]: the abandoned transport is still open
```

and passes with the fix. Worth recording: the **previous-handle close alone**
also closes the abandoned transport in this scenario (the abandoned handle
arrives first and is then replaced), so the two halves of the fix overlap;
the `connectSeq` gate is what makes the outcome independent of the order the
two attempts resolve in. The second test ("a connect that replaces another…")
passes with and without the fix — the manager's `connecting` transition
already closes the client it replaces — so it is a behaviour pin, not a
discriminating test.

## 3. (Important) The command ids are duplicated as literals

**`src/shell/model.ts`** now imports `COMMAND_IDS` from `./commands.ts`
(`commands.ts` has no imports, so there is no cycle) and uses
`COMMAND_IDS.connectBridge`, `COMMAND_IDS.signIn` and
`COMMAND_IDS.openMissionControl` in the row tables. The three literals are
gone.

**`test/model.test.ts`** imports the same `COMMAND_IDS`; the local
four-element array is replaced by `CONTRIBUTED_COMMAND_IDS =
Object.values(COMMAND_IDS)`, and the case table and the sign-in /
mission-control assertions now name the ids through `COMMAND_IDS`. There is
now one source of truth for the ids, and the "a view item may only name a
contributed command" test checks against it.

## 4. (Important) The idle and empty states named a state, not an action

- the empty-workspace label is now **"No folder open. Open a folder to
  collaborate."** (`model.ts`, `deriveShellState`);
- the idle bridge detail is now **"The local bridge is not running. Select
  the bridge row to connect."**

**How the idle string is produced.** The state sentence ("The local bridge is
not running.") belongs to the bridge manager, which this wave may not change,
so the **model** owns the action and composes it onto the detail it is
given: `model.ts` gains a per-status `BRIDGE_ACTION` table
(`idle: "Select the bridge row to connect."`) and `deriveShellState` builds
`bridgeDetail` as `describeBridge(detail, action)`. The result is exactly the
required sentence, the manager keeps owning the state sentence (nothing is
dead or duplicated), and the row's description and tooltip pick it up through
the existing `state.bridgeDetail`. Every other status keeps its detail
unchanged — the `failed` and `refused` details already name their action.

**Covering tests** — `test/model.test.ts`:

- "the idle bridge detail names the next action" asserts the composed
  detail is exactly `"The local bridge is not running. Select the bridge row
  to connect."` and that the bridge row shows it;
- "a state that waits for nothing keeps its detail as it is" asserts the
  connected status is untouched;
- "the empty workspace names the next action" and the two updated label
  assertions pin the empty label.

## 5. (Minor) The warning flag is rendered

**`src/shell/vscode-host.ts`** — a warning row's icon wears the warning
colour:

```ts
treeItem.iconPath = new vscode.ThemeIcon(
  item.iconId,
  item.warning ? new vscode.ThemeColor("statusBarItem.warningForeground") : undefined,
);
```

## 6. (Minor) The workspace row shows the path

**`src/shell/vscode-host.ts`** — the host returns the folder PATHS:
`vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? []`.
The model's base name is still the label ("project") and the detail is now
where the folder is ("/home/ada/project"). The plan (line 518) already
asked for the paths, so this removes the contradiction.

## Commands and output

```
$ node --test "apps/desktop-extension/test/*.test.ts"
ℹ tests 79   ℹ pass 79   ℹ fail 0

$ pnpm lint                     → Checked 60 files. No fixes applied.
$ pnpm format:check             → Checked 60 files. No fixes applied.
                                 (one `pnpm format` run before it fixed 2 files)
$ pnpm typecheck                → clean
$ pnpm test                     → ℹ tests 287  ℹ pass 286  ℹ fail 0  ℹ skipped 1
$ pnpm test:integration         → ℹ tests 19   ℹ pass 19   ℹ fail 0
$ pnpm test:e2e                 → ℹ tests 0    ℹ pass 0    ℹ fail 0
$ pnpm build                    → clean
$ pnpm --filter @codehaven/desktop-extension build → dist/extension.cjs written
```

The shipped bundle still resolves nothing at runtime: its only requires are
`node:os`, `node:path`, `node:crypto`, `node:fs`, `node:net` and `vscode`;
`@codehaven/contracts` does not appear in it and no `node_modules` path does.

The local fake-editor smoke check (`/tmp/opencode/smoke-extension.mjs`, not
committed) was re-run against the new bundle and reports **SMOKE OK**: the
workspace row shows the paths ("/home/ada/project, /home/ada/other") with the
base name as the label, the idle bridge row reads "The local bridge is not
running. Select the bridge row to connect.", the four commands register, one
status bar item is created, activation connects nothing, and the connect
command stays the only path to a connection.

## Concerns

1. **Item 4 needed the idle detail composed in the model.** The required
   sentence's first half lives in `bridge-manager.ts` (`DETAILS.idle`), which
   this wave may not change — and `test/bridge-manager.test.ts` holds a
   second copy of that table, which is also outside the allowed list. So the
   model owns the action and joins it onto the detail it receives
   (`BRIDGE_ACTION` + `describeBridge`), which produces the required
   sentence exactly and leaves the manager untouched. The alternative — a
   literal full sentence in the model — would have left the manager's idle
   detail shadowed and duplicated the state sentence in two modules.
2. **The `connectSeq` gate and the previous-handle close overlap.** Either
   one alone closes the abandoned transport in the reviewed scenario; both
   are in, as ruled, so the outcome no longer depends on the order the two
   attempts resolve in.
3. The second new test ("a connect that replaces another closes the one it
   replaces") passes with and without the fix — the manager's `connecting`
   transition already closes the client it replaces. It is kept as a
   behaviour pin.
