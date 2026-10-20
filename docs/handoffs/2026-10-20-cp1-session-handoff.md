# Session Handoff — CP1 (platform foundation, bridge, extension shell)

**Date:** 2026-10-20
**Branch:** `main` (`8eaa081a`), pushed to `https://github.com/ATLAS-DEV78423/Project-CodeHaven` (private)
**Also on the remote:** `feature/cp1-foundation` (`e6a8258`)
**State:** clean tree, CI green, 65 commits on `main`

This document is the handoff for the next session. It is written to be read **first** — it carries
the state, the reasoning, and the open decisions that the code alone does not explain.

---

## 1. TL;DR

Three increments of **CP1** are implemented, reviewed, and pushed:

| Increment | Plan | What exists |
|---|---|---|
| CP1.1 + CP1.2 | `docs/superpowers/plans/2026-10-19-cp1-foundation-toolchain-contracts.md` | pnpm/TypeScript/Biome/`node --test` toolchain, CI, and `packages/contracts` — the runtime-validated wire-shape authority |
| CP1.4 | `docs/superpowers/plans/2026-10-20-cp1-bridge-handshake.md` | the local bridge (authenticated IPC, workspace-bound process launch, local Git) and its client |
| CP1.3 | `docs/superpowers/plans/2026-10-20-cp1-extension-shell.md` | the first-party VS Code extension shell (activation, collaboration view, status bar, empty/offline/untrusted states) |

**Next:** CP1.5 (editor seam, CI artifact, editor-hosted smoke tests) then CP2 (identity, workspaces,
invitations, roles). See §7.

**Verification at handoff:** `pnpm test` 287 tests (286 pass, 1 platform skip), `pnpm test:integration`
19 pass, `pnpm test:e2e` 0 files, `pnpm lint` / `pnpm format:check` / `pnpm typecheck` / `pnpm build`
all exit 0. 72 TypeScript source files, 22 test files.

---

## 2. What is where

```text
packages/contracts/src/
  ids.ts          branded ids, repository-relative path, workspace identity
  schemas.ts      roles, session lifecycle, index hit, context manifest, snapshot metadata
  events.ts       durable event envelope, cursor, payload caps
  errors.ts       error envelope, ContractValidationError, parseContract
  capabilities.ts agent provider id, capability manifest, normalized agent events
  bridge.ts       the bridge protocol (added by the CP1.4 plan)
  logging.ts      the redaction policy and the structured logger
apps/local-agent-bridge/src/
  main.ts         entry point: session dir, socket, signal-safe shutdown
  server.ts       NDJSON socket server, handshake gate, command dispatch
  process-registry.ts  launch/stop with argument arrays, no shell
  workspace.ts    approved workspaces, cwd containment
  session-file.ts the 0600 session file in a 0700 directory
  commands/git.ts local Git query
apps/desktop-extension/src/
  extension.ts    the ONLY entry point that imports vscode
  shell/model.ts  pure state model: state -> view items + status bar
  shell/bridge-manager.ts  pure state machine for the bridge connection
  shell/activate.ts  orchestration; shell/host.ts  the editor-facing interface
  shell/vscode-host.ts  the adapter (the only other file importing vscode)
  bridge-client/  the client the extension and the integration suite use
tests/integration/bridge/  the real bridge process driven by the real client
```

**The rule that shapes this layout:** everything that *decides* anything is pure TypeScript with no
`vscode` import. Only `src/extension.ts` and `src/shell/vscode-host.ts` touch the editor. That is why
the whole shell is testable with `node --test` in under a second, with no editor download.

---

## 3. How to work in this repo

```bash
pnpm install
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm build
```

The development loop is in `LOOPS.md`; the agent-facing rules are in `AGENTS.md`; the human-facing
setup is in `CONTRIBUTING.md`.

**Process used for the three increments** (repeat it for the next one):
fresh implementer subagent → fresh task reviewer → fix round → scoped re-review, with a ledger
file per plan recording every ruling. The per-plan ledgers live in `.superpowers/sdd/<plan>/progress.md`
and are **gitignored — they exist only on this machine**. The durable record of the decisions is each
plan's *Implementation Amendments* section (tracked and pushed) plus §5 below.

**A plan is written before the code.** Each increment has a plan under `docs/superpowers/plans/`
with exact files, interfaces, test assertions, a Review Focus section, and Exit Criteria.

---

## 4. Environment gotchas (these will bite you)

1. **pnpm is not on PATH.** The mise shim has no version pinned. Use:
   ```bash
   node /home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs <cmd>   # pnpm 12.14.0
   ```
   The human still owes a `mise use -g pnpm@12.14.0`.
2. **`vscode/` is vendored** (VS Code 1.143.0, upstream commit `dc811b77cd1`) **without its Git
   history** — `git -C vscode log` does not work on a fresh clone. The editor's own 1.6 GB `.git` is
   intact on this machine. To get editor history, clone `microsoft/vscode` separately.
3. **`node_modules/` is committed** as it stands on this machine (linux-x64). A contributor on
   another platform must run `pnpm install` once after cloning. CI uses `--frozen-lockfile` and is
   correct either way.
4. **The extension bundle must be `dist/extension.cjs`.** The package is `"type": "module"`, and the
   editor loads a `.js` entry point as ESM — a `.js` bundle throws
   `ReferenceError: require is not defined in ES module scope` at activation.
5. **`@types/vscode` is pinned to 1.140.0** (the latest published) while the editor under test is
   1.143.0; `engines.vscode` is `^1.140.0`.
6. **claude-mem cannot save** (its observer credentials are refused by the provider — "Claude Code
   reported the observer as signed out"). Memorix is the working memory path. `claude-mem`'s outage
   does not affect the repo.

---

## 5. Decisions that the code does not explain

Each of these was a ruling made during execution, with the cost if it is wrong. Full lists are in
the three plans' *Implementation Amendments* sections.

**Contracts and logging**
- The log key policy is an **allow list** (`id`, `count`, `code`, `result`, `status`, `state`, `type`,
  `phase`, `category`, `reason`, `sequence`, `size`, `bytes`, `attempt`, `version`, `ok`, `enabled`,
  `durationMs`, `duration`, `elapsedMs`, `startedAt`, `endedAt`, `occurredAt`, `errorCode`,
  `errorClass`, `exitCode`, plus the `*Id` / `*Count` / `*Version` / `*Ms` / `*Bytes` suffixes).
  A deny list was the plan's original prescription and could not satisfy the plan's own exit
  criterion. `*At` and `*Code` were tried and removed — `inviteCode` must never reach a log.
- Identifiers are **lowercase canonical UUIDs**, not ULIDs (stdlib, no dependency).
- The handshake payload accepts **any positive integer `protocolVersion`**; the **server** owns the
  policy of which versions it supports. These two changes must land together.
- Contract payload caps are sized so **a legal payload always fits a legal 64 KiB frame**.

**The bridge**
- Unix-domain socket in a **private per-user session directory** the bridge owns; it refuses a
  symlinked or foreign-owned directory, and it removes a socket it did not bind.
- A process is launched only through the bridge, **always with an argument array**, only inside an
  approved workspace (lexical check, then both sides realpath'd), and only with an explicit approval
  record. No environment pass-through yet (that is CP5.2 work).
- A malformed frame does **not** close the connection; a failed handshake does.

**The extension shell**
- Activation **starts nothing** — no process, no Git, no network, no bridge connection. The bridge is
  connected only by the explicit `codehaven.connectBridge` command, and never in an untrusted
  workspace.
- The manifest declares `capabilities.untrustedWorkspaces.supported: true`. Without it the editor
  **disables the extension entirely in Restricted Mode**, which would make the whole refusal path
  dead code and leave the collaboration view blank.
- The model owns the **action** half of a state message and the bridge manager owns the **state**
  half; the idle detail is composed from the two rather than duplicated.

---

## 6. Open decisions — these belong to the human

1. **Collaborator access.** The repo is private and the only collaborator is `ATLAS-DEV78423`.
   Nobody else can clone it. Either invite them
   (`gh api -X PUT repos/ATLAS-DEV78423/Project-CodeHaven/collaborators/<user> -f permission=push`)
   or make the repo public. Not yet decided.
2. **`CODEOWNERS`** — needs the real GitHub org/team handle. Recorded as an open CP1.1 item in
   `AGENTS.md`; deliberately not invented.
3. **`SECURITY.md`** — needs a security-reporting contact. Same.
4. **The editor's long-term home.** The roadmap says two repositories (`co-session-editor` +
   `co-session-platform`); the editor is currently vendored here without history. A fork of
   `microsoft/vscode` plus a submodule pointer here would match the architecture.
5. **`main` policy** — contributors push to branches and open PRs; nobody but the owner merges yet.
6. **pnpm shim** — `mise use -g pnpm@12.14.0`.

---

## 7. What to do next

### CP1.5 — the editor seam (the last CP1 piece)
Plan it first (same loop: plan → implement → review → fix → verify). Scope from the roadmap:
- pin the editor build/version in the compatibility matrix;
- CI that installs the first-party extension artifact into the selected fork build;
- the fork patch inventory;
- the **editor-hosted smoke tests** for the five shell states (empty window, normal workspace,
  multi-root, untrusted, offline). These are deliberately deferred from CP1.3 because they need an
  editor download, `xvfb`, and a window. The states are already unit-tested; what is missing is the
  editor-hosted proof — and it is the only thing that would have caught the Restricted Mode gap.
- decide how the extension is packaged (`.vsix`/artifact) — note the manifest's `exports` map points
  at source, so a packaged artifact must ship `src/`.

### CP2 — identity, workspaces, invitations, roles
The first real backend checkpoint, and the largest remaining chunk of the MVP. It needs the API
app (`apps/api`), the database package (`packages/db`), and the auth client — none of which exist
yet. The bridge and the contracts package are ready to be consumed by it.

### Also worth doing, in order of value
- Close the CP1 exit gate's remaining item: the **API consumer** of `@codehaven/contracts` (the
  round-trip assertion names three consumers: extension, bridge, API).
- Carry the deferred review findings into the next plan's Review Focus (the load-bearing ones are
  listed in §8).

---

## 8. Load-bearing deferred items

The full list (63 entries) is in the local ledgers. These are the ones that still matter:

| Item | Where | Note |
|---|---|---|
| A connect abandoned by a **disconnect** (with no later connect) leaves its socket open until dispose | `apps/desktop-extension/src/shell/activate.ts` | named in the in-code `ponytail:` comment; the comment was corrected to state exactly this |
| The VS Code adapter has **no unit test** — `node:test`'s `mock.module` needs a flag the root test script does not pass | `apps/desktop-extension/src/shell/vscode-host.ts` | CP1.5's editor-hosted tests cover the same ground more honestly |
| The bridge's `statSync` catch reports "does not exist" for EACCES/ENOTDIR too | `apps/local-agent-bridge/src/workspace.ts` | wrong diagnosis at startup, not a hole |
| `packages/contracts` `exports` points at `src/`, while `pnpm build` emits an unconsumed `dist/` | `packages/contracts/package.json` | decide when the first real consumer lands |
| The extension package's `exports` map points at un-built sources | `apps/desktop-extension/package.json` | CP1.3's bundler decision; revisit at packaging time |
| The bridge's payload byte cap is measured in characters while the frame cap is in bytes | `packages/contracts/src/bridge.ts` | a 4-byte character can exceed the cap; the failure is graceful (local `invalid_request`) |
| The `git status` of the workspace registry's error paths and the `SIGKILL`-during-boot window | bridge | documented ceilings, low impact |

---

## 9. Artifact index

| Artifact | Where | Pushed? |
|---|---|---|
| Implementation plans (3) | `docs/superpowers/plans/` | yes |
| Product/architecture source of truth | `references and planning/` | yes |
| Agent rules | `AGENTS.md` | yes |
| Human setup guide | `CONTRIBUTING.md` | yes |
| The dev loop | `LOOPS.md` | yes |
| Per-plan ledgers (rulings, fix rounds, deferred items) | `.superpowers/sdd/<plan>/progress.md` | **no — local only** |
| Per-plan rulings as durable record | each plan's *Implementation Amendments* | yes |
| Knowledge graph | `.graphify/` | partly (graph + report; runtime state ignored) |
