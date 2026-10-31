# AGENTS.md — the rules for this repository

**Read this before you change anything.** It is the authority for an AI agent (or a human) working
here. Where this file and any other document disagree, this file wins — except that `docs/evidence/`
wins over both, because evidence is a command that ran.

---

## 1. If you are an agent picking this up

### Read, in this order

1. **`nextsteps.md`** — what is present, tested, connected and integrated, and what is left of each.
   Every line is marked `[P]` proven, `[W]` written, or open. **This is where you find your next task.**
2. **`progress.md` §1.1** — the honest status: what works, and the list of things that have never
   happened. Do not skip it; it is the difference between "the code exists" and "it runs".
3. **`docs/superpowers/plans/`** — the plan for the increment you are about to touch. Plans list the
   tasks, the exact files, the interfaces, and the test each task must pass.
4. **`docs/adr/`** — the irreversible decisions. Read the one that covers your area before you
   disagree with it.
5. **`docs/handoffs/README.md`** — which handoff is current and which are history. Older handoffs are
   snapshots; **never take state from them**, and ignore any that calls itself the source of truth.

### Before your first edit

```bash
pnpm install --frozen-lockfile     # required; nothing under node_modules/ is committed
pnpm typecheck && pnpm lint && pnpm test
```

Confirm you reproduce the baseline in `nextsteps.md` §6 before you change anything. If your numbers
differ from the documented ones, **that is your first finding**, not a reason to proceed.

### Then

Pick one task. Write its test first, watch it fail, implement, watch it pass. One task, one commit.

---

## 2. What "done" means here

- **A gate says what "done" means, and that gate was checked.** A checkpoint's gate is closed by a
  bundle in `docs/evidence/`: the command, the result it produced, and **what it does not prove**. A
  status table closes nothing.
- **Never report a task complete because the tests that exist pass**, or because a document says so.
  Two sessions in this repository's history reported phases complete while the tree did not compile.
- **Never report "proven" for something that was only "reviewed".** Review alone had a 100% miss rate
  on the SQL in this repo; every defect the live database found was in code that had been read twice.
- If a command cannot run in your environment, say so and say why. **Do not let it read as green.**

---

## 3. Current state — do not re-derive it, read it

| | |
|---|---|
| Checkpoints | CP0–CP1 in progress · **CP2, CP3, CP4, CP5.1–CP5.7, CP6.1–CP6.9 landed** · CP6.9's incoming-changes UI, CP5.8, CP7's review queue and notifications, CP8 not started. CP5.6's adapters are written and unit-proven and have a production call site; **no Codex or Claude model call has been observed** — `docs/compatibility/{codex-cli,claude-code}.md` say which rows are documented and the live probes are the path to "observed" |
| **E8.2 — the loop** | **merged into `main` at `f51694cf`: 18 of 19 tasks** — the launch (B.2), the producer (C.1–C.3), the seed (D.3), durable lane events (D.2), the surface (E.1–E.2b) and the identity group all landed. **E.3 (a person watching a run) is open and manual**, and nothing on the code side blocks it: sign-in, the workspace, the session, one lane and a replay page were proven over HTTP on 2026-10-29. The wave in flight is on `cp5.7-lane-manifest`; `nextsteps.md` §3.1 is the list |
| MVP | **~55% by scope, 0% demonstrated end to end** |
| The loop | **has never run.** No agent has been started by the product to completion; no human has seen the UI |
| Tests | **Windows 11, 2026-10-31 (node `v24.19.0`, no `DATABASE_URL`), on `cp5.7-lane-manifest` at `1a1a6b82`** — 1927 unit run per directory: **1783 pass, 54 fail, 0 cancelled, 90 skip**; `tsc --build --force` and `tsc -p tsconfig.test.json` exit 0; `biome check --formatter-enabled=false .` exit 0 over **358 files**. The 54 are the documented bridge/socket/POSIX class (51) plus three socket-dependent wire tests, and they pass on Linux. The 12 new skips are the live snapshot adapter without a database; with `DATABASE_URL` it is 12/12 and `scripts/cp6-gate.mjs` is 14/14. The Linux re-run at this head has not happened; the last Linux record (`main` lineage) is 1787 — 1710 pass, 0 fail, 77 skip. Full detail and the prior baseline: `nextsteps.md` §1 and `progress.md` §6.47–§6.48 |
| CI | **green** (`40262947619`, `40263288036`) at the merge; **not re-run on this branch**, and **not enforced** — a plan setting, not a commit |

Full detail: `nextsteps.md` (state) and `progress.md` §1, §6.47 and §6.48 (record). Do not copy these
numbers into new documents; they will rot, and rot is this repository's most expensive recurring
defect.

---

## 4. What to do next

The order is argued in `nextsteps.md` §4 and, for the slice in flight, in
`docs/superpowers/plans/2026-10-27-e8.2-the-first-watched-run.md`. **The pick-up point is
`nextsteps.md` §4** ("the first four things to do next"); the midpoint handoff is history now that its
sixteen tasks have landed.

1. **E.3 — a person watching a run**, which is the only E8.2 task left, and **cannot be closed by an
   agent**. Nothing on the code side blocks it: sign-in, the workspace at role `owner`, the open
   session, one lane and a replay page are proven over HTTP. The runbook is
   `docs/evidence/2026-10-28-e8.2e-surface.md`.
2. **CP5.6's live probes** — the Codex and Claude adapters and their matrices are landed
   (`nextsteps.md` §3.1); **no model call was made here**, so no row is observed. `node --test
   packages/agent-core/test/codex-live.ts` and `…/claude-live.ts` are the deliberate, token-spending
   step that changes that. Do not claim either provider works until one of them passes.
3. **A real email provider** — the identity group's delivery port is a recorder, so a production
   deployment with a key is refused at startup rather than promising a code it cannot send. Choosing
   the provider is a person's decision.
4. **A realtime lane stream** — the extension holds a ticket and no lane consumes it, so a row refreshes
   on a read, not when an event lands. The run you start now says when its first event landed and when
   it settled, and the surface reads at those two points; the stream replaces those reads, it does not
   supplement them.

**Done, so do not re-plan it:** CP5.5, CP5.6's adapters and matrices (its live probe is *not* done), CP5.7's approval gate, CP6.1–6.2, E8.2 checkpoint 0, the
approval gate at the process port, the API composition root and the schema path, the CP5.5 honesty
lane, the whole-branch review and the checkpoint A bundle, and E8.2's launch, producer, seed, durable
lane-event port, surface and identity tasks (B.2, C.1–C.3, D.2–D.3, E.1–E.2b, P.1).

---

## 5. What NOT to do

### 5.1 Things that look like fixes and are regressions

- **Do not weaken, skip, or delete a failing test to make a run green.** On Windows, 51 unit and 14
  integration tests fail because they need a Unix domain socket or POSIX file modes — 25 in the bridge
  server, 11 in the extension's bridge client, 3 in the bridge's session-file suite, and the rest in
  the same class. They pass on Linux, and CI proves it. **The count grows with every new socket
  test, so re-measure it; the number in this sentence was measured 2026-10-30 and will rot.** A green
  local run bought by disabling them is a lie that costs someone a day later.
- **Do not conclude the repository is broken when a build fails on Windows with
  `Cannot find module …typescript/bin/tsc`.** That is the environment (see §6.1), not the tree.
- **Do not "restore" Git LFS** for the 98 fixtures under
  `vscode/extensions/copilot/test/simulation/`. Their objects were never pushed — the server answers
  404 for every oid — and the files are 133-byte pointers **by design**. A `.gitattributes` there turns
  the filter off so a clone can check out. Removing it breaks every clone.
- **Do not re-add a permissive default to memory authorization.** `createRoleMemoryPolicy` is the one
  implementation; the permissive default was deleted and must never come back.
- **Do not add a second implementation of a rule that already has one** — a repository-identity
  normalizer, an authorization policy, a checkout observer. Two implementations of one rule is how
  this repository's worst drift started.
- **Do not hand-list `resourceKinds`** or any other set that is derivable from the schema options.
- **Do not put the context manifest into an agent prompt.** An adapter is told rendered instructions,
  never the package (ADR-0006). `start` takes `instructions` for exactly this reason.

### 5.2 Toolchain rules — non-negotiable

- **Biome is the only linter and formatter.** Do not add ESLint or Prettier. (`vscode/` keeps its own
  ESLint setup; that tree is out of scope.)
- **`node --test` is the only test runner.** Do not add vitest, jest, mocha, or a test-framework
  dependency.
- **Every dependency is pinned exactly** — no `^`, no `~`. A bump lands in its own commit.
- **`node_modules/` is never committed.** It holds machine-specific links; a committed copy looks
  installed while resolving nothing.
- **Never import from `vscode/`, and never patch the editor core from here.** Product behaviour lives
  in `apps/` and `packages/`.
- **Source is ESM with `nodenext`** — relative imports carry the explicit `.ts` extension.

### 5.3 Security rules — non-negotiable

- **Repository source, prompts, transcripts and provider credentials never reach the backend or a log.**
  Logs carry IDs, timings, counts and result codes only.
- **Never echo a rejected value into a log line or an error response.** A path can be a secret; a
  refused path must not appear in either.
- **A local process is launched only through the bridge**, always as an argument array (never a shell
  string), only inside an approved workspace, and only with an approval that **names the exact
  `executable`, `args` and `cwd`** that will run.
- **A launch declares its whole environment.** Nothing is inherited: the allowlist is closed and a
  name outside it makes the request invalid. Do not "merge in the parent environment" to make a
  provider work — find the variable that is missing and add it to the allowlist deliberately.
- **Every write endpoint and realtime channel is authenticated, workspace-scoped, and authorized.**

### 5.4 Process rules

- **Do not add a fixed `sleep` to a live test.** Wait for the condition the assertion checks. A fixed
  sleep is a race, and one here flaked ~50% until it became a wait.
- **Do not duplicate status into a new document.** Point at `nextsteps.md` and `progress.md`; that is
  what rotted last time.
- **Do not rewrite history in `progress.md` §6.** Those sections are session diaries — they describe
  what was true *then*. Correct current-state claims; leave the record intact.
- **Stop after three attempts at the same failure** and report the blocker instead of guessing.

---

## 6. Environment traps

### 6.1 Windows cannot create symlinks without Developer Mode

pnpm links packages with symlinks. Without **Developer Mode** (Settings → System → For developers)
Windows refuses, **silently**: the install reports success, `node_modules` ends up with `.bin` and
`.pnpm` but no package links, and every command then fails with
`Cannot find module …typescript/bin/tsc`. Junctions need no privilege; symlinks do.

`pnpm run <script>` also re-verifies `node_modules` and can prune links made by hand. When diagnosing,
invoke the binary directly. **CI on `ubuntu-latest` is the authority on whether the tree is sound.**

### 6.2 The socket failures are the platform, not the code

The bridge binds a Unix domain socket and asserts POSIX `0600`/`0700`. Windows refuses with `EACCES`,
so every suite that needs a live bridge fails there: 25 bridge-server tests, 11 extension bridge-client
tests, 3 session-file tests, and the 14 integration tests. **Measured 2026-10-30: 51 unit failures and
14 integration failures on Windows**, against 0 unit and 0 integration on Linux. The count moves
whenever a socket test is added — re-measure it, do not quote a number from this file. See §5.1.

### 6.3 `biome format` is unusable on a CRLF working tree

The index stores LF, so CI is clean. Locally, `pnpm format:check` reports the whole tree. Do not
"fix" it by reformatting — that churns every file. Set `core.autocrlf=input` and re-checkout, or
ignore `format:check` locally and trust CI.

### 6.4 `dist/` is gitignored *and* tracked

Rebuilding dirties the tree. Do not commit the rebuild as part of an unrelated change.

---

## 7. Layout

- `apps/api/` — the backend: 55 routes, PostgreSQL, RLS on every tenant table
- `apps/local-agent-bridge/` — authenticated local IPC, process launch, `git.status`, `git.identity`
- `apps/desktop-extension/` — the extension: shell, Mission Control, context preview
- `packages/contracts/` — **the wire-shape authority** (zod); every cross-process payload lives here
- `packages/collaboration-domain/` — the pure coordination engine (claims, handoffs, replay)
- `packages/memory-core/` — memory domain, anchors, the agent-start package
- `packages/context-core/` — context selection, the preview model, the local merge
- `packages/index-core/` — the local index: scan, chunk, FTS5, retrieval
- `packages/agent-core/` — the adapter contract and the deterministic fake provider
- `packages/db/` — migrations and SQL helpers
- `tests/integration/`, `tests/e2e/` — cross-package and editor-hosted suites
- `docs/adr/`, `docs/evidence/`, `docs/superpowers/plans/`, `docs/handoffs/`
- `references and planning/` — blueprints and the checkpoint contract (product source of truth)
- `vscode/` — the vendored editor tree, **reference only**; at 20,792 files it is the overwhelming
  majority of the repository

---

## 8. Verification

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm test:integration && pnpm build
```

Expected on Windows: the 51 unit and 14 integration socket failures, 4 `psql`-dependent tests when
`DATABASE_URL` is set, and `format:check` (CRLF). Everything else green. **On CI, all of it green** —
and CI is the arbiter.

---

## 9. Open items that need a human — do not invent an answer

| Item | Why it is blocked |
|---|---|
| **CI as a required check** | The branch-protection API refuses this private Free-plan repo (`403`). Making it public, upgrading the plan, or gating inside the workflow are all a person's call. |
| **`localOnly` in the capability manifest** | `z.literal(true)` cannot express "the process runs locally" vs "no repository content leaves this machine". OpenCode with a hosted model satisfies the first and violates the second. |
| **Whether an agent that never asks for approval is acceptable** | OpenCode 2.0.32 ran a shell tool with no permission request. |
| **CODEOWNERS / `SECURITY.md` contact** | The real org handle and reporting address are not recorded anywhere in this checkout. Ask; do not invent. |
| **The editor's long-term home** | Vendored here or a separate fork repository — this can invalidate work already done. |

---

## 10. Optional tooling

`.opencode/` and `opencode.json` configure **memorix** MCP tools (`memorix_search`, `memorix_store`,
`memorix_resolve`, …) for one particular agent setup. They are optional: if your agent does not have
them, use `nextsteps.md` and `progress.md` instead and ignore any instruction that names them.

**Recalled memory is a claim about the past.** A memory naming a file, function or flag describes the
past at write time — check that it still exists before relying on it.
