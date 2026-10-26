# CodeHaven — the Co-Session IDE platform

A VS Code-derived desktop IDE where people and their locally-run coding agents collaborate in shared,
Git-backed sessions. The backend coordinates people, plans, memory and review state — it never
receives repository source, prompts, transcripts or provider credentials. Code moves through Git;
coordination moves through durable events.

This repository is the **platform monorepo**. The editor's working tree is vendored under `vscode/`
for reference only — never import from it, never patch the editor core from here.

## Where the project actually is

**~45% by scope, and 0% demonstrated end to end.** The pieces are mostly built; the loop — a person, an
agent, shared state, a review — has never run. No agent has ever been started by the product, and no
human has seen the UI paint.

Read these two before touching anything:

| File | Answers |
|---|---|
| **[`nextsteps.md`](nextsteps.md)** | What is present / tested / connected / integrated, and what is left of each. Every line is marked `[P]` proven, `[W]` written, or open. **Start here.** |
| **[`progress.md`](progress.md)** | How it got built, session by session, and what each claim rests on |

`AGENTS.md` holds the rules that must not be broken — **if you are an AI agent, that file is the
authority and `CLAUDE.md` points to it.** `docs/evidence/` holds one bundle per closed gate: the
command, its result, and what it does not prove.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | `>= 26.7.0` | `engines` in `package.json` is the source of truth; CI runs Node 26 |
| pnpm | `12.14.0` | pinned by `packageManager`; `corepack enable` or `mise use -g pnpm@12.14.0` |
| Git | any recent | |

**Windows:** enable **Developer Mode** (Settings → System → For developers) before installing. pnpm
links packages with symlinks, and without Developer Mode Windows refuses them **silently** — the
install reports success, `node_modules` ends up with `.bin` and `.pnpm` but no package links, and every
command then fails with `Cannot find module …typescript/bin/tsc`. Junction creation needs no
privilege; symlink creation does. If you cannot enable Developer Mode, run the install from an
Administrator shell.

## Quick start

```bash
git clone https://github.com/ATLAS-DEV78423/Project-CodeHaven.git
cd Project-CodeHaven
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test
```

`pnpm install` is not optional and nothing in `node_modules/` is committed: the workspace links
(`node_modules/@codehaven/*`, and each package's own) are created by the install, and a tree without
them resolves nothing.

**Expected on a first local run**, and not a defect — see [Environment notes](#environment-notes):

- `pnpm format:check` fails on a Windows checkout (`CRLF` from `core.autocrlf=true`);
- `pnpm test` reports 39 failures, all in suites that bind a Unix domain socket;
- `pnpm test:e2e` needs a display; run it on Linux or under `xvfb`.

CI runs all seven on `ubuntu-latest` and is the authority on whether the tree is sound.

## The commands

```bash
pnpm lint             # biome check (lint + assists)
pnpm format:check     # biome format
pnpm typecheck        # tsc --build + the test program
pnpm test             # unit tests (packages + apps)
pnpm test:integration # integration tests (real bridge process, real socket)
pnpm test:e2e         # editor-hosted smoke tests (needs a display / xvfb)
pnpm build            # type-emit
```

Biome is the only linter and formatter — do not add ESLint or Prettier. `node --test` is the only test
runner — do not add a framework. Source is ESM with `nodenext`, so relative imports carry `.ts`.

## Repository map

```text
apps/api/                  the backend: 52 routes, PostgreSQL, RLS on every tenant table
apps/local-agent-bridge/   local IPC over a Unix socket: process launch, git status, git identity
apps/desktop-extension/    the first-party extension: shell, Mission Control, context preview
packages/contracts/        the wire-shape authority (zod) — every cross-process payload
packages/collaboration-domain/  the pure coordination engine: claims, handoffs, replay
packages/memory-core/      memory domain, anchors, the agent-start package
packages/context-core/     context selection, the preview model, the local merge
packages/index-core/       the local index: scan, chunk, FTS5, retrieval
packages/agent-core/       the adapter contract and the deterministic fake provider
packages/db/               migrations and SQL helpers
tests/integration/         cross-package suites
tests/e2e/                 editor-hosted smoke tests
docs/adr/                  the irreversible decisions, one file each
docs/evidence/             one bundle per closed checkpoint gate
docs/superpowers/plans/    implementation plans, one per increment
references and planning/   the architecture blueprints and the checkpoint contract
vscode/                    the vendored editor tree — reference only
```

## Environment notes

- **The vendored `vscode/` tree is 20,792 files — the overwhelming majority of the repository.** It is
  reference material. It is outside the workspace, outside Biome's scan, and outside every build.
- **98 files under `vscode/extensions/copilot/test/simulation/` are Git LFS pointers** whose objects
  were never pushed. A `.gitattributes` in that directory turns the LFS filter off so a clone can
  check out; the files hold the same 133-byte pointer text the index always held. Nothing builds them.
- **39 tests cannot pass on Windows.** The bridge binds a Unix domain socket and asserts POSIX
  `0600`/`0700` modes; Windows refuses with `EACCES`. 25 are the bridge server, 11 the extension's
  bridge client, 3 the session-file suite. They pass on Linux. Do not weaken them to make a Windows
  run green.
- **`biome format` is unusable on a CRLF working tree.** The index stores LF, so CI is clean; locally
  either set `core.autocrlf=input` and re-checkout, or ignore `format:check` and trust CI.
- **Do not run `pnpm run <script>` to fix a broken link set** — it re-verifies `node_modules` and can
  prune links you made by hand. Invoke the binary directly when diagnosing.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the dependency policy, the commit expectations and the
definition of done. The short version: every dependency is pinned exactly, `pnpm-lock.yaml` is
committed, and a change is done when the seven commands pass and a gate says what "done" means.
