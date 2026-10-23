# SDD ledger — plan: docs/superpowers/plans/2026-10-20-safe-parallel-change.md

## Setup

- The isolated-worktree check was attempted, but the OmniRush shell sandbox is currently unreachable (`127.0.0.1:40519 connection refused`). Per the worktree fallback, execution is continuing in the current checkout without touching the existing planning artifacts.
- The current checkout is `main`; implementation agents must preserve unrelated untracked planning files and must not modify `vscode/`.

## Preflight scan

| Scope | Produces / consumes | Finding |
|---|---|---|
| Task 1 ↔ Task 2 | Coordination contracts → domain engine | Clean; Task 1 defines the DTOs and Task 2 owns pure transitions. |
| Task 1 ↔ Task 3 | Coordination contracts → extension presentation | Clean; Task 3 consumes records only and has no editor-core dependency. |
| Task 1 ↔ Task 4 | Coordination contracts → integration fixtures | Clean; Task 4 uses the public contract surface. |
| Task 2 ↔ Task 3 | Domain snapshot/checkpoint → presentation model | Clean; Task 2 is the state authority and Task 3 is pure projection. |
| Task 2 ↔ Task 4 | Domain engine → two-lane simulation | Clean; Task 4 models clients and does not add persistence. |
| Task 3 ↔ Task 4 | Presentation projection → integration assertions | Clean; Task 4 verifies overlay/recovery output without VS Code imports. |
| Task 1 self-check | Tests, schemas, exports, files | Clean; test file covers the new source and public exports. |
| Task 2 self-check | Package, root reference, source, tests | Clean; root project reference is included. |
| Task 3 self-check | Pure model and tests | Clean; no host adapter or source mutation is requested. |
| Task 4 self-check | Integration dependency, lockfile, test | Clean; source movement and real processes remain explicitly deferred. |

## Rulings

- Ruling: use the current checkout because the sandbox prevented worktree creation — preserve the approved plan/spec/ralph artifacts and avoid unrelated files; cost if wrong: implementation changes are not branch-isolated and may need manual relocation before merge.
- Ruling: leave implementation changes uncommitted because the user authorized implementation but did not authorize commits, and the checkout is `main` without an isolated branch — cost if wrong: the task-level commit checkpoints from the plan must be recreated after the user chooses a branch/commit policy.

## Task 1 review

- Review verdict: SPEC COMPLIANCE FAIL; TASK QUALITY FAIL.
- Important findings: checkpoint state/decision consistency and parent checkpoint ID are not validated; claim event types accept mismatched states; checkpoint-decided event payload bypasses acceptance/transfer evidence rules; handoff events omit unresolved codes; the exact barrel test is stale after new exports; event tests cover only `intent.published`.
- Minor findings: new branded IDs lack direct tests; unused `CONTENT_HASH`; several bounds lack boundary tests.
- Fix pass: all seven prior findings addressed; scoped re-review found no new Critical/Important issues. Runtime verification remains blocked by the unavailable shell.
- Task 1: complete (uncommitted current-checkout changes; static review clean; runtime checks pending sandbox recovery).

## Task 2 review and fix round

- First final review verdict: SPEC COMPLIANCE FAIL, TASK QUALITY FAIL — 1 Critical, 3 Important, 2 Minor.
  - Critical: a `rejected`/`unresolved` checkpoint decision wedged the lane and the resource permanently
    (every recovery path was closed: re-pause, re-decide, release, publish intent).
  - Important: rejection never created the repair handoff the spec requires.
  - Important: replay rebuilt request groups from `requestedAt`, so two requests sharing a coarse clock
    merged and the waiter never woke; the replayed projection diverged from the live one.
  - Important: `pnpm format:check` failed on `engine.ts` and `engine.test.ts`.
  - Minor: replay accepted a `claim.released` whose handoff did not bind the released claim.
  - Minor: a replacement lane that had ever held a claim could never receive a transfer.
- Fix round:
  - rejection/unresolution now resumes the original lane's paused claims to `granted`, returns the lane to
    `active`, and publishes a repair handoff (`decisionCodes: ["repair-required"]`,
    `unresolvedCodes: [reasonCode]`); the checkpoint is retained as the marker and audit record.
  - replay groups requests by the pending run of `claim.requested` events instead of a timestamp, keyed
    exactly like the live path; `pendingRequestedClaims` is part of the mutation snapshot.
  - replay requires a release's handoff to bind the released claim.
  - the replacement-lane emptiness check counts only current claims.
  - `pnpm format` applied.
  - new tests: original-agent acceptance of its own checkpoint; rejection repair handoff and lane
    recovery; replay parity under a coarse clock; replay rejects an unbound release handoff; a
    replacement lane with released claims can receive a transfer; replay rejects a paused lane holding a
    granted claim.
- Scoped re-review verdict: SPEC COMPLIANCE PASS, TASK QUALITY PASS. All six findings Fixed; one further
  Minor (replay accepted a forged `paused -> granted` resume with no decision behind it) was found and
  closed with a post-batch lane/claim-state invariant.
- Repository checks after the fix round: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`,
  `pnpm test` (340 tests, 339 pass, 1 platform skip), `pnpm test:integration` (19 pass), `pnpm build`
  all exit 0.
- Deferred: split the ~330-line replay interpreter out of `engine.ts` (now 1685 lines, above the
  project guideline). The re-review found no correctness problem; the cost is maintainability only.
- Task 2: complete (uncommitted current-checkout changes; review clean; all repository checks green).

## Task 3 review and implementation

- Ruling: the workspace wiring (extension `package.json` dependency, `tsconfig.json` project reference, lockfile) was done
  before the RED run, not after it as the plan's step order says — the test has to import the domain types to compile,
  so the planned order would have failed on module resolution instead of on the missing presentation model; cost if
  wrong: none, the same wiring is what step 3 asks for.
- Ruling: ran `pnpm install` rather than `pnpm install --lockfile-only` — lockfile-only mode does not create the
  workspace symlink the extension needs to import `@codehaven/collaboration-domain` at runtime; cost if wrong: one
  extra install, no dependency version changed (the lockfile diff is the extension importer entry plus the
  collaboration-domain importer, both `link:`).
- Ruling: the extension `tsconfig.json` also gained a project reference to `packages/contracts`, not only to
  `packages/collaboration-domain` — the domain package references contracts, so the project graph needs the edge or
  the composite build cannot order the projects; cost if wrong: one extra reference line.
- Ruling: the "waiting" row names both the waiting lane and the lane that holds the blocking claim, found through
  the domain's `resourcesConflict` — the spec requires a waiting request to explain the owner, and the plan's
  "the owning lane" is ambiguous between the two; cost if wrong: a redundant clause in one row's description.
- Ruling: a checkpoint row carries an action only while the checkpoint is `incomplete` (kind `accept`); a decided
  checkpoint (`accepted`, `rejected`, `transferred`, `unresolved`) carries none — `unresolved` is a recorded
  decision, so proposing it again would be a no-op command; cost if wrong: a missing button on an open checkpoint.
- Ruling: overlays are produced for `incomplete` and `unresolved` checkpoints only — an accepted checkpoint needs no
  overlay, and the overlay id is `overlay:<checkpointId>` so it never collides with the row id
  `checkpoint:<checkpointId>`; cost if wrong: one extra overlay for a decided checkpoint.
- Fixed while here: `packages/collaboration-domain/test/engine.test.ts:1398` used `!granted || granted.type !== ...`,
  which Biome flags as `useOptionalChain` — changed to `granted?.type !== ...` so `pnpm lint` reports no warnings.
- RED: `node --test apps/desktop-extension/test/coordination-model.test.ts` failed with
  `ERR_MODULE_NOT_FOUND` for `src/coordination/model.ts` — the intended reason.
- GREEN: the same command passes 11/11 after the model was written.
- Repository checks after the change: `pnpm lint` (clean, no warnings), `pnpm format:check` (clean), `pnpm typecheck`
  (exit 0), `pnpm test` (351 tests, 350 pass, 1 platform skip), `pnpm test:integration` (19 pass), `pnpm build`
  (exit 0) — all exit 0.
- Task 3: complete (uncommitted current-checkout changes; focused tests 11/11; all repository checks green).

## Task 4 review and implementation

- Ruling: the scenario interrupts three lanes rather than one — the plan's step 5 reads as if the replacement agent
  transfers a checkpoint and the human then accepts "the checkpoint", but the engine refuses to accept a transferred
  checkpoint (`checkpoint-already-decided`), and a lane that accepts a checkpoint becomes `completed` and can never be
  interrupted again. The three-interruption shape is the only one that satisfies the plan's binding exit criterion
  ("the original agent, the replacement agent, and the human each recording a checkpoint decision"): the original agent
  accepts his own checkpoint, the replacement agent transfers the interrupted lane's checkpoint, and the human accepts
  the replacement's own checkpoint; cost if wrong: the scenario shows three checkpoints where the plan implied one.
- Ruling: the replay-parity assertion compares the semantic projection (lanes, claims, owners, handoffs, checkpoint
  states and decisions) instead of the whole records — the durable event payloads carry the event's own `occurredAt`,
  not the checkpoint's `createdAt` or the caller's `decidedAt`, so a replayed record is stamped with the replay clock;
  cost if wrong: a replayed audit trail shows different timestamps than the live one. Deferred minor: carry `createdAt`
  and `decidedAt` in the durable payloads and bump the coordination `schemaVersion` when the contracts are first
  published.
- Ruling: `apps/desktop-extension/package.json` gained an exports subpath `"./coordination"` — the integration test
  needs the presentation model across a package boundary and the extension's exports map had no entry for it; the
  existing `@codehaven/desktop-extension/errors` subpath sets the precedent; cost if wrong: one extra exports entry.
- Ruling: the fake lane's `request` returns the engine result instead of throwing on a `waiting` outcome — a waiting
  request is an authorized answer (the lane waits); only `rejected` and `conflict` throw, so the lane never acts on work
  the coordinator refused; cost if wrong: none.
- Ruling: the replacement lane's intent covers all four of the interrupted lane's resources — a transfer requires the
  replacement's intent to cover every checkpoint resource key exactly, and the interrupted lane held the contract
  resource as well as its own three; cost if wrong: the transfer is refused with `replacement-intent-not-covered`.
- RED: `node --test tests/integration/coordination/two-lane.test.ts` failed with `ERR_MODULE_NOT_FOUND` for
  `@codehaven/collaboration-domain` — the reason the plan predicted for step 2.
- GREEN: the same command passes 8/8 after the workspace dependency and the exports subpath were wired.
- Repository checks after the change: `pnpm lint` (clean), `pnpm format:check` (clean), `pnpm typecheck` (exit 0),
  `pnpm test` (351 tests, 350 pass, 1 platform skip), `pnpm test:integration` (27 pass, 19 before plus these 8),
  `pnpm build` (exit 0) — all exit 0.
- Task 4: complete (uncommitted current-checkout changes; focused tests 8/8; all repository checks green).

## Final review and fix pass

A fresh whole-slice reviewer returned SPEC COMPLIANCE PASS / TASK QUALITY FAIL with 2 Critical, 5 Important,
and 5 Minor findings. The two Criticals broke the slice's central invariant — one active owner per exclusive
resource — and are fixed together below. Every Critical and Important finding was fixed in one pass, each
with a test that failed first.

### Fixed (Critical)

- `pauseLane` turned a lane's **queued** requests into paused claims, and `activeConflicts` counted a paused
  claim as a live hold. A lane that never obtained a lease acquired a phantom hold on it, and a
  reject/unresolved repair or a transfer then granted that resource a second time. The engine now pauses only
  the claims the lane actually held, cancels the lane's queued requests (released, with an event, dropped from
  the wait queue), and derives the checkpoint's resource keys from the claims it held. The replay boundary
  mirrors it: `lane.paused` pauses only the resources the checkpoint names, and a released claim needs a
  handoff only when it actually held a lease.
- The repair path and the transfer path now re-check for a claim held by **another** lane before granting the
  resumed or replacement claim, and refuse the decision with `resource-conflict` instead of creating a second
  owner.
- Tests: `packages/collaboration-domain/test/engine.test.ts` gained "an interruption does not turn a queued
  request into a lease", "an interruption cancels the lane's queued requests and keeps its lease", and "a
  repair never grants a lease another lane holds".

### Fixed (Important)

- The replay boundary did not enforce the acceptance-evidence rule the live path enforces, so a log whose
  `checkpoint.decided` event inspected only part of a checkpoint replayed into a state the engine can never
  produce. The replay now rejects it with `replay-checkpoint-evidence-mismatch`. Test: "replay rejects an
  accepted decision that does not cover the checkpoint".
- A replayed projection did not reproduce the live projection's timestamps. The checkpoint, the handoff, and
  the repair handoff now share one timestamp with their own event, and the `checkpoint.decided` payload
  carries the caller's `decidedAt` as an **optional** field (an older producer's payload still parses, so
  this is not a breaking wire change), so the replay reproduces the live records exactly. Tests: "a replayed
  projection reproduces the live records exactly" in the domain package, and the integration test now compares
  the whole snapshot instead of a projection that dropped every timestamp.
- The contracts let arbitrary caller text into durable payloads through codes, opaque resource keys, and
  reason codes. Codes are now lowercase identifiers, opaque resource keys are identifiers, and file/directory
  keys stay repository-relative paths; `goal` is documented as the single caller-attested free-text channel.
  Test: "codes and opaque keys reject free text".
- The integration test's handoff-evidence assertion compared the test's own literal with itself. The lane now
  reads the decisions and checks out of the handoff **event** it received, and the test asserts them against
  the releasing lane's.
- An `unresolved` checkpoint is a final decision — the engine resumes the interrupted work — but the editor
  rendered it as a permanent, un-actionable overlay. The checkpoint stays visible with a warning, and only an
  `incomplete` checkpoint anchors an overlay. Test: "an unresolved checkpoint stays visible but leaves no
  interruption overlay".
- A waiting row named no owner when the blocker was an interrupted lane. `conflictHolder` now considers a
  paused claim, so the row names the lane that still holds the resource. Test: "a waiting row names a paused
  owner as the holder".

### Deferred minors

- `releaseClaim` requires the handoff's claim IDs to be exactly the lane's current claim-ID set, which is
  stricter than the spec's "every current claim's canonical resource key"; a second release of a two-claim
  group needs a second handoff. Not a wedge.
- `approveClaim` requires the owner lane to issue the command while the `claim.approved` event's `actorId` is
  the approver, so the audit record attributes the approval to a principal that did not issue the call.
- `decideCheckpoint` accepts any syntactically valid UUID as the deciding actor, including a principal with no
  lane, intent, or session relationship. Consistent with the spec's "any authorized participant" and the
  explicit CP2 deferral of membership and role enforcement; the engine has no notion of "authorized" yet.
- `ClaimDecision["status"]` declares `waiting` and `rejected`, but the engine returns those as the error
  variant, so a caller cannot read its waiting claim IDs out of the result.
- `packages/collaboration-domain/src/engine.ts` is about 1700 lines; the replay interpreter should be split
  into its own module.

### Verification after the fix pass

- `pnpm lint` (clean), `pnpm format:check` (clean), `pnpm typecheck` (exit 0), `pnpm test` (359 tests, 358
  pass, 1 platform skip), `pnpm test:integration` (27 pass), `pnpm build` (exit 0) — all exit 0.
- Final review: fixed — the two Criticals and five Importants are closed with tests that failed first.
  The five Minors are deferred above.
