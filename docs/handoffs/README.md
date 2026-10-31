# Handoffs — newest first

A handoff is a **snapshot of one session**. It is never the authority, and it does not override
anything: the record is [`progress.md`](../../progress.md), the state is [`nextsteps.md`](../../nextsteps.md),
and the rules are [`AGENTS.md`](../../AGENTS.md). Read a handoff to learn *how* a decision was reached,
not to learn what is true today.

**If you are starting work now, read the current one and stop.**

## Current

| File | What it is | Use it for |
|---|---|---|
| **[2026-10-31-ui-lane.md](2026-10-31-ui-lane.md)** | The ownership contract for two sessions working at once: which files the UI lane owns, the one seam (`ShellHost.setIncomingChanges`), and the work that needs no backend | **Read first if you are in `../Project-CodeHaven-ui`.** It is a contract, not a status snapshot; the state is still `nextsteps.md`. |
| **[2026-10-28-e8.2-midpoint.md](2026-10-28-e8.2-midpoint.md)** | E8.2 at ten of nineteen tasks: the ten commits, the fourteen rulings behind them, what the wave could not verify, and the order of the remaining tasks | **Paste its §6 prompt block into a fresh agent session at the repository root.** It carries the read order, the environment traps, the baseline to reproduce, and the three things to do before any code. |

## Superseded — history, not state

| Date | File | What it covered | Why it is not current |
|---|---|---|---|
| 2026-10-26 | [2026-10-26-pick-up-here.md](2026-10-26-pick-up-here.md) | The first prompt for a new session, plus the baseline it should reproduce | Its baseline is `cc59006c` and its counts are the pre-E8.2 ones. E8.2's first wave (ten commits, `c6f5764c`) replaced both; its prompt is still a good template, its numbers are not. |
| 2026-10-23 | [2026-10-23-unified-status-and-plan.md](2026-10-23-unified-status-and-plan.md) | Status and next course of action; declares itself the single source of truth | Superseded by `nextsteps.md`. CP4, CP5.1–CP5.4 and two green CI runs landed after it; its counts and checkpoint states are stale. |
| 2026-10-23 | [2026-10-23-built-state.md](2026-10-23-built-state.md) | What exists, measured by reading the tree rather than by reading a document | A measurement of that day. `nextsteps.md` §2 is the current equivalent. |
| 2026-10-22 | [2026-10-22-repository-gap-audit.md](2026-10-22-repository-gap-audit.md) | A read-only sweep for incomplete, stubbed or missing work | Most of what it found has since been built; the remainder is tracked in `nextsteps.md` §3. |
| 2026-10-21 | [2026-10-21-safe-parallel-change-task-2-handoff.md](2026-10-21-safe-parallel-change-task-2-handoff.md) | The Safe Parallel Change slice, task 2 | That slice is complete and committed. |
| 2026-10-20 | [2026-10-20-cp1-session-handoff.md](2026-10-20-cp1-session-handoff.md) | CP1 state, rulings, open decisions, environment gotchas | CP1 is done; the environment gotchas were re-verified and rewritten for 2026-10-26 in `AGENTS.md` §6. |

## Writing the next one

A handoff earns its place only if it says something the record cannot. Keep it to: what this session
decided and why, what it could not verify, and what the next person should do first. **Do not copy
status numbers into it** — link `nextsteps.md` instead. Duplicated status is what rotted here twice.

Then add it to the table above and mark the previous entry superseded.
