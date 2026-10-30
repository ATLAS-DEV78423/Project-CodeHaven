# Phased execution to a first beta

**Written:** 2026-10-30 · **Baseline:** `a512f1c9` on `cp5.7-lane-manifest` (2 ahead of `main` at
`f51694cf`) · **Measured at baseline:** 1793 unit tests — 1665 pass, 51 fail, 0 cancelled, 77 skip
(Windows 11, node `v22.22.2`, no `DATABASE_URL`); `tsc` clean in both forms; biome clean over 341
files. The 51 are the documented socket/POSIX class and pass on Linux.

## Intent

`nextsteps.md` §4 orders the work by checkpoint. This plan does not replace that order — it splits
the same remaining work into phases that can be executed by agents in parallel, states the gate that
closes each phase, and names what no agent can close. Where this plan and `nextsteps.md` disagree
about what has landed, `nextsteps.md` wins and this file is wrong.

## What this plan deliberately does not do

It does not re-plan anything `nextsteps.md` §4 lists under "Done already". It does not re-open the
`localOnly` decision, the email provider, or the OpenCode approval question: those are product
decisions, and they sit in §5 of that file.

## The phases

| Phase | Scope | Gate — what "done" means | Files it owns |
|---|---|---|---|
| **A** | Close the open seams of what already landed: CP5.7's detect-before-join, the six deferred E8.2 minors | a lane for a provider this machine cannot run is refused **before** the join, and the minors are gone rather than documented | `apps/desktop-extension/src/session/`, `apps/local-agent-bridge/src/commands/worktree.ts` |
| **B** | **CP6.3–6.6** — snapshot, diff, three-way apply, conflict recovery | a diff applies; a conflict recovers from the journal with no lost work | `apps/local-agent-bridge/src/commands/git.ts`, `packages/contracts/src/git.ts` |
| **C** | **CP6.7–6.9** — the routes, the evidence bundle, the recovery tests | a snapshot crosses the wire and is readable by a second client; the recovery tests fail when the journal is removed | `apps/api/src/routes/`, `docs/evidence/` |
| **D** | **CP7** — the realtime lane stream, the memory review queue, the outbox consumer | a lane row moves because an event landed, not because a read happened | `apps/desktop-extension/src/session/` (new stream files), `apps/api/src/realtime*` |
| **E** | **CP8** — packaging, signing, update, two clients, security pass | a stranger installs it | `apps/desktop-extension/package.json`, build config |

C depends on B's contracts. D depends on A only for the extension's session directory layout. E
depends on nothing but should not start before D, because packaging a surface that cannot update
itself live wastes the packaging pass.

**A and B are not file-disjoint, and an earlier draft of this paragraph said they were.** The diff
lives in `apps/local-agent-bridge/src/commands/worktree.ts:278`, not in `commands/git.ts`, and A
touches that file too. They must therefore be sequenced, or the diff must move first and alone. The
correction is recorded in "What the first wave found" below, because a plan that states a false
parallelism claim is the same failure as a status table that claims a phase it did not run.

## Why this order and not another

**A first, because it is cheap and it is a correctness defect.** `nextsteps.md` §3.1 names it: "a lane
is joined, and a worktree provisioned, for a provider this machine may not have; the failure arrives
at launch." A worktree provisioned for a provider that cannot run is wasted work a person has to clean
up. The fix is to ask `detect()` before the join — an ordering change, not a feature.

**B before D, because B is the product and D is the polish.** The roadmap's stop condition is that
nothing moves code between people without snapshot, apply, and conflict preservation. A live-updating
row on a product that cannot move a diff is a faster view of nothing. B is also the largest single
block of remaining work and the only one with a design spec already accepted
(`docs/superpowers/specs/2026-10-20-safe-parallel-change-design.md`), so it is the cheapest to start.

**D before E, because a release that cannot stream is a release you debug from logs.** The ticket
half is done — `apps/api/src/realtime.ts` mints one and `realtime-stream.ts` rechecks membership on a
timer. The client half does not exist at all. But **a client alone cannot move a lane row**: the
stream emits `event: activity` from `activity.eventsAfter(...)` (`realtime-stream.ts:165-173`), and a
lane append does not write an activity event (ADR-0009 §1). So D is a server task and a client task,
and the server one comes first.

## Phase B in slices, because the spec forbids improvising it

The design spec's "Definition of ready" requires the owning module and interface to be named per task
before implementation. So B is sliced, and each slice is its own task with its own tests:

1. **B.1 snapshot** — commit the lane's worktree into a session ref, record `baseCommit`, `commit`,
   `tree`. `snapshotMetadataSchema` already carries every field and the state machine
   (`local → published → reviewed → applied → merged | conflicted`), so this adds a bridge command
   and a journal entry, not a new contract shape.
2. **B.2 diff** — base→snapshot as a bounded, path-keyed diff. `gitDiffPayloadSchema` and
   `gitDiffResultSchema` exist and the `git.diff` command is written but has no caller.
3. **B.3 apply** — three-way apply onto a target lane's base, refusing when the base moved.
4. **B.4 recovery** — `GitRecoveryJournal` already records `create`/`remove` stages; extend it to the
   apply stage so an interrupted apply is recoverable rather than merely reported.

## The gates, stated as commands

Each phase closes by running the repository's own protocol from the root, on this machine, and
recording what it produced — not by a status table.

```bash
node node_modules/typescript/bin/tsc --build --force
node node_modules/typescript/bin/tsc -p tsconfig.test.json
node --test "packages/*/test/**/*.test.ts" "apps/*/test/**/*.test.ts"
node node_modules/@biomejs/biome/bin/biome check --formatter-enabled=false .
```

A phase's gate additionally requires that the failing-test set is **identical to the baseline's 51**
— an equal count can hide a swap, so the `not ok` lists are diffed, not counted.

## What the first wave found

The two planning agents read code rather than this plan, and seven of their findings contradict what
the roadmap assumed. They are recorded here because each one changes what gets dispatched:

1. **`git.diff` is already wired end to end** — `packages/contracts/src/bridge.ts:46`,
   `server.ts:581`, `client.ts:441`. The gap is a caller, not a command.
2. **The diff lives in `commands/worktree.ts:278`**, so A and B collide (see above).
3. **`diff` compares the base against the working tree**, so it cannot diff a published snapshot and
   stops working once the worktree is removed. B.2 has to diff commit-to-commit.
4. **`list()` reports `baseCommit: entry.head`**, so once B.1 commits, the "base" it reports is the
   snapshot. `baseCommit` must be recorded at creation and never re-derived.
5. **`snapshotMetadataSchema` requires `authorId` and `deviceId`; the bridge protocol carries
   neither.** Either the bridge gains an identity or the snapshot is created server-side; this is a
   decision, not an implementation detail.
6. **`recoveryJournalRecordSchema` is a `strictObject` with no snapshot field**, so new fields must be
   optional or CP6.1's existing records stop parsing.
7. **`commands/git.ts` holds a second `runGit` without `GIT_TERMINAL_PROMPT: "0"`** — only
   `worktree.ts:43` sets it. Two runners, one of them able to block on a credential prompt.

And one defect this wave introduced, which must be fixed before Phase A closes:

8. **Detection now runs through the confirmed process port, so `codex`/`claude-code` open the
   approval modal for a `--version` probe before any lane exists**, and a probe a person denies is
   indistinguishable from a provider that is not installed. The fix is a port whose confirmation
   policy distinguishes a probe from a launch. It is not a reason to stop detecting first.

**What B.0 changed, once it was written.** Three more corrections, from implementing the contract
diff rather than planning it:

9. **`gitResultCodeSchema` has no `conflicted` member**, so a conflicted apply cannot be journalled
   with a code that describes it. `applyResultSchema` carries `"conflicted"` as its own result code,
   but the journal still needs one. B.4 must record `recovery_required`, or the enum gains a member —
   a decision for B.4, not a gap to paper over.
10. **The plan's task title said "three command names"; its own body listed two**, and two is right:
    `git.diff` already exists. The implementer followed the body.
11. **`packages/contracts/src/git.ts` now imports `schemas.ts`** for `snapshotMetadataSchema` — the
    first edge in that direction. It is acyclic (`schemas.ts` imports only `ids.ts`) and the build
    proves it, but a second such import is worth a second look.

Two tasks were also deliberately *not* done, and the reasons are worth keeping: **B.0.2** (the diff
gains a commit target) waits for B.2, because its only consumer is `worktree.ts:278` and changing the
schema first breaks a caller about to be rewritten. **`parsePorcelain`'s `process.cwd()` resolution**
was investigated and left alone: `git worktree list --porcelain` prints absolute paths even for a
relatively-added worktree, so the branch is unreachable, and the function carries the Windows `C:/`
normalisation that a careless edit once broke.

## What no phase can close

These stay in `nextsteps.md` §5 and must never be ticked on an agent's report:

- **E.3, the first watched run.** A person, a display, an agent started by the product, an event
  arriving on a lane row. Everything it needs is landed and proven over HTTP.
- **CP5.6's two live probes.** They need signed-in CLIs and spend tokens.
- **A real email provider.** The delivery port is a recorder; production is refused at startup rather
  than promising a code it cannot send.
- **The `localOnly` decision** and **whether an agent that never asks for approval may ship.**

## How the work is executed

Subagent-driven, one agent per slice, disjoint file sets per wave, ponytail active on every diff.
Each implementer writes its tests first, runs the four gate commands itself, and reports the counts
it saw. The controller re-runs the gate before committing: an implementer's report describes what it
intended, and this repository has already been burned once by a commit that claimed two phases
complete and did not compile.
