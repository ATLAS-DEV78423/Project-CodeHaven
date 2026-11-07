# browser_activity, observed: a real harness driven by a real provider

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`
**Code under test:** `packages/agent-core/src/browser-activity.ts`, `src/codex.ts` (unchanged — this bundle
adds a probe, not behaviour)

## Result

**The badge is observed.** A real Codex `0.167.0` turn, given a real Playwright MCP server
(`@playwright/mcp` `0.0.84`, server `Playwright 1.65.0-alpha-2026-10-30`) as its only tool surface, opened
a page and read its snapshot. The adapter emitted `browser_activity` **started → finished** once per tool
call, and the run completed.

| Probe | Command | Result |
|---|---|---|
| browser-activity live | `node --test packages/agent-core/test/browser-live.ts` | **1/1 pass**, 21.7 s |

The observed stream, printed by the probe (types and transitions only — never an event's text):

```
session_started -> status_changed -> status_changed
  -> browser_activity(started) -> browser_activity(finished)
  -> browser_activity(started) -> browser_activity(finished)
  -> progress_summary -> session_finished
```

Two pairs, because the prompt asks for two harness calls (`browser_navigate`, then `browser_snapshot`).
The probe asserts the *shape*: at least one pair, every start matched by a finish, and the badge alternates
rather than doubling up — which is what the tracker's one-badge-at-a-time rule means.

## What made this possible, and what it took

- `@playwright/mcp` is a **harness**, not a dependency of this repository (AGENTS.md §5.2). The probe
  resolves its `cli.js` from `CODEHAVEN_PLAYWRIGHT_MCP_CLI` or from the local npm `_npx` cache that
  `npx --yes @playwright/mcp@0.0.84` fills, and runs it as `node cli.js --headless --isolated` — never
  through `npx`, because a Windows `.cmd` shim cannot be spawned without a shell.
- The server is declared the way the product declares one: `mcpServers: [{ name: "playwright",
  command: <node>, args: [...] }]`, which the Codex adapter turns into
  `-c mcp_servers.playwright.command=…` / `…args=…`. The launch's environment is the same declared
  allowlist the adapter always passes — nothing merged in from the parent.
- The page is a `data:` URL with a marker title. The probe asserts the marker **never appears** in the
  normalized events: page content is transcript, and an event carrying it would be moving page content off
  the machine.

## Commands

| Command | Result |
|---|---|
| `node --test packages/agent-core/test/browser-live.ts` | **1/1 pass** in 21.7 s (first run 61.3 s; the model's tool pace varies) |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false packages/agent-core package.json` | 26 files, clean |

The default suite does not run it: the root `test` script globs `**/*.test.ts`, and this file is
`browser-live.ts`. `pnpm test:browser-live` is the deliberate, token-spending entry point.

## What this does not prove

- **It is one harness, through one provider.** Firecrawl, browser-use and the other names the classifier
  matches were not exercised; `docs/../browser-activity.ts`'s patterns for them remain covered by unit
  tests only.
- **It proves the event, not the surface.** The screenshot in
  `docs/evidence/2026-11-07-first-front-door-render/` shows the badge painting a *replayed* event row; no
  product surface was watched while this run happened.
- **No `localOnly` conclusion.** The harness runs locally; the model is hosted. That contradiction is
  unchanged and still a design decision (AGENTS.md §9).
- The probe needs a signed-in Codex on the machine and a Playwright browser in the cache. A missing
  prerequisite **fails** the probe with a message naming it — it is never skipped.
