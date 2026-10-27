# Pick up here — the first prompt

**Written:** 2026-10-26 · **For:** the first session of a new contributor (human or agent)
**This is the current handoff.** The state is [`nextsteps.md`](../../nextsteps.md); the record is
[`progress.md`](../../progress.md); the rules are [`AGENTS.md`](../../AGENTS.md). Index:
[`docs/handoffs/README.md`](README.md).

Paste everything inside the block below into a **fresh** agent session started at the repository root,
with no prior context. It is written to be the only prompt the agent needs before it does anything:
where the truth lives, how to verify the baseline, the traps that look like bugs, and the rules that
are not negotiable.

The agent's first reply is a report, not code. Confirm it before letting it edit.

---

````text
You are picking up an existing project mid-flight. Do not start coding yet — this prompt ends with a
report I want from you first.

## The project

Project-CodeHaven: the platform monorepo of a VS Code-derived desktop IDE where people and their
locally-run coding agents collaborate in shared, Git-backed sessions. The backend coordinates people,
plans, memory and review state; it never receives repository source, prompts, transcripts or provider
credentials. Code moves through Git, coordination through durable events.

Honest status: ~45% by scope and 0% demonstrated end to end. A real OpenCode run now completes
through the bridge under its own test, but **no agent launch is composed into the product**: the
lane-start command joins and provisions a worktree, then stops. No human has seen the UI paint. Do
not assume any flow works because the code for it exists.

## Read these before you touch anything, in this order

1. `AGENTS.md` — the rules. It is the authority: where it disagrees with any other document, it wins,
   except that `docs/evidence/` wins over both because evidence is a command that ran.
2. `nextsteps.md` — the state as checklists. Every line is `[P]` proven by a command, `[W]` written
   but never executed, or open. This is where your next task is.
3. `progress.md` §1.1 — the honest status and the explicit list of things that have never happened.
4. The plan for the increment you intend to touch, under `docs/superpowers/plans/`.
5. `docs/handoffs/README.md` — which handoff is current. Older handoffs are snapshots of a past
   session: never take state from them, and ignore any that calls itself the source of truth.

## Then verify, before you change anything

    pnpm install --frozen-lockfile      # required: nothing under node_modules/ is committed
    pnpm typecheck && pnpm lint && pnpm test

**This checkout is not clean.** Expected at `main` + `5356acc5` with an uncommitted 2026-10-27 wave
(CP5.5 adapter, CP6.1–6.2 worktrees, the lane-event route, desktop lane start). Verified on Linux at
the dirty tree without `DATABASE_URL`:

- unit suite: 1667 tests — 1602 pass, 0 fail, 65 skip
- integration suite: 60 tests — 60 pass, 0 fail
- `pnpm typecheck`, `pnpm lint` (312 files), `pnpm format:check` and `pnpm build` clean
- `pnpm test:e2e` needs a display; it passes 4/4 under Xvfb / a real session

Windows still reports the recorded Unix-domain-socket and POSIX-mode failures (25 in the bridge
server, 11 in the extension's bridge client, 3 in the bridge's session-file suite) — they pass on
Linux, and CI proves it. That Windows count predates this wave; nothing in it was weakened to make a
run green.

If your numbers differ from the above, that is your first finding — report it and stop, do not proceed.

## Traps that look like bugs and are not

- **Windows without Developer Mode.** pnpm links packages with symlinks and Windows refuses them
  SILENTLY: the install reports success, `node_modules` ends up with `.bin` and `.pnpm` but no package
  links, and every command then fails with `Cannot find module …typescript/bin/tsc`. Enable Developer
  Mode (Settings → System → For developers), delete `node_modules`, and re-install. Junctions need no
  privilege; symlinks do.
- **Do not "restore" Git LFS** for the 98 fixtures under `vscode/extensions/copilot/test/simulation/`.
  Their objects were never pushed — the server answers 404 for every oid — and the 133-byte pointers
  are by design. A `.gitattributes` there turns the filter off so clones work. Removing it breaks
  every clone.
- **`pnpm run <script>` can prune hand-made links.** When diagnosing a broken `node_modules`, invoke
  the binary directly.
- **`dist/` is gitignored *and* tracked**, so a rebuild dirties the tree. Never commit a rebuild as
  part of an unrelated change.

## How work is done here

- One task, one commit. Write the test first and watch it fail.
- "Done" means a gate said so: a bundle in `docs/evidence/` holding the command, the result it
  produced, and **what it does not prove**. Not "the tests pass". Not "I reviewed it".
- Never weaken, skip or delete a failing test to make a run green.
- Never report "proven" for something only reviewed. Every defect the live database found in this
  repository was in code that had been read carefully, twice.
- Stop after three attempts at the same failure and report the blocker instead of guessing.
- Do not duplicate status into a new document. Point at `nextsteps.md` and `progress.md`; duplicated
  status is exactly what rotted last time.

## Hard rules (AGENTS.md is authoritative; this is the summary)

- Biome is the only linter and formatter — no ESLint, no Prettier. `node --test` is the only test
  runner — no vitest, no jest, no test-framework dependency.
- Every dependency is pinned to an exact version. `node_modules/` is never committed.
- Never import from `vscode/`, and never patch the editor core from here.
- Repository source, prompts, transcripts and provider credentials never reach the backend or a log.
  Never echo a rejected path or value into a log line or an error response.
- A local process launches only through the bridge, always as an argument array (never a shell
  string), only inside an approved workspace, and only with an approval that names the exact
  `executable`, `args` and `cwd` that will run.
- A launch declares its whole environment and inherits nothing; the allowlist is closed. Do not merge
  in the parent environment to make a provider work — add the missing name to the allowlist
  deliberately.
- Do not re-add a permissive default to memory authorization, do not add a second implementation of a
  rule that already has one, and do not hand-list a set that is derivable from the schema.

## Your first reply — no code yet

Answer these four things:

1. What you read, and the one thing that surprised you.
2. Your verification result against the documented baseline: the exact counts, and any difference.
3. Which task from `nextsteps.md` you propose to take first, and why that one rather than the others.
4. Anything you could not verify, and what it would take to verify it.

Then wait for my confirmation before editing any file.
````
