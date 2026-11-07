# I11 — the incoming-changes verbs review and apply

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Code commit:** `1e9dc3c8`
**Plan:** `docs/superpowers/plans/2026-11-07-i11-review-apply-verbs.md`

## What this closes

The incoming-changes view named `codehaven.reviewSnapshot` and `codehaven.applySnapshot`, and rows
carried those verbs, but neither command was contributed, registered or attached. A person could see
Review and Apply and run neither.

I11:

- adds `laneId`, `baseCommit`, `commit` to a row;
- contributes and registers both commands;
- attaches the matching command to a row that offers it, with the row as its argument;
- reviews through the real review route, then refreshes the view;
- applies through the bridge's three-way merge, then records the result through the real apply route;
- reports a conflict as a warning with its count, and a bridge/API refusal as a fixed sentence.

## Commands and results

| Command | Result |
|---|---|
| `node --test "apps/desktop-extension/test/**/*.test.ts"` | **490 tests — 489 pass, 0 fail, 1 skip** |
| `node node_modules/typescript/bin/tsc --build --force` | exit 0 |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .` | **440 files, no diagnostics** |
| `git diff --check` | clean (CRLF notices only) |

## What this does not prove

- **No editor has loaded the view on this machine.** The editor-hosted e2e needs a cached VS Code
  build; CI under Xvfb remains the authority.
- **No human has run a review or an apply.** The handlers are exercised through the fake host, bridge
  and API seams.
- The bridge merge itself is covered by the existing apply/transport suites, but the full conjunction
  of tree command → handler → bridge merge → API record → repaint is not one editor run.
- The apply handler uses the same first-lane convention as the incoming read; choosing a person's seat
  explicitly is still not a surface.
