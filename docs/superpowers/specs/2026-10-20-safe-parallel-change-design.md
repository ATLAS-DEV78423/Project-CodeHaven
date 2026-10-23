# Safe Parallel Change — Product and Technical Design

**Status:** Approved first acceptance scenario; implementation not yet authorized

**Date:** 2026-10-20

**Product:** Co-Session IDE / CodeHaven

## Intent

CodeHaven should let two people run two local OpenCode sessions against the same
logical project workspace without agents silently overwriting one another,
losing context, or leaving an interrupted task unexplained.

The first vertical slice is a dogfooding scenario: two OpenCode sessions use
CodeHaven itself to build a collaboration feature. One agent works on the
shared coordination contract and service; the other works on the editor-facing
coordination experience. They deliberate before acting, publish intended
resources, work in parallel where safe, wait on overlapping resources, review
handoffs, and recover from an interrupted session.

“Same workspace” means the same authenticated CodeHaven workspace and session,
not one shared dirty checkout. Each agent remains local and uses an isolated
lane/worktree. Git snapshots, explicit review, and three-way integration remain
the source-movement mechanism.

## User outcome

Two developers can open the same CodeHaven project, start one OpenCode lane
each, and understand:

- what the other lane intends to change;
- which files and non-file resources are claimed or merely being watched;
- what work can proceed in parallel;
- why a requested resource is waiting;
- when a completed change is ready for review;
- where an interrupted agent stopped; and
- whether a checkpoint was accepted, rejected, or still unresolved.

The normal editor remains useful while the coordination service is unavailable.
Coordination failure must not silently alter local source or execute a command.

## Goals

1. Establish a shared, attributable intent record before an agent performs a
   write or other consequential action.
2. Represent ownership as a short-lived, visible lease over a resource.
3. Allow independent work to continue while one lane waits on an overlap.
4. Notify the waiting lane when a resource is released and provide the owning
   lane’s decisions and evidence as handoff context.
5. Pause and checkpoint a disrupted lane without committing a source comment.
6. Inject unresolved interruption context into the next active OpenCode session.
7. Let the original agent, a replacement agent, or a human accept or reject a
   checkpoint, with an auditable decision.
8. Keep private prompts, transcripts, credentials, shell output, and ordinary
   repository source local by default.
9. Prove the workflow with deterministic fake sessions and two OpenCode-shaped
   clients before adding another provider adapter.

## Non-goals

- Supporting Codex, Claude Code, or arbitrary providers in this first slice.
- Keystroke-level CRDT editing or live source mirroring.
- A global filesystem lock that pretends to prevent all conflicts.
- Server-side agent execution or shared provider credentials.
- Automatic task decomposition, automatic merging, or autonomous acceptance of
  risky changes.
- Uploading repository contents, prompts, transcripts, or secrets to the
  backend.
- Modifying the VS Code core or importing the editor fork into this repository.
- A permanent interruption comment in a source file by default.

## Design principles

### Shared logical workspace, isolated execution lanes

The backend coordinates metadata for one workspace/session. Each lane owns its
local OpenCode process, bridge connection, checkout/worktree, credentials, and
private transcript. A lane may publish a bounded intent, status, diff
metadata, test evidence, and explicit memory item; it does not publish its
private conversation automatically.

### Intent before action

Before a lane writes files, starts a consequential command, changes a
dependency, runs a migration, or mutates a shared process, it publishes a
small intent record containing:

- actor, device, session, and lane IDs;
- goal and bounded approach;
- probable paths, symbols, or resource identifiers;
- resource operation (`read`, `write`, `execute`, `publish`, or `review`);
- dependencies and known overlaps;
- expected evidence and completion signal; and
- whether the operation is safe to run concurrently.

Intent is a coordination claim, not permission to bypass local approvals.

### Leases prevent stepping on each other; Git prevents data loss

A short-lived lease can make an active writer visible and can cause a second
lane to wait. Lease state must never be treated as the only protection against
lost work. Isolated worktrees, immutable snapshots, known bases, three-way
merge previews, and preserved conflict sides remain mandatory.

### Evidence-based handoff

Releasing a resource produces a handoff with the relevant diff or metadata,
decisions, tests, unresolved concerns, and the next recommended action. The
waiting lane receives the handoff as structured context rather than having to
reconstruct it from a private transcript.

An owner cannot release while any current claim remains uncovered: the
published handoff must be bound to the same workspace, session, lane, and owner
and must include every current claim’s canonical resource key. The handoff is a
durable event, and the release event references its handoff ID so a waiter can
audit the release/wakeup sequence.

## Resource model

The first implementation uses one common resource model for files and
workspace operations. Every resource has a canonical key, a kind, and a
concurrency policy.

| Resource kind | Example key | Default policy |
|---|---|---|
| File or directory | `file:packages/contracts/src/events.ts` | Exclusive for writes; shared for reads |
| Symbol or logical area | `symbol:contracts/coordination` | Advisory overlap warning |
| Terminal/process | `process:dev-server:api` | Exclusive start/stop; shared observation |
| Dependency state | `dependency:pnpm-lock.yaml` | Exclusive write |
| Database migration | `migration:workspace-schema` | Approval-required and exclusive |
| Build/test job | `check:test:integration` | Parallel-safe unless the job declares a shared port or workspace |
| Port or service | `port:3000` | Exclusive bind; shared read |
| Environment/config | `config:local-agent-bridge` | Exclusive write; secret values stay local |
| Git operation | `git:session-ref` | Exclusive publish/update; review-required apply |
| Memory or plan item | `memory:decision/<id>` | Shared proposal; explicit acceptance |

All resource references use one canonical kind-prefixed key schema. File and
directory keys are `file:<repo-relative-path>` and
`directory:<repo-relative-path>`; all other kinds use a bounded validated
opaque key after the kind prefix. Handoffs, checkpoints, decision evidence,
claim events, and replay projections use this same parser/schema. Raw paths and
unprefixed keys are rejected rather than normalized at a later boundary.

The policy is extensible, but the first slice needs only enough resource
types to demonstrate files, a contract package, an extension surface, a test
job, and an interrupted lane.

## Authority and acceptance

Any authorized participant may accept, reject, or clear an interruption
checkpoint:

- the original agent when it resumes;
- a replacement OpenCode agent;
- a human developer.

Acceptance is never inferred from opening a file. The accepting participant
must record the decision, the checkpoint or diff inspected, the checks run,
and any remaining uncertainty. Rejection keeps the marker active and creates a
new handoff describing what must be repaired. A human remains able to override
agent decisions through the normal workspace role and approval rules.

In the first in-process slice, fixture principals are pre-authorized. The
engine validates actor syntax and enforces the lane-owner checks available from
the intent/claim records; workspace membership, role, revocation, and final
human authorization remain CP2 responsibilities. Approval-mode claims expose an
explicit `approveClaim` command and `claim.approved` durable event.

Acceptance of an agent handoff is not the same as applying source changes. A
review decision can approve the proposed next step while Git integration still
requires a base check, diff preview, and explicit apply/merge action.

## Interruption and recovery

An agent connection loss, process crash, explicit pause, or bridge shutdown
transitions the lane to `paused` and records the latest safe checkpoint. The
coordinator must preserve:

- the last published intent;
- resource claims and their transition to paused;
- the last observed file/resource position when available;
- local worktree and uncommitted-change metadata without uploading source;
- the agent/provider capability status;
- a short interruption reason and timestamp; and
- the next recommended verification step.

The lease is not silently treated as completed. It becomes a recoverable
paused claim that is visible to other lanes. Another lane may continue on
unclaimed resources immediately. A replacement lane may request the paused
resource after reviewing the checkpoint; the coordinator records the transfer
or keeps the resource paused when the checkpoint is unsafe to interpret. A
transfer requires a published replacement intent covering every transferred
canonical resource key, creates replacement claims owned by that lane, and
emits explicit `claim.paused`, `claim.transferred`, and
`claim.replacement-granted` events. Once transferred, the checkpoint cannot be
accepted later.

The editor shows the interruption as an IDE overlay anchored to the last known
file/range or resource. The overlay is not a repository edit. If a participant
explicitly accepts the marker as a source comment or handoff note, that is a
separate visible action and is recorded as such.

The next OpenCode session receives a bounded recovery instruction such as:

> Session `...` was interrupted while working on `...`. The previous lane may
> be incomplete. Inspect the checkpoint, current diff, resource claims, and
> listed checks before continuing or accepting the work. Do not assume the
> previous intent was completed.

The exact prompt is generated from typed metadata and excludes private
transcripts, credentials, raw shell output, and source contents not explicitly
selected for local context.

## Safe Parallel Change acceptance scenario

### Participants

- **Alex / OpenCode A:** coordination-contract lane. Owns the shared contract,
  coordination-domain seam, and deterministic contract tests.
- **Priya / OpenCode B:** editor-experience lane. Owns the pure extension model,
  coordination view state, interruption overlay model, and fixtures.

The scenario deliberately targets the existing CodeHaven boundaries:
`packages/contracts`, a future `packages/collaboration-domain` seam, the pure
desktop-extension shell, the local bridge boundary, and integration tests.
The VS Code adapter and editor fork are not modified in this first slice.

### Sequence

1. Both sessions join one workspace/session and publish identity, provider,
   lane, and capabilities. Each receives the same session goal and the current
   approved project memory manifest.
2. Alex and Priya publish proposals with probable paths and resources. The
   coordinator records overlap before either lane receives a write lease.
3. Alex claims the shared coordination contract. Priya claims the pure editor
   model and test fixtures. Both lanes continue because those resources are
   independent.
4. Priya later needs the shared contract. The coordinator marks the request as
   waiting and explains the owner, claim state, and expected release condition.
   Priya continues with fixtures and state transitions that do not depend on the
   contract file.
5. Alex completes the contract, runs the focused contract tests, publishes a
   handoff with the exact claim IDs it covers, schema decisions, and evidence,
   and releases the lease.
6. Priya receives the release event, inspects the handoff and contract-resource
   metadata, runs the focused tests available in the simulation, and records
   acceptance or rejection before adapting the editor model. Source movement
   remains deferred to CP6.
7. Alex’s lane is then disrupted while working on a claimed resource. The
   coordinator pauses the lane, preserves the checkpoint, shows the overlay,
   and injects the recovery instruction into the next active OpenCode prompt.
8. Priya or a resumed Alex reviews the checkpoint, runs the listed checks, and
   accepts, rejects, or transfers the paused claim. The decision is durable and
   visible to both lanes.
9. The integration gate verifies contracts, extension model, bridge boundary,
   privacy-safe event payloads, and recovery state. The coordination engine
   authorizes no source overwrite in this slice, and no private transcript
   reaches the coordination record.

### Acceptance criteria

- Two OpenCode-shaped lanes can join the same logical session and publish
  distinct identities.
- A lane’s intent lists probable paths/resources before a write lease is
  granted.
- Independent resources can be worked on concurrently.
- An overlapping write request waits without blocking unrelated work.
- Release creates a structured handoff and wakes waiting lanes.
- The waiting lane receives the releasing lane’s decisions and test evidence.
- An interrupted lane becomes paused and incomplete, not completed or silently
  released.
- The interruption appears as a non-committing IDE overlay.
- The next active session receives a bounded recovery prompt that names the
  potentially incomplete resource and asks for verification.
- Original agent, replacement agent, and human acceptance paths are all
  represented in the state model and audit record.
- Duplicate, delayed, and out-of-order coordination events do not produce two
  active owners for one exclusive resource.
- Replay applies ordered durable events through a small projection boundary:
  identical duplicate event IDs are ignored, event-ID reuse with a different
  payload is rejected, and delayed/out-of-order sequence delivery is rejected
  without mutating the projection.
- The first slice performs no source movement; Git snapshot/apply/conflict
  preservation is a CP6 acceptance obligation.
- Private prompts, transcripts, credentials, shell output, and ordinary source
  contents are absent from backend event payloads and logs.
- The existing repository checks remain green, and the scenario is covered by
  deterministic Node tests plus an integration-level two-lane simulation.

## Architecture mapping

The design fits the current repository and roadmap without moving product
behavior into the editor fork:

- `packages/contracts` owns versioned IDs, resource/intent/lease/checkpoint
  DTOs, durable event payloads, and strict validation.
- `packages/collaboration-domain` will own pure state transitions, overlap
  detection, lease transitions, handoff acceptance, and interruption recovery.
- `apps/local-agent-bridge` remains the local authority for OpenCode process
  launch, workspace containment, terminal/process state, and local worktree
  operations. It does not become a remote execution service.
- `apps/desktop-extension` owns the pure coordination view model, status,
  waiting state, recovery overlay model, and explicit accept/reject commands.
  The existing `vscode` adapter remains a thin host adapter.
- A later `apps/api`/database/realtime slice will persist workspace-scoped
  coordination records and broadcast notifications only after durable writes.
- `packages/context-core` or the eventual context seam will assemble the
  bounded recovery prompt from approved metadata and local context, without
  sharing private transcripts automatically.
- `tests/integration` will simulate two lanes, delayed delivery, duplicate
  delivery, interruption, acceptance, and release/wakeup behavior.

The first implementation may use an in-process coordination engine and fake
OpenCode lane clients to prove invariants before identity, PostgreSQL, and
authenticated realtime are available. That is a testable vertical slice, not
permission to weaken the later workspace authorization boundary.

## Privacy and security boundaries

- Coordination events contain IDs, resource keys, states, timestamps, bounded
  summaries, hashes, and result codes—not source, prompts, transcripts, shell
  output, or credentials.
- Handoffs carry the exact current claim IDs they describe. Release
  authorization matches those IDs and canonical resource keys, not timestamps,
  so a handoff cannot be reused for a later claim when clocks collide.
- A resource key may identify a repository-relative path, but event payloads do
  not include file contents. Path keys are validated by the contracts package.
- Local context manifests carry hashes and bounded references. Raw source is
  included only in a local agent prompt when the participant explicitly allows
  it; it is never copied into the shared activity record by default.
- The bridge continues to launch commands only with argument arrays and only in
  approved workspaces. A lease is not a substitute for local approval.
- Every durable mutation and realtime subscription must eventually be
  authenticated, workspace-scoped, authorized, idempotent where retried, and
  replayable from the durable record.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| A lease is mistaken for a complete conflict solution | Keep isolated worktrees, immutable snapshots, base tracking, and three-way merge as the data-loss boundary. |
| A crashed agent blocks work forever | Use paused/recoverable claims, explicit transfer, visible checkpoints, and human override. |
| An agent accepts its own incomplete work | Require recorded evidence and allow independent human/replacement acceptance; separate review from apply. |
| Realtime delivery reorders or duplicates events | Persist first, sequence durable events, dedupe by event ID, and replay after a cursor. |
| Recovery prompt leaks private context | Generate it from typed metadata and local approved context only; test payload and log redaction. |
| “Any participant can accept” becomes unauthorized mutation | Enforce role and session authorization in the domain/API layer and audit every decision. |
| The product becomes a global lock manager | Treat overlap claims as advisory coordination and use Git as the source integration mechanism. |

## Deferred decisions

These do not block the first acceptance scenario but must be resolved before
the corresponding production checkpoint:

- exact lease duration, heartbeat, and no-progress recovery policy;
- whether resource claims are persisted in PostgreSQL or first held in a local
  deterministic coordinator;
- the first tested Git host and session-ref strategy;
- the OpenCode protocol/version and whether a lane uses server, ACP, or a
  constrained bridge integration;
- the final role/action matrix for accepting checkpoints and transferring
  claims;
- the long-term editor fork versus vendored checkout decision already listed
  in the CP1 handoff.

## Builder-check decisions for the first slice

The product owner resolved the scope questions raised by the builder check:

1. **Coordination only.** The first slice does not move Alex’s source into
   Priya’s worktree. Snapshot/fetch/review/apply/three-way merge and actual
   conflict preservation remain CP6. Git operations still appear as claimable
   resources so the protocol can reserve and display them without executing
   source movement.
2. **Deterministic fake clients first.** The acceptance run uses two
   OpenCode-shaped fake clients in CI. Real local OpenCode protocol/process
   smoke testing follows after the coordination contract is stable.
3. **Replayable in-process durability.** The coordinator owns state for the
   process lifetime and exposes ordered event replay for the simulation. A
   database-backed restart/recovery implementation is deferred to the backend
   checkpoints.
4. **Pre-authorized lanes.** Fixtures contain fixed owner/editor/replacement/
   human principals. Full workspace membership, role enforcement, and
   revocation remain CP2 responsibilities.
5. **Coordinator protocol enforcement.** Intent and lease checks are enforced
   by the coordination engine before a fake client may perform a modeled
   consequential action. The local bridge continues to own local approval and
   process safety; it is not coupled to this first in-process gate.
6. **Broad modeled resource coverage.** The first protocol models files and
   directories; the shared contract seam; checks, processes, and ports;
   dependency/config changes; Git operation claims; and agent interruption.
   Actual Git source movement, migrations, real process orchestration, and
   backend persistence remain outside the first slice unless required only as
   deterministic state fixtures.

These decisions make the first slice a coordination protocol proof, not a
complete multi-user source synchronization release.

## Definition of ready for implementation

Implementation may begin only after the design and its plan are accepted, the
owning module and interface for each task are named, the contract/test seams
are explicit, and no unresolved decision can change the first scenario’s
scope. The implementation must use the repository’s existing plan → fresh
implementer → task review → fix/re-review → final review loop.
