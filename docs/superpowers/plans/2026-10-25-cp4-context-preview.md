# Plan — the context preview

**Date:** 2026-10-25
**Status:** in progress — P1 done 2026-10-25 (§ below); P2–P4 open.
**Prior work:** CP4 (local index, waves F1–F5), the identity wave E1–E4 (the editor holds a credential
and reads a session). CP4's gate is the last open thing in the ladder, and all three of its gaps
needed an authenticated client.

## Why this increment, and why now

CP4's gate is not closed, and the reason is not code. From §6.31 and §9:

- **the preview has no screen** — `buildContextPreview` produces the entries, the hits, the excerpts
  and the byte counts, and nothing shows them to a person;
- **nothing in production calls the index** — `localContextHits`, `attachLocalContext` and the
  agent-start route are proven by tests and reached by nobody;
- **the agent is deliberately given paths, not excerpts** — that one is ADR-0006 and stays.

All three needed a client that can authenticate. E4 delivered it on 2026-10-24: the editor signs in,
reads the session another client created, and paints it. The preview is the next thing that client
should do, and it is the first screen in this repository that would show a person what their agent is
about to be given.

## What this is not

- **Not the agent.** CP5 is the adapters that deliver context. This increment shows a person the
  context; it starts nothing, prompts nothing, and writes no lane.
- **Not a change to the prompt rule.** ADR-0006 stands: the prompt carries memory, the manifest
  carries paths, the preview carries excerpts. The excerpt is shown here and nowhere else, and the
  preview never leaves the machine — the same structural half of "Mission Control exposes no private
  content" that the wire adapter enforces on the server's side.
- **Not a new wire contract.** `POST /v1/workspaces/:id/memory/agent-start` exists and is tested
  (`memory-agent-start-live.test.ts`, two servers over one database). This increment is a client for
  it and a screen for what comes back.
- **Not the review queue.** T9 (memory review UI) is a different surface with different rules; the
  preview shows what would be offered, it does not approve anything.

## Tasks

| Task | Title | Size | Depends |
|---|---|---|---|
| P1 | `session/context-preview.ts` — the presentation model: a `ContextPreview` becomes rows, sections and byte counts, with the offered/withheld split and the removal marks — **done**, 7 tests | S | — |
| P2 | the screen — `ShellHost.setContextPreview`, a tree provider, the view in `package.json`, painted at activation and on open — **done**, 2 shell tests + the manifest pin | M | P1 |
| P3 | the flow — `api-client.agentStart`, the index wired into the extension (`openIndexStore` → `reindex` → `localContextHits`), `attachLocalContext`, `buildContextPreview`, driven by a prompt the person enters | L | P2, E4 |
| P4 | exclusions — a person removes a hit or a memory from the preview; the removal persists and reaches `attachLocalContext` | M | P3 |

## The decisions this increment has to make

**1. Where the screen lives.** A third view in the activity bar, beside Collaboration and Mission
Control — not rows inside either. `host.ts` already argues this for Mission Control ("merging them
would make the shell's own state scroll away behind a plan"), and the same argument holds: the
preview's rows are excerpts, which are longer than any shell state row.

**2. What the index is searched with.** The **user's prompt**, entered by the person — `localContextHits`
searches with `userPrompt` and the record is explicit that it is searched with the prompt, not with a
summary. The session goal is a summary. So the preview screen asks for the prompt the person is about
to give, through the host's own input box; a webview composer is CP7. **Stop condition:** if the
agent-start route cannot be consumed without a lane the editor does not have, stop — that is a
contract decision, not a client detail.

**3. What the preview shows when the memory half is empty.** The server's package can arrive with no
approved memory and a full local index, or the reverse. Both halves are shown, each with its own byte
count, because the two budgets are separate (`approxBytes` vs `indexApproxBytes`) and a screen that
summed them would hide which half is full.

**4. A removal is a mark, not a deletion.** `applyPreviewRemovals` already decides this: the row stays
and is marked, so a person can see what they took out and put it back. P4 persists the removed ids and
feeds them to `attachLocalContext`; it does not invent a second exclusion mechanism.

**5. Where the removed ids live.** Not the keychain (that is the credential) and not a settings file
that syncs — the natural home is the extension's workspace state or `globalState`, behind the host
seam like the keychain. **Open:** which one is a decision for P4, recorded there rather than guessed
here.

## What P1 landed

`session/context-preview.ts` — the pure model, tested without an editor, and its fixtures are built
by the real `buildContextPreview` rather than hand-typed: this repository has already paid for a
fixture typed by the same hand that wrote the type. It follows the division `mission-control.ts`
established: the model is about meaning (which row, which bytes, what was taken out), and a host
adapter paints it. A `ContextPreview` becomes sections — memory, local index, left out by the
server — with per-row bytes, the removal marks preserved rather than flattened, and the two byte
totals kept apart. The excerpt is carried as its own row's tooltip and never concatenated: a test
asserts no string in the presentation carries two excerpts, which is the client's structural half of
ADR-0006 — the preview carries source text, one inspectable row at a time, and no caller can paint
or log it as one blob.

The extension gained `@codehaven/context-core` as a dependency for the model's input type (the
lockfile was stale — it was missing the `apps/api`, `packages/db`, `packages/index-core` and
`tests/integration` importers — and `pnpm install --lockfile-only` reconciled it; CI's
`--frozen-lockfile` would have failed on the committed state).

## Gate

Driven through the shell with a fake host and a real `ContextPreview`:

1. the memory section names each entry's scope, kind and status, and its byte count;
2. the index section names each hit's path, line range, reason and byte count, and the excerpt is
   reachable from the row;
3. a removed entry stays visible and marked, and the byte totals drop by exactly what was removed;
4. the excluded list is shown as its own section, because "the server left this out" is a different
   sentence from "you took this out";
5. an empty preview explains itself rather than painting nothing.

## Stop conditions

- If the agent-start route's `freshness` input cannot be computed on the client without a second
  server round-trip per anchor, stop and record it — freshness resolution is memory-fabric work with
  its own tests, and duplicating it in the extension would be a second implementation.
- If the extension cannot open an index for the workspace folder without a new workspace dependency,
  stop: `index-core` is `node:sqlite` and the bundle is esbuild, and a surprise there is a build
  change, not a detail.
