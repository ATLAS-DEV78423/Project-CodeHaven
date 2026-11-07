# CP8 — a VSIX is built, and what it contains

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`, `@vscode/vsce` `4.1.0` (installed **outside** the repository, in a
scratch directory; not a dependency of this tree), esbuild via `apps/desktop-extension/esbuild.config.mjs`

## Result

**Packaging works, and the package is two files.** The claim that CP8 packaging is unproven is retired for
"can a VSIX be produced from this tree and does it hold the right files". It is **not** retired for
publishing, signing, installing, or the two-client check.

| Step | Command | Result |
|---|---|---|
| build the bundle | `node apps/desktop-extension/esbuild.config.mjs` | `dist/extension.cjs` 1.08 MB + `.map` 2.39 MB, **1 warning** (esbuild's own; not captured in detail here) |
| what would ship | `vsce ls --no-dependencies` | **exactly two paths**: `package.json`, `dist/extension.cjs` |
| package | `vsce package --no-dependencies --allow-missing-repository --skip-license --out <tmp>/codehaven-desktop-extension.vsix` | **exit 0**, `4 files, 195.38 KB` |
| independent inspection | zip central-directory read (no vsce) | 4 entries, all deflated: `extension.vsixmanifest` (605 B), `[Content_Types].xml` (184 B), `extension/package.json` (1481 B), `extension/dist/extension.cjs` (197 256 B) |
| `main` resolves inside the archive | read `extension/package.json` from the zip | `"./dist/extension.cjs"` **present** as `extension/dist/extension.cjs` |
| leaked paths | scan the archive bytes for `X:\` | none found |

The VSIX was written to the OS temp directory, **not** into the repository.

## What the manifest inside the VSIX says

```
Id="desktop-extension" Version="0.1.0" Publisher="codehaven"
DisplayName="CodeHaven"
```

and, from the packaged `package.json`: `main: ./dist/extension.cjs`, `engines.vscode: ^1.140.0`,
`private: true`, `license: UNLICENSED`, **12 commands**, **4 contributed views**
(`codehaven.collaboration`, `codehaven.missionControl`, `codehaven.contextPreview`,
`codehaven.incomingChanges`), and **0 `activationEvents`** — the four views and twelve commands are what VS
Code activates on.

## What the `.vscodeignore` decides, and why it is not trivial

`apps/desktop-extension/dist/` also holds **stale `tsc` output** from before the bundle existed
(`dist/tsc/`, `dist/bridge-client/`, 20+ `.js` and `.d.ts` files). Shipping "everything in dist" would
have published a second, unmaintained copy of the extension's internals. `apps/desktop-extension/.vscodeignore`
therefore excludes `src/**`, `test/**`, `node_modules/**`, the build config, every `*.tsbuildinfo`, the
sourcemap, and then `dist/**` with `!dist/extension.cjs` re-included — which is what makes the listing above
two paths instead of forty.

Nothing else is excluded: the extension loads no media, icon or webview asset from disk at runtime
(`grep` of `src/` shows its only runtime `readFileSync` is the bridge session file in the user's profile,
and its only `Uri.joinPath` is `context.globalStorageUri`).

## Warnings, quoted rather than summarised

- `The file extension/dist/extension.cjs is large (1.08 MB)` — informational; one bundled file is the
  intended shape.
- The package has **no `README.md`**, **no `LICENSE`**, and **no `repository` field**; `--skip-license` and
  `--allow-missing-repository` were needed for a non-interactive run. All three are release decisions.
- `private: true` and `UNLICENSED` are unchanged: vsce packages them without complaint, and the Marketplace
  is not involved in a local VSIX.

## Commands

```bash
node apps/desktop-extension/esbuild.config.mjs
node <scratch>/node_modules/@vscode/vsce/vsce ls --no-dependencies          # 2 paths
node <scratch>/node_modules/@vscode/vsce/vsce package --no-dependencies \
  --allow-missing-repository --skip-license --out <tmp>/codehaven-desktop-extension.vsix
```

`npx --yes @vscode/vsce` **cannot** be used from inside this repository: npx resolves the workspace's
`node_modules` and the pnpm tree fails npm's dependency validation. The tool has to live outside it — which
also keeps `@vscode/vsce` out of `package.json`, as the pinned-dependency rule requires.

## What this does not prove

- **Nothing was published or signed.** No Marketplace credential exists, `private: true` and `UNLICENSED`
  are still the manifest, and no publisher identity was exercised. Release intent remains a person's
  decision.
- **Nothing was installed.** No VSIX was installed into an editor, so "a stranger can install it" is
  untouched, and no editor loaded the contributed views.
- **The two-desktop-client check (CP8.1) is untouched.**
- The bundle was rebuilt on 2026-11-07 but `dist/` is gitignored here and was **not** committed with this
  change (AGENTS.md §6.4), so the exact bytes packaged are reproducible only by rebuilding.
- No `activationEvents` is a deliberate reliance on VS Code's implicit activation for contributions; it was
  not verified against a running editor.
