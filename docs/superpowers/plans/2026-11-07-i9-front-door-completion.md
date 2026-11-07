# I9 — finish the browser front door, and the road after it

**Status:** Tasks 1–4 landed, 2026-11-07; Task 5 records the gate in
`docs/evidence/2026-11-07-i9-front-door.md`.
**Branch:** `cp5.7-lane-manifest`, starting at `46964e39` (the work is uncommitted in this wave).
**Companions:** `AGENTS.md`, `progress.md` §6.55, `nextsteps.md` §4, the two roadmap documents.

## The problem

Session is wired. The remaining browser screens still paint design mocks:

- `IncomingChanges.tsx` — hardcoded snapshot, conflict sides, diff and apply state.
- `CollaborativeWorkspace.tsx` — hardcoded Alex/Sarah, tasks, files and shared resources.
- `Dashboard.tsx` — labelled shape; `/dashboard` still renders the mock.
- `Devices` and parts of onboarding — no route, or partial.

## What "wired" means here

A screen is wired when every value it paints came from a route in `apps/api` through
`/bff/api/*`, or the render says it did not. A refusal is rendered as a refusal. A local-only
fact (worktree diff, provider launch, installed skills) says it is local and is not guessed.

**Reuse, do not duplicate.** The Session loader already answers workspace, newest open session,
lanes, plan and lane events: `design/studio/src/pages/session/session-data.ts`. Every I9 screen
imports it. No second "select the session" rule.

## Tasks

### Task 1 — Incoming Changes reads snapshots

**Files:** `design/studio/src/pages/IncomingChanges.tsx`, its test, and a new
`design/studio/src/pages/incoming-changes/read.ts` if needed.

- Use `readSessionPage`; for every lane that is not the caller's own, `listSnapshots`.
- Render real snapshot metadata: source lane, commit, base, state, reviewer, apply result.
- `reviewSnapshot` and `applySnapshot` call the real routes. Apply needs a target lane: use the
  caller's own lane when one exists; otherwise disable apply and say why.
- The diff body is **local-only**: the browser cannot read a worktree. Remove the fabricated diff
  and conflict sides. Say the diff comes from the worktree/bridge.
- `resolveSnapshot` only when the row is conflicted and a real target lane exists.
- Tests: loaded rows, empty, refusal, review/apply request bodies, no fabricated diff.

### Task 2 — Collaborative Workspace reads the session

**Files:** `design/studio/src/pages/CollaborativeWorkspace.tsx`, its test, and a new
`design/studio/src/pages/collaborative-workspace/read.ts` if needed.

- Use `readSessionPage`, `readPresence`, `readActivity`, `readMembers`.
- Map real lanes into the two existing agent slots where possible; label extra/fewer lanes
  honestly. Tasks come from plan steps assigned to the lane, not invented.
- Presence is a live lease; an expired lease is not online.
- The graph/connection visuals stay, but names, providers, status and counts come from the read.
- Shared browser/memory/skills panels are local/design surfaces unless a route supplies them;
  label them as such rather than inventing counts.
- Tests: real lane/plan/presence render; empty/refusal; no Alex/Sarah fixture left unlabelled.

### Task 3 — Dashboard reads what exists

**Files:** `design/studio/src/pages/Dashboard.tsx`, its test, and a new
`design/studio/src/pages/dashboard/read.ts`.

- Use `readSessionPage`, `readActivity`, `readPresence`, `readMembers`, `readRepository`, and
  snapshots per lane.
- Feed `DashboardData` only with fields a route answers. Wire `App.tsx` to the read.
- Where no route answers a metric, drop the invented number and keep the existing
  “this section is a shape, not a read” sentence, or omit the region.
- Tests: wired render from a fixture; no shape sentence on fed regions; shape labels only where
  no read exists; bare/refusal state.

### Task 4 — Devices and onboarding honesty

**Files:** `design/studio/src/pages/account/Devices.tsx`, onboarding pages only if cheap.

- There is no device-list/revoke route. Keep the page explicitly labelled, or reduce it to a
  truthful “not available from this server” state. Do not add a fake route.
- Do not add workspace creation/linking wiring unless the route call is already available and
  the page can be tested without inventing fields.

### Task 5 — Gate and record

- `cd design/studio && npm run typecheck && npm test`.
- `node node_modules/typescript/bin/tsc --build --force`.
- `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .`.
- A live `node scripts/smoke-api.mjs` run with `node scripts/dev.mjs` when the stack is up.
- Update `progress.md`, `nextsteps.md` and the roadmap docs with the real counts.

## Gate

Studio typecheck and tests pass; root typecheck and Biome pass; every wired screen has tests for
loaded, empty and refusal states; no invented value remains behind a real read. Not closed by a
page that merely imports the API.

## What this does not prove

No browser has driven the pages against a live API. No human has watched a run. The editor-hosted
e2e needs a cached VS Code build (CI under Xvfb is the authority). Local worktree diffs, installed
skills and shared-browser state remain local/design surfaces until a bridge-backed surface exists.

## After I9

1. **E.3** — a person watches a real run (manual).
2. **Real browser-harness observation** — browser-use/Firecrawl, not just fixtures.
3. **CP5.6 live probes** — Codex/Claude.
4. **CP6.3/6.4** — a Git host adapter for push/fetch.
5. **Email provider + CP8** — packaging, signing, two clients, security.
