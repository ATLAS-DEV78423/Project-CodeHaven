# Contributing to Codehaven

Codehaven is a VS Code-derived desktop IDE where people coordinate locally run coding agents in
shared, Git-backed sessions. This repository is the **platform monorepo** — the editor's working
tree is vendored under `vscode/` for reference (see [Working on the editor](#working-on-the-editor)).

The authoritative product and engineering documents are the planning files under
`references and planning/` (roadmap, architecture blueprint, backend blueprint, front-end design
guide) and the implementation plans under `docs/superpowers/plans/`. The repo root `AGENTS.md` holds
the rules an agent (or a human) must not break.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | `>= 26.7.0` | `engines` in `package.json` is the source of truth |
| pnpm | `12.14.0` | `packageManager` in `package.json`; `mise use -g pnpm@12.14.0` if you use mise |
| Git | any recent | |

## First-time setup

```bash
git clone https://github.com/ATLAS-DEV78423/Project-CodeHaven.git
cd Project-CodeHaven
pnpm install --frozen-lockfile   # required: nothing under node_modules/ is committed
pnpm test
```

> **The installed dependency tree is not committed.** `node_modules/` holds zero tracked files, and
> `.gitignore` excludes it: the tree carries machine-specific links, so a committed copy would look
> installed while resolving nothing. `pnpm install` creates the workspace links — the root's and each
> package's own `node_modules/@codehaven/*` — and without it nothing resolves.
>
> On **Windows**, enable Developer Mode first: pnpm links packages with symlinks, and without it
> Windows refuses them silently, leaving a `node_modules` that has `.bin` and `.pnpm` but no package
> links. The install still reports success, and every command then fails with
> `Cannot find module …typescript/bin/tsc`. Junction creation needs no privilege; symlinks do.

## The commands

Every change is checked with the same seven commands. They are the project's definition of done:

```bash
pnpm lint             # biome check (lint + assists)
pnpm format:check     # biome format
pnpm typecheck        # tsc --build --force + the test program
pnpm test             # unit tests
pnpm test:integration # integration tests (real bridge process, real socket)
pnpm test:e2e         # editor-hosted smoke tests — needs a display; CI runs them under xvfb
pnpm build            # type-emit (tsc --build)
```

`typecheck` forces the build on purpose. `tsc --build` alone exits 0 when every project's
`.tsbuildinfo` says it is up to date, so on a tree that ships those files a green typecheck could
mean "nothing was checked".

## The live database

The suites that talk to PostgreSQL need a database, and CI gets one from a service container. On a
machine without Docker:

```bash
node scripts/live-db.mjs up     # prints the connection string, then supervises the server
node scripts/live-db.mjs down   # stops it
```

`up` stays in the foreground because the server writes to its stderr pipe and dies when the process
exits; run it in a second terminal, or in the background. It initialises the cluster as `postgres`
and creates the application role `codehaven` as **`nosuperuser`, `nobypassrls`** — a superuser role
would make every row-level-security test pass while proving nothing. The data lives in `.local/postgres`
and survives a stop.

Then run a live suite with the connection string it printed:

```bash
DATABASE_URL=postgres://codehaven:codehaven@127.0.0.1:55432/codehaven_test \
  node --test "apps/api/test/adapters/*.test.ts"
```

`pnpm --filter @codehaven/desktop-extension build` produces the extension bundle
(`apps/desktop-extension/dist/extension.cjs`).

## Repository layout

```text
apps/api/                  the backend: routes over PostgreSQL, RLS on every tenant table
apps/local-agent-bridge/   the local bridge: authenticated IPC, process launch, local Git
apps/desktop-extension/    the first-party extension: activation, collaboration view, status bar
packages/contracts/        the wire-shape authority — every cross-process payload, runtime-validated
packages/collaboration-domain/  the pure coordination engine: claims, handoffs, checkpoints, replay
packages/memory-core/      memory domain, anchor freshness, the agent-start package
packages/context-core/     context selection, the preview model, the local merge
packages/index-core/       the local index: scan, chunk, FTS5, retrieval
packages/agent-core/       the adapter contract and the deterministic fake provider
packages/db/               migrations and the SQL helpers
tests/integration/         integration suites (bridge + client, real processes)
tests/e2e/                 editor-hosted smoke tests (need a display; CI uses xvfb)
docs/adr/                  the irreversible decisions, one file each
docs/evidence/             one bundle per closed checkpoint gate
docs/superpowers/plans/    implementation plans, one per increment
docs/superpowers/specs/    the design spec a plan argues from
docs/handoffs/             session handoffs: state, rulings, open decisions
references and planning/   roadmap, blueprints, design guide (source of truth for the product)
vscode/                    the editor working tree, vendored for reference
```

## How to make a change

Read the plan under `docs/superpowers/plans/` for the increment you are working on. It lists the
tasks, the exact files, the interfaces between them, and the tests each task must pass. The loop
is in `LOOPS.md`:

> Implement exactly one task from the plan in this repository. Run the plan's narrow test, then the
> full check set, fix what fails, and commit with a conventional commit message. Review the diff for
> secrets, source uploads, authorization gaps, and unsafe process execution. Stop when the task's
> tests pass and the commit exists, or when the same failure survives three attempts — then report the
> blocker instead of guessing.

Concretely:

1. One task = one branch = one conventional commit (`feat(contracts): …`, `fix(bridge): …`).
2. Write the test first, watch it fail, implement, watch it pass.
3. Run the seven commands before pushing.
4. Open a PR. CI must be green.

## Rules that are not negotiable

- **The contracts package is the wire authority.** Every cross-process payload is a runtime-validated
  schema in `packages/contracts`, validated on both ends. A shape that is not in that package does
  not exist.
- **The local bridge is the local-execution boundary.** A process is launched only through it, always
  with an argument array (never a shell string), only inside an approved workspace, and only with an
  explicit approval record.
- **Nothing sensitive reaches a log, a backend payload, or an error message.** Source, prompts,
  transcripts, environment values, provider credentials, and invite tokens stay local. Logs carry
  IDs, timings, counts, state transitions, and result codes only.
- **The editor core stays upstream.** Product behaviour lives in the extension and the bridge, not
  in patched editor files.

## Working on the editor

`vscode/` is the working tree of VS Code **1.143.0** (upstream commit `dc811b77cd1`), vendored so
that the platform code can be read and changed against the editor it targets. Its own Git history is
**not** part of this repository, so `git -C vscode log` will not work on a fresh clone.

To work on the editor itself, get its history from upstream:

```bash
git clone https://github.com/microsoft/vscode.git /path/to/vscode-editor
```

If the project needs a patched editor, that work belongs in a **separate editor repository** (the
"two repositories" rule in `references and planning/architecture-blueprint.md`): fork
`microsoft/vscode`, keep the patch inventory there, and consume it as a pinned artifact. Do not grow
a long-lived fork of the editor inside this repository.

## Where things stand

The current checkpoint is **CP1** (see `AGENTS.md` → "Current checkpoint"). Three increments are
implemented and reviewed:

- **CP1.1 / CP1.2** — the toolchain and `packages/contracts`.
- **CP1.4** — the local bridge, its protocol, and the client.
- **CP1.3** — the extension shell (activation, collaboration view, status bar, empty/offline and
  untrusted states).

Next: **CP1.5** (editor seam, CI artifact, editor-hosted smoke tests) and **CP2** (identity,
workspaces, invitations, roles).

## Reporting problems

Open an issue describing what you expected, what happened, and how to reproduce it. For anything
security-sensitive, do not open a public issue — ask the maintainers for a private channel first.
