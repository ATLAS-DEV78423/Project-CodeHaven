# The front door, driven by a real browser — first look

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`, Playwright `1.62.1` (from the local npm cache, not a repository
dependency), Chromium `1234`
**Supersedes:** the standing claim in `nextsteps.md` §3.2 and AGENTS.md §3 that **no screenshot of the UI
exists** and that "nobody has validated what it renders".

## Result

A real browser signed in through the real front door, against a real API over the embedded
PostgreSQL, and rendered eight authenticated surfaces. Every read was 2xx except one 401 on the session
probe immediately after the sign-in POST (below). The screenshots are in this directory.

| Step | Result |
|---|---|
| `node scripts/dev.mjs` | database `127.0.0.1:55432`, API `127.0.0.1:8080`, BFF `127.0.0.1:4300`, seed applied |
| `node scripts/dev.mjs --check` | **2 of 2** — `/bff/api/workspaces` `401`, `/sign-in` `200 text/html` |
| Playwright: open `/sign-in`, fill the form, click **Sign In** | left `/sign-in`, landed on `/dashboard`; `?/` resolver ran |
| eight routes via `page.goto` + `networkidle` | all rendered non-empty text; **no 4xx/5xx on any read** |
| console | **one** error in the whole journey: `401 GET /bff/auth/session`, immediately after the sign-in POST. The page still reached `/dashboard` and every later read was 2xx. The cause was not investigated |

## What the browser actually said (quoted, not summarised)

The point of quoting is that the "invented values" are **labelled as invented on screen**, which is a
claim only a rendered page can support.

- `/dashboard`: *"This section is a shape, not a read: no route reports these sessions, lanes or members,
  so the rows below are the shape those reads will fill."* — and, for the metrics row, *"…so each count
  and its sparkline below is the shape those metrics will take."*
- `/account/devices`: *"This list is a shape: no route reports the devices attached to your account, so the
  rows below are the shape that list will take — not…"*
- `/memory-queue`: *"Nothing waiting."* and *"A proposal is not shared truth until a person approves it."*
  The withheld list names `.env` and `screen.ts` — the withheld-chunk path is visible.
- `/incoming-changes`: *"ui-surface published 3 files against main. Nothing reaches main until this diff is
  read and every conflict has a resolution."* with *"1 conflict in contracts/index.ts"*, both sides shown,
  and **Apply to main disabled** with *"Disabled until the conflict above has a resolution."*
- `/session`: a lane with the **`BROWSING THE WEB` badge** next to its state, and a replay row reading
  `browser_activity · running · 2026-11-07T08:27:22.307Z` — a `browser_activity` event, read back from
  Postgres and painted by the surface. **This is the badge rendering on real data.**

## A real observation about the dev stack, not a defect claim

`scripts/dev.mjs` printed `workspace 8f9dc9bf-… lane 3dbc9479-…`. The browser resolved workspace name
`probe-1794028558923` and showed lane `7a03396f`. On a database that already holds rows from earlier live
probes for the same seeded account, the ids the script prints are not the ids the person sees. The cause
was not determined here; the facts are recorded so the dev script's promise can be checked separately.

## Screenshots

| File | What it shows |
|---|---|
| `sign-in.png` | the front door's sign-in page |
| `dashboard.png` | the workspace dashboard, with a shape-not-a-read label above every region that is not wired |
| `session-browsing-the-web.png` | the lane surface, the `BROWSING THE WEB` badge and a replayed `browser_activity` event |
| `incoming-changes-conflict.png` | a real snapshot, a real conflict on `contracts/index.ts`, resolution choices, and Apply blocked |

## Commands

| Command | Result |
|---|---|
| `node scripts/dev.mjs` | stack up; prints front door, sign-in address, workspace/session/lane ids |
| `node scripts/dev.mjs --check` | `check passed: 2 of 2` |
| `node --test` — not involved | this bundle is a browser observation, not a test |
| Playwright script (below) | 8 routes, one 401, all screenshots as listed |

The driver was a throwaway script outside the repository; its shape, so it can be re-run:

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

The credentials came from `.local/dev-credentials.txt`, which the dev script writes after the seed proves
the password by signing in. They are not reproduced here.

## What this does not prove

- **Nobody watched a run.** This is an agent driving a browser. E.3 needs a person, an editor, and an
  agent started *by the product* — none of that happened, and this bundle must never be cited as E.3.
- **No write was performed from the browser.** The conflict resolution and Apply were rendered, not
  clicked; the review-queue decision path and the incoming-changes Apply still have no live browser drive.
- **The editor is not involved.** This is `apps/web` + `apps/bff` + `apps/api`; the VS Code extension's
  contributed views were not loaded, so `231bed48`/`f028639a`'s editor-hosted e2e is still CI-under-Xvfb
  only.
- **The `BROWSING THE WEB` badge in the screenshot is a replay of an earlier live event**, not a browser
  harness observed in this session. Whether a real harness lights that badge is a separate bundle.
- No conclusion about visual correctness: a screenshot shows what rendered on one machine at one commit,
  not that it is right.
