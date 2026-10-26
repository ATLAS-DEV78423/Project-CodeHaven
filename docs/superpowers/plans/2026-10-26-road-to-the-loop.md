# The road to the loop — the next roadmap, and how a wave is executed

> **For agentic workers:** this document sequences work; it does not contain tasks. Each lane's tasks
> live in its own plan, listed in §3. Execute a lane by handing its plan to one session, with the
> protocol in §5. Read `AGENTS.md` first: where it disagrees with this file, it wins.

**Written:** 2026-10-26, after reading `progress.md`, every handoff, ADR-0001–0009, the loop programme,
the CP5.5 plan, and the code that the next four lanes will touch.

**Supersedes** [`2026-10-26-the-loop-programme.md`](2026-10-26-the-loop-programme.md) as the sequencing
authority. That document's parallel-safety argument survives; two of its dependency claims do not
(§1.3, §1.4). Its §5 protocol is subsumed by §5 below, which is what the one lane already running
actually does.

**State lives in [`nextsteps.md`](../../../nextsteps.md).** This document carries no test counts and no
percentages — duplicating status is what rotted here twice (AGENTS.md §5.4). It carries the order, the
seams, and the rules for running more than one session against this tree.

---

## 1. What the read changed

The loop programme said CP5.5 was really four lanes and that `CP5.7` follows the channel. That was
right. Reading the code one day later says four sharper things.

### 1.1 ADR-0009's route cannot be a thin adapter over `append`

ADR-0009 decides that agent events are `activity_events` rows and that "the route that accepts them is
a thin adapter over the existing append". The second half is not implementable as written.

`CollaborationActivityService.append` parses with `coordinationEventSchema`
([collaboration-activity.ts:135](../../../apps/api/src/collaboration-activity.ts#L135)), and that schema
is a **closed discriminated union** of the coordination engine's own events
([coordination.ts:660](../../../packages/contracts/src/coordination.ts#L660)). `agent.session_started`
does not match any member, so the append refuses it as `invalid`. `durableEventSchema.type` is loose;
the *append path* is not.

There is a second, quieter problem in the same ADR. It says the session sequence is allocated by the
client, as it is for every other event. `AgentEvent` carries no sequence at all, and if the ingest
wrote numbers in the same space the engine stamps (`events.length + 1`) the engine's next event would
be refused as `not_monotonic`. The port accepts `sessionSequence: undefined` and the column is nullable
([postgres-activity.ts:180](../../../apps/api/src/adapters/postgres-activity.ts#L180)), so a null is
available — but "an event with **no** session sequence that nevertheless belongs to a session" is a
semantic the port's doc comment does not describe.

**So L3 has a Task 0: amend ADR-0009 before writing the route.** The plan written today
([`2026-10-26-e8.2-lane-event-route.md`](2026-10-26-e8.2-lane-event-route.md)) proposes the resolution:
one service, one shared guard, two validated shapes; agent events carry **no** session sequence, and
the durable order is `workspace_sequence`. That is a decision, not a detail, and it must be recorded
where the next session will find it.

### 1.2 `lanes` has no worktree column, so CP6.2 is not a repoint

Until 2026-10-26 `nextsteps.md` described this as "the lane's `worktree` field currently points at the
checkout". There is no such field. `lanes`
([0010_durable_control_plane.sql:121](../../../packages/db/migrations/0010_durable_control_plane.sql#L121))
has `id`, workspace, session, actor, provider, capabilities, `agent_status`, `coordination_state`,
timestamps — and no path. Nothing outside a doc comment in `agent-core` mentions a worktree at all.

CP6.2 is therefore a migration, a route, a bridge command, and a surface, in that order — not a field
assignment. It is still the right slice; it is just bigger than the line that describes it, and a plan
written against the document instead of the schema would have started by editing a field that is not
there.

### 1.3 L3 does not depend on L1

The programme puts the lane-event route in wave 2 because it "depends on L1's event vocabulary". The
vocabulary is already frozen: `agentEventSchema` is in `packages/contracts/src/capabilities.ts` since
CP5.1 and is exported from the package root. L3 consumes a type that exists today. What L3 actually
needs is a **free slot on `packages/contracts/src/index.ts`** — one export line — and L1's Task 4 adds
two lines to the same block.

That is a much smaller dependency than "L1 finished", and it means L3 is the lane to run beside L1
once L1's contracts task has committed.

### 1.4 The bridge command union is one surface, not two

The programme says L1 ∥ L5 share no files, and L2 ∥ L3 share no files. Both are true of the files they
name. They are false one level down:

- L2 (agent commands, `BRIDGE_PROTOCOL_VERSION` → 2) and L5 (worktree commands) **both** edit
  `packages/contracts/src/bridge.ts`, the command `switch` in `apps/local-agent-bridge/src/server.ts`
  (line 155), the client's method surface in `apps/desktop-extension/src/bridge-client/client.ts`, and
  `packages/contracts/src/index.ts`.
- L3 (a new route) and any later CP7 route both edit the single route `switch` in
  `apps/api/src/server.ts`.

Neither is a reason to serialise everything. Both are reasons to make the shared edit **one commit by
one writer**, before the lanes that need it, and to treat "adds a command" or "adds a route" as a
claimed resource rather than an incidental edit. §4 makes that mechanical.

---

## 2. The ladder from here

| Wave | Lanes | Produces | The gate that closes it |
|---|---|---|---|
| **W0** | *(done)* ADR-0008, ADR-0009 accepted | the two decisions four lanes need | both committed, no code |
| **W1** | **L1** (in flight) ∥ **L3** once the contracts slot is free | a real adapter behind the frozen contract; a durable lane-event route | an adapter emits only normalized events against a fake ACP peer; an event is appended and replays through `GET /activity` |
| **W1.5** | **bridge protocol 2** — one commit, one writer | the five `agent.*` **command shapes** and the version bump; no bridge code | the contract parses and the constant is `2` |
| **W2** | **L2** (channel) → then **L5** (worktree commands) | a real `opencode acp` child through the bridge, its events polled out; worktree create/list/remove | a real provider launches through `process.launch` and `agent.poll` returns its events; a worktree is created and removed |
| **W3** | **L4** (lane surface) | lane list, live status, **the approval display**, four distinct endings | a person starts a lane, sees the exact `executable`/`argv`/`cwd` before it runs, and can tell finished from failed from cancelled |
| **W4** | **the join — E8.2** | the previewed `renderedInstructions` reach a real agent; its events reach the log and the surface | the loop runs: person → lane → agent → events → review, with the manifest never travelling |
| **W5** | **CP5.6** ∥ **CP6.2–6.9** | two more providers with honest matrices; the Git round trip | a diff applies to a clean worktree; a same-hunk conflict preserves three sides |
| **W6** | **CP7** | memory review queue, overlap warnings, notifications (the outbox's first consumer) | an approved memory reaches a running agent, and a person can review one |
| **W7** | **CP8** | entry point, packaging, two clients, the security pass | a stranger installs it and two clients converge |

**L2 is the critical path.** L3 is parallel work on the same destination, not a shortcut: L4 needs
both, and the join needs L4.

---

## 3. The lanes, their plans, their claims

A lane is one plan, one session, one claimed path set. **A lane that has no plan does not start.**

| Lane | Plan | Status | Owns (may write) | May read, never write |
|---|---|---|---|---|
| **L1 — adapter** | [`2026-10-26-cp5.5-opencode-adapter.md`](2026-10-26-cp5.5-opencode-adapter.md) | **in flight** — Tasks 1–2 committed; the transport has uncommitted changes in the working tree | `packages/agent-opencode/**`, `packages/contracts/src/capabilities.ts` (Task 4), `packages/agent-core/src/adapter.ts` (Task 4) | the bridge, the API, the extension |
| **L3 — route** | [`2026-10-26-e8.2-lane-event-route.md`](2026-10-26-e8.2-lane-event-route.md) | **written, not started** | `packages/contracts/src/lane-events.ts` (new), `apps/api/src/collaboration-activity.ts`, `apps/api/src/server.ts` (route case), `packages/db/migrations/0014_*.sql`, `apps/api/test/*lane-event*` | everything under `packages/agent-opencode/**` |
| **L2 — channel** | `2026-10-26-cp5.5-bridge-agent-channel.md` *(to write)* | not started | `packages/contracts/src/bridge.ts`, `apps/local-agent-bridge/**`, `apps/desktop-extension/src/bridge-client/**` | the adapter package, the API |
| **L5 — worktrees** | `2026-10-26-cp6.1-worktree-lifecycle.md` *(to write)* | not started | `apps/local-agent-bridge/src/commands/worktree.ts` (new), its tests, then the same shared bridge files as L2 **after** L2 lands | the API, the extension |
| **L4 — surface** | `2026-10-26-cp5.7-lane-surface.md` *(to write)* | blocked on L2 + L3 | `apps/desktop-extension/src/**` | the bridge, the API, the adapter |
| **The join** | `2026-10-26-e8.2-the-loop.md` *(to write)* | blocked on L4 | nothing new — it wires and proves | all of the above |

**L5 is the lane to write next if a third session is free.** Its first task needs no dependency — a pure
path-and-name resolver for a worktree (where it goes, what it is called, what it refuses) touches only
new files — but §3's rule holds: no plan, no start. Its contract and dispatch task must wait for L2's
protocol bump, because that is one commit on one surface (§4.2).

---

## 4. Parallel safety, mechanically

### 4.1 The seams are four types, and they are already frozen

Lanes meet at types, not files. Freeze the type and the two sides never open the same file.

| Seam | Type | Frozen by |
|---|---|---|
| L1 → L2 | `AgentAdapter`, `AgentStartInput`, `AgentEvent` | CP5.4 / CP5.1, in `agent-core` and `contracts` |
| L1 → L3 | `AgentEvent` | `packages/contracts/src/capabilities.ts` |
| L2 → L4 | `agent.poll` result — `{ events: [{ sequence, event }], finished }` | ADR-0008 |
| L3 → L4 | the ingest body and the activity DTO | ADR-0009 + the L3 plan's Task 1 |

An implementation that wants to widen a seam has stopped doing its own task. Change the type first, in
one commit, then continue — never "just add a field" inside the lane that happens to need it.

### 4.2 Single-writer surfaces

These are edited by **one writer at a time**, and only that writer's lane may touch them during a wave.
Everything else is claim-by-file.

| Surface | Why it is shared | Rule |
|---|---|---|
| `packages/contracts/src/index.ts` | every export lands in one block | one commit per wave that adds exports; lanes rebase after it |
| `packages/contracts/src/bridge.ts` | the command union is closed and versioned | **L2 owns it**, and its version bump is its own commit before the code that uses it |
| `tsconfig.json` (root) | project references | the lane that creates a package adds its reference, in the same commit |
| `pnpm-lock.yaml` | one lockfile | same commit as the `package.json` that changed it; never a merge |
| `packages/db/migrations/` | numbers are order | next number reserved by the lane lead before the task starts (today: `0014`) |
| `apps/api/src/server.ts` | one route `switch` | one lane adds routes per wave; a second lane's routes wait |
| `apps/local-agent-bridge/src/server.ts` | one command `switch` | same rule as above, and it belongs to L2 this wave |
| `.github/workflows/`, `biome.json`, `package.json` (root) | one shape for the whole tree | lead only, never concurrent with a lane |

### 4.3 The contracts-prep commit

Before a wave in which two lanes need new wire shapes, the lead writes **one** commit that adds them,
with tests, and merges it to the lane branch. After that:

- no lane edits `packages/contracts/src/index.ts`;
- a lane that discovers a missing shape stops and asks the lead for a second prep commit;
- the prep commit is reviewed like any other, because it is the cheapest place to catch a wire mistake.

For W1 the "prep" is L1's own Task 4, which already adds two schemas. L3 therefore starts **after that
commit**, not after L1 finishes.

### 4.4 Claims and the ledger

The one lane running today already does this, and it works — adopt it rather than inventing a second
convention.

```
.superpowers/sdd/<plan-slug>/
  plan-path                  one line: the plan this lane executes
  progress.md               rulings, baseline, per-task status, deferred minors
  task-N-brief.md            what the implementer was told, verbatim
  task-N-report.md           what came back
  review-<from>..<to>.diff   the diff the reviewer read, not a description of it
```

- The **claim** is the "Owns" column of §3, written into `progress.md` before the first edit.
- A task that needs a file outside the claim **stops**. The lead either reassigns the file or
  serialises the two tasks. It does not "borrow" it.
- The **ruling** is the thing this ledger does better than a plan: when reality contradicts the plan,
  the lane records the ruling, its cost if wrong, and amends the plan in the same commit. L1's
  `OPENCODE_BIN` decision (an override is exclusive, with no fall-through) is the model.

### 4.5 Worktrees: when concurrency is real

Two sessions in one checkout are not two lanes; they are two writers on one tree with one
`node_modules`, one lockfile, and one build output. Concurrency is real only with a second worktree:

```bash
git worktree add ../codehaven-L3 -b feat/e8.2-lane-event-route main
cd ../codehaven-L3 && pnpm install --frozen-lockfile
```

The costs, stated so nobody pretends they are zero: a second install, a second `tsc --build` output,
a second terminal, and on Windows the symlink trap in AGENTS.md §6.1 applies again. The benefit is that
a broken build in one lane cannot block the other, and a reviewer can see one lane's diff without
another lane's noise.

**Default:** one writer, one checkout. A second worktree only when two lanes are actually dispatched,
and only when their claims are disjoint in §3. L1's ledger already ruled this way for a single writer;
keep the ruling.

---

## 5. How a wave executes (subagent-driven)

This is the loop the lanes run. It is `superpowers:subagent-driven-development` with this repository's
rules on top, and it is written down because two sessions running "subagent-driven" differently is how
one task gets two definitions of done.

### 5.1 Roles, and why they are separate

| Role | Who | Job | Must not |
|---|---|---|---|
| **Lane lead** | the session holding the plan | cuts briefs, owns the claim, edits shared surfaces, integrates, records rulings | write a task's implementation and review it |
| **Implementer** | a fresh subagent or session | one task, test first, one commit | touch a file outside the task's list; weaken a test |
| **Reviewer** | a fresh context, diff only | returns findings, or an explicit pass | read the implementer's report and call that a review |
| **Verifier** | a fresh context | runs the lane's gate command, records the output | paraphrase a result it did not see |

Separation is not ceremony. `progress.md` §7.4 records four defects that a careful read missed and one
command found; the reviewer's job is the read, the verifier's is the command, and neither substitutes
for the other.

### 5.2 The brief

One task per brief. It contains, in this order:

1. **Task** — one sentence, the behaviour, not the files.
2. **Files** — the exact paths to create or modify, and nothing else.
3. **Interfaces** — the types consumed and produced, copied from the plan.
4. **The failing test** — its code, and the command that must fail before the implementation and pass
   after.
5. **Constraints that apply** — the plan's global constraints, quoted only where this task can violate
   them.
6. **Review focus** — the one or two failure modes this task can introduce, stated as a question.
7. **Commit message** — the exact subject the task commits with.

If the brief cannot name the failing test, the task is not ready. That is the cheapest possible place
to discover a task that is really a design question.

### 5.3 The task loop

1. Implementer writes the test, runs it, **watches it fail for the reason the brief names**.
2. Implements. Runs the test. Runs `pnpm lint && pnpm typecheck && pnpm test`.
3. Commits — one task, one commit, conventional subject.
4. Reviewer reads `review-<from>..<to>.diff`. Findings come back as `file:line — what is wrong — why it
   matters`. A reviewer that cannot name a line did not review.
5. Fix rounds: up to **five** review rounds per task (done, one finding, fixed, re-reviewed). A task
   that needs a sixth is re-cut, not pushed.
6. **Three attempts at the same failing command, then stop** (AGENTS.md §5.4). Report the blocker with
   what was tried. A fourth attempt is guessing with extra steps.

A task is done when the test passed, the three commands are clean, the commit exists, and a reviewer
passed the diff. Not when the report says so.

### 5.4 Verification and evidence

- The **verifier** runs the gate command in a fresh shell and pastes the unedited output into the
  evidence bundle. Pipe through `tee` or redirect, but preserve the exit status — a gate that cannot
  fail is not a gate (`progress.md` §8.3's vacuous-gate failure mode).
- The bundle states **what it does not prove**. Every bundle in `docs/evidence/` does; the first one
  that does not is the one that gets believed wrongly.
- A gate that cannot run here (no display, no Unix socket, no `psql`) is reported as not run, with the
  reason. CI on `ubuntu-latest` is the arbiter for those, and "green locally" is never evidence for
  them.

### 5.5 Integrating two lanes

1. Each lane's gate passes **in its own worktree**, on its own commit range.
2. The lead rebases the later lane onto the earlier one. Conflicts are expected **only** on §4.2
   surfaces; a conflict anywhere else means a claim was violated, and the lead finds out why before
   resolving it.
3. Re-run the **merged** gate. Two lanes that each pass and fail together is the normal outcome of a
   seam that was not frozen.
4. Merge, one lane per commit range. Never squash two lanes into one commit: the log is the only record
   of which lane produced which behaviour.

### 5.6 Escalation

Stop and ask, rather than guess, when: a lane needs a shape outside its claim; a reviewer and an
implementer disagree twice on the same point; the provider contradicts its own documentation; a test
that passed starts failing for a reason nobody can name. A person resolves a design decision; an agent
resolves a task.

---

## 6. Gates, and what each one proves

| Wave | Gate command or artifact | What it does **not** prove |
|---|---|---|
| W1 — L1 | `node --test "packages/agent-opencode/test/**/*.test.ts"` + the lane's evidence bundle | a fake ACP peer proves the adapter, not OpenCode; no real process launched |
| W1 — L3 | the route test + `GET /activity` replay in the same test + the existing SSE suite | that a real agent produced the events; that a second client's lane shows them |
| W1.5 | the bridge contract test: every new payload parses, and the version constant is `2` | that any bridge implements them |
| W2 — L2 | a real `opencode acp` child launched through `ProcessRegistry`, events polled to a cursor, and a handshake that refuses a version-1 client | cancellation, disconnect recovery, approvals |
| W2 — L5 | `git worktree add/list/remove` through the bridge against a temp repository | that a lane is bound to it (CP6.2), that snapshots apply |
| W3 — L4 | the surface test through the host seam + one recorded manual run | that a person saw it — unless the run is recorded with a date and an image |
| W4 — the join | the loop evidence bundle: preview → instructions → agent → events → log → surface | scale, two clients, or that the provider behaved well |
| W7 — CP8 | the two-client run, the security pass, the install | nothing about the first three; it is the release gate |

---

## 7. Stop conditions

Re-plan; do not push through, if any of these happen.

- **A lane cannot write an event without a source excerpt.** That is the product boundary failing
  (ADR-0006), not a test failing.
- **The adapter's only path to an event is a transcript.** Drop the event type; a provider that cannot
  report progress in a normalized way reports less.
- **The bridge's interactive stdio weakens launch safety** — the closed environment allowlist, cwd
  containment, or the approval naming the command. Stop: CP5.4 is the one thing that must not regress.
- **A lane needs a second implementation of a rule that already has one** (an authorization check, a
  path normalizer, a sequence allocator). Stop and reuse, even if reuse is more work.
- **The ingest route becomes a general append.** If the route accepts anything but `agent.*` events
  attributed to the lane's own actor, the log has become forgeable and the design is wrong.
- **Two review rounds disagree on the same point.** Escalate to a person.

---

## 8. The long tail — sizing, not tasks

| Slice | Size | Depends on | The hard part |
|---|---|---|---|
| CP5.6 — Codex, Claude | M | L1's pattern | an honest matrix per provider; no structured output means coarse events only |
| CP6.2 — one worktree per lane | M | L5 | the migration, the lane binding, and a surface that can name a path |
| CP6.3–6.9 — snapshot, diff, apply, conflicts | **L** | L5, CP6.2 | three-way apply and the recovery journal; do not improvise |
| CP7 — review queue, overlap, notifications | M | L4, the outbox consumer | deriving notifications from durable events without a second queue |
| CP8 — entry point, packaging, two clients, security | M–L | all of it | composition from environment; a real install on a clean machine |

Two of these are larger than they look and both are in CP6. Budget them as the risk, not the reward.

---

## 9. The first three actions

1. **Finish L1.** Tasks 1–2 are committed; the transport has uncommitted changes in the tree, which are
   that session's to land. Tasks 3–9 remain. Task 4 (the two contract schemas) is the gate that
   unblocks L3, so it is worth doing early rather than last.
2. **Start L3 after Task 4's commit**, in a second worktree, from
   [`2026-10-26-e8.2-lane-event-route.md`](2026-10-26-e8.2-lane-event-route.md). Its Task 0 is the
   ADR-0009 amendment — **no route code before that lands**, because the current ADR describes an
   append path that refuses the events it intends to send.
3. **Write L2's plan while L1 finishes.** It is the critical path, and it is the one lane whose plan
   does not exist and whose design is already decided (ADR-0008 names the five commands, the poll
   shape, the buffer cap, and the protocol bump). A plan written from that ADR is a day's work, not a
   design.

**Do not** start L4 before L2 and L3 land. A lane surface on a fake channel is the sixth instance of
the failure this repository already has five of.

---

## 10. What this document does not decide

- **Whether `localOnly` means "runs locally" or "no repository content leaves this machine".** Open
  decision 7. L4 can render the flag; it cannot make it honest.
- **Whether an agent that never asks for approval is acceptable.** Open decision 8. OpenCode 2.0.32
  ran a shell tool without a request, so `approvals: false` is the honest row until a person decides
  otherwise.
- **Where the editor lives** (vendored or a fork). Open decision 1, and the only one that can
  invalidate work already done.
- **How CI becomes enforced.** Blocked on a plan setting, not a commit.

Those four need a person. Everything in §2 is work.
