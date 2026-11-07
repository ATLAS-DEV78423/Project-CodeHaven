# I8 — the front door reads the API

**Status:** in flight, 2026-11-07.
**Branch:** `cp5.7-lane-manifest`.

## The problem

`design/studio` is served by `apps/bff` and is the only browser surface. Eleven of its
pages paint invented values. Some already have a wired seam (`Dashboard`'s `data` prop,
`MemoryQueue`'s list) and are rendered with the mock through a named, labelled prop;
others hardcode arrays at the top of the file.

`apps/web` aliases `@studio` from `design/studio/src`, so wiring the studio wires the
browser bundle too. There is no second front end.

## What "wired" means here

A page is wired when every value it paints came from a route in `apps/api` (through
`/bff/api/*`), or the page says in the render that it did not — no third possibility.
A refusal is rendered as a refusal; it is never replaced by a plausible number.

The design does not change: same layout, same components, same copy where it is true.
Where a route has no field for something the design shows (a member count on a
workspace row, a diff hunk in the browser), the page either reads it from a route that
has it or drops the invented value and says why.

## Constraints

- `design/studio` is outside the pnpm workspace, outside root Biome and outside
  `tsconfig.test.json`. Its gate is its own command and is mandatory:
  `cd design/studio && npm run typecheck && npm test`.
- The studio cannot import `@codehaven/contracts`; wire types are copies, asserted on
  the wire by `test/lib/api.test.ts`.
- No test weakened to make a page pass, no skipped test, no invented value behind a real one.
- One task, one commit. `node --test` stays the root runner; the studio keeps vitest.

## Tasks

| # | Task | Files | Test |
|---|---|---|---|
| 1 | The API client: every read/write the pages need, typed from the routes | `src/lib/api.ts`, `test/lib/api.test.ts` | stub-fetch: path, method, body, and the parsed answer for each new call |
| 2 | Workspaces picker, repository settings, invitations, audit | `src/pages/Workspaces.tsx`, `src/pages/settings/{Invitations,Audit,SettingsRepository,Settings}.tsx`, `src/pages/account/Devices.tsx` | each page renders the answer, an empty state, and a refusal |
| 3 | Dashboard | `src/pages/Dashboard.tsx`, `src/pages/dashboard/*`, `src/App.tsx` | the read is handed in; no "shape, not a read" sentence on a read |
| 4 | Session | `src/pages/Session.tsx` | lanes, events, plan steps render from the read |
| 5 | Incoming changes | `src/pages/IncomingChanges.tsx` | snapshot metadata + review/apply/resolve; the diff body says it comes from the worktree |
| 6 | Collaborative workspace and the review queue's remaining panels | `src/pages/CollaborativeWorkspace.tsx`, `src/pages/MemoryQueue.tsx` | plan steps and presence; approved/withheld segments from the same read |

Task 1 lands first; 2–6 use its functions and touch disjoint files.

## The gate

```bash
cd design/studio && npm run typecheck && npm test
node node_modules/typescript/bin/tsc --build --force
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false design/studio/src
```

Plus one live run of `node scripts/smoke-api.mjs` against `node scripts/dev.mjs`, which
proves every route in `apps/api` answers on this machine.

## What this does not prove

- That a person has clicked the pages. No browser has driven them; the tests assert
  the string a server would send, not what a DOM does with it.
- That the seed's data is interesting: it has one session, one lane and no snapshots,
  so wired pages render honest empty states.
