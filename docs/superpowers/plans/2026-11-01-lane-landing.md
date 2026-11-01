# Lane Landing: commit the UI lane and merge both lanes into one plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the ui/surface lane's uncommitted identity work as commits, then merge `ui/surface` into `cp5.7-lane-manifest` so one branch carries both, compiles, and reproduces the documented Windows test baseline.

**Architecture:** The main tree at `C:/Users/Stanley/Downloads/Project-CodeHaven` (`cp5.7-lane-manifest`, HEAD `0ae13c51`) and the worktree at `C:/Users/Stanley/Downloads/Project-CodeHaven-ui` (`ui/surface`, HEAD `b5b7ee5d`) diverged from base `73c53eb7` — main +39 commits, UI +28. Only two source files overlap: `apps/api/src/server.ts` (main +353 lines: notification routes, live-role demotion; UI +249 dirty lines: account/members/GitHub-mint routes) and `apps/api/src/main.ts`. The main tree's 71 "dirty" files are **CRLF churn with zero content diff** (`git diff --ignore-cr-at-eol` is empty) — they must NOT be committed.

**Tech Stack:** pnpm workspace, TypeScript ESM (`nodenext`, explicit `.ts` relative imports), `node --test` only, Biome only, no new dependencies.

**Spec:** the assessment of 2026-11-01 (attached transcript): recommended sequence "commit both trees → merge the lanes → E.3". Follow-on plans: `2026-10-31-s2-incoming-changes-surface.md` and `2026-10-31-s6-outbox-drain-and-notifications.md` (the incoming-changes and notifications views — NOT in this plan) and E.3 (a human watches one run — not an agent task).

## Global Constraints

- Branch: `cp5.7-lane-manifest`. Merge direction: `ui/surface` → `cp5.7-lane-manifest`. Do not touch `main`, do not push to any remote.
- No new dependencies; every existing dependency stays pinned exactly. AGENTS.md §5.2.
- Never commit `node_modules/`, `dist/`, `.env`, `.env.local` (already gitignored — verify, do not trust).
- The UI lane worktree is a separate directory; every UI-lane command runs with `C:/Users/Stanley/Downloads/Project-CodeHaven-ui` as the working directory.
- Windows baseline: `pnpm typecheck`, `pnpm lint` and `tsc -p tsconfig.test.json` must exit 0; `pnpm test` must land at the documented 54–55 failures, all in the socket/symlink/POSIX-mode class (AGENTS.md §6.2). More than 56 or any failure outside that class = stop and report (AGENTS.md §5.4).
- One task, one commit (except a task whose deliverable is genuinely two apps — then one commit per app, same task).
- CRLF trap (AGENTS.md §6.3): `git add <exact paths>` only, never `git add -A`/`.` — `cp5.7-lane-manifest`'s 71 churned files must stay unstaged. After each add, run `git diff --cached --stat` and confirm only intended files appear.

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `.gitignore` (UI lane) | keep runtime artifacts out | 1 |
| `apps/api/src/{server,ports,audit,main,identity,*adapters,*credentials}.ts`, `apps/api/test/**` | account/members routes + ports + adapters | 2 |
| `apps/bff/src/server.ts`, `apps/bff/test/server.test.ts` | BFF GitHub assertion peer | 3 |
| the 17 drifted files (see appendix) | Biome-format-clean blobs | 3b |
| `design/studio/src/**`, `design/studio/test/**` | studio pages consuming the new routes | 4 |
| `apps/api/src/server.ts`, `apps/api/src/main.ts`, `pnpm-lock.yaml` | the merge collision + the new importer | 5 |
| `docs/evidence/2026-11-01-lane-merge.md`, `.superpowers/sdd/2026-11-01-lane-landing/` | what ran, what it does not prove | 6 |

---

### Task 1: Gitignore the UI lane's runtime artifacts

**Files:**
- Modify: `C:/Users/Stanley/Downloads/Project-CodeHaven-ui/.gitignore`

**Interfaces:**
- Consumes: nothing.
- Produces: `.shots/` and `apps/api/.mail/` are ignored, so Tasks 2–4 can never accidentally stage them.

- [ ] **Step 1: Verify the artifacts are runtime, not deliverables**

```bash
cd C:/Users/Stanley/Downloads/Project-CodeHaven-ui
file .shots/chrome-probe 2>/dev/null; ls .shots/chrome-probe 2>/dev/null
cat apps/api/.mail/0001.txt | head -5
git log --oneline --all -- '*.shots*' '.shots' | head -3   # was .shots ever tracked?
grep -rn "\.shots" apps/web/*.mjs apps/web/test 2>/dev/null | head -5   # do drive scripts read/write root .shots?
```

Decision rule (record the finding in the commit message): `apps/api/.mail/*.txt` are recorded mail codes (runtime output of the recording email port) → ignore. Root `.shots/` PNGs are rendered review artifacts; the repo already ignores `design/studio/.shots/` (`.gitignore` line 24) → same treatment unless a drive script or doc references the root `.shots/` as a deliverable. `apps/api/.probe-setup.mjs` / `apps/web/.probe-drive.mjs` are one-shot probes (dot-prefixed = local) → ignore.

- [ ] **Step 2: Append the entries**

Append to `.gitignore`:

```
# Runtime artifacts of the local mail recorder and page probes (2026-11-01).
apps/api/.mail/
.shots/
apps/api/.probe-setup.mjs
apps/web/.probe-drive.mjs
```

- [ ] **Step 3: Verify nothing tracked matched the new patterns**

Run: `git check-ignore -v .shots/dashboard.png apps/api/.mail/0001.txt apps/api/.probe-setup.mjs apps/web/.probe-drive.mjs`
Expected: four `ignore` hits, and `git status --short` no longer lists them as `??`.
Run: `git ls-files | grep -E "^\.shots|\.mail/|probe-setup|probe-drive"`
Expected: no output (nothing already tracked is now ignored).

- [ ] **Step 4: Commit**

```bash
git add .gitignore
git commit -m "chore: keep the mail recorder, page shots and one-shot probes out of the tree"
```

---

### Task 2: Commit the apps/api identity work (accounts, members, GitHub mint)

**Files:**
- Stage: `apps/api/package.json`, `apps/api/src/adapters/memory-credentials.ts`, `apps/api/src/adapters/memory-invitations.ts`, `apps/api/src/adapters/memory.ts`, `apps/api/src/adapters/postgres-credentials.ts`, `apps/api/src/adapters/postgres-invitations.ts`, `apps/api/src/adapters/postgres.ts`, `apps/api/src/audit.ts`, `apps/api/src/ports.ts`, `apps/api/src/server.ts`, `apps/api/test/adapters/postgres-identity-live.test.ts`
- Add: `apps/api/test/account-members-routes.test.ts`

**Interfaces:**
- Consumes: Task 1 (artifacts ignored).
- Produces: `ui/surface` HEAD carries the API half of the identity work; Task 5 merges it. Route surface: the account-members + GitHub-mint routes now in `apps/api/src/server.ts` (the +249-line dirty diff).

- [ ] **Step 1: Confirm the diff is content, not line endings, and touches nothing unexpected**

Run: `git diff --ignore-cr-at-eol --stat -- apps/api`
Expected: the 11 `apps/api` files from the current assessment (~520 insertions), no other paths.

- [ ] **Step 2: Run the api suite against the working tree**

Run: `node --test "apps/api/test/**/*.test.ts"` (from the UI worktree root; use the package's documented runner if it differs)
Expected: 0 failures except the documented Windows socket/POSIX class. Any NEW failure class = stop, report (AGENTS.md §5.4). Note `account-members-routes.test.ts` sets `CODEHAVEN_ALLOW_IDENTITY_HEADERS=1` — that must be a test-only seam, refused in production; grep `server.ts`/`main.ts` to confirm the flag is gated out of prod and record where.

- [ ] **Step 3: Typecheck + lint the workspace**

Run: `pnpm typecheck && pnpm lint`
Expected: exit 0 both.

- [ ] **Step 4: Stage exactly the listed paths and audit the stage**

```bash
git add apps/api/package.json apps/api/src/adapters/memory-credentials.ts apps/api/src/adapters/memory-invitations.ts apps/api/src/adapters/memory.ts apps/api/src/adapters/postgres-credentials.ts apps/api/src/adapters/postgres-invitations.ts apps/api/src/adapters/postgres.ts apps/api/src/audit.ts apps/api/src/ports.ts apps/api/src/server.ts apps/api/test/adapters/postgres-identity-live.test.ts apps/api/test/account-members-routes.test.ts
git diff --cached --stat
```
Expected: exactly 12 files. Anything else = unstage and redo.

- [ ] **Step 5: Secret sweep on the staged diff**

Run: `git diff --cached | grep -inE "(key|secret|token|password|anon)[\"' ]*[:=]" | head -20`
Expected: no live credential values (env var NAMES are fine). A hit on a value = stop, do not commit.

- [ ] **Step 6: Commit**

```bash
git commit -m "feat(api): account pages get their routes — members, devices and the minted GitHub session"
```

---

### Task 3: Commit the BFF GitHub assertion changes

**Files:**
- Stage: `apps/bff/package.json`, `apps/bff/src/server.ts`, `apps/bff/test/server.test.ts`

**Interfaces:**
- Consumes: nothing from Task 2 (the shared-key wire shape is already in the committed `ui/surface` HEAD).
- Produces: BFF side of the GitHub sign-in, merged in Task 5 alongside it.

- [ ] **Step 1: Run the bff suite**

Run: `node --test "apps/bff/test/**/*.test.ts"`
Expected: pass (the +49-line test diff is the suite for the +10-line server diff).

- [ ] **Step 2: Confirm the `--env-file=.env.local` start change cannot leak**

Run: `git check-ignore -v apps/bff/.env.local apps/api/.env.local`
Expected: both ignored. If `.env.local` is absent from the worktree, note it (a fresh clone needs it created from a documented example — record in the commit message; do NOT create secrets).

- [ ] **Step 3: Stage, audit, commit**

```bash
git add apps/bff/package.json apps/bff/src/server.ts apps/bff/test/server.test.ts
git diff --cached --stat   # exactly 3 files
git commit -m "feat(bff): the assertion peer carries the account pages it mints for"
```

---

### Task 3b: Format the 17 UI-lane files Biome rejects

**Files:**
- Modify (in the UI worktree only): the 17 paths listed in the plan's "Format drift" appendix below — formatting only, no semantic change.

**Interfaces:**
- Consumes: Task 3 (the bff files it reformats).
- Produces: a UI-lane HEAD that passes CI's `pnpm format:check` (`biome format .`).

**Why this task exists:** CI runs `pnpm format:check` (`.github/workflows/ci.yml:57`). The main tree's committed blobs are format-clean (checked), but 17 files the UI lane committed are not — so merging the lane without this task makes CI red on a formatting gate. Measured from the committed blobs (LF), not the CRLF working copy, which would report the whole tree (AGENTS.md §6.3).

- [ ] **Step 1: Confirm the drift list against the committed blobs, not the working copy**

The working tree is CRLF, so `biome format .` there reports every file. Measure on the blobs: for each candidate path, `git cat-file blob HEAD:<path> > /tmp/lf/<name>` (raw bytes, LF), then run `node_modules/.bin/biome format` over that directory with the repo's `biome.json` copied in. Expect exactly the 17 files in the appendix, and `biome.json` NOT among them (it is flagged only when copied as a CRLF working-copy file — a false positive).

- [ ] **Step 2: Format the 17 files in the worktree**

Run: `node_modules/.bin/biome format --write <the 17 paths, from the worktree root>`
The working copy is CRLF; Biome's default `lineEnding` will write LF. That is what the index must hold (the main tree's blobs are LF) — verify with `git diff --cached` showing no whole-file rewrites caused by line-ending flips: after staging, `git diff --cached --stat` must show small per-file line changes, not every line of every file.

- [ ] **Step 3: Re-measure on the NEW blobs**

Repeat Step 1's blob measurement against the staged content: expect 0 format errors across all 388 tracked files. If any file still fails, it was not a pure formatting issue — STOP and report.

- [ ] **Step 4: Verify nothing semantic changed**

Run: `git diff --cached -w --stat` (ignore whitespace) → expect it EMPTY or near-empty: a format-only change must not alter code. Any non-whitespace difference = STOP and report, because that means the formatter changed something it should not have.

- [ ] **Step 5: Run the affected suites**

Run: `node --test "apps/api/test/**/*.test.ts" "apps/bff/test/**/*.test.ts"`
Expected: the same counts as before the format (api 588/0, bff 71/0). A different count = the formatter changed behavior, which is impossible — report it.

- [ ] **Step 6: Commit**

```bash
git add <the 17 exact paths>
git commit -m "style: the lane's files pass the format gate CI runs"
```

#### Format drift appendix — the 17 paths (measured from UI-lane HEAD blobs)

```
apps/api/src/credentials/email.ts
apps/api/src/main.ts
apps/api/src/server.ts
apps/api/test/account-members-routes.test.ts
apps/api/test/adapters/postgres-identity-live.test.ts
apps/api/test/credentials/email.test.ts
apps/api/test/federated-routes.test.ts
apps/bff/src/http.ts
apps/bff/src/identity.ts
apps/bff/src/server.ts
apps/bff/src/static.ts
apps/bff/src/supabase.ts
apps/bff/test/identity.test.ts
apps/bff/test/server.test.ts
apps/bff/test/supabase.test.ts
apps/web/drive-signup.mjs
apps/web/drive.mjs
```

---

### Task 4: Commit the studio account/members pages

**Files:**
- Modify: `design/studio/src/lib/session.ts`, `design/studio/src/pages/account/Account.tsx`, `design/studio/src/pages/settings/Members.tsx`, `design/studio/test/pages/account.test.tsx`, `design/studio/test/pages/settings.test.tsx`
- Add: `design/studio/src/lib/api.ts`, `design/studio/src/lib/http.ts`, `design/studio/test/lib/api.test.ts`

> The three added files are part of this task, not optional: `Account.tsx` imports `../../lib/api.ts`, `Members.tsx` imports it too, and `design/studio/test/lib/api.test.ts` imports both `src/lib/api.ts` and `src/lib/http.ts`. Committing the five modified files alone would leave the tree with unresolvable imports.

**Interfaces:**
- Consumes: Task 2's routes (the pages call them).
- Produces: the complete `ui/surface` branch for Task 5.

- [ ] **Step 1: Run the studio tests + studio typecheck**

Run studio's own documented commands from `design/studio/package.json` (read it first; use its `test`/`typecheck` scripts).
Expected: pass; `session.ts`'s -97-line simplification must not orphan an import (`tsc` catches it).

- [ ] **Step 2: Stage, audit, commit**

```bash
git add design/studio/src/lib/session.ts design/studio/src/lib/api.ts design/studio/src/lib/http.ts design/studio/src/pages/account/Account.tsx design/studio/src/pages/settings/Members.tsx design/studio/test/pages/account.test.tsx design/studio/test/pages/settings.test.tsx design/studio/test/lib/api.test.ts
git diff --cached --stat   # exactly 8 files
git commit -m "feat(studio): the account pages consume the real routes, not the fixture session"
```

---

### Task 5: Merge ui/surface into cp5.7-lane-manifest and resolve the collision

**Files:**
- Modify (in the MAIN tree only): `apps/api/src/server.ts`, `apps/api/src/main.ts`, `pnpm-lock.yaml` if listed by the merge, plus any further conflicts git reports.

**Interfaces:**
- Consumes: Tasks 1–4 (ui/surface fully committed and green in its own tree).
- Produces: one branch head containing both lanes' work.

- [ ] **Step 1: Confirm both trees are clean of CONTENT changes**

In the main tree: `git status --short | wc -l` shows only CRLF churn + `.qoder/repowiki` + `app icon.ico` (leave them untouched). In the UI worktree: `git status --short` empty.
Run: `git log --oneline -1` in each. Expected: `cp5.7-lane-manifest` at Task-2…4-independent head `0ae13c51`; `ui/surface` at Task 4's commit.

- [ ] **Step 2: Merge**

Run (main tree): `git merge ui/surface --no-ff -m "merge(ui): the front door lands on the running branch — identity, bff, studio, api routes"`
Expected: conflicts in `apps/api/src/server.ts` and possibly `apps/api/src/main.ts` (the only overlapping source files; both sides grew them additively).

> **Superseded — what git actually did.** The merge landed at `fb85e2c2`, and it conflicted in
> **neither** of the two files named above: `server.ts` and `main.ts` auto-merged, and git conflicted
> in `apps/api/src/adapters/memory.ts`, `apps/api/src/adapters/postgres.ts` and `apps/api/src/ports.ts`
> — the ports and the two adapters behind them, where both lanes had added methods. The prediction
> above was wrong because it assumed the overlap was additive in the dispatch chain; it was additive
> in the *port interface* instead. `docs/evidence/2026-11-01-lane-merge.md` §4 records the real
> conflict set and the one consequential hand-edit.

- [ ] **Step 3: Resolve with the both-sides-kept rule**

For every conflict hunk: the main side grew notification routes + live-role demotion (`resolveLiveActor`); the UI side grew account/members/GitHub-mint routes. They are disjoint features appended to the same dispatch chain — keep BOTH hunks in full, in route-chain order. Do not invent a third shape, do not drop a route. In `main.ts` the UI side added env/adapter wiring (the +49 lines) and main +17 — keep both wirings.
Gate for each resolved file: `git diff --ignore-all-space -- <file>` reviewed hunk by hunk; grep the merged `server.ts` for BOTH `notifications` and `github` route literals to prove nothing was dropped.

- [ ] **Step 4: Restore the lockfile's workspace importers**

`apps/bff` is a new workspace package (`pnpm-workspace.yaml` includes `apps/*`; only `apps/web` is excluded), and `pnpm-lock.yaml` has no `apps/bff` importer — the merged tree would fail `pnpm install --frozen-lockfile` in CI with an out-of-date-lockfile error.

Run (main tree, after the merge): `pnpm install --lockfile-only`
Expected: the lockfile gains exactly one new importer block, `apps/bff:`. Nothing else may change — no version bump of any existing package, no new transitive dependency. Verify with `git diff pnpm-lock.yaml`: only the `apps/bff` importer added.
If `pnpm install --lockfile-only` cannot run here (Windows symlink limitation, AGENTS.md §6.1), fall back to hand-adding the `apps/bff: {}` importer block — `apps/bff` has ZERO dependencies (verified), so its importer block is empty — and say in the evidence bundle that the lockfile was hand-edited rather than regenerated.

- [ ] **Step 5: Verify the merged tree**

Run (main tree): `pnpm install --frozen-lockfile` (must now succeed — the lockfile is current)
Run: `pnpm typecheck && pnpm lint`
Expected: exit 0. A type error here is the merge having silently lost a line — go back to Step 3, do not patch around it.
Run: `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"`, count failures.
Expected: 54–55 fails, all EACCES-socket / symlink-EPERM / POSIX-mode class. Outside that: stop and report with the failure list.
Run: `pnpm format:check` — expected to report the whole tree on this CRLF working copy (AGENTS.md §6.3). Do NOT reformat to satisfy it. The real gate is CI on an LF checkout: measure the merged HEAD's blobs with the Task 3b method (raw `git cat-file blob` bytes into a temp dir + the repo's biome.json) and require ZERO format errors across all tracked files.

- [ ] **Step 6: Conclude the merge commit**

`git status --short | grep -v '^ M '` must be empty (no unmerged paths, nothing extra staged), then `git commit` (merge in progress) with the Step 2 message. Record `git log --oneline -1`.

---

### Task 5b: Format the 17 main-side files Biome rejects

**Files:**
- Modify (in the MAIN tree, on the merged branch): the 17 paths in the appendix below — formatting only.

**Interfaces:**
- Consumes: Task 5's merge commit.
- Produces: a merged branch whose CI format gate (`pnpm format:check`) is green.

**Why this task exists:** the merge introduced ZERO format errors — the 17 drifted files are main's OWN, and they were already drifted at the pre-merge head `0ae13c51` (verified on the blobs). So `cp5.7-lane-manifest` was already CI-red on the format gate before this lane arrived; the merge just made it visible. Same method and same proof as Task 3b, in the other tree.

- [ ] **Step 1: Measure on blobs, not on the working copy** — `git cat-file blob HEAD:<path>` into a temp dir preserving paths + the repo's `biome.json`, then run the repo's biome binary over it. Expect exactly the 17 paths below.
- [ ] **Step 2: Format** — `node_modules/.bin/biome format --write <the 17 paths>` from the main tree root.
- [ ] **Step 3: Stage exactly those 17 paths.** Never `git add -A`/`.`. The main tree also carries 57 CRLF-churn files (empty content diff) and 12 unstaged deletions under `.qoder/repowiki/knowledge/en/` (a Qoder plugin regenerated that directory) — none of them may enter this commit.
- [ ] **Step 4: Prove the change is formatting-only** — the staged blob must be byte-identical to `biome format` applied to the HEAD blob, and the ASTs must be identical (identifiers, literal values, parse diagnostics). `git diff --cached -w --stat` is NOT a valid test here: `-w` cannot ignore a change in line COUNT, and Biome re-wraps at `lineWidth: 100`.
- [ ] **Step 5: Re-measure** — the same blob measurement over all tracked files must report ZERO format errors.
- [ ] **Step 6: Run the suites** — `node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"` and `node --test "tests/integration/**/*.test.ts"`. Expect the documented Windows failure class only (~55 unit, ~14 integration, all socket/symlink/POSIX-mode). A different count or a new class = STOP.
- [ ] **Step 7: Commit**

```bash
git add <the 17 exact paths>
git commit -m "style: the branch's own files pass the format gate CI runs"
```

#### Format drift appendix — the 17 main-side paths

```
apps/api/src/notifications.ts
apps/api/src/snapshots.ts
apps/api/test/adapters/postgres-notifications-live.test.ts
apps/api/test/adapters/postgres-ports-live.test.ts
apps/api/test/authenticate.test.ts
apps/api/test/identity-role-demotion-live.test.ts
apps/api/test/notifications.test.ts
apps/desktop-extension/src/bridge-client/client.ts
apps/desktop-extension/src/session/incoming-changes.ts
apps/desktop-extension/test/incoming-changes.test.ts
apps/local-agent-bridge/src/server.ts
apps/local-agent-bridge/test/preview.test.ts
apps/local-agent-bridge/test/transport-recovery.test.ts
packages/contracts/src/git.ts
packages/contracts/test/bridge.test.ts
packages/contracts/test/notifications.test.ts
tests/integration/snapshot-real-git.test.ts
```

---

### Task 6: Evidence bundle and status refresh

**Files:**
- Create: `docs/evidence/2026-11-01-lane-merge.md`
- Modify: `nextsteps.md` (the line stating the lanes are separate/uncommitted), `AGENTS.md` §3 (the "55 routes" / "email provider blocked" rows are now both stale — routes count, Supabase decided)

**Interfaces:**
- Consumes: Task 5's recorded numbers.
- Produces: the gate AGENTS.md §2 requires — "the command, the result it produced, and what it does not prove".

- [ ] **Step 1: Write the evidence bundle**

Contents (facts only, each with its command): merge base `73c53eb7`, both prior heads, merged head; the conflicted files and the both-kept resolution; typecheck/lint exit codes; test totals `N pass / M fail` with every failure named and class-checked; what it does NOT prove: no E.3 watched run, no live provider probe, no browser validation of studio, CI not re-run.

- [ ] **Step 2: Correct the two stale status lines**

`nextsteps.md`: lanes unmerged → merged at <head>. `AGENTS.md` §3 table: update route count and the email-provider row (Supabase is decided + built per ADR-0010). Do not rewrite `progress.md` §6 diary entries (AGENTS.md §5.4).

- [ ] **Step 3: Commit**

```bash
git add docs/evidence/2026-11-01-lane-merge.md nextsteps.md AGENTS.md
git commit -m "docs(evidence): the lanes are one branch now, and what that run does not prove"
```

---

### Task 7: Re-probe OpenCode (bridge transport, Windows)

**Files:** none — this task produces a verdict and an evidence append, not code.

**Interfaces:**
- Consumes: Task 5's merged tree.
- Produces: a current pass/fail for the OpenCode transport, replacing the 2/2-fail data point of 2026-10-27; the go/no-go input for E.3.

- [ ] **Step 1: Check the binary is reachable**

Run: `opencode --version` (PATH). Absent = record "cannot probe here, environment lacks OpenCode" and stop — do not install anything (AGENTS.md §10 spirit: say so, don't fake green).

- [ ] **Step 2: Run the documented live tests, no fixed sleeps added**

Run: `pnpm test:opencode-bridge-live` and `pnpm test:opencode-live`
Record: pass/fail, duration, and for a fail the exact refusal line. Two attempts max; then report the blocker (AGENTS.md §5.4).

- [ ] **Step 3: Append the verdict to the evidence bundle and commit**

Append a section to `docs/evidence/2026-11-01-lane-merge.md` (same directory keeps one gate): command, result, and the boundary — "a green bridge-live test is still not a watched run; E.3 remains open".

```bash
git add docs/evidence/2026-11-01-lane-merge.md
git commit -m "docs(evidence): the OpenCode re-probe, and what it still does not prove"
```

---

## Explicitly NOT this plan

- **E.3** — a human watching a run in the editor; cannot be closed by an agent. The runbook is `docs/evidence/2026-10-28-e8.2e-surface.md`; Task 7's verdict feeds it.
- **Editor paints** (incoming-changes view contribution, notifications read in the extension) — separate follow-on plan; the data/model halves are already merged in.
- **Codex/Claude live probes** — deliberate token-spending, needs the owner's go-ahead.
- **S3b Git host** — blocked on the owner's provider choice.
- **Pushing anything** — no remote operations in this plan.

## Self-review

1. Spec coverage: assessment sequence = commit trees (T1–T4; main tree needs no commit — proven zero content diff), merge (T5), then the next ordered items (T7 re-probe; E.3/paints documented as out-of-plan with reasons). Covered.
2. Placeholders: none — every command, path, and expected output is literal; where a command must be discovered (`design/studio` scripts), the task says to read the named file first and the gate is still concrete.
3. Type consistency: route literals used for the merge gate (`notifications`, `github`) are grep-checked against both sides in Task 5 Step 3; failure-count contract matches AGENTS.md §5.1/§6.2 (54–55). Consistent.
