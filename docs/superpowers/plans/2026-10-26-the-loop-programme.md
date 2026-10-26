# The loop programme — four lanes that end with an agent running

> **For agentic workers:** this document sequences plans; it does not contain tasks. Each lane's tasks
> live in its own plan file, listed in §3. Execute a lane by handing its plan to
> `superpowers:subagent-driven-development`.

**Written:** 2026-10-26, after a full read of the tree, `progress.md`, every handoff, every ADR, every
evidence bundle and the code the next slice touches.

> **Superseded as the sequencing authority the same day** by
> [`2026-10-26-road-to-the-loop.md`](2026-10-26-road-to-the-loop.md), which keeps this document's
> parallel-safety argument, corrects two dependency claims (§1.3, §1.4 there), and restates the
> execution protocol as it is actually run. Read this file for how the lanes were argued; take the
> order from the newer one.

**State lives in [`nextsteps.md`](../../../nextsteps.md).** This document carries no counts and no
percentages — that duplication is what rotted here twice (AGENTS.md §5.4). What it carries is the
sequencing, the parallel-safety argument, and the decisions that must exist before code.

---

## 1. What the read changed

The forward roadmap (`2026-10-25-forward-roadmap.md`) assumed CP5.5 could proceed on its own, then
E8.2 would connect it. Reading the code says something sharper, and it moves the order:

**There is no channel anywhere for an agent event to travel.**

| Hop | State | Evidence |
|---|---|---|
| provider → adapter | contract exists, no implementation | `packages/agent-core/src/` holds only `adapter.ts`, `fake-provider.ts`, `index.ts` |
| adapter → bridge | **no path at all** | `bridgeCommandSchema` is a closed six-command request/response union with no push frame; `bridgeResponseSchema` has no notification variant |
| bridge → editor | same | `bridge-client/client.ts` keeps a pending-request map and has no dispatch for unsolicited frames |
| editor → API | **no route** | 49 route cases; lane routes are `GET lanes`, `POST lanes`, `POST leave`, `POST status` — nothing accepts an agent event |
| API → durable log | type is loose enough, nothing writes it | `durableEventSchema.type` accepts any dotted lowercase string; `agentEventSchema` is referenced only by contracts and its own tests |

So CP5.5 is not one slice. It is **four**, and three of them share no files:

1. the adapter package (a real provider behind the frozen contract);
2. the bridge channel (the frame, the run registry, the interactive child);
3. the lane-event route (the ADR and the durable write);
4. the lane surface (the thing a person looks at).

The old roadmap's "CP5.5 ∥ CP5.7 ∥ CP6.1–6.2" is still right about file disjointness. It is wrong
about one dependency: **CP5.7's lane surface cannot show events that no channel carries**, so it
follows lane 2, not lane 1.

---

## 2. The four lanes

| Lane | Plan | Produces | Depends on |
|---|---|---|---|
| **L1 — adapter** | `2026-10-26-cp5.5-opencode-adapter.md` | `packages/agent-opencode`, a tested `AgentAdapter` for OpenCode over ACP | nothing |
| **L2 — channel** | `2026-10-26-cp5.5-bridge-agent-channel.md` *(write next)* | `agent.*` bridge commands, a run registry in the bridge, interactive child stdio | ADR-0008, L1's exported types |
| **L3 — route** | `2026-10-26-e8.2-lane-event-route.md` *(write next)* | the durable lane-event write, an API route, replay | ADR-0009, L1's event vocabulary |
| **L4 — surface** | `2026-10-26-cp5.7-lane-surface.md` *(write next)* | lane list, live status, **the approval display**, interrupted-run surface | L2, L3 |
| **L5 — git** | `2026-10-26-cp6.1-worktree-lifecycle.md` *(write next)* | worktree create/list/remove, one per lane | nothing — fully disjoint |

L5 is CP6.1–6.2 and runs beside everything: it is local Git in the bridge plus snapshot metadata in the
API, and it touches neither the adapter, the event channel, nor the lane surface.

**Why these five can run at once.** They meet at exactly three seams, and each seam is a *type*, not a
file:

- L1 → L2: `AgentAdapter`, `AgentStartInput`, `AgentEvent` (already frozen in `agent-core`/`contracts`).
- L1 → L3: `AgentEvent` (already in `contracts`; L1 must not extend it).
- L2 → L4: the `agent.poll` result shape (L2 owns it).
- L3 → L4: the lane-event DTO (L3 owns it).

Freeze those four shapes in the ADRs before either side writes code, and no lane ever edits another's
files. That is the whole parallel-safety argument, and it is the same rule the repo's own coordination
engine enforces: disjoint resource keys, or a claim.

---

## 3. The order

| Wave | Lanes | Gate that closes it |
|---|---|---|
| **0** | ADR-0008, ADR-0009 | both accepted and committed; no code yet |
| **1** | **L1 ∥ L5** | an adapter produces normalized events against a fake ACP peer; a worktree is created and removed |
| **2** | **L2 ∥ L3** | a real `opencode acp` child runs through the bridge and its events poll out; an event is durable and replays |
| **3** | **L4** | a person starts a lane, sees it run, sees the exact executable/argv/cwd before launch, and sees four distinct endings |
| **4** | **E8.2 integration** | the previewed `renderedInstructions` reach a real agent, byte for byte, and the manifest never travels |

Wave 3 is the first time the product does the thing it exists for. Everything before it is a claim
about the loop.

**Do not** start L4 before L2 and L3 land. A lane surface built on a fake channel is the "surface claim
tested through a fake host" failure this repo already has five of.

---

## 4. Decisions that must exist before code

**ADR-0008 — the bridge carries agent runs, and events are polled with a cursor.**
The bridge is the only process allowed to launch a provider (AGENTS.md §5.3), so the adapter lives
there. Events are read with `agent.poll { runId, afterSequence }` rather than pushed, because the
bridge protocol is a closed request/response union and a push frame means rewriting the client's framing
model for a latency nobody can perceive on a local socket. The ADR records the ceiling: **polling is a
deliberate simplification; upgrade to push frames when a surface needs sub-100 ms event latency.**

**ADR-0009 — normalized agent events reach the durable log as activity events carrying a lane id.**
E8.2's open design point. Two candidates: a new `lane_events` table, or `activity_events` with the
existing nullable `laneId`. The ADR must choose one and record what it costs — a new table means a
migration and a second sequence discipline; reusing `activity_events` means the replay cursor and
ADR-0004's two sequences already apply, at the price of agent events sharing a stream with plan and
comment events.

Both ADRs are `docs/adr/`, numbered 0008 and 0009, and both follow the existing shape: decision,
alternatives rejected, consequences, what it does not decide.

**Not an ADR, but a human decision that blocks L4's approval display:** `agentCapabilitiesSchema.localOnly`
is `z.literal(true)` and cannot distinguish "the process runs locally" from "no repository content
leaves this machine". OpenCode with a hosted model satisfies the first and violates the second. L4 can
render the flag; it cannot make it honest. Recorded in `nextsteps.md` §5 — do not invent an answer.

---

## 5. How a lane is executed (subagent-driven)

Each lane runs the same loop. It is `superpowers:subagent-driven-development` applied per lane, with
the repo's own rules on top.

**Roles.**

| Role | Subagent | Job | Must not |
|---|---|---|---|
| **Lane lead** | the session you are in | owns the lane's plan, cuts task briefs, integrates, keeps the lane's resource keys | edit a file another lane claims |
| **Implementer** | `general` | one task, test first, one commit | touch a file outside its task's list; weaken a test |
| **Reviewer** | `code-reviewer` | reads the diff, not the report; returns findings or an explicit pass | accept "the tests pass" as evidence |
| **Verifier** | `general` | runs the lane's gate command and records the output | paraphrase a result it did not see |

**Per-task protocol.**

1. The lane lead writes a brief: the task's files, its Interfaces block, the exact test to write, and the
   command that must fail then pass. One task per brief.
2. Implementer: write the test, run it, **watch it fail**, implement, run it, run `pnpm lint && pnpm
   typecheck && pnpm test`, commit with a conventional message.
3. Reviewer: fresh context, diff only. Findings come back as `file:line — what is wrong — why it
   matters`. A reviewer that cannot name a line did not review.
4. Three attempts at one failure, then stop and report the blocker (AGENTS.md §5.4).

**Lane gates.** A lane is done when its gate command ran and the output is in `docs/evidence/`, with the
bundle stating **what it does not prove**. Not when the tests pass.

**Parallel safety, mechanically.**

- Before a lane starts, its lead writes its claimed paths into `.superpowers/lanes/<lane>.md`.
- A task that needs a file outside its claim stops and asks the lead; the lead either reassigns or
  serialises the two tasks.
- Shared surfaces — `packages/contracts/src/**`, `tsconfig.json`, `pnpm-lock.yaml`, `biome.json` — are
  **never** edited concurrently. They are edited by one lane, in one commit, and every other lane
  rebases before its next task.
- `docs/evidence/` and `docs/adr/` take one file per lane; no shared append.

**What not to parallelise.** Anything that edits `packages/contracts`, the root tsconfig, or the CI
workflow. Those are single-writer by construction, and a race there is how two lanes produce a tree that
compiles for neither.

---

## 6. Stop conditions

Re-plan, do not push through, if any of these happen:

- **OpenCode's ACP interface cannot do what L1 needs.** The probe (`docs/compatibility/opencode-acp.md`)
  says it can: six `session/update` kinds, `session/load` replay, model selection. If a real run
  contradicts that, declare the capability `false`, ship the coarse path, and change the plan — not the
  contract.
- **The bridge's interactive stdio cannot be made safe.** `ProcessRegistry.launch` currently pipes and
  discards stdout/stderr. Wiring it to an ACP peer must not weaken the closed environment allowlist or
  cwd containment. If it does, stop.
- **L3 cannot write an event without a source excerpt in it.** That is the product boundary failing, not
  a test failing (ADR-0006, `docs/architecture/product-boundary.md`).
- **A lane's reviewer and implementer disagree twice on the same point.** Escalate to the person; a third
  round is two agents guessing.

---

## 7. The first three things to do

1. **Write ADR-0008 and ADR-0009.** They are decisions, they unblock four lanes, and no code can be
   designed twice if they land first.
2. **Start L1 and L5 in parallel.** L1's plan is written
   (`2026-10-26-cp5.5-opencode-adapter.md`); L5's is the next document to write. Neither touches
   `packages/contracts`, so they cannot collide.
3. **Verify the baseline before either lane's first edit** — `pnpm install --frozen-lockfile`, then
   `pnpm typecheck && pnpm lint && pnpm test`, and compare against `nextsteps.md` §6. A difference is
   the first finding, not a reason to proceed.
