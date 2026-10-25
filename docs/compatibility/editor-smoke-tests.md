# Editor-hosted smoke tests

**Status:** 2026-10-23. Covers the editor states named by the CP1 exit gate. Written, not yet
executed: no machine with a display has run the suite, so CI under xvfb is its first execution.

| State | Covered by | Where |
|---|---|---|
| Normal workspace | editor-hosted | `tests/e2e/extension-shell/smoke.test.ts` |
| Empty window | editor-hosted | same |
| Multi-root workspace | editor-hosted | same |
| Offline (no bridge) | editor-hosted | same |
| Untrusted workspace | **unit only** | `apps/desktop-extension/test/model.test.ts` |

## Why untrusted is not editor-hosted

VS Code's workspace trust state is granted by a user prompt and persisted per workspace. The CLI has
`--disable-workspace-trust`, which turns the feature **off** (everything trusted) — the opposite of
what a restricted-mode test needs — and there is no supported flag that forces a workspace into
restricted mode. The extension's untrusted behaviour is therefore driven by
`vscode.workspace.isTrusted`, which cannot be set from a test.

The five untrusted behaviours are covered by unit tests against the pure state model, which is where
the decision is actually made; `vscode-host.ts` only maps the result onto workbench objects.

## Manual check before closing CP1.5

1. Launch the extension in a fresh workspace and decline the trust prompt.
2. The status bar shows the untrusted warning, not a bridge state.
3. `CodeHaven: Connect Bridge` refuses, with a message naming workspace trust.
4. No process is launched and no socket is opened.
