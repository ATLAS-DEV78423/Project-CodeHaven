# The forward roadmap — from a preview to a product

**Status:** 2026-10-29 — re-stated after E8.2 finished and CP5.6 landed. The text below is the plan as
written on 2026-10-25; where a slice has since closed, a **State** line records it and points at
`progress.md` §6.40 rather than rewriting the argument that chose it.
**Authorities:** the CP ladder in `references and planning/complete-application-roadmap.md`,
`progress.md` §1.1 (what is actually proven), ADR-0006 (what an agent is told), ADR-0007 (where the
checkout observer lives)
**Premise:** the pieces are mostly built; the loop has never run. This document is the plan for
making it run, in the order that closes the largest unproven gap first.

**Premise, 2026-10-29:** the loop's code is complete — the launch, the durable producer and the
surface all landed — and the loop has still never run **with a person watching**. E.3 is that step
and it is manual.

## 1. Where the ladder stands

| Checkpoint | State | The one thing that would make it real |
|---|---|---|
| CP0 — boundary, spikes, repo setup | in progress | signed acceptance; the two spikes; the prototype |
| CP1 — skeleton, extension shell | in progress | CP1.5's editor tests run in CI under xvfb and pass; what remains is a human having seen the surface |
| CP2 — identity, workspaces, roles | gate satisfied 2026-10-24 | CI never ran; `psql` absent here |
| CP3 — sessions, plan, activity, comments, presence | gate satisfied 2026-10-24 | the second desktop client |
| CP4 — index, context assembly | code-complete 2026-10-25 | a display, and an agent to give it to |
| CP5 — agent adapters | **CP5.1–CP5.6 done as of 2026-10-29**; CP5.7–5.8 not started | a live probe for Codex or Claude, and a lane that selects a provider instead of being hard-wired to OpenCode |
| CP6 — Git worktrees, snapshots, apply | **CP6.1–6.2 done** (the lane launches through the worktree it provisioned); CP6.3+ not started | a snapshot of something that actually ran |
| CP7 — collaboration UX, memory loop, notifications | fabric done, surface not | the outbox consumer, and a realtime lane stream for the extension |
| CP8 — hardening, packaging, beta | not started | — |

The honest summary is in `progress.md` §1.1: **~50% by scope, 0% demonstrated end to end.** The next
four slices are chosen to move the second number, not the first.

## 2. The next slice — CP5.4, secure launch

**Why now.** The adapter contract exists and nothing launches a real process through it. Until a
launch is safe, a provider cannot be trusted with a lane.

**Scope.** Discovery (`detect` runs the provider's version command and reports what it found), the
**environment allowlist** (a launch passes only the variables the adapter declares — `PATH`, the
provider's own config, the workspace), **cwd containment** (already in `process.launch`), the
**approval display** (the bridge's `approval` field becomes a real pre-launch surface: executable,
argv, cwd — shown before the process starts), and **termination semantics** (SIGTERM, a deadline,
then kill — the bridge already has the deadline and a test for a child that ignores SIGTERM).

**Not in this slice.** Worktree creation (CP6.2): the lane's worktree field exists and points at the
checkout until CP6 makes one per lane. Real providers (CP5.5).

**Done when.** A launch with a variable outside the allowlist is refused, not filtered silently; a
launch outside the approved root is refused (already true, keep the test); the approval is shown with
the exact executable, argv and cwd that will run; a stop terminates a child that ignores SIGTERM.

**Risk.** Windows process semantics: the bridge's kill path is the only part of this repo that has
been exercised against a real child on this machine, and CP5.4 must not weaken it.

**State 2026-10-26** (`d05783af`, §6.36 of `progress.md`). The allowlist and the approval are done and
green on Linux; three of the four done-whens hold. The fourth — "the approval is shown with the exact
executable, argv and cwd that will run" — is half done: the approval *is* the command now, so the
surface has one object to display and cannot display a different one, but the surface itself is CP5.7.
Also worth noting for the worktree half: `SIGTERM`-then-kill cannot be proven on Windows at all — there
is no `SIGTERM` to ignore — so that test is Linux-only evidence.

## 3. CP5.5 — OpenCode over its documented interface

**Why.** The manifest is only honest when a real provider is behind it. OpenCode is first because it
exposes a documented server/ACP interface — the one provider whose structured events we can actually
verify rather than infer.

**Scope.** `detect` (binary + version), `start` (server or ACP handshake), an **event mapping** from
OpenCode's vocabulary to the normalized one (`session_started`, `status_changed`, `progress_summary`,
`approval_waiting`, `files_changed`, `session_finished`, `session_error`), `send` (text and approval),
`stop`, `resume`, and **disconnect recovery** (the run survives a lost connection and reattaches).

**Done when.** A run through the adapter produces normalized events only — no provider transcript text
reaches a common type; an approval round-trips; a dropped connection reattaches to the same run; and
the capability manifest matches what the interface **actually** offers, verified segment by segment.

**Risk.** The documented interface may not expose approvals or resume. That is not a failure — the
manifest declares `false` and the surface shows the control unavailable (CP5.7's job). The failure
mode to avoid is declaring `true` because the interface's docs mention the word.

## 4. E8.2 — deliver the package to a lane (the loop closes)

**Why.** This is the first end-to-end product loop: the preview's package actually reaches an agent.
Everything before it is a claim about a loop; this is the loop.

**Scope.** A bridge command that starts a lane with a given instruction set; the adapter's
`start({ instructions })`; lane events reaching the server; the lane's status changing in Mission
Control. **The open design point:** the server has `joinLane`/`leaveLane`/`setAgentStatus` but **no
route for normalized agent events** (`progress_summary`, `files_changed`, `approval_waiting`). E8.2
either adds that route (a `lane_events`-shaped table or activity events with a lane id) or maps the
first slice onto `agentStatus` only and records the rest as the gap. Decide with an ADR, not in a
hurry.

**Done when.** A person previews context, starts a lane, and the agent receives **exactly** the
previewed instructions — the manifest never travels, and a test proves the agent's input equals the
package's `renderedInstructions`. Mission Control shows the lane running, then finished, failed or
cancelled, and the four endings stay distinct.

**Risk.** The event route is a contract change; adding it mid-loop is how the preview once grew a
client-side re-selection. Write the route's shape down first.

## 5. CP5.6, CP5.7 — the other providers, and the surface

**CP5.6 — Codex and Claude Code.** Only through verified structured or documented interfaces, with a
compatibility matrix that lists what each declares and what it does not. A provider with no structured
output declares `structuredEvents: false` and may only emit coarse events — the fake already proves
that path.

**CP5.7 — the lane surface.** Provider, owner, task, state, worktree, snapshot status, capabilities —
and, for every capability the manifest denies, a control that is **visibly unavailable** rather than
absent or, worse, present and inert. The Mission Control lane rows are the start; this is the surface
that makes "honest manifest" visible to a person.

**Done when.** A lane row shows its declared capabilities; an approval request is a row a person can
act on; a provider without cancellation shows a stop that says "terminates" rather than "cancels".

**State 2026-10-29.** CP5.6 is **written**: `packages/agent-core/src/{codex,claude}.ts` over one shared
`ndjson.ts`, 29 unit tests, a manual probe per provider and a compatibility matrix per provider that
says **documented, not observed** — no model call was made from that tree. Two facts were measured
instead of assumed, and they shaped the seam: `codex exec --json` with a piped stdin waits for EOF
**indefinitely**, `claude -p` waits 3 s and proceeds; that is why `AgentProcess.endInput` is required
and never rejects (`progress.md` §6.40). What is still CP5.7's: **no lane selects a provider** — every
run goes to OpenCode and every lane joins as `generic`, so the lane row understates what is running.

## 6. CP6 — Git worktrees, snapshots, apply (the hard one)

**Why it can start in parallel.** CP6 shares no files with CP5: it is local Git (bridge) plus
snapshot metadata (API/DB). It is also the largest remaining slice, and the one most likely to
reshape the plan.

**Order inside it.** CP6.1 (safe local Git: status, diff, worktree, commit/tree, refs, fetch, push,
cleanup, recovery journal) → CP6.2 (one worktree per lane from a known base; refuse dirty defaults,
missing objects, disk failures) → CP6.3 (share preview + immutable snapshot metadata) → CP6.4 (one
selected host adapter with CAS/lease) → CP6.5 (metadata only to the backend; source direct from the
host) → CP6.6–6.8 (three-way merge, apply to a clean worktree, fault injection) → CP6.9 (the
incoming-changes UI).

**Done when.** A clean publish → fetch → apply round trip runs against a bare remote; a stale base is
refused by CAS; a same-hunk conflict preserves all three sides; an interrupted apply leaves a
recovery state rather than uncertainty.

**Stop if** source would be relayed through the backend, a ref can be silently overwritten, or a
conflict discards either side. These are the roadmap's own conditions and they are not negotiable.

## 7. CP7 — the collaboration loop, and CP8 — the product

**CP7.** The memory lifecycle end to end (propose → approve → edit → refresh → archive, with
provenance and audit), anchor resolution after renames and rebases, exact-path overlap warnings,
expiring advisory leases (display only, never locks), **the deduplicated review queue and
notifications derived from durable events** — which is also the outbox's first consumer, closing the
debt named in ADR-0005 — and the accessibility pass the roadmap lists.

**CP8.** Two isolated desktop clients against a real backend with fake agents (the first run of the
loop under load), the failure matrix, the supported OS/editor/Git matrix, the security review,
signing and provenance, and the privacy/operations documents.

## 8. Cross-cutting gates (not checkpoints, but stop conditions for a beta)

| Gate | Why it blocks a beta | What it needs |
|---|---|---|
| **CI is green, not required** | the first green run was 2026-10-25 (`40218345043`, 3m29s, all 26 steps); a green run nobody has to pass is a suggestion | make the check required on `main`; it is a repository setting, not a commit |
| **No person has seen the UI** | the editor-hosted smoke tests now run under xvfb and pass — but nobody has looked at the surface, and no screenshot exists | a recorded manual runbook (screenshots, logs, a date), or CP8.1's two-client session |
| **The two-client check** | CP3.5's own check has a client half and no second client | CP8.1: two isolated clients over one backend |
| **The outbox consumer** | `for update skip locked` is named but not installed (decision 15) | CP7.5's notification queue |
| **The event route for lanes** | E8.2's open design point | an ADR before the code |

## 9. Sequencing

| Wave | Slices | Why this order |
|---|---|---|
| 1 | **CP5.4** ∥ **CI** | launch safety is the precondition for a real provider; CI is the precondition for trusting any result |
| 2 | **CP5.5** ∥ **CP5.7** ∥ **CP6.1–6.2** | the adapter, the surface and the worktree share no files |
| 3 | **E8.2** | needs CP5.5 and the event route; this is the loop |
| 4 | **CP5.6** ∥ **CP6.3–6.9** | more providers, and the Git loop |
| 5 | **CP7** | the collaboration loop, on top of real lanes and real Git |
| 6 | **CP8** | hardening, two clients, release |

## 10. What would make us stop and re-plan

- **OpenCode does not expose what CP5.5 assumes.** Declare the capability false, ship the coarse path,
  and move the provider's row in the matrix — the design already allows it; the plan changes, not the
  contract.
- **CP6's apply cannot be made safe with the selected transport.** Stop before writing the UI; the
  three-way merge and the recovery journal are the parts that must not be improvised.
- **The CI environment cannot run the editor tests.** Then the painting evidence becomes a manual
  runbook (screenshots, logs, a recorded date) and CP8.1's two-client check moves to a manual gate —
  recorded as a limitation, never reported as a pass.
- **A critical/high security finding in CP8.8.** Ship nothing; fix it first.

## 11. The first three things to run tomorrow

1. ~~Make CI run.~~ **Done 2026-10-25 21:53** — green at `40218345043` after four commits (§6.35 of
   `progress.md`). ~~Next: mark the check required on `main`.~~ **Blocked 2026-10-26:** the repository
   is private on a Free plan, and the branch-protection API answers `403 Upgrade to GitHub Pro or make
   this repository public`. A required check is a plan setting here, not a commit — the choice between
   going public, upgrading, or gating inside the workflow is a person's. Treat a red run as a
   stop-the-line event by convention in the meantime (§6.36).
2. ~~**CP5.4's first test:** a launch whose environment carries a variable outside the allowlist is
   refused — written before the allowlist exists.~~ **Done 2026-10-26** (§6.36): the launch declares
   its environment and inherits nothing, the allowlist is closed and refusal is total, and the approval
   now carries the exact `executable`/`args`/`cwd` — as the only copy of the command in the frame.
3. ~~**CP5.5's `detect`:** check which of the manifest's flags the ACP interface actually offers.~~
   **Done 2026-10-26** — `docs/compatibility/opencode-acp.md`. `structuredEvents` true, `resume` true
   (`session/load` replayed a session across processes), **`approvals` false** (a tool call ran with no
   permission request), `modelSelection` true, `cancellation` unproven. Also: `--session`/`--continue`
   are top-level CLI flags, not ACP flags, and `localOnly: true` cannot be honest for a provider that
   sends the prompt to a hosted model.
