# The front door, driven by a real browser — and the three defects the images found

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`, Playwright `1.62.1` (resolved from the local npm cache; **not** a
repository dependency), Chromium `1234`, Vite `8.3.5`
**Supersedes:** the claim in `nextsteps.md` §3.2 / AGENTS.md §3 that **no screenshot of the UI exists**, and
an earlier revision of this same bundle that reported the `/incoming-changes` page as a live snapshot with
a real conflict. **That was wrong** — it was a fixture from a stale bundle (finding 1). The images and the
quotes below are from the rebuilt, current tree.

## Result

A real browser signed in through the real front door, against the real BFF and API over the embedded
PostgreSQL, and rendered eight authenticated surfaces. Rendering them found **three defects**; two are
fixed here and one is a warning added to `scripts/dev.mjs`.

| Step | Result |
|---|---|
| `node scripts/dev.mjs` | database `127.0.0.1:55432`, API `127.0.0.1:8080`, BFF `127.0.0.1:4300`, seed applied |
| `node scripts/dev.mjs --check` | **2 of 2** — `/bff/api/workspaces` `401`, `/sign-in` `200 text/html` |
| Playwright: `/sign-in` → fill → **Sign In** | left `/sign-in`, landed on `/dashboard` |
| eight routes | all render non-empty text; **no 4xx/5xx on any authenticated read** |
| console, whole journey | one error: `401 GET /bff/auth/session` immediately after the sign-in POST. Every later read is 2xx. Cause not investigated |
| `cd design/studio && npm run typecheck && npm test` | `tsc --noEmit` exit 0; vitest **21 files, 222 tests, all pass** |

## Finding 1 — the stack served a bundle one commit behind the tree

`apps/web/dist` had been built at `12:14`; `ce570f5b` ("wire the remaining front door screens") landed at
`14:14`. `scripts/dev.mjs` starts the API and the BFF and **serves** `dist`; nothing builds it.

So the first run of this probe rendered the **old** `/incoming-changes`: a `SNAPSHOT · 299FBAAF` with
`1 conflict in contracts/index.ts`, an "Apply to main" panel and a diff viewer — every one of them a
fixture, and the fixture commit `299fbaaf` is exactly what
`design/studio/test/pages/review.test.tsx` asserts must **not** appear (`expect(html).not.toContain("299fbaaf")`).
The test was green; the served page was not the tested page. `incoming-changes-stale-build.png` is that
screenshot, kept as the evidence.

- **Fixed:** `scripts/dev.mjs` now compares the newest mtime under `design/studio/src`, `apps/web/src` and
  `apps/web/index.html` with `apps/web/dist/index.html`, and prints one warning line naming the rebuild
  command when the bundle is stale or missing. It does not rebuild behind the operator's back.
- **Verified both ways:** with a staged touch on `design/studio/src/pages/Dashboard.tsx`, the run printed
  `dev: warning: the front-door bundle is older than design/studio/src, so the pages you see are not this
  tree — rebuild with: cd apps/web && node node_modules/vite/bin/vite.js build`; after
  `node node_modules/vite/bin/vite.js build`, a second run printed **zero** warnings.

## Finding 2 — `/incoming-changes` never left "Loading incoming changes…"

On the rebuilt bundle the page sat on its loading line forever: at t+0.5 s, +2 s, +5 s and +10 s; **no
snapshot request was ever made**; no request was left pending; no page error.

The cause was one line: `IncomingChangesView` did `useState(state)`, copying the first render's
`{ status: "loading" }` into local state. The read resolves and the parent re-renders with a new prop, but
a `useState` initialiser only runs once — so the view could never show the answer.

- **Fixed** by deleting the copy, not by syncing it: the prop is the only source of rows and a
  `Map<snapshotId, SnapshotRecord>` holds the server's answer for a row this page reviewed. The bug is now
  unrepresentable rather than merely absent.
- **Verified in the browser:** the page settles on `Nothing waiting. No snapshots were returned for other
  lanes.` (`incoming-changes.png`), and no console error remains except the sign-in probe's 401.

## Finding 3 — an empty sparkline drew an invalid SVG path

The dashboard's per-hour series has no route behind it, so it is `[]`. `StatCardLine` built
`d=" L998 64 L2 64 Z"` from that — a path with no `moveto` — and the browser logged
`<path> attribute d: Expected moveto path command ('M' or 'm')` twice per render.

- **Test first:** `design/studio/test/pages/dashboard.test.tsx` gained *"draws no line at all, instead of a
  path with no moveto"*, which failed against the old markup with exactly the string the browser was
  refusing, then passed.
- **Fixed** by drawing no path when there is no series. A series is not invented to fill the gap; the
  baseline and the axis labels are the whole chart, and the card already says
  *"Per-hour event buckets are unavailable."*

## What the current build says (quoted, not summarised)

- `/dashboard`: real counts — `2 open sessions · 1 active lanes · 1 members`, `OPEN SESSIONS 2`,
  `ACTIVE LANES 1`, `INCOMING CHANGES 0`, `MEMBERS 1` — over the label
  *"This section is a shape, not a read: the metric counts are read; sparkline history has no route behind
  it."*
- `/memory-queue`: *"Nothing waiting."*, *"A proposal is not shared truth until a person approves it."*,
  and the withheld list names `.env` (1–4) and `screen.ts` (88–92).
- `/collaborative-workspace`: *"AGENT COMMUNICATION MAP — Design-only diagram; lane connections are
  illustrative."*
- `/account/devices`: *"This list is a shape: no route reports the devices attached to your account…"*
- `/settings/audit`: *"Every event recorded in probe-1794028558923, read from the workspace's activity log."*
  then *"0 events in this page — No events yet."*
- `/session`: a real lane with the **`BROWSING THE WEB` badge** and a replayed row
  `browser_activity · running · 2026-11-07T08:27:22.307Z` — a `browser_activity` event read back from
  Postgres and painted by the surface (`session-browsing-the-web.png`).

## Observations not fixed here

- `scripts/dev.mjs` printed `workspace 8f9dc9bf-… session fd7140af-… lane ff106bdf-…`; the browser resolved a
  workspace **named** `probe-1794028558923` (the name an earlier live probe gave it) and showed lane
  `7a03396f`. On a database that already holds rows for the seeded account, the printed ids are not what
  the person sees. Cause not determined.
- Copy: `1 members` (plural agreement), and the shell breadcrumb shows a raw workspace UUID where other
  pages show the name.
- `/session` and `/settings` disagree about the workspace's identity, because `/settings` is still a read
  of a mock name while `/session` is a read of the route.

## Screenshots

| File | What it shows |
|---|---|
| `sign-in.png` | the front door's sign-in page |
| `dashboard.png` | real counts, honest labels, unavailable sparklines drawn as a baseline only |
| `session-browsing-the-web.png` | the lane surface, `BROWSING THE WEB`, and a replayed `browser_activity` event |
| `incoming-changes.png` | the current page after finding 2: `Nothing waiting.` |
| `incoming-changes-stale-build.png` | **the stale bundle**: the fixture conflict the test forbids |
| `memory-queue.png` | the review queue, empty, with its withheld list |

## Commands

| Command | Result |
|---|---|
| `node scripts/dev.mjs` | stack up; now warns when `apps/web/dist` is behind the source |
| `node scripts/dev.mjs --check` | `check passed: 2 of 2` |
| `cd apps/web && node node_modules/vite/bin/vite.js build` | `✓ built in 457ms` |
| `cd design/studio && node node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| `cd design/studio && node node_modules/vitest/vitest.mjs run` | **222/222 pass** (21 files) |
| browser driver (throwaway script, outside the repo) | 8 routes, one 401, screenshots as listed |

The driver, so the run is repeatable:

```js
const { chromium } = require("<npm cache>/_npx/<hash>/node_modules/playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://127.0.0.1:4300/sign-in", { waitUntil: "networkidle" });
await page.getByLabel("Email").fill(EMAIL);
await page.getByPlaceholder("Enter your password").fill(PASSWORD);
await page.getByRole("button", { name: /sign in/i }).click();      // lands on /dashboard
for (const route of ["/dashboard", "/session", "/incoming-changes", "/memory-queue",
                     "/collaborative-workspace", "/settings/audit", "/account/devices"]) {
  await page.goto(`http://127.0.0.1:4300${route}`, { waitUntil: "networkidle" });
  await page.screenshot({ path: `${route}.png`, fullPage: true });
}
```

The credentials came from `.local/dev-credentials.txt`, which the dev script writes only after the seed has
proved the password by signing in. They are not reproduced here.

## What this does not prove

- **Nobody watched a run.** This is an agent driving a browser. E.3 needs a person, an editor, and an agent
  started *by the product* — none of that happened, and this bundle must never be cited as E.3.
- **No write was performed from the browser.** Every interaction after sign-in was a `goto`. The review
  queue's decision path and the incoming-changes Apply still have no live browser drive.
- **The editor is not involved.** This is `apps/web` + `apps/bff` + `apps/api`; no contributed VS Code view
  was loaded, so `231bed48`/`f028639a`'s editor-hosted e2e remains CI-under-Xvfb only.
- The `BROWSING THE WEB` badge is a **replay of an event recorded at 08:27**, not a harness observed in
  this session; `docs/evidence/2026-11-07-browser-activity-live.md` is the bundle that decides that.
- The 401 on `/bff/auth/session` after sign-in is recorded, not explained.
- A screenshot shows what rendered on one machine at one commit. It is not a claim that the design is right.
