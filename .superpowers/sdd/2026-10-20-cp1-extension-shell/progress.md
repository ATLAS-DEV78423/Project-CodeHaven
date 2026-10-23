# SDD ledger — plan: docs/superpowers/plans/2026-10-20-cp1-extension-shell.md

## Rulings (pre-flight)

- Ruling: only `src/extension.ts` and `src/shell/vscode-host.ts` may import `vscode`. Every decision lives in a pure module, so the shell is testable with `node --test` and no editor download. Cost if wrong: a test seam that needs an editor.
- Ruling: the editor-hosted smoke tests (empty window, normal workspace, multi-root, untrusted, offline) are deferred to CP1.5, which owns the fork build, the CI artifact install, and any editor-hosted run. This plan delivers the same five states as unit-level state-model and activation tests. Cost if wrong: the CP1.5 exit gate carries the editor-hosted proof.
- Ruling: the extension is bundled with esbuild into CommonJS (`dist/extension.js`) with `vscode` external. A bundler is needed because the source is ESM with explicit `.ts` import extensions, which the extension host cannot load directly. Cost if wrong: the bundle step is one config file.
- Ruling: `@types/vscode` is pinned to 1.140.0 — the latest published typings — while the fork under test is 1.143.0, and `engines.vscode` is `^1.140.0` so the extension runs on the fork and on any 1.140+ editor. Cost if wrong: one version bump.
- Ruling: activation starts nothing. Connecting to the bridge is an explicit user command, and never happens in an untrusted workspace. The roadmap's exit gate requires "an explicit action before local execution". Cost if wrong: the shell would connect on open, which the review focus forbids.
- Ruling: the sign-in and Mission Control commands are honest placeholders that say so in a message; they do not fake a session or hit the network. Cost if wrong: CP2/CP3 replace the message with the real surface.

Task 1: fix round 1/5 (4 addressed, 0 open — .cjs bundle + loadability guard, $(organization) icon, typed esbuild options, one session-file constant; commit db87c2a)
Task 1: complete (commits 314c715..db87c2a, review clean after 1 fix round)
Task 1: Ruling: the bundle is `dist/extension.cjs` — the editor loads a `.js` entry point as ESM under `"type": "module"`, and the nested `dist/package.json` remedy can fail SILENTLY (Node's CJS named-export detection) leaving an extension that never activates.
Task 1: Ruling: the bundle test asserts the INTENT of "no node_modules" (no `node_modules` in the emitted code; every require() targets a builtin or vscode) — esbuild writes path comments that contain the pnpm store path, so the literal string check can never hold.
Task 1: minor (deferred): the plan file had stale `dist/extension.js` mentions after the rename — swept in a docs commit.

Task 2: fix round 1/5 (4 addressed, 0 open — bridge-row table over all five statuses, row-order pin, status bar copy, bridge-row action command; commit 017352a)
Task 2: complete (commits db87c2a..017352a, review clean after 1 fix round)
Task 2: Ruling: the bridge row carries `codehaven.connectBridge` in the `idle` and `failed` states (connecting is the next action there) and no command in `connecting`/`connected`/`refused` (in `refused` the next action is granting workspace trust, which the user does in the editor).
Task 2: minor (deferred): the plan's bridge-row spec does not mention the new `commandId` — the code is ahead of the plan text; amend in the final sweep.

Task 3: fix round 1/5 (5 addressed, 0 open — attempt counter, post-await trust re-check, in-flight guard, state copies, onChange guard + deferred-promise race tests; commit 2d70c31)
Task 3: fix round 2/5 (1 addressed, 0 open — a new connect can start right after a disconnect; commit 5a5f2c6)
Task 3: complete (commits 017352a..5a5f2c6, review clean after 2 fix rounds)
Task 3: Ruling: the manager keeps its `connect` contract at `Promise<void>`; the WIRING owns the transport handle and closes the client when the bridge state leaves "connected" (a disconnect, failure, or trust refusal must not leave a socket open). Recorded in the plan's Task 4 text.
Task 3: minor (deferred): a connect abandoned by a disconnect may still open its socket in the background — the manager has no handle to close it; the wiring's client close covers the connected case.

Task 4: fix round 1/5 (2 addressed, 0 open — close a late transport, reset a refused bridge on trust; commit c94a7d2)
Task 4: complete (commits 5a5f2c6..c94a7d2, review clean after 1 fix round)
Task 4: Ruling: `options.connect` returns the transport handle (`Promise<ShellClient | undefined>`) so the wiring can close it; the MANAGER's contract stays `Promise<void>`. `onWorkspaceTrustGranted` returns a remover so `dispose()` can unsubscribe. Both were contradictions in the brief's own types; the plan text was corrected to match.
Task 4: minor (deferred, pre-existing): a connect abandoned by a DISCONNECT (not a dispose) may still leak its socket — the `ponytail:` comment in the code names the ceiling, but the comment slightly overstates it (the overwritten handle is never closed by the next attempt).

Task 5: complete (commits 5a5f2c6..3364245, review clean)
Final review: 1 Critical (the manifest omitted `capabilities.untrustedWorkspaces`, so the editor DISABLES the extension in a Restricted Mode workspace — the whole refused path was dead code in the product), 3 Important (abandoned-connect socket leak, command ids duplicated as literals, the idle/empty states named a state but not an action), 2 Minor (the warning flag was never rendered, the workspace row lost the path).
Final fix wave: 6 findings addressed — commit 57fbe34
Final re-review: all 6 addressed; residual: a connect abandoned by a DISCONNECT with no subsequent connect still leaves its socket open until dispose.
Accuracy pass: host.ts doc, the `ponytail:` ceiling comment, and one WARNING_COLOR source — commit 7afcfdc

FINAL STATE
- Full check set green: pnpm lint, pnpm format:check, pnpm typecheck, pnpm test (286 pass, 1 platform skip), pnpm test:integration (19 pass), pnpm test:e2e (0 files, exit 0), pnpm build, and the extension bundle (dist/extension.cjs, 775 kB with zod inlined).
- Branch: feature/cp1-foundation. Not merged — the repo has no remote, so merging is the human's call.
- The plan's Implementation Amendments record every spec-over-plan deviation with its cost.
- The SDD workspace is KEPT on purpose: it holds the rulings and the deferred-minor list.

## Rulings (this plan)

- Ruling: only `src/extension.ts` and `src/shell/vscode-host.ts` may import `vscode`; everything that decides anything is pure, so the shell is testable with `node --test` and no editor download.
- Ruling: the editor-hosted smoke tests (empty window, normal, multi-root, untrusted, offline) are deferred to CP1.5, which owns the fork build and the CI artifact install. This plan delivers the same five states as unit-level state-model and activation tests.
- Ruling: esbuild bundles the extension into CommonJS `dist/extension.cjs` with `vscode` external — the `.cjs` extension is required because the editor loads a `.js` entry point as ESM under `"type": "module"`.
- Ruling: `@types/vscode` is pinned to 1.140.0 (the latest published typings) and `engines.vscode` is `^1.140.0`, so the extension runs on the 1.143.0 fork.
- Ruling: activation starts nothing — the bridge is connected only by the explicit `codehaven.connectBridge` command, and never in an untrusted workspace.
- Ruling: the sign-in and Mission Control commands are honest placeholders that say so; they do not fake a session or hit the network.
- Ruling: the manifest declares `capabilities.untrustedWorkspaces.supported: true` — without it the editor disables the extension in Restricted Mode and the whole refusal path is dead code.
- Ruling: the model owns the ACTION half of a state message and the bridge manager owns the STATE half; the idle detail is composed from the two rather than duplicated.
- Ruling: the host returns folder PATHS; the model derives the label from them. The plan had contradicted itself (model spec said path, adapter spec said name).
