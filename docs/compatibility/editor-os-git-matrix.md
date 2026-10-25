# Editor, OS, and Git host compatibility matrix

**Status:** 2026-10-23. Satisfies the CP0.2 artifact `docs/compatibility/editor-os-git-matrix.md`.
It records what is pinned and verified today. It does **not** select the supported OS set or Git
host — CP0.2 requires a distribution prototype before that choice, and the prototype has not run.
Those rows are marked `undecided`, which is a real state, not a placeholder.

## 1. Editor build

| Item | Value | Evidence |
|---|---|---|
| Upstream version pinned | `1.143.0` (`code-oss-dev`) | `vscode/package.json` |
| Form | vendored working tree at `vscode/` | 20,790 tracked files; `vscode/.git-local/` is gitignored and absent in a clone |
| Built? | **No.** Source only — no `vscode/out/`, no `vscode/node_modules/` | `ls vscode/out` → absent |
| Extension API types | `@types/vscode` `1.140.0` | `apps/desktop-extension/package.json` |
| Declared engine | `^1.140.0` | same |

The vendored tree cannot be launched without a full `npm install` + compile inside `vscode/`. That
build is **not** part of any workspace script, CI job, or check, and nothing in this repository
currently produces a runnable editor. Any statement that the extension "runs in the fork" is
therefore unverified.

## 2. Extension API surface actually used

Two files import `vscode`: `apps/desktop-extension/src/extension.ts` and
`apps/desktop-extension/src/shell/vscode-host.ts`. Between them they touch exactly:

| Namespace / type | Used for |
|---|---|
| `workspace` | workspace folders, trust (`isTrusted`), configuration |
| `window` | `createTreeView`, `createStatusBarItem`, `showInformationMessage`, `registerTreeDataProvider` |
| `commands` | `registerCommand`, `executeCommand` |
| `TreeDataProvider`, `TreeItem` | the collaboration view |
| `StatusBarAlignment`, `ThemeColor`, `ThemeIcon` | status bar and tree presentation |
| `EventEmitter`, `Disposable`, `ExtensionContext` | lifecycle |

That list is the whole surface, and it is deliberately small: it is all stable, long-lived API. No
proposed API, no webview, no terminal API, no `vscode.git` extension API. A version bump only needs
re-checking against these eleven entries, not the full API.

**Consequence for distribution:** the extension needs no core patch to work. Anything the product
needs beyond this list is a signal to re-read the "extension-first" constraint in
`AGENTS.md` before reaching for the editor core.

## 3. Toolchain

| Item | Declared | CI | This Windows dev box |
|---|---|---|---|
| Node | `>=26.7.0` | `26` | **`22.22.2` — below the declared floor** |
| pnpm | `12.14.0` (`packageManager`) | `12.14.0` | 12.14.0 via corepack |
| TypeScript | `6.0.3` | same | same |
| Biome | `2.5.15` | same | same |

The Windows box runs the suites on a Node below the declared engine. Everything passes, but the
declaration is unmet there: treat Node 26 as the supported runtime and the Windows result as
indicative, not authoritative.

## 4. OS matrix

| OS | Platform suites | Bridge suites | Verdict |
|---|---|---|---|
| Linux (`ubuntu-latest`) | pass | expected to pass | **CI target — the only authoritative platform today** |
| macOS | not run | not run | undecided |
| Windows | pass (`packages/*`, memory-coordination) | **fail** — Unix domain socket + POSIX `0600`/`0700` | unsupported for the bridge; see `CONTRIBUTING.md` → "On Windows" |

The bridge's transport is the reason Windows is unsupported, not a bug in the tests. Supporting
Windows means a named-pipe transport and an ACL-based replacement for the POSIX mode assertions —
a design decision, not a port.

**Initial OS set: undecided.** CP0.2 gates it on the distribution prototype.

## 5. Git host matrix

| Host | Status |
|---|---|
| One tested host | **not selected.** CP6 owns the first integration; CP0.2 owns the choice |
| GitHub / GitLab / Bitbucket / self-managed | unsupported, and must not be claimed until a CI leg runs the Git suite against it |

Today the only Git behaviour implemented is `git.status` in the local bridge. No host is contacted,
so no host is supported. `mvp-exclusions.md` requires that any compatibility claim be backed by a
test — do not add a host to this table without one.

## 6. Re-verifying on an editor upgrade

1. Re-vendor the tree at the new tag and diff it against the previous one (`docs/fork-patch-inventory.md`
   records the procedure).
2. Bump `@types/vscode` and `engines.vscode` in `apps/desktop-extension/package.json` to exact pins.
3. Re-check the eleven API entries in §2 against the new API — not the whole API.
4. `pnpm typecheck` — the compiler is the first thing that notices a removed or changed signature.
5. `pnpm --filter @codehaven/desktop-extension build` and run the bundle test.
6. Update this table, including the "Built?" row if a build pipeline now exists.

## 7. What this matrix does not claim

- That a runnable editor exists. It does not.
- That the editor-hosted smoke tests pass. They do not exist yet (CP1.5 W11).
- That any OS other than Linux is supported.
- That any Git host is supported.
