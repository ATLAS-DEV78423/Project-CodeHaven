# CLAUDE.md

**`AGENTS.md` is the authority for this repository. Read it before changing anything.**
This file exists only so an agent that looks for `CLAUDE.md` finds its way there; it must not grow into
a second rulebook, because two rulebooks is how the last one rotted.

The six rules that cost the most when broken, repeated here so they are not missed:

1. **`nextsteps.md` is where the next task is.** Every line is `[P]` proven, `[W]` written, or open.
   `progress.md` §1.1 is the honest status: **~45% by scope, 0% demonstrated end to end** — no agent has
   ever been started by the product, and no human has seen the UI.
2. **Never weaken, skip or delete a failing test to make a run green.** 39 unit and 14 integration tests
   fail on Windows because they need a Unix domain socket or POSIX file modes. They pass on Linux, and
   CI proves it.
3. **A build failure on Windows with `Cannot find module …typescript/bin/tsc` is the environment**, not
   the tree: pnpm links with symlinks, and Windows refuses them silently without Developer Mode.
4. **Do not restore Git LFS** for `vscode/extensions/copilot/test/simulation/`. Its objects were never
   pushed (404 for every oid); the 133-byte pointers are by design and a `.gitattributes` there keeps
   clones working.
5. **Never echo a rejected path or value into a log line or an error response**, and never let
   repository source, prompts, transcripts or provider credentials reach the backend.
6. **"Done" means a gate said so** — a bundle in `docs/evidence/` with the command, its result, and what
   it does not prove. A status table closes nothing.

Verification, and the definition of a clean tree:

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build
```

`pnpm format:check` fails on a Windows CRLF checkout — that is expected; CI is the arbiter.
