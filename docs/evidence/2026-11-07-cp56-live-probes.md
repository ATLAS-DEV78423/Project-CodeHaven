# CP5.6 — the live provider probes

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Code:** the adapter compatibility fixes in this commit; Claude/Codex compatibility docs updated
**Machine:** Windows 11, Node `v24.19.0`

## Result

| Provider | Probe | Result | State |
|---|---|---|---|
| Codex `0.167.0` | `node --test packages/agent-core/test/codex-live.ts` | **3/3 pass** | **observed** — version, one live turn, resume, stop |
| Claude Code `2.1.238` | `node --test packages/agent-core/test/claude-live.ts` | **1/2 pass** | **not observed** — version and stop pass; the normal run timed out |
| OpenCode `2.2.6` | prior adapter/bridge probes | 2/2 and 1/1 (2026-11-01/04) | observed on the adapter and bridge paths |

## Two real compatibility defects found by probing

1. **Claude Code 2.1.238 rejects `--permission-prompts`** with `error: unknown option`. The adapter
   was sending it and the live probe failed. The adapter no longer sends it; `--permission-mode
   acceptEdits` remains. After the fix the version and stop paths pass, but the normal turn still
   times out — so the rows that depend on a real stream remain unobserved.
2. **Codex's npm install hides the real binary from the resolver.** On Windows the npm shim is
   `codex.cmd`, while the real executable lives in
   `node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe`.
   The resolver now falls back to the platform-package executable after the normal `PATH` lookup, so
   the probe passes **without** `CODEHAVEN_CODEX_EXECUTABLE`, and the product can find it without a
   shell.

## Commands

| Command | Result |
|---|---|
| Codex live probe, no override | **3/3 pass** |
| Claude live probe | **1/2 pass**; version/stop observed, normal turn timed out |
| `node --test packages/agent-core/test/claude.test.ts packages/agent-core/test/codex.test.ts` | **37/37 pass** |
| `tsc --build --force` / `tsc -p tsconfig.test.json` | exit 0 |
| Biome | 440 files, clean |

## What this does not prove

- **Claude is not observed for a completed turn.** The timeout is a real remaining prerequisite, not
  a skip; no capability row may claim Claude's stream as observed.
- Codex's sandbox effect, exact file-change path form, and the `localOnly` meaning remain unproven.
- These probes use a small real model call; they are deliberate and not part of the default suite.
- No human watched a run in the product, and the editor-hosted e2e did not run here.
