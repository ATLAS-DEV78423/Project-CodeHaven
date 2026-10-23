# Repository gap audit — 2026-10-22

A read-only sweep of the whole repository for incomplete, stubbed, or missing work, run after the
Safe Parallel Change slice was implemented and reviewed. It covers planning documents, source, tests,
packaging, CI, and the documentation's claims about the code.

The sweep found **no stubs in production source**: no `TODO`, `FIXME`, `XXX`, `HACK`, `not implemented`,
or `placeholder` markers in `packages/*/src`, `apps/*/src`, or `tests/`. The gaps below are missing
*things* — unwritten suites, unwired gates, stale documents, and decisions nobody has made.

Findings are grouped by what they block. "Fixed" means it is fixed in the working tree.

---

## 1. Gates that do not gate (highest impact)

- **MAJOR — `pnpm test:e2e` passes with zero tests.** `package.json:16` points the script at
  `tests/e2e/**/*.test.ts`, and `tests/e2e/` does not exist. `node --test` exits 0 when a glob matches
  nothing, so the seventh "stable command" is inert. The suite it stands for —
  `tests/e2e/extension-shell/*` (empty window, normal workspace, multi-root, untrusted, offline
  startup) — needs a real editor, so it is a CP1.5 deliverable and cannot be faked.
  **Next:** write the suite in CP1.5, or make the script fail loudly while the suite is absent.
- **MAJOR — CI never builds or retains the extension bundle.** `.github/workflows/ci.yml` ran
  `pnpm build` (`tsc --build` only) and uploaded nothing, so a broken esbuild config or a missing
  `dist/extension.cjs` would not have been caught, and the roadmap's "artifact retention" item
  (`development-roadmap-and-checkpoints.md:373`) was unmet.
  **Fixed:** CI now runs `pnpm --filter @codehaven/desktop-extension build` and uploads
  `apps/desktop-extension/dist/extension.cjs` plus `packages/contracts/dist/` with
  `if-no-files-found: error`.
- **MINOR — the checkboxes in the roadmap and the plans are never ticked.** 242 unchecked boxes in
  the roadmap, 96 in the implementation plan, and every plan's step boxes, while `AGENTS.md` claimed
  CP1 was complete. A reader could not tell done from not-started.
  **Fixed:** both documents now open with a status table. The step checkboxes stay as the *plan* of
  a checkpoint; the table is its status.

## 2. Missing deliverables that other work depends on

- **MAJOR — `docs/architecture/` does not exist.** The roadmap's CP0 gate names
  `product-boundary.md`, `data-flow.md`, and `mvp-exclusions.md`, and `AGENTS.md:122` requires an ADR
  for any new runtime dependency in `packages/contracts` — with no ADR directory, that rule has
  nowhere to land.
- **MAJOR — no editor compatibility matrix and no fork patch inventory.** CP1.5's gate
  (`development-roadmap-and-checkpoints.md:411-414`) names both, and neither exists.
- **MAJOR — CP1.2's exit criterion names an API contract package that does not exist.** Only the
  extension and the bridge consume `@codehaven/contracts`. Either `apps/api` arrives in CP2 or the
  criterion is amended with a recorded ADR.
- **MINOR — the roadmap's file map does not match the tree.** It names
  `packages/collaboration-domain/src/ports/*`, `apps/local-agent-bridge/src/ipc/*`,
  `apps/desktop-extension/src/views/*`, `tests/unit/contracts/*`, and `tests/e2e/extension-shell/*`;
  the real layout is flat and lives elsewhere.

## 3. Untested modules

- **MAJOR — `apps/desktop-extension/src/shell/vscode-host.ts` has no test at all.** It is the only
  other module that imports `vscode`, and it maps the tree view, the status bar item, the theme
  colour, and the command registration onto real workbench objects. The CP1 handoff already records
  why: `node:test`'s `mock.module` needs `--experimental-test-module-mocks`, which the root test
  script does not pass.
- **MAJOR — `apps/desktop-extension/src/extension.ts` has no test.** `activate()` and
  `defaultSessionFilePath()` are unverified, including the "activation starts nothing" invariant the
  CP1.3 plan hinges on. `defaultSessionFilePath()` is pure and can be tested without the flag.
- **MINOR — the local bridge has no test for `src/main.ts` (argument parsing, `--version`, the usage
  and exit-2 path, the session-directory ownership check), `src/auth.ts`, `src/process-registry.ts`
  (the `SIGTERM`-then-`SIGKILL` grace path and `terminateAll`), or `src/commands/git.ts` (the
  "not a repository" branch).**
- **MINOR — `packages/collaboration-domain/src/index.ts` has no barrel test.** Task 4 consumes it
  now, so a broken re-export would be caught by the integration suite rather than by a unit test.
- **MINOR — `apps/desktop-extension/src/extension.ts:15` exports `defaultSessionFilePath()` but only
  uses it inside its own file.**

## 4. Documentation drift

- **MAJOR — `AGENTS.md:87` said the editor fork is "gitignored, own repo".** It is vendored and
  committed: `git ls-files vscode` returns 20,790 tracked files, and only `.git-local/` is ignored.
  **Fixed.**
- **MAJOR — `AGENTS.md` named the wrong active plan and the wrong handoff, and did not mention the
  slice actually in flight.** **Fixed:** it now points at the Safe Parallel Change plan and lists
  both handoffs, newest first.
- **MAJOR — `CONTRIBUTING.md:45` described `pnpm build` as "type-emit + the extension bundle".**
  `pnpm build` is `tsc --build`; the bundle needs
  `pnpm --filter @codehaven/desktop-extension build`, which the same file says two lines later.
  **Fixed.**
- **MINOR — the repository layout blocks in `AGENTS.md` and `CONTRIBUTING.md` omitted
  `packages/collaboration-domain/`, `docs/superpowers/specs/`, and `docs/handoffs/`.**
  **Fixed.**
- **MINOR — `LOOPS.md` listed six check commands where the project defines seven.** **Fixed.**
- **MINOR — the CP1 handoff's numbers are stale** (287 tests, 72 source files; the tree is now at
  359 tests and 28 source files) and it still calls the fork "gitignored".
- **MINOR — `docs/handoffs/2026-10-21-safe-parallel-change-task-2-handoff.md` says the checks are
  "stale relative to the latest edits" and that "a new independent code review has not yet been
  run", while the ledger records the review as clean.** The two contradict each other; the ledger is
  gitignored, so the durable record is the wrong one.
- **MINOR — the blueprint says "do not vendor all VS Code source into the platform monorepo" while
  `vscode/` is vendored.** Either amend the blueprint or record the vendoring as the temporary
  decision.
- **MINOR — `apps/local-agent-bridge/src/main.ts:31` hard-codes the session-directory convention**
  while the extension uses the shared `bridgeSessionDirectoryName()` helper, so the two can drift.
- **MINOR — `ralph/prd.json` is untracked and not gitignored, and its `US-001`/`US-002` stories still
  carry `"passes": false` although their code and tests are green.**

## 5. Decisions only a human can make

- **CODEOWNERS** — the repository has no `CODEOWNERS`. The only GitHub handle anywhere in the
  checkout is `ATLAS-DEV78423` (`CONTRIBUTING.md:23`), which is a user account, not an org or team.
  A CODEOWNERS rule needs the org/team slug. Do not invent one.
- **SECURITY.md** — the repository has no security-reporting address. The only email addresses in the
  tree are `client@example.com` and `bridge@example.com` test fixtures. Do not invent one.
- **The editor's long-term home** — vendored `vscode/` in this monorepo, or a separate fork
  repository. The blueprint and the roadmap disagree with the tree; the handoff records it as open.

## 6. Code-level items worth a follow-up

- **MINOR — `apps/local-agent-bridge/src/server.ts:281-286` has an unreachable `default:` arm** in
  the command switch; every member of `bridgeCommandSchema` is handled.
- **MINOR — `apps/local-agent-bridge/src/process-registry.ts:98` never deletes the `#spawned` entry**,
  so every launched process leaves a promise and a map entry behind for the process lifetime.
- **MINOR — `apps/local-agent-bridge/src/process-registry.ts:56-59` types a failed spawn's pid as
  `0`**, which the contract's `z.number().int().positive()` would reject. It is safe today only
  because the server awaits the spawn before parsing; the type should make the invariant explicit.
- **MINOR — the extension's client maps every connection failure to one `internal` error**, so a
  wrong session-file path is indistinguishable from a stopped bridge.
- **MINOR — `apps/desktop-extension/src/shell/activate.ts:33-39` and `model.ts:173-190` advertise
  "Sign in" and "Open Mission Control" as working commands that only show a placeholder message.**
  They should be visibly disabled or tied to CP2/CP3.
- **MINOR — `packages/contracts` exports roughly forty names with no consumer outside the package**
  (the coordination schemas included). That is normal for a wire-shape authority, but the package
  should say so, so a reader does not read it as dead code.
- **MINOR — `packages/collaboration-domain/src/engine.ts` is about 1700 lines.** The replay
  interpreter should be its own module. The coordination engine's own deferred note records this.

## 7. Housekeeping

- **MINOR — `biome.json` does not exclude `.superpowers/` or `ralph/`.** Biome scans them today, so a
  locally added unformatted file under either directory breaks `pnpm format:check` while CI stays
  green.
- **MINOR — the working tree holds the whole Safe Parallel Change slice uncommitted**, including
  `packages/collaboration-domain/`, `packages/contracts/src/coordination.ts`, and the
  `pnpm-lock.yaml` importer entry. CI's `pnpm install --frozen-lockfile` fails without the lockfile
  and the new package, so they must land in one commit.
- **INFO — the pnpm install path in the docs and plans
  (`/home/stanley/.local/share/mise/installs/pnpm/11.25.0/dist/pnpm.mjs`) points at a directory
  named for 11.25.0 while the binary reports 12.14.0.** `mise use -g pnpm@12.14.0` would remove the
  confusion.
