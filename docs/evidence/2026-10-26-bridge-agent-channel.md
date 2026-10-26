# CP5.5 — the bridge agent channel and the OpenCode adapter: evidence bundle

**Date:** 2026-10-26
**Checkpoint:** CP5.5 — lanes **L1** (the OpenCode adapter) and **L2** (the bridge agent channel)
**Authority:** `docs/superpowers/plans/2026-10-26-cp5.5-opencode-adapter.md`,
`docs/superpowers/plans/2026-10-26-cp5.5-bridge-agent-channel.md`,
`docs/adr/ADR-0008-the-bridge-carries-agent-runs.md`,
`docs/compatibility/opencode-acp.md`
**Decision:** the bridge serves five `agent.*` commands over its closed protocol and hosts one real
provider behind them; the adapter drives ACP end to end against a scripted peer. **No real provider
has run a real turn.**

## What this document is

One row per obligation: what was owed, the test that carries it, and the result that test produced.
Every number below is the output of a command run on this machine on the date above. Where a claim
rests on a scripted peer rather than a live provider, it says so in the row.

## The environment these ran in

| | |
|---|---|
| Machine | Windows 11 development machine |
| Node | `node --test` (the only test runner this repo uses) |
| Provider binary | **none on this machine** — `OPENCODE_BIN` is unset |
| Database | not used by any command below |

## The commands, and their results

```
pnpm install --frozen-lockfile   # up to date after the workspace dependency was added
pnpm typecheck                   # clean
pnpm lint                        # 304 files, clean (Biome, formatter disabled)
pnpm test                        # 1643 — 1578 pass / 0 fail / 65 skipped
pnpm test:integration            # 60 — 60 pass / 0 fail
pnpm build                       # clean
```

**A discrepancy with the documented baseline, recorded rather than explained away.** `nextsteps.md`
and AGENTS.md §6.2 say the bridge suites fail on Windows because they bind a Unix socket and assert
POSIX modes. On this machine they ran: the bridge server suite is 33 tests (32 pass, 1 skip — the
`chown` case that needs root), and the extension's bridge client is 15 pass. The 65th skip is this
bundle's own conditional test (below). Everything else in the baseline is unchanged. The likely cause
is the Windows build's `AF_UNIX` support with a socket path short enough to bind, but that is an
inference, not a measurement, and CI on `ubuntu-latest` remains the authority.

## 1. What the bridge owes, and what proved it

| Obligation | Carried by | Result |
|---|---|---|
| Five commands exist and are described by the contract | `packages/contracts/test/bridge.test.ts` | pass |
| A v1 client is refused at the handshake, not at its first agent call | `apps/local-agent-bridge/test/server.test.ts`; `apps/desktop-extension/test/bridge-client/client.test.ts` | pass |
| `agent.start` cannot name a `cwd` or an environment | `server.test.ts` (a payload carrying `cwd` is refused) | pass |
| A workspace that is not approved is refused before a launch | `server.test.ts` | pass |
| Polling with a cursor returns later events and nothing twice | `server.test.ts` | pass |
| `agent.detect` says "not installed" as an answer, not an error | `server.test.ts`; `client.test.ts` | pass |
| `agent.stop` answers with the **bridge's** run id | `server.test.ts` | pass — this caught a real defect: the first version returned the adapter's id |
| A run the bridge never had is `not_found`, distinct from a finished run | `server.test.ts` | pass |
| The client validates every agent answer against the contract | `client.test.ts` | pass |
| The client reads the session file before it opens a socket | `client.test.ts` (socket path poisoned in the same patch) | pass |

## 2. What the adapter owes, and what proved it

All of these drive `packages/agent-opencode/test/fake-peer.ts`, a scripted ACP peer that answers what
`docs/compatibility/opencode-acp.md` recorded a real OpenCode 2.0.32 answering.

| Obligation | Carried by | Result |
|---|---|---|
| Requests are correlated by id, out of order, over a split stream | `acp-transport.test.ts` | pass |
| A peer's request is never mistaken for a response | `acp-transport.test.ts` | pass |
| A frame that will not parse is dropped without being echoed | `acp-transport.test.ts` | pass |
| `tool_call` reports its title and never its `rawInput` | `acp-events.test.ts` | pass |
| `agent_thought_chunk` — the model's reasoning — maps to nothing | `acp-events.test.ts` | pass |
| Absolute paths become repository-relative only under a known root | `acp-events.test.ts` | pass |
| The manifest claims only what the probe established | `adapter-manifest.test.ts` | pass |
| A start emits `session_started` then the mapped stream, in order | `adapter-start.test.ts` | pass |
| Oversized instructions are refused before anything is launched | `adapter-start.test.ts` | pass |
| A permission request the manifest denies is answered, not left hanging | `adapter-start.test.ts` | pass |
| A text message becomes another `session/prompt` | `adapter-send-resume.test.ts` | pass |
| An approval is refused because the manifest denies it | `adapter-send-resume.test.ts` | pass |
| A resume goes through `session/load` and keeps the run id | `adapter-send-resume.test.ts` | pass |
| A stop asks the provider to cancel and reports `graceful: true` | `adapter-stop.test.ts` | pass |
| A provider that ignores the cancel is killed after 2,000 ms | `adapter-stop.test.ts` | pass — the case takes 2.0 s, which is the deadline |
| A crash ends the stream with `session_error` and **no** `session_finished` | `adapter-crash.test.ts` | pass |
| An error detail is a fixed sentence, never provider output | `adapter-crash.test.ts` | pass |
| The bridge hosts the adapter and detects through a real socket | `apps/local-agent-bridge/test/agent-opencode.test.ts` | **skipped** — `OPENCODE_BIN` is not set |

## 3. What this does not prove

- **No real provider has run a real turn.** Every adapter test uses the scripted peer, and the one
  test that touches the real binary is skipped because this machine has none. The channel is proved;
  the provider is not. Running a turn needs a model configuration this checkout does not have, and
  would spend a provider account's credits.
- **Cancellation is proved against the peer, not against OpenCode.** The adapter asks with
  `session/cancel` and honours the answer, and kills a provider that ignores it. Whether OpenCode
  2.0.32 cancels is still unproven — `docs/compatibility/opencode-acp.md` says so, and this bundle
  does not change that.
- **Approvals stay `false`.** The probe saw a `shell` tool run with no permission request, so nothing
  may be offered. A permission request that arrives anyway is refused immediately.
- **Disconnect recovery is not delivered.** A run survives an *editor* reconnecting to the bridge, but
  not a bridge restart, and nothing re-attaches a run to a new client connection.
- **Polling has a 500 ms floor** by ADR-0008. A surface needing sub-100 ms must reopen that ADR.
- **The run's queue is consumed, not indexed.** One reader per run is the bridge's model; a second
  reader would split the stream. Nothing re-reads a run today, so this is a constraint, not a defect
  observed in a test.
- **`localOnly: true` is the manifest's weakest claim**, for the reason recorded in
  `docs/compatibility/opencode-acp.md` §6: the process is local, the model is not.
- **A run through `agent.poll` is not the loop.** The surface is L4 and the join is E8.2; nothing here
  puts an agent in front of a person.
