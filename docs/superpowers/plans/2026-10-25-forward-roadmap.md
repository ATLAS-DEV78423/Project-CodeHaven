# The forward roadmap — from a preview to a product

**Status:** 2026-11-07 — the browser front door is wired (I9, `ce570f5b`), and S3a's bare-remote
transport now has a product caller (I10, `0b998770`). Everything the 2026-10-29 version called "next"
has either closed or moved; §7 keeps the argument for each slice and records what closed, so the
reasoning is not lost.

**Authorities:** the CP ladder in `references and planning/complete-application-roadmap.md`,
`progress.md` §1.1 (what is actually proven), ADR-0006 (what an agent is told), ADR-0007 (where the
checkout observer lives).

**Premise, 2026-11-07.** The loop's code is complete and **has never run with a person watching**. The
Git loop's local and server halves are complete; a snapshot can now be created, pushed and published,
and a missing snapshot is fetched before its diff (I10), but **no selected Git host adapter exists
(S3b)** and no two-machine run has been observed. Nothing below is about adding surface area; it is
about closing those two gaps, then turning the result into something a stranger can install.

---

## 1. Where we are

| Checkpoint | Built | The one thing that would make it real |
|---|---|---|
| CP0 — boundary, spikes, repo setup | product-boundary docs and 9 ADRs | signed acceptance, the two spikes, the clickable prototype |
| CP1 — skeleton, shell, CI | extension shell, 8 commands, 3 views, CI green once | a person who has actually used the surface |
| CP2 — identity, workspaces, roles | live-proven against PostgreSQL as a non-superuser | — (gate satisfied 2026-10-24) |
| CP3 — sessions, plans, lanes, activity, comments, presence | live-proven; two servers over one database | the second desktop client |
| CP4 — index, context, preview | index, retrieval, preview, local merge | an agent being given the package (E.3) |
| CP5 — adapters and the lane surface | OpenCode and Codex observed live; Claude written and probed but the normal turn timed out; provider selectable per lane | a completed Claude turn, CP5.8's transcript decision |
| CP6 — Git worktrees, snapshots, send/receive | **local and server halves**, plus **S3a's bare-remote transport** (`push`/`fetch`, create-only refs), plus **I10's product caller** (publish snapshot; fetch before diff), plus **I11's Review/Apply verbs**, plus **S2's evidence, model and read**, plus **S4's merge preview, fault injection, conflict resolution and lane state** (four of five exit criteria met — `docs/evidence/2026-10-31-s4-close-cp6.md`) | **a selected Git host** (S3b), a two-machine run, and one **manual** run of list/review/apply |
| CP7 — memory, overlap, notifications, polish | memory fabric and role policy; the realtime lane stream end to end; review queue and notifications wired | overlap UI, advisory leases, accessibility, and a browser driving the queue against a live API |
| CP8 — hardening, packaging, beta | nothing | the whole ring |

The measured status — route count, test counts with their platform, what is `[P]` proven and `[W]`
written — lives in `nextsteps.md` §1, not here. This document orders what remains.

**The two facts that define the distance.** (1) No agent has ever run through the product with a
person watching. (2) No snapshot has ever crossed a machine boundary: a snapshot can now be pushed to
a bare remote and fetched by a second clone (S3a, 2026-10-31), but no host adapter exists, so the
remote is a directory on one machine. Everything below is ordered to close (1), then (2), then the
beta ring.

---

## 2. What "v1 prototype" means

Two rings, deliberately separate, because the prototype is much closer than the release.

**The prototype ring (S0–S4) — demoable end to end.** A person starts a real agent from the product
and watches its events land; publishes a snapshot; a second clone fetches, reviews and applies it; a
conflict preserves both sides and the common base; a killed apply resumes or offers repair. This
needs no signing, packaging, hosting choice or operations work.

**The beta ring (S5–S7) — the final MVP gate.** Everything in
`references and planning/complete-application-roadmap.md` §6: two installed clients over a real
backend and a selected host, the support matrix, the security review, signing and provenance, the
privacy/operations documents, and a pilot. That gate is the release; the prototype ring is the
demonstration.

The v1 prototype is done when all five prototype clauses above have run in front of a person, and each
has an evidence bundle in `docs/evidence/` recording the command or the observation, the result, and
what it does not prove.

---

## 3. The path from here, in order

Each stage names its gate. A stage is not closed by its code existing; it is closed by its gate
running, and the bundle says what the gate does not prove.

**This supersedes the 2026-10-30 order in `nextsteps.md` §4**, which predates the CP6.7–6.9 closure. That
list's items are still right; it omits the Git transport, which is the largest remaining item, and it
places the live probes early when they block nothing. `nextsteps.md` stays the checklist; this is the
sequence.

### S0 — Restore the baseline (hours)

**Why first.** `pnpm install --frozen-lockfile` currently fails on this branch — `ERR_PNPM_IGNORED_BUILDS`
for `@embedded-postgres/{linux,windows}-x64`, introduced with the live-database helper. Both PR checks
fail at install, so **CI has run no test on this head**. CI is the arbiter; a red run is a
stop-the-line event by convention.

**Work.** Commit the `allowBuilds` correction in `pnpm-workspace.yaml` alone, push, read both checks,
and re-measure the baseline at the new head with its platform recorded.

**Gate.** Both PR checks green; the baseline in `nextsteps.md` §1 re-stated at the new head with OS,
Node version and whether `DATABASE_URL` was set.

**Not in this stage.** Any product code.

### S1 — E.3, the first watched run (a person; hours)

**Why.** It is the only task that turns "the code exists" into "the loop ran", and no agent can close
it. Everything it needs is already proven over HTTP: sign-in, the workspace at role `owner`, the open
session, one lane, and a replay page.

**Work.** Follow `docs/evidence/2026-10-28-e8.2e-surface.md`: start the API against PostgreSQL, seed,
sign in from the extension, open Mission Control, preview context, start the lane, approve the exact
command, and watch the lane rows at the first event and at settle.

**Gate.** A dated evidence bundle with what the person saw — a screenshot and the lane rows — and a
sentence saying what it does not prove (one lane, one provider, one machine). Until then every
document keeps saying 0% demonstrated.

**If it fails.** The failure is the finding. Record it and stop; do not patch the product and the
runbook in the same breath.

**Not in this stage.** Any code change, and any claim about a second client.

### S2 — CP6.9, the incoming-changes surface (landed, but for the manual run and the view)

**Why.** The server stores a published snapshot and its transitions, and nothing paints one: no view
says a peer's snapshot exists, what it changes, whether it was reviewed, or that a restart left a
target mid-merge.

**Work.** A fourth contributed view (`codehaven.incomingChanges`) fed by the same control-plane read:
the snapshot list with state, the changed-file list and counts from the bridge's `git.diff`, the
review verb, the apply verb behind a proven-present commit, and the conflicted-paths plus journal
state when a target is mid-merge. The read side must carry the evidence columns — who reviewed it and
which lane it was applied to — or "applied to my lane" is indistinguishable from "applied elsewhere".

**Gate.** Unit tests for the pure model and the wire; one manual run against a real server and a
published snapshot showing list, review and apply; and the surface saying plainly why apply is
unavailable when the snapshot's commit is not on this machine.

**Landed 2026-10-31** (`13a5248f`…`f19eee0d`), two of the gate's three clauses met — the unit tests,
and the surface's sentence for a commit this machine does not have. What landed is the evidence on the
wire (`reviewedBy`, `appliedLaneId`, `appliedResult`), the client verbs, the pure model
(`deriveIncomingChanges`) and the per-lane fan-out (`readIncomingChanges`). See
`docs/evidence/2026-10-31-s2-incoming-changes.md`.

**The third clause is not met, and the bundle says so.** The run was **driven, not watched**: one test
starts a real server over a real Postgres schema and three real clients, so list, review and apply are
proven to work end to end — but nothing was shown to a person, which is what "one manual run" asks
for. Same class of debt as S1's E.3. The fourth contributed view is also **not built here**: the seam
is `setIncomingChanges?` in `shell/host.ts`, and the paint belongs to the UI lane per
`docs/handoffs/2026-10-31-ui-lane.md` §3.

**Not in this stage.** Patch text in the review (the bridge returns names and counts only; hunks are a
later slice), and any cross-machine fetch.

### S3 — One Git transport, and source crossing a machine boundary (the largest functional gap)

**Why.** This is what makes "two people" true. Today apply only works where both commits already
exist, because nothing pushes and nothing fetches.

**S3a — a bare remote, no product decision.** A bridge `push`/`fetch` with a ref namespace and
create-only semantics against a bare repository; a two-clone fixture. This is the roadmap's
"temporary bare remote" clause and it needs no hosting choice.

**Landed 2026-10-31** (`f8ec0994`, `c7907676`): `refs/cosession/<session>/<lane>/<snapshot>` derived
from the ids, a remote named rather than addressed, `stale_ref` on both sides, and
`--force-with-lease=<ref>:` as the enforcement. Gate met per
`docs/evidence/2026-10-31-s3a-transport.md`, which also lists what it does not prove.

**S3b — one selected host adapter.** Credentials, ref namespace, compare-and-swap/lease semantics,
branch protection, rejection, retry and cleanup; fetch into an isolated worktree only after validating
membership, workspace identity, ref, base ancestry and snapshot metadata. **S3b cannot start before a
person picks the host** — that is a product decision, not a wiring task.

**Gate, S3a.** Bare-remote integration covering clean push/fetch, duplicate retry and stale-ref
refusal; two clones exchanging a snapshot; and a request-recording test proving source never travels
through the backend.

**Gate, S3b.** The selected host's auth, compare-and-swap/lease, branch protection and rejection paths
each covered against the real host, with the local snapshot retained on every rejection.

**Stop if.** Source would be relayed through the backend, a ref can be silently overwritten, or a
rejection loses the local snapshot.

### S4 — Close CP6: merge preview, fault injection, and the exit gate

**Why.** Apply already refuses a dirty target and preserves both sides, but nothing previews the
merge, and nothing proves the recovery path survives a kill. The roadmap says these must not be
improvised, and its exit gate is not yet met.

**Work.** A three-way merge preview from common base + local + incoming before any apply; fault
injection that kills the app during push, fetch, apply and merge and asserts resume-or-repair; the
repair states in the surface; the merge record written only after resolution.

**Gate.** CP6's five exit criteria in
`references and planning/development-roadmap-and-checkpoints.md`, **as far as a bare remote can carry
them**: publish → event → fetch → review → clean apply over a bare remote; conflicts preserving both
sides and the base; dirty default branches never mutated; two publishers from one base detected;
termination and provider failures having a deterministic resume or repair path. **This closes the
demoable prototype.** The one criterion that names a real host — "one tested Git host" — closes with
S3b.

**Planned 2026-10-31**: `docs/superpowers/plans/2026-10-31-s4-close-cp6.md`, six tasks. Reading the
code before planning it changed the ordering: S2's gate ran against a **stub bridge**, so the git in
this path is unproven and Task 1 removes the stub before anything else touches it. Two of the five
criteria are narrower than the sentence suggests — **the `fetch` leg is vacuous inside one
workspace**, because a lane is a worktree of the workspace root and shares its object store, so the
crossing that `fetch` implies arrives with S3b; and "conflicts show both versions and common base"
is met for the sides and the base *commit* but not the base *content*, which is patch text and
explicitly a later slice.

**Landed 2026-10-31**, six tasks, evidence `docs/evidence/2026-10-31-s4-close-cp6.md`. What it closed
that the prose above did not name: a clean apply leaves the merge **staged and uncommitted** — that is
`merge --no-commit`'s design, not an oversight — so S2's row said "Applied to your lane" about work
that was not in the lane's history yet, and a second apply was refused as `recovery_required` while
`MERGE_HEAD` stood. Task 6 reads `MERGE_HEAD` and the unmerged set from the worktree and says so. Two
further findings are recorded rather than fixed: the aggregate bridge suite **stalls** on this machine
(per-file runs complete, and their sum matches the baseline), and adding a required-nullable field to
`snapshotMetadataSchema` broke six fixtures in four files that only failed where the fixture crossed
`parseContract` — fixed in `c534e8af`, with no test preventing the next one.

### S5 — Provider honesty: the two live probes (parallel, person-gated)

**Why.** Every Codex and Claude matrix row says "documented", because no model call was made from this
tree. The beta claims three providers; only one has been observed.

**When.** It blocks no other stage. Run it in parallel whenever a signed-in CLI is available; it is
listed here only so the beta ring does not inherit three unobserved rows.

**Work.** Run `node --test packages/agent-core/test/codex-live.ts` and `…/claude-live.ts` deliberately
(they spend tokens and need a signed-in CLI), and turn the matrix rows they cover into "observed" with
a date. A row that fails stays "not observed"; it is not deleted.

**Gate.** One dated live probe per provider, or an explicit statement that the provider is unsupported.

### S6 — The CP7 remainder

**Why.** The collaboration loop is the product's reason to exist, and its surface is the last unbuilt
one before hardening.

**Work.** The review queue and deduplicated notifications derived from durable events — which is also
the outbox's first consumer, closing the debt ADR-0005 names; edit and archive verbs where only event
shapes exist today; anchor re-resolution against a real checkout; exact-path overlap warnings and
expiring advisory leases in the lane UI; the accessibility, theme and narrow-panel pass.

**Landed (2026-10-31), slice S6 — the outbox's first consumer and the notifications data half.**
`docs/evidence/2026-10-31-s6-outbox-drain.md`. What closed: `outbox_events` finally has **both ends** —
`POST …/memory` enqueues a `memory.proposed` event (the producer did not exist; nothing in the tree
wrote the queue, so the consumer would have drained a queue nothing fills), and
`GET …/notifications` claims under a lease, projects the event to the owners who must approve it, and
writes one row per recipient; `POST …/notifications/:id/read` acknowledges one. ADR-0005's debt is
paid: the transaction lives in the port, the rule in the domain, and migration 0018's three per-command
policies are proven live under a role with neither `rolsuper` nor `rolbypassrls`. Delivery is triggered
by a read, because RLS gives no way to enumerate tenants and ADR-0002 forbids the three ways out — a
latency, not a loss. Per-recipient isolation was measured at the policy level (`workspace_id` alone
returns zero rows; A updating B's row is rowCount 0) and over HTTP.

What did **not** land: **nothing paints a notification** — the review-queue UI is display work and is
open; **`memory.approved` notifies nobody**, because the approved payload names the approver and not the
proposer; the drain's best-effort wrapper and the 30 s lease under a failing `markFailed` are written
down and untested; no second process was ever run. Edit and archive verbs, anchor re-resolution,
overlap warnings and advisory leases, and the accessibility/theme pass are untouched by this slice.

**Gate.** Still the CP7 exit criteria, and S6 closed one and a half of the four:

- memory explicit and stale-aware — **closed** (S4);
- notifications that do not leak content or steal focus — **half**: the data half is proven (a row is
  visible only to its recipient, and an acknowledgement is audited as a kind, never as content), and
  the other half is **unproven because the surface does not exist**;
- overlap advisory rather than a lock — **open**;
- every surface passing the accessibility and theme checks — **open**.

### S7 — The beta ring

**Why.** A prototype is not a product until it installs and survives the failure matrix.

**Work.** CP8.1's two isolated clients against a real backend, a temporary Git remote and
deterministic fake agents; the failure matrix; the supported OS/editor/Git matrix with actual results;
the security review; signing, provenance, update and rollback; the privacy, retention, export,
deletion and incident documents; the pilot.

**Gate.** The CP8 release gate in
`references and planning/complete-application-roadmap.md` §6, plus a signed artifact and a pilot in
which users can explain what is local, what is shared, what published/applied/merged means, and how to
recover a conflict.

---

## 4. Cross-cutting gates

These are not stages. Each one blocks a claim, and most are not code.

| Gate | State, 2026-10-31 | What it needs |
|---|---|---|
| **CI is green** | **red** — both PR checks fail at `pnpm install` (S0) | the allow-list fix pushed; then a green run at the new head |
| **CI is a required check** | blocked | the branch-protection API answers `403` on this private Free-plan repo; going public, upgrading, or gating inside the workflow is a person's call |
| **A person has seen the UI** | open | E.3, or CP8.1's two-client session; screenshots and a date |
| **The two-client check** | open — its precondition (S3a) landed 2026-10-31 | CP8.1 |
| **The outbox consumer** | open | S6's notification queue |
| **A Windows story for the bridge** | open | support it, or record that Windows is not supported. The socket/POSIX failures are explained, not retired |
| **One Git host is chosen** | open, and it blocks S3b | a product decision, then `docs/compatibility/` |

---

## 5. Blocked on a person, not on work

| Item | Why it is blocked |
|---|---|
| **E.3, the first watched run** | needs a display and a person. Must never be ticked on an agent's report |
| **S2's manual run of list/review/apply** | same class: a driven test proves the three verbs work end to end, but the gate asked for a run a person watched, and no view paints it yet. **S4 does not change this** — it adds a preview, a resolution and a lane-state sentence to a model nobody has painted |
| **The Git host choice** | determines S3b's credential, ref, lease and branch-protection behaviour |
| **A real email provider** | the delivery port is a recorder; a production deployment is refused at startup rather than promising a code it cannot send |
| **CI as a required check** | `403 Upgrade to GitHub Pro or make this repository public` |
| **`localOnly`'s meaning** | "the process runs locally" or "no repository content leaves this machine". OpenCode with a hosted model satisfies the first and violates the second, so the flag is currently ambiguous |
| **Whether an agent that never asks for approval is acceptable** | OpenCode 2.0.32 ran a shell tool with no permission request; declare it or change the provider |

---

## 6. What would make us stop and re-plan

- **E.3 fails in a way that is not a runbook error.** Then the loop is not complete, and the failure
  becomes the slice — before S2.
- **The bare remote cannot carry a snapshot safely.** Stop before S3b's host work; the ref semantics
  and the recovery journal are the parts that must not be improvised.
- **CP6's apply cannot be made safe with the selected transport.** Stop before the incoming-changes
  polish; preserve both sides and the base, or do not ship apply.
- **A critical/high security finding.** Ship nothing; fix it first.
- **The editor's long-term home changes.** A separate fork repository would invalidate work already
  done; decide before CP8's packaging.

---

## 7. Appendix — the slices as planned, and what closed

Kept because the reasoning chose the order, and rewriting it would hide why.

**CP5.4, secure launch (planned 2026-10-25; closed 2026-10-26, `d05783af`).** The argument: until a
launch is safe, a provider cannot be trusted with a lane. Discovery, the closed environment allowlist,
cwd containment and termination semantics landed; the approval now *is* the command, so a surface
cannot display a different one. The fourth done-when — displaying it — moved to CP5.7 and has since
closed: `confirm` is a required parameter of the launch.

**CP5.5, OpenCode over its documented interface (planned 2026-10-25; closed 2026-10-27).** The
argument: the manifest is only honest when a real provider is behind it, and OpenCode is the one
provider whose structured interface can be verified rather than inferred. Result: `structuredEvents`
true, `resume` true, `modelSelection` true, `cancellation` true after a live cancel probe;
**`approvals` false** because OpenCode never asked. That last fact is still a product decision, not a
bug.

**E8.2, deliver the package to a lane (planned 2026-10-25; 18 of 19 tasks landed, merged at
`f51694cf`).** The argument: everything before it is a claim about a loop; this is the loop. The open
design point was a route for normalized agent events; ADR-0009 chose a dedicated durable lane-event
route, and the producer, the seed, the read side and the four endings landed. **E.3 remains and is
manual.**

**CP5.6 and CP5.7, the other providers and the surface (planned 2026-10-25; CP5.6 written
2026-10-29, CP5.7 landed).** The argument: a provider with no structured output declares
`structuredEvents: false` and may only emit coarse events, and every denied capability must be
visibly unavailable rather than absent or inert. The adapters landed over one shared NDJSON reader,
with two measured facts that shaped the seam — `codex exec --json` waits for stdin EOF indefinitely,
`claude -p` waits three seconds — which is why the process port has `endInput`. A lane now selects
its provider (`codehaven.provider`) and is detected before the join. What remains is S5's live probes.

**CP6, the Git loop (planned 2026-10-25; local and server halves landed 2026-10-30/31).** The argued
order was local worktrees → provisioning → snapshot metadata → host → metadata-only transfer →
three-way merge → apply → fault injection → the UI. What landed is the local and server halves of that
list: worktrees, create-only snapshot refs, the publish/review/apply routes on PostgreSQL, an apply
that merges without committing, and a recovery journal read only while a merge is on disk. What did
not land is the middle of the list: **no host adapter, no push/fetch, no merge preview, no fault
injection**, and the UI. Those are S3, S4 and S2. The stop conditions were never relaxed.

**CP7 and CP8 (planned 2026-10-25; CP7 partly landed).** The argument: notifications must derive from
durable events and deduplicate by meaningful transition, and the outbox consumer is their first real
consumer. The memory fabric, the role policy and the realtime lane stream landed; the surface did not.
That is S6, and CP8 is S7.
