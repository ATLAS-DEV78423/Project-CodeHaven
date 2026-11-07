# I9 — the front door reads the API

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`, on `46964e39`
**Plan:** `docs/superpowers/plans/2026-11-07-i9-front-door-completion.md`
**Code commit:** `ce570f5b` — committed; this recording commit follows

## What this closes

I9's plan gate: the remaining browser screens either read the real routes or say what remains
local/design-only. No page paints an invented snapshot, diff, agent, activity count or repository
write.

- **Incoming Changes** reads `readSessionPage`, lists snapshots for lanes other than the caller's,
  shows real metadata, and offers only the server-side **Review** action. Apply and resolve are
  editor/bridge operations and are explained, not simulated.
- **Collaborative Workspace** reads lanes, lane events, plan steps, presence, activity and members.
  The graph and shared browser/memory/skills panels are labelled design/local-only.
- **Dashboard** reads workspace, session, lanes, activity, presence, members, repository and
  snapshots. Counts are real; historical charts are labelled unavailable. Local absolute repository
  paths are not painted.
- **Workspace creation** now calls create → select → navigate, in that order, and does not navigate
  on refusal. **Repository linking** is labelled a preview; the editor confirms it from the local
  checkout because the browser has no branch/head to send.

## Commands and results

| Command | Result |
|---|---|
| `cd design/studio && npm run typecheck` | exit 0 |
| `cd design/studio && npm test` | **221 passed, 0 failed** (21 files) |
| `node node_modules/typescript/bin/tsc --build --force` | exit 0 |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | **440 files, no diagnostics** |
| `node scripts/dev.mjs --check` with the seeded stack | **2 of 2** probes passed |
| `node scripts/smoke-api.mjs` with the seeded stack | **55 passed, 0 failed, 15 skipped** (missing fixtures) |
| `git diff --check` | clean (CRLF notices only) |

The live stack commands ran before the final UI-only privacy fix; the page/loader changes after that
are covered by the Studio gate, not by a second stack run.

## What this does not prove

- **No browser has rendered these pages against a live API.** The Studio tests stub `fetch` or render
  a pure view seam. The stack smoke proves the routes answer; it does not prove a DOM paints them.
- **No human has seen the pages.**
- **No editor-hosted e2e run on this machine.** CI under Xvfb remains the authority.
- Incoming diff/conflict bodies, apply and resolve remain local/bridge operations; this bundle does
  not prove them from the browser.
- Collaborative Workspace's shared browser/memory/skills panels remain design/local-only.
- Dashboard history (sparklines, per-hour buckets) has no route and is labelled as unavailable.
