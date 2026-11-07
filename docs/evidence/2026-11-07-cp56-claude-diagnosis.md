# CP5.6 — why the Claude live turn does not finish, measured

**Date:** 2026-11-07
**Branch:** `cp5.7-lane-manifest`
**Machine:** Windows 11, Node `v24.19.0`, Claude Code `2.1.238`, Codex `0.167.0`
**Supersedes the open question in** `docs/evidence/2026-11-07-cp56-live-probes.md` ("the normal stream
turn timed out"): that bundle could not say *why*. This one does.

## Result

**Claude is still not observed for a completed turn. The cause is not the adapter, the flags, or the
stream format — it is that no upstream model answers on this machine.**

| Step | Command / probe | Result |
|---|---|---|
| before | `node --test packages/agent-core/test/claude-live.ts` | **1/2**: version and stop pass; the normal run times out at 180 s with **zero** envelopes after `system/init` |
| the same raw CLI, by hand | `claude --print --output-format stream-json --verbose --permission-mode acceptEdits "…"` | reaches `system/init`, then repeats `system/api_retry` (attempt 1…10), then the process is killed at 90 s — **the CLI itself never finishes** |
| configured endpoint | `curl http://localhost:8082/v1/models` | **connection refused** — the gateway configured in `~/.claude/settings.json` was not running |
| after starting it | `~/.local/bin/fcc-server.exe`, then the same curl | **200**, model list served, `/health` 200 |
| after the gateway is up | `claude --print …` (three model names, one per route) | each **completes in seconds and reports an upstream failure**: `HTTP 503` (TOKENROUTER), `HTTP 401` (OPENCODE_ZEN), `HTTP 400 MissingSessionID` (OPENCODE_GO) |
| adapter against the same | `node --test packages/agent-core/test/claude-live.ts` | **1/2**, now in **42.5 s instead of 180 s**, and the terminal state is `failed` with a `session_error` — which is the adapter mapping `is_error: true` correctly, not a hang |

The `system/init` envelope from the CLI reports `"apiKeySource": "none"`: there is no API credential on
this machine. Claude Code is pointed at a **local gateway** (`ANTHROPIC_BASE_URL=http://localhost:8082`
plus a local token in `~/.claude/settings.json`, not echoed here), and every route that gateway exposes
currently answers with an upstream error.

So the prerequisite named in `nextsteps.md` §4.3 — "credentials/model availability in the declared
environment" — is **measured**, and the answer is: the credential is absent and the local gateway's
upstreams are failing. Nothing in this repository can change that.

## The defect this exposed, and the fix that landed

The first run produced **180 seconds of silence** — `session_started`, then nothing — because the
adapter dropped `system/api_retry` on the floor. A person watching a run cannot tell "waiting on an
upstream that keeps answering 503" from "hung", and the probe could only report a timeout.

`packages/agent-core/src/claude.ts` now maps that envelope to a `status_changed` event:

- detail `the provider is retrying (attempt 3 of 10)` when `attempt` and `max_retries` are positive
  integers and `max_retries >= attempt`;
- detail `the provider is retrying` when they are absent (the envelope's counters are optional, and no
  number is invented);
- the envelope's `error` string is **never** copied — it is upstream transcript, and
  `docs/compatibility/claude-code.md` is updated to say so.

Test first, then the change: `packages/agent-core/test/claude.test.ts` gained
`a retrying provider is a status fact, not silence`, which failed before the change (the two
`status_changed` events were absent) and passes after it. The whole file is **20/20**.

## Commands

| Command | Result |
|---|---|
| `node --test packages/agent-core/test/claude.test.ts` | **20/20 pass** |
| `node --test packages/agent-core/test/claude-live.ts` (gateway up) | **1/2**; version and stop observed, the stream turn reports `failed` in 42.5 s |
| `curl -sS -o /dev/null -w '%{http_code}' http://localhost:8082/v1/models` | `000` before the gateway starts, `200` after |
| `node node_modules/typescript/bin/tsc -p tsconfig.test.json` | exit 0 |
| `node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false packages/agent-core docs/compatibility` | exit 0 |

## What this does not prove

- **Claude is not observed.** A run that reaches `session_finished(completed)` has still never
  happened here. Do not mark any capability row for Claude's stream as observed.
- The gateway and its upstreams are a **property of this machine's Claude Code configuration**, not of
  the product. A machine with a real Anthropic credential, or a gateway whose upstream answers, is the
  environment in which this probe can pass; this bundle says nothing about whether such a machine
  exists.
- The retry mapping is proven by unit test and by live traffic that carried `api_retry` envelopes, but
  the live probe does not assert on it (the probe asserts the terminal state). The unit test is the
  proof.
- Codex's sandbox effect, exact file-change path form, and the `localOnly` meaning remain unproven.
- No human watched a run in the product, and the editor-hosted e2e did not run here.
