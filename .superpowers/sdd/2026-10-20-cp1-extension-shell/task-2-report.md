# Task 2 report — The shell state model (pure)

## What I implemented

`apps/desktop-extension/src/shell/model.ts` — a pure module (no `vscode` import, no I/O) that decides what the collaboration view and the status bar show, and returns plain data for the VS Code adapter (Task 5) to map onto real workbench objects later.

Exported names, exactly as the brief spells them (Tasks 3 and 4 import them):

- `type BridgeStatus = "idle" | "connecting" | "connected" | "failed" | "refused"`
- `type WorkspaceKind = "empty" | "single" | "multi"`
- `interface ShellState { workspace; workspaceLabel; workspaceDetail; isTrusted; bridge; bridgeDetail }`
- `interface ShellViewItem { id; label; description; tooltip; iconId; commandId?; warning }`
- `interface StatusBarPresentation { text; tooltip; iconId; themeColorId }`
- `deriveShellState(input): ShellState`
- `shellViewItems(state): ShellViewItem[]`
- `statusBarPresentation(state): StatusBarPresentation`

Behaviour, per the brief:

- `deriveShellState` maps the folder count to `empty` / `single` / `multi`; the label is `"No folder open"`, the folder's base name, or `"<name> +N more"`; the detail is the folder path(s) joined with `", "`.
- `shellViewItems` returns five rows in order — workspace (`folder` / `folder-opened` for a single folder), trust (`unlock` / `lock` + `warning: true` when untrusted, no `commandId`), bridge (`vm-connect` / `vm-outline` / `error` / `lock` with the specified labels and warnings, the failed row carrying `state.bridgeDetail` as its description), sign-in (`codehaven.signIn`), and mission control (`codehaven.openMissionControl`).
- `statusBarPresentation` returns the specified text / tooltip / icon / theme colour per bridge status, and an untrusted workspace forces `"statusBarItem.warningForeground"` with a tooltip that says the workspace is not trusted.

## What I tested and the results

`apps/desktop-extension/test/model.test.ts` — table-driven over the states (empty, single, multi, untrusted, connected, failed, refused), 29 assertions-in-subtests, all passing:

- folder count → workspace kind, label, and detail (empty / single / multi, the multi detail naming both folders);
- the empty view names the missing folder and the trust state;
- the untrusted view row warns and names the trust state;
- the connected bridge row says "Connected" and does not warn;
- the failed bridge row warns and carries the detail text;
- the refused bridge row warns and names the trust state;
- every view item across all seven states has a non-empty `iconId`, and every `commandId` present is one of the four contributed command ids;
- the sign-in and mission-control rows carry their command ids and their descriptions;
- the status bar text / icon / theme colour for all five bridge statuses;
- the status bar warns about an untrusted workspace.

## TDD Evidence

**RED** — `node --test apps/desktop-extension/test/model.test.ts` before the model existed:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/stanley/Projects/CodeHaven/apps/desktop-extension/src/shell/model.ts'
imported from /home/stanley/Projects/CodeHaven/apps/desktop-extension/test/model.test.ts
    code: 'ERR_MODULE_NOT_FOUND',
✖ apps/desktop-extension/test/model.test.ts (104.250715ms)
ℹ tests 1  ℹ pass 0  ℹ fail 1
```

Expected: the test imports `../src/shell/model.ts`, which did not exist yet.

**GREEN** — same command after the implementation:

```
ℹ tests 29
ℹ pass 29
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

**Package checks** (`pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`):

```
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 241
ℹ pass 240
ℹ fail 0
ℹ skipped 1        <- pre-existing skip in apps/local-agent-bridge/test/server.test.ts
$ biome check --formatter-enabled=false .
Checked 52 files in 62ms. No fixes applied.
$ biome format .
Checked 52 files in 27ms. No fixes applied.
```

`pnpm format:check` first flagged one line in `model.ts`; I ran `pnpm format` once (it touched only my file) and re-ran the check, which is now clean.

## Files changed

- `apps/desktop-extension/src/shell/model.ts` (new, 209 lines)
- `apps/desktop-extension/test/model.test.ts` (new, 196 lines)

No other file was touched; no dependency was added.

## Commit

`4a7cb22 feat(extension): add the pure shell state model`

## Self-review findings

- **Completeness:** every type, function, label, icon, theme colour and command id the brief names is present and asserted. The view-item `id`s (`workspace`, `trust`, `bridge`, `signIn`, `missionControl`) and the tooltips/descriptions the brief leaves open are my choice; the brief's fixed strings are copied verbatim, including the em dash and the ellipsis characters.
- **Quality:** no `vscode` import (grep: 0 hits), no `enum`/`namespace`/parameter properties, one exported function per decision, two lookup tables for the per-status labels/colours. `exactOptionalPropertyTypes` is honoured: the trust row simply omits `commandId` rather than setting it to `undefined`.
- **Discipline:** the model imports only `node:path` (for the folder's base name). No barrel file, no extra helpers, no speculative fields, no command wiring the brief does not specify.
- **Testing:** the tests assert real behaviour, not implementation shape. The output is pristine — no warnings, no skipped tests of mine.

## Issues and concerns

1. **Brief ambiguity, resolved in favour of the explicit Step 3 spec.** The Step 1 test list says the two-folder `workspaceLabel` "names both", while Step 3 specifies the multi label as `"<name> +N more"` (e.g. `"alpha +1 more"`), which names the first folder and counts the rest. I implemented Step 3 exactly, and the test asserts both parts of the state: the label is `"alpha +1 more"` and the detail is `"/home/ada/alpha, /home/ada/beta"`, so the state as a whole names both folders. If the intent was a label that lists both names, that is a one-line change in `deriveShellState`.
2. **The brief does not say which `commandId` the workspace, trust and bridge rows carry.** I left them without a command, because the brief only names commands for the sign-in and mission-control rows and explicitly says the trust row's `commandId` is undefined. The bridge's next action stays reachable through the `codehaven.connectBridge` command in the view title (already contributed by the manifest). If the reviewer wants the bridge row to carry `connectBridge` / `disconnectBridge`, that is one line in `shellViewItems`.
3. **Tooltips and the descriptions the brief leaves open are mine.** The failed bridge row's description is `state.bridgeDetail` as specified; the other bridge rows also use `state.bridgeDetail`, which in the shipped flow is the bridge manager's fixed, path-free message ("The local bridge could not be reached. Run the local bridge, then try again."), so every row names the next action. The trust and sign-in rows' descriptions/tooltips are my wording.

---

# Fix report — review round 1

Commit: `017352a test(extension): pin every bridge state in the shell model`
Files changed: `apps/desktop-extension/src/shell/model.ts`, `apps/desktop-extension/test/model.test.ts` (nothing else).

## What changed, per finding

**Finding 1 (important) — the `connecting` and `idle` bridge view rows were untested.**
The three single-purpose bridge tests ("the connected bridge state says so", "the failed bridge state warns and carries the detail", "the refused bridge state warns and names the trust state") are replaced by one table-driven test, "the bridge row names the state of the bridge", that covers ALL FIVE bridge statuses and asserts the `label`, the `iconId`, the `warning` flag and the `commandId` of the `bridge` row:

| status | label | iconId | warning | commandId |
|---|---|---|---|---|
| connected | `Local bridge: Connected` | `vm-connect` | false | — |
| connecting | `Local bridge: Connecting…` | `vm-connect` | false | — |
| idle | `Local bridge: Not running` | `vm-outline` | false | `codehaven.connectBridge` |
| failed | `Local bridge: Unavailable` | `error` | true | `codehaven.connectBridge` |
| refused | `Local bridge: Blocked — workspace is not trusted` | `lock` | true | — |

The failed row's detail assertion is kept in its own test ("the failed bridge state warns and carries the detail"), because the table does not cover the description. No production change was needed for this finding.

**Finding 2 (minor) — the five rows and their order were not pinned.**
New test "the view rows come in a fixed order": the row ids are exactly `["workspace", "trust", "bridge", "signIn", "missionControl"]`, in that order (`assert.deepEqual`). A dropped or reordered row now fails.

**Finding 3 (minor) — `statusBarPresentation` handed out the shared table entry by reference.**
`statusBarPresentation` now returns `{ ...base }` for a trusted workspace instead of the table entry itself. New test "the status bar presentation is a copy, not the shared table entry" mutates the returned object's `text` and asserts that a later call still returns `"$(vm-connect) Codehaven"`. The untrusted branch already built a fresh object, so it was never affected.

**Finding 4 (minor) — the bridge row named a state but not the next action.**
`BRIDGE_ITEM` gained an optional `commandId`: the `idle` and `failed` rows carry `codehaven.connectBridge` (the next action is to connect). `connecting`, `connected` and `refused` carry no command — a blocked bridge is unblocked by granting workspace trust, which the user does in the editor, not in the view. The bridge row spreads the property in only when it is present, so `exactOptionalPropertyTypes` holds and the rows without a command simply omit the key. The command id for each of the five statuses is pinned by the table in finding 1.

## Covering tests

| finding | test |
|---|---|
| 1 | "the bridge row names the state of the bridge" (5 subtests: connected, connecting, idle, failed, refused) |
| 2 | "the view rows come in a fixed order" |
| 3 | "the status bar presentation is a copy, not the shared table entry" |
| 4 | the `commandId` column of the table in finding 1 |

## Commands and output

**Test file** — `node --test apps/desktop-extension/test/model.test.ts`:

```
ℹ tests 35
ℹ pass 35
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

**Package checks** — `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`:

```
$ tsc --build && tsc -p tsconfig.test.json
ℹ tests 247
ℹ pass 246
ℹ fail 0
ℹ skipped 1        <- pre-existing skip in apps/local-agent-bridge/test/server.test.ts
$ biome check --formatter-enabled=false .
Checked 52 files in 62ms. No fixes applied.
$ biome format .
Checked 52 files in 19ms. No fixes applied.
```

`format:check` was clean on the first run; `pnpm format` was not needed.

**Mutation check (the new tests are not vacuous).** I broke the model three ways in a scratch copy and confirmed the new tests fail, then restored it:

- `"Local bridge: Connecting…"` → `"Local bridge: Connecting"`: the `connecting` subtest fails.
- `return { ...base }` → `return base`: "the status bar presentation is a copy, not the shared table entry" fails.
- dropping `commandId` from the `idle` bridge row: the `idle` subtest fails.

With all three mutations in place: `ℹ pass 31  ℹ fail 4`. After restoring the file: `ℹ pass 35  ℹ fail 0`, and `git diff` shows only the intended changes.

## Concerns

None. The two ambiguities I flagged in the first report (the multi-root label format, and the open-ended tooltips) are unchanged and still stand as documented above; finding 4 has now settled the question of the bridge row's command.
