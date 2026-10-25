# Fork patch inventory

**Status:** 2026-10-23. Satisfies the CP0.2 artifact `docs/fork-patch-inventory.md`.
**Result: there are no recorded fork patches, and the repository cannot currently prove that —
because the vendored tree's upstream base commit is not recorded anywhere.**

## 1. The rule

`AGENTS.md` and roadmap §2.4: product behaviour belongs in the first-party extension and the local
bridge. A patch to the editor core is permitted only with an approved ADR in `docs/adr/` proving it
is minimal and necessary. `vscode/` is vendored into this monorepo as a committed working tree; its
own `.git-local/` is gitignored and absent in a clone.

## 2. Recorded patches

**None.** No ADR in `docs/adr/` authorises a core patch, and no patch file, overlay, or patch script
exists in the repository (`*.patch`, `*.diff`, `patches/` — none present).

## 3. What the tree actually is, measured

I diffed the vendored `vscode/` tree against the upstream `1.143.0` source archive
(`github.com/microsoft/vscode/archive/refs/tags/1.143.0.tar.gz`), hashing every file with CRLF
normalised so line endings are not counted as differences.

| Measurement | Count |
|---|---|
| Files in the vendored tree | 20,790 |
| Files in the `1.143.0` archive | 20,826 |
| Byte-identical after CRLF normalisation | 20,397 |
| **Different** | **388** |
| Present only in the vendored tree | 5 |
| Present only in the `1.143.0` archive | 41 |

The 388 differences are not clustered in product code in a way that suggests deliberate edits. They
span `.github/` (13), `build/` (18), `copilot_shim/` (11), `extensions/` (3), `resources/` (4),
`scripts/` (2), `test/` (6), `src/` (326), plus `package.json`, `package-lock.json`, `.npmrc`, and
`remote/`.

Two concrete samples, both of which show the archive **newer** than the vendored tree:

- `src/vs/editor/browser/config/fontMeasurements.ts` — the archive has ligature width sampling and a
  tolerance of `0.005`; the vendored tree has neither.
- `src/vs/editor/common/services/markerDecorations.ts` — the archive has `IMarkerLimit` and
  `onDidChangeMarkerLimit`; the vendored tree does not.

And one that shows the reverse: `src/vscode-dts/vscode.proposed.agentsWindowActivation.d.ts` exists
only in the vendored tree.

## 4. What that means

`1.143.0` is a **release-branch** tip (commit `2d0b7506`, 2026-10-20), while the vendored tree
contains `main`-branch work that the release branch does not (the `agentHost` and `agentsWindow`
files), and lacks changes the release branch does have. **The vendored tree therefore corresponds to
neither the tag nor a linear descendant of it — its base commit is unknown.**

Consequences, stated plainly:

- A diff against the tag **cannot** distinguish a fork patch from upstream drift. 388 differences
  could hide a deliberate edit, and this inventory cannot rule one out.
- No evidence of a deliberate product patch was found: every sampled difference reads as version
  drift, and the areas that changed are build/CI/metadata rather than product behaviour.
- That is an **inference, not a proof.** Do not cite this document as proof that the core is
  unpatched.

## 5. The defect, and the fix

CP0.2 requires "identify the upstream commit/version to pin". That identification is missing: the
tree says `1.143.0` in `vscode/package.json`, which is the development version string, not a commit.

**Fix, when the tree is next re-vendored** (CP1.5 W11 depends on this):

1. Record the exact upstream commit in `vscode/VENDORED_COMMIT` — one line, the full SHA, plus the
   tag if the commit is a tag tip.
2. Re-run the comparison below against that commit and commit the result as
   `docs/fork-patch-inventory.md` §2. A patch inventory is a diff against a *known base*; without the
   base it is a guess.
3. If the diff is non-empty, every remaining difference is either a patch (needs an ADR) or an
   accidental edit (needs reverting). There is no third category.

## 6. Re-verifying

```bash
curl -L -o /tmp/vscode.tar.gz \
  "https://github.com/microsoft/vscode/archive/<COMMIT>.tar.gz"
mkdir -p /tmp/vscode-upstream && tar -xzf /tmp/vscode.tar.gz -C /tmp/vscode-upstream
# then hash both trees with CRLF normalised and compare, as in §3
```

Normalise line endings before hashing. This checkout uses `core.autocrlf=true`; a raw byte
comparison reports every text file as different and is worthless.
